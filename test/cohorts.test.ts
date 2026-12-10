import { describe, expect, it } from "vitest";
import { buildCohorts, monthsBetween, shiftMonth } from "../src/lib/cohorts";

describe("cohorts", () => {
  it("counts months", () => {
    expect(monthsBetween("2026-11-01", "2027-02-01")).toBe(3);
    expect(shiftMonth("2026-01-01", -2)).toBe("2025-11-01");
  });
  it("builds cumulative revenue, repeat rate and payback", () => {
    const rows = [
      { cohort: "2026-10-01", age: 0, net_incl: 1150, new_repeaters: 0, cohort_customers: 10 },
      { cohort: "2026-10-01", age: 2, net_incl: 575, new_repeaters: 3, cohort_customers: 10 },
    ];
    const [c] = buildCohorts(rows, "2026-12-01", 1 / 1.15, 0.4, new Map([["2026-10-01", 50]]));
    expect(c.customers).toBe(10);
    expect(c.cac).toBe(5);
    expect(c.cells).toHaveLength(3);
    expect(c.cells[0].revenuePerCustomer).toBeCloseTo(100);
    expect(c.cells[1].revenuePerCustomer).toBeCloseTo(100); // no orders in month 1: carries forward
    expect(c.cells[2].revenuePerCustomer).toBeCloseTo(150);
    expect(c.cells[2].repeatRate).toBeCloseTo(0.3);
    expect(c.paybackAge).toBe(0); // 100 × 40% = 40 per customer ≥ CAC 5
  });
  it("leaves payback empty when profit never covers CAC", () => {
    const rows = [{ cohort: "2026-12-01", age: 0, net_incl: 100, new_repeaters: 0, cohort_customers: 10 }];
    const [c] = buildCohorts(rows, "2026-12-01", 1, 0.3, new Map([["2026-12-01", 1000]]));
    expect(c.cac).toBe(100);
    expect(c.paybackAge).toBeNull();
  });
});
