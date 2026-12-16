// Amazon Ads (Sponsored Products, Brands and Display): read-only daily cost and attributed sales per
// campaign, through Login with Amazon and the Amazon Ads reporting API. Reports are built by Amazon in
// the background, so a sync requests them, waits a little, and collects any still running next time.

import { gunzipSync } from "node:zlib";
import { db } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { makeState } from "./meta-connect";
import { addDays } from "./dates";
import type { AmazonRegion } from "./amazon";

const CLIENT_ID = () => (process.env.AMAZON_ADS_CLIENT_ID ?? "").trim();
const CLIENT_SECRET = () => {
  const s = process.env.AMAZON_ADS_CLIENT_SECRET?.trim();
  if (!s) throw new Error("AMAZON_ADS_CLIENT_SECRET is not set");
  return s;
};
/** Keys are set and the connection is switched on for merchants. keysOnly: just check the keys (owner testing). */
export const amazonAdsAvailable = (keysOnly = false) => Boolean(CLIENT_ID() && process.env.AMAZON_ADS_CLIENT_SECRET) && (keysOnly || process.env.AMAZON_ADS_ENABLED === "1");
export const AMAZON_ADS_REDIRECT = () => process.env.AMAZON_ADS_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/amazon-ads";

const AUTH_HOST: Record<AmazonRegion, string> = { na: "https://www.amazon.com", eu: "https://eu.account.amazon.com", fe: "https://apac.account.amazon.com" };
const TOKEN_URL: Record<AmazonRegion, string> = { na: "https://api.amazon.com/auth/o2/token", eu: "https://api.amazon.co.uk/auth/o2/token", fe: "https://api.amazon.co.jp/auth/o2/token" };
const API: Record<AmazonRegion, string> = { na: "https://advertising-api.amazon.com", eu: "https://advertising-api-eu.amazon.com", fe: "https://advertising-api-fe.amazon.com" };

/** Amazon's sign-in for the advertiser; opened in a new tab from Settings → Marketplaces. */
export function amazonAdsLoginUrl(shopId: string, region: AmazonRegion): string {
  const q = new URLSearchParams({
    client_id: CLIENT_ID(), scope: "advertising::campaign_management", response_type: "code",
    redirect_uri: AMAZON_ADS_REDIRECT(), state: makeState(`${shopId}:ads:${region}`),
  });
  return `${AUTH_HOST[region]}/ap/oa?${q}`;
}

async function token(region: AmazonRegion, form: Record<string, string>) {
  const res = await fetch(TOKEN_URL[region], {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({ ...form, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET() }),
    cache: "no-store",
  });
  const b = await res.json().catch(() => ({}));
  if (!res.ok || !b.access_token) {
    if (form.grant_type === "refresh_token" && b.error === "invalid_grant") throw new Error("Amazon Ads access was removed or expired: reconnect Amazon Ads in Settings → Marketplaces");
    throw new Error(`Amazon Ads sign-in failed (${res.status}): ${b.error_description ?? b.error ?? "no details"}`);
  }
  return b as { access_token: string; refresh_token?: string };
}

async function ads<T>(region: AmazonRegion, access: string, path: string, init: { method?: string; profile?: string; body?: unknown; type?: string } = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API[region]}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${access}`, "Amazon-Advertising-API-ClientId": CLIENT_ID(),
        ...(init.profile ? { "Amazon-Advertising-API-Scope": init.profile } : {}),
        ...(init.body ? { "Content-Type": init.type ?? "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 3000 * (attempt + 1))); continue; }
    const b = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Amazon Ads ${path} ${res.status}: ${b.details ?? b.message ?? JSON.stringify(b).slice(0, 200)}`);
    return b as T;
  }
}

export interface AdsProfile { id: string; name: string; country: string; currency: string; type: string; timezone: string }

/** Swaps the sign-in code for a refresh token, lists the advertising profiles and saves the connection. */
export async function completeAmazonAdsConnection(shopId: string, region: AmazonRegion, code: string) {
  const t = await token(region, { grant_type: "authorization_code", code, redirect_uri: AMAZON_ADS_REDIRECT() });
  if (!t.refresh_token) throw new Error("Amazon didn't return a refresh token");
  const raw = await ads<{ profileId: number; countryCode: string; currencyCode: string; timezone: string; accountInfo?: { name?: string; type?: string } }[]>(region, t.access_token, "/v2/profiles");
  const profiles: AdsProfile[] = raw.map((p) => ({
    id: String(p.profileId), name: p.accountInfo?.name ?? String(p.profileId), country: p.countryCode,
    currency: p.currencyCode, type: p.accountInfo?.type ?? "seller", timezone: p.timezone,
  }));
  // Seller and vendor profiles are chosen by default; agency profiles hold other businesses' ads.
  const chosen = profiles.filter((p) => p.type !== "agency").map((p) => p.id);
  const { data, error } = await db().from("amazon_ads_connections").upsert({
    shop_id: shopId, region, refresh_token_enc: encrypt(t.refresh_token), profiles, profile_ids: chosen, last_error: null, updated_at: new Date().toISOString(),
  }, { onConflict: "shop_id,region" }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Couldn't save the Amazon Ads connection");
  return { id: data.id as string, profiles: profiles.length, chosen: chosen.length };
}

const PRODUCTS = [
  { product: "SPONSORED_PRODUCTS", type: "spCampaigns", sales: "sales7d", orders: "purchases7d" },
  { product: "SPONSORED_BRANDS", type: "sbCampaigns", sales: "sales", orders: "purchases" },
  { product: "SPONSORED_DISPLAY", type: "sdCampaigns", sales: "sales", orders: "purchases" },
] as const;

interface ReportRow { date: string; campaignId: string | number; campaignName?: string; cost?: number; impressions?: number; clicks?: number; [k: string]: unknown }

/** Collects finished reports, then requests any that are missing, waiting up to the time budget. */
export async function syncAmazonAdsConnection(connectionId: string, today: string, budgetMs = 50_000) {
  const started = Date.now();
  const { data: c, error } = await db().from("amazon_ads_connections").select("*").eq("id", connectionId).single();
  if (error || !c) throw new Error("Amazon Ads connection not found");
  const region = c.region as AmazonRegion;
  try {
    const { access_token } = await token(region, { grant_type: "refresh_token", refresh_token: decrypt(c.refresh_token_enc) });
    const profiles = (c.profiles as AdsProfile[]).filter((p) => (c.profile_ids as string[]).includes(p.id));

    // New reports: the last 3 days every time (attribution settles late), or 60 days on the first load.
    const { count } = await db().from("amazon_ads_daily").select("date", { count: "exact", head: true }).eq("connection_id", c.id);
    const { data: pending } = await db().from("amazon_ads_reports").select("id").eq("connection_id", c.id).eq("status", "PENDING");
    if (!pending?.length) {
      const windows: [string, string][] = count ? [[addDays(today, -3), addDays(today, -1)]] : [[addDays(today, -60), addDays(today, -31)], [addDays(today, -30), addDays(today, -1)]];
      for (const p of profiles) for (const w of windows) for (const k of PRODUCTS) {
        try {
          const r = await ads<{ reportId: string }>(region, access_token, "/reporting/reports", {
            method: "POST", profile: p.id, type: "application/vnd.createasyncreportrequest.v3+json",
            body: {
              name: `Margewise ${k.type} ${w[0]}`, startDate: w[0], endDate: w[1],
              configuration: { adProduct: k.product, groupBy: ["campaign"], reportTypeId: k.type, timeUnit: "DAILY", format: "GZIP_JSON",
                columns: ["date", "campaignId", "campaignName", "cost", "impressions", "clicks", k.sales, k.orders] },
            },
          });
          await db().from("amazon_ads_reports").insert({ connection_id: c.id, profile_id: p.id, ad_product: k.product, report_id: r.reportId, start_date: w[0], end_date: w[1] });
        } catch (e) {
          // An advertiser without Sponsored Brands or Display gets an error for those; skip them.
          if (k.product === "SPONSORED_PRODUCTS") throw e;
        }
      }
    }

    // Collect whatever is ready, checking again every 10 seconds within the budget.
    let left = 0, stored = 0;
    for (;;) {
      const { data: open } = await db().from("amazon_ads_reports").select("*").eq("connection_id", c.id).eq("status", "PENDING");
      left = open?.length ?? 0;
      for (const rep of open ?? []) {
        const s = await ads<{ status: string; url?: string; failureReason?: string }>(region, access_token, `/reporting/reports/${rep.report_id}`, { profile: rep.profile_id });
        if (s.status === "COMPLETED" && s.url) {
          const file = await fetch(s.url, { cache: "no-store" });
          const rows = JSON.parse(gunzipSync(Buffer.from(await file.arrayBuffer())).toString("utf8")) as ReportRow[];
          const k = PRODUCTS.find((x) => x.product === rep.ad_product)!;
          const prof = (c.profiles as AdsProfile[]).find((p) => p.id === rep.profile_id);
          const out = rows.map((r) => ({
            connection_id: c.id, shop_id: c.shop_id, profile_id: rep.profile_id, date: r.date, ad_product: rep.ad_product,
            campaign_id: String(r.campaignId), campaign_name: r.campaignName ?? null, cost: Number(r.cost ?? 0),
            sales: Number(r[k.sales] ?? 0), orders: Number(r[k.orders] ?? 0), impressions: Number(r.impressions ?? 0), clicks: Number(r.clicks ?? 0),
            currency: prof?.currency ?? null, marketplace: prof?.country ?? null,
          }));
          for (let i = 0; i < out.length; i += 500) {
            const { error: e } = await db().from("amazon_ads_daily").upsert(out.slice(i, i + 500), { onConflict: "profile_id,date,ad_product,campaign_id" });
            if (e) throw new Error(e.message);
          }
          stored += out.length;
          await db().from("amazon_ads_reports").update({ status: "COMPLETED", finished_at: new Date().toISOString() }).eq("id", rep.id);
          left--;
        } else if (s.status === "FAILED") {
          await db().from("amazon_ads_reports").update({ status: "FAILED", finished_at: new Date().toISOString() }).eq("id", rep.id);
          left--;
        }
      }
      if (left === 0 || Date.now() - started > budgetMs) break;
      await new Promise((r) => setTimeout(r, 10_000));
    }
    await db().from("amazon_ads_connections").update({ last_sync_at: new Date().toISOString(), last_error: null }).eq("id", c.id);
    return { stored, stillBuilding: left };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("amazon_ads_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString() }).eq("id", c.id);
    throw e;
  }
}

export async function syncAllAmazonAds(today: string, budgetMs = 90_000) {
  const started = Date.now();
  const { data } = await db().from("amazon_ads_connections").select("id").order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { id: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    const left = budgetMs - (Date.now() - started);
    if (left < 20_000) break;
    try { out.push({ id: c.id, ok: true, detail: await syncAmazonAdsConnection(c.id, today, Math.min(left - 10_000, 60_000)) }); }
    catch (e) { out.push({ id: c.id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}
