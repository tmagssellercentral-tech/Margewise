// Xero, read-only: the merchant's real overheads (operating expense accounts from the Profit and Loss
// report, by month) replace typed-in fixed costs, and the bank balance plus unpaid bills and invoices
// feed the cash flow forecast. Margewise never writes to Xero. Xero data isn't used to train AI.

import { db, type Shop } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { makeState } from "./meta-connect";
import { addDays, localDate } from "./dates";
import type { FixedCost } from "./engine";

const CLIENT_ID = () => process.env.XERO_CLIENT_ID ?? "";
const SECRET = () => {
  const s = process.env.XERO_CLIENT_SECRET;
  if (!s) throw new Error("XERO_CLIENT_SECRET is not set");
  return s;
};
export const XERO_REDIRECT = () => process.env.XERO_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/xero/callback";
export const xeroConnectAvailable = () => Boolean(CLIENT_ID() && process.env.XERO_CLIENT_SECRET);
const SCOPES = [
  "openid", "profile", "email", "offline_access", "accounting.settings.read", "accounting.invoices.read",
  "accounting.reports.profitandloss.read", "accounting.reports.banksummary.read",
].join(" ");

export function xeroLoginUrl(shopId: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: CLIENT_ID(), redirect_uri: XERO_REDIRECT(), scope: SCOPES, state: makeState(shopId) });
  return `https://login.xero.com/identity/connect/authorize?${q}`;
}

async function tokenRequest(form: Record<string, string>): Promise<{ access_token: string; refresh_token: string }> {
  const res = await fetch("https://identity.xero.com/connect/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${CLIENT_ID()}:${SECRET()}`).toString("base64")}` },
    body: new URLSearchParams(form),
    cache: "no-store",
  });
  const b = await res.json().catch(() => ({}));
  if (!res.ok || !b.access_token) {
    throw new Error(form.grant_type === "refresh_token" && res.status === 400
      ? "Xero access was removed or expired: reconnect Xero in Settings → Accounting"
      : `Xero sign-in failed (${res.status}): ${b.error_description ?? b.error ?? "no details"}`);
  }
  return b;
}

async function xget<T>(token: string, tenant: string | null, path: string, query: Record<string, string> = {}): Promise<T> {
  const url = `${path.startsWith("http") ? path : `https://api.xero.com/api.xro/2.0${path}`}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(tenant ? { "xero-tenant-id": tenant } : {}) }, cache: "no-store" });
    if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 1000 * (Number(res.headers.get("retry-after")) || 5))); continue; }
    const b = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Xero ${path.split("?")[0]} ${res.status}: ${b.Detail ?? b.Message ?? b.title ?? JSON.stringify(b).slice(0, 200)}`);
    return b as T;
  }
}

export interface XeroTenant { id: string; name: string }

/** Swaps the sign-in code for tokens and saves the organisations the user allowed. */
export async function completeXeroConnection(shopId: string, code: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: XERO_REDIRECT() });
  const conns = await xget<{ tenantId: string; tenantName: string; tenantType: string }[]>(t.access_token, null, "https://api.xero.com/connections");
  const tenants: XeroTenant[] = conns.filter((c) => c.tenantType === "ORGANISATION").map((c) => ({ id: c.tenantId, name: c.tenantName }));
  const first = tenants.length === 1 ? tenants[0] : null;
  const { error } = await db().from("xero_connections").upsert({
    shop_id: shopId, refresh_token_enc: encrypt(t.refresh_token), tenants, tenant_id: first?.id ?? null, tenant_name: first?.name ?? null,
    connected_at: new Date().toISOString(), last_error: null,
  }, { onConflict: "shop_id" });
  if (error) throw new Error(error.message);
  return { tenants: tenants.length, chosen: !!first };
}

/** A fresh access token; Xero rotates refresh tokens, so the new one is saved. */
async function access(shopId: string) {
  const { data: c } = await db().from("xero_connections").select("refresh_token_enc, tenant_id").eq("shop_id", shopId).single();
  if (!c) throw new Error("Xero isn't connected");
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(c.refresh_token_enc) });
  await db().from("xero_connections").update({ refresh_token_enc: encrypt(t.refresh_token) }).eq("shop_id", shopId);
  return { token: t.access_token, tenant: c.tenant_id as string | null };
}

export interface XeroAccount { id: string; code: string; name: string; type: string; total12m: number }

/** Margewise categories an overhead account can go to, or "skip" to leave it out. */
export const XERO_CATEGORIES = ["salaries", "rent", "software", "accounting", "insurance", "utilities", "marketing (non-ads)", "loan repayments", "other", "skip"] as const;
const OVERHEAD_TYPES = new Set(["EXPENSE", "OVERHEADS"]);

/** First guess for an account: costs Margewise already counts elsewhere are left out. */
export function defaultCategory(name: string): string {
  const n = name.toLowerCase();
  if (/advert|marketing.*(online|digital|ads)|facebook|google ads|meta|tiktok|pinterest|ppc|sponsored/.test(n)) return "skip"; // ad platforms
  if (/merchant|payment|stripe|paypal|payfast|yoco|peach|bank fee|card fee|shopify|amazon|takealot|commission/.test(n)) return "skip"; // payment and marketplace fees
  if (/shipping|courier|postage|freight|delivery|packaging|fulfil/.test(n)) return "skip"; // order costs
  if (/depreciat|amorti|income tax|cost of (sales|goods)|purchases|stock|inventory/.test(n)) return "skip";
  if (/salar|wage|payroll|staff|employee|contractor|uif|paye|pension|commission paid/.test(n)) return "salaries";
  if (/rent|lease|premises|office space|warehouse/.test(n)) return "rent";
  if (/software|subscription|saas|hosting|computer/.test(n)) return "software";
  if (/account|audit|bookkeep|legal|professional/.test(n)) return "accounting";
  if (/insurance/.test(n)) return "insurance";
  if (/electric|water|utilit|telephone|phone|mobile|internet|data/.test(n)) return "utilities";
  if (/interest|loan/.test(n)) return "loan repayments";
  if (/marketing|promotion|design|photograph|influencer|sponsorship/.test(n)) return "marketing (non-ads)";
  return "other";
}

interface ReportCell { Value?: string; Attributes?: { Id: string; Value: string }[] }
interface ReportRow { RowType: string; Title?: string; Cells?: ReportCell[]; Rows?: ReportRow[] }
interface Report { Reports?: { Rows?: ReportRow[] }[] }

const monthStart = (ymd: string) => `${ymd.slice(0, 7)}-01`;
const shiftMonth = (ym1: string, k: number) => {
  const d = new Date(`${ym1}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + k);
  return d.toISOString().slice(0, 10);
};
const lastDay = (ym1: string) => addDays(shiftMonth(ym1, 1), -1);
const xDate = (s?: string) => {
  const m = /\/Date\((\d+)/.exec(s ?? "");
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : (s ?? "").slice(0, 10) || null;
};

/** Every data row of a report, flattened. */
function rows(r: Report): ReportRow[] {
  const out: ReportRow[] = [];
  const walk = (xs?: ReportRow[]) => { for (const x of xs ?? []) { if (x.RowType === "Row") out.push(x); walk(x.Rows); } };
  walk(r.Reports?.[0]?.Rows);
  return out;
}

/** Pulls 12 months of overheads, the bank balance and unpaid bills and invoices. */
export async function syncXero(shop: Shop) {
  const { data: c } = await db().from("xero_connections").select("*").eq("shop_id", shop.id).maybeSingle();
  if (!c?.tenant_id) return { skipped: "no organisation chosen" };
  try {
    const { token, tenant } = await access(shop.id);
    const today = localDate(new Date(), shop.timezone);
    const org = await xget<{ Organisations?: { BaseCurrency?: string }[] }>(token, tenant, "/Organisation");
    const accountsRes = await xget<{ Accounts?: { AccountID: string; Code?: string; Name: string; Type: string; Status?: string }[] }>(token, tenant, "/Accounts");
    const overheadAccounts = new Map((accountsRes.Accounts ?? []).filter((a) => OVERHEAD_TYPES.has(a.Type)).map((a) => [a.AccountID, a]));

    // Profit and Loss: this month to date, then the 11 months before it, one column each.
    const cur = monthStart(today);
    const pl = await xget<Report>(token, tenant, "/Reports/ProfitAndLoss", { fromDate: cur, toDate: lastDay(cur), periods: "11", timeframe: "MONTH", standardLayout: "true" });
    const expenseRows: { shop_id: string; month: string; account_id: string; amount: number }[] = [];
    const totals = new Map<string, number>();
    for (const r of rows(pl)) {
      const id = r.Cells?.[0]?.Attributes?.find((a) => a.Id === "account")?.Value;
      if (!id || !overheadAccounts.has(id)) continue;
      (r.Cells ?? []).slice(1, 13).forEach((cell, i) => {
        const amount = Number(String(cell.Value ?? "0").replace(/,/g, "")) || 0;
        expenseRows.push({ shop_id: shop.id, month: shiftMonth(cur, -i), account_id: id, amount });
        totals.set(id, (totals.get(id) ?? 0) + amount);
      });
    }
    await db().from("xero_expenses").delete().eq("shop_id", shop.id).gte("month", shiftMonth(cur, -11));
    if (expenseRows.length) {
      const { error } = await db().from("xero_expenses").insert(expenseRows);
      if (error) throw new Error(error.message);
    }
    const accounts: XeroAccount[] = [...overheadAccounts.values()]
      .map((a) => ({ id: a.AccountID, code: a.Code ?? "", name: a.Name, type: a.Type, total12m: Math.round((totals.get(a.AccountID) ?? 0) * 100) / 100 }))
      .filter((a) => a.total12m !== 0)
      .sort((a, b) => b.total12m - a.total12m);
    // Accounts seen for the first time get a suggested category; the merchant's choices are kept.
    const mapping = { ...(c.mapping as Record<string, string>) };
    for (const a of accounts) if (!(a.id in mapping)) mapping[a.id] = defaultCategory(a.name);

    // Bank balance today: the total of the closing balances in the Bank Summary.
    const bank = await xget<Report>(token, tenant, "/Reports/BankSummary", { fromDate: today, toDate: today });
    const balance = rows(bank).reduce((s, r) => s + (Number(String(r.Cells?.at(-1)?.Value ?? "0").replace(/,/g, "")) || 0), 0);

    // Unpaid bills (cash out) and sales invoices (cash in), with due dates.
    const open: Record<string, unknown>[] = [];
    for (const type of ["ACCPAY", "ACCREC"]) {
      for (let page = 1; page <= 20; page++) {
        const r = await xget<{ Invoices?: { InvoiceID: string; Type: string; InvoiceNumber?: string; Contact?: { Name?: string }; DueDate?: string; DueDateString?: string; AmountDue?: number; CurrencyCode?: string }[] }>(
          token, tenant, "/Invoices", { where: `Type=="${type}" AND Status=="AUTHORISED"`, page: String(page), summaryOnly: "true" });
        for (const inv of r.Invoices ?? []) {
          if (!inv.AmountDue) continue;
          open.push({ invoice_id: inv.InvoiceID, shop_id: shop.id, type, contact: inv.Contact?.Name ?? null, number: inv.InvoiceNumber ?? null,
            due_date: xDate(inv.DueDateString ?? inv.DueDate), amount_due: inv.AmountDue, currency: inv.CurrencyCode ?? null });
        }
        if ((r.Invoices ?? []).length < 100) break;
      }
    }
    await db().from("xero_open_invoices").delete().eq("shop_id", shop.id);
    if (open.length) {
      const { error } = await db().from("xero_open_invoices").insert(open);
      if (error) throw new Error(error.message);
    }

    await db().from("xero_connections").update({
      accounts, mapping, base_currency: org.Organisations?.[0]?.BaseCurrency ?? null, bank_balance: Math.round(balance * 100) / 100, bank_as_of: today,
      last_sync_at: new Date().toISOString(), last_error: null,
    }).eq("shop_id", shop.id);
    return { accounts: accounts.length, months: 12, open: open.length, balance };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("xero_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString() }).eq("shop_id", shop.id);
    throw e;
  }
}

export async function syncAllXero(budgetMs = 60_000) {
  const started = Date.now();
  const { data } = await db().from("xero_connections").select("shop_id").not("tenant_id", "is", null).order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { shop: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    if (Date.now() - started > budgetMs) break;
    const { data: shop } = await db().from("shops").select("*").eq("id", c.shop_id).single();
    if (!shop) continue;
    try { out.push({ shop: c.shop_id, ok: true, detail: await syncXero({ ...shop, vat_rate: Number(shop.vat_rate) }) }); }
    catch (e) { out.push({ shop: c.shop_id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

/**
 * Overheads from Xero as fixed costs, one per account and month, spread over that month's days.
 * The current month uses last month's amount (bills like rent and salaries often post at month end),
 * and so do months after it, so forecasts and today's figures aren't understated.
 * Null when the store doesn't use Xero for fixed costs.
 */
export async function xeroFixedCosts(shopId: string, today: string): Promise<FixedCost[] | null> {
  const { data: c } = await db().from("xero_connections").select("use_for_fixed, mapping, accounts, tenant_id").eq("shop_id", shopId).maybeSingle();
  if (!c?.tenant_id || !c.use_for_fixed || !(c.accounts as XeroAccount[]).length) return null;
  const { data: ex } = await db().from("xero_expenses").select("month, account_id, amount").eq("shop_id", shopId);
  const mapping = c.mapping as Record<string, string>;
  const names = new Map((c.accounts as XeroAccount[]).map((a) => [a.id, a.name]));
  const cur = monthStart(today);
  const prev = shiftMonth(cur, -1);
  const out: FixedCost[] = [];
  for (const e of ex ?? []) {
    const cat = mapping[e.account_id];
    if (!cat || cat === "skip" || e.month >= cur) continue;
    const amount = Number(e.amount);
    if (!amount) continue;
    out.push({ name: names.get(e.account_id) ?? "Xero account", category: cat, amount, frequency: "monthly", startDate: e.month,
      endDate: e.month === prev ? null : lastDay(e.month), vatClaimable: false });
  }
  return out;
}
