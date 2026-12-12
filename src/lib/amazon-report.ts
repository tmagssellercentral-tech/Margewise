// Amazon profit for a date range: sales, Amazon fees, refunds, reimbursements, Sponsored Products invoices
// and product cost, per marketplace and per SKU, in the store's currency.
//
// VAT: in the store's own country (e.g. Amazon.co.za for a South African store) Amazon's item prices and
// fees include VAT, so a VAT-registered store has it stripped at its VAT rate, as on Shopify. Elsewhere,
// prices are taken as Amazon reports them, with any tax line kept out of sales.

import { db, loadConfig, type Shop } from "./db";
import { costMultiplier } from "./engine";
import { dailyRates } from "./fx";
import { addDays, localDate } from "./dates";

const MARKET_COUNTRY: Record<string, string> = {
  "Amazon.com": "US", "Amazon.ca": "CA", "Amazon.com.mx": "MX", "Amazon.com.br": "BR", "Amazon.co.uk": "GB", "Amazon.de": "DE",
  "Amazon.fr": "FR", "Amazon.it": "IT", "Amazon.es": "ES", "Amazon.nl": "NL", "Amazon.com.be": "BE", "Amazon.se": "SE", "Amazon.pl": "PL",
  "Amazon.ie": "IE", "Amazon.com.tr": "TR", "Amazon.ae": "AE", "Amazon.sa": "SA", "Amazon.eg": "EG", "Amazon.co.za": "ZA", "Amazon.in": "IN",
  "Amazon.co.jp": "JP", "Amazon.com.au": "AU", "Amazon.sg": "SG",
};

export interface AmazonLine {
  key: string; units: number; orders: number; sales: number; promotions: number; refunds: number; fees: number;
  cogs: number; profit: number; costKnown: boolean;
}
export interface AmazonReport {
  connected: boolean; lastSync: string | null;
  total: AmazonLine & { ads: number; accountFees: number; reimbursements: number; profitAfterAds: number; grossSales: number; adSales: number; inbound?: number };
  adsSource: "api" | "invoices";
  campaigns: { key: string; product: string; cost: number; sales: number; orders: number }[];
  markets: AmazonLine[]; skus: AmazonLine[]; missingCost: string[];
  /** Per day, for the Overview and P&L: net = sales + promotions + refunds (ex VAT where stripped), incl = the same incl. VAT,
   *  fees = order fees (negative), other = account fees and reimbursements (net), ads = ad cost. */
  days: { date: string; orders: number; net: number; refunds: number; incl: number; gross: number; cogs: number; fees: number; other: number; ads: number }[];
}

const blank = (key: string): AmazonLine => ({ key, units: 0, orders: 0, sales: 0, promotions: 0, refunds: 0, fees: 0, cogs: 0, profit: 0, costKnown: true });

export async function amazonReport(shop: Shop, from: string, to: string): Promise<AmazonReport> {
  const { data: conns } = await db().from("amazon_connections").select("last_sync_at").eq("shop_id", shop.id);
  const lastSync = (conns ?? []).map((c) => c.last_sync_at).filter(Boolean).sort().pop() ?? null;
  // Fetch a day either side, then keep the rows whose local date falls in the range.
  const rows: Record<string, unknown>[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("amazon_fin_events").select("posted_at, marketplace, order_id, sku, kind, quantity, sales, tax, promotions, fees, other, currency")
      .eq("shop_id", shop.id).gte("posted_at", addDays(from, -1)).lte("posted_at", addDays(to, 2)).order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const inRange: (Record<string, unknown> & { date: string })[] = rows.map((r) => ({ ...r, date: localDate(String(r.posted_at), shop.timezone) })).filter((r) => r.date >= from && r.date <= to);

  const { config, costOverrides } = await loadConfig(shop);
  const skus = [...new Set(inRange.map((r) => r.sku as string | null).filter((s): s is string => !!s))];
  const lastCost = new Map<string, number>();
  if (skus.length) {
    const { data } = await db().from("order_lines").select("sku, unit_cost, id").eq("shop_id", shop.id).in("sku", skus).not("unit_cost", "is", null).limit(20000);
    for (const l of data ?? []) lastCost.set(l.sku, Number(l.unit_cost));
  }
  const costOf = (sku: string) => costOverrides.get(sku) ?? lastCost.get(sku) ?? null;

  const rates = new Map<string, Map<string, number>>();
  for (const c of new Set(inRange.map((r) => (r.currency as string) ?? shop.currency))) {
    if (c !== shop.currency) rates.set(c, await dailyRates(c, shop.currency, from, to));
  }
  const fx = (ccy: string | null, date: string) => (!ccy || ccy === shop.currency ? 1 : rates.get(ccy)?.get(date) ?? NaN);
  const vatDiv = config.vatRegistered ? 1 + config.vatRate : 1;

  const total = { ...blank("total"), ads: 0, accountFees: 0, reimbursements: 0, profitAfterAds: 0, grossSales: 0, adSales: 0 };
  const markets = new Map<string, AmazonLine>(), bySku = new Map<string, AmazonLine>();
  const orders = new Map<string, Set<string>>();
  const missing = new Set<string>();
  type Day = { orders: Set<string>; net: number; refunds: number; incl: number; gross: number; cogs: number; fees: number; other: number; ads: number };
  const dayMap = new Map<string, Day>();
  const day = (d: string) => dayMap.get(d) ?? dayMap.set(d, { orders: new Set(), net: 0, refunds: 0, incl: 0, gross: 0, cogs: 0, fees: 0, other: 0, ads: 0 }).get(d)!;

  for (const r of inRange) {
    const rate = fx(r.currency as string, r.date);
    const n = (k: string) => Number(r[k] ?? 0) * (Number.isFinite(rate) ? rate : 0);
    const home = MARKET_COUNTRY[String(r.marketplace)] === shop.country;
    const div = home ? vatDiv : 1;
    const kind = String(r.kind);
    const dd = day(r.date);
    if (kind === "ads") { total.ads += -n("fees"); dd.ads += -n("fees"); continue; } // replaced below when Amazon Ads is connected
    if (kind === "adjustment") { total.reimbursements += n("other"); dd.other += n("other"); continue; }
    if (kind === "fee" && !r.sku && !r.order_id) { total.accountFees += n("fees") / div; dd.other += n("fees") / div; continue; }

    const mk = String(r.marketplace ?? "Other");
    const sk = String(r.sku ?? "(order fees)");
    const lines = [total, markets.get(mk) ?? blank(mk), bySku.get(sk) ?? blank(sk)];
    markets.set(mk, lines[1]); bySku.set(sk, lines[2]);
    const sales = n("sales") / div, promos = n("promotions") / div, fees = n("fees") / div;
    const qty = Number(r.quantity ?? 0);
    // Sales as Amazon Ads reports them (incl. VAT, after promotions), for ACOS-style ratios.
    if (kind === "sale") total.grossSales += n("sales") + n("promotions");
    let cogs = 0;
    if (kind === "sale" && r.sku) {
      const c = costOf(sk);
      if (c == null) { missing.add(sk); lines[2].costKnown = false; } else cogs = c * qty * costMultiplier(config);
    }
    for (const l of lines) {
      if (kind === "refund") l.refunds += sales + promos; else { l.sales += sales; l.promotions += promos; }
      if (kind === "sale") l.units += qty;
      l.fees += fees; l.cogs += cogs;
    }
    dd.net += sales + promos; dd.incl += n("sales") + n("promotions");
    if (kind === "refund") dd.refunds += -(sales + promos);
    if (kind === "sale") dd.gross += n("sales") + n("promotions"); dd.cogs += cogs; dd.fees += fees;
    if (kind === "sale" && r.order_id) dd.orders.add(String(r.order_id));
    if (kind === "sale" && r.order_id) for (const k of ["total", mk, sk]) (orders.get(k) ?? orders.set(k, new Set()).get(k)!).add(String(r.order_id));
  }
  // Amazon Ads connected: exact daily spend and attributed sales replace the invoices.
  const { data: adRows } = await db().from("amazon_ads_daily").select("date, ad_product, campaign_id, campaign_name, cost, sales, orders, currency")
    .eq("shop_id", shop.id).gte("date", from).lte("date", to).limit(50000);
  const { count: adsConns } = await db().from("amazon_ads_connections").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
  const adsSource: "api" | "invoices" = (adsConns ?? 0) > 0 ? "api" : "invoices";
  const campaigns = new Map<string, { key: string; product: string; cost: number; sales: number; orders: number }>();
  if (adsSource === "api") {
    for (const c of new Set((adRows ?? []).map((r) => r.currency ?? shop.currency))) {
      if (c !== shop.currency && !rates.has(c)) rates.set(c, await dailyRates(c, shop.currency, from, to));
    }
    total.ads = 0;
    for (const d of dayMap.values()) d.ads = 0;
    for (const a of adRows ?? []) {
      const rate = fx(a.currency, a.date);
      const k = `${a.ad_product}|${a.campaign_id}`;
      const c = campaigns.get(k) ?? { key: a.campaign_name ?? a.campaign_id, product: a.ad_product, cost: 0, sales: 0, orders: 0 };
      c.cost += Number(a.cost) * rate; c.sales += Number(a.sales) * rate; c.orders += Number(a.orders);
      campaigns.set(k, c);
      total.ads += Number(a.cost) * rate; total.adSales += Number(a.sales) * rate;
      day(a.date).ads += Number(a.cost) * rate;
    }
  }
  const finish = (l: AmazonLine) => {
    l.orders = orders.get(l.key)?.size ?? 0;
    l.profit = l.sales + l.promotions + l.refunds + l.fees - l.cogs;
    return l;
  };
  finish(total);
  total.profit += total.accountFees + total.reimbursements;
  // Sponsored Products invoices are already ex-VAT; a VAT-registered store claims the VAT back.
  total.profitAfterAds = total.profit - total.ads;
  return {
    connected: (conns ?? []).length > 0, lastSync, total, adsSource,
    campaigns: [...campaigns.values()].sort((a, b) => b.cost - a.cost),
    markets: [...markets.values()].map(finish).sort((a, b) => b.sales - a.sales),
    skus: [...bySku.values()].map(finish).sort((a, b) => b.sales - a.sales),
    missingCost: [...missing],
    days: [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, orders: d.orders.size, net: d.net, refunds: d.refunds, incl: d.incl, gross: d.gross, cogs: d.cogs, fees: d.fees, other: d.other, ads: d.ads })),
  };
}
