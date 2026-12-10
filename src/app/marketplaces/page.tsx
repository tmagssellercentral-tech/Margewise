import Link from "next/link";
import { notFound } from "next/navigation";
import { getShop } from "@/lib/db";
import { localDate } from "@/lib/dates";
import { resolveRange } from "@/lib/range";
import { previewEnabled } from "@/lib/preview";
import { amazonReport, type AmazonLine } from "@/lib/amazon-report";
import { Shell } from "../shell";
import { Flash } from "../nav";
import { RangePicker } from "../components/range-picker";
import { fmt, Kpi, pct } from "../components/ui";
import { saveAmazonCost } from "./actions";
import { ChannelSelect } from "./channel-select";

// Marketplaces Margewise can read. More (e.g. Takealot, Noon) are added here as they are built.
const CHANNELS = [{ key: "amazon", label: "Amazon" }];

export const dynamic = "force-dynamic";

export default async function Marketplaces({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await previewEnabled())) notFound();
  const sp = await searchParams;
  const shop = await getShop();
  const today = localDate(new Date(), shop.timezone);
  const range = resolveRange(sp.range ?? "30d", today, sp.from, sp.to);
  const r = await amazonReport(shop, range.from, range.to);
  const M = (n: number) => fmt(shop.currency, n);
  const t = r.total;
  const channel = CHANNELS.find((c) => c.key === sp.channel)?.key ?? "amazon";
  const back = `/marketplaces?channel=${channel}&${range.key === "custom" ? `from=${range.from}&to=${range.to}` : `range=${range.key}`}`;

  return (
    <Shell active="marketplaces" shopName={shop.name}>
      <header className="pagehead">
        <div>
          <h1>Marketplaces</h1>
          <p className="sub">Sales, marketplace fees, refunds and product cost from your connected seller accounts · {range.from} to {range.to}</p>
        </div>
        <div className="headtools"><ChannelSelect current={channel} options={CHANNELS} /><RangePicker current={range.key} from={range.from} to={range.to} max={today} /></div>
      </header>
      <Flash saved={sp.saved} error={sp.error} />

      {!r.connected ? (
        <div className="panel"><p className="empty left">Connect your Amazon seller account in <Link href="/settings?tab=marketplaces">Settings → Marketplaces</Link> to see your Amazon profit here.</p></div>
      ) : (
        <>
          <div className="kpis six">
            <Kpi hero label="Profit after ads" value={M(t.profitAfterAds)} sub={t.sales ? `${pct(t.profitAfterAds / t.sales)} of sales` : undefined} />
            <Kpi label="Sales" value={M(t.sales + t.promotions)} sub={`${t.orders} orders · ${t.units} units`} />
            <Kpi label="Amazon fees" value={M(-(t.fees + t.accountFees))} sub={t.sales ? `${pct(-(t.fees + t.accountFees) / t.sales)} of sales` : undefined} />
            <Kpi label="Refunds" value={M(-t.refunds)} />
            <Kpi label="Product cost" value={M(t.cogs)} sub={r.missingCost.length ? `${r.missingCost.length} SKUs without a cost` : undefined} />
            <Kpi label="Amazon ads" value={M(t.ads)} sub="Sponsored Products, as invoiced" />
          </div>

          <div className="panel">
            <div className="ph"><h2>Profit breakdown</h2></div>
            <table className="data">
              <tbody>
                <tr><td>Sales{shop.vat_registered ? " (excl. VAT)" : ""}</td><td>{M(t.sales)}</td></tr>
                <tr><td>Promotions</td><td>{M(t.promotions)}</td></tr>
                <tr><td>Refunds</td><td>{M(t.refunds)}</td></tr>
                <tr><td>Amazon fees on orders (referral, fulfilment, closing)</td><td>{M(t.fees)}</td></tr>
                <tr><td>Account fees (subscription, storage)</td><td>{M(t.accountFees)}</td></tr>
                <tr><td>Reimbursements and adjustments</td><td>{M(t.reimbursements)}</td></tr>
                <tr><td>Product cost</td><td>{M(-t.cogs)}</td></tr>
                <tr><td><b>Profit before ads</b></td><td><b>{M(t.profit)}</b></td></tr>
                <tr><td>Amazon ads</td><td>{M(-t.ads)}</td></tr>
                <tr><td><b>Profit after ads</b></td><td className={t.profitAfterAds < 0 ? "neg" : "pos"}><b>{M(t.profitAfterAds)}</b></td></tr>
              </tbody>
            </table>
            <p className="note">
              Amounts are dated when Amazon posts them (a sale when it ships, a refund when it&apos;s issued). Ads are counted when Amazon invoices them,
              so a month can carry ad spend from late the month before. Refunded items are treated as not resellable: their product cost isn&apos;t added back.
              Last synced {r.lastSync ? new Date(r.lastSync).toLocaleString("en-ZA", { timeZone: shop.timezone }) : "not yet"}.
            </p>
          </div>

          <AdsPanel t={t} M={M} />

          {r.markets.length > 1 && (
            <div className="panel">
              <div className="ph"><h2>By marketplace</h2></div>
              <Lines rows={r.markets} M={M} first="Marketplace" />
            </div>
          )}

          {r.missingCost.length > 0 && (
            <div className="panel">
              <div className="ph"><h2>Add product costs</h2></div>
              <p className="note">These Amazon SKUs don&apos;t match a Shopify product with a cost, so their profit is overstated. Enter the cost per unit{shop.vat_registered ? " excluding VAT" : ""}.</p>
              <div className="tablewrap">
                <table className="data">
                  <tbody>
                    {r.missingCost.map((sku) => (
                      <tr key={sku}>
                        <td>{sku}</td>
                        <td>
                          <form action={saveAmazonCost} className="rowform">
                            <input type="hidden" name="sku" value={sku} /><input type="hidden" name="back" value={back} />
                            <input name="cost" type="number" step="0.01" min="0" placeholder="Cost per unit" required aria-label={`Cost for ${sku}`} />
                            <button type="submit">Save</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="panel">
            <div className="ph"><h2>By product</h2></div>
            <Lines rows={r.skus} M={M} first="SKU" />
          </div>
        </>
      )}
    </Shell>
  );
}

function Lines({ rows, M, first }: { rows: AmazonLine[]; M: (n: number) => string; first: string }) {
  return (
    <div className="tablewrap">
      <table className="data">
        <thead><tr><th>{first}</th><th>Units</th><th>Sales</th><th>Refunds</th><th>Amazon fees</th><th>Product cost</th><th>Profit before ads</th><th>Margin</th></tr></thead>
        <tbody>
          {rows.map((l) => {
            const net = l.sales + l.promotions;
            return (
              <tr key={l.key}>
                <td><b>{l.key}</b>{!l.costKnown && <div className="skuline"><span className="badge bad">no cost</span></div>}</td>
                <td>{l.units}</td><td>{M(net)}</td><td>{M(l.refunds)}</td><td>{M(l.fees)}</td><td>{M(l.cogs)}</td>
                <td className={l.profit < 0 ? "neg" : "pos"}>{M(l.profit)}</td>
                <td>{net ? pct(l.profit / net, 0) : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AdsPanel({ t, M }: { t: Awaited<ReturnType<typeof amazonReport>>["total"]; M: (n: number) => string }) {
  const g = t.grossSales;
  const breakEven = g > 0 && t.profit > 0 ? t.profit / g : null;
  const tacos = g > 0 ? t.ads / g : null;
  const roas = t.ads > 0 ? g / t.ads : null;
  const verdict = breakEven == null || tacos == null || t.ads === 0 ? null
    : tacos < breakEven ? `Ad spend is ${pct(tacos)} of sales, below the ${pct(breakEven)} break-even, so Amazon ads are profitable overall.`
    : `Ad spend is ${pct(tacos)} of sales, above the ${pct(breakEven)} break-even, so Amazon ads cost more than they earn overall.`;
  return (
    <div className="panel">
      <div className="ph"><h2>Amazon ads</h2></div>
      <div className="kpis four">
        <Kpi label="Break-even ACOS" value={pct(breakEven)} sub="the most ads can cost, as a % of sales, before you lose money" />
        <Kpi label="Actual ACOS" value="–" sub="needs the Amazon Ads connection (coming soon)" />
        <Kpi label="TACOS" value={pct(tacos)} sub={`ad spend ${M(t.ads)} ÷ all Amazon sales`} />
        <Kpi label="True ROAS" value={roas == null ? "–" : `${roas.toFixed(2)}x`} sub="all Amazon sales ÷ ad spend" />
      </div>
      {verdict && <p className="note"><b>{verdict}</b></p>}
      <p className="note">
        Sales here include VAT and promotions, as Amazon Ads reports them. Actual ACOS compares ad spend with the sales Amazon credits to your ads;
        it needs the Amazon Ads connection. Until then, compare TACOS with break-even ACOS: if TACOS is lower, your ads are profitable across the
        whole account. Ad spend comes from Amazon&apos;s invoices, so short date ranges can be uneven.
      </p>
    </div>
  );
}
