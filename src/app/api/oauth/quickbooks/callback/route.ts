import { after } from "next/server";
import { readState } from "@/lib/meta-connect";
import { completeQuickBooksConnection } from "@/lib/quickbooks";
import { syncAccounting } from "@/lib/accounting";
import { resultPage as page } from "@/lib/oauth-page";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Intuit sends the merchant back here, with the company (realm) id, after they allow Margewise to read QuickBooks. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise and click Connect QuickBooks again.");
  const { data: shop } = await db().from("shops").select("*").eq("id", shopId).maybeSingle();
  const handle = shop?.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  const back = handle ? `https://admin.shopify.com/store/${handle}/apps/${process.env.SHOPIFY_APP_HANDLE ?? "margewise-1"}/settings?tab=accounting` : undefined;
  if (url.searchParams.get("error")) return page("QuickBooks wasn’t connected", "You cancelled the QuickBooks sign-in, so nothing was connected.", back);
  const code = url.searchParams.get("code");
  if (!code) return page("QuickBooks wasn’t connected", "QuickBooks didn’t return a sign-in code. Please try again.", back);
  const realm = url.searchParams.get("realmId");
  if (!realm) return page("QuickBooks wasn’t connected", "QuickBooks didn’t say which company you chose. Please try again.", back);
  try {
    const r = await completeQuickBooksConnection(shopId, code, realm);
    if (r.chosen && shop) after(() => syncAccounting({ ...shop, vat_rate: Number(shop.vat_rate) }).catch((e) => console.error("quickbooks first load", e)));
    const msg = "Your QuickBooks company is connected. Margewise is reading your last 12 months of overheads and your bank balance; go back to Margewise to check how each account is used.";
    return page("QuickBooks connected", msg, back);
  } catch (e) {
    console.error("quickbooks connect", e);
    return page("QuickBooks wasn’t connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
