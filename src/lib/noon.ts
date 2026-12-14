// Noon (UAE, Saudi Arabia, Egypt), read-only. The seller creates a service account in noon's
// partner portal and uploads its JSON key here. Margewise signs in with it (an RS256 JWT, then
// session cookies) and downloads the item-level transaction view, noon's settlement report: every
// order line's sale, referral and fulfilment fees, shipping credits and subsidies, plus statement
// fees (including ads) and payouts. Exports are asynchronous: request one, poll, then download.

import { createSign, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import ExcelJS from "exceljs";
import { db, loadConfig, type Shop } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { addDays, localDate } from "./dates";
import { costMultiplier } from "./engine";
import { parseAmount, parseCsv, parseDate } from "./csv";
import { dailyRates } from "./fx";
import type { AmazonLine, AmazonReport } from "./amazon-report";

const BASE = "https://noon-api-gateway.noon.partners";
const UA = "Margewise/1.0 (+https://margewise.io)";

export interface NoonKey { key_id: string; private_key: string; project_code: string }

/** Reads the service account file noon downloads; throws a plain message when it isn't one. */
export function parseNoonKey(text: string): NoonKey {
  let j: Record<string, unknown>;
  try { j = JSON.parse(text); } catch { throw new Error("That isn't noon's key file. Upload the .json file noon downloaded when you created the key"); }
  const key_id = String(j.key_id ?? ""), private_key = String(j.private_key ?? "").replace(/\\n/g, "\n"), project_code = String(j.project_code ?? "");
  if (!key_id || !private_key.includes("PRIVATE KEY") || !project_code) throw new Error("The key file is missing key_id, private_key or project_code. Upload the file exactly as noon downloaded it");
  return { key_id, private_key, project_code };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
/** A fresh login token: noon rejects reused tokens and clocks more than five minutes out. */
export function noonJwt(key: NoonKey, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ sub: key.key_id, iat: Math.floor(now / 1000), jti: randomUUID() }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(key.private_key);
  return `${head}.${body}.${b64url(sig)}`;
}

class Session {
  private cookie = "";
  constructor(private key: NoonKey) {}
  async login() {
    const res = await fetch(`${BASE}/identity/public/v1/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify({ token: noonJwt(this.key), default_project_code: this.key.project_code }), cache: "no-store",
    });
    if (!res.ok) {
      const b = await res.text().catch(() => "");
      throw new Error(res.status === 401 || res.status === 403
        ? "noon refused the key: check it hasn't been deleted or expired, and that it has no IP restriction (Margewise has no fixed IP address)"
        : `noon sign-in failed (${res.status}): ${b.slice(0, 160)}`);
    }
    this.cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  async call<T>(method: "GET" | "POST", path: string, body?: unknown, retried = false): Promise<T> {
    if (!this.cookie) await this.login();
    const res = await fetch(`${BASE}${path}`, {
      method, cache: "no-store",
      headers: { "User-Agent": UA, "X-Project": this.key.project_code, Cookie: this.cookie, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && !retried) { this.cookie = ""; return this.call(method, path, body, true); }
    if (res.status === 429 && !retried) {
      await new Promise((r) => setTimeout(r, 1000 * Math.min(30, Number(res.headers.get("x-ratelimit-retry-after")) || 5)));
      return this.call(method, path, body, true);
    }
    const text = await res.text();
    let b: Record<string, unknown> = {};
    try { b = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = (b.message ?? b.detail ?? b.error ?? text.slice(0, 200)) as string;
      throw new Error(res.status === 403 ? `noon says this key can't do that (${msg}). Give the key's user a role that can download reports, such as Project Owner or a Finance role` : `noon ${path} ${res.status}: ${msg}`);
    }
    return b as T;
  }
  /** Downloads a finished export; signed links usually work alone, otherwise with the session. */
  async download(url: string): Promise<Buffer> {
    let res = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
    if (!res.ok && url.startsWith(BASE)) res = await fetch(url, { headers: { "User-Agent": UA, Cookie: this.cookie, "X-Project": this.key.project_code }, cache: "no-store" });
    if (!res.ok) throw new Error(`noon report download failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
}

// ---------- Export categories ----------

interface Category { code: string; label: string; params: string[] }
/** noon's category list, read loosely: field names aren't documented publicly. */
export function readCategories(raw: unknown): Category[] {
  const list = ((raw as { export_categories?: unknown[] })?.export_categories ?? (Array.isArray(raw) ? raw : [])) as Record<string, unknown>[];
  return list.map((c) => {
    const code = String(c.export_category_code ?? c.code ?? c.category_code ?? "");
    const label = String(c.name ?? c.title ?? c.display_name ?? c.label ?? code);
    // noon nests them as { params: { fields: { from_date: { required: true }, ... } } }.
    const rawPs = c.params ?? c.parameters ?? c.param_spec ?? c.params_spec ?? [];
    const ps = (rawPs as { fields?: unknown }).fields ?? rawPs;
    const params = Array.isArray(ps)
      ? ps.map((p) => typeof p === "string" ? p : String((p as Record<string, unknown>).name ?? (p as Record<string, unknown>).key ?? (p as Record<string, unknown>).code ?? ""))
      : Object.keys(ps as object);
    return { code, label, params: params.filter(Boolean) };
  }).filter((c) => c.code);
}
/** The item-level transaction view (payouts / settlement) is the report Margewise needs. */
export function pickTransactionCategory(cats: Category[]): Category | null {
  const score = (c: Category) => {
    const s = `${c.code} ${c.label}`.toLowerCase();
    return (/transaction/.test(s) ? 4 : 0) + (/item/.test(s) ? 2 : 0) + (/payout|settlement|statement/.test(s) ? 2 : 0) - (/summary/.test(s) ? 1 : 0);
  };
  const best = [...cats].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) >= 2 ? best : null;
}
/** Which of the category's params take the start and end date. */
export function dateParams(params: string[]) {
  const from = params.find((p) => /from|start|begin|after/i.test(p)) ?? "from_date";
  const to = params.find((p) => /(^|_)to($|_)|end|until|before/i.test(p)) ?? "to_date";
  return { from, to };
}

// ---------- Report file ----------

export interface NoonRow {
  contract: string | null; reference: string | null; order_nr: string | null; item_nr: string | null;
  order_date: string | null; txn_date: string; report_date: string;
  title: string | null; sku: string | null; partner_sku: string | null; txn_type: string; currency: string | null;
  net_proceeds: number; referral_fee: number; fulfillment_fee: number; shipping_credits: number; other_order_fee: number;
  order_subsidies: number; non_order_fee: number; non_order_subsidy: number; others: number; total: number;
}

// Headers as noon's transaction view has them (fee columns say "including VAT"), with older spellings as fallbacks.
const COLS: Record<keyof NoonRow, string[]> = {
  contract: ["contract", "contract_order_nr", "contract_nr"], reference: ["reference_nr", "reference_number", "reference"],
  order_nr: ["order_nr", "order_number", "order_no"], item_nr: ["item_nr", "item_number", "item_no"],
  order_date: ["order_date"], txn_date: ["transaction_date", "date"], report_date: [],
  title: ["title", "description"], sku: ["skus", "sku", "noon_sku"], partner_sku: ["partner_skus", "partner_sku", "seller_sku"],
  txn_type: ["transaction_type", "type"], currency: ["currency", "currency_code"],
  net_proceeds: ["net_proceeds", "net_proceed"],
  referral_fee: ["referral_fee_including_vat", "referral_fees_including_vat", "referral_fee", "referral_fees"],
  fulfillment_fee: ["fullfilment_logistics_fees_including_vat", "fulfillment_logistics_fees_including_vat", "fulfilment_logistics_fees_including_vat",
    "fulfillment_logistic_fee", "fulfilment_logistic_fee", "fulfillment_logistics_fee", "fulfillment_fee", "fulfilment_fee"],
  shipping_credits: ["shipping_credits_including_vat", "shipping_credits", "shipping_credit"],
  other_order_fee: ["other_order_fees_including_vat", "other_order_fee_including_vat", "other_order_fee", "other_order_fees"],
  order_subsidies: ["order_subsidies_including_vat", "order_subsidies", "order_subsidy"],
  non_order_fee: ["non_order_fees_including_vat", "non_order_fee_including_vat", "non_order_fee", "non_order_fees"],
  non_order_subsidy: ["non_order_subsidies_including_vat", "non_order_subsidy_including_vat", "non_order_subsidy", "non_order_subsidies"],
  others: ["others_including_vat", "others", "other"], total: ["total", "total_amount"],
};

const norm = (s: string) => s.trim().toLowerCase().replace(/&/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Turns header-keyed records into rows; unknown or summary lines are skipped. */
export function noonRows(records: Record<string, string>[]): NoonRow[] {
  const out: NoonRow[] = [];
  for (const r of records) {
    const get = (k: keyof NoonRow) => { const key = COLS[k].find((c) => c in r); return key ? r[key] : ""; };
    const num = (k: keyof NoonRow) => parseAmount(get(k) ?? "") ?? 0;
    const type = (get("txn_type") ?? "").trim();
    const txn = parseDate(get("txn_date") ?? "") ?? parseDate(get("order_date") ?? "");
    if (!type || !txn) continue;
    const order = parseDate(get("order_date") ?? "");
    const isOrder = /^order/i.test(type);
    // noon writes "NA" where a statement line has no order.
    const s = (k: keyof NoonRow) => { const v = (get(k) ?? "").trim(); return v && !/^(na|n\/a|-)$/i.test(v) ? v : null; };
    out.push({
      contract: s("contract"), reference: s("reference"), order_nr: s("order_nr"), item_nr: s("item_nr"),
      order_date: order, txn_date: txn, report_date: isOrder && order ? order : txn,
      title: s("title"), sku: s("sku"), partner_sku: s("partner_sku"), txn_type: type, currency: s("currency")?.toUpperCase() ?? null,
      net_proceeds: num("net_proceeds"), referral_fee: num("referral_fee"), fulfillment_fee: num("fulfillment_fee"),
      shipping_credits: num("shipping_credits"), other_order_fee: num("other_order_fee"), order_subsidies: num("order_subsidies"),
      non_order_fee: num("non_order_fee"), non_order_subsidy: num("non_order_subsidy"), others: num("others"), total: num("total"),
    });
  }
  return out;
}

/** CSV, gzipped CSV, Excel, or a zip of either: noon's export file in whatever form it arrives. */
export async function readNoonFile(buf: Buffer): Promise<{ records: Record<string, string>[]; headers: string[] }> {
  if (buf[0] === 0x1f && buf[1] === 0x8b) return readNoonFile(gunzipSync(buf));
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(buf);
    if (zip.file("[Content_Types].xml") && Object.keys(zip.files).some((f) => f.startsWith("xl/"))) return readXlsx(buf);
    const files = Object.values(zip.files).filter((f) => !f.dir && /\.(csv|tsv|txt|xlsx)$/i.test(f.name));
    const records: Record<string, string>[] = [];
    let headers: string[] = [];
    for (const f of files) {
      const part = await readNoonFile(Buffer.from(await f.async("uint8array")));
      records.push(...part.records);
      if (!headers.length) headers = part.headers;
    }
    return { records, headers };
  }
  const text = buf.toString("utf8");
  const records = parseCsv(text).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [norm(k), v])));
  return { records, headers: Object.keys(records[0] ?? {}) };
}

async function readXlsx(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const text = (v: ExcelJS.CellValue): string => {
    if (v == null) return "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === "object" && "result" in v) return String(v.result ?? "");
    if (typeof v === "object" && "richText" in v) return v.richText.map((t) => t.text).join("");
    if (typeof v === "object" && "text" in v) return String(v.text);
    return String(v);
  };
  // The transaction sheet is the one with a "Transaction Type" column; its header may sit below title rows.
  for (const ws of wb.worksheets) {
    for (let i = 1; i <= Math.min(15, ws.rowCount); i++) {
      const keys = (ws.getRow(i).values as ExcelJS.CellValue[]).map((v) => norm(text(v)));
      if (!keys.includes("transaction_type")) continue;
      const records: Record<string, string>[] = [];
      for (let j = i + 1; j <= ws.rowCount; j++) {
        const vals = ws.getRow(j).values as ExcelJS.CellValue[];
        const rec: Record<string, string> = {};
        keys.forEach((k, c) => { if (k) rec[k] = text(vals[c]).trim(); });
        if (Object.values(rec).some(Boolean)) records.push(rec);
      }
      return { records, headers: keys.filter(Boolean) };
    }
  }
  return { records: [], headers: [] };
}

// ---------- Connect and sync ----------

export async function connectNoon(shopId: string, fileText: string) {
  const key = parseNoonKey(fileText);
  const s = new Session(key);
  await s.login();
  const who = await s.call<Record<string, unknown>>("GET", "/identity/v1/whoami").catch(() => ({} as Record<string, unknown>));
  const catsRaw = await s.call<unknown>("GET", "/impex/v1/export/category/list");
  const cat = pickTransactionCategory(readCategories(catsRaw));
  if (!cat) throw new Error("This key can't download noon's transaction view (the settlement report). Give the key's user a Finance or Project Owner role, then try again");
  const name = String(who.username ?? who.user_code ?? who.name ?? key.project_code);
  const { error } = await db().from("noon_connections").upsert({
    shop_id: shopId, key_enc: encrypt(JSON.stringify(key)), project_code: key.project_code, account_name: name,
    category_code: cat.code, date_params: dateParams(cat.params), categories: catsRaw as object, pending: null, synced_through: null,
    connected_at: new Date().toISOString(), last_error: null,
  }, { onConflict: "shop_id" });
  if (error) throw new Error(error.message);
  return { account: name, category: cat.label };
}

const FIRST_LOAD_DAYS = 90;
const RECHECK_DAYS = 21; // noon posts fees, returns and adjustments weeks after the order

interface Pending { code: string; from: string; to: string; started: string }

/** The next window to read: month-sized steps from the first load, then the last few weeks again. */
export function nextWindow(syncedThrough: string | null, today: string): { from: string; to: string; catchUp: boolean } {
  const yesterday = addDays(today, -1);
  const start = syncedThrough ? (syncedThrough >= addDays(yesterday, -RECHECK_DAYS) ? addDays(yesterday, -RECHECK_DAYS) : addDays(syncedThrough, 1))
    : addDays(today, -FIRST_LOAD_DAYS);
  const to = addDays(start, 30) < yesterday ? addDays(start, 30) : yesterday;
  return { from: start, to, catchUp: to < yesterday };
}

const statusOf = (b: Record<string, unknown>) => {
  const e = (b.export ?? b.data ?? b) as Record<string, unknown>;
  const url = (e.download_url ?? e.url ?? e.file_url) as string | undefined;
  const st = String(e.status ?? e.state ?? "").toLowerCase();
  return { url, failed: /fail|error|cancel|expire/.test(st), status: st };
};

/** Reads noon until it's caught up or the time runs out; an unfinished export is picked up next time. */
export async function syncNoon(shop: Shop, budgetMs = 45_000) {
  const started = Date.now();
  const { data: c } = await db().from("noon_connections").select("*").eq("shop_id", shop.id).maybeSingle();
  if (!c) return { skipped: "not connected" };
  const s = new Session(JSON.parse(decrypt(c.key_enc)) as NoonKey);
  const today = localDate(new Date(), shop.timezone);
  let syncedThrough: string | null = c.synced_through;
  let pending = c.pending as Pending | null;
  let rows = 0, windows = 0;
  const debug: Record<string, unknown> = { ...(c.debug ?? {}) };
  try {
    while (Date.now() - started < budgetMs) {
      if (!pending) {
        const w = nextWindow(syncedThrough, today);
        if (syncedThrough && w.from > w.to) break;
        const dp = c.date_params as { from: string; to: string };
        const created = await s.call<Record<string, unknown>>("POST", "/impex/v1/export/create", {
          export_category_code: c.category_code, params: { [dp.from]: w.from, [dp.to]: w.to },
        });
        debug.lastCreate = created;
        const code = String(created.export_code ?? (created.export as Record<string, unknown>)?.export_code ?? created.code ?? "");
        if (!code) throw new Error(`noon didn't return an export code: ${JSON.stringify(created).slice(0, 200)}`);
        pending = { code, from: w.from, to: w.to, started: new Date().toISOString() };
        await db().from("noon_connections").update({ pending, debug }).eq("shop_id", shop.id);
      }
      // noon takes from a few seconds to a few minutes to build a report.
      let st = statusOf(await s.call<Record<string, unknown>>("POST", "/impex/v1/export/status", { export_code: pending.code }));
      while (!st.url && !st.failed && Date.now() - started < budgetMs) {
        await new Promise((r) => setTimeout(r, 5000));
        st = statusOf(await s.call<Record<string, unknown>>("POST", "/impex/v1/export/status", { export_code: pending.code }));
      }
      if (st.failed) {
        debug.lastFailed = { ...pending, status: st.status };
        pending = null;
        await db().from("noon_connections").update({ pending: null, debug }).eq("shop_id", shop.id);
        throw new Error(`noon couldn't build the report (${st.status}); it will be tried again in the next sync`);
      }
      if (!st.url) break; // still building: carry on next time
      const file = await readNoonFile(await s.download(st.url));
      debug.headers = file.headers;
      const parsed = noonRows(file.records);
      // Replace the window: noon re-issues rows as fees and returns post.
      await db().from("noon_transactions").delete().eq("shop_id", shop.id).gte("txn_date", pending.from).lte("txn_date", pending.to);
      for (let i = 0; i < parsed.length; i += 1000) {
        const { error } = await db().from("noon_transactions").insert(parsed.slice(i, i + 1000).filter((r) => r.txn_date >= pending!.from && r.txn_date <= pending!.to).map((r) => ({ ...r, shop_id: shop.id })));
        if (error) throw new Error(error.message);
      }
      rows += parsed.length; windows++;
      syncedThrough = syncedThrough && syncedThrough > pending.to ? syncedThrough : pending.to;
      pending = null;
      await db().from("noon_connections").update({ pending: null, synced_through: syncedThrough, debug }).eq("shop_id", shop.id);
      if (!nextWindow(syncedThrough, today).catchUp && windows > 0 && syncedThrough >= addDays(today, -1)) break;
    }
    await db().from("noon_connections").update({ last_sync_at: new Date().toISOString(), last_error: null, debug }).eq("shop_id", shop.id);
    return { rows, windows, pending: !!pending, syncedThrough };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("noon_connections").update({ last_error: msg.slice(0, 500), last_sync_at: new Date().toISOString(), debug }).eq("shop_id", shop.id);
    throw e;
  }
}

export async function syncAllNoon(budgetMs = 60_000) {
  const started = Date.now();
  const { data } = await db().from("noon_connections").select("shop_id").order("last_sync_at", { ascending: true, nullsFirst: true });
  const out: { shop: string; ok: boolean; detail: unknown }[] = [];
  for (const c of data ?? []) {
    if (Date.now() - started > budgetMs) break;
    const { data: shop } = await db().from("shops").select("*").eq("id", c.shop_id).single();
    if (!shop) continue;
    try { out.push({ shop: c.shop_id, ok: true, detail: await syncNoon({ ...shop, vat_rate: Number(shop.vat_rate) }, 45_000) }); }
    catch (e) { out.push({ shop: c.shop_id, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

// ---------- Report ----------

const COUNTRY: Record<string, { name: string; vat: number }> = {
  AED: { name: "Noon UAE", vat: 0.05 }, SAR: { name: "Noon Saudi Arabia", vat: 0.15 }, EGP: { name: "Noon Egypt", vat: 0.14 },
};
const blank = (key: string): AmazonLine => ({ key, units: 0, orders: 0, sales: 0, promotions: 0, refunds: 0, fees: 0, cogs: 0, profit: 0, costKnown: true });
export const isPayout = (t: string) => /payout|payment|balance transfer|transfer/i.test(t);
export const isAdFee = (title: string | null) => /\b(ad|ads|advert|advertis|sponsor|campaign|cpc|promot)/i.test(title ?? "");

/** noon in the same shape as the Amazon report, converted into the store's currency. */
export async function noonReport(shop: Shop, from: string, to: string): Promise<AmazonReport> {
  const { data: conn } = await db().from("noon_connections").select("last_sync_at").eq("shop_id", shop.id).maybeSingle();
  const rows: NoonRow[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db().from("noon_transactions").select("*").eq("shop_id", shop.id)
      .gte("report_date", from).lte("report_date", to).order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as NoonRow[]));
    if ((data ?? []).length < 1000) break;
  }
  const { config, costOverrides } = await loadConfig(shop);

  // Exchange rates per currency into the store's currency (AED and SAR via their US dollar pegs).
  const rates = new Map<string, Map<string, number> | null>();
  for (const ccy of new Set(rows.map((r) => r.currency ?? shop.currency))) {
    rates.set(ccy, ccy === shop.currency ? null : await dailyRates(ccy, shop.currency, from, to).catch(() => null));
  }
  const unconverted = new Set<string>();
  const fx = (r: NoonRow) => {
    const ccy = r.currency ?? shop.currency;
    if (ccy === shop.currency) return 1;
    const m = rates.get(ccy);
    const v = m?.get(String(r.report_date).slice(0, 10));
    if (v == null) { unconverted.add(ccy); return NaN; }
    return v;
  };
  // noon's amounts include VAT; it's taken out for VAT-registered sellers, at the rate of the noon country.
  const vatDiv = (r: NoonRow) => config.vatRegistered ? 1 + (COUNTRY[r.currency ?? ""]?.vat ?? 0) : 1;

  const skus = [...new Set(rows.map((r) => r.partner_sku ?? r.sku).filter((x): x is string => !!x))];
  const lastCost = new Map<string, number>();
  if (skus.length) {
    const { data } = await db().from("order_lines").select("sku, unit_cost").eq("shop_id", shop.id).in("sku", skus).not("unit_cost", "is", null).limit(20000);
    for (const l of data ?? []) lastCost.set(l.sku, Number(l.unit_cost));
  }
  const costOf = (sku: string) => costOverrides.get(sku) ?? lastCost.get(sku) ?? null;

  const total = { ...blank("total"), ads: 0, accountFees: 0, reimbursements: 0, profitAfterAds: 0, grossSales: 0, adSales: 0 };
  const bySku = new Map<string, AmazonLine>();
  const byMarket = new Map<string, AmazonLine>();
  type Day = { orders: Set<string>; net: number; refunds: number; incl: number; gross: number; cogs: number; fees: number; other: number; ads: number };
  const dayMap = new Map<string, Day>();
  const day = (d: string) => dayMap.get(d) ?? dayMap.set(d, { orders: new Set(), net: 0, refunds: 0, incl: 0, gross: 0, cogs: 0, fees: 0, other: 0, ads: 0 }).get(d)!;
  const orders = new Map<string, Set<string>>();
  const missing = new Set<string>();
  // Units and cost of goods are counted per order item: an item whose proceeds net to zero or less was returned.
  const items = new Map<string, { sku: string; net: number; date: string; market: string; order: string | null }>();

  for (const r of rows) {
    if (isPayout(r.txn_type)) continue;
    const rate = fx(r);
    if (!Number.isFinite(rate)) continue;
    const d = String(r.report_date).slice(0, 10);
    const dd = day(d);
    const market = COUNTRY[r.currency ?? ""]?.name ?? "Noon";
    const mline = byMarket.get(market) ?? byMarket.set(market, blank(market)).get(market)!;
    const div = vatDiv(r);
    const conv = (n: number) => Number(n) * rate / div;
    if (/statement/i.test(r.txn_type) || (!r.order_nr && !/^order/i.test(r.txn_type))) {
      const amt = conv(Number(r.total) || Number(r.non_order_fee) + Number(r.non_order_subsidy) + Number(r.others));
      if (isAdFee(r.title)) { total.ads += -amt; dd.ads += -amt; }
      else { total.accountFees += amt; dd.other += amt; mline.profit += amt; }
      continue;
    }
    const sku = r.partner_sku ?? r.sku ?? "(no SKU)";
    const line = bySku.get(sku) ?? bySku.set(sku, blank(sku)).get(sku)!;
    const sale = conv(r.net_proceeds);
    const fees = conv(Number(r.referral_fee) + Number(r.fulfillment_fee) + Number(r.other_order_fee));
    const other = conv(Number(r.shipping_credits) + Number(r.order_subsidies) + Number(r.non_order_fee) + Number(r.non_order_subsidy) + Number(r.others));
    for (const l of [total, line, mline]) {
      if (sale >= 0) l.sales += sale; else l.refunds += sale;
      l.fees += fees; l.promotions += other;
    }
    const incl = Number(r.net_proceeds) * rate;
    if (sale >= 0) { dd.net += sale; dd.incl += incl; dd.gross += incl; total.grossSales += incl; }
    else dd.refunds += sale;
    dd.fees += fees; dd.other += other;
    const itemKey = `${r.order_nr ?? ""}|${r.item_nr ?? r.reference ?? sku}`;
    const it = items.get(itemKey) ?? items.set(itemKey, { sku, net: 0, date: d, market, order: r.order_nr }).get(itemKey)!;
    it.net += Number(r.net_proceeds);
  }
  for (const it of items.values()) {
    if (it.net <= 0) continue;
    const c = costOf(it.sku);
    const cogs = c == null ? 0 : c * costMultiplier(config);
    if (c == null) { missing.add(it.sku); bySku.get(it.sku)!.costKnown = false; }
    for (const l of [total, bySku.get(it.sku)!, byMarket.get(it.market)!]) { l.units += 1; l.cogs += cogs; }
    day(it.date).cogs += cogs;
    if (it.order) {
      day(it.date).orders.add(it.order);
      for (const k of ["total", it.sku, it.market]) (orders.get(k) ?? orders.set(k, new Set()).get(k)!).add(it.order);
    }
  }
  const finish = (l: AmazonLine) => {
    l.orders = orders.get(l.key)?.size ?? 0;
    l.profit += l.sales + l.promotions + l.refunds + l.fees - l.cogs;
    return l;
  };
  finish(total);
  total.profit += total.accountFees;
  total.profitAfterAds = total.profit - total.ads;
  return {
    connected: !!conn, lastSync: conn?.last_sync_at ?? null, total, adsSource: "invoices", campaigns: [],
    markets: [...byMarket.values()].map(finish),
    skus: [...bySku.values()].map(finish).sort((a, b) => b.sales - a.sales),
    missingCost: [...missing],
    days: [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, orders: d.orders.size, net: d.net, refunds: d.refunds, incl: d.incl, gross: d.gross, cogs: d.cogs, fees: d.fees, other: d.other, ads: d.ads })),
  };
}
