import { after } from "next/server";
import { readState } from "@/lib/meta-connect";
import { completeMicrosoftConnection } from "@/lib/microsoft-connect";
import { backToSettings, loadConnectedSpend, resultPage as page } from "@/lib/oauth-page";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Microsoft sends the store back here after it approves access to its Microsoft Advertising accounts. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopId = readState(url.searchParams.get("state"));
  if (!shopId) return page("This link has expired", "Go back to Margewise and click Connect Microsoft Ads again.");
  const back = await backToSettings(shopId);
  if (url.searchParams.get("error")) return page("Microsoft Ads wasn’t connected", "You cancelled the Microsoft sign-in, so nothing was connected.", back);
  const code = url.searchParams.get("code");
  if (!code) return page("Microsoft Ads wasn’t connected", "Microsoft didn’t return a sign-in code. Please try again.", back);
  try {
    const r = await completeMicrosoftConnection(shopId, code);
    if (r.chosen) after(() => loadConnectedSpend(shopId, "microsoft").catch((e) => console.error("microsoft first load", e)));
    const msg = r.accounts === 0
      ? "You're signed in, but this Microsoft account has no Microsoft Advertising accounts. Sign in with the account that manages your Microsoft Ads."
      : r.chosen ? "Your Microsoft Ads account is connected. Margewise will load your Microsoft Ads spend shortly; you can close this tab."
      : `Found ${r.accounts} Microsoft Ads accounts. Go back to Margewise and choose which ones belong to this store.`;
    return page("Microsoft Ads connected", msg, back);
  } catch (e) {
    console.error("microsoft connect", e);
    return page("Microsoft Ads wasn’t connected", "Something went wrong while connecting. Please try again, or email support@margewise.io.", back);
  }
}
