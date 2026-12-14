// Zoho Books, read-only (READ scopes only). Shared logic (mapping, fixed costs, storage) lives in accounting.ts.
// Zoho keeps each customer in one data centre (US, EU, India, Australia, Japan, Canada, Saudi Arabia, UAE…).
// The sign-in redirect says which accounts server the customer belongs to, and the token response says which
// API domain to call; both are saved with the connection, so no data centre is hard-coded.

import { makeState } from "./meta-connect";
import { monthStart, num, saveConnection, shiftMonth, type AccountingPull, type Extra, type OpenItem } from "./accounting";

const CLIENT_ID = () => process.env.ZOHO_CLIENT_ID ?? "";
const SECRET = () => {
  const s = process.env.ZOHO_CLIENT_SECRET;
  if (!s) throw new Error("ZOHO_CLIENT_SECRET is not set");
  return s;
};
export const ZOHO_REDIRECT = () => process.env.ZOHO_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/zoho/callback";
export const zohoConnectAvailable = () => Boolean(CLIENT_ID() && process.env.ZOHO_CLIENT_SECRET);
const SCOPES = ["ZohoBooks.settings.READ", "ZohoBooks.accountants.READ", "ZohoBooks.banking.READ", "ZohoBooks.bills.READ", "ZohoBooks.invoices.READ"].join(",");
const DEFAULT_ACCOUNTS = "https://accounts.zoho.com";

/** Accounts servers are always accounts.zoho.<tld> or accounts.zohocloud.<tld>; anything else is refused. */
export function safeAccountsServer(s: string | null | undefined): string {
  if (!s) return DEFAULT_ACCOUNTS;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && /^accounts\.zoho(cloud)?\.[a-z.]{2,8}$/.test(u.hostname) ? u.origin : DEFAULT_ACCOUNTS;
  } catch { return DEFAULT_ACCOUNTS; }
}
/** API domains are www.zohoapis.<tld>; anything else falls back to the accounts server's region. */
export function safeApiDomain(s: string | null | undefined, accounts: string): string {
  try {
    const u = new URL(s ?? "");
    if (u.protocol === "https:" && /^www\.zohoapis\.[a-z.]{2,8}$/.test(u.hostname)) return u.origin;
  } catch { /* fall through */ }
  return accounts.replace("://accounts.zohocloud.", "://www.zohoapis.").replace("://accounts.zoho.", "://www.zohoapis.");
}

export function zohoLoginUrl(shopId: string): string {
  const q = new URLSearchParams({
    scope: SCOPES, client_id: CLIENT_ID(), response_type: "code", redirect_uri: ZOHO_REDIRECT(),
    access_type: "offline", prompt: "consent", state: makeState(shopId),
  });
  return `${DEFAULT_ACCOUNTS}/oauth/v2/auth?${q}`;
}

async function tokenRequest(accounts: string, form: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; api_domain?: string }> {
  const res = await fetch(`${accounts}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, client_id: CLIENT_ID(), client_secret: SECRET() }),
    cache: "no-store",
  });
  const b = await res.json().catch(() => ({}));
  if (!res.ok || !b.access_token) {
    throw new Error(form.grant_type === "refresh_token" && (b.error === "invalid_code" || b.error === "invalid_client" || res.status === 400)
      ? "Zoho Books access was removed or expired: reconnect Zoho Books in Settings → Accounting"
      : `Zoho sign-in failed (${res.status}): ${b.error ?? "no details"}`);
  }
  return b;
}

/** Zoho refresh tokens don't change, so the same one is handed back. */
export async function zohoRefresh(refreshToken: string, extra: Extra) {
  const t = await tokenRequest(safeAccountsServer(extra.accounts), { grant_type: "refresh_token", refresh_token: refreshToken });
  return { access_token: t.access_token, refresh_token: refreshToken };
}

async function zget<T>(api: string, token: string, path: string, query: Record<string, string> = {}): Promise<T> {
  const url = `${api}/books/v3${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Zoho-oauthtoken ${token}`, Accept: "application/json" }, cache: "no-store" });
    if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 15_000)); continue; }
    const b = await res.json().catch(() => ({}));
    if (!res.ok || (b.code !== undefined && b.code !== 0)) throw new Error(`Zoho Books ${path} ${res.status}: ${b.message ?? JSON.stringify(b).slice(0, 200)}`);
    return b as T;
  }
}

/** Every page of a Zoho Books list. */
async function list<T>(api: string, token: string, path: string, key: string, query: Record<string, string>, maxPages = 25): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await zget<Record<string, unknown> & { page_context?: { has_more_page?: boolean } }>(api, token, path, { ...query, page: String(page), per_page: "200" });
    out.push(...((r[key] as T[] | undefined) ?? []));
    if (!r.page_context?.has_more_page) break;
  }
  return out;
}

/** Swaps the sign-in code for a token in the customer's own data centre, and lists their organisations. */
export async function completeZohoConnection(shopId: string, code: string, accountsServer: string | null) {
  const accounts = safeAccountsServer(accountsServer);
  const t = await tokenRequest(accounts, { grant_type: "authorization_code", code, redirect_uri: ZOHO_REDIRECT() });
  if (!t.refresh_token) throw new Error("Zoho didn't return a refresh token");
  const api = safeApiDomain(t.api_domain, accounts);
  const r = await zget<{ organizations?: { organization_id: string; name: string }[] }>(api, t.access_token, "/organizations");
  const tenants = (r.organizations ?? []).map((o) => ({ id: String(o.organization_id), name: o.name }));
  return saveConnection(shopId, "zoho", t.refresh_token, tenants, { accounts, api });
}

interface ZohoTxn { transaction_date?: string; date?: string; debit_amount?: number | string; credit_amount?: number | string; debit_or_credit?: string; amount?: number | string }

/** An account transaction's effect on an expense account: debits add, credits take away. */
export function txnAmount(t: ZohoTxn): number {
  if (t.debit_amount !== undefined || t.credit_amount !== undefined) return num(t.debit_amount) - num(t.credit_amount);
  return (t.debit_or_credit === "credit" ? -1 : 1) * num(t.amount);
}

const OVERHEAD_TYPES = new Set(["expense", "other_expense"]);

export async function pullZoho(token: string, org: string, today: string, extra: Extra): Promise<AccountingPull> {
  const api = safeApiDomain(extra.api, safeAccountsServer(extra.accounts));
  const q = { organization_id: org };
  const orgInfo = await zget<{ organization?: { currency_code?: string } }>(api, token, `/organizations/${org}`, q).catch(() => ({} as { organization?: { currency_code?: string } }));

  const coa = await list<{ account_id: string; account_name: string; account_code?: string; account_type: string; is_active?: boolean }>(api, token, "/chartofaccounts", "chartofaccounts", q, 5);
  const accounts = coa.filter((a) => OVERHEAD_TYPES.has(a.account_type)).map((a) => ({ id: String(a.account_id), code: a.account_code ?? "", name: a.account_name, type: a.account_type }));

  // There's no Profit and Loss report in the Zoho Books API, so each expense account's
  // transactions for the last 12 months are added up by month.
  const cur = monthStart(today);
  const from = shiftMonth(cur, -11);
  const expenses: AccountingPull["expenses"] = [];
  for (const a of accounts) {
    const txns = await list<ZohoTxn>(api, token, "/chartofaccounts/transactions", "transactions",
      { ...q, account_id: a.id, "date.start": from, "date.end": today }, 10);
    const byMonth = new Map<string, number>();
    for (const t of txns) {
      const d = t.transaction_date ?? t.date;
      if (!d || d < from || d > today) continue;
      byMonth.set(monthStart(d), (byMonth.get(monthStart(d)) ?? 0) + txnAmount(t));
    }
    for (const [month, amount] of byMonth) expenses.push({ month, account_id: a.id, amount: Math.round(amount * 100) / 100 });
  }

  // Bank balance today: active bank accounts, in the organisation's currency.
  const banks = await list<{ account_type?: string; balance?: number; bcy_balance?: number; is_active?: boolean }>(api, token, "/bankaccounts", "bankaccounts", q, 2);
  const balance = banks.filter((b) => b.account_type === "bank" && b.is_active !== false).reduce((s, b) => s + Number(b.bcy_balance ?? b.balance ?? 0), 0);

  // Unpaid bills (cash out) and invoices (cash in). Ids are prefixed as bills and invoices are numbered separately.
  const open = new Map<string, OpenItem>();
  type Doc = { bill_id?: string; invoice_id?: string; vendor_name?: string; customer_name?: string; bill_number?: string; invoice_number?: string; due_date?: string; balance?: number; currency_code?: string };
  const add = (d: Doc, type: OpenItem["type"]) => {
    const id = type === "ACCPAY" ? `bill:${d.bill_id}` : `invoice:${d.invoice_id}`;
    if (!Number(d.balance)) return;
    open.set(id, { invoice_id: id, type, contact: (type === "ACCPAY" ? d.vendor_name : d.customer_name) ?? null,
      number: (type === "ACCPAY" ? d.bill_number : d.invoice_number) ?? null, due_date: d.due_date || null, amount_due: Number(d.balance), currency: d.currency_code ?? null });
  };
  for (const status of ["Status.Open", "Status.Overdue", "Status.PartiallyPaid"]) {
    const bills = await list<Doc>(api, token, "/bills", "bills", { ...q, filter_by: status }, 10).catch(() => [] as Doc[]);
    bills.forEach((b) => add(b, "ACCPAY"));
  }
  // Zoho's status filters overlap (an invoice can be sent and overdue), so several are read and de-duplicated;
  // a filter Zoho doesn't recognise is skipped rather than failing the sync.
  for (const status of ["Status.Unpaid", "Status.Sent", "Status.Viewed", "Status.OverDue", "Status.PartiallyPaid"]) {
    const invs = await list<Doc>(api, token, "/invoices", "invoices", { ...q, filter_by: status }, 10).catch(() => [] as Doc[]);
    invs.forEach((inv) => add(inv, "ACCREC"));
  }

  return { currency: orgInfo.organization?.currency_code ?? null, accounts, expenses, balance, open: [...open.values()] };
}

