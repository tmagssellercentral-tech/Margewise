// Monthly customer cohorts: customers grouped by the month of their first order, then what each
// cohort spent over the following months, how many came back, and when they paid back their CAC.

import { db, loadConfig, type Shop } from "./db";
import { adCost } from "./engine";

export interface CohortCell { age: number; revenuePerCustomer: number; repeatRate: number; profitPerCustomer: number | null }
export interface Cohort {
  month: string; // YYYY-MM-01
  customers: number;
  cac: number | null; // that month's ad cost ÷ its new customers
  cells: CohortCell[]; // cumulative, ages 0 … oldest available
  paybackAge: number | null; // first month (0 = the first-order month) whose cumulative profit per customer covers CAC
}

export interface MatrixRow { cohort: string; age: number; net_incl: number; new_repeaters: number; cohort_customers: number }

/** Months between two YYYY-MM-01 dates. */
export const monthsBetween = (a: string, b: string) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Pure: builds cumulative cohort rows. `exVat` turns VAT-inclusive revenue into net revenue;
 * `margin` is contribution ÷ net revenue (before ads); `adByMonth` is ad cost per month.
 */
export function buildCohorts(rows: MatrixRow[], thisMonth: string, exVat: number, margin: number | null, adByMonth: Map<string, number>): Cohort[] {
  const by = new Map<string, MatrixRow[]>();
  for (const r of rows) by.set(r.cohort, [...(by.get(r.cohort) ?? []), r]);
  const out: Cohort[] = [];
  for (const [month, list] of [...by.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    const customers = Number(list[0].cohort_customers);
    const maxAge = monthsBetween(month, thisMonth);
    const byAge = new Map(list.map((r) => [r.age, r]));
    let rev = 0, rep = 0;
    const cells: CohortCell[] = [];
    for (let age = 0; age <= maxAge; age++) {
      const r = byAge.get(age);
      rev += r ? Number(r.net_incl) * exVat : 0;
      rep += r ? Number(r.new_repeaters) : 0;
      const revenuePerCustomer = customers ? rev / customers : 0;
      cells.push({ age, revenuePerCustomer, repeatRate: customers ? rep / customers : 0, profitPerCustomer: margin != null ? revenuePerCustomer * margin : null });
    }
    const spend = adByMonth.get(month);
    const cac = spend && customers ? spend / customers : null;
    const payback = cac != null ? cells.find((c) => c.profitPerCustomer != null && c.profitPerCustomer >= cac) : undefined;
    out.push({ month, customers, cac, cells, paybackAge: payback ? payback.age : null });
  }
  return out;
}

/** The last `months` cohorts for a store, with its recent margin and VAT ratio. */
export async function loadCohorts(shop: Shop, today: string, months = 12) {
  const thisMonth = today.slice(0, 8) + "01";
  const since = shiftMonth(thisMonth, -(months - 1));
  const from90 = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10);
  const [m, ads, dr, cfg] = await Promise.all([
    db().rpc("cohort_matrix", { p_shop: shop.id, p_tz: shop.timezone, p_since: since }),
    db().rpc("ad_spend_by_month", { p_shop: shop.id, p_since: since }),
    db().from("daily_results").select("revenue_incl, net_revenue, contribution").eq("shop_id", shop.id).gte("date", from90),
    loadConfig(shop),
  ]);
  for (const q of [m, ads, dr]) if (q.error) throw new Error(q.error.message);
  const sum = (k: "revenue_incl" | "net_revenue" | "contribution") => (dr.data ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const revIncl = sum("revenue_incl"), net = sum("net_revenue"), contrib = sum("contribution");
  const exVat = revIncl > 0 ? net / revIncl : 1;
  const margin = net > 0 ? contrib / net : null;
  const adByMonth = new Map<string, number>((ads.data ?? []).map((r: { month: string; spend: number }) => [String(r.month).slice(0, 10), adCost(Number(r.spend), cfg.config)]));
  const rows = (m.data ?? []).map((r: MatrixRow) => ({ ...r, cohort: String(r.cohort).slice(0, 10) }));
  return { cohorts: buildCohorts(rows, thisMonth, exVat, margin, adByMonth), margin, exVat };
}

export function shiftMonth(month: string, n: number) {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
