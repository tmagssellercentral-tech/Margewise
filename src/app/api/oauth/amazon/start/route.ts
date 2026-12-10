import { readState } from "@/lib/meta-connect";
import { consentUrl } from "@/lib/amazon-connect";
import { amazonConnectAvailable, marketplaceByCode } from "@/lib/amazon";
import { resultPage as page } from "@/lib/oauth-page";

export const dynamic = "force-dynamic";

/** Opened in a new tab from Settings → Marketplaces: sends the seller to the Seller Central they chose. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise, refresh Settings and click Connect Amazon again.");
  const market = marketplaceByCode(url.searchParams.get("market"));
  if (!market) return page("Choose a marketplace", "Go back to Margewise and choose the Amazon marketplace you sell on.");
  if (!amazonConnectAvailable()) return page("Amazon isn't ready yet", "The Amazon connection is still being set up. Please try again later.");
  return Response.redirect(consentUrl(shopId, market.code), 302);
}
