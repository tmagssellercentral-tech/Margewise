// Xero, read-only. Shared logic (mapping, fixed costs, storage) lives in accounting.ts.

import { makeState } from "./meta-connect";
import { lastDay, monthStart, num, saveConnection, shiftMonth, type AccountingPull, type OpenItem } from "./accounting";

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
export const xeroRefresh = (refreshToken: string) => tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });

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

/** Swaps the sign-in code for tokens and saves the organisations the user allowed. */
export async function completeXeroConnection(shopId: string, code: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: XERO_REDIRECT() });
  const conns = await xget<{ tenantId: string; tenantName: string; tenantType: string }[]>(t.access_token, null, "https://api.xero.com/connections");
  const tenants = conns.filter((c) => c.tenantType === "ORGANISATION").map((c) => ({ id: c.tenantId, name: c.tenantName }));
  return saveConnection(shopId, "xero", t.refresh_token, tenants);
}

interface ReportCell { Value?: string; Attributes?: { Id: string; Value: string }[] }
interface ReportRow { RowType: string; Title?: string; Cells?: ReportCell[]; Rows?: ReportRow[] }
interface Report { Reports?: { Rows?: ReportRow[] }[] }

export const xDate = (s?: string) => {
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

const OVERHEAD_TYPES = new Set(["EXPENSE", "OVERHEADS"]);

export async function pullXero(token: string, tenant: string, today: string): Promise<AccountingPull> {
  const org = await xget<{ Organisations?: { BaseCurrency?: string }[] }>(token, tenant, "/Organisation");
  const accountsRes = await xget<{ Accounts?: { AccountID: string; Code?: string; Name: string; Type: string }[] }>(token, tenant, "/Accounts");
  const accounts = (accountsRes.Accounts ?? []).filter((a) => OVERHEAD_TYPES.has(a.Type)).map((a) => ({ id: a.AccountID, code: a.Code ?? "", name: a.Name, type: a.Type }));
  const ids = new Set(accounts.map((a) => a.id));

  // Profit and Loss: this month to date, then the 11 months before it, one column each.
  const cur = monthStart(today);
  const pl = await xget<Report>(token, tenant, "/Reports/ProfitAndLoss", { fromDate: cur, toDate: lastDay(cur), periods: "11", timeframe: "MONTH", standardLayout: "true" });
  const expenses: AccountingPull["expenses"] = [];
  for (const r of rows(pl)) {
    const id = r.Cells?.[0]?.Attributes?.find((a) => a.Id === "account")?.Value;
    if (!id || !ids.has(id)) continue;
    (r.Cells ?? []).slice(1, 13).forEach((cell, i) => expenses.push({ month: shiftMonth(cur, -i), account_id: id, amount: num(cell.Value) }));
  }

  // Bank balance today: the total of the closing balances in the Bank Summary.
  const bank = await xget<Report>(token, tenant, "/Reports/BankSummary", { fromDate: today, toDate: today });
  const balance = rows(bank).reduce((s, r) => s + num(r.Cells?.at(-1)?.Value), 0);

  // Unpaid bills (cash out) and sales invoices (cash in), with due dates.
  const open: OpenItem[] = [];
  for (const type of ["ACCPAY", "ACCREC"] as const) {
    for (let page = 1; page <= 20; page++) {
      const r = await xget<{ Invoices?: { InvoiceID: string; InvoiceNumber?: string; Contact?: { Name?: string }; DueDate?: string; DueDateString?: string; AmountDue?: number; CurrencyCode?: string }[] }>(
        token, tenant, "/Invoices", { where: `Type=="${type}" AND Status=="AUTHORISED"`, page: String(page), summaryOnly: "true" });
      for (const inv of r.Invoices ?? []) {
        if (!inv.AmountDue) continue;
        open.push({ invoice_id: inv.InvoiceID, type, contact: inv.Contact?.Name ?? null, number: inv.InvoiceNumber ?? null,
          due_date: xDate(inv.DueDateString ?? inv.DueDate), amount_due: inv.AmountDue, currency: inv.CurrencyCode ?? null });
      }
      if ((r.Invoices ?? []).length < 100) break;
    }
  }
  return { currency: org.Organisations?.[0]?.BaseCurrency ?? null, accounts, expenses, balance, open };
}
