// Sales channels on the Overview and P&L: the Shopify store, each connected marketplace, and the
// combined company position. Fixed costs belong to the company as a whole, so they appear only in
// the combined view (and in the Shopify view when no marketplace is connected, as before).

import { db, type Shop } from "./db";
import { amazonReport } from "./amazon-report";
import { daysBetween } from "./dates";
import type { RangeData } from "./report";
import type { Totals } from "./engine";

export type Channel = "all" | "shopify" | "amazon";
export const CHANNEL_LABEL: Record<Channel, string> = { all: "Combined", shopify: "Shopify store", amazon: "Amazon" };

/** Marketplaces this store has connected (only Amazon so far). */
export async function connectedMarketplaces(shop: Shop): Promise<Channel[]> {
  const { count } = await db().from("amazon_connections").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
  return (count ?? 0) > 0 ? ["amazon"] : [];
}

export function pickChannel(requested: string | undefined, markets: Channel[]): Channel {
  if (!markets.length) return "shopify";
  const options: Channel[] = ["all", "shopify", ...markets];
  return options.includes(requested as Channel) ? (requested as Channel) : "all";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function finishTotals(t: Omit<Totals, "contribution" | "profitAfterAds" | "netProfit" | "poas" | "breakEvenRoas">, adRaw?: number): Totals {
  const contribution = t.netRevenue - t.cogs - t.paymentFees - t.courier - t.returnsCost - t.packaging - (t.marketplaceFees ?? 0);
  const profitAfterAds = contribution - t.adSpend;
  return {
    ...t,
    contribution: r2(contribution), profitAfterAds: r2(profitAfterAds), netProfit: r2(profitAfterAds - t.fixedCosts),
    poas: t.adSpend > 0 ? contribution / t.adSpend : null,
    breakEvenRoas: contribution > 0 && t.adSpend > 0 ? t.revenueIncl / (contribution * ((adRaw ?? t.adSpend) / t.adSpend)) : null,
  };
}

function sumTotals(a: Totals, b: Totals, withFixed: boolean): Totals {
  const k = (f: keyof Totals) => Number(a[f] ?? 0) + Number(b[f] ?? 0);
  return finishTotals({
    orders: k("orders"), revenueIncl: k("revenueIncl"), netRevenue: k("netRevenue"), cogs: k("cogs"), paymentFees: k("paymentFees"),
    courier: k("courier"), returnsCost: k("returnsCost"), packaging: k("packaging"), marketplaceFees: k("marketplaceFees"),
    adSpend: k("adSpend"), fixedCosts: withFixed ? k("fixedCosts") : 0,
    missingCostSkus: [...new Set([...a.missingCostSkus, ...b.missingCostSkus])],
  });
}

const zero = (): Totals => finishTotals({
  orders: 0, revenueIncl: 0, netRevenue: 0, cogs: 0, paymentFees: 0, courier: 0, returnsCost: 0, packaging: 0, marketplaceFees: 0, adSpend: 0, fixedCosts: 0, missingCostSkus: [],
});

/** Amazon for a date range, in the same shape the pages read for the Shopify store. */
export async function amazonRange(shop: Shop, from: string, to: string, base: RangeData): Promise<RangeData> {
  const r = await amazonReport(shop, from, to);
  const byDay = new Map(r.days.map((d) => [d.date, d]));
  const dayTotals = (d?: (typeof r.days)[number]): Totals => d ? finishTotals({
    orders: d.orders, revenueIncl: r2(d.incl), netRevenue: r2(d.net), cogs: r2(d.cogs), paymentFees: 0, courier: 0, returnsCost: 0, packaging: 0,
    marketplaceFees: r2(-(d.fees + d.other)), adSpend: r2(d.ads), fixedCosts: 0, missingCostSkus: [],
  }) : zero();
  const daily = daysBetween(from, to).map((date) => ({ date, ...dayTotals(byDay.get(date)) }));
  const total = daily.reduce((acc, d) => sumTotals(acc, d, false), zero());
  total.orders = r.total.orders; // an order can post over several days; count it once
  total.missingCostSkus = r.missingCost;
  return {
    ...base,
    results: [],
    daily,
    total,
    fixedCosts: [],
    products: r.skus.filter((s) => s.key !== "(order fees)").map((s) => ({
      sku: s.key, title: s.key, units: s.units, netRevenue: s.sales + s.promotions + s.refunds, cogs: s.cogs, contribution: s.profit,
    })).sort((a, b) => b.contribution - a.contribution),
    platforms: total.adSpend > 0 ? [{ platform: "amazon", adCost: total.adSpend }] : [],
    campaigns: r.campaigns.map((c) => ({ id: `amazon:${c.product}:${c.key}`, platform: "amazon", name: c.key, spend: c.cost, purchaseValue: c.sales, roas: c.cost > 0 ? c.sales / c.cost : null })),
    unmatchedGateways: [],
  } as RangeData;
}

/** The range as the chosen channel sees it. `shopify` is the store's own computeRange result. */
export async function forChannel(shop: Shop, channel: Channel, from: string, to: string, shopify: RangeData): Promise<RangeData> {
  if (channel === "shopify") {
    // Fixed costs move to the combined view once a marketplace is connected.
    const noFixed = (t: Totals): Totals => ({ ...t, fixedCosts: 0, netProfit: t.profitAfterAds });
    return { ...shopify, total: noFixed(shopify.total), daily: shopify.daily.map((d) => ({ ...d, ...noFixed(d) })), fixedCosts: [] } as RangeData;
  }
  const amazon = await amazonRange(shop, from, to, shopify);
  if (channel === "amazon") return amazon;
  const byDay = new Map(amazon.daily.map((d) => [d.date, d]));
  return {
    ...shopify,
    total: sumTotals(shopify.total, amazon.total, true),
    daily: shopify.daily.map((d) => {
      const a = byDay.get(d.date);
      return a ? { date: d.date, ...sumTotals(d, a, true) } : d;
    }),
    products: [...shopify.products, ...amazon.products].sort((a, b) => b.contribution - a.contribution),
    platforms: [...shopify.platforms, ...amazon.platforms].sort((a, b) => b.adCost - a.adCost),
    campaigns: [...shopify.campaigns, ...amazon.campaigns].sort((a, b) => b.spend - a.spend),
  } as RangeData;
}
