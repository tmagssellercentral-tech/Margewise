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
    expect(defaultCategory("Light Power & Heating")).toBe("utilities");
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

import { safeAccountsServer, safeApiDomain, txnAmount } from "../src/lib/zoho";

describe("Zoho Books", () => {
  it("only trusts Zoho accounts servers and API domains", () => {
    expect(safeAccountsServer("https://accounts.zoho.sa")).toBe("https://accounts.zoho.sa");
    expect(safeAccountsServer("https://accounts.zohocloud.ca")).toBe("https://accounts.zohocloud.ca");
    expect(safeAccountsServer("https://evil.example.com")).toBe("https://accounts.zoho.com");
    expect(safeAccountsServer("https://accounts.zoho.com.evil.io")).toBe("https://accounts.zoho.com");
    expect(safeApiDomain("https://www.zohoapis.eu", "https://accounts.zoho.eu")).toBe("https://www.zohoapis.eu");
    expect(safeApiDomain(undefined, "https://accounts.zoho.in")).toBe("https://www.zohoapis.in");
    expect(safeApiDomain("https://bad.example", "https://accounts.zohocloud.ca")).toBe("https://www.zohoapis.ca");
  });
  it("counts debits as costs and credits as reversals", () => {
    expect(txnAmount({ debit_amount: "1,200.50", credit_amount: 0 })).toBe(1200.5);
    expect(txnAmount({ debit_amount: 0, credit_amount: 200 })).toBe(-200);
    expect(txnAmount({ debit_or_credit: "credit", amount: 50 })).toBe(-50);
  });
});

import { convertPull, type AccountingPull } from "../src/lib/accounting";
import { dailyRates, USD_PEGS } from "../src/lib/fx";
import { daysBetween } from "../src/lib/dates";

describe("currency conversion", () => {
  const pull: AccountingPull = {
    currency: "ZAR",
    accounts: [{ id: "a", code: "", name: "Rent", type: "EXPENSE" }],
    expenses: [{ month: "2026-11-01", account_id: "a", amount: 1800 }],
    balance: 3600,
    open: [
      { invoice_id: "1", type: "ACCPAY", contact: null, number: null, due_date: "2026-12-20", amount_due: 900, currency: "ZAR" },
      { invoice_id: "2", type: "ACCREC", contact: null, number: null, due_date: "2026-12-20", amount_due: 100, currency: "EUR" },
    ],
  };
  // Fake rates: ZAR→USD 0.05 in November, 0.06 in December; EUR→USD 1.1.
  const fake = async (c: string, _to: string, from: string, to: string) =>
    new Map(daysBetween(from, to).map((d) => [d, c === "EUR" ? 1.1 : d < "2026-12-01" ? 0.05 : 0.06]));

  it("converts overheads by month and balances at today's rate", async () => {
    const { pull: out, note, originals } = await convertPull(pull, "USD", "2026-12-14", fake);
    expect(out.expenses[0].amount).toBe(90);
    expect(out.balance).toBe(216);
    expect(out.open.map((o) => o.amount_due)).toEqual([54, 110]);
    expect(out.open.every((o) => o.currency === "USD")).toBe(true);
    expect(originals.get("2")).toEqual({ amount: 100, currency: "EUR" });
    expect(note).toContain("ZAR, EUR");
  });
  it("leaves books already in the store currency alone", async () => {
    const r = await convertPull({ ...pull, currency: "USD", open: [] }, "USD", "2026-12-14", fake);
    expect(r.note).toBeNull();
    expect(r.pull.expenses[0].amount).toBe(1800);
  });
  it("uses bank accounts' own currencies when given", async () => {
    const { pull: out } = await convertPull({ ...pull, open: [], bankBalances: [{ amount: 1000, currency: "ZAR" }, { amount: 10, currency: "EUR" }] }, "USD", "2026-12-14", fake);
    expect(out.balance).toBe(71);
  });
});

describe("pegged Gulf currencies", () => {
  it("converts AED and SAR through their US dollar pegs without a lookup", async () => {
    const aedUsd = await dailyRates("AED", "USD", "2026-12-01", "2026-12-02");
    expect(aedUsd.get("2026-12-01")).toBeCloseTo(1 / USD_PEGS.AED, 10);
    const aedSar = await dailyRates("AED", "SAR", "2026-12-01", "2026-12-01");
    expect(aedSar.get("2026-12-01")).toBeCloseTo(3.75 / 3.6725, 10);
  });
});
