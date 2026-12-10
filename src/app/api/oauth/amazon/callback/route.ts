import { readAmazonState, completeAmazonConnection } from "@/lib/amazon-connect";
import { REGION_NAMES } from "@/lib/amazon";
import { resultPage as page } from "@/lib/oauth-page";
import { db } from "@/lib/db";
import { after } from "next/server";
import { syncAmazonConnection } from "@/lib/amazon-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function backToMarketplaces(shopId: string) {
  const { data: shop } = await db().from("shops").select("myshopify_domain").eq("id", shopId).maybeSingle();
  const handle = shop?.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  return handle ? `https://admin.shopify.com/store/${handle}/apps/${process.env.SHOPIFY_APP_HANDLE ?? "margewise-1"}/settings?tab=marketplaces` : undefined;
}

/** Seller Central sends the seller back here after they approve Margewise. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const st = readAmazonState(url.searchParams.get("state"));
  if (!st) return page("This link has expired", "Go back to Margewise and click Connect Amazon again.");
  const back = await backToMarketplaces(st.shopId);
  const code = url.searchParams.get("spapi_oauth_code");
  const sellerId = url.searchParams.get("selling_partner_id");
  if (!code || !sellerId) return page("Amazon wasn't connected", "Amazon didn't confirm the authorisation, so nothing was connected. Please try again.", back);
  try {
    const r = await completeAmazonConnection(st.shopId, st.region, sellerId, code);
    after(() => syncAmazonConnection(r.id, 45_000).catch((e) => console.error("amazon first load", e)));
    const where = r.markets.length ? r.markets.map((m) => m.name).join(", ") : `no active marketplaces in ${REGION_NAMES[st.region]}`;
    return page("Amazon connected", `Margewise can now read ${r.storeName ? `<b>${r.storeName.replace(/[<>&"]/g, "")}</b>` : "your Amazon account"} for ${where}. Your last 60 days of Amazon sales and fees are loading now; you can close this tab.`, back);
  } catch (e) {
    console.error("amazon connect", e);
    return page("Amazon wasn't connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
