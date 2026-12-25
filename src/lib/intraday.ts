import { vwapBands } from "./indicators";
import type { Candle, IntradayView } from "./types";

/** Latest session's 5-minute view: VWAP, 15-minute opening range, and the previous day's levels. */
export function intradayView(bars: Candle[], interval = "5minute"): IntradayView | null {
  if (!bars.length) return null;
  const days = [...new Set(bars.map((b) => b.date))].sort();
  const date = days[days.length - 1];
  const day = bars.filter((b) => b.date === date);
  const prev = days.length > 1 ? bars.filter((b) => b.date === days[days.length - 2]) : [];
  let pv = 0, vol = 0;
  const vwap = day.map((b) => {
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume;
    vol += b.volume;
    return vol ? pv / vol : tp;
  });
  const b = vwapBands(day);
  const opening = day.filter((b) => (b.time ?? "") < "09:30");
  const or = opening.length ? opening : day.slice(0, 3);
  return {
    date, interval, candles: day, vwap,
    bands: { up1: b.up1, lo1: b.lo1, up2: b.up2, lo2: b.lo2 },
    orHigh: Math.max(...or.map((b) => b.high)), orLow: Math.min(...or.map((b) => b.low)),
    dayHigh: Math.max(...day.map((b) => b.high)), dayLow: Math.min(...day.map((b) => b.low)),
    last: day[day.length - 1].close,
    prevDay: prev.length ? { date: days[days.length - 2], high: Math.max(...prev.map((b) => b.high)), low: Math.min(...prev.map((b) => b.low)), close: prev[prev.length - 1].close } : null,
  };
}
