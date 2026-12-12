// Takealot (South Africa) through the Takealot Marketplace API, with the seller's own API key
// (Seller Portal → Settings → API Access; one active key per seller). Read-only.
//
// Sales come per order line with Takealot's fees (success, fulfilment, courier collection, stock
// transfer). Account costs come from the transaction ledger: subscription, storage, removal orders,
// penalties, stock-loss payments and ad credit purchases (Takealot has no ads API, so ad spend is
// counted when credit is bought).

import { db, loadConfig, type Shop } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { addDays, localDate } from "./dates";
import { costMultiplier } from "./engine";
import type { AmazonLine, AmazonReport } from "./amazon-report";

const BASE = "https://marketplace-api.takealot.com/v1";

/** Thrown when Takealot keeps asking us to slow down; the sync stops and carries on next time. */
export class TakealotBusy extends Error {}

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

async function tk<T>(key: string, path: string, query: Record<string, string | string[]> = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) for (const x of Array.isArray(v) ? v : [v]) qs.append(k, x);
  const url = `${BASE}${path}${qs.size ? `?${qs}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "X-API-Key": key, accept: "application/json" }, cache: "no-store" });
    if (res.status === 429) {
      if (attempt >= 3) throw new TakealotBusy("Takealot is limiting requests");
      const wait = Math.min(20, Number(res.headers.get("retry-after")) || Number(res.headers.get("x-ratelimit-reset")) || 5 * (attempt + 1));
      await sleep(wait);
      continue;
    }
    // Pace ourselves when the allowance for this window is nearly used up.
    const left = Number(res.headers.get("x-ratelimit-remaining"));
    if (res.ok && Number.isFinite(left) && left <= 1) await sleep(Math.min(20, Number(res.headers.get("x-ratelimit-reset")) || 5));
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) throw new Error("Takealot didn't accept the API key: it may have been replaced or switched off in the Seller Portal");
    if (!res.ok) throw new Error(`Takealot ${path} ${res.status}: ${body.message ?? JSON.stringify(body).slice(0, 200)}`);
    return body as T;
  }
}

/** Checks the key and saves it (encrypted). */
export async function connectTakealot(shopId: string, apiKey: string) {
  const key = apiKey.trim();
  if (key.length < 10 || key.length > 400) throw new Error("That doesn't look like a Takealot API key");
  const seller = await tk<{ seller_id?: number; display_name?: string; legal_name?: string }>(key, "/seller");
  const { data, error } = await db().from("takealot_connections").upsert({
    shop_id: shopId, api_key_enc: encrypt(key), seller_id: seller.seller_id ?? null, seller_name: seller.display_name ?? seller.legal_name ?? null,
    connected_at: new Date().toISOString(), sales_synced_through: null, tx_synced_through: null, last_error: null,
  }, { onConflict: "shop_id" }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Couldn't save the Takealot connection");
  return { id: data.id as string, name: seller.display_name ?? seller.legal_name ?? "your Takealot account" };
}

interface Page<T> { items?: T[]; continuation_token?: string | null }
interface Sale {
  order_item_id: number; order_id?: number; order_date?: string; sale_status?: string; sku?: string; selling_price?: number; quantity?: number;
  success_fee?: number; fulfillment_fee?: number; courier_collection_fee?: number; stock_transfer_fee?: number; total_fees?: number;
}
interface Txn {
  transaction_id: number; transaction_type?: string; amount_incl_vat?: number; vat_multiplier?: number; created_at?: string;
  references?: { order_id?: number; manual_reference?: string; rule?: string; purchase_order_number?: number };
}

const FIRST_LOAD_DAYS = 90;
const RECHECK_DAYS = 45; // sale statuses (returns, cancellations) keep changing for weeks

/** Pulls sales (re-reading the last 45 days) and new ledger transactions, within a time budget. */
export async function syncTakealot(shop: Shop, budgetMs = 50_000) {
  const started = Date.now();
  const { data: c } = await db().from("takealot_connections").select("*").eq("shop_id", shop.id).maybeSingle();
  if (!c) return { sales: 0, transactions: 0, paused: false };
  const key = decrypt(c.api_key_enc);
  const today = localDate(new Date(), shop.timezone);
  let sales = 0, txns = 0;
  try {
    // Sales, by order date, a week at a time so progress is kept if time runs out.
    let from = c.sales_synced_through ? addDays(c.sales_synced_through, -RECHECK_DAYS) : addDays(today, -FIRST_LOAD_DAYS);
    while (from <= today && Date.now() - started < budgetMs) {
      const to = addDays(from, 6) > today ? today : addDays(from, 6);
      let token: string | null | undefined;
      do {
        const p = await tk<Page<Sale>>(key, "/sales", token ? { continuation_token: token } : { order_date__gte: from, order_date__lte: to, limit: "100" });
        const rows = (p.items ?? []).filter((s) => s.order_item_id && s.order_date).map((s) => ({
          order_item_id: s.order_item_id, shop_id: shop.id, order_id: s.order_id ?? null, order_date: s.order_date!.slice(0, 10),
          sale_status: s.sale_status ?? null, sku: s.sku ?? null, selling_price: Number(s.selling_price ?? 0), quantity: Number(s.quantity ?? 0),
          success_fee: Number(s.success_fee ?? 0), fulfillment_fee: Number(s.fulfillment_fee ?? 0), courier_collection_fee: Number(s.courier_collection_fee ?? 0),
          stock_transfer_fee: Number(s.stock_transfer_fee ?? 0), total_fees: Number(s.total_fees ?? 0), updated_at: new Date().toISOString(),
        }));
        if (rows.length) {
          const { error } = await db().from("takealot_sales").upsert(rows, { onConflict: "order_item_id" });
          if (error) throw new Error(error.message);
          sales += rows.length;
        }
        token = p.continuation_token;
      } while (token);
      await db().from("takealot_connections").update({ sales_synced_through: to }).eq("id", c.id);
      from = addDays(to, 1);
    }

    // Account charges and payments from the ledger, a week at a time. Per-sale fees and customer payments
    // are skipped: the sales above already carry them, and they are most of the ledger.
    let txFrom = c.tx_synced_through ? Date.parse(c.tx_synced_through) - 3 * 864e5 : Date.parse(addDays(today, -FIRST_LOAD_DAYS));
    const now = Date.now();
    while (txFrom < now && Date.now() - started < budgetMs) {
      const txTo = Math.min(txFrom + 7 * 864e5, now);
      let token: string | null | undefined;
      do {
        const p = await tk<Page<Txn>>(key, "/transactions", token ? { continuation_token: token }
          : { created_at__gte: new Date(txFrom).toISOString(), created_at__lte: new Date(txTo).toISOString(), limit: "100", expands: "references", transaction_type__in: LEDGER_TYPES });
        const rows = (p.items ?? []).filter((t) => t.transaction_id && t.created_at).map((t) => ({
          transaction_id: t.transaction_id, shop_id: shop.id, created_at: t.created_at!, transaction_type: t.transaction_type ?? "unknown",
          amount_incl_vat: Number(t.amount_incl_vat ?? 0), vat_multiplier: t.vat_multiplier ?? null, order_id: t.references?.order_id ?? null,
          reference: t.references?.manual_reference ?? t.references?.rule ?? (t.references?.purchase_order_number ? `PO ${t.references.purchase_order_number}` : null),
        }));
        if (rows.length) {
          const { error } = await db().from("takealot_transactions").upsert(rows, { onConflict: "transaction_id" });
          if (error) throw new Error(error.message);
          txns += rows.length;
        }
        token = p.continuation_token;
      } while (token);
      await db().from("takealot_connections").update({ tx_synced_through: new Date(txTo).toISOString() }).eq("id", c.id);
      txFrom = txTo;
    }
    await db().from("takealot_connections").update({ last_sync_at: new Date().toISOString(), last_error: null }).eq("id", c.id);
    return { sales, transactions: txns, paused: false };
  } catch (e) {
    // Progress is saved week by week, so being slowed down just means the rest loads next time.
    if (e instanceof TakealotBusy) {
      await db().from("takealot_connections").update({ last_sync_at: new Date().toISOString(), last_error: null }).eq("id", c.id);
      return { sales, transactions: txns, paused: true };
    }
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("takealot_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString() }).eq("id", c.id);
    throw e;
  }
}

/** Ledger entries Margewise uses (account charges, ad credit, stock-loss payments). */
const LEDGER_TYPES = [
  "charge-subscription-fee", "charge-storage-fee", "payment-storage-fee-rebate", "reversal-storage-fee-rebate-reversal",
  "charge-manual", "reversal-manual", "payment-manual", "charge-order-cancellation-penalty",
  "charge-removal-order", "charge-removal-order-fee", "charge-takealot-removal-order-fee", "charge-returns-removal-order-fee", "reversal-removal-order-fee-reversal",
  "charge-ad-credit-purchase", "payment-stock-loss-payment", "reversal-stock-loss-reversal", "charge-stock-loss-success-fee",
  "reversal-stock-loss-success-fee-reversal", "charge-stock-loss-fulfilment-fee", "reversal-stock-loss-fulfilment-fee-reversal", "payment-return-dispute-payment",
];

export async function syncAllTakealot(budgetMs = 60_000) {
  const started = Date.now();
  const { data } = await db().from("takealot_connections").select("shop_id").order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { shop: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    const left = budgetMs - (Date.now() - started);
    if (left < 15_000) break;
    const { data: shop } = await db().from("shops").select("*").eq("id", c.shop_id).single();
    if (!shop) continue;
    try { out.push({ shop: c.shop_id, ok: true, detail: await syncTakealot(shop, Math.min(left - 10_000, 45_000)) }); }
    catch (e) { out.push({ shop: c.shop_id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

// ---------- Report ----------

/** Ledger types that are already counted per sale, or are money movements rather than income or cost. */
const PER_SALE_OR_TRANSFER = /^(charge|reversal)-(success|fulfilment|courier-collection|stock-transfer)-fee$|customer-order|disbursement|eft-payment|debit-order|funding-repayment/;

export type SaleKind = "sale" | "returned" | "cancelled";
/** Takealot statuses: cancelled orders count for nothing; returned items are refunded (fulfilment and courier fees stay). */
export function saleKind(status: string | null | undefined): SaleKind {
  const s = (status ?? "").toLowerCase();
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("return")) return "returned";
  return "sale";
}

const blank = (key: string): AmazonLine => ({ key, units: 0, orders: 0, sales: 0, promotions: 0, refunds: 0, fees: 0, cogs: 0, profit: 0, costKnown: true });

/** Takealot in the same shape as the Amazon report, so the Marketplaces page, Overview, P&L and cash flow can use it. */
export async function takealotReport(shop: Shop, from: string, to: string): Promise<AmazonReport> {
  const { data: conn } = await db().from("takealot_connections").select("last_sync_at").eq("shop_id", shop.id).maybeSingle();
  const sales: Record<string, unknown>[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("takealot_sales").select("order_id, order_date, sale_status, sku, selling_price, quantity, success_fee, fulfillment_fee, courier_collection_fee, stock_transfer_fee")
      .eq("shop_id", shop.id).gte("order_date", from).lte("order_date", to).order("order_item_id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    sales.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const { data: txns } = await db().from("takealot_transactions").select("created_at, transaction_type, amount_incl_vat, vat_multiplier, reference")
    .eq("shop_id", shop.id).gte("created_at", addDays(from, -1)).lte("created_at", addDays(to, 2)).limit(20000);

  const { config, costOverrides } = await loadConfig(shop);
  const vatDiv = config.vatRegistered && shop.country === "ZA" ? 1 + config.vatRate : 1;
  const skus = [...new Set(sales.map((s) => s.sku as string | null).filter((x): x is string => !!x))];
  const lastCost = new Map<string, number>();
  if (skus.length) {
    const { data } = await db().from("order_lines").select("sku, unit_cost, id").eq("shop_id", shop.id).in("sku", skus).not("unit_cost", "is", null).limit(20000);
    for (const l of data ?? []) lastCost.set(l.sku, Number(l.unit_cost));
  }
  const costOf = (sku: string) => costOverrides.get(sku) ?? lastCost.get(sku) ?? null;

  const total = { ...blank("total"), ads: 0, accountFees: 0, reimbursements: 0, profitAfterAds: 0, grossSales: 0, adSales: 0, inbound: 0 };
  const bySku = new Map<string, AmazonLine>();
  const orders = new Map<string, Set<string>>();
  const missing = new Set<string>();
  type Day = { orders: Set<string>; net: number; refunds: number; incl: number; gross: number; cogs: number; fees: number; other: number; ads: number };
  const dayMap = new Map<string, Day>();
  const day = (d: string) => dayMap.get(d) ?? dayMap.set(d, { orders: new Set(), net: 0, refunds: 0, incl: 0, gross: 0, cogs: 0, fees: 0, other: 0, ads: 0 }).get(d)!;

  for (const s of sales) {
    const kind = saleKind(s.sale_status as string);
    if (kind === "cancelled") continue;
    const sku = String(s.sku ?? "(no SKU)");
    const qty = Number(s.quantity ?? 0);
    // selling_price is the line total (all units), incl. VAT: it matches Takealot's customer-order payments.
    const grossIncl = Number(s.selling_price ?? 0);
    const feesIncl = kind === "returned"
      ? Number(s.fulfillment_fee) + Number(s.courier_collection_fee) + Number(s.stock_transfer_fee) // success fee is reversed on returns
      : Number(s.success_fee) + Number(s.fulfillment_fee) + Number(s.courier_collection_fee) + Number(s.stock_transfer_fee);
    const sale = grossIncl / vatDiv, fees = -feesIncl / vatDiv;
    let cogs = 0;
    if (kind === "sale") {
      const c = costOf(sku);
      if (c == null) missing.add(sku); else cogs = c * qty * costMultiplier(config);
    }
    const line = bySku.get(sku) ?? blank(sku);
    bySku.set(sku, line);
    if (kind === "sale" && costOf(sku) == null) line.costKnown = false;
    for (const l of [total, line]) {
      l.sales += sale; l.units += qty; l.fees += fees; l.cogs += cogs;
      if (kind === "returned") l.refunds -= sale;
    }
    total.grossSales += grossIncl;
    const dd = day(String(s.order_date));
    dd.gross += grossIncl; dd.incl += kind === "returned" ? 0 : grossIncl; dd.net += kind === "returned" ? 0 : sale;
    if (kind === "returned") dd.refunds += sale;
    dd.cogs += cogs; dd.fees += fees;
    if (s.order_id) {
      dd.orders.add(String(s.order_id));
      for (const k of ["total", sku]) (orders.get(k) ?? orders.set(k, new Set()).get(k)!).add(String(s.order_id));
    }
  }

  for (const t of txns ?? []) {
    const type = String(t.transaction_type);
    if (PER_SALE_OR_TRANSFER.test(type)) continue;
    const d = localDate(new Date(t.created_at), shop.timezone);
    if (d < from || d > to) continue;
    // Takealot's vat_multiplier is the VAT rate (0.15), or 0 for entries without VAT.
    const vm = Number(t.vat_multiplier) || 0;
    const mult = config.vatRegistered ? (vm >= 1 ? vm : 1 + vm) : 1;
    const amt = Number(t.amount_incl_vat) / mult; // charges negative, payments positive (as Takealot reports them)
    const signed = type.startsWith("charge") ? -Math.abs(amt) : type.startsWith("payment") ? Math.abs(amt) : amt;
    if (type === "charge-ad-credit-purchase") { total.ads += -signed; day(d).ads += -signed; }
    else if (/stock-loss|return-dispute/.test(type)) { total.reimbursements += signed; day(d).other += signed; }
    // "TCS - …" manual charges: Takealot's courier collecting stock from the seller's warehouse for its DCs.
    else if (/^charge-manual|^reversal-manual/.test(type) && /^TCS\b/i.test(String(t.reference ?? ""))) { total.inbound += signed; day(d).other += signed; }
    else { total.accountFees += signed; day(d).other += signed; }
  }

  const finish = (l: AmazonLine) => {
    l.orders = orders.get(l.key)?.size ?? 0;
    l.profit = l.sales + l.promotions + l.refunds + l.fees - l.cogs;
    return l;
  };
  finish(total);
  total.profit += total.accountFees + total.reimbursements + total.inbound;
  total.profitAfterAds = total.profit - total.ads;
  return {
    connected: !!conn, lastSync: conn?.last_sync_at ?? null, total, adsSource: "invoices", campaigns: [],
    markets: [{ ...total, key: "Takealot" }],
    skus: [...bySku.values()].map(finish).sort((a, b) => b.sales - a.sales),
    missingCost: [...missing],
    days: [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, orders: d.orders.size, net: d.net, refunds: d.refunds, incl: d.incl, gross: d.gross, cogs: d.cogs, fees: d.fees, other: d.other, ads: d.ads })),
  };
}
