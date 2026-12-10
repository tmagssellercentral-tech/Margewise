import { notFound } from "next/navigation";
import { getReport } from "@/lib/report";
import { loadCohorts, type Cohort } from "@/lib/cohorts";
import { previewEnabled } from "@/lib/preview";
import { PLANS, planOf } from "@/lib/plans";
import { Shell } from "../shell";
import { RangePicker } from "../components/range-picker";
import { CustomersPanel } from "../components/customers-panel";
import { Locked, UpgradeLink } from "../components/plan";
import { fmt, pct } from "../components/ui";

export const dynamic = "force-dynamic";

const VIEWS = [
  { key: "revenue", label: "Revenue per customer" },
  { key: "profit", label: "Profit per customer" },
  { key: "repeat", label: "Customers who came back" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const monthLabel = (m: string) => new Date(m + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export default async function Customers({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await previewEnabled())) notFound();
  const sp = await searchParams;
  const view: View = VIEWS.some((v) => v.key === sp.view) ? (sp.view as View) : "revenue";
  const { shop, today, range, cur } = await getReport(sp, "30d", false);
  const plan = planOf(shop);
  const ccy = shop.currency;

  return (
    <Shell active="customers" shopName={shop.name}>
      <header className="pagehead">
        <div><h1>Customers</h1><p className="sub">New and returning customers, lifetime value and how each month&apos;s customers paid back their cost</p></div>
        <div className="headtools"><RangePicker current={range.key} from={range.from} to={range.to} max={today} /></div>
      </header>

      {plan.cac ? (
        <CustomersPanel c={cur.customers} ccy={ccy} full={plan.customerMetrics} upgrade={<UpgradeLink shop={shop}>Upgrade to Growth</UpgradeLink>} />
      ) : (
        <Locked shop={shop} title="Customers" needs={PLANS.starter} what="New vs returning customers and what it costs to win each one. Available on the Starter plan and above." />
      )}

      {plan.cohorts ? (
        <CohortPanel shopCurrency={ccy} view={view} data={await loadCohorts(shop, today).catch(() => null)} known={Boolean(cur.customers?.known)} />
      ) : (
        <Locked shop={shop} title="Monthly cohorts" needs={PLANS.growth}
          what="See each month's new customers side by side: how much they spend over the following months, how many come back, and how long they take to pay back what you spent to win them. Available on the Growth plan and above." />
      )}
    </Shell>
  );
}

function CohortPanel({ shopCurrency: ccy, view, data, known }: { shopCurrency: string; view: View; data: Awaited<ReturnType<typeof loadCohorts>> | null; known: boolean }) {
  if (!data) {
    return <section className="panel"><div className="ph"><h2>Monthly cohorts</h2></div><p className="empty left">Cohorts couldn&apos;t be loaded just now. Refresh the page in a minute.</p></section>;
  }
  const { cohorts, margin } = data;
  if (!known || cohorts.length === 0) {
    return (
      <section className="panel">
        <div className="ph"><h2>Monthly cohorts</h2></div>
        <p className="empty left">Cohorts need your order history with anonymous customer numbers. They appear once Margewise has loaded your past orders.</p>
      </section>
    );
  }
  const ages = Math.max(...cohorts.map((c) => c.cells.length));
  const value = (c: Cohort, i: number) => {
    const cell = c.cells[i];
    if (!cell) return null;
    return view === "repeat" ? cell.repeatRate : view === "profit" ? cell.profitPerCustomer : cell.revenuePerCustomer;
  };
  const max = Math.max(0.0001, ...cohorts.flatMap((c) => c.cells.map((_, i) => value(c, i) ?? 0)));
  const show = (v: number | null) => (v == null ? "–" : view === "repeat" ? pct(v, 0) : fmt(ccy, v));
  const withPayback = cohorts.filter((c) => c.paybackAge != null);
  const avgPayback = withPayback.length ? withPayback.reduce((s, c) => s + c.paybackAge!, 0) / withPayback.length : null;
  const threeMonth = cohorts.filter((c) => c.cells.length > 3);
  const repeat3 = threeMonth.length ? threeMonth.reduce((s, c) => s + c.cells[3].repeatRate, 0) / threeMonth.length : null;

  return (
    <section className="panel">
      <div className="ph">
        <h2>Monthly cohorts</h2>
        <nav className="seg" aria-label="Cohort measure">
          {VIEWS.map((v) => <a key={v.key} href={`/customers?view=${v.key}`} className={view === v.key ? "on" : ""}>{v.label}</a>)}
        </nav>
      </div>
      <p className="note" style={{ marginTop: 0 }}>
        Each row is the customers whose first order fell in that month. Columns are months since that first order, adding up as they go.
        {avgPayback != null && <> Cohorts that paid back their CAC did so after <b>{avgPayback < 0.5 ? "their first order" : `${avgPayback.toFixed(1)} months`}</b> on average.</>}
        {repeat3 != null && <> On average <b>{pct(repeat3, 0)}</b> of customers ordered again within 3 months.</>}
      </p>
      <div className="tablewrap">
        <table className="data cohort">
          <thead>
            <tr><th>First order</th><th>Customers</th><th>CAC</th>{Array.from({ length: ages }, (_, i) => <th key={i}>{i === 0 ? "Month 0" : `+${i}`}</th>)}</tr>
          </thead>
          <tbody>
            {cohorts.map((c) => (
              <tr key={c.month}>
                <td>{monthLabel(c.month)}</td>
                <td>{c.customers.toLocaleString("en-US")}</td>
                <td>{c.cac != null ? fmt(ccy, c.cac) : "–"}</td>
                {Array.from({ length: ages }, (_, i) => {
                  const v = value(c, i);
                  const paid = view !== "repeat" && c.paybackAge === i;
                  return (
                    <td key={i} className={paid ? "payback" : undefined}
                      title={paid ? "Paid back its CAC this month" : undefined}
                      style={v != null ? { background: `rgba(15, 107, 79, ${0.06 + 0.5 * Math.max(0, v) / max})` } : undefined}>
                      {i < c.cells.length ? show(v) : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        Revenue is after refunds and without VAT. Profit per customer uses your contribution margin over the last 90 days
        ({margin != null ? pct(margin, 0) : "not available yet"}), before ad spend. CAC is that month&apos;s ad spend divided by its new customers;
        the outlined cell is where a cohort&apos;s profit first covered it. Orders without a customer attached aren&apos;t counted.
      </p>
    </section>
  );
}
