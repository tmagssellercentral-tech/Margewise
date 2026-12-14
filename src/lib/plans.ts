// Margewise plans. Billing runs through Shopify (managed pricing); the plan names below must match
// the plan names entered in the Partner Dashboard exactly. The owner store (Flexi Muscles) is unlimited.

import { db, type Shop } from "./db";

export type PlanKey = "free" | "starter" | "growth" | "scale" | "plus" | "owner";

export interface Plan {
  key: PlanKey;
  name: string;
  monthly: number | null; // USD
  annual: number | null; // USD per year (20% off)
  orderLimit: number | null; // orders per calendar month; null = unlimited
  cac: boolean; // customer acquisition cost, new vs returning customers
  customerMetrics: boolean; // repeat rate, LTV, LTV:CAC
  campaignProfit: boolean; // campaign-level table on Marketing
  cohorts: boolean; // monthly customer cohorts and CAC payback (Customers page)
  simulator: boolean; // profit simulator (Forecast page)
  cashflow: boolean; // 13-week cash flow forecast (Forecast page)
  accounting: boolean; // Xero (and later other accounting software)
  marketplaces: boolean; // Amazon and other marketplace connections (every plan; their orders count toward the monthly limit)
}

export const PLANS: Record<PlanKey, Plan> = {
  free: { key: "free", name: "Free", monthly: 0, annual: null, orderLimit: 100, cac: false, customerMetrics: false, campaignProfit: false, cohorts: false, simulator: false, cashflow: false, accounting: false, marketplaces: true },
  starter: { key: "starter", name: "Starter", monthly: 29, annual: 279, orderLimit: 500, cac: true, customerMetrics: false, campaignProfit: false, cohorts: false, simulator: true, cashflow: false, accounting: false, marketplaces: true },
  growth: { key: "growth", name: "Growth", monthly: 59, annual: 569, orderLimit: 1500, cac: true, customerMetrics: true, campaignProfit: true, cohorts: true, simulator: true, cashflow: true, accounting: true, marketplaces: true },
  scale: { key: "scale", name: "Scale", monthly: 119, annual: 1139, orderLimit: 5000, cac: true, customerMetrics: true, campaignProfit: true, cohorts: true, simulator: true, cashflow: true, accounting: true, marketplaces: true },
  plus: { key: "plus", name: "Plus", monthly: null, annual: null, orderLimit: null, cac: true, customerMetrics: true, campaignProfit: true, cohorts: true, simulator: true, cashflow: true, accounting: true, marketplaces: true },
  owner: { key: "owner", name: "Owner", monthly: null, annual: null, orderLimit: null, cac: true, customerMetrics: true, campaignProfit: true, cohorts: true, simulator: true, cashflow: true, accounting: true, marketplaces: true },
};

export const PUBLIC_PLANS = [PLANS.free, PLANS.starter, PLANS.growth, PLANS.scale];

/** Shopify subscription name → plan ("Growth", "Growth (annual)", "growth" all map to growth). */
export function planFromSubscriptionName(name: string | null | undefined): PlanKey {
  const n = (name ?? "").toLowerCase();
  for (const k of ["scale", "growth", "starter", "plus"] as const) if (n.includes(k)) return k;
  return "free";
}

export function planOf(shop: Shop): Plan {
  if (shop.is_owner) return PLANS.owner;
  return PLANS[(shop.plan as PlanKey) ?? "free"] ?? PLANS.free;
}

/** Where a store manages its Margewise plan (Shopify's hosted plan page, opened in the admin). */
export function planPageUrl(shop: Shop): string | null {
  const handle = shop.myshopify_domain?.replace(/\.myshopify\.com$/, "");
  const app = process.env.SHOPIFY_APP_HANDLE ?? "margewise-1";
  return handle ? `https://admin.shopify.com/store/${handle}/charges/${app}/pricing_plans` : null;
}

/** Orders this calendar month (store's own time zone) against the plan's limit. */
export async function usage(shop: Shop, today: string) {
  const plan = planOf(shop);
  if (shop.id === "demo") return { plan, orders: 0, limit: plan.orderLimit, over: false, near: false, next: null };
  const { count } = await db().from("orders").select("id", { count: "exact", head: true })
    .eq("shop_id", shop.id).gte("local_date", today.slice(0, 8) + "01").lte("local_date", today);
  // Amazon orders count too: distinct orders that shipped (were charged) this month.
  const { data: amz } = await db().from("amazon_fin_events").select("order_id")
    .eq("shop_id", shop.id).eq("kind", "sale").gte("posted_at", today.slice(0, 8) + "01").limit(50000);
  const { data: tka } = await db().from("takealot_sales").select("order_id, sale_status")
    .eq("shop_id", shop.id).gte("order_date", today.slice(0, 8) + "01").limit(50000);
  const { data: nn } = await db().from("noon_transactions").select("order_nr, net_proceeds")
    .eq("shop_id", shop.id).gte("report_date", today.slice(0, 8) + "01").ilike("txn_type", "order%").gt("net_proceeds", 0).limit(50000);
  const orders = (count ?? 0) + new Set((amz ?? []).map((r) => r.order_id).filter(Boolean)).size
    + new Set((tka ?? []).filter((r) => !/cancel/i.test(r.sale_status ?? "")).map((r) => r.order_id).filter(Boolean)).size
    + new Set((nn ?? []).map((r) => r.order_nr).filter(Boolean)).size;
  const limit = plan.orderLimit;
  return {
    plan, orders, limit,
    over: limit != null && orders > limit,
    near: limit != null && orders > limit * 0.8 && orders <= limit,
    next: plan.key === "free" ? PLANS.starter : plan.key === "starter" ? PLANS.growth : plan.key === "growth" ? PLANS.scale : plan.key === "scale" ? PLANS.plus : null,
  };
}

/** The store's active Shopify subscription, saved on the shop. Uses the store's own credentials. */
export async function refreshPlan(shop: Shop) {
  if (shop.is_owner || !shop.myshopify_domain) return null;
  const { credentialsFor } = await import("./shopify-app");
  const { runForStore } = await import("./shop-context");
  const { gql } = await import("./shopify");
  const data = await runForStore(credentialsFor(shop.myshopify_domain), () =>
    gql<{ currentAppInstallation: { activeSubscriptions: { name: string; status: string; lineItems: { plan: { pricingDetails: { interval?: string } } }[] }[] } }>(
      "{ currentAppInstallation { activeSubscriptions { name status lineItems { plan { pricingDetails { ... on AppRecurringPricing { interval } } } } } } }", {}),
  );
  const active = data.currentAppInstallation.activeSubscriptions.find((s) => s.status === "ACTIVE");
  const plan = planFromSubscriptionName(active?.name);
  const interval = active?.lineItems[0]?.plan.pricingDetails.interval ?? null;
  await db().from("shops").update({ plan, plan_interval: interval, plan_checked_at: new Date().toISOString() }).eq("id", shop.id);
  return plan;
}
