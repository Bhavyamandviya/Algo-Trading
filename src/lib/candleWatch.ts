import "server-only";
import { storedStocks } from "./backtestRun";
import { lastFinalSession } from "./historyStore";
import { atr as atrSeries } from "./indicators";
import { candlesAt } from "./patterns";
import { kvGet, kvSet } from "./store";
import { istStamp } from "./trades";
import type { Candle, CandleWatch, WatchSignal } from "./types";

/**
 * Follows one candlestick setup on new days only. Nothing is traded.
 *
 * It was the best of more than 20 combinations tried on 29 Dec 2026 (588 past trades, +0.12R better than
 * any stock bought the same day), so part of that is probably luck. Days that weren't in that test decide.
 * The rule is fixed: changing it means starting the count again. Everything is worked out from stored
 * daily prices, so days when the app was off are filled in later.
 */
const KEY = "candle-watch";
export const WATCH_FROM = "2026-12-29";
const HOLD = 20, REWARD = 2, VOLUME = 1.3;
const ROUND_TRIP = 0.0035; // delivery charges plus slippage, both ways, as a share of the price
const g = globalThis as unknown as { __pdWatchTry?: number };
/** Frozen prices (a suspended stock) give an ATR near zero, so "risk" would mean nothing. */
const moves = (b: Candle, a: number | null): a is number => !!a && a >= b.close * 0.005 && b.volume > 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Buy at the close of bar `i`; result in R. If one bar touches both levels it counts as the stop. */
export function follow(b: Candle[], i: number, stop: number): { r: number; status: WatchSignal["status"]; days: number } | null {
  const e = b[i].close, risk = e - stop;
  if (!(risk > 0) || risk / e > 0.15) return null;
  const target = e + REWARD * risk, end = Math.min(i + HOLD, b.length - 1);
  for (let j = i + 1; j <= end; j++) {
    const c = b[j];
    // A halving or doubling overnight is a split Yahoo didn't adjust: stop at the last good price.
    if (Math.abs(c.open / b[j - 1].close - 1) > 0.3) return { r: (b[j - 1].close - e) / risk, status: "Time up", days: j - i };
    if (c.open <= stop) return { r: (c.open - e) / risk, status: "Stop", days: j - i };
    if (c.low <= stop) return { r: -1, status: "Stop", days: j - i };
    if (c.high >= target) return { r: REWARD, status: "Target", days: j - i };
  }
  return { r: (b[end].close - e) / risk, status: end === i + HOLD ? "Time up" : "Open", days: end - i };
}

/** Is there a confirmed setup whose confirming close is bar `i`? Returns the pattern and its stop. */
function setupAt(b: Candle[], i: number, atr: (number | null)[]): { pattern: string; stop: number; atrs: number } | null {
  const k = i - 1, a = atr[k];
  if (k < 210 || !moves(b[k], a) || !(b[i].close > b[k].high)) return null;
  const hit = candlesAt(b, k, a).find((h) => h.bias === "Bullish");
  if (!hit) return null;
  const stop = Math.min(b[k].low, b[k - 1].low, b[k - 2].low);
  if (b[k].volume < (VOLUME * b.slice(k - 20, k).reduce((s, x) => s + x.volume, 0)) / 20) return null;
  if (stop > Math.min(...b.slice(k - 60, k - 2).map((x) => x.low)) + a) return null;
  return { pattern: hit.name, stop, atrs: (b[i].close - stop) / a };
}

export function measure(stocks: { ticker: string; bars: Candle[] }[], from: string): WatchSignal[] {
  const all = stocks.map((s) => ({ ...s, atr: atrSeries(s.bars), at: new Map(s.bars.map((b, i) => [b.date, i])) }));
  const out: (WatchSignal & { atrs: number })[] = [];
  for (const s of all) {
    let first = s.bars.length;
    while (first > 0 && s.bars[first - 1].date >= from) first--;
    for (let i = first; i < s.bars.length; i++) {
      const x = setupAt(s.bars, i, s.atr), f = x && follow(s.bars, i, x.stop);
      if (!x || !f) continue;
      const e = s.bars[i].close;
      out.push({ ticker: s.ticker, pattern: x.pattern, date: s.bars[i].date, entry: r2(e), stop: r2(x.stop), target: r2(e + REWARD * (e - x.stop)), status: f.status, days: f.days, r: f.r - (ROUND_TRIP * e) / (e - x.stop), extra: null, full: s.bars.length - 1 - i >= HOLD, atrs: x.atrs });
    }
  }
  // The fair comparison: every fourth stock bought at the same close, with a stop just as far away.
  for (const x of out) {
    let sum = 0, n = 0;
    for (let q = 0; q < all.length; q += 4) {
      const o = all[q], i = o.at.get(x.date), a = i ? o.atr[i - 1] : null;
      const f = i && moves(o.bars[i - 1], a) ? follow(o.bars, i, o.bars[i].close - x.atrs * a) : null;
      if (f) { sum += f.r; n++; }
    }
    if (n) x.extra = r2(x.r + (ROUND_TRIP * x.entry) / (x.entry - x.stop) - sum / n);
    x.r = r2(x.r);
  }
  return out.map(({ atrs: _a, ...x }) => (void _a, x)).sort((a, b) => b.date.localeCompare(a.date) || a.ticker.localeCompare(b.ticker));
}

/** The latest count. Only a computer with stored prices can work it out; the website shows what was saved. */
export async function candleWatch(): Promise<CandleWatch | null> {
  const saved: CandleWatch | null = await kvGet(KEY).then((s) => JSON.parse(s ?? "null")).catch(() => null);
  const session = lastFinalSession();
  if (saved && saved.session >= session) return saved;
  if (Date.now() - (g.__pdWatchTry ?? 0) < 10 * 60e3) return saved;
  g.__pdWatchTry = Date.now();
  const stocks = await storedStocks();
  // Wait until nearly all prices for the session are in, or some signals would be missed.
  const ready = stocks.filter((s) => s.bars.at(-1)!.date >= session).length;
  if (stocks.length < 300 || ready < stocks.length * 0.9) return saved;
  const out: CandleWatch = { from: WATCH_FROM, session, ranAt: istStamp(), stocks: stocks.length, signals: measure(stocks, WATCH_FROM) };
  await kvSet(KEY, JSON.stringify(out));
  return out;
}
