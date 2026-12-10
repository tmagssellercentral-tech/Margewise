// Features still being built show only for preview stores: the owner store (Flexi Muscles, owner
// dashboard and its App Store install) and the stores listed in PREVIEW_STORES. Live stores see nothing new.

import { getShop, type Shop } from "./db";

const LIST = () => (process.env.PREVIEW_STORES ?? "margewise-test.myshopify.com").split(",").map((s) => s.trim()).filter(Boolean);

export function isPreviewStore(shop: Shop): boolean {
  if (process.env.MARGEWISE_DEMO === "1") return false;
  return Boolean(shop.is_owner) || (shop.myshopify_domain != null && LIST().includes(shop.myshopify_domain));
}

export async function previewEnabled(): Promise<boolean> {
  if (process.env.MARGEWISE_DEMO === "1") return false;
  try { return isPreviewStore(await getShop()); } catch { return false; }
}
