"use server";

import { revalidatePath } from "next/cache";
import { db, getShop } from "@/lib/db";
import { localDate } from "@/lib/dates";
import { mondayOf } from "@/lib/cashflow";
import { pruneOverrides, type CfOverrides, type CfSettings } from "@/lib/cashflow-data";
import { planOf } from "@/lib/plans";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const pct = (v: unknown) => { const n = num(v); return n == null ? undefined : Math.min(1, Math.max(0, n)); };

/** Saves the cash flow inputs: the settings and the per-week changes (only for weeks still ahead). */
export async function saveCashflow(json: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const shop = await getShop();
    if (!planOf(shop).cashflow) return { ok: false, error: "The cash flow forecast isn't on your plan" };
    if (json.length > 200_000) return { ok: false, error: "Too much data to save" };
    const body = JSON.parse(json) as { settings?: CfSettings; overrides?: CfOverrides };
    const s = body.settings ?? {};
    const channels: CfSettings["channels"] = {};
    for (const [k, c] of Object.entries(s.channels ?? {}).slice(0, 10)) {
      channels[k.slice(0, 40)] = { delay: num(c.delay) == null ? undefined : Math.min(8, Math.max(0, Math.round(c.delay!))), feePct: pct(c.feePct), refundPct: pct(c.refundPct) };
    }
    const settings: CfSettings = { opening: num(s.opening), buffer: num(s.buffer), fulfilPct: pct(s.fulfilPct), channels };
    const clean: CfOverrides = {};
    for (const [k, byDate] of Object.entries(body.overrides ?? {}).slice(0, 60)) {
      if (!/^(sales|row):[a-z0-9_]{1,40}$/.test(k)) continue;
      clean[k] = Object.fromEntries(Object.entries(byDate ?? {}).filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && num(v) != null).slice(0, 30));
    }
    const start = mondayOf(localDate(new Date(), shop.timezone));
    const { error } = await db().from("cash_forecasts").upsert({ shop_id: shop.id, settings, overrides: pruneOverrides(clean, start), updated_at: new Date().toISOString() });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/forecast");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't save" };
  }
}
