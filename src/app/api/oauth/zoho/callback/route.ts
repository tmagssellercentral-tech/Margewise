import { after } from "next/server";
import { readState } from "@/lib/meta-connect";
import { completeZohoConnection } from "@/lib/zoho";
import { syncAccounting } from "@/lib/accounting";
import { resultPage as page } from "@/lib/oauth-page";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Zoho sends the merchant back here, with their data centre's accounts server, after they allow Margewise to read Zoho Books. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise and click Connect Zoho Books again.");
  const { data: shop } = await db().from("shops").select("*").eq("id", shopId).maybeSingle();
  const handle = shop?.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  const back = handle ? `https://admin.shopify.com/store/${handle}/apps/${process.env.SHOPIFY_APP_HANDLE ?? "margewise-1"}/settings?tab=accounting` : undefined;
  if (url.searchParams.get("error")) return page("Zoho Books wasn’t connected", "You cancelled the Zoho Books sign-in, so nothing was connected.", back);
  const code = url.searchParams.get("code");
  if (!code) return page("Zoho Books wasn’t connected", "Zoho Books didn’t return a sign-in code. Please try again.", back);
  try {
    const r = await completeZohoConnection(shopId, code, url.searchParams.get("accounts-server"));
    if (r.chosen && shop) after(() => syncAccounting({ ...shop, vat_rate: Number(shop.vat_rate) }).catch((e) => console.error("zoho first load", e)));
    const msg = r.tenants === 0 ? "You’re signed in, but this Zoho account has no Zoho Books organisation."
      : r.chosen ? "Your Zoho Books organisation is connected. Margewise is reading your last 12 months of overheads and your bank balance; go back to Margewise to check how each account is used."
      : `You have ${r.tenants} Zoho Books organisations. Go back to Margewise and choose the one for this store.`;
    return page("Zoho Books connected", msg, back);
  } catch (e) {
    console.error("zoho connect", e);
    return page("Zoho Books wasn’t connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
