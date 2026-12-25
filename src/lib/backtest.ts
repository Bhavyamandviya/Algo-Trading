import { roundTripCharges } from "./charges";
import { swingSignals, type SwingId } from "./swing";
import type { BacktestStats, BtTrade, Candle } from "./types";

/**
 * Backtest maths (no downloads here). The assumptions lean against the strategy:
 * - a signal at one bar's close is traded at the next bar's open, never at a price already gone
 * - if a bar touches both stop and target, it counts as the stop; gaps past a stop fill at the open
 * - every trade pays the app's real charges plus slippage on both sides
 */
export const r2 = (v: number) => Math.round(v * 100) / 100;

export function stats(trades: BtTrade[], capital: number, equity: { date: string; value: number }[], group: "day" | "month" = "month"): BacktestStats {
  const n = trades.length, wins = trades.filter((t) => t.net > 0);
  const rs = trades.map((t) => t.r), avgR = n ? rs.reduce((a, b) => a + b, 0) / n : 0;
  const net = trades.reduce((s, t) => s + t.net, 0), charges = trades.reduce((s, t) => s + t.charges, 0);
  const lossSum = -trades.filter((t) => t.net <= 0).reduce((s, t) => s + t.net, 0);
  // Trades open at the same time tend to win or lose together, so the error bar treats each day
  // (intraday) or month (swing) as one piece of evidence, not each trade.
  const byDay = new Map<string, number>();
  for (const t of trades) { const k = group === "day" ? t.entryDate : t.entryDate.slice(0, 7); byDay.set(k, (byDay.get(k) ?? 0) + (t.r - avgR)); }
  const g = byDay.size;
  const se = g > 1 ? Math.sqrt([...byDay.values()].reduce((s, x) => s + x * x, 0) * (g / (g - 1))) / n : null;
  let peak = capital, dd = 0, ddRs = 0;
  for (const e of equity) { peak = Math.max(peak, e.value); if ((peak - e.value) / peak > dd) { dd = (peak - e.value) / peak; ddRs = peak - e.value; } }
  return {
    trades: n, winRate: n ? r2((wins.length * 100) / n) : 0, avgR: r2(avgR), rLow: se == null ? null : r2(avgR - 1.96 * se), rHigh: se == null ? null : r2(avgR + 1.96 * se),
    profitFactor: lossSum > 0 ? r2(wins.reduce((s, t) => s + t.net, 0) / lossSum) : null,
    net: Math.round(net), gross: Math.round(net + charges), charges: Math.round(charges), returnPct: r2((net / capital) * 100), maxDrawdownPct: r2(dd * 100), maxDrawdown: Math.round(ddRs),
  };
}

export interface SwingOptions { capital: number; riskPct: number; maxOpen: number; stopAtr: number; rewardR: number; maxDays: number; slippagePct: number; marketFilter: boolean }

interface Plan { ticker: string; id: SwingId; c: Candle[]; i: number; strength: number; atr: number }
interface Exit { j: number; price: number; reason: string }

/** Follow a long from the open of bar `i` until stop, target or time runs out. Null if still open at the end of the data. */
export function longExit(c: Candle[], i: number, stop: number, target: number, maxDays: number): Exit | null {
  for (let j = i; j < c.length; j++) {
    const b = c[j];
    // A halving or doubling overnight is a split or demerger Yahoo didn't adjust, not a real loss: leave at the last good price.
    if (j > i && Math.abs(b.open / c[j - 1].close - 1) > 0.3) return { j, price: c[j - 1].close, reason: "Corporate action" };
    if (j > i && b.open <= stop) return { j, price: b.open, reason: "Stop (gap)" };
    if (j > i && b.open >= target) return { j, price: b.open, reason: "Target" };
    if (b.low <= stop) return { j, price: stop, reason: "Stop" };
    if (b.high >= target) return { j, price: target, reason: "Target" };
    if (j - i + 1 >= maxDays) return { j, price: b.close, reason: "Time up" };
  }
  return null;
}

export interface SwingResult { portfolio: BtTrade[]; equity: { date: string; value: number }[]; all: BtTrade[]; baseline: BtTrade[]; skipped: number; spread: number[] }

/** Dates on which Nifty closed above its 200-day average. */
export function marketUpDays(nifty: Candle[]): Set<string> {
  const up = new Set<string>();
  let sum = 0;
  nifty.forEach((b, i) => { sum += b.close; if (i >= 200) sum -= nifty[i - 200].close; if (i >= 199 && b.close > sum / 200) up.add(b.date); });
  return up;
}

const levels = (p: Plan, o: SwingOptions) => { const entry = p.c[p.i + 1].open * (1 + o.slippagePct / 100), risk = o.stopAtr * p.atr; return { entry, stop: entry - risk, target: entry + o.rewardR * risk }; };

function makeTrade(p: Plan, setup: string, qty: number, entry: number, stop: number, x: Exit, slippagePct: number): BtTrade {
  const exit = x.price * (1 - slippagePct / 100), cost = roundTripCharges(entry * qty, exit * qty, false).total;
  const net = (exit - entry) * qty - cost;
  return { ticker: p.ticker, setup, side: "Long", entryDate: p.c[p.i + 1].date, exitDate: p.c[x.j].date, entry: r2(entry), stop: r2(stop), exit: r2(exit), qty, net: Math.round(net), charges: Math.round(cost), r: r2(net / ((entry - stop) * qty)), reason: x.reason };
}

/**
 * Every signal in one stock taken on its own, one position per setup at a time, as ₹1 lakh orders:
 * a larger sample than one account could trade. `baseline` buys on every 10th day with no setup at
 * all and the same stop, target and time limit: a setup is only worth something if it beats that.
 */
export function stockTrades(ticker: string, bars: Candle[], ids: SwingId[], o: SwingOptions, marketUp: Set<string> | null) {
  const { atr, signals } = swingSignals(bars, ids);
  const plans: Plan[] = [], all: BtTrade[] = [], baseline: BtTrade[] = [];
  const freeAt = new Map<SwingId, number>();
  const plan = (i: number, id: SwingId, strength: number): Plan | null => {
    const next = bars[i + 1], a = atr[i];
    if (!next || !a || (marketUp && !marketUp.has(bars[i].date))) return null;
    // Frozen prices (a suspended stock) give an ATR near zero, so "risk" would mean nothing.
    if (a < bars[i].close * 0.005 || !bars[i].volume || !next.volume) return null;
    const p: Plan = { ticker, id, c: bars, i, strength, atr: a };
    return levels(p, o).stop <= 0 || Math.abs(next.open / bars[i].close - 1) > 0.3 ? null : p;
  };
  const trade = (p: Plan, setup: string, out: BtTrade[]): number => {
    const l = levels(p, o), x = longExit(bars, p.i + 1, l.stop, l.target, o.maxDays);
    if (!x) return Infinity; // still open when the data ends: not counted
    out.push(makeTrade(p, setup, Math.max(1, Math.floor(100000 / l.entry)), l.entry, l.stop, x, o.slippagePct));
    return x.j;
  };
  for (const s of signals) {
    const p = plan(s.i, s.id, s.strength);
    if (!p) continue;
    plans.push(p);
    if (s.i >= (freeAt.get(s.id) ?? 0)) freeAt.set(s.id, trade(p, s.id, all));
  }
  for (let i = 210; i < bars.length - 1; i += 10) { const p = plan(i, "breakout", 0); if (p) trade(p, "any day", baseline); }
  return { plans, all, baseline };
}

export async function swingBacktest(stocks: { ticker: string; bars: Candle[] }[], nifty: Candle[], ids: SwingId[], o: SwingOptions, pause: () => Promise<void> = async () => {}): Promise<SwingResult> {
  const marketUp = o.marketFilter ? marketUpDays(nifty) : null;
  const plans = new Map<string, Plan[]>();
  const all: BtTrade[] = [], baseline: BtTrade[] = [];
  for (const s of stocks) {
    const r = stockTrades(s.ticker, s.bars, ids, o, marketUp);
    all.push(...r.all); baseline.push(...r.baseline);
    for (const p of r.plans) { const d = p.c[p.i + 1].date; const l = plans.get(d); if (l) l.push(p); else plans.set(d, [p]); }
    await pause(); // let the live app answer other requests in between
  }

  const dates = [...new Set(stocks.flatMap((s) => s.bars.map((b) => b.date)))].sort();
  const index = new Map(stocks.map((s) => [s.ticker, new Map(s.bars.map((b, i) => [b.date, i]))]));
  const main = account(plans, dates, index, o, (p) => p.strength);
  // The same account choosing at random among each day's signals: how much of the result was which stocks it happened to have room for?
  const spread: number[] = [];
  let seed = 1;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 40; k++) {
    const draw = new Map<Plan, number>();
    const r = account(plans, dates, index, o, (p) => { let v = draw.get(p); if (v == null) draw.set(p, (v = random())); return v; });
    spread.push(((r.equity.at(-1)?.value ?? o.capital) / o.capital - 1) * 100);
    await pause();
  }
  spread.sort((a, b) => a - b);
  return { ...main, all, baseline, spread };
}

/** One account: limited cash and positions, taking each day's signals in order of `rank`, highest first. */
function account(plans: Map<string, Plan[]>, dates: string[], index: Map<string, Map<string, number>>, o: SwingOptions, rank: (p: Plan) => number) {
  const open: { p: Plan; qty: number; entry: number; stop: number; x: Exit | null; exitDate: string; last: number }[] = [];
  const portfolio: BtTrade[] = [], equity: { date: string; value: number }[] = [];
  let cash = o.capital, skipped = 0;
  const first = [...plans.keys()].sort()[0] ?? "9999";
  for (const d of dates) {
    if (d < first) continue;
    // Buy at the open with cash free since yesterday; exits during the day free cash for tomorrow.
    const value = cash + open.reduce((s, t) => s + t.last * t.qty, 0);
    for (const p of [...(plans.get(d) ?? [])].sort((a, b) => rank(b) - rank(a) || a.ticker.localeCompare(b.ticker))) {
      if (open.some((t) => t.p.ticker === p.ticker)) continue;
      if (open.length >= o.maxOpen) { skipped++; continue; }
      const l = levels(p, o);
      const qty = Math.floor(Math.min((value * o.riskPct) / 100 / (l.entry - l.stop), value / o.maxOpen / l.entry, (cash * 0.995) / l.entry));
      if (qty < 1) { skipped++; continue; }
      cash -= l.entry * qty;
      const x = longExit(p.c, p.i + 1, l.stop, l.target, o.maxDays);
      open.push({ p, qty, entry: l.entry, stop: l.stop, x, exitDate: x ? p.c[x.j].date : "9999", last: l.entry });
    }
    for (let k = open.length - 1; k >= 0; k--) {
      const t = open[k];
      if (t.exitDate <= d && t.x) {
        const tr = makeTrade(t.p, t.p.id, t.qty, t.entry, t.stop, t.x, o.slippagePct);
        cash += t.entry * t.qty + tr.net;
        portfolio.push(tr);
        open.splice(k, 1);
        continue;
      }
      const i = index.get(t.p.ticker)!.get(d);
      if (i != null) t.last = t.p.c[i].close;
    }
    equity.push({ date: d, value: Math.round(cash + open.reduce((s, t) => s + t.last * t.qty, 0)) });
  }
  return { portfolio, equity, skipped };
}

/** Follow an intraday trade over the 5-minute bars after its entry bar opens; closes at the day's last bar. */
export function intradayExit(day: Candle[], from: number, long: boolean, stop: number, target: number): { j: number; price: number; reason: string } {
  for (let j = from; j < day.length; j++) {
    const b = day[j];
    if (j > from && (long ? b.open <= stop : b.open >= stop)) return { j, price: b.open, reason: "Stop (gap)" };
    if (j > from && (long ? b.open >= target : b.open <= target)) return { j, price: b.open, reason: "Target" };
    if (long ? b.low <= stop : b.high >= stop) return { j, price: stop, reason: "Stop" };
    if (long ? b.high >= target : b.low <= target) return { j, price: target, reason: "Target" };
  }
  return { j: day.length - 1, price: day[day.length - 1].close, reason: "Close of day" };
}
