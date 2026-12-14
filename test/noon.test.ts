import { describe, expect, it } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { dateParams, isAdFee, isPayout, nextWindow, noonJwt, noonRows, parseNoonKey, pickTransactionCategory, readCategories, readNoonFile } from "../src/lib/noon";

describe("noon key and login token", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  it("reads the key file, including escaped newlines", () => {
    const k = parseNoonKey(JSON.stringify({ key_id: "k1", private_key: pem.replace(/\n/g, "\\n"), project_code: "PRJ1" }));
    expect(k.private_key).toContain("\n");
    expect(() => parseNoonKey("{}")).toThrow(/missing/);
    expect(() => parseNoonKey("not json")).toThrow(/key file/);
  });
  it("signs an RS256 JWT with sub, iat in seconds and a fresh jti", () => {
    const key = { key_id: "k1", private_key: pem, project_code: "P" };
    const t = noonJwt(key, 1_800_000_000_123);
    const [h, b, s] = t.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const body = JSON.parse(Buffer.from(b, "base64url").toString());
    expect(body.sub).toBe("k1");
    expect(body.iat).toBe(1_800_000_000);
    expect(body.jti).toMatch(/[0-9a-f-]{36}/);
    expect(createVerify("RSA-SHA256").update(`${h}.${b}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
    expect(noonJwt(key)).not.toBe(noonJwt(key));
  });
});

describe("export categories", () => {
  const raw = { export_categories: [
    { export_category_code: "catalog_export", name: "Catalog", params: [] },
    { export_category_code: "noon_financeweb_transactionviewreportonitemlevel", params: { fields: { to_date: { required: true }, from_date: { required: true } } } },
  ] };
  it("finds the item-level transaction view and its date params", () => {
    const c = pickTransactionCategory(readCategories(raw))!;
    expect(c.code).toBe("noon_financeweb_transactionviewreportonitemlevel");
    expect(dateParams(c.params)).toEqual({ from: "from_date", to: "to_date" });
    expect(dateParams(["start_date", "end_date"])).toEqual({ from: "start_date", to: "end_date" });
  });
  it("returns nothing when the key can't download it", () => {
    expect(pickTransactionCategory(readCategories({ export_categories: [{ export_category_code: "catalog_export", name: "Catalog" }] }))).toBeNull();
  });
});

describe("transaction view file", () => {
  const csv = [
    "Contract Order Nr,Contract Title,Reference Number,Order Number,Item Number,Order Date,Transaction Date,Title,SKU,Partner SKU,Transaction Type,Currency,Net Proceeds,Referral Fee,Fulfillment & Logistic Fee,Shipping Credits,Other Order Fee,Order Subsidies,Non-Order Fee,Non-Order Subsidy,Others,Total",
    "MP1,Noon AE,R1,NAE1,I1,2026-12-01,2026-12-03,Rebounder,N1,FM-REB,Order,AED,\"1,050.00\",-157.50,-25.00,0,0,10,0,0,0,877.50",
    "MP1,Noon AE,R2,,,,2026-12-05,Sponsored Products Ads,,,Statement Fee,AED,0,0,0,0,0,0,-200,0,0,-200",
    "MP1,Noon AE,R3,,,,2026-12-06,Payout,,,Payout,AED,0,0,0,0,0,0,0,0,-677.50,-677.50",
  ].join("\n");
  it("reads rows by header name and dates orders by order date", async () => {
    const { records, headers } = await readNoonFile(Buffer.from(csv));
    expect(headers).toContain("fulfillment_logistic_fee");
    const rows = noonRows(records);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ order_nr: "NAE1", partner_sku: "FM-REB", report_date: "2026-12-01", txn_date: "2026-12-03", net_proceeds: 1050, referral_fee: -157.5, fulfillment_fee: -25, order_subsidies: 10, currency: "AED" });
    expect(rows[1]).toMatchObject({ report_date: "2026-12-05", non_order_fee: -200, txn_type: "Statement Fee" });
  });
  it("reads gzipped files too", async () => {
    const { gzipSync } = await import("node:zlib");
    const { records } = await readNoonFile(gzipSync(Buffer.from(csv)));
    expect(noonRows(records)).toHaveLength(3);
  });
  it("reads noon's real headers (fees including VAT, plural SKU columns, NA for no order)", async () => {
    const real = [
      "Contract,Contract Title,Reference Nr,Order Nr,Item Nr,Order Date,Transaction Date,Title,SKUs,Partner SKUs,Transaction Type,Currency,Net Proceeds,Referral Fee (Including VAT),Fullfilment & Logistics Fees (Including VAT),Shipping Credits (Including VAT),Other Order Fees (Including VAT),Order Subsidies (Including VAT),Non-Order Fees (Including VAT),Non-Order Subsidies (Including VAT),Others (Including VAT),Total",
      "MP1,Noon AE,R1,NAE1,NAE1-2,2026-09-12,2026-09-16,Bands,N1,FM-BAND,order,AED,39,-5.85,-9.33,0,0,0,0,0,0,23.82",
      "MP1,Noon AE,R2,NA,,,2026-10-07,Advertising Fee,,,statement_fee,AED,0,0,0,0,0,0,-28.35,0,0,-28.35",
    ].join("\n");
    const rows = noonRows((await readNoonFile(Buffer.from(real))).records);
    expect(rows[0]).toMatchObject({ sku: "N1", partner_sku: "FM-BAND", referral_fee: -5.85, fulfillment_fee: -9.33, total: 23.82 });
    expect(rows[1]).toMatchObject({ order_nr: null, non_order_fee: -28.35, txn_type: "statement_fee" });
    expect(isAdFee(rows[1].title)).toBe(true);
    expect(isPayout("balance_transfer")).toBe(true);
  });
  it("tells ads, payouts and fees apart", () => {
    expect(isAdFee("Sponsored Products Ads")).toBe(true);
    expect(isAdFee("Storage Fee")).toBe(false);
    expect(isPayout("Payout")).toBe(true);
    expect(isPayout("Balance Transfer")).toBe(true);
    expect(isPayout("Statement Fee")).toBe(false);
  });
});

describe("sync windows", () => {
  it("loads 90 days in month steps, then re-reads the last 21 days", () => {
    expect(nextWindow(null, "2026-12-14")).toEqual({ from: "2026-09-15", to: "2026-10-15", catchUp: true });
    expect(nextWindow("2026-10-15", "2026-12-14")).toEqual({ from: "2026-10-16", to: "2026-11-15", catchUp: true });
    expect(nextWindow("2026-12-13", "2026-12-14")).toEqual({ from: "2026-11-22", to: "2026-12-13", catchUp: false });
  });
});
