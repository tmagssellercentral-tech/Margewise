// 13-week cash flow forecast (after EcomVelociti's 13-week template). Pure: the page and tests feed it
// inputs and get the weekly bank balance back. Amounts include VAT, as cash does.
//
// Sales turn into cash after each channel's payout delay, less its fees and refunds. Sales made before
// the forecast starts still pay out inside it, so nothing has to be entered for money already owed.

export const WEEKS = 13;

export interface CfChannel { key: string; name: string; delay: number; feePct: number; refundPct: number }

export interface CfRowDef { key: string; label: string; group: "in" | "out"; auto?: boolean; hint?: string }

export interface CfInputs {
  start: string; // Monday, YYYY-MM-DD
  opening: number;
  buffer: number;
  fulfilPct: number; // fulfilment, packaging and delivery, % of sales, paid in the week of the sale
  channels: CfChannel[];
  /** Expected sales per channel, one per week. */
  sales: Record<string, number[]>;
  /** Actual sales per channel in the weeks before the start, oldest first (only the last few matter). */
  priorSales: Record<string, number[]>;
  rows: CfRowDef[];
  /** Amount per row, one per week. */
  values: Record<string, number[]>;
}

export interface CfWeek {
  n: number; start: string; sales: number; payouts: Record<string, number>; cashIn: number; fulfil: number; cashOut: number;
  opening: number; net: number; closing: number; headroom: number; status: "ok" | "low" | "overdrawn";
}

export interface CfResult {
  weeks: CfWeek[];
  summary: {
    lowest: number; lowestWeek: string; firstBelowBuffer: string | null; weeksBelow: number; end: number;
    totalIn: number; totalOut: number; avgOut: number; coverWeeks: number | null; adsShare: number | null; stockShare: number | null;
  };
}

export function addDaysYmd(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday on or before a date. */
export function mondayOf(ymd: string): string {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDaysYmd(ymd, -((dow + 6) % 7));
}

const at = (xs: number[] | undefined, i: number) => Number(xs?.[i] ?? 0) || 0;

export function computeCashflow(inp: CfInputs): CfResult {
  const weeks: CfWeek[] = [];
  let balance = inp.opening;
  for (let i = 0; i < WEEKS; i++) {
    const payouts: Record<string, number> = {};
    let sales = 0;
    for (const ch of inp.channels) {
      sales += at(inp.sales[ch.key], i);
      // The sales that reach the bank this week were made `delay` weeks earlier.
      const src = i - Math.max(0, Math.round(ch.delay));
      const prior = inp.priorSales[ch.key] ?? [];
      const gross = src >= 0 ? at(inp.sales[ch.key], src) : at(prior, prior.length + src);
      payouts[ch.key] = gross * (1 - ch.feePct - ch.refundPct);
    }
    const fulfil = sales * inp.fulfilPct;
    let cashIn = Object.values(payouts).reduce((a, b) => a + b, 0);
    let cashOut = fulfil;
    for (const r of inp.rows) {
      const v = at(inp.values[r.key], i);
      if (r.group === "in") cashIn += v; else cashOut += v;
    }
    const opening = balance;
    const net = cashIn - cashOut;
    balance = opening + net;
    weeks.push({
      n: i + 1, start: addDaysYmd(inp.start, i * 7), sales, payouts, cashIn, fulfil, cashOut, opening, net, closing: balance,
      headroom: balance - inp.buffer, status: balance < 0 ? "overdrawn" : balance < inp.buffer ? "low" : "ok",
    });
  }
  const lowest = weeks.reduce((m, w) => (w.closing < m.closing ? w : m), weeks[0]);
  const totalIn = weeks.reduce((s, w) => s + w.cashIn, 0);
  const totalOut = weeks.reduce((s, w) => s + w.cashOut, 0);
  const sumRows = (pred: (r: CfRowDef) => boolean) =>
    inp.rows.filter(pred).reduce((s, r) => s + (inp.values[r.key] ?? []).slice(0, WEEKS).reduce((a, b) => a + (Number(b) || 0), 0), 0);
  const avgOut = totalOut / WEEKS;
  return {
    weeks,
    summary: {
      lowest: lowest.closing, lowestWeek: lowest.start,
      firstBelowBuffer: weeks.find((w) => w.closing < inp.buffer)?.start ?? null,
      weeksBelow: weeks.filter((w) => w.closing < inp.buffer).length,
      end: weeks[WEEKS - 1].closing, totalIn, totalOut, avgOut,
      coverWeeks: avgOut > 0 ? inp.opening / avgOut : null,
      adsShare: totalIn > 0 ? sumRows((r) => r.key.startsWith("ads_")) / totalIn : null,
      stockShare: totalIn > 0 ? sumRows((r) => r.key.startsWith("stock_") || r.key === "freight") / totalIn : null,
    },
  };
}

export interface ScheduledCost { amount: number; frequency: string; startDate: string; endDate: string | null; category: string }

/** Which cash row a fixed cost from Expenses belongs to. */
export function fixedRowFor(category: string): string {
  const c = category.toLowerCase();
  if (/salar|staff|wage|payroll|contract|team|people/.test(c)) return "salaries";
  if (/loan|interest|finance|debt/.test(c)) return "loans";
  return "overheads";
}

/** Places fixed costs in the weeks they are paid: monthly on the same day of the month as their start date, and so on. */
export function scheduleFixedCosts(costs: ScheduledCost[], start: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const f of costs) {
    const row = (out[fixedRowFor(f.category)] ??= Array(WEEKS).fill(0));
    for (let i = 0; i < WEEKS; i++) {
      const ws = addDaysYmd(start, i * 7);
      for (let d = 0; d < 7; d++) {
        const day = addDaysYmd(ws, d);
        if (day < f.startDate || (f.endDate && day > f.endDate)) continue;
        const sameDay = day.slice(8) === f.startDate.slice(8);
        // A cost started on the 31st is paid on the last day of shorter months.
        const lastOfMonth = addDaysYmd(day, 1).slice(8) === "01";
        const dueMonthly = sameDay || (lastOfMonth && Number(f.startDate.slice(8)) > Number(day.slice(8)));
        if (f.frequency === "daily") row[i] += f.amount;
        else if (f.frequency === "weekly" && new Date(`${day}T00:00:00Z`).getUTCDay() === new Date(`${f.startDate}T00:00:00Z`).getUTCDay()) row[i] += f.amount;
        else if (f.frequency === "monthly" && dueMonthly) row[i] += f.amount;
        else if (f.frequency === "yearly" && day.slice(5) === f.startDate.slice(5)) row[i] += f.amount;
        else if (f.frequency === "once" && day === f.startDate) row[i] += f.amount;
      }
    }
  }
  return out;
}
