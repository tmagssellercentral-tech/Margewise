import { notFound } from "next/navigation";
import { db, getShop, isOwnerDashboard } from "@/lib/db";
import { HOLD_DAYS, MIN_PAYOUT, affiliateReport, partnerApiConfigured } from "@/lib/affiliates";
import { localDate } from "@/lib/dates";
import { Shell } from "../shell";
import { addAffiliate, assignReferral, recordPayout, removeReferral, setAffiliateActive, syncSalesNow } from "./actions";

export const dynamic = "force-dynamic";

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function Affiliates({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await isOwnerDashboard())) notFound();
  const sp = await searchParams;
  const shop = await getShop();
  const today = localDate(new Date(), process.env.SHOP_TIMEZONE ?? "Africa/Johannesburg");
  const [report, sync, payouts] = await Promise.all([
    affiliateReport(today),
    db().from("partner_sync").select("*").eq("id", 1).maybeSingle(),
    db().from("affiliate_payouts").select("*").order("paid_on", { ascending: false }).limit(50),
  ]);
  const totalDue = report.reduce((s, a) => s + a.due, 0);
  const lastRun = sync.data?.last_run_at ? new Date(sync.data.last_run_at).toLocaleString("en-GB", { timeZone: shop.timezone, dateStyle: "medium", timeStyle: "short" }) : null;

  return (
    <Shell active="settings" shopName={shop.name}>
      <header className="pagehead"><div><h1>Affiliates</h1><p className="sub">Referral codes, referred stores and commission. Only visible on your owner dashboard.</p></div></header>
      {sp.error && <div className="flash bad" role="alert">{sp.error}</div>}
      {sp.ok && <div className="flash ok" role="status">{sp.ok}</div>}

      <div className="card">
        <h2>To pay this month: {usd(totalDue)}</h2>
        <p className="hint">
          Commission is 50% of what Shopify pays us for a referred store&apos;s first two months, then 25% for the next ten, held {HOLD_DAYS} days
          and paid once an affiliate&apos;s cleared balance reaches ${MIN_PAYOUT}. Pay each affiliate yourself (bank transfer, PayPal, Wise), then click
          <b> Mark as paid</b> so the balance resets.
        </p>
        {!partnerApiConfigured() ? (
          <div className="alert">Sales aren&apos;t loading yet: add PARTNER_API_TOKEN, PARTNER_ORG_ID and PARTNER_APP_ID in Vercel. Until then every store shows $0.</div>
        ) : (
          <div className="rowform">
            <span className="hint">Sales from Shopify load every night{lastRun ? `; last loaded ${lastRun}` : ""}.</span>
            <form action={syncSalesNow}><button type="submit" className="secondary">Load sales now</button></form>
          </div>
        )}
        {sync.data?.last_error && <div className="alert">The last load failed: {sync.data.last_error}</div>}
      </div>

      <div className="card">
        <h2>Affiliates</h2>
        {report.length === 0 ? <p className="hint">No affiliates yet. Add the first one below.</p> : (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Affiliate</th><th>Code</th><th>Stores</th><th>Earned</th><th>On hold</th><th>Paid</th><th>Due now</th><th></th></tr></thead>
              <tbody>
                {report.map((a) => (
                  <tr key={a.code}>
                    <td>{a.name}<br /><span className="hint">{a.email}</span>{!a.active && <> <span className="badge bad">paused</span></>}</td>
                    <td><b>{a.code}</b></td>
                    <td>{a.stores.length}</td>
                    <td>{usd(a.earned)}</td>
                    <td>{usd(a.held)}</td>
                    <td>{usd(a.paid)}</td>
                    <td>{a.due > 0 ? <b>{usd(a.due)}</b> : <span className="hint">{a.balance > 0 ? `${usd(a.balance)} (under $${MIN_PAYOUT})` : "–"}</span>}</td>
                    <td>
                      <div className="rowform">
                        {a.due > 0 && <form action={recordPayout}><input type="hidden" name="code" value={a.code} /><button type="submit">Mark {usd(a.due)} as paid</button></form>}
                        <form action={setAffiliateActive}><input type="hidden" name="code" value={a.code} /><input type="hidden" name="active" value={a.active ? "0" : "1"} /><button type="submit" className="secondary">{a.active ? "Pause code" : "Reactivate"}</button></form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {report.filter((a) => a.stores.length).map((a) => (
        <div className="card" key={`s-${a.code}`}>
          <h2>{a.name}: referred stores</h2>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Store</th><th>Code entered</th><th>First paid</th><th>Month</th><th>Commission earned</th><th></th></tr></thead>
              <tbody>
                {a.stores.map((s) => {
                  const last = s.lines[s.lines.length - 1];
                  return (
                    <tr key={s.domain}>
                      <td>{s.domain}{s.enteredBy === "owner" && <span className="hint"> (added by you)</span>}</td>
                      <td>{s.enteredAt}</td>
                      <td>{s.anchor ?? <span className="hint">not paying yet</span>}</td>
                      <td>{!s.qualifies ? <span className="badge bad">paid before code: no commission</span> : last ? `${Math.min(last.month, 12)} of 12` : "–"}</td>
                      <td>{usd(s.earned)}</td>
                      <td><form action={removeReferral}><input type="hidden" name="domain" value={s.domain} /><button type="submit" className="danger">Remove</button></form></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <details>
            <summary className="hint">Every commission line</summary>
            <table className="mini">
              <thead><tr><th>Date</th><th>Store</th><th>Type</th><th>Month</th><th>Amount received</th><th>Rate</th><th>Commission</th><th>Payable from</th></tr></thead>
              <tbody>
                {a.stores.flatMap((s) => s.lines.map((l) => (
                  <tr key={`${l.txnId}-${l.date}`}>
                    <td>{l.date}</td><td>{s.domain.replace(".myshopify.com", "")}</td><td>{l.kind}</td><td>{l.month}</td>
                    <td>{usd(l.base)}</td><td>{l.rate * 100}%</td><td>{usd(l.commission)}</td><td>{l.payableFrom}</td>
                  </tr>
                )))}
              </tbody>
            </table>
          </details>
        </div>
      ))}

      <div className="grid2">
        <form action={addAffiliate} className="card form">
          <h2>Add an affiliate</h2>
          <p className="hint">After approving an application, give them a code here. Merchants enter it in Margewise under Settings → Plan.</p>
          <label>Name<input name="name" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Code<input name="code" placeholder="e.g. JOHN25" required maxLength={20} /></label>
          <label>Notes (payment details, tax form received…)<input name="notes" /></label>
          <div><button type="submit">Add affiliate</button></div>
        </form>
        <form action={assignReferral} className="card form">
          <h2>Credit a store by hand</h2>
          <p className="hint">If a merchant forgot to enter the code, or emailed it to you. Use the date they told you about the referral; it must be before their first paid charge to earn commission.</p>
          <label>Store (myshopify address)<input name="domain" placeholder="store-name.myshopify.com" required /></label>
          <label>Affiliate code<input name="code" required /></label>
          <label>Referred on<input name="entered_on" type="date" defaultValue={today} /></label>
          <div><button type="submit">Credit store</button></div>
        </form>
      </div>

      {(payouts.data ?? []).length > 0 && (
        <div className="card">
          <h2>Payout history</h2>
          <table>
            <thead><tr><th>Paid on</th><th>Code</th><th>Amount</th><th>Note</th></tr></thead>
            <tbody>{(payouts.data ?? []).map((p) => <tr key={p.id}><td>{p.paid_on}</td><td>{p.code}</td><td>{usd(Number(p.amount))}</td><td>{p.note ?? ""}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
