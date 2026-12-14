// Bulk product costs: a template listing every SKU the store sells (Shopify and marketplaces) and an
// upload that reads it back from CSV or Excel. Only "Your cost" and "Parcel size" are imported; a blank
// cell leaves that setting as it is, and "clear" removes your cost so Shopify's cost is used again.

import ExcelJS from "exceljs";
import { db, loadConfig, type Shop } from "./db";
import { parseAmount, parseCsv } from "./csv";
import { addDays, localDate } from "./dates";

export interface CostRow { sku: string; cost?: number | null; parcel?: "standard" | "bulky" }

const COST_KEYS = ["your_cost", "your_cost_per_unit", "cost", "cost_override", "override_cost", "cost_per_item", "unit_cost", "cost_price"];
const PARCEL_KEYS = ["parcel_size", "parcel"];
const SKU_KEYS = ["sku", "seller_sku", "variant_sku"];

const first = (r: Record<string, string>, keys: string[]) => keys.find((k) => k in r);

/** Validates parsed rows: returns what to save and the line numbers (as in the file) that were skipped, with why. */
export function costRows(records: Record<string, string>[], firstLine = 2): { rows: CostRow[]; skipped: string[]; noColumns: boolean } {
  const sample = records[0] ?? {};
  const skuKey = first(sample, SKU_KEYS), costKey = first(sample, COST_KEYS), parcelKey = first(sample, PARCEL_KEYS);
  if (!skuKey || (!costKey && !parcelKey)) return { rows: [], skipped: [], noColumns: true };
  const rows: CostRow[] = [], skipped: string[] = [];
  const seen = new Map<string, number>();
  records.forEach((r, i) => {
    const line = i + firstLine;
    const sku = (r[skuKey] ?? "").trim();
    if (!sku) return;
    const row: CostRow = { sku };
    const rawCost = costKey ? (r[costKey] ?? "").trim() : "";
    if (/^(clear|remove|-)$/i.test(rawCost)) row.cost = null;
    else if (rawCost) {
      const n = parseAmount(rawCost);
      if (n == null || n < 0) { skipped.push(`line ${line} (${sku}): "${rawCost}" isn't a cost`); return; }
      row.cost = Math.round(n * 100) / 100;
    }
    const rawParcel = parcelKey ? (r[parcelKey] ?? "").trim().toLowerCase() : "";
    if (rawParcel) {
      if (rawParcel !== "standard" && rawParcel !== "bulky") { skipped.push(`line ${line} (${sku}): parcel size must be Standard or Bulky`); return; }
      row.parcel = rawParcel;
    }
    if (row.cost === undefined && !row.parcel) return; // nothing to change on this line
    // The same SKU twice: the later line wins.
    if (seen.has(sku)) rows[seen.get(sku)!] = row; else { seen.set(sku, rows.length); rows.push(row); }
  });
  return { rows, skipped, noColumns: false };
}

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Reads an uploaded CSV or Excel file into records keyed by normalised header. */
export async function readCostFile(file: File): Promise<{ records: Record<string, string>[]; firstLine: number }> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) return { records: [], firstLine: 2 };
    const text = (v: ExcelJS.CellValue): string => {
      if (v == null) return "";
      if (typeof v === "object" && "result" in v) return String(v.result ?? "");
      if (typeof v === "object" && "richText" in v) return v.richText.map((t) => t.text).join("");
      if (typeof v === "object" && "text" in v) return String(v.text);
      return String(v);
    };
    // The header is the first row (within the first 10) that has a SKU column, so our template's title rows are skipped.
    let headerRow = 0;
    for (let i = 1; i <= Math.min(10, ws.rowCount); i++) {
      const vals = (ws.getRow(i).values as ExcelJS.CellValue[]).map((v) => norm(text(v)));
      if (vals.some((v) => SKU_KEYS.includes(v))) { headerRow = i; break; }
    }
    if (!headerRow) return { records: [], firstLine: 2 };
    const keys = (ws.getRow(headerRow).values as ExcelJS.CellValue[]).map((v) => norm(text(v)));
    const records: Record<string, string>[] = [];
    for (let i = headerRow + 1; i <= ws.rowCount; i++) {
      const vals = ws.getRow(i).values as ExcelJS.CellValue[];
      const rec: Record<string, string> = {};
      keys.forEach((k, j) => { if (k) rec[k] = text(vals[j]).trim(); });
      records.push(rec);
    }
    return { records, firstLine: headerRow + 1 };
  }
  return { records: parseCsv(await file.text()), firstLine: 2 };
}

/** Saves costs and parcel sizes separately, so a file with only costs never resets parcel sizes (and the reverse). */
export async function saveCostRows(shopId: string, rows: CostRow[]) {
  const costs = rows.filter((r) => r.cost !== undefined).map((r) => ({ shop_id: shopId, sku: r.sku, cost_override: r.cost }));
  const parcels = rows.filter((r) => r.parcel).map((r) => ({ shop_id: shopId, sku: r.sku, parcel_size: r.parcel }));
  for (const list of [costs, parcels] as Record<string, unknown>[][]) {
    for (let i = 0; i < list.length; i += 500) {
      const { error } = await db().from("product_settings").upsert(list.slice(i, i + 500), { onConflict: "shop_id,sku" });
      if (error) throw new Error(error.message);
    }
  }
  return { costs: costs.length, parcels: parcels.length };
}

export interface TemplateRow { sku: string; title: string; channel: string; units: number; shopifyCost: number | null; yourCost: number | null; parcel: string }

/** Every SKU sold in the last year on Shopify or a marketplace, plus any with a saved setting; missing costs first. */
export async function costTemplate(shop: Shop): Promise<TemplateRow[]> {
  const today = localDate(new Date(), shop.timezone);
  const since = addDays(today, -365);
  const { bulky, costOverrides } = await loadConfig(shop);
  const m = new Map<string, TemplateRow>();
  const get = (sku: string, title: string) => m.get(sku) ?? m.set(sku, { sku, title, channel: "", units: 0, shopifyCost: null, yourCost: costOverrides.get(sku) ?? null, parcel: bulky.has(sku) ? "Bulky" : "Standard" }).get(sku)!;
  const tag = (r: TemplateRow, ch: string) => { if (!r.channel.includes(ch)) r.channel = r.channel ? `${r.channel}, ${ch}` : ch; };

  for (let page = 0; ; page++) {
    const { data, error } = await db().from("order_lines").select("sku, title, quantity, unit_cost, orders!inner(local_date)")
      .eq("shop_id", shop.id).gte("orders.local_date", since).order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) {
      if (!l.sku) continue;
      const r = get(l.sku, l.title ?? "");
      r.units += l.quantity; tag(r, "Shopify");
      if (l.unit_cost != null) r.shopifyCost = Number(l.unit_cost);
    }
    if ((data ?? []).length < 1000) break;
  }
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("amazon_fin_events").select("sku, quantity")
      .eq("shop_id", shop.id).eq("kind", "sale").not("sku", "is", null).gte("posted_at", since).order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const e of data ?? []) { const r = get(e.sku, ""); r.units += Number(e.quantity ?? 0); tag(r, "Amazon"); }
    if ((data ?? []).length < 1000) break;
  }
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("takealot_sales").select("sku, quantity, sale_status")
      .eq("shop_id", shop.id).not("sku", "is", null).gte("order_date", since).order("order_item_id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const e of data ?? []) if (!/cancel/i.test(e.sale_status ?? "")) { const r = get(e.sku, ""); r.units += Number(e.quantity ?? 0); tag(r, "Takealot"); }
    if ((data ?? []).length < 1000) break;
  }
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("noon_transactions").select("partner_sku, sku, net_proceeds, txn_type")
      .eq("shop_id", shop.id).gte("report_date", since).ilike("txn_type", "order%").order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const e of data ?? []) {
      const sku = e.partner_sku ?? e.sku;
      if (!sku) continue;
      const r = get(sku, ""); if (Number(e.net_proceeds) > 0) r.units += 1; tag(r, "Noon");
    }
    if ((data ?? []).length < 1000) break;
  }
  for (const sku of costOverrides.keys()) get(sku, "");
  const missing = (r: TemplateRow) => r.yourCost == null && r.shopifyCost == null;
  return [...m.values()].sort((a, b) => Number(missing(b)) - Number(missing(a)) || b.units - a.units);
}
