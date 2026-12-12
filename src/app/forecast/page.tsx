import { notFound } from "next/navigation";
import { getReport } from "@/lib/report";
import { previewEnabled } from "@/lib/preview";
import { PLANS, planOf } from "@/lib/plans";
import { Shell } from "../shell";
import { Locked } from "../components/plan";
import { Simulator, type Baseline } from "./simulator";
import { CashFlow } from "./cashflow";
import { cashflowData } from "@/lib/cashflow-data";

export const dynamic = "force-dynamic";

export default async function Forecast({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await previewEnabled())) notFound();
  const sp = await searchParams;
  const { shop, range, cur } = await getReport({ ...sp, range: "30d" }, "30d", false);
  const plan = planOf(shop);
  const tab = sp.tab === "simulator" ? "simulator" : "cash";
  const t = cur.total;
  // Ratio between platform-reported ad spend and ad cost after VAT, as used for break-even ROAS.
  const roasFactor = t.breakEvenRoas && t.contribution > 0 ? t.revenueIncl / (t.contribution * t.breakEvenRoas) : 1;
  const base: Baseline = {
    orders: t.orders, revenueIncl: t.revenueIncl, netRevenue: t.netRevenue, cogs: t.cogs, paymentFees: t.paymentFees,
    courier: t.courier, packaging: t.packaging, returnsCost: t.returnsCost, contribution: t.contribution,
    adSpend: t.adSpend, fixedCosts: t.fixedCosts, roasFactor,
  };
  return (
    <Shell active="forecast" shopName={shop.name}>
      <header className="pagehead">
        <div><h1>Forecast</h1><p className="sub">{tab === "cash"
          ? "Your bank balance for each of the next 13 weeks, from your own sales, payouts, ads and costs"
          : "Test price, cost and ad spend changes against your real numbers before you make them"}</p></div>
      </header>
      <nav className="tabs">
        <a href="/forecast" className={tab === "cash" ? "on" : ""}>Cash flow (13 weeks)</a>
        <a href="/forecast?tab=simulator" className={tab === "simulator" ? "on" : ""}>Profit simulator</a>
      </nav>
      {tab === "cash" ? (
        !plan.cashflow ? (
          <Locked shop={shop} title="13-week cash flow forecast" needs={PLANS.starter}
            what="See your bank balance for each of the next 13 weeks, with marketplace payout delays, supplier payments and ad spend, and the first week you'd drop below your safety buffer. Available on the Starter plan and above." />
        ) : <CashFlow data={await cashflowData(shop)} />
      ) : !plan.simulator ? (
        <Locked shop={shop} title="Profit simulator" needs={PLANS.starter}
          what="See what a price rise, a cheaper supplier or more ad spend would do to your net profit, using your own last 30 days. Available on the Starter plan and above." />
      ) : t.orders === 0 ? (
        <section className="panel"><p className="empty left">The simulator starts from your last 30 days, and there are no orders in that time yet.</p></section>
      ) : (
        <Simulator base={base} currency={shop.currency} period={`per 30 days (${range.from} to ${range.to})`} />
      )}
    </Shell>
  );
}
