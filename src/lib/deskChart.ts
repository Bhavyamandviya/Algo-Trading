import { atr as atrSeries } from "./indicators";
import { detectPatterns } from "./patterns";
import type { Candle } from "./types";

/**
 * The chart check the intraday desk's AI reads for each stock before it may pick it: the weekly and
 * daily trend, the nearest levels in the way, and how far and how recently today's move went. Facts
 * only, worked out in code. It blocks nothing by itself: on 41 sessions to 28 Dec 2026 no such filter
 * was proven to help, so the desk's fixed rules stay in validate().
 */
const f2 = (v: number) => v.toFixed(2);
const mins = (t = "") => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/** `prev` is daily bars before today (about 420 days), `day` today's 5-minute bars so far. */
export function chartCheck(prev: Candle[], day: Candle[]): string {
  const a = atrSeries(prev).at(-1);
  if (!a || !day.length || prev.length < 40) return "";
  const last = day[day.length - 1].close, p = detectPatterns(prev);
  const away = (v: number) => `${(Math.abs(v - last) / a).toFixed(1)}× ATR away`;
  const above = p.zones.filter((z) => z.low > last).sort((x, y) => x.low - y.low)[0];
  const below = p.zones.filter((z) => z.high < last).sort((x, y) => y.high - x.high)[0];
  const inside = p.zones.find((z) => z.low <= last && z.high >= last);
  const recent = prev.slice(-20), hi20 = Math.max(...recent.map((b) => b.high)), lo20 = Math.min(...recent.map((b) => b.low));
  let hi = day[0], lo = day[0];
  for (const b of day) { if (b.high > hi.high) hi = b; if (b.low < lo.low) lo = b; }
  const now = day[day.length - 1], ago = (b: Candle) => mins(now.time) - mins(b.time);
  const back = day.length > 6 ? day[day.length - 7].close : null;
  // From yesterday's close, so a gap counts as part of the move already made.
  const base = prev[prev.length - 1].close;
  return [
    `weekly ${p.stage?.label.split(". ")[0] ?? "stage unknown"}`,
    `daily ${p.structure}`,
    above ? `resistance ${f2(above.low)}–${f2(above.high)} (${away(above.low)})` : "no resistance zone above",
    below ? `support ${f2(below.low)}–${f2(below.high)} (${away(below.high)})` : "no support zone below",
    ...(inside ? [`price is inside a zone ${f2(inside.low)}–${f2(inside.high)}`] : []),
    `20-day high ${f2(hi20)}, low ${f2(lo20)}`,
    `today's move so far ${((last - base) / a).toFixed(1)}× ATR from yesterday's close; now ${((last - lo.low) / a).toFixed(1)}× ATR above the day's low (made ${ago(lo)} min ago) and ${((hi.high - last) / a).toFixed(1)}× ATR below its high (made ${ago(hi)} min ago)`,
    ...(back ? [`last 30 minutes ${((last / back - 1) * 100).toFixed(2)}%`] : []),
    `last closes ${day.slice(-6).map((b) => f2(b.close)).join(", ")}`,
  ].map((s) => s.replace(/\.$/, "")).join("; ");
}

/** How the AI must use it. Figures are from the desk's rule replayed on 41 sessions, 28 Oct to 28 Dec 2026. */
export const CHART_RULES = `Read each stock's "Chart" line BEFORE picking it, in this order: weekly and daily trend, levels in the way, then how much of today's move is already done.
- Is there room? If a resistance zone (support, for shorts) sits between entry and target, skip it or explain why it should break.
- Is it late? A stock that has already moved more than about 1.2× its ATR on the day has often finished for the day: such trades averaged −0.16R in testing (71 trades, a hint, not proof). If the day's extreme was made a while ago and price is drifting back, the move may be over.
- Does the last half hour agree with the trade's direction? Don't buy a falling price or short a rising one just because the day's change looks strong.
- On 29 Dec 2026 five of seven trades were stopped: four longs bought after stocks were already up strongly while Nifty was sliding, and a short sold as the price was rising off its low. Don't repeat that; it is one day, so weigh it, don't ban longs or shorts because of it.
In each pick's rationale name the chart reason, and in "note" say what the charts ruled out.
`;
