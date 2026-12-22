import type { Candle, MetricRow } from "./types";

type N = number | null;

export function sma(v: number[], n: number): N[] {
  const out: N[] = [];
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i];
    if (i >= n) sum -= v[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

export function ema(v: number[], n: number): N[] {
  const out: N[] = [];
  const k = 2 / (n + 1);
  let prev: number | null = null;
  for (let i = 0; i < v.length; i++) {
    if (i < n - 1) { out.push(null); continue; }
    if (prev === null) prev = v.slice(0, n).reduce((a, b) => a + b, 0) / n;
    else prev = v[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(close: number[], n = 14): N[] {
  const out: N[] = [null];
  let gain = 0, loss = 0;
  for (let i = 1; i < close.length; i++) {
    const ch = close[i] - close[i - 1];
    const g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= n) {
      gain += g; loss += l;
      if (i === n) { gain /= n; loss /= n; out.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)); }
      else out.push(null);
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
      out.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    }
  }
  return out;
}

export function macd(close: number[]) {
  const e12 = ema(close, 12), e26 = ema(close, 26);
  const line = close.map((_, i) => (e12[i] != null && e26[i] != null ? (e12[i] as number) - (e26[i] as number) : null));
  const start = line.findIndex((x) => x != null);
  const sig: N[] = line.map(() => null);
  if (start >= 0) {
    const e = ema(line.slice(start) as number[], 9);
    e.forEach((x, i) => (sig[start + i] = x));
  }
  const hist = line.map((x, i) => (x != null && sig[i] != null ? x - (sig[i] as number) : null));
  return { line, signal: sig, hist };
}

/** Money Flow Index: volume-weighted RSI of typical price. */
export function mfi(c: Candle[], n = 14): N[] {
  const tp = c.map((b) => (b.high + b.low + b.close) / 3);
  const out: N[] = [];
  for (let i = 0; i < c.length; i++) {
    if (i < n) { out.push(null); continue; }
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const flow = tp[j] * c[j].volume;
      if (tp[j] > tp[j - 1]) pos += flow; else if (tp[j] < tp[j - 1]) neg += flow;
    }
    out.push(neg === 0 ? 100 : 100 - 100 / (1 + pos / neg));
  }
  return out;
}

export function obv(c: Candle[]): number[] {
  const out = [0];
  for (let i = 1; i < c.length; i++) {
    const d = c[i].close > c[i - 1].close ? c[i].volume : c[i].close < c[i - 1].close ? -c[i].volume : 0;
    out.push(out[i - 1] + d);
  }
  return out;
}

export function atr(c: Candle[], n = 14): N[] {
  const tr = c.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - c[i - 1].close), Math.abs(b.low - c[i - 1].close))));
  const out: N[] = [];
  let prev: number | null = null;
  for (let i = 0; i < tr.length; i++) {
    if (i < n - 1) { out.push(null); continue; }
    prev = prev === null ? tr.slice(0, n).reduce((a, b) => a + b, 0) / n : (prev * (n - 1) + tr[i]) / n;
    out.push(prev);
  }
  return out;
}

const last = <T,>(a: T[]) => a[a.length - 1];
const f = (v: number, d = 2) => v.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });

export interface TechSnapshot {
  price: number;
  sma20: N; sma50: N; sma200: N;
  rsi: N; macd: N; macdSignal: N; macdHist: N; macdHistPrev: N;
  mfi: N; atr: N;
  obvTrend: "Rising" | "Falling" | "Flat";
  volRatio: N; // today's volume vs 20-day average
  high20: number; low20: number; high52: number; low52: number;
  pivot: { p: number; r1: number; r2: number; s1: number; s2: number };
  change1m: N; change3m: N; change6m: N;
  trend: "Uptrend" | "Downtrend" | "Sideways";
}

export function snapshot(c: Candle[]): TechSnapshot {
  const close = c.map((b) => b.close);
  const s20 = sma(close, 20), s50 = sma(close, 50), s200 = sma(close, 200);
  const r = rsi(close), m = macd(close), mf = mfi(c), a = atr(c), ob = obv(c);
  const vol20 = sma(c.map((b) => b.volume), 20);
  const price = last(close);
  const lb = last(c);
  const p = (lb.high + lb.low + lb.close) / 3;
  const tail = (n: number) => c.slice(-n);
  const pct = (n: number) => (c.length > n ? ((price - close[close.length - 1 - n]) / close[close.length - 1 - n]) * 100 : null);
  const obvNow = last(ob), obvPrev = ob[Math.max(0, ob.length - 21)];
  const obvRange = Math.max(...ob.slice(-60)) - Math.min(...ob.slice(-60)) || 1;
  const ls50 = last(s50), ls200 = last(s200);
  const trend =
    ls50 != null && price > ls50 && (ls200 == null || ls50 > ls200) ? "Uptrend"
      : ls50 != null && price < ls50 && (ls200 == null || ls50 < ls200) ? "Downtrend" : "Sideways";
  return {
    price,
    sma20: last(s20), sma50: ls50, sma200: ls200,
    rsi: last(r), macd: last(m.line), macdSignal: last(m.signal), macdHist: last(m.hist), macdHistPrev: m.hist[m.hist.length - 2] ?? null,
    mfi: last(mf), atr: last(a),
    obvTrend: (obvNow - obvPrev) / obvRange > 0.15 ? "Rising" : (obvNow - obvPrev) / obvRange < -0.15 ? "Falling" : "Flat",
    volRatio: last(vol20) ? lb.volume / (last(vol20) as number) : null,
    high20: Math.max(...tail(20).map((b) => b.high)), low20: Math.min(...tail(20).map((b) => b.low)),
    high52: Math.max(...tail(250).map((b) => b.high)), low52: Math.min(...tail(250).map((b) => b.low)),
    pivot: { p, r1: 2 * p - lb.low, s1: 2 * p - lb.high, r2: p + (lb.high - lb.low), s2: p - (lb.high - lb.low) },
    change1m: pct(21), change3m: pct(63), change6m: pct(126),
    trend,
  };
}

/** Rule-based 0-100 technical score. Same rules for every stock so results can be compared later. */
export function techScore(s: TechSnapshot) {
  let sc = 50;
  if (s.sma50 != null) sc += s.price > s.sma50 ? 10 : -10;
  if (s.sma200 != null) sc += s.price > s.sma200 ? 10 : -10;
  if (s.sma50 != null && s.sma200 != null) sc += s.sma50 > s.sma200 ? 5 : -5;
  if (s.rsi != null) sc += s.rsi >= 50 && s.rsi <= 70 ? 10 : s.rsi > 75 ? -5 : s.rsi < 40 ? -10 : 0;
  if (s.macd != null && s.macdSignal != null) sc += s.macd > s.macdSignal ? 8 : -8;
  if (s.macdHist != null && s.macdHistPrev != null) sc += s.macdHist > s.macdHistPrev ? 4 : -4;
  if (s.mfi != null) sc += s.mfi > 60 ? 4 : s.mfi < 40 ? -4 : 0;
  sc += s.obvTrend === "Rising" ? 4 : s.obvTrend === "Falling" ? -4 : 0;
  return Math.max(0, Math.min(100, Math.round(sc)));
}

export function techRows(s: TechSnapshot): MetricRow[] {
  const rows: MetricRow[] = [];
  const vsMa = (label: string, ma: N) => {
    if (ma == null) return;
    const d = ((s.price - ma) / ma) * 100;
    rows.push({ label, value: f(ma), signal: s.price >= ma ? "Bullish" : "Bearish", note: `Price ${d >= 0 ? "+" : ""}${f(d, 1)}% from it` });
  };
  rows.push({ label: "Trend", value: s.trend, signal: s.trend === "Uptrend" ? "Bullish" : s.trend === "Downtrend" ? "Bearish" : "Neutral", note: "From price vs 50 and 200 DMA" });
  vsMa("20 DMA", s.sma20);
  vsMa("50 DMA", s.sma50);
  vsMa("200 DMA", s.sma200);
  if (s.rsi != null)
    rows.push({ label: "RSI (14)", value: f(s.rsi, 1), signal: s.rsi > 70 ? "Caution" : s.rsi < 30 ? "Caution" : s.rsi >= 50 ? "Bullish" : "Bearish", note: s.rsi > 70 ? "Overbought" : s.rsi < 30 ? "Oversold" : s.rsi >= 50 ? "Momentum positive" : "Momentum weak" });
  if (s.macd != null && s.macdSignal != null)
    rows.push({ label: "MACD (12,26,9)", value: `${f(s.macd)} / ${f(s.macdSignal)}`, signal: s.macd > s.macdSignal ? "Bullish" : "Bearish", note: `Histogram ${s.macdHist != null && s.macdHistPrev != null && s.macdHist > s.macdHistPrev ? "rising" : "falling"}` });
  if (s.atr != null) rows.push({ label: "ATR (14)", value: f(s.atr), signal: "Neutral", note: `${f((s.atr / s.price) * 100, 1)}% daily range` });
  rows.push({ label: "20-day range", value: `${f(s.low20)} – ${f(s.high20)}`, signal: s.price >= s.high20 * 0.99 ? "Bullish" : s.price <= s.low20 * 1.01 ? "Bearish" : "Neutral", note: s.price >= s.high20 * 0.99 ? "At 20-day high" : s.price <= s.low20 * 1.01 ? "At 20-day low" : "" });
  rows.push({ label: "52-week range", value: `${f(s.low52, 0)} – ${f(s.high52, 0)}`, signal: "Neutral", note: `${f(((s.price - s.high52) / s.high52) * 100, 1)}% from high` });
  rows.push({ label: "Pivot (next session)", value: f(s.pivot.p), signal: s.price >= s.pivot.p ? "Bullish" : "Bearish", note: `S1 ${f(s.pivot.s1)} · R1 ${f(s.pivot.r1)}` });
  const ch = (l: string, v: N) => v != null && rows.push({ label: l, value: `${v >= 0 ? "+" : ""}${f(v, 1)}%`, signal: v >= 0 ? "Bullish" : "Bearish" });
  ch("1-month return", s.change1m);
  ch("3-month return", s.change3m);
  ch("6-month return", s.change6m);
  return rows;
}

export function flowRows(s: TechSnapshot): MetricRow[] {
  const rows: MetricRow[] = [];
  if (s.mfi != null) rows.push({ label: "Money Flow Index (14)", value: f(s.mfi, 1), signal: s.mfi > 80 ? "Caution" : s.mfi < 20 ? "Caution" : s.mfi >= 50 ? "Bullish" : "Bearish", note: s.mfi > 80 ? "Heavy buying, may be stretched" : s.mfi < 20 ? "Heavy selling, may be washed out" : "Computed from daily price and volume" });
  rows.push({ label: "On-balance volume (1 month)", value: s.obvTrend, signal: s.obvTrend === "Rising" ? "Bullish" : s.obvTrend === "Falling" ? "Bearish" : "Neutral", note: "Accumulation vs distribution" });
  if (s.volRatio != null) rows.push({ label: "Volume vs 20-day avg", value: `${f(s.volRatio, 2)}×`, signal: s.volRatio > 1.5 ? "Caution" : "Neutral", note: s.volRatio > 1.5 ? "Unusual activity" : "" });
  return rows;
}
