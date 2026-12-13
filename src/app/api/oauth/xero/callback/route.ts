import { after } from "next/server";
import { readState } from "@/lib/meta-connect";
import { completeXeroConnection } from "@/lib/xero";
import { syncAccounting } from "@/lib/accounting";
import { resultPage as page } from "@/lib/oauth-page";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Xero sends the merchant back here after they allow Margewise to read their organisation. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise and click Connect Xero again.");
  const { data: shop } = await db().from("shops").select("*").eq("id", shopId).maybeSingle();
  const handle = shop?.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  const back = handle ? `https://admin.shopify.com/store/${handle}/apps/${process.env.SHOPIFY_APP_HANDLE ?? "margewise-1"}/settings?tab=accounting` : undefined;
  if (url.searchParams.get("error")) return page("Xero wasn’t connected", "You cancelled the Xero sign-in, so nothing was connected.", back);
  const code = url.searchParams.get("code");
  if (!code) return page("Xero wasn’t connected", "Xero didn’t return a sign-in code. Please try again.", back);
  try {
    const r = await completeXeroConnection(shopId, code);
    if (r.chosen && shop) after(() => syncAccounting({ ...shop, vat_rate: Number(shop.vat_rate) }).catch((e) => console.error("xero first load", e)));
    const msg = r.tenants === 0 ? "You’re signed in, but no Xero organisation was shared. Connect again and tick your organisation."
      : r.chosen ? "Your Xero organisation is connected. Margewise is reading your last 12 months of overheads and your bank balance; go back to Margewise to check how each account is used."
      : `You shared ${r.tenants} Xero organisations. Go back to Margewise and choose the one for this store.`;
    return page("Xero connected", msg, back);
  } catch (e) {
    console.error("xero connect", e);
    return page("Xero wasn’t connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
