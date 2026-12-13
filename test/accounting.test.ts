import { describe, expect, it } from "vitest";
import { defaultCategory } from "../src/lib/accounting";
import { qbColumnMonths, qbReportRows, type QbReport } from "../src/lib/quickbooks";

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

describe("QuickBooks Profit and Loss by month", () => {
  const report: QbReport = {
    Columns: { Column: [
      { ColTitle: "", ColType: "Account" },
      { ColTitle: "Oct 2026", ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2026-10-01" }, { Name: "EndDate", Value: "2026-10-31" }] },
      { ColTitle: "Nov 1-13, 2026", ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2026-11-01" }, { Name: "EndDate", Value: "2026-11-13" }] },
      { ColTitle: "Total", ColType: "Money" },
    ] },
    Rows: { Row: [
      { type: "Section", Header: {}, Rows: { Row: [{ type: "Data", ColData: [{ value: "Sales", id: "1" }, { value: "100" }, { value: "50" }, { value: "150" }] }] } },
      { type: "Section", Header: {}, Rows: { Row: [
        { type: "Data", ColData: [{ value: "Rent", id: "12" }, { value: "1,000.00" }, { value: "" }, { value: "1,000.00" }] },
        { type: "Section", Header: {}, Rows: { Row: [{ type: "Data", ColData: [{ value: "Wages", id: "15" }, { value: "500" }, { value: "250" }, { value: "750" }] }] } },
      ] }, Summary: {} },
    ] },
  };
  it("maps money columns to months and skips the total", () => {
    expect(qbColumnMonths(report)).toEqual(["2026-10-01", "2026-11-01", null]);
  });
  it("flattens nested data rows with account ids", () => {
    const rows = qbReportRows(report);
    expect(rows.map((r) => r.id)).toEqual(["1", "12", "15"]);
    expect(rows[1].values).toEqual(["1,000.00", "", "1,000.00"]);
  });
});
