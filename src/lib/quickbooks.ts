// QuickBooks Online, read-only (scope com.intuit.quickbooks.accounting; Margewise only reads).
// Shared logic (mapping, fixed costs, storage) lives in accounting.ts.

import { makeState } from "./meta-connect";
import { monthStart, num, saveConnection, shiftMonth, type AccountingPull, type OpenItem } from "./accounting";

const CLIENT_ID = () => process.env.QUICKBOOKS_CLIENT_ID ?? "";
const SECRET = () => {
  const s = process.env.QUICKBOOKS_CLIENT_SECRET;
  if (!s) throw new Error("QUICKBOOKS_CLIENT_SECRET is not set");
  return s;
};
export const QB_REDIRECT = () => process.env.QUICKBOOKS_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/quickbooks/callback";
export const quickbooksConnectAvailable = () => Boolean(CLIENT_ID() && process.env.QUICKBOOKS_CLIENT_SECRET);
/** QUICKBOOKS_ENV=sandbox points at Intuit's sandbox companies, for testing with development keys. */
const BASE = () => process.env.QUICKBOOKS_ENV === "sandbox" ? "https://sandbox-quickbooks.api.intuit.com" : "https://quickbooks.api.intuit.com";
const MINOR = "75";

// OAuth endpoints come from Intuit's discovery document (cached for a day), with the published
// endpoints as a fallback if it can't be reached.
const DISCOVERY = () => process.env.QUICKBOOKS_ENV === "sandbox"
  ? "https://developer.api.intuit.com/.well-known/openid_sandbox_configuration"
  : "https://developer.api.intuit.com/.well-known/openid_configuration";
const FALLBACK = { authorization_endpoint: "https://appcenter.intuit.com/connect/oauth2", token_endpoint: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer" };
async function endpoints(): Promise<typeof FALLBACK> {
  try {
    const res = await fetch(DISCOVERY(), { next: { revalidate: 86_400 } });
    const b = await res.json();
    const ok = (u: unknown) => typeof u === "string" && /^https:\/\/[a-z0-9.-]+\.intuit\.com\//.test(u);
    if (res.ok && ok(b.authorization_endpoint) && ok(b.token_endpoint)) return { authorization_endpoint: b.authorization_endpoint, token_endpoint: b.token_endpoint };
  } catch { /* fall back */ }
  return FALLBACK;
}

export async function quickbooksLoginUrl(shopId: string): Promise<string> {
  const q = new URLSearchParams({ client_id: CLIENT_ID(), response_type: "code", scope: "com.intuit.quickbooks.accounting", redirect_uri: QB_REDIRECT(), state: makeState(shopId) });
  return `${(await endpoints()).authorization_endpoint}?${q}`;
}

async function tokenRequest(form: Record<string, string>): Promise<{ access_token: string; refresh_token: string }> {
  const res = await fetch((await endpoints()).token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Authorization: `Basic ${Buffer.from(`${CLIENT_ID()}:${SECRET()}`).toString("base64")}` },
    body: new URLSearchParams(form),
    cache: "no-store",
  });
  const b = await res.json().catch(() => ({}));
  if (!res.ok || !b.access_token) {
    const tid = res.headers.get("intuit_tid");
    console.error("quickbooks token error", { status: res.status, error: b.error, intuit_tid: tid });
    throw new Error(form.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)
      ? "QuickBooks access was removed or expired: reconnect QuickBooks in Settings → Accounting"
      : `QuickBooks sign-in failed (${res.status}): ${b.error_description ?? b.error ?? "no details"}`);
  }
  return b;
}
export const qbRefresh = (refreshToken: string) => tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });

async function qget<T>(token: string, realm: string, path: string, query: Record<string, string> = {}): Promise<T> {
  const url = `${BASE()}/v3/company/${realm}${path}?${new URLSearchParams({ ...query, minorversion: MINOR })}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store" });
    if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    const b = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = b.Fault?.Error?.[0] ?? b.fault?.error?.[0];
      // intuit_tid identifies the request for Intuit support; it is logged and kept in the saved error.
      const tid = res.headers.get("intuit_tid");
      console.error("quickbooks api error", { path, status: res.status, intuit_tid: tid });
      throw new Error(`QuickBooks ${path} ${res.status}: ${err?.Detail ?? err?.Message ?? err?.detail ?? JSON.stringify(b).slice(0, 200)}${tid ? ` (intuit_tid ${tid})` : ""}`);
    }
    return b as T;
  }
}

/** Runs a QuickBooks query, following pages, and returns the entities. */
async function query<T>(token: string, realm: string, entity: string, where = ""): Promise<T[]> {
  const out: T[] = [];
  for (let start = 1; start < 20_000; start += 1000) {
    const r = await qget<{ QueryResponse?: Record<string, T[]> }>(token, realm, "/query", { query: `select * from ${entity}${where ? ` where ${where}` : ""} startposition ${start} maxresults 1000` });
    const page = r.QueryResponse?.[entity] ?? [];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

/** Swaps the sign-in code for tokens. QuickBooks connects exactly one company (the realm) per sign-in. */
export async function completeQuickBooksConnection(shopId: string, code: string, realm: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: QB_REDIRECT() });
  const info = await qget<{ CompanyInfo?: { CompanyName?: string } }>(t.access_token, realm, `/companyinfo/${realm}`).catch(() => ({} as { CompanyInfo?: { CompanyName?: string } }));
  return saveConnection(shopId, "quickbooks", t.refresh_token, [{ id: realm, name: info.CompanyInfo?.CompanyName ?? "QuickBooks company" }]);
}

interface QbCol { ColTitle?: string; ColType?: string; MetaData?: { Name: string; Value: string }[] }
interface QbRow { type?: string; ColData?: { value?: string; id?: string }[]; Rows?: { Row?: QbRow[] }; Header?: unknown; Summary?: unknown }
export interface QbReport { Columns?: { Column?: QbCol[] }; Rows?: { Row?: QbRow[] } }

/** Data rows of a QuickBooks report with an account id, flattened from its nested sections. */
export function qbReportRows(r: QbReport): { id: string; name: string; values: string[] }[] {
  const out: { id: string; name: string; values: string[] }[] = [];
  const walk = (xs?: QbRow[]) => {
    for (const x of xs ?? []) {
      const first = x.ColData?.[0];
      if (x.type === "Data" && first?.id) out.push({ id: first.id, name: first.value ?? "", values: (x.ColData ?? []).slice(1).map((c) => c.value ?? "") });
      walk(x.Rows?.Row);
    }
  };
  walk(r.Rows?.Row);
  return out;
}

/** The month (YYYY-MM-01) each report column covers, or null for the account and total columns. */
export function qbColumnMonths(r: QbReport): (string | null)[] {
  return (r.Columns?.Column ?? []).slice(1).map((c) => {
    const start = c.MetaData?.find((m) => m.Name === "StartDate")?.Value;
    return start && c.ColType === "Money" && !/total/i.test(c.ColTitle ?? "") ? monthStart(start) : null;
  });
}

const OVERHEAD_TYPES = new Set(["Expense", "Other Expense"]);

export async function pullQuickBooks(token: string, realm: string, today: string): Promise<AccountingPull> {
  const prefs = await qget<{ QueryResponse?: { Preferences?: { CurrencyPrefs?: { HomeCurrency?: { value?: string } } }[] } }>(token, realm, "/query", { query: "select * from Preferences" });
  const all = await query<{ Id: string; Name: string; AcctNum?: string; AccountType: string; CurrentBalance?: number; Active?: boolean; CurrencyRef?: { value?: string } }>(token, realm, "Account");
  const accounts = all.filter((a) => OVERHEAD_TYPES.has(a.AccountType)).map((a) => ({ id: a.Id, code: a.AcctNum ?? "", name: a.Name, type: a.AccountType }));

  // Profit and Loss by month: the 11 full months before this one, plus this month to date.
  const cur = monthStart(today);
  const pl = await qget<QbReport>(token, realm, "/reports/ProfitAndLoss", {
    start_date: shiftMonth(cur, -11), end_date: today, summarize_column_by: "Month", accounting_method: "Accrual",
  });
  const months = qbColumnMonths(pl);
  const expenses: AccountingPull["expenses"] = [];
  for (const row of qbReportRows(pl)) {
    row.values.forEach((v, i) => { const m = months[i]; if (m) expenses.push({ month: m, account_id: row.id, amount: num(v) }); });
  }

  // Bank balance today: the current balance of every active bank account.
  const bankAccts = all.filter((a) => a.AccountType === "Bank" && a.Active !== false);
  const balance = bankAccts.reduce((s, a) => s + Number(a.CurrentBalance ?? 0), 0);
  // With multicurrency on, each bank account's balance is in that account's own currency.
  const bankBalances = bankAccts.map((a) => ({ amount: Number(a.CurrentBalance ?? 0), currency: a.CurrencyRef?.value ?? null }));

  // Unpaid bills (cash out) and invoices (cash in). Ids are only unique per entity, so they're prefixed.
  type Doc = { Id: string; DocNumber?: string; DueDate?: string; Balance?: number; CurrencyRef?: { value?: string }; VendorRef?: { name?: string }; CustomerRef?: { name?: string } };
  const open: OpenItem[] = [];
  for (const b of await query<Doc>(token, realm, "Bill", "Balance > '0'")) {
    open.push({ invoice_id: `bill:${b.Id}`, type: "ACCPAY", contact: b.VendorRef?.name ?? null, number: b.DocNumber ?? null, due_date: b.DueDate ?? null, amount_due: Number(b.Balance ?? 0), currency: b.CurrencyRef?.value ?? null });
  }
  for (const inv of await query<Doc>(token, realm, "Invoice", "Balance > '0'")) {
    open.push({ invoice_id: `invoice:${inv.Id}`, type: "ACCREC", contact: inv.CustomerRef?.name ?? null, number: inv.DocNumber ?? null, due_date: inv.DueDate ?? null, amount_due: Number(inv.Balance ?? 0), currency: inv.CurrencyRef?.value ?? null });
  }
  return { currency: prefs.QueryResponse?.Preferences?.[0]?.CurrencyPrefs?.HomeCurrency?.value ?? null, accounts, expenses, balance, bankBalances, open: open.filter((o) => o.amount_due) };
}
