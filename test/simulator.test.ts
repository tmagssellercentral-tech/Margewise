import { describe, expect, it } from "vitest";
import { simulate, type Baseline } from "../src/app/forecast/simulator";

const b: Baseline = { orders: 100, revenueIncl: 11500, netRevenue: 10000, cogs: 4000, paymentFees: 300, courier: 800, packaging: 100, returnsCost: 200, contribution: 4600, adSpend: 2000, fixedCosts: 1000, roasFactor: 1 };
const zero = { price: 0, orders: 0, ads: 0, cost: 0, ship: 0, fixed: 0 };

describe("profit simulator", () => {
  it("reproduces the baseline with no changes", () => {
    const r = simulate(b, zero);
    expect(r.netProfit).toBeCloseTo(1600);
    expect(r.breakEvenRoas).toBeCloseTo(11500 / 4600);
  });
  it("a 10% price rise adds net revenue less fees and returns", () => {
    const r = simulate(b, { ...zero, price: 10 });
    expect(r.netProfit).toBeCloseTo(1600 + 1000 - 30 - 20);
  });
  it("more orders bring their variable costs", () => {
    const r = simulate(b, { ...zero, orders: 10 });
    expect(r.netProfit).toBeCloseTo(1600 + 460);
  });
  it("cutting ad spend and fixed costs", () => {
    expect(simulate(b, { ...zero, ads: -50, fixed: -10 }).netProfit).toBeCloseTo(1600 + 1000 + 100);
  });
});
