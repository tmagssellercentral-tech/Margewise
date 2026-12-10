import { db } from "@/lib/db";
import { isShopDomain } from "@/lib/session-token";
import { webhookIsGenuine } from "@/lib/shopify-app";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Every webhook Shopify sends Margewise: app/uninstalled plus the three mandatory privacy
 * (compliance) topics. Each delivery is checked against the app secret and recorded once.
 *
 * What Margewise holds about a store's customers: Shopify's numeric customer id on each order
 * (no names, emails, phone numbers or addresses), used only to count new and returning buyers.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!webhookIsGenuine(raw, req.headers.get("x-shopify-hmac-sha256"))) return new Response("Unauthorized", { status: 401 });

  const topic = req.headers.get("x-shopify-topic") ?? "";
  const store = req.headers.get("x-shopify-shop-domain") ?? "";
  const id = req.headers.get("x-shopify-event-id") ?? req.headers.get("x-shopify-webhook-id") ?? `${topic}:${Date.now()}`;
  if (!isShopDomain(store)) return new Response("Bad shop", { status: 400 });

  const seen = await db().from("webhook_events").select("processed_at").eq("id", id).maybeSingle();
  if (seen.data?.processed_at) return new Response("ok");
  await db().from("webhook_events").upsert({ id, shop_domain: store, topic });

  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(raw); } catch { /* empty body is fine */ }
  const shop = (await db().from("shops").select("id, name, is_owner, uninstalled_at, installed_at, plan").eq("myshopify_domain", store).maybeSingle()).data;

  // New, changed or refunded orders: refresh the last two days for that store in the background.
  if (["orders/create", "orders/updated", "orders/cancelled", "refunds/create"].includes(topic)) {
    if (shop && !shop.is_owner && !shop.uninstalled_at) {
      const { after } = await import("next/server");
      after(async () => {
        const full = (await db().from("shops").select("*").eq("id", shop.id).single()).data;
        if (!full) return;
        const { refreshIfStale } = await import("@/lib/onboarding");
        await refreshIfStale({ ...full, vat_rate: Number(full.vat_rate) }, 20_000).catch(() => null);
      });
    }
    await db().from("webhook_events").update({ processed_at: new Date().toISOString(), detail: "refresh queued" }).eq("id", id);
    return new Response("ok");
  }
  let detail = "";

  switch (topic) {
    case "app/uninstalled":
      // Stop using the store's tokens at once. Its data is deleted when Shopify sends shop/redact (48 hours later).
      if (shop) {
        await db().from("shops").update({ uninstalled_at: new Date().toISOString(), access_token_enc: null, refresh_token_enc: null, access_expires_at: null, refresh_expires_at: null }).eq("id", shop.id);
        detail = "tokens removed";
        if (!shop.is_owner && !shop.uninstalled_at) {
          const days = shop.installed_at ? Math.max(0, Math.round((Date.now() - Date.parse(shop.installed_at)) / 864e5)) : null;
          const { notifyOwner } = await import("@/lib/notify");
          await notifyOwner(`Uninstalled: ${shop.name ?? store}`, [
            ["Store", shop.name], ["Address", store], ["Plan", shop.plan ?? "free"],
            ["Installed for", days == null ? null : `${days} day${days === 1 ? "" : "s"}`],
          ]);
        }
      }
      break;
    case "shop/redact":
      // Delete the store and everything about it (every store table cascades from shops).
      // Skipped if the store reinstalled Margewise in the meantime: its data is in use again.
      if (shop && !shop.is_owner && shop.uninstalled_at) {
        const { error } = await db().from("shops").delete().eq("id", shop.id);
        if (error) return new Response("Retry", { status: 500 });
        detail = "store data deleted";
      } else detail = !shop ? "no data held" : shop.is_owner ? "owner store kept" : "store reinstalled, data kept";
      break;
    case "customers/redact": {
      const cid = Number((payload.customer as { id?: number } | undefined)?.id);
      if (shop && Number.isFinite(cid)) {
        const a = await db().from("customer_orders").update({ customer_id: null }).eq("shop_id", shop.id).eq("customer_id", cid);
        const b = await db().from("orders").update({ customer_id: null }).eq("shop_id", shop.id).eq("customer_id", cid);
        if (a.error || b.error) return new Response("Retry", { status: 500 });
        detail = "customer id removed from orders";
      } else detail = "no data held";
      break;
    }
    case "app_subscriptions/update": {
      // Plan chosen or changed on Shopify's plan page.
      const sub = payload.app_subscription as { name?: string; status?: string } | undefined;
      if (shop && sub) {
        const { planFromSubscriptionName } = await import("@/lib/plans");
        const plan = sub.status === "ACTIVE" ? planFromSubscriptionName(sub.name) : "free";
        await db().from("shops").update({ plan, plan_checked_at: new Date().toISOString() }).eq("id", shop.id);
        detail = `plan ${plan} (${sub.status})`;
        if (!shop.is_owner && plan !== (shop.plan ?? "free")) {
          const { notifyOwner } = await import("@/lib/notify");
          await notifyOwner(`Plan change: ${shop.name ?? store} → ${plan}`, [
            ["Store", shop.name], ["Address", store], ["From", shop.plan ?? "free"], ["To", plan],
            ["Shopify subscription", sub.name ? `${sub.name} (${sub.status})` : sub.status],
          ]);
        }
      }
      break;
    }
    case "customers/data_request":
      // Margewise holds only the anonymous customer id on orders; the request is logged for a manual reply.
      detail = "logged for reply by support@margewise.io";
      break;
    default:
      detail = "ignored";
  }
  await db().from("webhook_events").update({ processed_at: new Date().toISOString(), detail }).eq("id", id);
  return new Response("ok");
}
