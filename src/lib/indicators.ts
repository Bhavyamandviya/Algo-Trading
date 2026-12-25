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

/** Moving average of a series that may start with nulls. */
function smaN(v: N[], n: number): N[] {
  return v.map((_, i) => {
    if (i < n - 1) return null;
    const w = v.slice(i - n + 1, i + 1);
    return w.every((x) => x != null) ? (w as number[]).reduce((a, b) => a + b, 0) / n : null;
  });
}

/** Bollinger Bands: 20-day average ± 2 standard deviations. Width shows how quiet or wild the stock is. */
export function bollinger(close: number[], n = 20, k = 2) {
  const mid = sma(close, n);
  const upper: N[] = [], lower: N[] = [], width: N[] = [];
  close.forEach((_, i) => {
    const m = mid[i];
    if (m == null) { upper.push(null); lower.push(null); width.push(null); return; }
    const w = close.slice(i - n + 1, i + 1);
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / n);
    upper.push(m + k * sd); lower.push(m - k * sd); width.push(((2 * k * sd) / m) * 100);
  });
  return { mid, upper, lower, width };
}

/** Supertrend (ATR 10, multiplier 3): a trailing line below price in an uptrend, above it in a downtrend. */
export function supertrend(c: Candle[], n = 10, mult = 3) {
  const a = atr(c, n);
  const line: N[] = [], up: (boolean | null)[] = [];
  let fu = 0, fl = 0, dirUp = true, started = false;
  c.forEach((b, i) => {
    const av = a[i];
    if (av == null) { line.push(null); up.push(null); return; }
    const hl2 = (b.high + b.low) / 2, bu = hl2 + mult * av, bl = hl2 - mult * av;
    const pc = c[i - 1]?.close ?? b.close;
    if (!started) { fu = bu; fl = bl; dirUp = b.close >= hl2; started = true; }
    else {
      fu = bu < fu || pc > fu ? bu : fu;
      fl = bl > fl || pc < fl ? bl : fl;
      if (dirUp && b.close < fl) dirUp = false;
      else if (!dirUp && b.close > fu) dirUp = true;
    }
    line.push(dirUp ? fl : fu); up.push(dirUp);
  });
  return { line, up };
}

/** ADX with +DI/−DI (Wilder, 14). ADX above 25 = a trending stock; below 20 = drifting sideways. */
export function adx(c: Candle[], n = 14) {
  const len = c.length;
  const adxOut: N[] = Array(len).fill(null), pdi: N[] = Array(len).fill(null), mdi: N[] = Array(len).fill(null);
  let sTR = 0, sP = 0, sM = 0, adxPrev: number | null = null;
  const dx: number[] = [];
  for (let i = 1; i < len; i++) {
    const b = c[i], p = c[i - 1];
    const tr = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
    const upMove = b.high - p.high, downMove = p.low - b.low;
    const pdm = upMove > downMove && upMove > 0 ? upMove : 0, mdm = downMove > upMove && downMove > 0 ? downMove : 0;
    if (i <= n) { sTR += tr; sP += pdm; sM += mdm; if (i < n) continue; }
    else { sTR = sTR - sTR / n + tr; sP = sP - sP / n + pdm; sM = sM - sM / n + mdm; }
    const pi = sTR ? (100 * sP) / sTR : 0, mi = sTR ? (100 * sM) / sTR : 0;
    pdi[i] = pi; mdi[i] = mi;
    const d = pi + mi ? (100 * Math.abs(pi - mi)) / (pi + mi) : 0;
    dx.push(d);
    if (dx.length === n) adxPrev = dx.reduce((s, x) => s + x, 0) / n;
    else if (dx.length > n && adxPrev != null) adxPrev = (adxPrev * (n - 1) + d) / n;
    adxOut[i] = dx.length >= n ? adxPrev : null;
  }
  return { adx: adxOut, plusDI: pdi, minusDI: mdi };
}

/** Slow stochastic (14, 3, 3): where the close sits in the recent high–low range, 0–100. */
export function stochastic(c: Candle[], n = 14, smoothK = 3, smoothD = 3) {
  const raw: N[] = c.map((b, i) => {
    if (i < n - 1) return null;
    const w = c.slice(i - n + 1, i + 1);
    const hi = Math.max(...w.map((x) => x.high)), lo = Math.min(...w.map((x) => x.low));
    return hi === lo ? 50 : ((b.close - lo) / (hi - lo)) * 100;
  });
  const k = smaN(raw, smoothK);
  return { k, d: smaN(k, smoothD) };
}

/** Session VWAP with bands at 1 and 2 volume-weighted standard deviations (for 5-minute bars of one day). */
export function vwapBands(bars: Candle[]) {
  let pv = 0, pv2 = 0, v = 0;
  const vwap: number[] = [], up1: number[] = [], lo1: number[] = [], up2: number[] = [], lo2: number[] = [];
  for (const b of bars) {
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume; pv2 += tp * tp * b.volume; v += b.volume;
    const m = v ? pv / v : tp;
    const sd = v ? Math.sqrt(Math.max(0, pv2 / v - m * m)) : 0;
    vwap.push(m); up1.push(m + sd); lo1.push(m - sd); up2.push(m + 2 * sd); lo2.push(m - 2 * sd);
  }
  return { vwap, up1, lo1, up2, lo2 };
}

/** Classic floor pivots and Camarilla levels for the next session, from one day's high, low and close. */
export function pivots(b: { high: number; low: number; close: number }) {
  const p = (b.high + b.low + b.close) / 3, r = b.high - b.low;
  return {
    p, r1: 2 * p - b.low, s1: 2 * p - b.high, r2: p + r, s2: p - r,
    cam: { r3: b.close + (r * 1.1) / 4, s3: b.close - (r * 1.1) / 4, r4: b.close + (r * 1.1) / 2, s4: b.close - (r * 1.1) / 2 },
  };
}

/** Weekly candles (Monday–Friday) built from daily ones. */
export function weekly(c: Candle[]): Candle[] {
  const out: Candle[] = [];
  let key = "";
  for (const b of c) {
    const d = new Date(b.date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const k = d.toISOString().slice(0, 10);
    if (k !== key) { out.push({ ...b, date: k }); key = k; continue; }
    const w = out[out.length - 1];
    w.high = Math.max(w.high, b.high); w.low = Math.min(w.low, b.low); w.close = b.close; w.volume += b.volume;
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
  ema20: N; ema50: N; ema200: N;
  bb: { upper: number; lower: number; mid: number; width: number; squeeze: boolean } | null;
  supertrend: { value: number; up: boolean; flippedDaysAgo: number } | null;
  adx: { adx: number; plusDI: number; minusDI: number } | null;
  stoch: { k: number; d: number } | null;
  camarilla: { r3: number; s3: number; r4: number; s4: number };
  weekly: { trend: "Uptrend" | "Downtrend" | "Sideways"; rsi: N; sma10: N; sma30: N; sma30Rising: boolean | null; weeks: number };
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
  const e20 = ema(close, 20), e50 = ema(close, 50), e200 = ema(close, 200);
  const bbs = bollinger(close), st = supertrend(c), ad = adx(c), so = stochastic(c);
  const bbW = last(bbs.width), recentW = bbs.width.slice(-126).filter((x): x is number => x != null);
  const stUp = last(st.up), stLine = last(st.line);
  let flip = 0;
  for (let i = st.up.length - 1; i > 0 && st.up[i - 1] === stUp; i--) flip++;
  const wk = weekly(c), wc = wk.map((b) => b.close);
  const w10 = sma(wc, 10), w30 = sma(wc, 30), wr = rsi(wc);
  const w30now = last(w30), w30prev = w30[w30.length - 5] ?? null;
  const wPrice = last(wc);
  const wTrend: TechSnapshot["weekly"]["trend"] = w30now == null ? "Sideways"
    : wPrice > w30now && w30prev != null && w30now > w30prev ? "Uptrend"
      : wPrice < w30now && w30prev != null && w30now < w30prev ? "Downtrend" : "Sideways";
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
    ema20: last(e20), ema50: last(e50), ema200: last(e200),
    bb: bbW != null ? { upper: last(bbs.upper) as number, lower: last(bbs.lower) as number, mid: last(bbs.mid) as number, width: bbW, squeeze: recentW.length > 60 && bbW <= Math.min(...recentW) * 1.1 } : null,
    supertrend: stLine != null && stUp != null ? { value: stLine, up: stUp, flippedDaysAgo: flip } : null,
    adx: last(ad.adx) != null ? { adx: last(ad.adx) as number, plusDI: last(ad.plusDI) as number, minusDI: last(ad.minusDI) as number } : null,
    stoch: last(so.k) != null && last(so.d) != null ? { k: last(so.k) as number, d: last(so.d) as number } : null,
    camarilla: pivots(lb).cam,
    weekly: { trend: wTrend, rsi: last(wr), sma10: last(w10), sma30: w30now, sma30Rising: w30now != null && w30prev != null ? w30now > w30prev : null, weeks: wk.length },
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
  const emas = [s.ema20, s.ema50, s.ema200];
  if (emas.every((x) => x != null)) {
    const [a, b, c] = emas as number[];
    const above = [a, b, c].filter((x) => s.price > x).length;
    const stacked = a > b && b > c ? "stacked up (20 > 50 > 200)" : a < b && b < c ? "stacked down (20 < 50 < 200)" : "mixed order";
    rows.push({ label: "EMA 20 / 50 / 200", value: `${f(a, 0)} / ${f(b, 0)} / ${f(c, 0)}`, signal: above === 3 && a > b ? "Bullish" : above === 0 && a < b ? "Bearish" : "Neutral", note: `Price above ${above} of 3; ${stacked}` });
  }
  if (s.atr != null) rows.push({ label: "ATR (14)", value: f(s.atr), signal: "Neutral", note: `${f((s.atr / s.price) * 100, 1)}% daily range` });
  if (s.adx) rows.push({ label: "ADX (14)", value: f(s.adx.adx, 1), signal: s.adx.adx >= 25 ? (s.adx.plusDI > s.adx.minusDI ? "Bullish" : "Bearish") : "Neutral", note: `${s.adx.adx >= 25 ? "Strong trend" : s.adx.adx < 20 ? "No real trend: breakouts fail more often" : "Trend building"}; +DI ${f(s.adx.plusDI, 0)} vs −DI ${f(s.adx.minusDI, 0)}` });
  if (s.supertrend) rows.push({ label: "Supertrend (10, 3)", value: f(s.supertrend.value), signal: s.supertrend.up ? "Bullish" : "Bearish", note: `${s.supertrend.up ? "Below price: uptrend" : "Above price: downtrend"} for ${s.supertrend.flippedDaysAgo + 1} day${s.supertrend.flippedDaysAgo ? "s" : ""}` });
  if (s.bb) {
    const pb = (s.price - s.bb.lower) / (s.bb.upper - s.bb.lower || 1);
    rows.push({ label: "Bollinger Bands (20, 2)", value: `${f(s.bb.lower)} – ${f(s.bb.upper)}`, signal: pb > 1 || pb < 0 ? "Caution" : "Neutral", note: `${pb > 1 ? "Closed above the upper band (stretched, or a strong breakout)" : pb < 0 ? "Closed below the lower band" : `Price at ${Math.round(pb * 100)}% of the band`}; width ${f(s.bb.width, 1)}%${s.bb.squeeze ? ", a squeeze (narrowest in 6 months): a big move often follows" : ""}` });
  }
  if (s.stoch) rows.push({ label: "Stochastic (14, 3, 3)", value: `${f(s.stoch.k, 0)} / ${f(s.stoch.d, 0)}`, signal: s.stoch.k > 80 || s.stoch.k < 20 ? "Caution" : s.stoch.k > s.stoch.d ? "Bullish" : "Bearish", note: s.stoch.k > 80 ? "Overbought zone" : s.stoch.k < 20 ? "Oversold zone" : `%K ${s.stoch.k > s.stoch.d ? "above" : "below"} %D` });
  rows.push({ label: "20-day range", value: `${f(s.low20)} – ${f(s.high20)}`, signal: s.price >= s.high20 * 0.99 ? "Bullish" : s.price <= s.low20 * 1.01 ? "Bearish" : "Neutral", note: s.price >= s.high20 * 0.99 ? "At 20-day high" : s.price <= s.low20 * 1.01 ? "At 20-day low" : "" });
  rows.push({ label: "52-week range", value: `${f(s.low52, 0)} – ${f(s.high52, 0)}`, signal: "Neutral", note: `${f(((s.price - s.high52) / s.high52) * 100, 1)}% from high` });
  rows.push({ label: "Pivot (next session)", value: f(s.pivot.p), signal: s.price >= s.pivot.p ? "Bullish" : "Bearish", note: `S1 ${f(s.pivot.s1)} · R1 ${f(s.pivot.r1)} · S2 ${f(s.pivot.s2)} · R2 ${f(s.pivot.r2)}` });
  rows.push({ label: "Camarilla (next session)", value: `${f(s.camarilla.s3)} – ${f(s.camarilla.r3)}`, signal: "Neutral", note: `S3–R3: intraday traders fade moves back inside; a break of S4 ${f(s.camarilla.s4)} or R4 ${f(s.camarilla.r4)} often runs` });
  rows.push({ label: "Weekly trend", value: s.weekly.trend, signal: s.weekly.trend === "Uptrend" ? "Bullish" : s.weekly.trend === "Downtrend" ? "Bearish" : "Neutral", note: s.weekly.sma30 != null ? `Weekly close vs 30-week average ${f(s.weekly.sma30)} (${s.weekly.sma30Rising ? "rising" : "falling"})${s.weekly.rsi != null ? `; weekly RSI ${f(s.weekly.rsi, 0)}` : ""}` : `Only ${s.weekly.weeks} weeks of data` });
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
