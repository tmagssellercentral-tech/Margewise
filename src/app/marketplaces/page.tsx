import Link from "next/link";
import { notFound } from "next/navigation";
import { getShop } from "@/lib/db";
import { localDate } from "@/lib/dates";
import { resolveRange } from "@/lib/range";
import { previewEnabled } from "@/lib/preview";
import { type AmazonLine, type AmazonReport } from "@/lib/amazon-report";
import { CHANNEL_LABEL, connectedMarketplaces, MARKET_REPORT, type Market } from "@/lib/channels";
import { Shell } from "../shell";
import { Flash } from "../nav";
import { RangePicker } from "../components/range-picker";
import { fmt, Kpi, pct } from "../components/ui";
import { saveAmazonCost } from "./actions";
import { ChannelSelect } from "../components/channel-select";


export const dynamic = "force-dynamic";

export default async function Marketplaces({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await previewEnabled())) notFound();
  const sp = await searchParams;
  const shop = await getShop();
  const today = localDate(new Date(), shop.timezone);
  const range = resolveRange(sp.range ?? "30d", today, sp.from, sp.to);
  const connected = await connectedMarketplaces(shop);
  const options: Market[] = connected.length ? connected : ["amazon", "takealot", "noon"];
  const channel: Market = options.includes(sp.channel as Market) ? (sp.channel as Market) : options[0];
  const name = CHANNEL_LABEL[channel];
  const r = await MARKET_REPORT[channel](shop, range.from, range.to);
  const M = (n: number) => fmt(shop.currency, n);
  const t = r.total;
  const back = `/marketplaces?channel=${channel}&${range.key === "custom" ? `from=${range.from}&to=${range.to}` : `range=${range.key}`}`;

  return (
    <Shell active="marketplaces" shopName={shop.name}>
      <header className="pagehead">
        <div>
          <h1>Marketplaces</h1>
          <p className="sub">Sales, marketplace fees, refunds and product cost from your connected seller accounts · {range.from} to {range.to}</p>
        </div>
        <div className="headtools">{options.length > 1 && <ChannelSelect current={channel} options={options.map((k) => ({ key: k, label: CHANNEL_LABEL[k] }))} />}<RangePicker current={range.key} from={range.from} to={range.to} max={today} /></div>
      </header>
      <Flash saved={sp.saved} error={sp.error} />

      {!r.connected ? (
        <div className="panel"><p className="empty left">Connect your {name} seller account in <Link href="/settings?tab=marketplaces">Settings → Marketplaces</Link> to see your {name} profit here.</p></div>
      ) : (
        <>
          <div className="kpis six">
            <Kpi hero label="Profit after ads" value={M(t.profitAfterAds)} sub={t.sales ? `${pct(t.profitAfterAds / t.sales)} of sales` : undefined} />
            <Kpi label="Sales" value={M(t.sales + t.promotions)} sub={`${t.orders} orders · ${t.units} units`} />
            <Kpi label={`${name} fees`} value={M(-(t.fees + t.accountFees + (t.inbound ?? 0)))} sub={t.sales ? `${pct(-(t.fees + t.accountFees + (t.inbound ?? 0)) / t.sales)} of sales` : undefined} />
            <Kpi label="Refunds" value={M(-t.refunds)} />
            <Kpi label="Product cost" value={M(t.cogs)} sub={r.missingCost.length ? `${r.missingCost.length} SKUs without a cost` : undefined} />
            <Kpi label={`${name} ads`} value={M(t.ads)} sub={r.adsSource === "api" ? "daily spend from Amazon Ads" : channel === "takealot" ? "ad credit bought" : channel === "noon" ? "ad fees on noon statements" : "Sponsored Products, as invoiced"} />
          </div>

          <div className="panel">
            <div className="ph"><h2>Profit breakdown</h2></div>
            <table className="data">
              <tbody>
                <tr><td>Sales{shop.vat_registered ? " (excl. VAT)" : ""}</td><td>{M(t.sales)}</td></tr>
                <tr><td>{channel === "noon" ? "Shipping credits and noon subsidies" : "Promotions"}</td><td>{M(t.promotions)}</td></tr>
                <tr><td>Refunds</td><td>{M(t.refunds)}</td></tr>
                <tr><td>{channel === "takealot" ? "Takealot fees on orders (success, fulfilment, courier collection)" : channel === "noon" ? "Noon fees on orders (referral, fulfilment and logistics, other order fees)" : "Amazon fees on orders (referral, fulfilment, closing)"}</td><td>{M(t.fees)}</td></tr>
                <tr><td>{channel === "noon" ? "Statement fees (storage, subscriptions and other fees not tied to an order)" : <>Account fees (subscription, storage{channel === "takealot" ? ", removals, penalties" : ""})</>}</td><td>{M(t.accountFees)}</td></tr>
                {t.inbound ? <tr><td>Inbound shipping to Takealot (TCS collections to their DCs)</td><td>{M(t.inbound)}</td></tr> : null}
                <tr><td>Reimbursements and adjustments</td><td>{M(t.reimbursements)}</td></tr>
                <tr><td>Product cost</td><td>{M(-t.cogs)}</td></tr>
                <tr><td><b>Profit before ads</b></td><td><b>{M(t.profit)}</b></td></tr>
                <tr><td>{name} ads</td><td>{M(-t.ads)}</td></tr>
                <tr><td><b>Profit after ads</b></td><td className={t.profitAfterAds < 0 ? "neg" : "pos"}><b>{M(t.profitAfterAds)}</b></td></tr>
              </tbody>
            </table>
            <p className="note">
              {channel === "noon"
                ? "Sales are dated by order date, from noon’s transaction view (its settlement report), and converted into your store’s currency. Items whose proceeds are reversed count as refunds. Ad spend comes from statement fees for ads; other statement fees count as account fees."
                : channel === "takealot"
                ? "Sales are dated by order date. Cancelled orders are left out; returned items count as refunds, and Takealot keeps the fulfilment and courier fees on them. Ad spend counts when you buy ad credit, and account fees when Takealot charges them."
                : "Amounts are dated when Amazon posts them (a sale when it ships, a refund when it’s issued). Ads are counted when Amazon invoices them, so a month can carry ad spend from late the month before."}{" "}
              Refunded items are treated as not resellable: their product cost isn&apos;t added back.
              Last synced {r.lastSync ? new Date(r.lastSync).toLocaleString("en-ZA", { timeZone: shop.timezone }) : "not yet"}.
            </p>
          </div>

          <AdsPanel r={r} M={M} name={name} />

          {r.markets.length > 1 && (
            <div className="panel">
              <div className="ph"><h2>By marketplace</h2></div>
              <Lines rows={r.markets} M={M} first="Marketplace" />
            </div>
          )}

          {r.missingCost.length > 0 && (
            <div className="panel">
              <div className="ph"><h2>Add product costs</h2></div>
              <p className="note">These {name} SKUs don&apos;t match a Shopify product with a cost, so their profit is overstated. Enter the cost per unit{shop.vat_registered ? " excluding VAT" : ""}, or fill them all in at once
                with the template in <Link href="/settings?tab=products">Settings → Products</Link>.</p>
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
        <thead><tr><th>{first}</th><th>Units</th><th>Sales</th><th>Refunds</th><th>Fees</th><th>Product cost</th><th>Profit before ads</th><th>Margin</th></tr></thead>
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

const AD_TYPES: Record<string, string> = { SPONSORED_PRODUCTS: "Sponsored Products", SPONSORED_BRANDS: "Sponsored Brands", SPONSORED_DISPLAY: "Sponsored Display" };

function AdsPanel({ r, M, name }: { r: AmazonReport; M: (n: number) => string; name: string }) {
  const t = r.total;
  const g = t.grossSales;
  const api = r.adsSource === "api";
  const breakEven = g > 0 && t.profit > 0 ? t.profit / g : null;
  const acos = api && t.adSales > 0 ? t.ads / t.adSales : null;
  const tacos = g > 0 ? t.ads / g : null;
  const roas = t.ads > 0 ? g / t.ads : null;
  const cmp = (v: number | null, what: string) => breakEven == null || v == null || t.ads === 0 ? null
    : v < breakEven ? `${what} is ${pct(v)}, below the ${pct(breakEven)} break-even, so ${name} ads are profitable.`
    : `${what} is ${pct(v)}, above the ${pct(breakEven)} break-even, so ${name} ads cost more than they earn.`;
  const verdict = api ? cmp(acos, "Actual ACOS") : cmp(tacos, "Ad spend as a share of all sales (TACOS)");
  return (
    <div className="panel">
      <div className="ph"><h2>{name} ads</h2></div>
      <div className="kpis four">
        <Kpi label="Break-even ACOS" value={pct(breakEven)} sub="the most ads can cost, as a % of sales, before you lose money" />
        <Kpi label="Actual ACOS" value={pct(acos)} sub={api ? `ad spend ÷ ${M(t.adSales)} sales credited to ads` : name === "Takealot" || name === "Noon" ? `${name} doesn’t share the sales its ads bring in` : "needs the Amazon Ads connection (Settings → Marketplaces)"} />
        <Kpi label="TACOS" value={pct(tacos)} sub={`ad spend ${M(t.ads)} ÷ all ${name} sales`} />
        <Kpi label="True ROAS" value={roas == null ? "–" : `${roas.toFixed(2)}x`} sub={`all ${name} sales ÷ ad spend`} />
      </div>
      {verdict && <p className="note"><b>{verdict}</b></p>}
      {api && r.campaigns.length > 0 && (
        <div className="tablewrap">
          <table className="data">
            <thead><tr><th>Campaign</th><th>Type</th><th>Spend</th><th>Ad sales</th><th>Orders</th><th>ACOS</th></tr></thead>
            <tbody>
              {r.campaigns.map((c) => {
                const a = c.sales > 0 ? c.cost / c.sales : null;
                return (
                  <tr key={`${c.product}${c.key}`}>
                    <td><b>{c.key}</b></td>
                    <td>{AD_TYPES[c.product] ?? c.product}</td>
                    <td>{M(c.cost)}</td><td>{M(c.sales)}</td><td>{c.orders}</td>
                    <td className={breakEven != null && (a == null ? c.cost > 0 : a > breakEven) ? "neg" : "pos"}>{a == null ? "–" : pct(a)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="note">
        {name === "Noon"
          ? "Sales include VAT. noon doesn’t share which sales its ads bring in, so there’s no actual ACOS: compare TACOS with break-even ACOS instead. If TACOS is lower, your noon ads are profitable across the account. Ad spend counts when noon charges it on your statement."
          : name === "Takealot"
          ? "Sales include VAT. Takealot doesn’t share which sales its ads bring in, so there’s no actual ACOS: compare TACOS with break-even ACOS instead. If TACOS is lower, your Takealot ads are profitable across the account. Ad spend counts when you buy ad credit, so short date ranges can be uneven."
          : <>Sales include VAT and promotions, as Amazon Ads reports them. ACOS above break-even (in red) means that campaign loses money after
            product cost and Amazon fees. {api ? "Ad sales use Amazon’s attribution: 7 days for Sponsored Products, 14 days for Brands and Display."
              : "Until Amazon Ads is connected, compare TACOS with break-even ACOS: if TACOS is lower, your ads are profitable across the whole account. Ad spend comes from Amazon’s invoices, so short date ranges can be uneven."}</>}
      </p>
    </div>
  );
}
