// Accounting software, read-only (Xero or QuickBooks Online; one per store). The merchant's real
// overheads (operating expense accounts from the Profit and Loss, by month) replace typed-in fixed
// costs, and the bank balance plus unpaid bills and invoices feed the cash flow forecast.
// Margewise never writes to the books, and this data isn't used to train AI.

import { db, type Shop } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { addDays, localDate } from "./dates";
import type { FixedCost } from "./engine";
import { dailyRates } from "./fx";

/**
 * Converts a pull into the store's currency: monthly overheads at that month's average daily rate,
 * the bank balance and unpaid bills and invoices at today's rate (each in its own currency).
 * Returns the note shown to the merchant, or null when nothing needed converting.
 */
export async function convertPull(r: AccountingPull, store: string, today: string, rates = dailyRates) {
  const from = shiftMonth(monthStart(today), -11);
  const needed = new Set<string>();
  const add = (c: string | null | undefined) => { if (c && c !== store) needed.add(c); };
  add(r.currency); r.open.forEach((o) => add(o.currency)); r.bankBalances?.forEach((b) => add(b.currency));
  if (!needed.size) return { pull: r, note: null as string | null, originals: new Map<string, { amount: number; currency: string | null }>() };
  const table = new Map<string, Map<string, number>>();
  for (const c of needed) table.set(c, await rates(c, store, from, today));
  const todayRate = (c: string | null) => (!c || c === store ? 1 : table.get(c)!.get(today) ?? [...table.get(c)!.values()].pop()!);
  const monthRate = (c: string | null, month: string) => {
    if (!c || c === store) return 1;
    const xs = [...table.get(c)!].filter(([d]) => d.startsWith(month.slice(0, 7))).map(([, v]) => v);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : todayRate(c);
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  const books = r.currency ?? store;
  const originals = new Map(r.open.map((o) => [o.invoice_id, { amount: o.amount_due, currency: o.currency }]));
  const pull: AccountingPull = {
    ...r,
    currency: store,
    expenses: r.expenses.map((e) => ({ ...e, amount: round(e.amount * monthRate(books, e.month)) })),
    balance: round(r.bankBalances ? r.bankBalances.reduce((s, b) => s + b.amount * todayRate(b.currency ?? books), 0) : r.balance * todayRate(books)),
    open: r.open.map((o) => ({ ...o, amount_due: round(o.amount_due * todayRate(o.currency ?? books)), currency: store })),
  };
  const list = [...needed].join(", ");
  return { pull, note: `Converted from ${list} to ${store}: overheads at each month's average rate, balances and unpaid items at today's rate.`, originals };
}

export type Provider = "xero" | "quickbooks" | "zoho";
export const PROVIDER_NAME: Record<Provider, string> = { xero: "Xero", quickbooks: "QuickBooks", zoho: "Zoho Books" };
/** Provider details kept with the connection, e.g. Zoho's data centre. */
export type Extra = Record<string, string>;

export interface AccountingAccount { id: string; code: string; name: string; type: string; total12m: number }
export interface OpenItem { invoice_id: string; type: "ACCPAY" | "ACCREC"; contact: string | null; number: string | null; due_date: string | null; amount_due: number; currency: string | null }
/** What a provider returns from one sync. */
export interface AccountingPull {
  currency: string | null;
  /** Bank accounts in their own currencies, when they can differ from the books' currency (QuickBooks). */
  bankBalances?: { amount: number; currency: string | null }[];
  accounts: Omit<AccountingAccount, "total12m">[];
  expenses: { month: string; account_id: string; amount: number }[];
  balance: number;
  open: OpenItem[];
}
interface ProviderApi {
  refresh(refreshToken: string, extra: Extra): Promise<{ access_token: string; refresh_token: string }>;
  pull(token: string, tenant: string, today: string, extra: Extra): Promise<AccountingPull>;
}

async function api(p: Provider): Promise<ProviderApi> {
  if (p === "quickbooks") { const m = await import("./quickbooks"); return { refresh: m.qbRefresh, pull: m.pullQuickBooks }; }
  if (p === "zoho") { const m = await import("./zoho"); return { refresh: m.zohoRefresh, pull: m.pullZoho }; }
  const m = await import("./xero");
  return { refresh: m.xeroRefresh, pull: m.pullXero };
}

/** Margewise categories an overhead account can go to, or "skip" to leave it out. */
export const ACCOUNTING_CATEGORIES = ["salaries", "rent", "software", "accounting", "insurance", "utilities", "marketing (non-ads)", "loan repayments", "other", "skip"] as const;

/** First guess for an account: costs Margewise already counts elsewhere are left out. */
export function defaultCategory(name: string): string {
  const n = name.toLowerCase();
  if (/advert|marketing.*(online|digital|ads)|facebook|google ads|meta|tiktok|pinterest|ppc|sponsored/.test(n)) return "skip"; // ad platforms
  if (/merchant|payment|stripe|paypal|payfast|yoco|peach|bank fee|card fee|shopify|amazon|takealot|noon|commission/.test(n)) return "skip"; // payment and marketplace fees
  if (/shipping|courier|postage|freight|delivery|packaging|fulfil/.test(n)) return "skip"; // order costs
  if (/depreciat|amorti|income tax|cost of (sales|goods)|purchases|stock|inventory/.test(n)) return "skip";
  if (/salar|wage|payroll|staff|employee|contractor|uif|paye|pension|commission paid/.test(n)) return "salaries";
  if (/rent|lease|premises|office space|warehouse/.test(n)) return "rent";
  if (/software|subscription|saas|hosting|computer/.test(n)) return "software";
  if (/account|audit|bookkeep|legal|professional/.test(n)) return "accounting";
  if (/insurance/.test(n)) return "insurance";
  if (/electric|power|heating|water|utilit|telephone|phone|mobile|internet|data/.test(n)) return "utilities";
  if (/interest|loan/.test(n)) return "loan repayments";
  if (/marketing|promotion|design|photograph|influencer|sponsorship/.test(n)) return "marketing (non-ads)";
  return "other";
}

export const monthStart = (ymd: string) => `${ymd.slice(0, 7)}-01`;
export const shiftMonth = (ym1: string, k: number) => {
  const d = new Date(`${ym1}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + k);
  return d.toISOString().slice(0, 10);
};
export const lastDay = (ym1: string) => addDays(shiftMonth(ym1, 1), -1);
export const num = (v: unknown) => Number(String(v ?? "0").replace(/,/g, "")) || 0;

/** Saves a new connection (or replaces the store's existing one, whichever provider it was). */
export async function saveConnection(shopId: string, provider: Provider, refreshToken: string, tenants: { id: string; name: string }[], extra: Extra = {}) {
  const { data: old } = await db().from("accounting_connections").select("provider").eq("shop_id", shopId).maybeSingle();
  if (old && old.provider !== provider) {
    await db().from("accounting_expenses").delete().eq("shop_id", shopId);
    await db().from("accounting_open_items").delete().eq("shop_id", shopId);
  }
  const first = tenants.length === 1 ? tenants[0] : null;
  const { error } = await db().from("accounting_connections").upsert({
    shop_id: shopId, provider, extra, refresh_token_enc: encrypt(refreshToken), tenants, tenant_id: first?.id ?? null, tenant_name: first?.name ?? null,
    connected_at: new Date().toISOString(), last_error: null,
    ...(old && old.provider !== provider ? { mapping: {}, accounts: [], bank_balance: null, bank_as_of: null } : {}),
  }, { onConflict: "shop_id" });
  if (error) throw new Error(error.message);
  return { tenants: tenants.length, chosen: !!first };
}

/** Pulls 12 months of overheads, the bank balance and unpaid bills and invoices. */
export async function syncAccounting(shop: Shop) {
  const { data: c } = await db().from("accounting_connections").select("*").eq("shop_id", shop.id).maybeSingle();
  if (!c?.tenant_id) return { skipped: "no organisation chosen" };
  try {
    const p = await api(c.provider as Provider);
    // Both providers rotate refresh tokens, so the new one is saved straight away.
    const extra = (c.extra ?? {}) as Extra;
    const t = await p.refresh(decrypt(c.refresh_token_enc), extra);
    await db().from("accounting_connections").update({ refresh_token_enc: encrypt(t.refresh_token) }).eq("shop_id", shop.id);
    const today = localDate(new Date(), shop.timezone);
    const raw = await p.pull(t.access_token, c.tenant_id, today, extra);
    // Everything is stored in the store's currency so it adds up with orders, fees and ad spend.
    let r = raw, fxNote: string | null = null;
    let originals = new Map<string, { amount: number; currency: string | null }>();
    try {
      const conv = await convertPull(raw, shop.currency, today);
      r = conv.pull; fxNote = conv.note; originals = conv.originals;
    } catch (e) {
      fxNote = `Not converted to ${shop.currency}: ${e instanceof Error ? e.message : String(e)}. Amounts are shown in ${raw.currency ?? "the books' currency"}.`;
    }

    const cur = monthStart(today);
    const ids = new Set(r.accounts.map((a) => a.id));
    const expenses = r.expenses.filter((e) => ids.has(e.account_id) && e.amount !== 0);
    const totals = new Map<string, number>();
    for (const e of expenses) totals.set(e.account_id, (totals.get(e.account_id) ?? 0) + e.amount);
    await db().from("accounting_expenses").delete().eq("shop_id", shop.id).gte("month", shiftMonth(cur, -11));
    if (expenses.length) {
      const { error } = await db().from("accounting_expenses").upsert(expenses.map((e) => ({ ...e, shop_id: shop.id })), { onConflict: "shop_id,month,account_id" });
      if (error) throw new Error(error.message);
    }
    const accounts: AccountingAccount[] = r.accounts
      .map((a) => ({ ...a, total12m: Math.round((totals.get(a.id) ?? 0) * 100) / 100 }))
      .filter((a) => a.total12m !== 0)
      .sort((a, b) => b.total12m - a.total12m);
    // Accounts seen for the first time get a suggested category; the merchant's choices are kept.
    const mapping = { ...(c.mapping as Record<string, string>) };
    for (const a of accounts) if (!(a.id in mapping)) mapping[a.id] = defaultCategory(a.name);

    await db().from("accounting_open_items").delete().eq("shop_id", shop.id);
    if (r.open.length) {
      const { error } = await db().from("accounting_open_items").upsert(r.open.map((o) => ({
        ...o, shop_id: shop.id,
        amount_original: originals.get(o.invoice_id)?.amount ?? o.amount_due, currency_original: originals.get(o.invoice_id)?.currency ?? o.currency,
      })), { onConflict: "shop_id,invoice_id" });
      if (error) throw new Error(error.message);
    }
    await db().from("accounting_connections").update({
      accounts, mapping, base_currency: raw.currency, fx_note: fxNote, bank_balance: Math.round(r.balance * 100) / 100, bank_as_of: today,
      last_sync_at: new Date().toISOString(), last_error: null,
    }).eq("shop_id", shop.id);
    return { provider: c.provider, accounts: accounts.length, open: r.open.length, balance: r.balance };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("accounting_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString() }).eq("shop_id", shop.id);
    throw e;
  }
}

export async function syncAllAccounting(budgetMs = 60_000) {
  const started = Date.now();
  const { data } = await db().from("accounting_connections").select("shop_id").not("tenant_id", "is", null).order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { shop: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    if (Date.now() - started > budgetMs) break;
    const { data: shop } = await db().from("shops").select("*").eq("id", c.shop_id).single();
    if (!shop) continue;
    try { out.push({ shop: c.shop_id, ok: true, detail: await syncAccounting({ ...shop, vat_rate: Number(shop.vat_rate) }) }); }
    catch (e) { out.push({ shop: c.shop_id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

/**
 * Overheads from the books as fixed costs, one per account and month, spread over that month's days.
 * The current month uses last month's amount (bills like rent and salaries often post at month end),
 * and so do months after it, so forecasts and today's figures aren't understated.
 * Null when the store doesn't use its accounting software for fixed costs.
 */
export async function accountingFixedCosts(shopId: string, today: string): Promise<FixedCost[] | null> {
  const { data: c } = await db().from("accounting_connections").select("use_for_fixed, mapping, accounts, tenant_id").eq("shop_id", shopId).maybeSingle();
  if (!c?.tenant_id || !c.use_for_fixed || !(c.accounts as AccountingAccount[]).length) return null;
  const { data: ex } = await db().from("accounting_expenses").select("month, account_id, amount").eq("shop_id", shopId);
  const mapping = c.mapping as Record<string, string>;
  const names = new Map((c.accounts as AccountingAccount[]).map((a) => [a.id, a.name]));
  const cur = monthStart(today);
  const prev = shiftMonth(cur, -1);
  const out: FixedCost[] = [];
  for (const e of ex ?? []) {
    const cat = mapping[e.account_id];
    if (!cat || cat === "skip" || e.month >= cur) continue;
    const amount = Number(e.amount);
    if (!amount) continue;
    out.push({ name: names.get(e.account_id) ?? "Overhead account", category: cat, amount, frequency: "monthly", startDate: e.month,
      endDate: e.month === prev ? null : lastDay(e.month), vatClaimable: false });
  }
  return out;
}
