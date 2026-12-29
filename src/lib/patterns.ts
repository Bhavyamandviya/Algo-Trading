import { atr, rsi, sma, supertrend, weekly } from "./indicators";
import type { Candle } from "./types";

/**
 * Chart reading in code, from daily candles (oldest first). Everything here is rule-based and the
 * same for every stock, so it can be checked against what happened next:
 * - support/resistance zones (clusters of swing highs and lows)
 * - trendlines through swing lows/highs, and breaks of them
 * - candlesticks: engulfing, hammer/hanging man, shooting star/inverted hammer, doji, inside bar,
 *   morning/evening star, piercing line/dark cloud cover
 * - flags, triangles, double tops/bottoms, volatility contraction (VCP-like)
 * - market structure (higher highs/higher lows), Weinstein stage, RSI divergence
 * - for each pattern seen now: how this same stock moved after it in the past (`history`)
 *
 * A detected pattern is a clue, not a signal to act: it needs the trend, volume and a stop to agree.
 */

export type Bias = "Bullish" | "Bearish" | "Neutral";
export type Kind = "Candlestick" | "Chart pattern" | "Trendline" | "Breakout" | "Structure" | "Stage" | "Divergence";

export interface PastOutcome {
  /** Times the same pattern appeared earlier in this stock's stored history. */
  n: number;
  /** % of them where price moved the pattern's way after `days` sessions. */
  winRate: number;
  /** Average move in the pattern's direction, %. */
  avgMovePct: number;
  /** % of all days with a move that way over the same span: the "no pattern" baseline. */
  baseRate: number;
  days: number;
}

export interface PatternHit {
  name: string;
  kind: Kind;
  bias: Bias;
  date: string;
  detail: string;
  status?: "Forming" | "Confirmed" | "Needs confirmation" | "Failed";
  key?: string;
  history?: PastOutcome;
}

export interface Zone { kind: "Support" | "Resistance"; low: number; high: number; touches: number; lastDate: string }

export interface Trendline {
  kind: "Support" | "Resistance";
  /** Index into the candles passed in, and the price there. */
  i1: number; p1: number; i2: number; p2: number;
  d1: string; d2: string;
  /** Line value at the last candle. */
  now: number;
  touches: number;
  broken: boolean;
}

export interface PatternReport {
  hits: PatternHit[];
  zones: Zone[];
  trendlines: Trendline[];
  structure: string;
  stage: { stage: 1 | 2 | 3 | 4; label: string } | null;
}

interface Swing { i: number; price: number }

const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** Swing highs/lows: a bar whose high (low) is the highest (lowest) of `k` bars either side. */
function swings(c: Candle[], k: number, from = 0): { highs: Swing[]; lows: Swing[] } {
  const highs: Swing[] = [], lows: Swing[] = [];
  for (let i = Math.max(k, from); i < c.length - k; i++) {
    let hi = true, lo = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (c[j].high > c[i].high || (j < i && c[j].high === c[i].high)) hi = false;
      if (c[j].low < c[i].low || (j < i && c[j].low === c[i].low)) lo = false;
    }
    if (hi) highs.push({ i, price: c[i].high });
    if (lo) lows.push({ i, price: c[i].low });
  }
  return { highs, lows };
}

/* ---------------- candlesticks ---------------- */

interface CandleHit { name: string; bias: Bias; key: string; detail: string }

/** Candlestick patterns completed at bar i. Context (the move before) decides which name applies. */
export function candlesAt(c: Candle[], i: number, a: number): CandleHit[] {
  if (i < 6 || !a) return [];
  const b = c[i], p = c[i - 1], pp = c[i - 2];
  const body = Math.abs(b.close - b.open), range = b.high - b.low;
  if (range <= 0) return [];
  const upper = b.high - Math.max(b.open, b.close), lower = Math.min(b.open, b.close) - b.low;
  const pBody = Math.abs(p.close - p.open);
  const fell = p.close < c[i - 6].close - 0.5 * a, rose = p.close > c[i - 6].close + 0.5 * a;
  const out: CandleHit[] = [];
  const add = (name: string, bias: Bias, detail: string) => out.push({ name, bias, key: `candle:${name}`, detail });

  if (range >= 0.4 * a) {
    if (body <= 0.1 * range) {
      if (lower >= 0.6 * range) add("Dragonfly doji", fell ? "Bullish" : "Neutral", "Sellers pushed price down but buyers took it all back by the close.");
      else if (upper >= 0.6 * range) add("Gravestone doji", rose ? "Bearish" : "Neutral", "Buyers pushed price up but sellers took it all back by the close.");
      else add("Doji", "Neutral", `Open and close almost equal: indecision${rose ? " after a rise, so the up-move may be tiring" : fell ? " after a fall, so selling may be tiring" : ""}.`);
    } else if (lower >= 2 * body && upper <= Math.max(0.1 * range, 0.5 * body)) {
      if (fell) add("Hammer", "Bullish", "Long lower shadow after a fall: buyers rejected lower prices.");
      else if (rose) add("Hanging man", "Bearish", "Hammer shape after a rise: selling showed up during the day.");
    } else if (upper >= 2 * body && lower <= Math.max(0.1 * range, 0.5 * body)) {
      if (rose) add("Shooting star", "Bearish", "Long upper shadow after a rise: buyers were rejected at higher prices.");
      else if (fell) add("Inverted hammer", "Bullish", "Long upper shadow after a fall: buyers tried to push up (weak on its own).");
    }
  }
  if (p.close < p.open && b.close > b.open && b.open <= p.close && b.close >= p.open && body > pBody) add("Bullish engulfing", fell ? "Bullish" : "Neutral", `A green body swallowed the previous red body${fell ? " after a fall" : ""}.`);
  if (p.close > p.open && b.close < b.open && b.open >= p.close && b.close <= p.open && body > pBody) add("Bearish engulfing", rose ? "Bearish" : "Neutral", `A red body swallowed the previous green body${rose ? " after a rise" : ""}.`);
  if (p.close < p.open && pBody >= 0.6 * a && b.close > b.open && b.open < p.low && b.close > (p.open + p.close) / 2 && b.close < p.open && fell) add("Piercing line", "Bullish", "Opened below the previous low and closed above the middle of its red body.");
  if (p.close > p.open && pBody >= 0.6 * a && b.close < b.open && b.open > p.high && b.close < (p.open + p.close) / 2 && b.close > p.open && rose) add("Dark cloud cover", "Bearish", "Opened above the previous high and closed below the middle of its green body.");
  if (b.high < p.high && b.low > p.low) add("Inside bar", "Neutral", `Range inside the previous day's (${fmt(p.low)}–${fmt(p.high)}): a pause. A close beyond either end sets the direction.`);
  const ppBody = Math.abs(pp.close - pp.open), mid = (pp.open + pp.close) / 2;
  const fell3 = pp.close < c[i - 6].close, rose3 = pp.close > c[i - 6].close;
  if (pp.close < pp.open && ppBody >= 0.6 * a && pBody <= 0.35 * ppBody && b.close > b.open && b.close > mid && fell3) add("Morning star", "Bullish", "Big red day, a small pause day, then a green day closing well into the red body: a possible bottom.");
  if (pp.close > pp.open && ppBody >= 0.6 * a && pBody <= 0.35 * ppBody && b.close < b.open && b.close < mid && rose3) add("Evening star", "Bearish", "Big green day, a small pause day, then a red day closing well into the green body: a possible top.");
  return out;
}

/* ---------------- breakouts that can be checked at any bar ---------------- */

function breakoutsAt(c: Candle[], i: number, vol20: (number | null)[], volOf: (i: number) => number): CandleHit[] {
  if (i < 21) return [];
  const w = c.slice(i - 20, i);
  const hi = Math.max(...w.map((b) => b.high)), lo = Math.min(...w.map((b) => b.low));
  const v = vol20[i - 1] ? volOf(i) / (vol20[i - 1] as number) : 1;
  const out: CandleHit[] = [];
  if (c[i].close > hi && c[i - 1].close <= hi) out.push(v >= 1.5
    ? { name: "20-day breakout on volume", bias: "Bullish", key: "brk:up:vol", detail: `Closed above the 20-day high ${fmt(hi)} on ${v.toFixed(1)}× normal volume.` }
    : { name: "20-day breakout, weak volume", bias: "Bullish", key: "brk:up:weak", detail: `Closed above the 20-day high ${fmt(hi)} but volume was only ${v.toFixed(1)}× normal: unconfirmed, these fail more often.` });
  if (c[i].close < lo && c[i - 1].close >= lo) out.push(v >= 1.5
    ? { name: "20-day breakdown on volume", bias: "Bearish", key: "brk:dn:vol", detail: `Closed below the 20-day low ${fmt(lo)} on ${v.toFixed(1)}× normal volume.` }
    : { name: "20-day breakdown, weak volume", bias: "Bearish", key: "brk:dn:weak", detail: `Closed below the 20-day low ${fmt(lo)} on ${v.toFixed(1)}× normal volume.` });
  return out;
}

/* ---------------- how the same pattern did before ---------------- */

function pastOutcome(c: Candle[], key: string, bias: Bias, days: number, detect: (i: number) => CandleHit[]): PastOutcome | undefined {
  if (bias === "Neutral") return undefined;
  const dir = bias === "Bullish" ? 1 : -1;
  let n = 0, wins = 0, sum = 0, base = 0, baseN = 0;
  for (let i = 30; i < c.length - days; i++) {
    const move = ((c[i + days].close - c[i].close) / c[i].close) * 100 * dir;
    baseN++; if (move > 0) base++;
    // Same pattern in the same context: a dragonfly doji after a fall is not the one in mid-range.
    if (!detect(i).some((h) => h.key === key && h.bias === bias)) continue;
    n++; sum += move; if (move > 0) wins++;
  }
  if (!n) return { n: 0, winRate: 0, avgMovePct: 0, baseRate: baseN ? Math.round((base * 100) / baseN) : 0, days };
  return { n, winRate: Math.round((wins * 100) / n), avgMovePct: r2(sum / n), baseRate: Math.round((base * 100) / baseN), days };
}

/* ---------------- zones and trendlines ---------------- */

function zonesFrom(c: Candle[], a: number): Zone[] {
  const from = Math.max(0, c.length - 250);
  const { highs, lows } = swings(c, 3, from);
  const pts = [...highs, ...lows].map((s) => ({ price: s.price, date: c[s.i].date })).sort((x, y) => x.price - y.price);
  const tol = Math.max(0.5 * a, pts.length ? pts[0].price * 0.004 : 0);
  const clusters: { low: number; high: number; n: number; last: string }[] = [];
  for (const p of pts) {
    const cl = clusters[clusters.length - 1];
    if (cl && p.price - cl.low <= tol) { cl.high = p.price; cl.n++; if (p.date > cl.last) cl.last = p.date; }
    else clusters.push({ low: p.price, high: p.price, n: 1, last: p.date });
  }
  const price = c[c.length - 1].close;
  const zones = clusters.filter((z) => z.n >= 2).map((z): Zone => {
    const pad = Math.max(0, (0.25 * a - (z.high - z.low)) / 2);
    const low = r2(z.low - pad), high = r2(z.high + pad);
    return { kind: (low + high) / 2 <= price ? "Support" : "Resistance", low, high, touches: z.n, lastDate: z.last };
  });
  const sup = zones.filter((z) => z.kind === "Support").sort((x, y) => y.high - x.high).slice(0, 3);
  const res = zones.filter((z) => z.kind === "Resistance").sort((x, y) => x.low - y.low).slice(0, 3);
  return [...res.reverse(), ...sup];
}

function bestLine(c: Candle[], pts: Swing[], kind: "Support" | "Resistance", a: number): Trendline | null {
  const n = c.length, tol = 0.3 * a;
  let best: (Trendline & { score: number }) | null = null;
  for (let x = 0; x < pts.length; x++) {
    for (let y = x + 1; y < pts.length; y++) {
      const A = pts[x], B = pts[y];
      if (B.i - A.i < 5 || B.i < n - 60) continue;
      if (kind === "Support" ? B.price <= A.price : B.price >= A.price) continue; // rising support, falling resistance
      const slope = (B.price - A.price) / (B.i - A.i);
      if (Math.abs(slope) < A.price * 0.0005) continue; // nearly flat: that is a horizontal zone, not a trendline
      const at = (i: number) => A.price + slope * (i - A.i);
      // The line must hold from A until a few bars ago (a break in the last 3 bars is what we look for).
      let ok = true;
      for (let i = A.i; i < n - 3 && ok; i++) ok = kind === "Support" ? c[i].close >= at(i) - tol : c[i].close <= at(i) + tol;
      if (!ok) continue;
      const touches = pts.filter((s) => s.i >= A.i && Math.abs(s.price - at(s.i)) <= tol).length;
      const now = at(n - 1);
      if (now <= 0) continue;
      const broken = kind === "Support" ? c[n - 1].close < now - 0.25 * a : c[n - 1].close > now + 0.25 * a;
      const score = touches * 10 + B.i / n;
      if (!best || score > best.score) best = { kind, i1: A.i, p1: r2(A.price), i2: B.i, p2: r2(B.price), d1: c[A.i].date, d2: c[B.i].date, now: r2(now), touches, broken, score };
    }
  }
  if (!best) return null;
  const { score: _s, ...line } = best;
  void _s;
  return line;
}

/* ---------------- chart patterns ---------------- */

function regression(pts: Swing[]) {
  const n = pts.length, mx = pts.reduce((s, p) => s + p.i, 0) / n, my = pts.reduce((s, p) => s + p.price, 0) / n;
  const den = pts.reduce((s, p) => s + (p.i - mx) ** 2, 0) || 1;
  const slope = pts.reduce((s, p) => s + (p.i - mx) * (p.price - my), 0) / den;
  return { slope, at: (i: number) => my + slope * (i - mx) };
}

function triangle(c: Candle[], a: number): PatternHit | null {
  const n = c.length, from = n - 50;
  if (from < 10) return null;
  const { highs, lows } = swings(c, 3, from);
  if (highs.length < 2 || lows.length < 2) return null;
  const H = regression(highs.slice(-3)), L = regression(lows.slice(-3));
  const price = c[n - 1].close, flat = price * 0.0004;
  const hs = H.slope > flat ? 1 : H.slope < -flat ? -1 : 0, ls = L.slope > flat ? 1 : L.slope < -flat ? -1 : 0;
  const start = Math.min(highs.at(-3)?.i ?? highs[0].i, lows.at(-3)?.i ?? lows[0].i);
  const widthStart = H.at(start) - L.at(start), widthNow = H.at(n - 1) - L.at(n - 1);
  if (widthNow <= 0 || widthStart <= 0) return null;
  let name = "", bias: Bias = "Neutral";
  if (hs === 0 && ls === 1) { name = "Ascending triangle"; bias = "Bullish"; }
  else if (hs === -1 && ls === 0) { name = "Descending triangle"; bias = "Bearish"; }
  else if (hs === -1 && ls === 1) { name = "Symmetrical triangle"; bias = "Neutral"; }
  else if (hs === 0 && ls === 0 && widthNow < 6 * a) { name = "Rectangle (trading range)"; bias = "Neutral"; }
  else return null;
  if (name !== "Rectangle (trading range)" && widthNow > widthStart * 0.8) return null; // not converging
  const up = H.at(n - 1), dn = L.at(n - 1);
  const status = price > up + 0.1 * a ? "Confirmed" : price < dn - 0.1 * a ? "Confirmed" : "Forming";
  const dir: Bias = price > up + 0.1 * a ? "Bullish" : price < dn - 0.1 * a ? "Bearish" : bias;
  return {
    name, kind: "Chart pattern", bias: dir, date: c[n - 1].date, status,
    detail: status === "Confirmed"
      ? `Closed ${dir === "Bullish" ? "above" : "below"} the pattern (${fmt(dn)}–${fmt(up)}). Measured move: about ${fmt(widthStart)} from the break.`
      : `Upper line now ${fmt(up)}, lower line ${fmt(dn)}. Wait for a close outside the lines, ideally on high volume.`,
  };
}

function doubles(c: Candle[], a: number): PatternHit[] {
  const n = c.length, out: PatternHit[] = [];
  const { highs, lows } = swings(c, 5, Math.max(0, n - 150));
  const price = c[n - 1].close;
  const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(0.015 * x, 0.5 * a);
  const tops = highs.slice(-4);
  for (let x = tops.length - 2; x >= 0 && !out.some((h) => h.name.startsWith("Double top")); x--) {
    const A = tops[x], B = tops[tops.length - 1];
    if (B.i - A.i < 10 || B.i < n - 40 || !near(A.price, B.price)) continue;
    const between = c.slice(A.i + 1, B.i);
    const trough = Math.min(...between.map((b) => b.low)), peak = Math.max(A.price, B.price);
    if (Math.max(...between.map((b) => b.high)) > peak * 1.005 || (peak - trough) < Math.max(0.03 * peak, 1.5 * a)) continue;
    if (Math.max(...c.slice(B.i + 1).map((b) => b.high), 0) > peak * 1.01) continue;
    if (Math.min(...c.slice(B.i + 1).map((b) => b.low), Infinity) <= trough - (peak - trough)) continue; // target already reached: played out
    const confirmed = price < trough;
    out.push({ name: "Double top", kind: "Chart pattern", bias: "Bearish", date: c[B.i].date, status: confirmed ? "Confirmed" : "Forming",
      detail: `Two peaks near ${fmt(peak)} (${c[A.i].date} and ${c[B.i].date}) with a low of ${fmt(trough)} between. ${confirmed ? `Broke that low: measured target about ${fmt(trough - (peak - trough))}.` : `Only confirmed on a close below ${fmt(trough)}.`}` });
  }
  const bots = lows.slice(-4);
  for (let x = bots.length - 2; x >= 0 && !out.some((h) => h.name.startsWith("Double bottom")); x--) {
    const A = bots[x], B = bots[bots.length - 1];
    if (B.i - A.i < 10 || B.i < n - 40 || !near(A.price, B.price)) continue;
    const between = c.slice(A.i + 1, B.i);
    const crest = Math.max(...between.map((b) => b.high)), floor = Math.min(A.price, B.price);
    if (Math.min(...between.map((b) => b.low)) < floor * 0.995 || (crest - floor) < Math.max(0.03 * floor, 1.5 * a)) continue;
    if (Math.min(...c.slice(B.i + 1).map((b) => b.low), Infinity) < floor * 0.99) continue;
    if (Math.max(...c.slice(B.i + 1).map((b) => b.high), 0) >= crest + (crest - floor)) continue; // target already reached: played out
    const confirmed = price > crest;
    out.push({ name: "Double bottom", kind: "Chart pattern", bias: "Bullish", date: c[B.i].date, status: confirmed ? "Confirmed" : "Forming",
      detail: `Two lows near ${fmt(floor)} (${c[A.i].date} and ${c[B.i].date}) with a high of ${fmt(crest)} between. ${confirmed ? `Broke above that high: measured target about ${fmt(crest + (crest - floor))}.` : `Only confirmed on a close above ${fmt(crest)}.`}` });
  }
  return out;
}

function flag(c: Candle[], a: number): PatternHit | null {
  const n = c.length;
  for (let p = n - 4; p >= n - 16 && p > 12; p--) {
    for (let s = p - 3; s >= p - 10; s--) {
      const move = c[p].close - c[s].close;
      if (Math.abs(move) < 2.5 * a || Math.abs(move) / c[s].close < 0.06) continue;
      const up = move > 0;
      const cons = c.slice(p + 1, n - 1);
      if (cons.length < 2) continue;
      const hi = Math.max(...cons.map((b) => b.high)), lo = Math.min(...cons.map((b) => b.low));
      const poleEnd = up ? Math.max(...c.slice(s, p + 1).map((b) => b.high)) : Math.min(...c.slice(s, p + 1).map((b) => b.low));
      const retrace = up ? (poleEnd - lo) / move : (hi - poleEnd) / -move;
      if (retrace > 0.5 || hi - lo > 0.6 * Math.abs(move)) continue;
      const last = c[n - 1];
      const broke = up ? last.close > hi : last.close < lo;
      return {
        name: up ? "Bull flag" : "Bear flag", kind: "Chart pattern", bias: up ? "Bullish" : "Bearish", date: last.date, status: broke ? "Confirmed" : "Forming",
        detail: `A sharp ${up ? "rise" : "fall"} of ${fmt(Math.abs(move))} (${c[s].date} to ${c[p].date}), then a tight pause between ${fmt(lo)} and ${fmt(hi)}. ${broke ? `Broke ${up ? "above" : "below"} the pause: the pole's length again is the usual target (${fmt(up ? hi + move : lo + move)}).` : `A close ${up ? "above" : "below"} ${fmt(up ? hi : lo)} would confirm it.`}`,
      };
    }
  }
  return null;
}

function vcp(c: Candle[], vol20: (number | null)[], sma50: (number | null)[]): PatternHit | null {
  const n = c.length;
  const { highs, lows } = swings(c, 3, Math.max(0, n - 120));
  const pulls: { h: Swing; depth: number }[] = [];
  for (const h of highs) {
    const l = lows.find((x) => x.i > h.i);
    if (l) pulls.push({ h, depth: (h.price - l.price) / h.price });
  }
  const last3 = pulls.slice(-3);
  if (last3.length < 3) return null;
  const shrinking = last3[0].depth > last3[1].depth && last3[1].depth > last3[2].depth && last3[2].depth <= 0.1;
  const s50 = sma50[n - 1];
  const quiet = c.slice(-10).reduce((s, b) => s + b.volume, 0) / 10 < (vol20[n - 1] ?? Infinity);
  if (!shrinking || s50 == null || c[n - 1].close < s50 || !quiet) return null;
  const pivot = last3[2].h.price, broke = c[n - 1].close > pivot;
  return {
    name: "Volatility contraction (VCP-like)", kind: "Chart pattern", bias: "Bullish", date: c[n - 1].date, status: broke ? "Confirmed" : "Forming",
    detail: `Pullbacks shrank ${last3.map((p) => `${(p.depth * 100).toFixed(0)}%`).join(" → ")} with volume drying up, above the 50-day average. ${broke ? `Closed above the pivot ${fmt(pivot)}.` : `Pivot to watch: ${fmt(pivot)} (buy only on a close above it with volume).`}`,
  };
}

function structureOf(c: Candle[]): string {
  const { highs, lows } = swings(c, 3, Math.max(0, c.length - 120));
  if (highs.length < 2 || lows.length < 2) return "Not enough swings to read the structure.";
  const [h1, h2] = highs.slice(-2), [l1, l2] = lows.slice(-2);
  const hh = h2.price > h1.price, hl = l2.price > l1.price;
  const tail = `(highs ${fmt(h1.price)} → ${fmt(h2.price)}, lows ${fmt(l1.price)} → ${fmt(l2.price)})`;
  const close = c[c.length - 1].close;
  if (hh && hl && close < l2.price) return `The uptrend structure is broken: after higher highs and higher lows ${tail}, price closed at ${fmt(close)}, below the last higher low. Treat the trend as damaged until a new higher low forms.`;
  if (!hh && !hl && close > h2.price) return `The downtrend structure is broken: after lower highs and lower lows ${tail}, price closed at ${fmt(close)}, above the last lower high. A first sign of a turn, not yet an uptrend.`;
  if (hh && hl) return `Higher highs and higher lows: an uptrend structure ${tail}. It stays intact while price holds above ${fmt(l2.price)}.`;
  if (!hh && !hl) return `Lower highs and lower lows: a downtrend structure ${tail}. It turns only once price clears ${fmt(h2.price)}.`;
  if (!hh && hl) return `Lower high but higher low: the range is narrowing ${tail}. Watch which side breaks.`;
  return `Higher high but lower low: swings are widening, a volatile, directionless phase ${tail}.`;
}

function stageOf(c: Candle[]): PatternReport["stage"] {
  const w = weekly(c);
  if (w.length < 40) return null;
  const ma = sma(w.map((b) => b.close), 30);
  const now = ma[ma.length - 1], prev = ma[ma.length - 5], older = ma[ma.length - 21];
  if (now == null || prev == null) return null;
  const slope = (now - prev) / prev, price = w[w.length - 1].close;
  const ma30 = fmt(now);
  if (slope > 0.005 && price > now) return { stage: 2, label: `Stage 2 (advancing): price above a rising 30-week average (${ma30}). The stage to own stocks in.` };
  if (slope < -0.005 && price < now) return { stage: 4, label: `Stage 4 (declining): price below a falling 30-week average (${ma30}). The stage to avoid buying.` };
  const fromAbove = older != null && older < now;
  if (Math.abs(slope) <= 0.005) return fromAbove
    ? { stage: 3, label: `Stage 3 (topping): the 30-week average (${ma30}) has flattened after a rise. Tighten stops; no new buys.` }
    : { stage: 1, label: `Stage 1 (basing): the 30-week average (${ma30}) has flattened after a fall. Wait for a breakout into Stage 2.` };
  return price > now
    ? { stage: 1, label: `Late Stage 1 / early Stage 2: price is back above a still-falling 30-week average (${ma30}). Not confirmed until the average turns up.` }
    : { stage: 3, label: `Stage 3 / early Stage 4 risk: price has slipped below a still-rising 30-week average (${ma30}).` };
}

function divergence(c: Candle[], r: (number | null)[]): PatternHit[] {
  const n = c.length, out: PatternHit[] = [];
  const { highs, lows } = swings(c, 3, Math.max(0, n - 60));
  const [a, b] = highs.slice(-2);
  if (a && b && b.i >= n - 15 && b.price > a.price && r[a.i] != null && r[b.i] != null && (r[b.i] as number) < (r[a.i] as number) - 3)
    out.push({ name: "Bearish RSI divergence", kind: "Divergence", bias: "Bearish", date: c[b.i].date, detail: `Price made a higher high (${fmt(a.price)} → ${fmt(b.price)}) but RSI made a lower one (${(r[a.i] as number).toFixed(0)} → ${(r[b.i] as number).toFixed(0)}): the push is losing strength.` });
  const [x, y] = lows.slice(-2);
  if (x && y && y.i >= n - 15 && y.price < x.price && r[x.i] != null && r[y.i] != null && (r[y.i] as number) > (r[x.i] as number) + 3)
    out.push({ name: "Bullish RSI divergence", kind: "Divergence", bias: "Bullish", date: c[y.i].date, detail: `Price made a lower low (${fmt(x.price)} → ${fmt(y.price)}) but RSI made a higher one (${(r[x.i] as number).toFixed(0)} → ${(r[y.i] as number).toFixed(0)}): selling is losing strength.` });
  return out;
}

/**
 * Read the chart. `days` is how far ahead past outcomes are measured (1 for intraday, 10 for swings).
 * During market hours pass `lastBarFraction` (share of the session gone, 0–1): today's volume is then
 * projected to a full day before comparing it with normal volume.
 */
export function detectPatterns(c: Candle[], days = 10, opts: { lastBarFraction?: number } = {}): PatternReport {
  const n = c.length;
  if (n < 40) return { hits: [], zones: [], trendlines: [], structure: "Not enough history.", stage: null };
  const atrS = atr(c), a = atrS[n - 1] ?? c[n - 1].close * 0.02;
  const vol20 = sma(c.map((b) => b.volume), 20), sma50 = sma(c.map((b) => b.close), 50), r = rsi(c.map((b) => b.close));
  const hits: PatternHit[] = [];
  const frac = Math.min(1, Math.max(0.1, opts.lastBarFraction ?? 1));
  const volOf = (i: number) => (i === n - 1 ? c[i].volume / frac : c[i].volume);

  // Recent candlesticks and breakouts (last 3 sessions), each with how it did in this stock before.
  const detectAt = (i: number) => [...candlesAt(c, i, atrS[i] ?? a), ...breakoutsAt(c, i, vol20, volOf)];
  for (let i = n - 3; i < n; i++) {
    for (const h of detectAt(i)) {
      const isCandle = h.key.startsWith("candle:");
      let status: PatternHit["status"];
      if (isCandle && h.bias !== "Neutral") {
        // Candles need the next session to agree: close beyond the pattern day's close in its direction.
        if (i === n - 1) status = "Needs confirmation";
        else status = (h.bias === "Bullish" ? c[i + 1].close > c[i].close : c[i + 1].close < c[i].close) ? "Confirmed" : "Failed";
      }
      hits.push({ name: h.name, kind: isCandle ? "Candlestick" : "Breakout", bias: h.bias, date: c[i].date, detail: h.detail, status, key: h.key, history: pastOutcome(c, h.key, h.bias, days, detectAt) });
    }
  }

  // Supertrend flip in the last 3 sessions.
  const st = supertrend(c);
  for (let i = n - 3; i < n; i++) {
    if (st.up[i] != null && st.up[i - 1] != null && st.up[i] !== st.up[i - 1]) {
      const up = st.up[i] as boolean;
      const key = up ? "st:up" : "st:down";
      const flipAt = (j: number): CandleHit[] => (st.up[j] != null && st.up[j - 1] != null && st.up[j] !== st.up[j - 1] ? [{ name: "", bias: st.up[j] ? "Bullish" : "Bearish", key: st.up[j] ? "st:up" : "st:down", detail: "" }] : []);
      hits.push({ name: `Supertrend turned ${up ? "up" : "down"}`, kind: "Breakout", bias: up ? "Bullish" : "Bearish", date: c[i].date, key, detail: `Price closed ${up ? "above" : "below"} the Supertrend line: the trailing trend flipped.`, history: pastOutcome(c, key, up ? "Bullish" : "Bearish", days, flipAt) });
    }
  }

  const zones = zonesFrom(c, a);
  // Breaks of a support/resistance zone in the last 3 sessions.
  const last = c[n - 1], vNow = vol20[n - 2] ? volOf(n - 1) / (vol20[n - 2] as number) : 1;
  for (const z of zones) {
    const before = c[n - 4]?.close ?? last.close;
    if (z.kind === "Support" && before < z.low && last.close > z.high)
      hits.push({ name: "Broke above a resistance zone", kind: "Breakout", bias: "Bullish", date: last.date, status: vNow >= 1.5 ? "Confirmed" : "Needs confirmation", detail: `Cleared ${fmt(z.low)}–${fmt(z.high)} (${z.touches} earlier turns there) on ${vNow.toFixed(1)}× volume. Old resistance often becomes support on a pullback.` });
    if (z.kind === "Resistance" && before > z.high && last.close < z.low)
      hits.push({ name: "Broke below a support zone", kind: "Breakout", bias: "Bearish", date: last.date, status: vNow >= 1.5 ? "Confirmed" : "Needs confirmation", detail: `Lost ${fmt(z.low)}–${fmt(z.high)} (${z.touches} earlier turns there) on ${vNow.toFixed(1)}× volume. Old support often becomes resistance on a bounce.` });
  }

  const sw = swings(c, 3, Math.max(0, n - 120));
  const trendlines = [bestLine(c, sw.lows, "Support", a), bestLine(c, sw.highs, "Resistance", a)].filter((x): x is Trendline => !!x);
  for (const t of trendlines) {
    if (t.broken) hits.push({ name: t.kind === "Support" ? "Broke a rising trendline" : "Broke above a falling trendline", kind: "Trendline", bias: t.kind === "Support" ? "Bearish" : "Bullish", date: last.date, status: vNow >= 1.2 ? "Confirmed" : "Needs confirmation", detail: `Line from ${t.d1} (${fmt(t.p1)}) through ${t.d2} (${fmt(t.p2)}), ${t.touches} touches, now at ${fmt(t.now)}; closed ${t.kind === "Support" ? "below" : "above"} it on ${vNow.toFixed(1)}× volume.` });
  }

  const tri = triangle(c, a);
  if (tri) hits.push(tri);
  hits.push(...doubles(c, a));
  const fl = flag(c, a);
  if (fl) hits.push(fl);
  const v = vcp(c, vol20, sma50);
  if (v) hits.push(v);
  hits.push(...divergence(c, r));

  return { hits, zones, trendlines, structure: structureOf(c), stage: stageOf(c) };
}

/** Plain-text summary for AI prompts. */
export function patternsPrompt(p: PatternReport): string {
  const hist = (h?: PastOutcome) => (h ? (h.n ? `; in this stock's past ${h.n} cases it moved that way ${h.days} sessions later ${h.winRate}% of the time (avg ${h.avgMovePct >= 0 ? "+" : ""}${h.avgMovePct}%), vs ${h.baseRate}% for any day` : "; never seen before in this stock's stored history") : "");
  const lines = [
    `- Structure: ${p.structure}`,
    p.stage ? `- Weinstein stage: ${p.stage.label}` : "",
    ...p.zones.map((z) => `- ${z.kind} zone ${fmt(z.low)}–${fmt(z.high)} (${z.touches} swing turns, last ${z.lastDate})`),
    ...p.trendlines.map((t) => `- ${t.kind === "Support" ? "Rising support" : "Falling resistance"} trendline: ${t.d1} ${fmt(t.p1)} → ${t.d2} ${fmt(t.p2)}, ${t.touches} touches, now ${fmt(t.now)}${t.broken ? " (BROKEN)" : ""}`),
    ...p.hits.map((h) => `- ${h.date} ${h.name} [${h.kind}, ${h.bias}${h.status ? `, ${h.status}` : ""}]: ${h.detail}${hist(h.history)}`),
  ].filter(Boolean);
  return lines.join("\n");
}
