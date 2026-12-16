import { readState } from "@/lib/meta-connect";
import { amazonAdsAvailable, amazonAdsLoginUrl } from "@/lib/amazon-ads";
import { marketplaceByCode } from "@/lib/amazon";
import { resultPage as page } from "@/lib/oauth-page";
import { getShop, OWNER_DOMAIN } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Opened in a new tab from Settings → Marketplaces: Amazon's sign-in for the region of the chosen marketplace. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise, refresh Settings and click Connect Amazon Ads again.");
  const market = marketplaceByCode(url.searchParams.get("market"));
  if (!market) return page("Choose a marketplace", "Go back to Margewise and choose the marketplace you advertise in.");
  // While Amazon Ads is switched off for merchants, the owner's own store can still connect to test it.
  const ownerTest = amazonAdsAvailable(true) && (await getShop(OWNER_DOMAIN()))?.id === shopId;
  if (!amazonAdsAvailable() && !ownerTest) return page("Amazon Ads isn't ready yet", "The Amazon Ads connection is still being set up. Please try again later.");
  return Response.redirect(amazonAdsLoginUrl(shopId, market.region), 302);
}
