import { after } from "next/server";
import { readState } from "@/lib/meta-connect";
import { completeAmazonAdsConnection, syncAmazonAdsConnection } from "@/lib/amazon-ads";
import { resultPage as page } from "@/lib/oauth-page";
import { db } from "@/lib/db";
import { localDate } from "@/lib/dates";
import type { AmazonRegion } from "@/lib/amazon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Amazon sends the advertiser back here after they approve read-only access to their Amazon Ads. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const [shopId, kind, region] = readState(url.searchParams.get("state"))?.split(":") ?? [];
  if (!shopId || kind !== "ads" || !["na", "eu", "fe"].includes(region)) return page("This link has expired", "Go back to Margewise and click Connect Amazon Ads again.");
  const { data: shop } = await db().from("shops").select("myshopify_domain, timezone").eq("id", shopId).maybeSingle();
  const handle = shop?.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  const back = handle ? `https://admin.shopify.com/store/${handle}/apps/${process.env.SHOPIFY_APP_HANDLE ?? "margewise-1"}/settings?tab=marketplaces` : undefined;
  if (url.searchParams.get("error")) return page("Amazon Ads wasn't connected", "You cancelled the Amazon sign-in, so nothing was connected.", back);
  const code = url.searchParams.get("code");
  if (!code) return page("Amazon Ads wasn't connected", "Amazon didn't return a sign-in code. Please try again.", back);
  try {
    const r = await completeAmazonAdsConnection(shopId, region as AmazonRegion, code);
    const today = localDate(new Date(), shop?.timezone ?? "UTC");
    if (r.chosen) after(() => syncAmazonAdsConnection(r.id, today, 45_000).catch((e) => console.error("amazon ads first load", e)));
    const msg = r.profiles === 0
      ? "You're signed in, but this Amazon login has no advertising accounts. Sign in with the login that runs your Amazon ads."
      : `Found ${r.profiles} Amazon advertising account${r.profiles === 1 ? "" : "s"}. Margewise is loading your last 60 days of ad spend and sales; you can close this tab.`;
    return page("Amazon Ads connected", msg, back);
  } catch (e) {
    console.error("amazon ads connect", e);
    return page("Amazon Ads wasn't connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
