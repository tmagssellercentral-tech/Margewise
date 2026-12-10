"use client";

import { useState } from "react";
import { fmt } from "../components/ui";

export interface Baseline {
  orders: number; revenueIncl: number; netRevenue: number; cogs: number; paymentFees: number; courier: number;
  packaging: number; returnsCost: number; contribution: number; adSpend: number; fixedCosts: number; roasFactor: number;
}

const LEVERS = [
  { key: "price", label: "Prices", min: -30, max: 30, step: 1, help: "Changes every order's value. Set the order change below separately if you expect fewer or more sales." },
  { key: "orders", label: "Number of orders", min: -50, max: 100, step: 1, help: "More orders bring more product, fee and shipping costs with them." },
  { key: "ads", label: "Ad spend", min: -100, max: 200, step: 5, help: "Orders don't change on their own when ad spend does: set the order change you expect too." },
  { key: "cost", label: "Product cost per item", min: -30, max: 30, step: 1, help: "A new supplier price, or freight and duties changing." },
  { key: "ship", label: "Shipping cost per order", min: -50, max: 50, step: 1, help: "A courier rate change." },
  { key: "fixed", label: "Fixed costs", min: -50, max: 100, step: 5, help: "Salaries, rent, software and other overheads." },
] as const;
type Key = (typeof LEVERS)[number]["key"];

const PRESETS: { label: string; v: Partial<Record<Key, number>> }[] = [
  { label: "Raise prices 5%", v: { price: 5 } },
  { label: "Raise prices 10%, lose 5% of orders", v: { price: 10, orders: -5 } },
  { label: "Double ad spend, +40% orders", v: { ads: 100, orders: 40 } },
  { label: "Cut ad spend 30%, −10% orders", v: { ads: -30, orders: -10 } },
  { label: "Supplier 8% cheaper", v: { cost: -8 } },
];

const ZERO: Record<Key, number> = { price: 0, orders: 0, ads: 0, cost: 0, ship: 0, fixed: 0 };

export function simulate(b: Baseline, s: Record<Key, number>) {
  const p = s.price / 100, o = s.orders / 100;
  const rev = b.revenueIncl * (1 + p) * (1 + o);
  const net = b.netRevenue * (1 + p) * (1 + o);
  const cogs = b.cogs * (1 + o) * (1 + s.cost / 100);
  const fees = b.paymentFees * (1 + p) * (1 + o);
  const courier = b.courier * (1 + o) * (1 + s.ship / 100);
  const packaging = b.packaging * (1 + o);
  const returnsCost = b.returnsCost * (1 + p) * (1 + o);
  // Keep the baseline exact: apply only the changes to the store's real contribution.
  const contribution = b.contribution
    + (net - b.netRevenue) - (cogs - b.cogs) - (fees - b.paymentFees) - (courier - b.courier) - (packaging - b.packaging) - (returnsCost - b.returnsCost);
  const adSpend = b.adSpend * (1 + s.ads / 100);
  const fixedCosts = b.fixedCosts * (1 + s.fixed / 100);
  const netProfit = contribution - adSpend - fixedCosts;
  return {
    orders: b.orders * (1 + o), revenueIncl: rev, netRevenue: net, cogs, paymentFees: fees, shipping: courier + packaging + returnsCost,
    contribution, adSpend, fixedCosts, netProfit,
    margin: net ? netProfit / net : null,
    mer: adSpend ? rev / adSpend : null,
    breakEvenRoas: contribution > 0 && adSpend > 0 ? rev / (contribution * b.roasFactor) : null,
  };
}

export function Simulator({ base, currency, period }: { base: Baseline; currency: string; period: string }) {
  const [s, setS] = useState<Record<Key, number>>(ZERO);
  const now = simulate(base, ZERO);
  const next = simulate(base, s);
  const money = (n: number) => fmt(currency, n);
  const signed = (n: number) => (Math.abs(n) < 0.5 ? "–" : `${n > 0 ? "+" : "−"}${money(Math.abs(n))}`);
  const rows: [string, number, number, boolean?][] = [
    ["Orders", now.orders, next.orders],
    ["Revenue (incl. tax)", now.revenueIncl, next.revenueIncl],
    ["Net revenue", now.netRevenue, next.netRevenue],
    ["Product cost", now.cogs, next.cogs, true],
    ["Payment fees", now.paymentFees, next.paymentFees, true],
    ["Shipping, packaging and returns", now.shipping, next.shipping, true],
    ["Ad spend", now.adSpend, next.adSpend, true],
    ["Fixed costs", now.fixedCosts, next.fixedCosts, true],
  ];
  const changed = Object.values(s).some((v) => v !== 0);
  const diff = next.netProfit - now.netProfit;

  return (
    <div className="sim">
      <section className="panel">
        <div className="ph"><h2>What if…</h2>{changed && <button type="button" className="secondary" onClick={() => setS(ZERO)}>Reset</button>}</div>
        <div className="presets">{PRESETS.map((p) => <button key={p.label} type="button" className="secondary" onClick={() => setS({ ...ZERO, ...p.v })}>{p.label}</button>)}</div>
        <div className="levers">
          {LEVERS.map((l) => (
            <label key={l.key} title={l.help}>
              <span>{l.label}<b className={s[l.key] > 0 ? "up" : s[l.key] < 0 ? "down" : ""}>{s[l.key] > 0 ? "+" : ""}{s[l.key]}%</b></span>
              <input type="range" min={l.min} max={l.max} step={l.step} value={s[l.key]} onChange={(e) => setS({ ...s, [l.key]: Number(e.target.value) })} />
              <small>{l.help}</small>
            </label>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="ph"><h2>Net profit {period}</h2></div>
        <div className="simhead">
          <div><span>Now</span><b>{money(now.netProfit)}</b></div>
          <div><span>With these changes</span><b>{money(next.netProfit)}</b></div>
          <div className={diff > 0.5 ? "up" : diff < -0.5 ? "down" : ""}><span>Difference</span><b>{signed(diff)}</b></div>
        </div>
        <table className="data">
          <thead><tr><th></th><th>Now</th><th>With changes</th><th>Change</th></tr></thead>
          <tbody>
            {rows.map(([label, a, b, cost]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{label === "Orders" ? Math.round(a).toLocaleString("en-US") : money(a)}</td>
                <td>{label === "Orders" ? Math.round(b).toLocaleString("en-US") : money(b)}</td>
                <td className={Math.abs(b - a) < 0.5 ? "" : (b > a) !== Boolean(cost) ? "up" : "down"}>{label === "Orders" ? (Math.round(b - a) === 0 ? "–" : `${b > a ? "+" : "−"}${Math.abs(Math.round(b - a))}`) : signed(b - a)}</td>
              </tr>
            ))}
            <tr className="total"><td>Net profit</td><td>{money(now.netProfit)}</td><td>{money(next.netProfit)}</td><td className={diff > 0.5 ? "up" : diff < -0.5 ? "down" : ""}>{signed(diff)}</td></tr>
            <tr><td>Net margin</td><td>{pctOrDash(now.margin)}</td><td>{pctOrDash(next.margin)}</td><td></td></tr>
            <tr><td>MER (revenue ÷ ad spend)</td><td>{xOrDash(now.mer)}</td><td>{xOrDash(next.mer)}</td><td></td></tr>
            <tr><td>Break-even ROAS</td><td>{xOrDash(now.breakEvenRoas)}</td><td>{xOrDash(next.breakEvenRoas)}</td><td></td></tr>
          </tbody>
        </table>
        <p className="note">
          Starting point: your actual results {period}. Each change is applied to them as it stands, so set the order change you expect
          alongside a price or ad spend change. This is a planning estimate, not a forecast.
        </p>
      </section>
    </div>
  );
}

const pctOrDash = (n: number | null) => (n == null || !isFinite(n) ? "–" : `${(n * 100).toFixed(1)}%`);
const xOrDash = (n: number | null) => (n == null || !isFinite(n) ? "–" : `${n.toFixed(2)}x`);
