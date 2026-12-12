import { describe, expect, it } from "vitest";
import { computeCashflow, mondayOf, scheduleFixedCosts, WEEKS, type CfInputs } from "../src/lib/cashflow";

const flat = (v: number) => Array(WEEKS).fill(v);
const base = (): CfInputs => ({
  start: "2026-12-14", opening: 85000, buffer: 60000, fulfilPct: 0.12,
  channels: [
    { key: "web", name: "Website", delay: 1, feePct: 0.03, refundPct: 0.04 },
    { key: "amz", name: "Amazon", delay: 2, feePct: 0.3, refundPct: 0.06 },
  ],
  sales: { web: flat(20000), amz: flat(16000) },
  priorSales: { web: [0, 18000], amz: [10000, 12000] },
  rows: [{ key: "ads_meta", label: "Meta", group: "out" }, { key: "stock_deposits", label: "Deposits", group: "out" }],
  values: { ads_meta: flat(4000), stock_deposits: [0, 30000, ...Array(WEEKS - 2).fill(0)] },
});

describe("computeCashflow", () => {
  it("pays sales out after each channel's delay, less fees and refunds, using pre-start sales first", () => {
    const r = computeCashflow(base());
    // Week 1: web pays last week's 18 000, Amazon pays the week before last's 10 000.
    expect(r.weeks[0].payouts.web).toBeCloseTo(18000 * 0.93);
    expect(r.weeks[0].payouts.amz).toBeCloseTo(10000 * 0.64);
    expect(r.weeks[1].payouts.amz).toBeCloseTo(12000 * 0.64);
    expect(r.weeks[2].payouts.amz).toBeCloseTo(16000 * 0.64);
    // Cash out: fulfilment on this week's sales plus the rows.
    expect(r.weeks[1].cashOut).toBeCloseTo(36000 * 0.12 + 4000 + 30000);
    expect(r.weeks[0].closing).toBeCloseTo(85000 + 18000 * 0.93 + 6400 - 36000 * 0.12 - 4000);
    expect(r.weeks[1].opening).toBe(r.weeks[0].closing);
  });
  it("flags weeks below the buffer and finds the lowest point", () => {
    const r = computeCashflow({ ...base(), buffer: 90000 });
    expect(r.summary.firstBelowBuffer).toBe("2026-12-21");
    expect(r.weeks[1].status).toBe("low");
    expect(r.summary.lowestWeek).toBe(r.weeks.reduce((m, w) => (w.closing < m.closing ? w : m)).start);
    expect(r.summary.stockShare).toBeCloseTo(30000 / r.summary.totalIn);
  });
});

describe("scheduleFixedCosts", () => {
  it("puts monthly costs in the week they fall due, and month-end costs on short months' last day", () => {
    const s = scheduleFixedCosts([
      { amount: 22000, frequency: "monthly", startDate: "2026-01-25", endDate: null, category: "Salaries" },
      { amount: 500, frequency: "monthly", startDate: "2026-01-31", endDate: null, category: "Software" },
      { amount: 100, frequency: "weekly", startDate: "2026-01-05", endDate: null, category: "Other" },
    ], "2026-12-14");
    expect(s.salaries[1]).toBe(22000); // 25 Dec falls in the week of 21 Dec
    expect(s.salaries.reduce((a, b) => a + b, 0)).toBe(66000); // Dec, Jan, Feb within 13 weeks
    expect(s.overheads[2]).toBe(600); // 31 Dec + weekly
    expect(s.overheads[10]).toBe(600); // 28 Feb (last day of Feb) + weekly
  });
  it("starts the week on Monday", () => {
    expect(mondayOf("2026-12-12")).toBe("2026-12-07");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
  });
});
