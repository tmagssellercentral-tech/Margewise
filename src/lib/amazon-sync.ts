// Amazon money in, money out: reads the seller's financial events (sales, Amazon fees, refunds,
// reimbursements, service fees, Sponsored Products invoices) from the Finances API and stores one row
// per order item or fee. Re-reading a period is safe: each row has a stable id built from its content.

import { createHash } from "node:crypto";
import { db } from "./db";
import { amazonAccessToken } from "./amazon-connect";
import { spGet, type AmazonRegion } from "./amazon";

interface Money { CurrencyCode?: string; CurrencyAmount?: number }
interface Charge { ChargeType?: string; ChargeAmount?: Money }
interface Fee { FeeType?: string; FeeAmount?: Money }
interface Promo { PromotionAmount?: Money }
interface Withheld { TaxesWithheld?: Charge[] }
interface Item {
  SellerSKU?: string; QuantityShipped?: number;
  ItemChargeList?: Charge[]; ItemChargeAdjustmentList?: Charge[];
  ItemFeeList?: Fee[]; ItemFeeAdjustmentList?: Fee[];
  PromotionList?: Promo[]; PromotionAdjustmentList?: Promo[];
  ItemTaxWithheldList?: Withheld[];
}
interface OrderEvent {
  AmazonOrderId?: string; MarketplaceName?: string; PostedDate?: string;
  ShipmentItemList?: Item[]; ShipmentItemAdjustmentList?: Item[];
  ShipmentFeeList?: Fee[]; OrderFeeList?: Fee[]; ShipmentFeeAdjustmentList?: Fee[]; OrderFeeAdjustmentList?: Fee[];
}
type Events = Record<string, unknown[] | undefined>;

export interface FinRow {
  id: string; posted_at: string; marketplace: string | null; order_id: string | null; sku: string | null;
  kind: "sale" | "refund" | "fee" | "adjustment" | "ads"; event_type: string; quantity: number;
  sales: number; tax: number; promotions: number; fees: number; other: number; currency: string | null; detail: string | null;
}

const amt = (m?: Money) => Number(m?.CurrencyAmount ?? 0);
const cur = (...ms: (Money | undefined)[]) => ms.find((m) => m?.CurrencyCode)?.CurrencyCode ?? null;
const sum = <T>(xs: T[] | undefined, f: (x: T) => number) => (xs ?? []).reduce((s, x) => s + f(x), 0);
const isTax = (t?: string) => /tax/i.test(t ?? "");
const r2 = (n: number) => Math.round(n * 100) / 100;

function rowId(connectionId: string, eventType: string, raw: unknown, n: number) {
  return createHash("sha1").update(`${connectionId}|${eventType}|${n}|${JSON.stringify(raw)}`).digest("hex");
}

/** Turns one page of financial events into rows. `fallbackPosted` dates events Amazon sends without a date. */
export function parseEvents(connectionId: string, ev: Events, fallbackPosted: string): FinRow[] {
  const rows: FinRow[] = [];
  const push = (r: Omit<FinRow, "id">, raw: unknown) => {
    const n = rows.filter((x) => x.event_type === r.event_type).length;
    rows.push({ ...r, sales: r2(r.sales), tax: r2(r.tax), promotions: r2(r.promotions), fees: r2(r.fees), other: r2(r.other), id: rowId(connectionId, r.event_type, raw, n) });
  };

  // Orders: shipments (sales) and the same structure for refunds, chargebacks and A-to-z claims.
  const orderLists: [string, FinRow["kind"]][] = [
    ["ShipmentEventList", "sale"], ["RefundEventList", "refund"], ["ChargebackEventList", "refund"], ["GuaranteeClaimEventList", "refund"],
  ];
  for (const [list, kind] of orderLists) {
    for (const e of (ev[list] ?? []) as OrderEvent[]) {
      const base = { posted_at: e.PostedDate ?? fallbackPosted, marketplace: e.MarketplaceName ?? null, order_id: e.AmazonOrderId ?? null, kind, event_type: list.replace("EventList", "") };
      for (const it of [...(e.ShipmentItemList ?? []), ...(e.ShipmentItemAdjustmentList ?? [])]) {
        const charges = [...(it.ItemChargeList ?? []), ...(it.ItemChargeAdjustmentList ?? [])];
        const fees = [...(it.ItemFeeList ?? []), ...(it.ItemFeeAdjustmentList ?? [])];
        const promos = [...(it.PromotionList ?? []), ...(it.PromotionAdjustmentList ?? [])];
        const withheld = (it.ItemTaxWithheldList ?? []).flatMap((w) => w.TaxesWithheld ?? []);
        push({
          ...base, sku: it.SellerSKU ?? null, quantity: Number(it.QuantityShipped ?? 0) * (kind === "sale" ? 1 : -1),
          sales: sum(charges.filter((c) => !isTax(c.ChargeType)), (c) => amt(c.ChargeAmount)),
          tax: sum(charges.filter((c) => isTax(c.ChargeType)), (c) => amt(c.ChargeAmount)) + sum(withheld, (c) => amt(c.ChargeAmount)),
          promotions: sum(promos, (p) => amt(p.PromotionAmount)),
          fees: sum(fees, (f) => amt(f.FeeAmount)), other: 0,
          currency: cur(...charges.map((c) => c.ChargeAmount), ...fees.map((f) => f.FeeAmount)),
          detail: fees.map((f) => f.FeeType).filter(Boolean).join(",") || null,
        }, it);
      }
      const orderFees = [...(e.ShipmentFeeList ?? []), ...(e.OrderFeeList ?? []), ...(e.ShipmentFeeAdjustmentList ?? []), ...(e.OrderFeeAdjustmentList ?? [])];
      if (orderFees.length) {
        push({ ...base, kind: "fee", sku: null, quantity: 0, sales: 0, tax: 0, promotions: 0, fees: sum(orderFees, (f) => amt(f.FeeAmount)), other: 0,
          currency: cur(...orderFees.map((f) => f.FeeAmount)), detail: orderFees.map((f) => f.FeeType).join(",") }, { o: e.AmazonOrderId, orderFees });
      }
    }
  }

  // Account fees: subscription, storage, long-term storage, label and other service fees.
  for (const e of (ev.ServiceFeeEventList ?? []) as { AmazonOrderId?: string; SellerSKU?: string; FeeReason?: string; FeeDescription?: string; FeeList?: Fee[]; PostedDate?: string }[]) {
    push({ posted_at: e.PostedDate ?? fallbackPosted, marketplace: null, order_id: e.AmazonOrderId ?? null, sku: e.SellerSKU ?? null, kind: "fee", event_type: "ServiceFee",
      quantity: 0, sales: 0, tax: 0, promotions: 0, fees: sum(e.FeeList, (f) => amt(f.FeeAmount)), other: 0,
      currency: cur(...(e.FeeList ?? []).map((f) => f.FeeAmount)), detail: [e.FeeReason, ...(e.FeeList ?? []).map((f) => f.FeeType), e.FeeDescription].filter(Boolean).join(",") }, e);
  }

  // Reimbursements and other adjustments (lost or damaged stock, etc.).
  for (const e of (ev.AdjustmentEventList ?? []) as { AdjustmentType?: string; PostedDate?: string; AdjustmentAmount?: Money; AdjustmentItemList?: { SellerSKU?: string; Quantity?: string | number; TotalAmount?: Money }[] }[]) {
    const items = e.AdjustmentItemList?.length ? e.AdjustmentItemList : [{ TotalAmount: e.AdjustmentAmount }];
    for (const it of items) {
      push({ posted_at: e.PostedDate ?? fallbackPosted, marketplace: null, order_id: null, sku: "SellerSKU" in it ? it.SellerSKU ?? null : null, kind: "adjustment", event_type: "Adjustment",
        quantity: Number(("Quantity" in it ? it.Quantity : 0) ?? 0) || 0, sales: 0, tax: 0, promotions: 0, fees: 0, other: amt(it.TotalAmount),
        currency: cur(it.TotalAmount), detail: e.AdjustmentType ?? null }, { e: e.AdjustmentType, p: e.PostedDate, it });
    }
  }

  // Sponsored Products charges invoiced through the seller account.
  for (const e of (ev.ProductAdsPaymentEventList ?? []) as { postedDate?: string; transactionType?: string; invoiceId?: string; baseValue?: Money; taxValue?: Money; transactionValue?: Money }[]) {
    push({ posted_at: e.postedDate ?? fallbackPosted, marketplace: null, order_id: null, sku: null, kind: "ads", event_type: "ProductAdsPayment",
      quantity: 0, sales: 0, tax: amt(e.taxValue), promotions: 0, fees: -Math.abs(amt(e.baseValue)) * (e.transactionType === "refund" ? -1 : 1), other: 0,
      currency: cur(e.baseValue, e.transactionValue), detail: [e.transactionType, e.invoiceId].filter(Boolean).join(" ") }, e);
  }

  // Coupons, deals and other programme fees that carry a single total.
  for (const list of ["CouponPaymentEventList", "SellerDealPaymentEventList", "SellerReviewEnrollmentPaymentEventList", "FBALiquidationEventList", "RemovalShipmentEventList"]) {
    for (const e of (ev[list] ?? []) as Record<string, unknown>[]) {
      const posted = String(e.PostedDate ?? e.postedDate ?? fallbackPosted);
      const total = (e.TotalAmount ?? e.totalAmount) as Money | undefined;
      const value = list === "FBALiquidationEventList" ? amt(e.LiquidationProceedsAmount as Money) + amt(e.LiquidationFeeAmount as Money) : amt(total);
      if (!value) continue;
      push({ posted_at: posted, marketplace: null, order_id: (e.AmazonOrderId as string) ?? null, sku: null, kind: list === "FBALiquidationEventList" ? "adjustment" : "fee",
        event_type: list.replace("EventList", ""), quantity: 0, sales: 0, tax: 0, promotions: 0,
        fees: list === "FBALiquidationEventList" ? 0 : value, other: list === "FBALiquidationEventList" ? value : 0,
        currency: cur(total, e.LiquidationProceedsAmount as Money), detail: String(e.dealDescription ?? e.couponId ?? e.TransactionType ?? "") || null }, e);
    }
  }
  return rows;
}

const DAY = 864e5;
const FIRST_LOAD_DAYS = 60;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pulls new financial events for one connection, in 7-day windows, until done or out of time. */
export async function syncAmazonConnection(connectionId: string, budgetMs = 50_000) {
  const started = Date.now();
  const { data: c, error } = await db().from("amazon_connections").select("id, shop_id, synced_through").eq("id", connectionId).single();
  if (error || !c) throw new Error("Amazon connection not found");
  let { token, region } = await amazonAccessToken(connectionId) as { token: string; region: AmazonRegion };
  let tokenAt = Date.now();
  // Amazon only serves events posted at least 2 minutes ago; re-read the last 2 days for late postings.
  const end = Date.now() - 5 * 60_000;
  let from = c.synced_through ? Math.min(Date.parse(c.synced_through), end) - 2 * DAY : end - FIRST_LOAD_DAYS * DAY;
  let stored = 0, pages = 0;
  try {
    while (from < end && Date.now() - started < budgetMs) {
      const to = Math.min(from + 7 * DAY, end);
      let next: string | undefined;
      do {
        if (Date.now() - tokenAt > 50 * 60_000) ({ token, region } = await amazonAccessToken(connectionId) as { token: string; region: AmazonRegion }, tokenAt = Date.now());
        const q: Record<string, string> = next ? { NextToken: next } : { PostedAfter: new Date(from).toISOString(), PostedBefore: new Date(to).toISOString(), MaxResultsPerPage: "100" };
        const r = await spGet<{ payload?: { FinancialEvents?: Events; NextToken?: string } }>(region, token, "/finances/v0/financialEvents", q);
        const rows = parseEvents(c.id, r.payload?.FinancialEvents ?? {}, new Date(to).toISOString());
        if (rows.length) {
          const { error: e } = await db().from("amazon_fin_events").upsert(rows.map((x) => ({ ...x, connection_id: c.id, shop_id: c.shop_id })), { onConflict: "id" });
          if (e) throw new Error(e.message);
          stored += rows.length;
        }
        next = r.payload?.NextToken;
        pages++;
        if (next) await sleep(2100); // the Finances API allows one call every 2 seconds
        if (next && Date.now() - started > budgetMs + 40_000) throw new Error("Amazon sync ran out of time mid-week; it will continue next run");
      } while (next);
      // Only move forward once the whole window is stored.
      await db().from("amazon_connections").update({ synced_through: new Date(to).toISOString(), last_sync_at: new Date().toISOString(), last_error: null }).eq("id", c.id);
      from = to;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("amazon_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString() }).eq("id", c.id);
    throw e;
  }
  return { stored, pages, done: from >= end };
}

/** Every Amazon connection, oldest sync first, within a total time budget (nightly cron). */
export async function syncAllAmazon(budgetMs = 120_000) {
  const started = Date.now();
  const { data } = await db().from("amazon_connections").select("id").order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { id: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    const left = budgetMs - (Date.now() - started);
    if (left < 15_000) break;
    try { out.push({ id: c.id, ok: true, detail: await syncAmazonConnection(c.id, Math.min(left - 10_000, 60_000)) }); }
    catch (e) { out.push({ id: c.id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}
