import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { runSync } from "@/lib/sync";
import { addDays, localDate } from "@/lib/dates";
import { syncInstalledStores } from "@/lib/onboarding";
import { syncPartnerTransactions } from "@/lib/affiliates";
import { syncAllAmazon } from "@/lib/amazon-sync";
import { syncAllAmazonAds } from "@/lib/amazon-ads";
import { syncAllTakealot } from "@/lib/takealot";
import { syncAllNoon } from "@/lib/noon";
import { syncAllAccounting } from "@/lib/accounting";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Nightly: re-pull the last 3 days so late refunds, cancellations and Meta's
// delayed attribution are picked up, then recompute.
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const today = localDate(new Date(), process.env.SHOP_TIMEZONE ?? "Africa/Johannesburg");
  const result = await runSync(addDays(today, -3), today);
  // Then every store that installed Margewise from the App Store (Shopify data only).
  let stores: unknown[] = [];
  try { stores = await syncInstalledStores(); } catch (e) { result.errors.push(`stores: ${e}`); }
  // Margewise's own subscription sales from the Partner API, for affiliate commission.
  let affiliateSales: unknown = null;
  try { affiliateSales = await syncPartnerTransactions(); } catch (e) { result.errors.push(`affiliate sales: ${e}`); }
  // Amazon sales, fees and refunds for every connected seller account.
  let amazon: unknown = null;
  try { amazon = await syncAllAmazon(); } catch (e) { result.errors.push(`amazon: ${e}`); }
  let amazonAds: unknown = null;
  try { amazonAds = await syncAllAmazonAds(today); } catch (e) { result.errors.push(`amazon ads: ${e}`); }
  let takealot: unknown = null;
  try { takealot = await syncAllTakealot(); } catch (e) { result.errors.push(`takealot: ${e}`); }
  let noon: unknown = null;
  try { noon = await syncAllNoon(); } catch (e) { result.errors.push(`noon: ${e}`); }
  let accounting: unknown = null;
  try { accounting = await syncAllAccounting(); } catch (e) { result.errors.push(`accounting: ${e}`); }
  return NextResponse.json({ ...result, stores, affiliateSales, amazon, amazonAds, takealot, noon, accounting }, { status: result.errors.length ? 207 : 200 });
}
