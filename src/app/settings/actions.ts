"use server";

// Settings writes. Every action resolves the shop on the server (never from the form),
// validates input, then recomputes recent daily results so reports pick up the change.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, getShop } from "@/lib/db";
import { CSV_ACCOUNT, recompute } from "@/lib/sync";
import { courierRows, spendRows, type SpendRow } from "@/lib/csv";
import { dailyRates } from "@/lib/fx";
import { FEE_PRESETS } from "@/lib/fee-presets";
import { addDays, isYmd, localDate } from "@/lib/dates";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string, fallback = 0) => {
  const v = Number(str(f, k).replace(/[\s,]/g, ""));
  return Number.isFinite(v) ? v : fallback;
};
const optNum = (f: FormData, k: string) => (str(f, k) === "" ? null : num(f, k));
const bool = (f: FormData, k: string) => f.get(k) === "on";

async function done(paths: string[] = ["/settings", "/", "/orders"]) {
  const shop = await getShop();
  const today = localDate(new Date(), shop.timezone);
  // Keep stored daily results (used by reports) in line with the new settings.
  await recompute(shop, addDays(today, -120), today);
  for (const p of paths) revalidatePath(p);
}

async function must<T extends { error: { message: string } | null }>(q: PromiseLike<T>) {
  const r = await q;
  if (r.error) throw new Error(r.error.message);
  return r;
}

async function _saveStore(f: FormData) {
  const shop = await getShop();
  const country = str(f, "country").toUpperCase();
  const currency = str(f, "currency").toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new Error("Country must be a 2-letter code, e.g. ZA, US, GB");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a 3-letter code, e.g. ZAR, USD");
  const mode = str(f, "tax_mode") === "shopify" ? "shopify" : "rate";
  await must(
    db().from("shops").update({
      name: str(f, "name") || shop.name,
      country,
      currency,
      timezone: str(f, "timezone") || shop.timezone,
      tax_mode: mode,
      vat_registered: bool(f, "vat_registered"),
      vat_rate: num(f, "vat_rate") / 100,
      prices_include_vat: bool(f, "prices_include_vat"),
    }).eq("id", shop.id),
  );
  await must(
    db().from("shop_settings").update({ ad_spend_includes_vat: bool(f, "ad_spend_includes_vat"), updated_at: new Date().toISOString() }).eq("shop_id", shop.id),
  );
  await done();
}

async function _saveFeeRule(f: FormData) {
  const shop = await getShop();
  const row = {
    shop_id: shop.id,
    gateway_match: str(f, "gateway_match"),
    pct: num(f, "pct") / 100,
    fixed_fee: num(f, "fixed_fee"),
    min_fee: num(f, "min_fee"),
    max_fee: optNum(f, "max_fee"),
    note: str(f, "note") || null,
  };
  if (!row.gateway_match) throw new Error("Enter the payment method name as it appears on Shopify orders");
  const id = str(f, "id");
  if (id) await must(db().from("payment_fee_rules").update(row).eq("id", id).eq("shop_id", shop.id));
  else await must(db().from("payment_fee_rules").insert(row));
  await done();
}

async function _applyFeePreset(f: FormData) {
  const shop = await getShop();
  const pack = FEE_PRESETS.find((p) => p.key === str(f, "preset"));
  if (!pack) throw new Error("Pick a region");
  const { data: existing } = await must(db().from("payment_fee_rules").select("gateway_match").eq("shop_id", shop.id));
  const have = new Set(((existing ?? []) as { gateway_match: string }[]).map((r) => r.gateway_match.toLowerCase()));
  const add = pack.rules.filter((r) => !have.has(r.gatewayMatch.toLowerCase()));
  if (pack.currency !== shop.currency && add.some((r) => r.fixedFee || r.minFee || r.maxFee))
    throw new Error(`The ${pack.name} fixed fees are in ${pack.currency}, but your store sells in ${shop.currency}. Add these rules by hand in ${shop.currency} instead.`);
  if (add.length)
    await must(db().from("payment_fee_rules").insert(add.map((r) => ({
      shop_id: shop.id, gateway_match: r.gatewayMatch, pct: r.pct, fixed_fee: r.fixedFee, min_fee: r.minFee ?? 0, max_fee: r.maxFee ?? null, note: r.note,
    }))));
  await done();
}

async function _saveTxnFee(f: FormData) {
  const shop = await getShop();
  const pct = num(f, "shopify_txn_fee_pct");
  if (pct < 0 || pct > 5) throw new Error("Shopify's transaction fee is between 0% and 2%");
  await must(db().from("shop_settings").update({ shopify_txn_fee_pct: pct / 100, updated_at: new Date().toISOString() }).eq("shop_id", shop.id));
  await done();
}

async function _deleteFeeRule(f: FormData) {
  const shop = await getShop();
  await must(db().from("payment_fee_rules").delete().eq("id", str(f, "id")).eq("shop_id", shop.id));
  await done();
}

async function _saveShipping(f: FormData) {
  const shop = await getShop();
  await must(
    db().from("shop_settings").update({
      packaging_per_order: num(f, "packaging_per_order"),
      fulfilment_per_order: num(f, "fulfilment_per_order"),
      return_handling_per_order: num(f, "return_handling_per_order"),
      courier_standard: num(f, "courier_standard"),
      courier_bulky: num(f, "courier_bulky"),
      courier_return_standard: num(f, "courier_return_standard"),
      courier_return_bulky: num(f, "courier_return_bulky"),
      updated_at: new Date().toISOString(),
    }).eq("shop_id", shop.id),
  );
  await done();
}

async function _saveCourierRule(f: FormData) {
  const shop = await getShop();
  const zone = str(f, "zone");
  const z = /^(domestic|international)$/i.test(zone) ? zone.toLowerCase() : zone.toUpperCase();
  if (!/^(domestic|international|[A-Z]{2})$/.test(z)) throw new Error("Zone must be domestic, international or a 2-letter country code");
  const row = {
    shop_id: shop.id,
    zone: z,
    parcel_size: str(f, "parcel_size") === "bulky" ? "bulky" : "standard",
    cost: num(f, "cost"),
    return_cost: num(f, "return_cost"),
    courier: str(f, "courier") || null,
  };
  await must(db().from("courier_rules").upsert(row, { onConflict: "shop_id,zone,parcel_size" }));
  await done();
}

async function _deleteCourierRule(f: FormData) {
  const shop = await getShop();
  await must(db().from("courier_rules").delete().eq("id", str(f, "id")).eq("shop_id", shop.id));
  await done();
}

async function _saveProduct(f: FormData) {
  const shop = await getShop();
  const sku = str(f, "sku");
  if (!sku) throw new Error("Missing SKU");
  await must(
    db().from("product_settings").upsert(
      { shop_id: shop.id, sku, parcel_size: str(f, "parcel_size") === "bulky" ? "bulky" : "standard", cost_override: optNum(f, "cost_override") },
      { onConflict: "shop_id,sku" },
    ),
  );
  await done();
}

const FREQ = new Set(["daily", "weekly", "monthly", "yearly", "once"]);

async function _saveFixedCost(f: FormData) {
  const shop = await getShop();
  const start = str(f, "start_date");
  const end = str(f, "end_date");
  if (!isYmd(start)) throw new Error("Pick a start date");
  if (end && (!isYmd(end) || end < start)) throw new Error("End date must be on or after the start date");
  const frequency = str(f, "frequency");
  const row = {
    shop_id: shop.id,
    name: str(f, "name"),
    category: str(f, "category") || "other",
    amount: num(f, "amount"),
    frequency: FREQ.has(frequency) ? frequency : "monthly",
    start_date: start,
    end_date: end || null,
    vat_claimable: bool(f, "vat_claimable"),
  };
  if (!row.name) throw new Error("Give the cost a name");
  const id = str(f, "id");
  if (id) await must(db().from("fixed_costs").update(row).eq("id", id).eq("shop_id", shop.id));
  else await must(db().from("fixed_costs").insert(row));
  await done();
}

async function _deleteFixedCost(f: FormData) {
  const shop = await getShop();
  await must(db().from("fixed_costs").delete().eq("id", str(f, "id")).eq("shop_id", shop.id));
  await done();
}

const RETURN = new Set(["none", "returned_restocked", "returned_written_off", "failed_delivery"]);

async function _saveOrder(f: FormData) {
  const shop = await getShop();
  const status = str(f, "return_status");
  await must(
    db().from("orders").update({
      return_status: RETURN.has(status) ? status : "none",
      actual_courier: optNum(f, "actual_courier"),
    }).eq("id", str(f, "id")).eq("shop_id", shop.id),
  );
  await done(["/orders", "/"]);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "none";

/** Store uploaded or typed ad spend, converted to the store currency, merged per day and campaign. */
async function storeSpend(rows: SpendRow[]) {
  const shop = await getShop();
  if (rows.length === 0) throw new Error("No valid rows. Each row needs a date and a spend amount.");
  const dates = rows.map((r) => r.date).sort();
  const rates = new Map<string, Map<string, number>>();
  for (const c of new Set(rows.map((r) => r.currency ?? shop.currency)))
    if (c !== shop.currency) rates.set(c, await dailyRates(c, shop.currency, dates[0], dates[dates.length - 1]));
  const merged = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const ccy = r.currency ?? shop.currency;
    const fx = ccy === shop.currency ? 1 : rates.get(ccy)?.get(r.date);
    if (fx == null) throw new Error(`No ${ccy} exchange rate for ${r.date}`);
    const key = `${r.date}|${r.platform}|${slug(r.campaign)}`;
    const m = merged.get(key) ?? {
      shop_id: shop.id, date: r.date, platform: r.platform, account_id: CSV_ACCOUNT, campaign_id: slug(r.campaign),
      campaign_name: r.campaign, spend: 0, purchase_value: 0, currency: ccy, spend_original: 0, fx_rate: fx,
    };
    m.spend = Number(m.spend) + r.spend * fx;
    m.purchase_value = Number(m.purchase_value) + r.conversionValue * fx;
    m.spend_original = Number(m.spend_original) + r.spend;
    merged.set(key, m);
  }
  await must(db().from("ad_spend_daily").upsert([...merged.values()], { onConflict: "shop_id,date,platform,account_id,campaign_id" }));
}

async function _importSpendCsv(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose a CSV file to upload");
  const { rows, skipped } = spendRows(await file.text());
  await storeSpend(rows);
  await done(); // recalculate before reporting skipped lines, since the good rows are saved
  if (skipped.length) throw new Error(`Imported ${rows.length} rows. Skipped line${skipped.length > 1 ? "s" : ""} ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? "…" : ""}: each needs a date and a spend amount.`);
}

async function _addManualSpend(f: FormData) {
  const date = str(f, "date");
  if (!isYmd(date)) throw new Error("Pick a date");
  const platform = str(f, "platform").toLowerCase().replace(/[^a-z0-9]+/g, "_") || "other";
  await storeSpend([{ date, platform, campaign: str(f, "campaign") || "(manual)", spend: num(f, "spend"), conversionValue: num(f, "conversion_value"), currency: str(f, "currency").toUpperCase() || null }]);
  await done();
}

async function _deleteUploadedSpend(f: FormData) {
  const shop = await getShop();
  const month = str(f, "month"); // YYYY-MM
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Bad month");
  const end = addDays(`${month}-01`, 40).slice(0, 8) + "01";
  await must(db().from("ad_spend_daily").delete().eq("shop_id", shop.id).eq("account_id", CSV_ACCOUNT)
    .eq("platform", str(f, "platform")).gte("date", `${month}-01`).lt("date", end));
  await done();
}

async function _importCourierCsv(f: FormData) {
  const shop = await getShop();
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose a CSV file to upload");
  const { rows, skipped } = courierRows(await file.text());
  if (rows.length === 0) throw new Error("No valid rows. Each row needs an order number and a cost.");
  // Several invoice lines for one order (e.g. two parcels) add up.
  const byOrder = new Map<string, number>();
  for (const r of rows) byOrder.set(r.order, (byOrder.get(r.order) ?? 0) + r.cost);
  const names = [...byOrder.keys()].flatMap((o) => [o, `#${o}`]);
  const { data: found } = await must(db().from("orders").select("id, name").eq("shop_id", shop.id).in("name", names));
  const matched = new Set<string>();
  for (const o of (found ?? []) as { id: string; name: string }[]) {
    const key = o.name.replace(/^#/, "");
    await must(db().from("orders").update({ actual_courier: byOrder.get(key) }).eq("id", o.id));
    matched.add(key);
  }
  await done();
  const unmatched = [...byOrder.keys()].filter((k) => !matched.has(k));
  if (unmatched.length || skipped.length)
    throw new Error(`Updated ${matched.size} orders.${unmatched.length ? ` No order found for ${unmatched.slice(0, 10).join(", ")}${unmatched.length > 10 ? "…" : ""}.` : ""}${skipped.length ? ` Skipped line${skipped.length > 1 ? "s" : ""} ${skipped.slice(0, 10).join(", ")}.` : ""}`);
}

/** Runs a write, then returns to where the form was, with a saved or error message. */
async function run(f: FormData, fn: (f: FormData) => Promise<void>, tab: string | null) {
  let error: string | null = null;
  try {
    await fn(f);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const back = str(f, "back");
  const base = back.startsWith("/") && !back.startsWith("//") ? back : tab ? `/settings?tab=${tab}` : "/settings";
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}${error ? `error=${encodeURIComponent(error.slice(0, 200))}` : "saved=1"}`);
}

export async function saveStore(f: FormData) {
  await run(f, _saveStore, "store");
}

export async function saveFeeRule(f: FormData) {
  await run(f, _saveFeeRule, "fees");
}

export async function deleteFeeRule(f: FormData) {
  await run(f, _deleteFeeRule, "fees");
}

export async function saveShipping(f: FormData) {
  await run(f, _saveShipping, "shipping");
}

export async function saveCourierRule(f: FormData) {
  await run(f, _saveCourierRule, "shipping");
}

export async function deleteCourierRule(f: FormData) {
  await run(f, _deleteCourierRule, "shipping");
}

export async function saveProduct(f: FormData) {
  await run(f, _saveProduct, "products");
}

export async function saveFixedCost(f: FormData) {
  await run(f, _saveFixedCost, "fixed");
}

export async function deleteFixedCost(f: FormData) {
  await run(f, _deleteFixedCost, "fixed");
}

export async function saveOrder(f: FormData) {
  await run(f, _saveOrder, null);
}

export async function importSpendCsv(f: FormData) {
  await run(f, _importSpendCsv, "ads");
}

export async function addManualSpend(f: FormData) {
  await run(f, _addManualSpend, "ads");
}

export async function deleteUploadedSpend(f: FormData) {
  await run(f, _deleteUploadedSpend, "ads");
}

export async function importCourierCsv(f: FormData) {
  await run(f, _importCourierCsv, "shipping");
}

export async function applyFeePreset(f: FormData) {
  await run(f, _applyFeePreset, "fees");
}

export async function saveTxnFee(f: FormData) {
  await run(f, _saveTxnFee, "fees");
}

// ---------- Ad platform connections (App Store stores) ----------

async function connectionPlatform(f: FormData) {
  const { isStorePlatform } = await import("@/lib/ad-connect");
  const p = str(f, "platform");
  if (!isStorePlatform(p)) throw new Error("Unknown ad platform");
  return p;
}

async function _chooseAdAccounts(f: FormData) {
  const shop = await getShop();
  const platform = await connectionPlatform(f);
  const { data: c } = await db().from("ad_connections").select("available_accounts").eq("shop_id", shop.id).eq("platform", platform).maybeSingle();
  if (!c) throw new Error("Connect the platform first");
  const allowed = new Set((c.available_accounts as { id: string }[]).map((a) => a.id));
  const ids = f.getAll("account").map(String).filter((id) => allowed.has(id));
  const { error } = await db().from("ad_connections").update({ account_ids: ids, updated_at: new Date().toISOString() })
    .eq("shop_id", shop.id).eq("platform", platform);
  if (error) throw new Error(error.message);
  if (ids.length) await _syncAdsNow(f);
}

async function _syncAdsNow(f: FormData) {
  const shop = await getShop();
  const platform = await connectionPlatform(f);
  const { storeFetchers } = await import("@/lib/ad-connect");
  const { syncAds } = await import("@/lib/sync");
  const pull = await storeFetchers[platform](shop);
  if (!pull) throw new Error("Choose at least one ad account");
  const today = localDate(new Date(), shop.timezone);
  const from = addDays(today, -60);
  await syncAds(shop, platform, from, today, () => pull(from, today));
  await recompute(shop, from, today);
}

async function _disconnectAds(f: FormData) {
  const shop = await getShop();
  const platform = await connectionPlatform(f);
  // Remove the token and stop syncing. Spend already loaded stays, so past reports don't change.
  const { error } = await db().from("ad_connections").delete().eq("shop_id", shop.id).eq("platform", platform);
  if (error) throw new Error(error.message);
}

export async function chooseAdAccounts(f: FormData) {
  await run(f, _chooseAdAccounts, "ads");
}

export async function syncAdsNow(f: FormData) {
  await run(f, _syncAdsNow, "ads");
}

export async function disconnectAds(f: FormData) {
  await run(f, _disconnectAds, "ads");
}

// ---------- Daily profit email ----------

async function _saveDailyEmail(f: FormData) {
  const shop = await getShop();
  const { parseRecipients } = await import("@/lib/daily-email");
  const recipients = parseRecipients(str(f, "recipients"));
  const enabled = bool(f, "enabled");
  if (enabled && !recipients.length) throw new Error("Add at least one email address");
  const { error } = await db().from("email_reports").upsert(
    { shop_id: shop.id, enabled, recipients, last_error: null, updated_at: new Date().toISOString() },
    { onConflict: "shop_id" },
  );
  if (error) throw new Error(error.message);
}

async function _sendTestEmail(f: FormData) {
  await _saveDailyEmail(f);
  const shop = await getShop();
  const { parseRecipients, sendFor } = await import("@/lib/daily-email");
  const recipients = parseRecipients(str(f, "recipients"));
  if (!recipients.length) throw new Error("Add at least one email address");
  await sendFor(shop, recipients, new Date(), { test: true });
}

export async function saveDailyEmail(f: FormData) {
  await run(f, _saveDailyEmail, "email");
}

export async function sendTestEmail(f: FormData) {
  await run(f, _sendTestEmail, "email");
}

async function _saveReferralCode(f: FormData) {
  const shop = await getShop();
  const { normaliseCode, validCode, referralFor } = await import("@/lib/affiliates");
  if (shop.is_owner || !shop.myshopify_domain) throw new Error("Referral codes aren't used on this store");
  if (await referralFor(shop.myshopify_domain)) throw new Error("A referral code is already saved for this store. Email support@margewise.io to change it.");
  const code = normaliseCode(str(f, "code"));
  if (!validCode(code)) throw new Error("Enter the code exactly as your referrer gave it to you");
  const { data: aff } = await db().from("affiliates").select("code, active").eq("code", code).maybeSingle();
  if (!aff?.active) throw new Error(`We couldn't find the code ${code}. Check it with the person who referred you.`);
  const { error } = await db().from("affiliate_referrals").insert({ myshopify_domain: shop.myshopify_domain, code, entered_by: "merchant" });
  if (error) throw new Error(error.message);
}

export async function saveReferralCode(f: FormData) {
  await run(f, _saveReferralCode, "plan");
}

// ---------- Marketplaces (Amazon) ----------

async function _disconnectAmazon(f: FormData) {
  const shop = await getShop();
  const id = str(f, "connection");
  // The stored refresh token goes with the row; the shop check stops one store removing another's.
  const { error } = await db().from("amazon_connections").delete().eq("id", id).eq("shop_id", shop.id);
  if (error) throw new Error(error.message);
}

export async function disconnectAmazon(f: FormData) {
  await run(f, _disconnectAmazon, "marketplaces");
}

async function _syncAmazonNow(f: FormData) {
  const shop = await getShop();
  const id = str(f, "connection");
  const { data } = await db().from("amazon_connections").select("id").eq("id", id).eq("shop_id", shop.id).maybeSingle();
  if (!data) throw new Error("Amazon connection not found");
  const { syncAmazonConnection } = await import("@/lib/amazon-sync");
  await syncAmazonConnection(data.id, 45_000);
}

export async function syncAmazonNow(f: FormData) {
  await run(f, _syncAmazonNow, "marketplaces");
}

async function _chooseAdsProfiles(f: FormData) {
  const shop = await getShop();
  const id = str(f, "connection");
  const { data: c } = await db().from("amazon_ads_connections").select("profiles").eq("id", id).eq("shop_id", shop.id).maybeSingle();
  if (!c) throw new Error("Amazon Ads connection not found");
  const valid = new Set((c.profiles as { id: string }[]).map((p) => p.id));
  const chosen = f.getAll("profile").map(String).filter((p) => valid.has(p));
  const { error } = await db().from("amazon_ads_connections").update({ profile_ids: chosen, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

async function _syncAmazonAdsNow(f: FormData) {
  const shop = await getShop();
  const id = str(f, "connection");
  const { data } = await db().from("amazon_ads_connections").select("id").eq("id", id).eq("shop_id", shop.id).maybeSingle();
  if (!data) throw new Error("Amazon Ads connection not found");
  const { syncAmazonAdsConnection } = await import("@/lib/amazon-ads");
  await syncAmazonAdsConnection(data.id, localDate(new Date(), shop.timezone), 45_000);
}

async function _disconnectAmazonAds(f: FormData) {
  const shop = await getShop();
  const { error } = await db().from("amazon_ads_connections").delete().eq("id", str(f, "connection")).eq("shop_id", shop.id);
  if (error) throw new Error(error.message);
}

export async function chooseAdsProfiles(f: FormData) { await run(f, _chooseAdsProfiles, "marketplaces"); }
export async function syncAmazonAdsNow(f: FormData) { await run(f, _syncAmazonAdsNow, "marketplaces"); }
export async function disconnectAmazonAds(f: FormData) { await run(f, _disconnectAmazonAds, "marketplaces"); }

async function _importCostFile(f: FormData) {
  const shop = await getShop();
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose a CSV or Excel file to upload");
  if (file.size > 5_000_000) throw new Error("That file is over 5 MB; upload the SKUs in smaller files");
  const { readCostFile, costRows, saveCostRows } = await import("@/lib/costs-import");
  const { records, firstLine } = await readCostFile(file);
  const { rows, skipped, noColumns } = costRows(records, firstLine);
  if (noColumns) throw new Error("The file needs a SKU column and a Your cost (or Cost) column. Download the template to start from");
  if (!rows.length && !skipped.length) throw new Error("No costs found: fill in the Your cost column, then upload again");
  const saved = await saveCostRows(shop.id, rows);
  await done(["/settings", "/", "/orders", "/products", "/pnl", "/marketplaces"]);
  if (skipped.length) throw new Error(`Saved ${saved.costs} cost${saved.costs === 1 ? "" : "s"}. Skipped ${skipped.slice(0, 5).join("; ")}${skipped.length > 5 ? ` and ${skipped.length - 5} more` : ""}`);
}

export async function importCostFile(f: FormData) {
  await run(f, _importCostFile, "products");
}

async function _connectTakealot(f: FormData) {
  const shop = await getShop();
  const { connectTakealot, syncTakealot } = await import("@/lib/takealot");
  await connectTakealot(shop.id, str(f, "api_key"));
  const { after } = await import("next/server");
  after(() => syncTakealot(shop, 45_000).catch((e) => console.error("takealot first load", e)));
}

async function _syncTakealotNow() {
  const shop = await getShop();
  const { syncTakealot } = await import("@/lib/takealot");
  const r = await syncTakealot(shop, 45_000);
  if (r.paused) throw new Error("Part of your Takealot history is loaded. Takealot limits how fast it can be read, so press Sync now again in a minute (or it finishes in tonight's sync)");
}

async function _disconnectTakealot() {
  const shop = await getShop();
  // Removing the key also removes the Takealot data read with it.
  await must(db().from("takealot_connections").delete().eq("shop_id", shop.id));
  await must(db().from("takealot_sales").delete().eq("shop_id", shop.id));
  await must(db().from("takealot_transactions").delete().eq("shop_id", shop.id));
}

async function _connectNoon(f: FormData) {
  const shop = await getShop();
  const file = f.get("key_file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the .json key file Noon downloaded");
  if (file.size > 20_000) throw new Error("That file is too big to be Noon's key file");
  const { connectNoon, syncNoon } = await import("@/lib/noon");
  await connectNoon(shop.id, await file.text());
  // The first months of history load in the background; the page shows progress.
  const { after } = await import("next/server");
  after(() => syncNoon(shop, 50_000).catch((e) => console.error("Noon first load", e)));
}

async function _syncNoonNow() {
  const shop = await getShop();
  const { syncNoon } = await import("@/lib/noon");
  const r = await syncNoon(shop, 45_000);
  if ("pending" in r && r.pending) throw new Error("Noon is still preparing your report. Press Sync now again in a minute (or it finishes in tonight's sync)");
}

async function _disconnectNoon() {
  const shop = await getShop();
  // Removing the key also removes the Noon data read with it.
  await must(db().from("noon_connections").delete().eq("shop_id", shop.id));
  await must(db().from("noon_transactions").delete().eq("shop_id", shop.id));
}

export async function connectNoonKey(f: FormData) { await run(f, _connectNoon, "marketplaces"); }
export async function syncNoonNow(f: FormData) { await run(f, () => _syncNoonNow(), "marketplaces"); }
export async function disconnectNoon(f: FormData) { await run(f, () => _disconnectNoon(), "marketplaces"); }

export async function connectTakealotKey(f: FormData) { await run(f, _connectTakealot, "marketplaces"); }
export async function syncTakealotNow(f: FormData) { await run(f, () => _syncTakealotNow(), "marketplaces"); }
export async function disconnectTakealot(f: FormData) { await run(f, () => _disconnectTakealot(), "marketplaces"); }

// ---------- Accounting (Xero or QuickBooks) ----------

async function _chooseAccountingOrg(f: FormData) {
  const shop = await getShop();
  const { data: c } = await db().from("accounting_connections").select("tenants").eq("shop_id", shop.id).maybeSingle();
  const t = (c?.tenants as { id: string; name: string }[] | undefined)?.find((x) => x.id === str(f, "tenant"));
  if (!t) throw new Error("Choose one of the organisations you shared");
  await must(db().from("accounting_connections").update({ tenant_id: t.id, tenant_name: t.name, mapping: {}, accounts: [] }).eq("shop_id", shop.id));
  await must(db().from("accounting_expenses").delete().eq("shop_id", shop.id));
  const { syncAccounting } = await import("@/lib/accounting");
  await syncAccounting(shop);
}

async function _saveAccountingMapping(f: FormData) {
  const shop = await getShop();
  const { ACCOUNTING_CATEGORIES } = await import("@/lib/accounting");
  const { data: c } = await db().from("accounting_connections").select("mapping, accounts").eq("shop_id", shop.id).maybeSingle();
  if (!c) throw new Error("No accounting software is connected");
  const mapping = { ...(c.mapping as Record<string, string>) };
  for (const a of c.accounts as { id: string }[]) {
    const v = str(f, `map_${a.id}`);
    if ((ACCOUNTING_CATEGORIES as readonly string[]).includes(v)) mapping[a.id] = v;
  }
  await must(db().from("accounting_connections").update({ mapping, use_for_fixed: f.get("use_for_fixed") === "on" }).eq("shop_id", shop.id));
  await recomputeRecent(shop);
}

async function _syncAccountingNow() {
  const shop = await getShop();
  const { syncAccounting } = await import("@/lib/accounting");
  await syncAccounting(shop);
  await recomputeRecent(shop);
}

async function _disconnectAccounting() {
  const shop = await getShop();
  await must(db().from("accounting_connections").delete().eq("shop_id", shop.id));
  await must(db().from("accounting_expenses").delete().eq("shop_id", shop.id));
  await must(db().from("accounting_open_items").delete().eq("shop_id", shop.id));
  await recomputeRecent(shop);
}

/** Fixed costs feed the stored daily results, so recalculate the recent past after a change. */
async function recomputeRecent(shop: Awaited<ReturnType<typeof getShop>>) {
  const { recompute } = await import("@/lib/sync");
  const { addDays, localDate } = await import("@/lib/dates");
  const today = localDate(new Date(), shop.timezone);
  await recompute(shop, addDays(today, -120), today);
}

export async function chooseAccountingOrg(f: FormData) { await run(f, _chooseAccountingOrg, "accounting"); }
export async function saveAccountingMapping(f: FormData) { await run(f, _saveAccountingMapping, "accounting"); }
export async function syncAccountingNow(f: FormData) { await run(f, () => _syncAccountingNow(), "accounting"); }
export async function disconnectAccounting(f: FormData) { await run(f, () => _disconnectAccounting(), "accounting"); }
