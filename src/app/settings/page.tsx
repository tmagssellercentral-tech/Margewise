import { db, getShop, isOwnerDashboard, loadConfig } from "@/lib/db";
import { addDays, localDate } from "@/lib/dates";
import { findFeeRule } from "@/lib/engine";
import { Flash } from "../nav";
import { Shell } from "../shell";
import { FixedCosts } from "../components/fixed-costs";
import {
  addManualSpend, applyFeePreset, saveTxnFee, deleteCourierRule, deleteFeeRule, deleteUploadedSpend, importCourierCsv,
  importSpendCsv, saveCourierRule, saveFeeRule, saveProduct, saveShipping, saveStore,
} from "./actions";
import { PLATFORMS, isConfigured, platformName } from "@/lib/platforms";
import { FEE_PRESETS } from "@/lib/fee-presets";
import { PLANS, PUBLIC_PLANS, planOf, usage } from "@/lib/plans";
import { UpgradeLink } from "../components/plan";
import { fmt, Kpi } from "../components/ui";
import { getConnection, metaConnectAvailable, metaLoginUrl } from "@/lib/meta-connect";
import { googleConnectAvailable, googleLoginUrl } from "@/lib/google-connect";
import { tiktokConnectAvailable, tiktokLoginUrl } from "@/lib/tiktok-connect";
import { pinterestConnectAvailable, pinterestLoginUrl } from "@/lib/pinterest-connect";
import { snapchatConnectAvailable, snapchatLoginUrl } from "@/lib/snapchat-connect";
import { microsoftConnectAvailable, microsoftLoginUrl } from "@/lib/microsoft-connect";
import { chooseAdAccounts, disconnectAds, saveDailyEmail, saveReferralCode, sendTestEmail, syncAdsNow } from "./actions";
import { referralFor } from "@/lib/affiliates";
import { MAX_RECIPIENTS, SEND_HOUR } from "@/lib/daily-email";
import { previewEnabled } from "@/lib/preview";
import { amazonConnections } from "@/lib/amazon-connect";
import { amazonConnectAvailable, MARKETPLACES, REGION_NAMES } from "@/lib/amazon";
import { makeState } from "@/lib/meta-connect";
import { importCostFile, connectTakealotKey, syncTakealotNow, disconnectTakealot, connectNoonKey, syncNoonNow, disconnectNoon, chooseAccountingOrg, saveAccountingMapping, syncAccountingNow, disconnectAccounting } from "./actions";
import { xeroConnectAvailable, xeroLoginUrl } from "@/lib/xero";
import { quickbooksConnectAvailable, quickbooksLoginUrl } from "@/lib/quickbooks";
import { zohoConnectAvailable, zohoLoginUrl } from "@/lib/zoho";
import { ACCOUNTING_CATEGORIES, PROVIDER_NAME, type AccountingAccount, type Provider } from "@/lib/accounting";
import { chooseAdsProfiles, disconnectAmazon, disconnectAmazonAds, syncAmazonAdsNow, syncAmazonNow } from "./actions";
import { amazonAdsAvailable, type AdsProfile } from "@/lib/amazon-ads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TABS: { key: string; label: string; preview?: boolean }[] = [
  { key: "store", label: "Store & tax" },
  { key: "fees", label: "Payment fees" },
  { key: "shipping", label: "Shipping & packaging" },
  { key: "products", label: "Products" },
  { key: "fixed", label: "Fixed costs" },
  { key: "ads", label: "Ad platforms" },
  { key: "marketplaces", label: "Marketplaces" },
  { key: "accounting", label: "Accounting" },
  { key: "email", label: "Daily email" },
  { key: "plan", label: "Plan" },
];

type SP = Promise<Record<string, string | undefined>>;

export default async function Settings({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const preview = await previewEnabled();
  const tabs = TABS.filter((t) => !t.preview || preview);
  const tab = tabs.some((t) => t.key === sp.tab) ? sp.tab! : "store";
  const shop = await getShop();
  return (
    <Shell active="settings" shopName={shop.name}>
      <header className="pagehead"><div><h1>Settings</h1><p className="sub">Costs, fees, tax and connections that feed every profit figure</p></div></header>
      <nav className="tabs">
        {tabs.map((t) => (
          <a key={t.key} href={`/settings?tab=${t.key}`} className={tab === t.key ? "on" : ""}>{t.label}</a>
        ))}
      </nav>
      <Flash saved={sp.saved} error={sp.error} />
      {tab === "store" && <StoreTab />}
      {tab === "fees" && <FeesTab />}
      {tab === "shipping" && <ShippingTab />}
      {tab === "products" && <ProductsTab q={sp.q} />}
      {tab === "fixed" && <FixedCosts back="/settings?tab=fixed" />}
      {tab === "ads" && <AdsTab />}
      {tab === "marketplaces" && <MarketplacesTab />}
      {tab === "accounting" && <AccountingTab />}
      {tab === "email" && <EmailTab />}
      {tab === "plan" && <PlanTab />}
    </Shell>
  );
}

const money = (n: number, ccy: string) => fmt(ccy, n, 2);

async function StoreTab() {
  const shop = await getShop();
  const { config } = await loadConfig(shop);
  const today = localDate(new Date(), shop.timezone);
  const { data: taxCheck } = await db().from("orders").select("tax_amount").eq("shop_id", shop.id)
    .gte("local_date", addDays(today, -60)).limit(500);
  const recent = taxCheck ?? [];
  const noTax = recent.length > 0 && recent.every((o) => Number(o.tax_amount) === 0);
  return (
    <form action={saveStore} className="card form">
      <h2>Store</h2>
      <div className="grid3">
        <label>Store name<input name="name" defaultValue={shop.name} /></label>
        <label>Country (2-letter code)<input name="country" defaultValue={shop.country} maxLength={2} pattern="[A-Za-z]{2}" required /></label>
        <label>Store currency<input name="currency" defaultValue={shop.currency} maxLength={3} pattern="[A-Za-z]{3}" required /></label>
        <label>Time zone<input name="timezone" defaultValue={shop.timezone} placeholder="Africa/Johannesburg" /></label>
      </div>

      <h2>Tax</h2>
      <label>How should tax be removed from revenue?
        <select name="tax_mode" defaultValue={shop.tax_mode}>
          <option value="rate">At my VAT rate below (prices include VAT)</option>
          <option value="shopify">Use the tax Shopify recorded on each order (any country)</option>
        </select>
      </label>
      <p className="hint">
        Use <b>Shopify&apos;s recorded tax</b> when Shopify calculates tax at checkout. This suits US and Canadian
        sales tax, and VAT stores where Shopify charges VAT. Use <b>my VAT rate</b> when your prices include VAT but Shopify isn&apos;t set to charge it.
      </p>
      {noTax && shop.tax_mode === "shopify" && (
        <div className="alert">Shopify recorded no tax on your orders in the last 60 days, so this setting removes no tax at all. Switch to &quot;At my VAT rate&quot; unless your sales really are tax-free.</div>
      )}
      {noTax && shop.tax_mode === "rate" && (
        <p className="hint">Shopify recorded no tax on your recent orders, so &quot;At my VAT rate&quot; is the right choice for this store.</p>
      )}
      <div className="grid3">
        <label className="check"><input type="checkbox" name="vat_registered" defaultChecked={shop.vat_registered} /> Registered for VAT / GST (can claim back VAT on costs)</label>
        <label>VAT / GST rate (%)<input name="vat_rate" type="number" step="0.01" min="0" max="50" defaultValue={+(shop.vat_rate * 100).toFixed(2)} /></label>
        <label className="check"><input type="checkbox" name="prices_include_vat" defaultChecked={shop.prices_include_vat} /> My prices include VAT</label>
        <label className="check"><input type="checkbox" name="ad_spend_includes_vat" defaultChecked={config.adSpendIncludesVat} /> Ad platforms charge me VAT inside the spend figure</label>
      </div>
      <button type="submit">Save store &amp; tax</button>
    </form>
  );
}

async function FeesTab() {
  const shop = await getShop();
  const { rules, config } = await loadConfig(shop);
  const { data } = await db().from("payment_fee_rules").select("*").eq("shop_id", shop.id).order("gateway_match");
  const today = localDate(new Date(), shop.timezone);
  const { data: seen } = await db().from("orders").select("gateway, actual_payment_fee").eq("shop_id", shop.id)
    .gte("local_date", addDays(today, -90)).limit(5000);
  const gateways = new Map<string, { orders: number; actual: number }>();
  for (const o of seen ?? []) {
    if (!o.gateway) continue;
    const g = gateways.get(o.gateway) ?? { orders: 0, actual: 0 };
    g.orders++;
    if (o.actual_payment_fee != null) g.actual++;
    gateways.set(o.gateway, g);
  }
  return (
    <>
      <div className="card">
        <h2>Payment methods on your orders (last 90 days)</h2>
        <table>
          <thead><tr><th>Payment method</th><th>Orders</th><th>Fee source</th></tr></thead>
          <tbody>
            {[...gateways.entries()].sort((a, b) => b[1].orders - a[1].orders).map(([g, v]) => {
              const rule = findFeeRule(g, rules);
              return (
                <tr key={g}>
                  <td>{g}</td>
                  <td>{v.orders}</td>
                  <td>{v.actual === v.orders ? <span className="badge ok">Actual fees from Shopify</span>
                    : rule ? `Rule "${rule.gatewayMatch}"`
                    : <span className="badge bad">No rule: counted as zero</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">Shopify Payments reports its real fee on each order, and Margewise uses that automatically. Other gateways need a rule below. A rule matches when a payment method&apos;s name starts with it, and the longest match wins.</p>
      </div>

      <div className="card">
        <h2>Fee rules</h2>
        <div className="gt fees"><div className="gh"><span>Name starts with</span><span>% of order</span><span>Fixed fee</span><span>Minimum</span><span>Maximum</span><span>Note</span><span></span></div>
            {(data ?? []).map((r) => (
              <div key={r.id}>
                  <form action={saveFeeRule} className="rowform">
                    <input type="hidden" name="id" value={r.id} />
                    <input name="gateway_match" defaultValue={r.gateway_match} required />
                    <input name="pct" type="number" step="0.001" defaultValue={+(Number(r.pct) * 100).toFixed(3)} />
                    <input name="fixed_fee" type="number" step="0.01" defaultValue={Number(r.fixed_fee)} />
                    <input name="min_fee" type="number" step="0.01" defaultValue={Number(r.min_fee)} />
                    <input name="max_fee" type="number" step="0.01" defaultValue={r.max_fee ?? ""} placeholder="none" />
                    <input name="note" defaultValue={r.note ?? ""} />
                    <button type="submit">Save</button>
                    <button type="submit" formAction={deleteFeeRule} className="ghost">Delete</button>
                  </form>
                </div>
            ))}
            <div>
                <form action={saveFeeRule} className="rowform">
                  <input name="gateway_match" placeholder="e.g. PayPal" required />
                  <input name="pct" type="number" step="0.001" placeholder="2.9" />
                  <input name="fixed_fee" type="number" step="0.01" placeholder="0.30" />
                  <input name="min_fee" type="number" step="0.01" placeholder="0" />
                  <input name="max_fee" type="number" step="0.01" placeholder="none" />
                  <input name="note" placeholder="Where the rate comes from" />
                  <button type="submit">Add rule</button>
                </form>
              </div>
          </div>
        <p className="hint">Amounts are in {shop.currency}. Enter the % as a number, e.g. 2.95 for 2.95%. Leave Maximum empty when there&apos;s no cap.</p>
      </div>

      <form action={applyFeePreset} className="card form">
        <h2>Add standard rates for a region</h2>
        <p className="hint">This adds the published rates of common gateways you don&apos;t have a rule for yet. It never changes your existing rules. Always check them against your own contract.</p>
        <div className="rowform upload">
          <select name="preset" defaultValue={FEE_PRESETS.find((p) => p.currency === shop.currency)?.key ?? "us"}>
            {FEE_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.rules.length} rates)</option>)}
          </select>
          <button type="submit">Add rates</button>
        </div>
        <ul className="hint">
          {FEE_PRESETS.filter((p) => p.contractOnly.length).map((p) => (
            <li key={p.key}><b>{p.name}:</b> {p.contractOnly.join(", ")} set rates per merchant, so add your contract rate by hand.</li>
          ))}
        </ul>
      </form>

      <form action={saveTxnFee} className="card form">
        <h2>Shopify transaction fee</h2>
        <p className="hint">
          Shopify charges an extra fee on orders that aren&apos;t paid through Shopify Payments (Shop Pay included) or a manual method. In the US, Canada and EU it&apos;s
          2% on Basic, 1% on Grow, 0.6% on Advanced and 0.2% on Plus. Shopify bills it in total, so Margewise can&apos;t read it per order. Check
          <b> Settings → Billing → Transaction fees</b> in Shopify, and enter 0 if you don&apos;t pay it.{shop.country === "ZA" && <> Shopify Payments isn&apos;t available in South Africa, so check your bill to see whether it applies.</>}
        </p>
        <div className="rowform upload">
          <label>% of order total<input name="shopify_txn_fee_pct" type="number" step="0.01" min="0" max="5" defaultValue={+((config.shopifyTxnFeePct ?? 0) * 100).toFixed(2)} /></label>
          <button type="submit">Save</button>
        </div>
      </form>
    </>
  );
}

async function ShippingTab() {
  const shop = await getShop();
  const { config } = await loadConfig(shop);
  const { data: rules } = await db().from("courier_rules").select("*").eq("shop_id", shop.id).order("zone");
  const f = (k: keyof typeof config) => Number(config[k] ?? 0);
  return (
    <>
      <form action={saveShipping} className="card form">
        <h2>Per order</h2>
        <div className="grid3">
          <label>Packaging per order<input name="packaging_per_order" type="number" step="0.01" defaultValue={f("packagingPerOrder")} /></label>
          <label>Fulfilment / picking per order<input name="fulfilment_per_order" type="number" step="0.01" defaultValue={f("fulfilmentPerOrder")} /></label>
          <label>Handling per returned order<input name="return_handling_per_order" type="number" step="0.01" defaultValue={f("returnHandlingPerOrder")} /></label>
        </div>
        <h2>Default courier cost</h2>
        <p className="hint">Used when no zone rule below matches the order&apos;s destination.</p>
        <div className="grid3">
          <label>Standard parcel<input name="courier_standard" type="number" step="0.01" defaultValue={f("courierStandard")} /></label>
          <label>Bulky parcel<input name="courier_bulky" type="number" step="0.01" defaultValue={f("courierBulky")} /></label>
          <span />
          <label>Return: standard<input name="courier_return_standard" type="number" step="0.01" defaultValue={f("courierReturnStandard")} /></label>
          <label>Return: bulky<input name="courier_return_bulky" type="number" step="0.01" defaultValue={f("courierReturnBulky")} /></label>
        </div>
        <button type="submit">Save shipping</button>
      </form>

      <div className="card">
        <h2>Courier cost by destination</h2>
        <p className="hint">Zone is <b>domestic</b> (same country as the store: {shop.country}), <b>international</b>, or a 2-letter country code such as US or GB. An exact country beats a zone.</p>
        <div className="gt courier"><div className="gh"><span>Zone</span><span>Parcel</span><span>Cost</span><span>Return cost</span><span>Courier</span><span></span></div>
            {(rules ?? []).map((r) => (
              <div key={r.id}>
                  <form action={saveCourierRule} className="rowform">
                    <input name="zone" defaultValue={r.zone} required />
                    <select name="parcel_size" defaultValue={r.parcel_size}><option value="standard">Standard</option><option value="bulky">Bulky</option></select>
                    <input name="cost" type="number" step="0.01" defaultValue={Number(r.cost)} />
                    <input name="return_cost" type="number" step="0.01" defaultValue={Number(r.return_cost)} />
                    <input name="courier" defaultValue={r.courier ?? ""} />
                    <button type="submit">Save</button>
                    <input type="hidden" name="id" value={r.id} />
                    <button type="submit" formAction={deleteCourierRule} className="ghost">Delete</button>
                  </form>
                </div>
            ))}
            <div>
                <form action={saveCourierRule} className="rowform">
                  <input name="zone" placeholder="domestic / international / US" required />
                  <select name="parcel_size"><option value="standard">Standard</option><option value="bulky">Bulky</option></select>
                  <input name="cost" type="number" step="0.01" placeholder="Cost" />
                  <input name="return_cost" type="number" step="0.01" placeholder="Return cost" />
                  <input name="courier" placeholder="e.g. FedEx" />
                  <button type="submit">Add rule</button>
                </form>
              </div>
      </div>
      </div>

      <form action={importCourierCsv} className="card form">
        <h2>Upload a courier invoice (actual cost per order)</h2>
        <p className="hint">
          This works with any courier. Export your invoice or statement as a CSV with an <b>order number</b> column (order, reference or order_number)
          and a <b>cost</b> column (cost, amount or total). Margewise matches each line to the Shopify order and uses that cost instead of the rates above.
          If an order has several lines, for example two parcels, they&apos;re added together. Amounts are ex VAT, in {shop.currency}.
        </p>
        <div className="rowform upload"><input type="file" name="file" accept=".csv,text/csv" required /><button type="submit">Upload invoice</button></div>
      </form>
    </>
  );
}

async function ProductsTab({ q }: { q?: string }) {
  const shop = await getShop();
  const { bulky, costOverrides } = await loadConfig(shop);
  const today = localDate(new Date(), shop.timezone);
  const { data: lines } = await db().from("order_lines")
    .select("sku, title, quantity, unit_cost, orders!inner(local_date)")
    .eq("shop_id", shop.id).gte("orders.local_date", addDays(today, -120)).limit(10000);
  const bySku = new Map<string, { title: string; units: number; shopifyCost: number | null }>();
  for (const l of lines ?? []) {
    if (!l.sku) continue;
    const r = bySku.get(l.sku) ?? { title: l.title, units: 0, shopifyCost: null };
    r.units += l.quantity;
    if (l.unit_cost != null) r.shopifyCost = Number(l.unit_cost);
    bySku.set(l.sku, r);
  }
  const needle = (q ?? "").toLowerCase();
  const rows = [...bySku.entries()]
    .filter(([sku, r]) => !needle || sku.toLowerCase().includes(needle) || r.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(a[1].shopifyCost != null || costOverrides.has(a[0])) - Number(b[1].shopifyCost != null || costOverrides.has(b[0])) || b[1].units - a[1].units);
  const missing = rows.filter(([sku, r]) => r.shopifyCost == null && !costOverrides.has(sku)).length;
  return (
    <>
    <form action={importCostFile} className="card form">
      <h2>Update costs in bulk</h2>
      <p className="hint">
        Download the template: it lists every product you&apos;ve sold in the last 12 months on Shopify{" "}
        and your connected marketplaces, with products missing a cost first. Fill in <b>Your cost</b> per unit ({shop.currency}, ex VAT), and
        optionally <b>Parcel size</b> (Standard or Bulky), then upload it as Excel or CSV. A blank cell leaves that product as it is; type{" "}
        <b>clear</b> to remove your cost and use Shopify&apos;s again.
      </p>
      <div className="rowform upload">
        <a className="btn ghost" href="/api/export/costs?format=xlsx" download>⬇ Template (Excel)</a>
        <a className="btn ghost" href="/api/export/costs?format=csv" download>⬇ Template (CSV)</a>
      </div>
      <div className="rowform upload">
        <input type="file" name="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
        <button type="submit">Upload costs</button>
      </div>
    </form>
    <div className="card">
      <h2>Products sold in the last 120 days</h2>
      <form method="get" className="search">
        <input type="hidden" name="tab" value="products" />
        <input name="q" defaultValue={q ?? ""} placeholder="Search SKU or product" />
        <button type="submit">Search</button>
      </form>
      {missing > 0 && <div className="alert">{missing} product{missing > 1 ? "s have" : " has"} no cost. These are listed first.</div>}
      <p className="hint">Margewise uses the cost per item from Shopify (Products → variant → Cost per item). Type your own cost for any product to use instead, for example when it isn&apos;t in Shopify or is out of date. Amounts are ex VAT, in {shop.currency}.</p>
      <div className="gt products"><div className="gh"><span>SKU / product</span><span>Units</span><span>Shopify cost</span><span>Override cost</span><span>Parcel</span><span></span></div>
          {rows.map(([sku, r]) => (
            <div key={sku}>
                <form action={saveProduct} className="rowform products">
                  <input type="hidden" name="sku" value={sku} />
                  <input type="hidden" name="back" value={`/settings?tab=products${q ? `&q=${encodeURIComponent(q)}` : ""}`} />
                  <span className="sku"><b>{sku}</b><br /><small>{r.title}</small></span>
                  <span>{r.units}</span>
                  <span>{r.shopifyCost != null ? money(r.shopifyCost, shop.currency) : <span className="badge bad">Missing</span>}</span>
                  <input name="cost_override" type="number" step="0.01" defaultValue={costOverrides.get(sku) ?? ""} placeholder="–" />
                  <select name="parcel_size" defaultValue={bulky.has(sku) ? "bulky" : "standard"}><option value="standard">Standard</option><option value="bulky">Bulky</option></select>
                  <button type="submit">Save</button>
                </form>
              </div>
          ))}
      </div>
    </div>
    </>
  );
}

async function AdsTab() {
  const shop = await getShop();
  const today = localDate(new Date(), shop.timezone);
  const [{ data: runs }, { data: uploaded }] = await Promise.all([
    db().from("sync_runs").select("kind, status, finished_at, detail").eq("shop_id", shop.id).order("started_at", { ascending: false }).limit(60),
    db().from("ad_spend_daily").select("platform, date, spend").eq("shop_id", shop.id).eq("account_id", "csv").gte("date", addDays(today, -400)).limit(20000),
  ]);
  const lastRun = new Map<string, { status: string; finished_at: string | null; detail: string | null }>();
  for (const r of runs ?? []) if (!lastRun.has(r.kind)) lastRun.set(r.kind, r);
  const months = new Map<string, { platform: string; month: string; spend: number; days: Set<string> }>();
  for (const u of uploaded ?? []) {
    const k = `${u.platform}|${u.date.slice(0, 7)}`;
    const m = months.get(k) ?? { platform: u.platform, month: u.date.slice(0, 7), spend: 0, days: new Set<string>() };
    m.spend += Number(u.spend);
    m.days.add(u.date);
    months.set(k, m);
  }
  const [meta, google, tiktok, pinterest, snapchat, microsoft] = shop.is_owner === false
    ? await Promise.all(["meta", "google", "tiktok", "pinterest", "snapchat", "microsoft"].map((p) => getConnection(shop.id, p)))
    : [null, null, null, null, null, null];
  const conns = { meta, google, tiktok, pinterest, snapchat, microsoft } as Record<string, typeof meta>;
  const connected = (p: string) => (conns[p]?.account_ids.length ?? 0) > 0;
  const signedInOnly = (p: string) => shop.is_owner === false && !!conns[p] && !connected(p);
  return (
    <>
      {shop.is_owner === false && (
        <>
          <ConnectCard platform="meta" title="Meta (Facebook &amp; Instagram)" conn={meta} timezone={shop.timezone}
            available={metaConnectAvailable()} loginUrl={metaLoginUrl(shop.id)} who="Facebook profile"
            intro={<>Sign in with the Facebook profile that manages your ads. Margewise asks for <b>read-only</b> access: it reads daily spend and
              conversion value per campaign and never changes your ads. The sign-in opens in a new tab; when Facebook says you&apos;re
              connected, click <b>Got it</b> to come back here.</>}
            expiryNote="Facebook sign-ins last about 60 days" />
          <ConnectCard platform="google" title="Google Ads" conn={google} timezone={shop.timezone}
            available={googleConnectAvailable()} loginUrl={googleLoginUrl(shop.id)} who="Google account"
            intro={<>Sign in with the Google account that manages your Google Ads. Margewise only reads reports: daily spend and conversion
              value per campaign. It never creates or changes campaigns, bids or budgets. The sign-in opens in a new tab.</>} />
          <ConnectCard platform="tiktok" title="TikTok Ads" conn={tiktok} timezone={shop.timezone}
            available={tiktokConnectAvailable()} loginUrl={tiktokLoginUrl(shop.id)} who="TikTok account"
            intro={<>Sign in with the TikTok account that manages your TikTok Ads and tick the ad accounts to share. Margewise only reads
              account details and reports: daily spend and conversion value per campaign. It never creates or changes ads. The sign-in opens in a new tab.</>} />
          <ConnectCard platform="pinterest" title="Pinterest Ads" conn={pinterest} timezone={shop.timezone}
            available={pinterestConnectAvailable()} loginUrl={pinterestLoginUrl(shop.id)} who="Pinterest account"
            intro={<>Sign in with the Pinterest business account that runs your ads. Margewise asks for <b>read-only</b> access to your ad
              accounts and reads daily spend and checkout value per campaign. Pinterest reports days in UTC. The sign-in opens in a new tab.</>} />
          <ConnectCard platform="snapchat" title="Snapchat Ads" conn={snapchat} timezone={shop.timezone}
            available={snapchatConnectAvailable()} loginUrl={snapchatLoginUrl(shop.id)} who="Snapchat account"
            intro={<>Sign in with the Snapchat account that manages your Snapchat Ads. Margewise reads daily spend and purchase value per
              campaign from your ad accounts, and never creates or changes ads. The sign-in opens in a new tab.</>} />
          <ConnectCard platform="microsoft" title="Microsoft Ads (Bing)" conn={microsoft} timezone={shop.timezone}
            available={microsoftConnectAvailable()} loginUrl={microsoftLoginUrl(shop.id)} who="Microsoft account"
            intro={<>Sign in with the Microsoft account that manages your Microsoft Advertising and choose the ad accounts for this store.
              Margewise only reads reports: daily spend and conversion revenue per campaign. It never creates or changes campaigns,
              bids or budgets. The sign-in opens in a new tab. If you log in to Microsoft Advertising with Google, first invite a Microsoft
              account (such as your work email) as a Super admin under Settings → Manage access in Microsoft Advertising, and sign in with that.</>} />
        </>
      )}
      <div className="card">
        <h2>Ad platforms</h2>
        <p className="hint">Connected platforms sync every night and re-check the last 3 days. Spend billed in another currency is converted at that day&apos;s European Central Bank rate.</p>
        <table>
          <thead><tr><th>Platform</th><th>How</th><th>Status</th><th>Last sync</th></tr></thead>
          <tbody>
            {PLATFORMS.map((p) => {
              const run = lastRun.get(p.key);
              // Connections set up in the environment belong to the owner store only.
              const on = p.kind === "connector" && (shop.is_owner !== false ? isConfigured(p) : connected(p.key));
              return (
                <tr key={p.key}>
                  <td>{p.name}</td>
                  <td>{p.kind === "connector" ? "Automatic" : "CSV or manual"}</td>
                  <td>{p.kind === "upload" ? <span className="hint">{p.note}</span>
                    : on ? (run?.status === "error" ? <span className="badge bad">Error</span> : <span className="badge ok">Connected</span>)
                    : signedInOnly(p.key) ? <span className="badge">Choose an account</span>
                    : <span className="badge">Not connected</span>}</td>
                  <td>{p.kind === "connector" && run?.finished_at ? new Date(run.finished_at).toLocaleString("en-ZA", { timeZone: shop.timezone }) : "–"}
                    {p.kind === "connector" && run?.status === "error" && <div className="hint">{run.detail?.slice(0, 160)}</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <form action={importSpendCsv} className="card form">
        <h2>Upload ad spend (CSV)</h2>
        <p className="hint">
          Use this for any platform without a connector, such as Microsoft, X, Reddit, Amazon or affiliates. Needed columns: <b>date</b> and <b>spend</b>. Optional: <b>platform</b>, <b>campaign</b>,
          <b> conversion_value</b> (or revenue) and <b>currency</b>. Uploading the same day and campaign again replaces it, so re-uploading a month is safe. Don&apos;t upload spend for
          a platform that&apos;s also connected, or it will be counted twice.
        </p>
        <div className="rowform upload"><input type="file" name="file" accept=".csv,text/csv" required /><button type="submit">Upload spend</button></div>
      </form>

      <form action={addManualSpend} className="card form">
        <h2>Add spend manually</h2>
        <div className="grid3">
          <label>Date<input type="date" name="date" defaultValue={addDays(today, -1)} max={today} required /></label>
          <label>Platform<input name="platform" list="platforms" placeholder="e.g. influencer" required /></label>
          <label>Campaign / description<input name="campaign" placeholder="e.g. @fitcoach reel" /></label>
          <label>Spend<input name="spend" type="number" step="0.01" required /></label>
          <label>Currency<input name="currency" defaultValue={shop.currency} maxLength={3} /></label>
          <label>Sales it brought in (optional)<input name="conversion_value" type="number" step="0.01" /></label>
        </div>
        <datalist id="platforms">{PLATFORMS.filter((p) => p.kind === "upload").map((p) => <option key={p.key} value={p.key} />)}</datalist>
        <button type="submit">Add spend</button>
      </form>

      {months.size > 0 && (
        <div className="card">
          <h2>Uploaded and manual spend</h2>
          <table>
            <thead><tr><th>Platform</th><th>Month</th><th>Days</th><th>Spend ({shop.currency})</th><th></th></tr></thead>
            <tbody>
              {[...months.values()].sort((a, b) => b.month.localeCompare(a.month) || a.platform.localeCompare(b.platform)).map((m) => (
                <tr key={`${m.platform}${m.month}`}>
                  <td>{platformName(m.platform)}</td><td>{m.month}</td><td>{m.days.size}</td><td>{money(m.spend, shop.currency)}</td>
                  <td>
                    <form action={deleteUploadedSpend}>
                      <input type="hidden" name="platform" value={m.platform} /><input type="hidden" name="month" value={m.month} />
                      <button type="submit" className="ghost">Delete month</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

async function AccountingTab() {
  const shop = await getShop();
  const plan = planOf(shop);
  if (!plan.accounting) {
    return (
      <div className="card">
        <h2>Accounting software</h2>
        <p className="hint">Use your real overheads from Xero, QuickBooks or Zoho Books in your P&amp;L, and your bank balance and unpaid bills in your cash flow forecast. Available on the Growth plan and above.</p>
        <UpgradeLink shop={shop}>Upgrade to Growth</UpgradeLink>
      </div>
    );
  }
  const { data: c } = await db().from("accounting_connections").select("*").eq("shop_id", shop.id).maybeSingle();
  const { data: openItems } = c?.tenant_id
    ? await db().from("accounting_open_items").select("type, due_date, amount_due").eq("shop_id", shop.id).limit(5000)
    : { data: [] as { type: string; due_date: string | null; amount_due: number }[] };
  const todayYmd = new Date().toISOString().slice(0, 10);
  const sumOpen = (t: string) => (openItems ?? []).filter((o) => o.type === t).reduce((a, o) => a + Number(o.amount_due), 0);
  const countOpen = (t: string) => (openItems ?? []).filter((o) => o.type === t).length;
  const overdueOpen = (t: string) => (openItems ?? []).filter((o) => o.type === t && o.due_date && o.due_date < todayYmd).length;
  const B = (n: number) => fmt(shop.currency, n);
  const when = (d: string | null) => d ? new Date(d).toLocaleString("en-ZA", { timeZone: shop.timezone }) : "Not yet";
  const M = (n: number) => fmt(shop.currency, n);
  const accounts = (c?.accounts ?? []) as AccountingAccount[];
  const mapping = (c?.mapping ?? {}) as Record<string, string>;
  const label = (k: string) => k === "skip" ? "Leave out" : k[0].toUpperCase() + k.slice(1);
  const provider = c?.provider as Provider | undefined;
  const name = provider ? PROVIDER_NAME[provider] : "";
  const qbUrl = quickbooksConnectAvailable() ? await quickbooksLoginUrl(shop.id) : "";
  const loginUrl = (p: Provider) => p === "xero" ? xeroLoginUrl(shop.id) : p === "zoho" ? zohoLoginUrl(shop.id) : qbUrl;
  const options = ([["xero", xeroConnectAvailable()], ["quickbooks", quickbooksConnectAvailable()], ["zoho", zohoConnectAvailable()]] as [Provider, boolean][]).filter(([, ok]) => ok);
  return (
    <>
      <div className="card">
        <h2>{provider ? name : "Accounting software"}</h2>
        <p className="hint">
          Margewise reads your books in Xero, QuickBooks Online or Zoho Books: your operating expenses by month, your bank balance and your unpaid bills and
          invoices. Your overheads then come from your real books instead of typed-in fixed costs, and the cash flow forecast starts from your
          actual bank balance. Margewise never changes anything in your books.
        </p>
        {!c ? (
          options.length
            ? <div className="rowform">{options.map(([p]) => <a key={p} className="btn" href={loginUrl(p)} target="_blank" rel="noopener">Connect {PROVIDER_NAME[p]}</a>)}</div>
            : <p className="hint">The accounting connection is being set up.</p>
        ) : !c.tenant_id && !(c.tenants as unknown[]).length ? (
          <>
            <p className="hint">You&apos;re signed in to {name}, but this login has no organisation in it yet. Create one in {name} (a free trial works), then click Reconnect.</p>
            <div className="rowform">
              <a className="btn" href={loginUrl(provider!)} target="_blank" rel="noopener">Reconnect</a>
              <form action={disconnectAccounting}><button type="submit" className="ghost">Disconnect</button></form>
            </div>
          </>
        ) : !c.tenant_id ? (
          <form action={chooseAccountingOrg} className="rowform">
            <label>Organisation for this store
              <select name="tenant">{(c.tenants as { id: string; name: string }[]).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </label>
            <button type="submit">Use this organisation</button>
          </form>
        ) : (
          <>
            <p className="hint">
              <b>{c.tenant_name}</b> · last sync {when(c.last_sync_at)}
              {c.last_error && <> · {String(c.last_error).slice(0, 160)}</>}
            </p>
            <section className="kpis three">
              <Kpi hero label="Bank balance" value={c.bank_balance != null ? B(Number(c.bank_balance)) : "–"} sub={c.bank_as_of ? `All bank accounts, ${c.bank_as_of}` : "After the first sync"} />
              <Kpi label="Customers owe you" value={B(sumOpen("ACCREC"))} sub={`${countOpen("ACCREC")} unpaid invoices · ${overdueOpen("ACCREC")} overdue`} />
              <Kpi label="You owe suppliers" value={B(sumOpen("ACCPAY"))} sub={`${countOpen("ACCPAY")} unpaid bills · ${overdueOpen("ACCPAY")} overdue`} />
            </section>
            {c.fx_note && <p className="hint">{c.fx_note}</p>}
            <p className="hint">These feed your <a href="/forecast">cash flow forecast</a>: it starts from this bank balance, with invoices and bills placed by due date.</p>
            <div className="rowform">
              <form action={syncAccountingNow}><button type="submit" className="ghost">Sync now</button></form>
              <a className="btn ghost" href={loginUrl(provider!)} target="_blank" rel="noopener">Reconnect</a>
              <form action={disconnectAccounting}><button type="submit" className="ghost">Disconnect</button></form>
            </div>
          </>
        )}
      </div>
      {c?.tenant_id && (
        <form action={saveAccountingMapping} className="card form">
          <h2>Overheads from {name}</h2>
          <p className="hint">
            Each operating expense account from your last 12 months, and where it goes in Margewise. Accounts Margewise already counts from your
            store, marketplaces and ad platforms (advertising, payment and marketplace fees, shipping, cost of sales) are left out, so nothing is
            counted twice; change any you disagree with. Finished months use the actual figures from your books; this month and the months ahead use last
            month&apos;s, because rent and salaries often post at month end.
          </p>
          <label className="check"><input type="checkbox" name="use_for_fixed" defaultChecked={c.use_for_fixed} /> Use {name} for my fixed costs (the fixed costs typed in under Settings → Fixed costs are then left out)</label>
          {accounts.length === 0 ? <p className="hint">No operating expenses found yet. Press Sync now once the first sync has finished.</p> : (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Account</th><th>Last 12 months</th><th>Counts as</th></tr></thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.id}>
                      <td>{a.code ? `${a.code} · ` : ""}{a.name}</td>
                      <td>{M(a.total12m)}</td>
                      <td>
                        <select name={`map_${a.id}`} defaultValue={mapping[a.id] ?? "other"} aria-label={`Category for ${a.name}`}>
                          {ACCOUNTING_CATEGORIES.map((k) => <option key={k} value={k}>{label(k)}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="submit">Save</button>
        </form>
      )}
    </>
  );
}

async function MarketplacesTab() {
  const shop = await getShop();
  const plan = planOf(shop);
  if (!plan.marketplaces) {
    return (
      <div className="card">
        <h2>Amazon</h2>
        <p className="hint">See your Amazon sales, fees and profit next to your Shopify store. Marketplace connections are part of the Growth plan and above.</p>
        <UpgradeLink shop={shop}>Upgrade to Growth</UpgradeLink>
      </div>
    );
  }
  const conns = await amazonConnections(shop.id);
  const { data: tk } = await db().from("takealot_connections").select("seller_name, connected_at, last_sync_at, last_error").eq("shop_id", shop.id).maybeSingle();
  const { data: nn } = await db().from("noon_connections").select("account_name, connected_at, last_sync_at, last_error, synced_through, pending").eq("shop_id", shop.id).maybeSingle();
  const { data: adsConns } = await db().from("amazon_ads_connections").select("id, region, profiles, profile_ids, last_sync_at, last_error").eq("shop_id", shop.id).order("connected_at");
  const state = makeState(shop.id, 60 * 60);
  const marketOptions = (["na", "eu", "fe"] as const).map((r) => (
    <optgroup key={r} label={REGION_NAMES[r]}>
      {MARKETPLACES.filter((m) => m.region === r).map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
    </optgroup>
  ));
  const when = (d: string | null) => d ? new Date(d).toLocaleString("en-ZA", { timeZone: shop.timezone }) : "Not yet";
  return (
    <>
      <div className="card form">
        <h2>Amazon</h2>
        <p className="hint">
          Connect each Amazon seller account you run. Margewise asks for <b>read-only</b> access to orders, fees, refunds, settlements and
          inventory, so it can show true profit per product and marketplace. It never changes listings, prices or stock, and doesn&apos;t
          read buyer names or addresses. One connection covers every marketplace in a region; if you sell in more than one region (for example
          the US and the UAE), connect each one. Amazon orders count toward your plan&apos;s monthly order limit, the same as Shopify orders.
        </p>
        {amazonConnectAvailable() ? (
          <form action="/api/oauth/amazon/start" method="get" target="_blank" className="rowform">
            <input type="hidden" name="state" value={state} />
            <label>Marketplace you sign in to
              <select name="market" defaultValue="US">{marketOptions}</select>
            </label>
            <button type="submit">Connect Amazon</button>
          </form>
        ) : <p className="hint">The Amazon connection is being set up.</p>}
        <p className="hint">Seller Central opens in a new tab. Sign in, confirm access for Margewise, then come back here and refresh.</p>
      </div>
      {conns.length > 0 && (
        <div className="card">
          <h2>Connected Amazon accounts</h2>
          <table>
            <thead><tr><th>Account</th><th>Region</th><th>Marketplaces</th><th>Last sync</th><th></th></tr></thead>
            <tbody>
              {conns.map((c) => (
                <tr key={c.id}>
                  <td>{c.store_name ?? c.selling_partner_id}<div className="hint">{c.selling_partner_id}</div></td>
                  <td>{REGION_NAMES[c.region]}</td>
                  <td>{c.marketplaces.map((m) => m.name).join(", ") || "–"}</td>
                  <td>{when(c.last_sync_at)}{c.last_error && <div className="hint">{c.last_error.slice(0, 160)}</div>}</td>
                  <td>
                    <form action={syncAmazonNow}>
                      <input type="hidden" name="connection" value={c.id} />
                      <button type="submit" className="ghost">Sync now</button>
                    </form>
                    <form action={disconnectAmazon}>
                      <input type="hidden" name="connection" value={c.id} />
                      <button type="submit" className="ghost">Disconnect</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card form">
        <h2>Takealot</h2>
        <p className="hint">
          See your Takealot sales, success and fulfilment fees, storage and other account fees, and ad credit next to your store. Margewise only reads
          your data: it never changes offers, prices or stock.
        </p>
        {tk ? (
          <>
            <p className="hint"><b>{tk.seller_name ?? "Takealot account"}</b> · connected {when(tk.connected_at)} · last sync {when(tk.last_sync_at)}{tk.last_error ? ` · ${tk.last_error.slice(0, 160)}` : ""}</p>
            <div className="rowform">
              <form action={syncTakealotNow}><button type="submit" className="ghost">Sync now</button></form>
              <form action={disconnectTakealot}><button type="submit" className="ghost">Disconnect</button></form>
            </div>
          </>
        ) : (
          <form action={connectTakealotKey}>
            <p className="hint">
              In the Takealot Seller Portal, go to <b>Settings → API Access</b> and create an API key, then paste it here. Takealot allows only one
              active key per seller account: if another tool already uses your key, creating a new one switches that tool off, so copy the existing
              key instead if you have it. <a href="https://margewise.io/help/takealot" target="_blank" rel="noopener">Step-by-step guide →</a>
            </p>
            <div className="rowform">
              <input name="api_key" type="password" autoComplete="off" placeholder="Takealot API key" required aria-label="Takealot API key" />
              <button type="submit">Connect Takealot</button>
            </div>
          </form>
        )}
      </div>
      <div className="card form">
        <h2>Noon</h2>
        <p className="hint">
          See your Noon sales in the UAE, Saudi Arabia and Egypt, with referral and fulfilment fees, statement fees and ad fees, next to your store and
          converted into {shop.currency}. Margewise only reads your reports: it never changes listings, prices or stock.
        </p>
        {nn ? (
          <>
            <p className="hint">
              <b>{nn.account_name ?? "Noon account"}</b> · connected {when(nn.connected_at)} · last sync {when(nn.last_sync_at)}
              {nn.synced_through ? ` · data up to ${nn.synced_through}` : " · first report loading"}
              {nn.pending ? " · Noon is preparing a report" : ""}
              {nn.last_error ? ` · ${String(nn.last_error).slice(0, 160)}` : ""}
            </p>
            <div className="rowform">
              <form action={syncNoonNow}><button type="submit" className="ghost">Sync now</button></form>
              <form action={disconnectNoon}><button type="submit" className="ghost">Disconnect</button></form>
            </div>
          </>
        ) : (
          <form action={connectNoonKey}>
            <p className="hint">
              At <b>access.noon.partners</b>, open <b>API Users</b> → <b>Add Service Account</b>, create a key with the <b>IP whitelist left empty</b>,
              download it as <b>JSON</b>, and give it the <b>Project Owner</b> role. Then upload the .json file here.{" "}
              <a href="https://margewise.io/help/noon" target="_blank" rel="noopener">Step-by-step guide →</a>
            </p>
            <div className="rowform">
              <input name="key_file" type="file" accept=".json,application/json" required aria-label="Noon key file (.json)" />
              <button type="submit">Connect Noon</button>
            </div>
          </form>
        )}
      </div>
      <div className="card form">
        <h2>Amazon Ads</h2>
        <p className="hint">
          Connect Amazon Ads to see exact daily ad spend, the sales Amazon credits to your ads and actual ACOS per campaign. Margewise asks for
          <b> read-only</b> reporting access and never creates or changes campaigns, bids or budgets. Without it, ad spend comes from Amazon&apos;s invoices.
        </p>
        {amazonAdsAvailable() || (amazonAdsAvailable(true) && (await isOwnerDashboard())) ? (
          <form action="/api/oauth/amazon-ads/start" method="get" target="_blank" className="rowform">
            <input type="hidden" name="state" value={state} />
            <label>Marketplace you advertise in<select name="market" defaultValue="US">{marketOptions}</select></label>
            <button type="submit">Connect Amazon Ads</button>
          </form>
        ) : <p className="hint">The Amazon Ads connection is waiting for Amazon&apos;s approval and will appear here soon.</p>}
        {(adsConns ?? []).map((c) => (
          <div key={c.id} className="adsconn">
            <p className="hint"><b>{REGION_NAMES[c.region as "na" | "eu" | "fe"]}</b> · last sync {when(c.last_sync_at)}{c.last_error ? ` · ${c.last_error.slice(0, 160)}` : ""}</p>
            {(c.profiles as AdsProfile[]).length === 0 ? <p className="hint">This Amazon login has no advertising accounts in this region.</p> : (
              <form action={chooseAdsProfiles}>
                <input type="hidden" name="connection" value={c.id} />
                <div className="checks">
                  {(c.profiles as AdsProfile[]).map((p) => (
                    <label key={p.id} className="check">
                      <input type="checkbox" name="profile" value={p.id} defaultChecked={(c.profile_ids as string[]).includes(p.id)} />
                      {p.name} <span className="hint">({p.country} · {p.currency}{p.type === "agency" ? " · agency" : ""})</span>
                    </label>
                  ))}
                </div>
                <button type="submit">Save accounts</button>
              </form>
            )}
            <div className="rowform">
              <form action={syncAmazonAdsNow}><input type="hidden" name="connection" value={c.id} /><button type="submit" className="ghost">Sync now</button></form>
              <form action={disconnectAmazonAds}><input type="hidden" name="connection" value={c.id} /><button type="submit" className="ghost">Disconnect</button></form>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

const PLAN_POINTS: Record<string, string[]> = {
  free: ["Up to 100 orders a month", "True profit dashboard", "Profit & loss, expenses, exports", "All ad platforms", "Amazon, Takealot and Noon marketplaces"],
  starter: ["Up to 500 orders a month", "Everything in Free", "Customer acquisition cost (CAC)", "Profit simulator", "14-day free trial"],
  growth: [
    "Up to 1,500 orders a month", "Everything in Starter", "13-week cash flow forecast", "Xero, QuickBooks or Zoho Books",
    "Customer cohorts, repeat rate and LTV", "Campaign profit vs break-even",
  ],
  scale: ["Up to 5,000 orders a month", "Everything in Growth", "Priority support"],
};

async function PlanTab() {
  const shop = await getShop();
  const today = localDate(new Date(), shop.timezone);
  const u = await usage(shop, today);
  const current = planOf(shop);
  if (current.key === "owner") {
    return (
      <>
        <div className="card"><h2>Plan</h2><p className="hint">This is the owner store: every feature, no order limit and no charge.</p></div>
        {(await isOwnerDashboard()) && <div className="card"><h2>Affiliate programme</h2><p className="hint">Affiliates, referred stores, commission due and payouts.</p><a className="btn" href="/affiliates">Open affiliates</a></div>}
      </>
    );
  }
  const referral = await referralFor(shop.myshopify_domain);
  return (
    <>
    <div className="card">
      <h2>Plan</h2>
      <p>
        You&apos;re on <b>{current.name}</b>{shop.plan_interval === "ANNUAL" ? " (billed yearly)" : ""}.
        {u.limit != null && <> {u.orders.toLocaleString("en-US")} of {u.limit.toLocaleString("en-US")} orders used this month.</>}
      </p>
      <div className="plans">
        {PUBLIC_PLANS.map((p) => (
          <div key={p.key} className={p.key === current.key ? "on" : ""}>
            <h3>{p.name}{p.key === current.key && <span className="badge ok" style={{ marginLeft: 8 }}>Current</span>}</h3>
            <div className="price">{p.monthly ? `$${p.monthly}` : "Free"}<small className="hint">{p.monthly ? " /month" : ""}</small></div>
            {p.annual && <div className="hint">or ${p.annual.toLocaleString("en-US")}/year (20% off)</div>}
            <ul>{PLAN_POINTS[p.key].map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ))}
      </div>
      <p className="hint">Orders count across your store and any connected marketplaces. More than {PLANS.scale.orderLimit!.toLocaleString("en-US")} orders a month? Email support@margewise.io about the Plus plan. Prices in US dollars, billed by Shopify with your store&apos;s other charges.</p>
      <UpgradeLink shop={shop}>Change plan</UpgradeLink>
    </div>
    <form action={saveReferralCode} className="card form">
      <h2>Referral code</h2>
      {referral ? (
        <p className="hint">Referred with code <b>{referral.code}</b>. Thanks for letting us know.</p>
      ) : (
        <>
          <p className="hint">Did someone recommend Margewise to you? Enter their referral code so they get the credit. It costs you nothing. Enter it before you choose a paid plan; it can only be saved once.</p>
          <label>Referral code<input name="code" placeholder="e.g. JOHN25" maxLength={30} autoComplete="off" /></label>
          <div><button type="submit">Save referral code</button></div>
        </>
      )}
    </form>
    </>
  );
}

function ConnectCard({ platform, title, conn, timezone, available, loginUrl, who, intro, expiryNote }: {
  platform: string; title: string; conn: Awaited<ReturnType<typeof getConnection>>; timezone: string; available: boolean;
  loginUrl: string; who: string; intro: React.ReactNode; expiryNote?: string;
}) {
  const name = title.replace(/ \(.*\)$/, "").replace("&amp;", "&");
  const expiresSoon = conn?.token_expires_at && Date.parse(conn.token_expires_at) - Date.now() < 7 * 864e5;
  const expiry = conn?.token_expires_at ? new Date(conn.token_expires_at).toLocaleDateString("en-GB", { timeZone: timezone, day: "numeric", month: "short", year: "numeric" }) : null;
  const hidden = <input type="hidden" name="platform" value={platform} />;
  return (
    <div className="card form">
      <h2 dangerouslySetInnerHTML={{ __html: title }} />
      {!conn ? (
        <>
          <p className="hint">{intro}</p>
          {available
            ? <a className="btn" href={loginUrl} target="_blank" rel="noopener">Connect {name}</a>
            : <p className="hint">{name} connection is being set up. Until then, upload {name} spend as CSV below.</p>}
        </>
      ) : (
        <>
          <p className="hint">
            Connected{conn.connected_as ? <> as <b>{conn.connected_as}</b></> : null}.
            {expiry && expiryNote && <> {expiryNote}; this one runs until <b>{expiry}</b>{expiresSoon ? ", so reconnect soon" : ""}.</>}
          </p>
          {conn.available_accounts.length === 0 ? (
            <p className="hint">This {who} has no ad accounts. Disconnect and sign in with the {who} that manages your ads.</p>
          ) : (
            <form action={chooseAdAccounts}>
              {hidden}
              <p className="hint">Choose the ad accounts that advertise this store:</p>
              <div className="checks">
                {conn.available_accounts.map((a) => (
                  <label key={a.id} className="check">
                    <input type="checkbox" name="account" value={a.id} defaultChecked={conn.account_ids.includes(a.id)} />
                    {a.name} <span className="hint">({a.id}{a.currency ? ` · ${a.currency}` : ""}{a.active ? "" : " · inactive"})</span>
                  </label>
                ))}
              </div>
              <button type="submit">Save and load spend</button>
            </form>
          )}
          <div className="rowform">
            {conn.account_ids.length > 0 && <form action={syncAdsNow}>{hidden}<button type="submit" className="secondary">Sync {name} now</button></form>}
            <a className="btn secondary" href={loginUrl} target="_blank" rel="noopener">Reconnect</a>
            <form action={disconnectAds}>{hidden}<button type="submit" className="danger">Disconnect</button></form>
          </div>
          <p className="hint">Disconnecting deletes the stored sign-in at once. Spend already loaded stays in your reports.</p>
        </>
      )}
    </div>
  );
}

async function EmailTab() {
  const shop = await getShop();
  const { data } = await db().from("email_reports").select("*").eq("shop_id", shop.id).maybeSingle();
  const on = Boolean(data?.enabled);
  const recipients: string[] = data?.recipients ?? [];
  return (
    <form action={saveDailyEmail} className="card form">
      <h2>Daily profit email</h2>
      <p className="hint">
        Every morning at about {String(SEND_HOUR).padStart(2, "0")}:00 ({shop.timezone}), get yesterday&apos;s net profit, revenue,
        costs, ad spend against break-even ROAS, your most profitable products and the month so far. Days with no orders and
        no ad spend are skipped.
      </p>
      <label className="check"><input type="checkbox" name="enabled" defaultChecked={on} /> Send the daily profit email</label>
      <label>Send to (up to {MAX_RECIPIENTS} addresses, separated by commas)
        <input name="recipients" defaultValue={recipients.join(", ")} placeholder="you@yourstore.com, partner@yourstore.com" />
      </label>
      {data?.last_sent_date && <p className="hint">Last sent for {data.last_sent_date}.</p>}
      {data?.last_error && on && <div className="alert">The last email didn&apos;t send: {data.last_error}</div>}
      <div className="exports">
        <button type="submit">Save daily email</button>
        <button type="submit" formAction={sendTestEmail} className="secondary">Send a test now</button>
      </div>
    </form>
  );
}
