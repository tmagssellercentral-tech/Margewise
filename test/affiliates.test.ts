import { describe, expect, it } from "vitest";
import { addMonths, commissionLines, normaliseCode, referralMonth, type Txn } from "../src/lib/affiliates";

const sale = (id: string, date: string, net: number, interval = "EVERY_30_DAYS", charge = "c1"): Txn =>
  ({ id, type: "AppSubscriptionSale", created_at: `${date}T10:00:00+00:00`, net, billing_interval: interval, charge_id: charge });
const refund = (id: string, date: string, net: number, charge = "c1"): Txn =>
  ({ id, type: "AppSaleAdjustment", created_at: `${date}T12:00:00+00:00`, net, billing_interval: null, charge_id: charge });
const sum = (ls: { commission: number }[]) => Math.round(ls.reduce((s, l) => s + l.commission, 0) * 100) / 100;

describe("affiliate commission", () => {
  it("clamps month ends and counts referral months", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(referralMonth("2026-01-15", "2026-01-15")).toBe(1);
    expect(referralMonth("2026-01-15", "2026-02-14")).toBe(1);
    expect(referralMonth("2026-01-15", "2026-02-15")).toBe(2);
    expect(referralMonth("2026-01-15", "2027-01-15")).toBe(13);
  });

  it("pays 50% for two months, 25% for ten, then stops", () => {
    const txns = Array.from({ length: 14 }, (_, i) => sale(`s${i}`, addMonths("2026-01-10", i), 59));
    const { lines } = commissionLines(txns, "2026-01-01T00:00:00+00:00", "2027-12-31");
    expect(lines).toHaveLength(12);
    expect(lines.slice(0, 2).every((l) => l.rate === 0.5)).toBe(true);
    expect(lines.slice(2).every((l) => l.rate === 0.25)).toBe(true);
    expect(sum(lines)).toBe(59 * 0.5 * 2 + 59 * 0.25 * 10); // 206.50
  });

  it("splits annual plans into twelve monthly amounts earned as they fall due", () => {
    const txns = [sale("a", "2026-03-01", 569, "ANNUAL")];
    const half = commissionLines(txns, "2026-02-01T00:00:00+00:00", "2026-05-15").lines;
    expect(half).toHaveLength(3); // March, April, May so far
    expect(half[0].commission).toBeCloseTo((569 / 12) * 0.5, 2);
    const year = commissionLines(txns, "2026-02-01T00:00:00+00:00", "2027-06-01").lines;
    expect(year).toHaveLength(12);
    expect(sum(year)).toBeCloseTo((569 / 12) * (0.5 * 2 + 0.25 * 10), 1);
  });

  it("does not count stores that paid before the code was entered", () => {
    const res = commissionLines([sale("s", "2026-01-10", 29)], "2026-02-01T00:00:00+00:00", "2026-12-31");
    expect(res.qualifies).toBe(false);
    expect(res.lines).toHaveLength(0);
  });

  it("reverses a refunded monthly payment at the rate it earned", () => {
    const txns = [sale("s1", "2026-01-10", 29), sale("s2", "2026-02-10", 29), sale("s3", "2026-03-10", 29), refund("r", "2026-03-20", -29)];
    const { lines } = commissionLines(txns, "2026-01-01T00:00:00+00:00", "2026-12-31");
    expect(sum(lines)).toBe(14.5 + 14.5 + 7.25 - 7.25);
  });

  it("an annual refund removes the unearned months first", () => {
    const txns = [sale("a", "2026-03-01", 600, "ANNUAL"), refund("r", "2026-03-10", -550)];
    const { lines } = commissionLines(txns, "2026-02-01T00:00:00+00:00", "2027-12-31");
    expect(sum(lines)).toBe(25); // only the first $50 month stays, at 50%
  });

  it("holds commission for 30 days", () => {
    const { lines } = commissionLines([sale("s", "2026-01-10", 29)], "2026-01-01T00:00:00+00:00", "2026-01-20");
    expect(lines[0].payableFrom).toBe("2026-02-09");
  });

  it("normalises codes", () => expect(normaliseCode(" john-25 ")).toBe("JOHN25"));
});
