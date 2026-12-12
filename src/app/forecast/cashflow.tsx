"use client";

import { useMemo, useState, useTransition } from "react";
import { fmt, Kpi } from "../components/ui";
import { addDaysYmd, computeCashflow, WEEKS, type CfChannel } from "@/lib/cashflow";
import type { CfData, CfOverrides, CfSettings } from "@/lib/cashflow-data";
import { saveCashflow } from "./actions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (ymd: string) => `${Number(ymd.slice(8))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;
const pctIn = (v: number) => Math.round(v * 1000) / 10;

export function CashFlow({ data }: { data: CfData }) {
  const { start, currency, base } = data;
  const M = (n: number) => fmt(currency, n);
  const dates = Array.from({ length: WEEKS }, (_, i) => addDaysYmd(start, i * 7));
  const [settings, setSettings] = useState<CfSettings>(data.settings);
  const [overrides, setOverrides] = useState<CfOverrides>(data.overrides);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const channels: CfChannel[] = base.channels.map((c) => ({ ...c, ...(settings.channels?.[c.key] ?? {}) }));
  const series = (key: string, fallback: number[]) => dates.map((d, i) => overrides[key]?.[d] ?? fallback[i] ?? 0);
  const opening = settings.opening ?? base.opening ?? 0;
  const buffer = settings.buffer ?? base.buffer;
  const fulfilPct = settings.fulfilPct ?? base.fulfilPct;

  const inputs = {
    start, opening, buffer, fulfilPct, channels, priorSales: base.priorSales, rows: base.rows,
    sales: Object.fromEntries(channels.map((c) => [c.key, series(`sales:${c.key}`, base.sales[c.key] ?? [])])),
    values: Object.fromEntries(base.rows.map((r) => [r.key, series(`row:${r.key}`, base.values[r.key] ?? [])])),
  };
  const res = useMemo(() => computeCashflow(inputs), [JSON.stringify(inputs)]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = res.summary;

  const edit = (key: string, i: number, raw: string) => {
    const v = Number(raw.replace(/[\s,]/g, ""));
    setOverrides((o) => ({ ...o, [key]: { ...(o[key] ?? {}), [dates[i]]: Number.isFinite(v) ? v : 0 } }));
    setDirty(true);
  };
  const fillRight = (key: string, current: number[]) => {
    setOverrides((o) => ({ ...o, [key]: Object.fromEntries(dates.map((d) => [d, current[0]])) }));
    setDirty(true);
  };
  const set = (patch: Partial<CfSettings>) => { setSettings((x) => ({ ...x, ...patch })); setDirty(true); };
  const setCh = (key: string, patch: Partial<CfChannel>) => set({ channels: { ...(settings.channels ?? {}), [key]: { ...(settings.channels?.[key] ?? {}), ...patch } } });
  const save = () => startTransition(async () => {
    const r = await saveCashflow(JSON.stringify({ settings, overrides }));
    setStatus(r.ok ? "Saved" : r.error ?? "Couldn't save");
    if (r.ok) setDirty(false);
  });
  const reset = () => { if (confirm("Clear all your changes and go back to the numbers from your history? Your opening balance is kept.")) { setOverrides({}); setSettings({ opening: settings.opening }); setDirty(true); } };

  const cell = (key: string, vals: number[], label: string) => vals.map((v, i) => (
    <td key={i}><input type="number" step="1" value={Math.round(v)} aria-label={`${label}, week of ${short(dates[i])}`} onChange={(e) => edit(key, i, e.target.value)} /></td>
  ));
  const maxBal = Math.max(buffer, ...res.weeks.map((w) => Math.abs(w.closing)), 1);

  return (
    <div className="cashflow">
      <section className="panel cf-setup">
        <div className="ph"><h2>Start here</h2>{dirty && <span className="hint">Unsaved changes</span>}</div>
        <div className="cf-grid">
          <label>Bank balance today<input type="number" value={settings.opening ?? ""} placeholder={base.opening != null ? String(base.opening) : "Enter your balance"} onChange={(e) => set({ opening: e.target.value === "" ? undefined : Number(e.target.value) })} />
            <small>{settings.opening == null && base.openingNote ? `${base.openingNote}. Type a number to use your own.` : `All business accounts together, on Monday ${short(start)}.`}</small></label>
          <label>Minimum cash buffer<input type="number" value={Math.round(buffer)} onChange={(e) => set({ buffer: Number(e.target.value) })} />
            <small>The lowest balance you&apos;re comfortable with. We suggest 6 weeks of your fixed costs.</small></label>
          <label>Fulfilment, packaging &amp; delivery<span className="pctin"><input type="number" step="0.1" value={pctIn(fulfilPct)} onChange={(e) => set({ fulfilPct: Number(e.target.value) / 100 })} />%</span>
            <small>Of sales, paid in the week of the sale. From your last 8 weeks.</small></label>
        </div>
        <table className="cf-channels">
          <thead><tr><th>Sales channel</th><th>Paid out after</th><th>Fees</th><th>Refunds</th></tr></thead>
          <tbody>
            {channels.map((c) => (
              <tr key={c.key}>
                <td>{c.name}</td>
                <td><span className="pctin"><input type="number" min="0" max="8" value={c.delay} onChange={(e) => setCh(c.key, { delay: Number(e.target.value) })} /> weeks</span></td>
                <td><span className="pctin"><input type="number" step="0.1" value={pctIn(c.feePct)} onChange={(e) => setCh(c.key, { feePct: Number(e.target.value) / 100 })} />%</span></td>
                <td><span className="pctin"><input type="number" step="0.1" value={pctIn(c.refundPct)} onChange={(e) => setCh(c.key, { refundPct: Number(e.target.value) / 100 })} />%</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">Fees and refunds start from what you actually paid in the last 8 weeks. Sales made before today that haven&apos;t paid out yet are included automatically.</p>
      </section>

      {settings.opening == null && base.opening == null ? (
        <section className="panel"><p className="empty left">Enter today&apos;s bank balance above to see your forecast.</p></section>
      ) : (
        <section className="kpis">
          <Kpi hero label="Lowest balance" value={M(s.lowest)} sub={`week of ${short(s.lowestWeek)}${s.lowest < buffer ? " · below your buffer" : ""}`} />
          <Kpi label="First week below buffer" value={s.firstBelowBuffer ? short(s.firstBelowBuffer) : "None"} sub={`${s.weeksBelow} of 13 weeks below ${M(buffer)}`} />
          <Kpi label="Balance in 13 weeks" value={M(s.end)} sub="if everything goes to plan" />
          <Kpi label="Weeks of cash cover" value={s.coverWeeks == null ? "–" : s.coverWeeks.toFixed(1)} sub="today's balance ÷ average weekly cash out" />
          <Kpi label="Ads · stock" value={s.adsShare == null ? "–" : `${Math.round(s.adsShare * 100)}% · ${Math.round((s.stockShare ?? 0) * 100)}%`} sub="share of cash coming in" />
        </section>
      )}

      {(settings.opening != null || base.opening != null) && (
        <section className="panel">
          <div className="ph"><h2>Bank balance by week</h2><span className="legend"><i className="lg pos" />OK <i className="lg neg" />Below buffer</span></div>
          <div className="cf-bars" role="img" aria-label="Closing bank balance for each of the next 13 weeks">
            {res.weeks.map((w) => (
              <div key={w.n} className="cf-bar" title={`${short(w.start)}: ${M(w.closing)}`}>
                <div className="cf-track">
                  <span className="cf-buffer" style={{ bottom: `${(buffer / maxBal) * 100}%` }} />
                  <span className={`cf-fill ${w.status}`} style={{ height: `${(Math.max(0, w.closing) / maxBal) * 100}%` }} />
                </div>
                <small>{short(w.start)}</small>
              </div>
            ))}
          </div>
          <p className="note">The line is your minimum buffer. If a week falls below it, decide now: delay a stock order, adjust ad spend, chase a payout or arrange funding.</p>
        </section>
      )}

      <section className="panel">
        <div className="ph"><h2>13-week forecast</h2>
          <span className="cf-actions">
            <button type="button" className="ghost" onClick={reset}>Reset to history</button>
            <button type="button" onClick={save} disabled={pending || !dirty}>{pending ? "Saving…" : "Save"}</button>
            {status && !dirty && <span className="hint">{status}</span>}
          </span>
        </div>
        <div className="tablewrap">
          <table className="cf-table">
            <thead><tr><th>Week starting</th>{dates.map((d) => <th key={d}>{short(d)}</th>)}<th>Total</th></tr></thead>
            <tbody>
              <tr className="cf-head"><td colSpan={WEEKS + 2}>Sales (orders placed, incl. VAT)</td></tr>
              {channels.map((c) => {
                const vals = inputs.sales[c.key];
                return (
                  <tr key={c.key}><td>{c.name} <button type="button" className="fill" title="Copy week 1 to every week" onClick={() => fillRight(`sales:${c.key}`, vals)}>→</button></td>
                    {cell(`sales:${c.key}`, vals, `${c.name} sales`)}<td>{M(vals.reduce((a, b) => a + b, 0))}</td></tr>
                );
              })}
              <tr className="cf-head"><td colSpan={WEEKS + 2}>Cash in</td></tr>
              {channels.map((c) => (
                <tr key={c.key} className="calc"><td>{c.name} payouts</td>{res.weeks.map((w) => <td key={w.n}>{M(w.payouts[c.key] ?? 0)}</td>)}<td>{M(res.weeks.reduce((a, w) => a + (w.payouts[c.key] ?? 0), 0))}</td></tr>
              ))}
              {base.rows.filter((r) => r.group === "in").map((r) => <Row key={r.key} r={r} vals={inputs.values[r.key]} cell={cell} fillRight={fillRight} M={M} />)}
              <tr className="cf-total"><td>Total cash in</td>{res.weeks.map((w) => <td key={w.n}>{M(w.cashIn)}</td>)}<td>{M(s.totalIn)}</td></tr>
              <tr className="cf-head"><td colSpan={WEEKS + 2}>Cash out</td></tr>
              {base.rows.filter((r) => r.group === "out").map((r) => <Row key={r.key} r={r} vals={inputs.values[r.key]} cell={cell} fillRight={fillRight} M={M} />)}
              <tr className="calc"><td>Fulfilment, packaging &amp; delivery</td>{res.weeks.map((w) => <td key={w.n}>{M(w.fulfil)}</td>)}<td>{M(res.weeks.reduce((a, w) => a + w.fulfil, 0))}</td></tr>
              <tr className="cf-total"><td>Total cash out</td>{res.weeks.map((w) => <td key={w.n}>{M(w.cashOut)}</td>)}<td>{M(s.totalOut)}</td></tr>
              <tr className="cf-head"><td colSpan={WEEKS + 2}>Bank balance</td></tr>
              <tr className="calc"><td>Opening balance</td>{res.weeks.map((w) => <td key={w.n}>{M(w.opening)}</td>)}<td /></tr>
              <tr className="calc"><td>Net cash flow</td>{res.weeks.map((w) => <td key={w.n} className={w.net < 0 ? "neg" : ""}>{M(w.net)}</td>)}<td className={s.totalIn - s.totalOut < 0 ? "neg" : ""}>{M(s.totalIn - s.totalOut)}</td></tr>
              <tr className="cf-total"><td>Closing balance</td>{res.weeks.map((w) => <td key={w.n} className={`st-${w.status}`}>{M(w.closing)}</td>)}<td /></tr>
              <tr className="calc"><td>Headroom above buffer</td>{res.weeks.map((w) => <td key={w.n} className={w.headroom < 0 ? "neg" : ""}>{M(w.headroom)}</td>)}<td /></tr>
            </tbody>
          </table>
        </div>
        <p className="note">
          White cells are yours to change; grey rows are calculated. Sales, ads and fixed costs start from your own history and Expenses; add supplier
          orders, VAT and other payments as you know them. Amounts include VAT, as cash does. Each Monday the forecast moves on a week by itself,
          keeping your changes for the weeks still ahead. A planning tool, not financial advice.
        </p>
      </section>
    </div>
  );
}

function Row({ r, vals, cell, fillRight, M }: {
  r: { key: string; label: string; auto?: boolean; hint?: string }; vals: number[];
  cell: (key: string, vals: number[], label: string) => React.ReactNode; fillRight: (key: string, v: number[]) => void; M: (n: number) => string;
}) {
  return (
    <tr>
      <td>{r.label}{r.auto && r.hint && <small className="cf-src"> · {r.hint}</small>} <button type="button" className="fill" title="Copy week 1 to every week" onClick={() => fillRight(`row:${r.key}`, vals)}>→</button></td>
      {cell(`row:${r.key}`, vals, r.label)}
      <td>{M(vals.reduce((a, b) => a + b, 0))}</td>
    </tr>
  );
}
