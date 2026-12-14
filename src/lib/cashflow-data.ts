// Starting numbers for the cash flow forecast, taken from the store's own history, plus what the
// merchant has saved. Saved changes are stored per week date, so when a new week starts the old
// week simply drops off and a new week 13 appears.

import { db, loadConfig, type Shop } from "./db";
import { localDate } from "./dates";
import { addDaysYmd, mondayOf, scheduleFixedCosts, WEEKS, type CfChannel, type CfRowDef } from "./cashflow";

export interface CfSettings { opening?: number; buffer?: number; fulfilPct?: number; channels?: Record<string, Partial<Pick<CfChannel, "delay" | "feePct" | "refundPct">>> }
/** "sales:<channel>" or "row:<row>" → week start date → amount. */
export type CfOverrides = Record<string, Record<string, number>>;

export interface CfData {
  start: string; currency: string;
  settings: CfSettings; overrides: CfOverrides;
  /** Defaults from history, before the merchant's changes. */
  base: {
    opening: number | null; openingNote?: string; buffer: number; fulfilPct: number;
    channels: CfChannel[]; sales: Record<string, number[]>; priorSales: Record<string, number[]>;
    rows: CfRowDef[]; values: Record<string, number[]>;
  };
}

const PLATFORM: Record<string, string> = {
  meta: "Meta", google: "Google", tiktok: "TikTok", pinterest: "Pinterest", snapchat: "Snapchat", microsoft: "Microsoft", x: "X",
  influencer: "influencers", manual: "other", amazon: "Amazon", takealot: "Takealot", noon: "Noon",
};

const HISTORY_WEEKS = 8;

export async function cashflowData(shop: Shop): Promise<CfData> {
  const today = localDate(new Date(), shop.timezone);
  const start = mondayOf(today);
  const histFrom = addDaysYmd(start, -7 * HISTORY_WEEKS);
  const histTo = addDaysYmd(start, -1);
  const { config } = await loadConfig(shop);
  const vatUp = config.vatRegistered ? 1 + config.vatRate : 1;
  const weekIdx = (d: string) => Math.floor((Date.parse(d) - Date.parse(histFrom)) / (7 * 864e5));
  const avgLast4 = (xs: number[]) => xs.slice(-4).reduce((a, b) => a + b, 0) / 4;

  const [{ data: days }, { data: refunds }, { data: ads }, { data: fixed }, { data: saved }, { count: amazonCount }] = await Promise.all([
    db().from("daily_results").select("date, revenue_incl, payment_fees, courier, packaging, returns_cost").eq("shop_id", shop.id).gte("date", histFrom).lte("date", histTo),
    db().from("orders").select("refund_incl").eq("shop_id", shop.id).gte("local_date", histFrom).lte("local_date", histTo).gt("refund_incl", 0).limit(20000),
    db().from("ad_spend_daily").select("platform, spend").eq("shop_id", shop.id).gte("date", addDaysYmd(start, -28)).lte("date", histTo).limit(50000),
    db().from("fixed_costs").select("amount, frequency, start_date, end_date, category").eq("shop_id", shop.id),
    db().from("cash_forecasts").select("settings, overrides").eq("shop_id", shop.id).maybeSingle(),
    db().from("amazon_connections").select("id", { count: "exact", head: true }).eq("shop_id", shop.id),
  ]);

  // Shopify: weekly sales incl. VAT, fees, refunds and fulfilment costs as a share of sales.
  const shopWeeks = Array(HISTORY_WEEKS).fill(0) as number[];
  let rev = 0, fees = 0, fulfil = 0;
  for (const d of days ?? []) {
    const i = weekIdx(d.date);
    if (i >= 0 && i < HISTORY_WEEKS) shopWeeks[i] += Number(d.revenue_incl);
    rev += Number(d.revenue_incl); fees += Number(d.payment_fees);
    fulfil += (Number(d.courier) + Number(d.packaging) + Number(d.returns_cost)) * vatUp;
  }
  const refunded = (refunds ?? []).reduce((s, r) => s + Number(r.refund_incl), 0);
  const channels: CfChannel[] = [{
    key: "shopify", name: "Shopify store", delay: 1,
    feePct: rev ? +(fees / rev).toFixed(4) : 0.03, refundPct: rev ? +(refunded / rev).toFixed(4) : 0.02,
  }];
  const priorSales: Record<string, number[]> = { shopify: shopWeeks };
  const sales: Record<string, number[]> = { shopify: Array(WEEKS).fill(Math.round(avgLast4(shopWeeks))) };

  // Amazon: payouts every two weeks, fees and refunds from what Amazon actually charged.
  let amazonAdsWeekly = 0;
  if ((amazonCount ?? 0) > 0) {
    const { amazonReport } = await import("./amazon-report");
    const r = await amazonReport(shop, histFrom, histTo);
    const aw = Array(HISTORY_WEEKS).fill(0) as number[];
    for (const d of r.days) { const i = weekIdx(d.date); if (i >= 0 && i < HISTORY_WEEKS) aw[i] += d.gross; }
    const g = r.total.grossSales;
    channels.push({
      key: "amazon", name: "Amazon", delay: 2,
      feePct: g ? +(-(r.total.fees + r.total.accountFees) * vatUp / g).toFixed(4) : 0.15,
      refundPct: g ? +(-r.total.refunds * vatUp / g).toFixed(4) : 0.03,
    });
    priorSales.amazon = aw;
    sales.amazon = Array(WEEKS).fill(Math.round(avgLast4(aw)));
    const last28 = r.days.filter((d) => d.date >= addDaysYmd(start, -28)).reduce((s, d) => s + d.ads, 0);
    amazonAdsWeekly = Math.round(last28 / 4);
  }

  // Takealot: paid out weekly for delivered orders, so roughly two weeks after the order.
  let takealotAdsWeekly = 0;
  const { count: tkCount } = await db().from("takealot_connections").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
  if ((tkCount ?? 0) > 0) {
    const { takealotReport } = await import("./takealot");
    const r = await takealotReport(shop, histFrom, histTo);
    const tw = Array(HISTORY_WEEKS).fill(0) as number[];
    for (const d of r.days) { const i = weekIdx(d.date); if (i >= 0 && i < HISTORY_WEEKS) tw[i] += d.gross; }
    const g = r.total.grossSales;
    channels.push({
      key: "takealot", name: "Takealot", delay: 2,
      feePct: g ? +(-(r.total.fees + r.total.accountFees + (r.total.inbound ?? 0)) * vatUp / g).toFixed(4) : 0.2,
      refundPct: g ? +(-r.total.refunds * vatUp / g).toFixed(4) : 0.02,
    });
    priorSales.takealot = tw;
    sales.takealot = Array(WEEKS).fill(Math.round(avgLast4(tw)));
    const last28 = r.days.filter((d) => d.date >= addDaysYmd(start, -28)).reduce((s2, d) => s2 + d.ads, 0);
    takealotAdsWeekly = Math.round(last28 / 4);
  }

  // Noon: settles roughly weekly after delivery, so also about two weeks after the order.
  let noonAdsWeekly = 0;
  const { count: nnCount } = await db().from("noon_connections").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
  if ((nnCount ?? 0) > 0) {
    const { noonReport } = await import("./noon");
    const r = await noonReport(shop, histFrom, histTo);
    const nw = Array(HISTORY_WEEKS).fill(0) as number[];
    for (const d of r.days) { const i = weekIdx(d.date); if (i >= 0 && i < HISTORY_WEEKS) nw[i] += d.gross; }
    const g = r.total.grossSales;
    channels.push({
      key: "noon", name: "Noon", delay: 2,
      feePct: g ? +(-(r.total.fees + r.total.promotions + r.total.accountFees) * vatUp / g).toFixed(4) : 0.2,
      refundPct: g ? +(-r.total.refunds * vatUp / g).toFixed(4) : 0.02,
    });
    priorSales.noon = nw;
    sales.noon = Array(WEEKS).fill(Math.round(avgLast4(nw)));
    const last28 = r.days.filter((d) => d.date >= addDaysYmd(start, -28)).reduce((s2, d) => s2 + d.ads, 0);
    noonAdsWeekly = Math.round(last28 / 4);
  }

  // Ads: the average weekly spend of the last 4 weeks, per platform.
  const adByPlatform = new Map<string, number>();
  for (const a of ads ?? []) adByPlatform.set(a.platform, (adByPlatform.get(a.platform) ?? 0) + Number(a.spend));
  if (amazonAdsWeekly) adByPlatform.set("amazon", amazonAdsWeekly * 4);
  if (takealotAdsWeekly) adByPlatform.set("takealot", takealotAdsWeekly * 4);
  if (noonAdsWeekly) adByPlatform.set("noon", noonAdsWeekly * 4);
  const adRows: CfRowDef[] = [...adByPlatform.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    .map(([p]) => ({ key: `ads_${p}`, label: `Advertising: ${PLATFORM[p] ?? p}`, group: "out", auto: true, hint: "Average of the last 4 weeks" }));

  // Xero or QuickBooks, when connected: bank balance, unpaid bills and invoices, and overheads from the books.
  const { data: xc } = await db().from("accounting_connections").select("provider, tenant_id, bank_balance, bank_as_of, use_for_fixed").eq("shop_id", shop.id).maybeSingle();
  const hasBooks = !!xc?.tenant_id;
  const { accountingFixedCosts, PROVIDER_NAME } = await import("./accounting");
  const books = xc ? PROVIDER_NAME[xc.provider as "xero" | "quickbooks"] : "";
  const booksFixed = hasBooks ? await accountingFixedCosts(shop.id, today) : null;
  const fixedSched = scheduleFixedCosts(booksFixed
    ? booksFixed.map((f) => ({ amount: f.amount, frequency: f.frequency, startDate: f.startDate, endDate: f.endDate, category: f.category }))
    : (fixed ?? []).map((f) => ({
      amount: Number(f.amount), frequency: f.frequency, startDate: f.start_date, endDate: f.end_date, category: f.category ?? "other",
    })), start);
  const fixedHint = booksFixed ? `From ${books}` : "From Expenses";
  const billsDue = Array(WEEKS).fill(0) as number[];
  const invoicesDue = Array(WEEKS).fill(0) as number[];
  if (hasBooks) {
    const { data: open } = await db().from("accounting_open_items").select("type, due_date, amount_due").eq("shop_id", shop.id).limit(5000);
    for (const inv of open ?? []) {
      // Overdue items land in week 1; anything due after the 13 weeks is left out.
      const i = inv.due_date && inv.due_date > start ? Math.floor((Date.parse(inv.due_date) - Date.parse(start)) / (7 * 864e5)) : 0;
      if (i >= WEEKS) continue;
      (inv.type === "ACCPAY" ? billsDue : invoicesDue)[i] += Number(inv.amount_due);
    }
  }
  const booksRows: CfRowDef[] = [];
  if (invoicesDue.some(Boolean)) booksRows.push({ key: "books_invoices", label: `Customer invoices due (${books})`, group: "in", auto: true, hint: "Unpaid invoices by due date; overdue ones in week 1" });
  if (billsDue.some(Boolean)) booksRows.push({ key: "books_bills", label: `Supplier bills due (${books})`, group: "out", auto: true, hint: "Unpaid bills by due date; overdue ones in week 1. Don't enter these again under stock or other costs." });

  const rows: CfRowDef[] = [
    ...booksRows.filter((r) => r.group === "in"),
    { key: "other_in", label: "Other cash in (loans, investment, tax refunds)", group: "in" },
    ...booksRows.filter((r) => r.group === "out"),
    { key: "stock_deposits", label: "Stock: supplier deposits", group: "out" },
    { key: "stock_balances", label: "Stock: supplier balances", group: "out" },
    { key: "freight", label: "Freight, duties & clearing", group: "out" },
    ...adRows,
    { key: "salaries", label: "Salaries & contractors", group: "out", auto: !!fixedSched.salaries, hint: fixedHint },
    { key: "overheads", label: "Rent, software & other overheads", group: "out", auto: !!fixedSched.overheads, hint: fixedHint },
    { key: "vat", label: "VAT / sales tax payments", group: "out" },
    { key: "income_tax", label: "Income tax", group: "out" },
    { key: "loans", label: "Loan repayments & interest", group: "out", auto: !!fixedSched.loans, hint: fixedSched.loans ? fixedHint : undefined },
    { key: "drawings", label: "Owner drawings", group: "out" },
    { key: "other_out", label: "Other costs", group: "out" },
  ];
  const values: Record<string, number[]> = {};
  for (const r of rows) values[r.key] = Array(WEEKS).fill(0);
  for (const r of adRows) values[r.key] = Array(WEEKS).fill(Math.round((adByPlatform.get(r.key.slice(4)) ?? 0) / 4));
  for (const [k, v] of Object.entries(fixedSched)) values[k] = v.map((x) => Math.round(x));
  if (booksRows.length) { values.books_invoices = invoicesDue.map(Math.round); values.books_bills = billsDue.map(Math.round); }

  const fixedWeekly = Object.values(fixedSched).flat().reduce((a, b) => a + b, 0) / WEEKS;
  return {
    start, currency: shop.currency,
    settings: (saved?.settings ?? {}) as CfSettings,
    overrides: (saved?.overrides ?? {}) as CfOverrides,
    base: {
      opening: xc?.bank_balance != null ? Math.round(Number(xc.bank_balance)) : null,
      openingNote: xc?.bank_balance != null ? `From ${books}, bank accounts as at ${xc.bank_as_of}` : undefined,
      buffer: Math.round(fixedWeekly * 6), fulfilPct: rev ? +(fulfil / rev).toFixed(4) : 0.1,
      channels, sales, priorSales, rows, values,
    },
  };
}

/** Keeps only changes for weeks still in the forecast window, so the saved data never grows. */
export function pruneOverrides(o: CfOverrides, start: string): CfOverrides {
  const out: CfOverrides = {};
  for (const [k, byDate] of Object.entries(o)) {
    const kept = Object.fromEntries(Object.entries(byDate).filter(([d, v]) => d >= start && Number.isFinite(v)));
    if (Object.keys(kept).length) out[k] = kept;
  }
  return out;
}
