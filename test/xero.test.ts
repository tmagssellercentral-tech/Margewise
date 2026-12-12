import { describe, expect, it } from "vitest";
import { defaultCategory } from "../src/lib/xero";

describe("defaultCategory", () => {
  it("leaves out costs Margewise already counts", () => {
    for (const n of ["Advertising", "Facebook ads", "Merchant fees", "Shopify fees", "Takealot commission", "Courier & postage", "Depreciation", "Cost of sales", "Purchases"]) {
      expect(defaultCategory(n)).toBe("skip");
    }
  });
  it("groups overheads", () => {
    expect(defaultCategory("Salaries and wages")).toBe("salaries");
    expect(defaultCategory("Rent")).toBe("rent");
    expect(defaultCategory("Software subscriptions")).toBe("software");
    expect(defaultCategory("Accounting fees")).toBe("accounting");
    expect(defaultCategory("Insurance")).toBe("insurance");
    expect(defaultCategory("Telephone & internet")).toBe("utilities");
    expect(defaultCategory("Interest paid")).toBe("loan repayments");
    expect(defaultCategory("General expenses")).toBe("other");
  });
});
