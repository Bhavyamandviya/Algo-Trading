import { atr, bollinger, ema, rsi, sma } from "./indicators";
import type { Candle } from "./types";

/**
 * Mechanical swing setups on daily bars, long only (delivery can't be shorted). One definition,
 * used by the backtester on the past and by the research agent on today, so the record shown for a
 * setup is the record of exactly the rule that found the stock.
 */
export type SwingId = "breakout" | "pullback" | "squeeze" | "oversold";

export const SWING: Record<SwingId, { name: string; rule: string }> = {
  breakout: { name: "Breakout on volume", rule: "Uptrend (price above a rising 150-day average). First close above the 20-day high on at least 1.5× normal volume." },
  pullback: { name: "Pullback in an uptrend", rule: "50-day average above the 200-day and rising. Price dips to the 20-day EMA, then closes back above it on a green day." },
  squeeze: { name: "Volatility squeeze breakout", rule: "Bollinger Bands were near their narrowest in 6 months within the last 5 days, then a close above the upper band on 1.3×+ volume, above the 50-day average." },
  oversold: { name: "Oversold bounce", rule: "Price above the 200-day average, RSI fell below 35 and has just closed back above 35." },
};
export const SWING_IDS = Object.keys(SWING) as SwingId[];

export interface SwingSeries { atr: (number | null)[]; signals: { i: number; id: SwingId; strength: number }[] }

/** Every bar where a setup fired. Bar i uses only bars up to i; trades enter at the open of i + 1. */
export function swingSignals(c: Candle[], ids: SwingId[] = SWING_IDS): SwingSeries {
  const close = c.map((b) => b.close), vol = c.map((b) => b.volume);
  const a = atr(c), v20 = sma(vol, 20), s50 = sma(close, 50), s150 = sma(close, 150), s200 = sma(close, 200), e20 = ema(close, 20), r = rsi(close), bb = bollinger(close);
  const signals: SwingSeries["signals"] = [];
  for (let i = 210; i < c.length; i++) {
    const b = c[i], p = c[i - 1];
    if (a[i] == null || !v20[i - 1]) continue;
    const rv = b.volume / (v20[i - 1] as number);
    // Rank same-day signals by 6-month strength: leaders first.
    const strength = close[i] / close[i - 126] - 1;
    const add = (id: SwingId) => { if (ids.includes(id)) signals.push({ i, id, strength }); };
    const hi20 = (end: number) => { let h = 0; for (let j = end - 20; j < end; j++) h = Math.max(h, c[j].high); return h; };
    if (b.close > (s150[i] as number) && (s150[i] as number) > (s150[i - 20] as number) && rv >= 1.5 && b.close > hi20(i) && p.close <= hi20(i - 1)) add("breakout");
    if ((s50[i] as number) > (s200[i] as number) && (s50[i] as number) > (s50[i - 10] as number) && b.close > (s50[i] as number)
      && Math.min(b.low, p.low) <= (e20[i] as number) && b.close > (e20[i] as number) && b.close > b.open && p.close <= (e20[i - 1] as number)) add("pullback");
    if (b.close > (bb.upper[i] as number) && p.close <= (bb.upper[i - 1] as number) && rv >= 1.3 && b.close > (s50[i] as number)) {
      let min = Infinity; for (let j = i - 126; j < i; j++) min = Math.min(min, bb.width[j] ?? Infinity);
      let tight = false; for (let j = i - 5; j < i; j++) if ((bb.width[j] ?? Infinity) <= min * 1.15) tight = true;
      if (tight) add("squeeze");
    }
    if (b.close > (s200[i] as number) && (r[i - 1] as number) < 35 && (r[i] as number) >= 35) add("oversold");
  }
  return { atr: a, signals };
}
