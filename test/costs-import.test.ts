import { describe, expect, it } from "vitest";
import { costRows } from "../src/lib/costs-import";
import { parseCsv } from "../src/lib/csv";

describe("costRows", () => {
  it("reads the template's Your cost and Parcel size, skipping blanks", () => {
    const csv = "SKU,Product,Sold on,Units,Shopify cost,Your cost,Parcel size\nA1,Band,Shopify,3,50,\"R1 234,50\",Bulky\nB2,Mat,Amazon,1,,,\nC3,Rope,Amazon,2,,80,\n";
    const r = costRows(parseCsv(csv));
    expect(r.rows).toEqual([{ sku: "A1", cost: 1234.5, parcel: "bulky" }, { sku: "C3", cost: 80 }]);
    expect(r.skipped).toEqual([]);
  });
  it("clears a cost on request and reports bad lines with their line number", () => {
    const r = costRows(parseCsv("sku,cost\nA1,clear\nB2,abc\nC3,-5\n"));
    expect(r.rows).toEqual([{ sku: "A1", cost: null }]);
    expect(r.skipped.map((s) => s.split(" (")[0])).toEqual(["line 3", "line 4"]);
  });
  it("needs a SKU column and a cost or parcel column", () => {
    expect(costRows(parseCsv("product,price\nx,1\n")).noColumns).toBe(true);
  });
  it("keeps the last line when a SKU appears twice", () => {
    expect(costRows(parseCsv("sku,cost\nA1,10\nA1,12\n")).rows).toEqual([{ sku: "A1", cost: 12 }]);
  });
});
