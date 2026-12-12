import { describe, expect, it } from "vitest";
import { saleKind } from "../src/lib/takealot";

describe("saleKind", () => {
  it("reads Takealot sale statuses", () => {
    expect(saleKind("Shipped to Customer")).toBe("sale");
    expect(saleKind("Delivered")).toBe("sale");
    expect(saleKind("Cancelled by Customer")).toBe("cancelled");
    expect(saleKind("Returned")).toBe("returned");
    expect(saleKind(null)).toBe("sale");
  });
});
