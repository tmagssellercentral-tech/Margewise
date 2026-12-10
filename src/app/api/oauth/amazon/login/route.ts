import { resultPage as page } from "@/lib/oauth-page";

export const dynamic = "force-dynamic";

/** Login URI for sellers who start from the Amazon Selling Partner Appstore. Margewise lives inside the
 *  Shopify admin, so the connection is started from there, where we know which store it belongs to. */
export async function GET() {
  return page("Connect Amazon from Margewise",
    "Margewise connects to Amazon from inside your Shopify admin. Install Margewise from the Shopify App Store (apps.shopify.com/margewise), then open <b>Settings → Marketplaces</b> and click <b>Connect Amazon</b>.",
    "https://apps.shopify.com/margewise");
}
