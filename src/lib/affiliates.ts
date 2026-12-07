// Margewise affiliate programme. Merchants enter an affiliate's code in Settings → Plan; what each
// referred store actually pays comes from the Shopify Partner API (Margewise's app transactions).
//
// Rules (see /affiliate-terms):
// - A referral counts only if the code was entered before the store's first paid charge.
// - Commission runs for the 12 months starting with that first paid charge: 50% of what we receive in
//   months 1–2, 25% in months 3–12, nothing after.
// - Annual payments are split into 12 monthly amounts, each earned in its own month.
// - Refunds and credits reverse commission at the rate of the month they fall in.
// - Each line is held 30 days; balances are paid monthly once cleared commission reaches $50.

import { db } from "./db";

export const RATE_FIRST = 0.5;
export const RATE_REST = 0.25;
export const FIRST_MONTHS = 2;
export const TOTAL_MONTHS = 12;
export const HOLD_DAYS = 30;
export const MIN_PAYOUT = 50;

export const normaliseCode = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
export const validCode = (s: string) => /^[A-Z0-9]{3,20}$/.test(s);

export interface Txn {
  id: string;
  type: string; // AppSubscriptionSale | AppSaleAdjustment | AppSaleCredit | ...
  created_at: string; // ISO
  net: number; // USD; negative for refunds and credits
  billing_interval: string | null; // EVERY_30_DAYS | ANNUAL
  charge_id?: string | null;
}

export interface Line {
  txnId: string;
  date: string; // YYYY-MM-DD the commission is earned
  month: number; // 1–12 of the referral, or more (no commission)
  base: number; // amount the rate applies to
  rate: number;
  commission: number;
  payableFrom: string; // YYYY-MM-DD, after the 30-day hold
  kind: "payment" | "annual part" | "refund";
}

const day = (iso: string) => iso.slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Same day of month, `n` months later (clamped to the month's last day). */
export function addMonths(d: string, n: number): string {
  const [y, m, dd] = d.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(dd, last));
  return target.toISOString().slice(0, 10);
}

export function addDaysIso(d: string, n: number): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** Month of the referral a date falls in: 1 for the month starting on the first paid charge, and so on. */
export function referralMonth(anchor: string, d: string): number {
  let m = 1;
  while (m <= TOTAL_MONTHS + 1 && addMonths(anchor, m) <= d) m++;
  return m;
}

export const rateFor = (month: number) => (month < 1 ? 0 : month <= FIRST_MONTHS ? RATE_FIRST : month <= TOTAL_MONTHS ? RATE_REST : 0);

const isPayment = (t: Txn) => t.type === "AppSubscriptionSale" && t.net > 0;

/**
 * Commission lines for one referred store. Returns null when the referral doesn't qualify
 * (the store had already paid before the code was entered).
 */
export function commissionLines(txns: Txn[], enteredAt: string, today: string): { anchor: string | null; lines: Line[]; qualifies: boolean } {
  const sorted = [...txns].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const first = sorted.find(isPayment);
  if (!first) return { anchor: null, lines: [], qualifies: true };
  if (first.created_at < enteredAt) return { anchor: day(first.created_at), lines: [], qualifies: false };
  const anchor = day(first.created_at);

  // Payments, each as one or twelve dated parts.
  type Part = { date: string; base: number };
  const payments: { t: Txn; parts: Part[] }[] = [];
  const refunds: { t: Txn; date: string; base: number; month: number }[] = [];
  for (const t of sorted) {
    const d = day(t.created_at);
    if (isPayment(t)) {
      const parts = t.billing_interval === "ANNUAL"
        ? Array.from({ length: 12 }, (_, j) => ({ date: addMonths(d, j), base: t.net / 12 }))
        : [{ date: d, base: t.net }];
      payments.push({ t, parts });
    } else if (t.net < 0 && t.created_at >= first.created_at) {
      // Match the refund to the payment it reverses: same charge if known, else the latest before it.
      const before = payments.filter((p) => p.t.created_at <= t.created_at);
      const p = [...before].reverse().find((x) => t.charge_id && x.t.charge_id === t.charge_id) ?? before[before.length - 1];
      if (!p) continue;
      if (p.parts.length > 1) {
        // Annual: the refund removes the latest (mostly not yet earned) months first.
        let left = -t.net;
        for (let j = p.parts.length - 1; j >= 0 && left > 0; j--) {
          const take = Math.min(left, p.parts[j].base);
          p.parts[j].base -= take;
          left -= take;
        }
      } else {
        refunds.push({ t, date: d, base: t.net, month: referralMonth(anchor, p.parts[0].date) });
      }
    }
  }

  const lines: Line[] = [];
  const push = (txnId: string, date: string, month: number, base: number, kind: Line["kind"]) => {
    const rate = rateFor(month);
    if (rate === 0 || date > today || Math.abs(base) < 0.005) return;
    lines.push({ txnId, date, month, base: round2(base), rate, commission: round2(base * rate), payableFrom: addDaysIso(date, HOLD_DAYS), kind });
  };
  for (const p of payments) for (const part of p.parts) push(p.t.id, part.date, referralMonth(anchor, part.date), part.base, p.parts.length > 1 ? "annual part" : "payment");
  // A monthly refund reverses commission at the rate the original payment earned.
  for (const r of refunds) push(r.t.id, r.date, r.month, r.base, "refund");
  lines.sort((a, b) => a.date.localeCompare(b.date));
  return { anchor, lines, qualifies: true };
}

export interface AffiliateSummary {
  code: string;
  name: string;
  email: string;
  active: boolean;
  stores: { domain: string; enteredAt: string; enteredBy: string; anchor: string | null; qualifies: boolean; earned: number; lines: Line[] }[];
  earned: number; // all commission earned to date (net of reversals)
  cleared: number; // past the 30-day hold
  held: number;
  paid: number;
  balance: number; // cleared minus paid
  due: number; // balance if it has reached the minimum, else 0
}

/** Everything the owner's affiliate page needs, worked out from the database. */
export async function affiliateReport(today: string): Promise<AffiliateSummary[]> {
  const [a, r, p] = await Promise.all([
    db().from("affiliates").select("*").order("created_at"),
    db().from("affiliate_referrals").select("*"),
    db().from("affiliate_payouts").select("code, amount"),
  ]);
  for (const q of [a, r, p]) if (q.error) throw new Error(q.error.message);
  const domains = (r.data ?? []).map((x) => x.myshopify_domain);
  const txByShop = new Map<string, Txn[]>();
  if (domains.length) {
    const { data, error } = await db().from("app_transactions").select("*").in("myshopify_domain", domains);
    if (error) throw new Error(error.message);
    for (const t of data ?? []) {
      const list = txByShop.get(t.myshopify_domain) ?? [];
      list.push({ id: t.id, type: t.type, created_at: t.created_at, net: Number(t.net), billing_interval: t.billing_interval, charge_id: t.charge_id });
      txByShop.set(t.myshopify_domain, list);
    }
  }
  return (a.data ?? []).map((af) => {
    const stores = (r.data ?? []).filter((x) => x.code === af.code).map((x) => {
      const res = commissionLines(txByShop.get(x.myshopify_domain) ?? [], x.entered_at, today);
      return { domain: x.myshopify_domain, enteredAt: day(x.entered_at), enteredBy: x.entered_by, anchor: res.anchor, qualifies: res.qualifies, earned: round2(res.lines.reduce((s, l) => s + l.commission, 0)), lines: res.lines };
    });
    const all = stores.flatMap((s) => s.lines);
    const earned = round2(all.reduce((s, l) => s + l.commission, 0));
    const cleared = round2(all.filter((l) => l.payableFrom <= today).reduce((s, l) => s + l.commission, 0));
    const paid = round2((p.data ?? []).filter((x) => x.code === af.code).reduce((s, x) => s + Number(x.amount), 0));
    const balance = round2(cleared - paid);
    return { code: af.code, name: af.name, email: af.email, active: af.active, stores, earned, cleared, held: round2(earned - cleared), paid, balance, due: balance >= MIN_PAYOUT ? balance : 0 };
  });
}

/** The code a store entered, if any. */
export async function referralFor(myshopifyDomain: string | null | undefined) {
  if (!myshopifyDomain) return null;
  const { data } = await db().from("affiliate_referrals").select("code, entered_at").eq("myshopify_domain", myshopifyDomain).maybeSingle();
  return data as { code: string; entered_at: string } | null;
}

// ---- Shopify Partner API: Margewise's own app transactions ----

const PARTNER_VERSION = "2026-10";

export function partnerApiConfigured() {
  return Boolean(process.env.PARTNER_API_TOKEN && process.env.PARTNER_ORG_ID && process.env.PARTNER_APP_ID);
}

interface PartnerNode {
  __typename: string;
  id: string;
  createdAt: string;
  netAmount?: { amount: string; currencyCode: string };
  grossAmount?: { amount: string } | null;
  billingInterval?: string | null;
  chargeId?: string | null;
  shop?: { myshopifyDomain: string } | null;
}

const TXN_QUERY = `query($appId: ID!, $after: String, $min: DateTime) {
  transactions(appId: $appId, first: 100, after: $after, createdAtMin: $min, types: [APP_SUBSCRIPTION_SALE, APP_SALE_ADJUSTMENT, APP_SALE_CREDIT]) {
    edges { cursor node {
      __typename id createdAt
      ... on AppSubscriptionSale { netAmount { amount currencyCode } grossAmount { amount } billingInterval chargeId shop { myshopifyDomain } }
      ... on AppSaleAdjustment { netAmount { amount currencyCode } grossAmount { amount } chargeId shop { myshopifyDomain } }
      ... on AppSaleCredit { netAmount { amount currencyCode } shop { myshopifyDomain } }
    } }
    pageInfo { hasNextPage }
  }
}`;

/** Pulls Margewise's subscription sales, refunds and credits into app_transactions. Safe to run repeatedly. */
export async function syncPartnerTransactions(): Promise<{ saved: number } | { skipped: string }> {
  if (!partnerApiConfigured()) return { skipped: "Partner API not configured" };
  const appId = process.env.PARTNER_APP_ID!.startsWith("gid://") ? process.env.PARTNER_APP_ID! : `gid://partners/App/${process.env.PARTNER_APP_ID}`;
  const url = `https://partners.shopify.com/${process.env.PARTNER_ORG_ID}/api/${PARTNER_VERSION}/graphql.json`;
  // Re-read the last 60 days each time so late refunds and adjustments are picked up; older rows stay.
  const { data: latest } = await db().from("app_transactions").select("created_at").order("created_at", { ascending: false }).limit(1);
  const min = latest?.[0] ? new Date(Date.parse(latest[0].created_at) - 60 * 864e5).toISOString() : null;
  let after: string | null = null;
  let saved = 0;
  try {
    for (let page = 0; page < 200; page++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.PARTNER_API_TOKEN! },
        body: JSON.stringify({ query: TXN_QUERY, variables: { appId, after, min } }),
      });
      if (!res.ok) throw new Error(`Partner API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json = await res.json() as { data?: { transactions: { edges: { cursor: string; node: PartnerNode }[]; pageInfo: { hasNextPage: boolean } } }; errors?: { message: string }[] };
      if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join("; "));
      const { edges, pageInfo } = json.data!.transactions;
      const rows = edges.filter((e) => e.node.netAmount).map(({ node: n }) => ({
        id: n.id,
        type: n.__typename,
        myshopify_domain: n.shop?.myshopifyDomain ?? null,
        created_at: n.createdAt,
        net: Number(n.netAmount!.amount),
        gross: n.grossAmount ? Number(n.grossAmount.amount) : null,
        currency: n.netAmount!.currencyCode,
        billing_interval: n.billingInterval ?? null,
        charge_id: n.chargeId ?? null,
      }));
      if (rows.length) {
        const { error } = await db().from("app_transactions").upsert(rows);
        if (error) throw new Error(error.message);
        saved += rows.length;
      }
      if (!pageInfo.hasNextPage || !edges.length) break;
      after = edges[edges.length - 1].cursor;
    }
    await db().from("partner_sync").update({ last_run_at: new Date().toISOString(), last_error: null }).eq("id", 1);
    return { saved };
  } catch (e) {
    await db().from("partner_sync").update({ last_run_at: new Date().toISOString(), last_error: String(e).slice(0, 500) }).eq("id", 1);
    throw e;
  }
}
