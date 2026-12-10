"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, getShop } from "@/lib/db";

/** Saves a product cost for an Amazon SKU (only the cost; other product settings are left alone). */
export async function saveAmazonCost(f: FormData) {
  const shop = await getShop();
  const sku = String(f.get("sku") ?? "").trim();
  const cost = Number(String(f.get("cost") ?? "").replace(/[\s,]/g, ""));
  const back = String(f.get("back") ?? "/marketplaces");
  const safeBack = back.startsWith("/marketplaces") ? back : "/marketplaces";
  const sep = safeBack.includes("?") ? "&" : "?";
  if (!sku || !Number.isFinite(cost) || cost < 0) redirect(`${safeBack}${sep}error=${encodeURIComponent("Enter a cost of 0 or more")}`);
  const { error } = await db().from("product_settings").upsert({ shop_id: shop.id, sku, cost_override: cost }, { onConflict: "shop_id,sku" });
  if (error) redirect(`${safeBack}${sep}error=${encodeURIComponent(error.message.slice(0, 200))}`);
  revalidatePath("/marketplaces");
  redirect(`${safeBack}${sep}saved=1`);
}
