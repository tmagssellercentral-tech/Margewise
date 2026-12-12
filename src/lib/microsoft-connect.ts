// "Connect Microsoft Ads" (Bing) for stores that installed Margewise from the App Store: Microsoft
// identity sign-in with the Microsoft Advertising scope, a refresh token stored encrypted (saved again
// whenever Microsoft issues a new one), and the ad accounts the store chooses. Spend comes from the
// Reporting API (REST): one daily campaign report per account, downloaded as a zipped CSV.

import JSZip from "jszip";
import { db, type Shop } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { makeState } from "./meta-connect";
import { parseCsv, parseAmount } from "./csv";
import type { CampaignDay } from "./meta";

const CLIENT_ID = () => process.env.MICROSOFT_ADS_CLIENT_ID ?? "";
const SECRET = () => {
  const s = process.env.MICROSOFT_ADS_CLIENT_SECRET;
  if (!s) throw new Error("MICROSOFT_ADS_CLIENT_SECRET is not set");
  return s;
};
const DEV_TOKEN = () => process.env.MICROSOFT_ADS_DEVELOPER_TOKEN ?? "";
const SCOPE = "https://ads.microsoft.com/msads.manage offline_access";
export const MICROSOFT_REDIRECT = () => process.env.MICROSOFT_ADS_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/microsoft/callback";
export const microsoftConnectAvailable = () => Boolean(CLIENT_ID() && process.env.MICROSOFT_ADS_CLIENT_SECRET && DEV_TOKEN());

const CUSTOMER_API = "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13";
const REPORTING_API = "https://reporting.api.bingads.microsoft.com/Reporting/v13";

/** Microsoft's sign-in. Opened in a new tab: it can't load inside the Shopify admin. */
export function microsoftLoginUrl(shopId: string): string {
  const q = new URLSearchParams({
    client_id: CLIENT_ID(), response_type: "code", redirect_uri: MICROSOFT_REDIRECT(), response_mode: "query",
    scope: SCOPE, state: makeState(shopId), prompt: "select_account",
  });
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${q}`;
}

interface TokenResponse { access_token: string; refresh_token?: string }

async function tokenRequest(form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID(), client_secret: SECRET(), scope: SCOPE, ...form }),
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(form.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)
      ? "Microsoft sign-in was revoked or expired: reconnect Microsoft Ads in Settings → Ad platforms"
      : `Microsoft token request failed (${res.status}): ${body.error_description?.split("\r\n")[0] ?? JSON.stringify(body).slice(0, 200)}`);
  }
  return body as TokenResponse;
}

/** A JSON call to the Microsoft Advertising API. */
async function msPost<T>(url: string, token: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, DeveloperToken: DEV_TOKEN(), "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 3000 * (attempt + 1))); continue; }
    const b = await res.json().catch(() => ({}));
    const errs = [...(b.OperationErrors ?? []), ...(b.Errors ?? []), ...(b.BatchErrors ?? [])];
    if (!res.ok || (errs.length && !b.ReportRequestId && !b.ReportRequestStatus && !b.Accounts && !b.User)) {
      throw new MsError(errs[0]?.ErrorCode ?? String(res.status), `Microsoft Ads ${url.split("/v13/")[1]}: ${errs[0]?.Message ?? JSON.stringify(b).slice(0, 200)}`);
    }
    return b as T;
  }
}

class MsError extends Error { constructor(public code: string, message: string) { super(message); } }

export interface MicrosoftAccount { id: string; name: string; currency: string; active: boolean; customerId: string }

/** Every ad account the signed-in user can see. */
async function listAccounts(token: string): Promise<MicrosoftAccount[]> {
  const me = await msPost<{ User?: { Id?: number } }>(`${CUSTOMER_API}/User/Query`, token, { UserId: null });
  if (!me.User?.Id) return [];
  const out: MicrosoftAccount[] = [];
  for (let page = 0; page < 20; page++) {
    const r = await msPost<{ Accounts?: { Id: number; Name: string; CurrencyCode?: string; ParentCustomerId: number; AccountLifeCycleStatus?: string }[] }>(
      `${CUSTOMER_API}/Accounts/Search`, token,
      { Predicates: [{ Field: "UserId", Operator: "Equals", Value: String(me.User.Id) }], Ordering: null, PageInfo: { Index: page, Size: 100 } },
    );
    for (const a of r.Accounts ?? []) {
      out.push({ id: String(a.Id), name: a.Name, currency: a.CurrencyCode ?? "", customerId: String(a.ParentCustomerId), active: !/inactive|paused|draft/i.test(a.AccountLifeCycleStatus ?? "") });
    }
    if ((r.Accounts ?? []).length < 100) break;
  }
  return out;
}

/** Swaps the sign-in code for tokens, lists the ad accounts and saves the connection. */
export async function completeMicrosoftConnection(shopId: string, code: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: MICROSOFT_REDIRECT() });
  if (!t.refresh_token) throw new Error("Microsoft didn't return a refresh token");
  const accounts = await listAccounts(t.access_token);
  const chosen = accounts.length === 1 ? [accounts[0].id] : [];
  const { error } = await db().from("ad_connections").upsert({
    shop_id: shopId, platform: "microsoft", token_enc: encrypt(t.refresh_token), token_expires_at: null,
    connected_as: null, available_accounts: accounts, account_ids: chosen, updated_at: new Date().toISOString(),
  }, { onConflict: "shop_id,platform" });
  if (error) throw new Error(error.message);
  return { accounts: accounts.length, chosen: chosen.length };
}

const ymd = (d: string) => ({ Year: Number(d.slice(0, 4)), Month: Number(d.slice(5, 7)), Day: Number(d.slice(8, 10)) });

/** One account's daily campaign spend and revenue (Microsoft's conversion value) for a date range. */
export async function fetchMicrosoftCampaignDays(token: string, accounts: MicrosoftAccount[], from: string, to: string): Promise<CampaignDay[]> {
  const out: CampaignDay[] = [];
  for (const a of accounts) {
    const headers = { CustomerId: a.customerId, CustomerAccountId: a.id };
    const request = {
      Type: "CampaignPerformanceReportRequest", Format: "Csv", FormatVersion: "2.0", ReportName: "Margewise daily campaigns",
      ExcludeColumnHeaders: false, ExcludeReportHeader: true, ExcludeReportFooter: true, ReturnOnlyCompleteData: false, Aggregation: "Daily",
      Columns: ["TimePeriod", "AccountId", "CampaignId", "CampaignName", "Spend", "Revenue", "CurrencyCode"],
      Scope: { AccountIds: [Number(a.id)] },
      Time: { CustomDateRangeStart: ymd(from), CustomDateRangeEnd: ymd(to), PredefinedTime: null, ReportTimeZone: null },
    };
    let submitted: { ReportRequestId?: string };
    try {
      submitted = await msPost(`${REPORTING_API}/GenerateReport/Submit`, token, { ReportRequest: request }, headers);
    } catch (e) {
      // Some API versions take the request without the wrapper.
      if (e instanceof MsError && e.code === "NullRequest") submitted = await msPost(`${REPORTING_API}/GenerateReport/Submit`, token, request, headers);
      else throw e;
    }
    if (!submitted.ReportRequestId) throw new Error("Microsoft Ads didn't accept the report request");
    let url: string | null | undefined;
    for (let i = 0; i < 40; i++) {
      const s = await msPost<{ ReportRequestStatus?: { Status?: string; ReportDownloadUrl?: string | null } }>(
        `${REPORTING_API}/GenerateReport/Poll`, token, { ReportRequestId: submitted.ReportRequestId }, headers);
      const st = s.ReportRequestStatus?.Status;
      if (st === "Success") { url = s.ReportRequestStatus?.ReportDownloadUrl ?? null; break; }
      if (st === "Error") throw new Error("Microsoft Ads couldn't build the report");
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (url === undefined) throw new Error("Microsoft Ads report took too long; it will be tried again on the next sync");
    if (!url) continue; // no activity in the range
    const zip = await JSZip.loadAsync(await (await fetch(url, { cache: "no-store" })).arrayBuffer());
    const file = Object.values(zip.files).find((f) => !f.dir);
    if (!file) continue;
    for (const r of parseCsv(await file.async("string"))) {
      const spend = parseAmount(r.spend ?? "") ?? 0;
      const date = (r.timeperiod ?? "").slice(0, 10);
      if (!spend || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      out.push({
        date, accountId: a.id, campaignId: r.campaignid ?? "", campaignName: r.campaignname ?? r.campaignid ?? "",
        spend, purchaseValue: parseAmount(r.revenue ?? "") ?? 0, currency: r.currencycode || a.currency || undefined,
      });
    }
  }
  return out;
}

/** Pulls a store's Microsoft Ads spend with its own sign-in; null when it hasn't connected or chosen an account. */
export async function storeMicrosoftFetcher(shop: Shop) {
  const { data: c } = await db().from("ad_connections").select("*").eq("shop_id", shop.id).eq("platform", "microsoft").maybeSingle();
  if (!c || !c.account_ids?.length) return null;
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(c.token_enc) });
  if (t.refresh_token) {
    await db().from("ad_connections").update({ token_enc: encrypt(t.refresh_token), updated_at: new Date().toISOString() }).eq("id", c.id);
  }
  const accounts = (c.available_accounts as MicrosoftAccount[]).filter((a) => c.account_ids.includes(a.id));
  return (from: string, to: string) => fetchMicrosoftCampaignDays(t.access_token, accounts, from, to);
}
