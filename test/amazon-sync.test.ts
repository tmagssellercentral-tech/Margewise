import { describe, expect, it } from "vitest";
import { parseEvents } from "../src/lib/amazon-sync";

const m = (n: number) => ({ CurrencyCode: "ZAR", CurrencyAmount: n });

describe("parseEvents", () => {
  const ev = {
    ShipmentEventList: [{
      AmazonOrderId: "1", MarketplaceName: "Amazon.co.za", PostedDate: "2026-12-01T10:00:00Z",
      ShipmentItemList: [{
        SellerSKU: "BAND-1", QuantityShipped: 2,
        ItemChargeList: [{ ChargeType: "Principal", ChargeAmount: m(400) }, { ChargeType: "Tax", ChargeAmount: m(60) }, { ChargeType: "ShippingCharge", ChargeAmount: m(20) }],
        ItemFeeList: [{ FeeType: "Commission", FeeAmount: m(-60) }, { FeeType: "FBAPerUnitFulfillmentFee", FeeAmount: m(-90) }],
        PromotionList: [{ PromotionAmount: m(-20) }],
      }],
    }],
    RefundEventList: [{
      AmazonOrderId: "1", MarketplaceName: "Amazon.co.za", PostedDate: "2026-12-05T10:00:00Z",
      ShipmentItemAdjustmentList: [{ SellerSKU: "BAND-1", QuantityShipped: 1, ItemChargeAdjustmentList: [{ ChargeType: "Principal", ChargeAmount: m(-200) }], ItemFeeAdjustmentList: [{ FeeType: "Commission", FeeAmount: m(24) }] }],
    }],
    ServiceFeeEventList: [{ FeeReason: "", FeeList: [{ FeeType: "Subscription", FeeAmount: m(-500) }] }],
    ProductAdsPaymentEventList: [{ postedDate: "2026-12-03T00:00:00Z", transactionType: "charge", invoiceId: "X", baseValue: m(300), taxValue: m(45) }],
  };
  const rows = parseEvents("c1", ev, "2026-12-07T00:00:00Z");

  it("splits a sale into sales, tax, promotions and fees", () => {
    const s = rows.find((r) => r.kind === "sale")!;
    expect(s).toMatchObject({ sku: "BAND-1", quantity: 2, sales: 420, tax: 60, promotions: -20, fees: -150, order_id: "1" });
  });
  it("keeps refunds negative with fees given back", () => {
    expect(rows.find((r) => r.kind === "refund")).toMatchObject({ quantity: -1, sales: -200, fees: 24 });
  });
  it("dates undated service fees with the fallback and records ad invoices as a cost", () => {
    expect(rows.find((r) => r.event_type === "ServiceFee")).toMatchObject({ fees: -500, posted_at: "2026-12-07T00:00:00Z" });
    expect(rows.find((r) => r.kind === "ads")).toMatchObject({ fees: -300, tax: 45 });
  });
  it("gives the same ids when the same page is read twice", () => {
    expect(parseEvents("c1", ev, "2026-12-07T00:00:00Z").map((r) => r.id)).toEqual(rows.map((r) => r.id));
  });
});
