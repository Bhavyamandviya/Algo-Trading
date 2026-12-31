/**
 * The market comes first: what the whole market is doing decides whether a trade is allowed, and which
 * way. Asked for by the user on 31 Dec 2026. Both rules were written down before they were tested.
 *
 * What the tests said (31 Dec 2026):
 * - Overnight news (US, crude, VIX) moves the OPEN, not the hours after it: over 1,182 days since 2022
 *   it did not predict the day from open to close. So it is not used to pick an intraday direction.
 * - Intraday, 43 sessions, up to 5 open: trades with the live market -0.04R, mixed -0.13R, against it
 *   -0.21R (range -0.40 to -0.01). A way to lose less, not a proven profit.
 * - Multi-day setups since 2022: bought on a "good" morning +0.11R, mixed +0.04R, "bad" -0.03R. The
 *   ranges overlap, and since mid-2024 even the good mornings made only +0.01R.
 */
export type Tape = "up" | "down" | "mixed" | "unknown";
export const BREADTH = 0.6;

/** The live market: Nifty since its open, and the share of stocks above yesterday's close. Both must agree. */
export function liveTape(niftySinceOpen: number | null, upShare: number | null): Tape {
  if (niftySinceOpen == null || upShare == null) return "unknown";
  if (niftySinceOpen > 0 && upShare >= BREADTH) return "up";
  if (niftySinceOpen < 0 && upShare <= 1 - BREADTH) return "down";
  return "mixed";
}

export const tapeAllows = (tape: Tape, side: "Long" | "Short") => tape === (side === "Long" ? "up" : "down");

export interface MarketView {
  date: string; ranAt: string; score: number;
  verdict: "Good for buying" | "Mixed" | "Bad for buying";
  parts: { label: string; value: string; score: number }[];
}

const sign = (v: number | null, limit: number) => (v == null ? 0 : v >= limit ? 1 : v <= -limit ? -1 : 0);
const pct = (v: number | null) => (v == null ? "not available" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`);

/** The morning score, from -5 to +5. New multi-day trades are bought only at +2 or more. */
export function scoreView(x: { us: number | null; vix: number | null; brent: number | null; aboveBoth: boolean | null; belowBoth: boolean | null; breadth: number | null }): Pick<MarketView, "score" | "verdict" | "parts"> {
  const parts = [
    { label: "US market (S&P 500)", value: pct(x.us), score: sign(x.us, 0.5) },
    { label: "Nifty against its 20 and 50-day averages", value: x.aboveBoth == null ? "not available" : x.aboveBoth ? "above both" : x.belowBoth ? "below both" : "between them", score: x.aboveBoth ? 1 : x.belowBoth ? -1 : 0 },
    { label: "Fear index (India VIX)", value: pct(x.vix), score: 0 - sign(x.vix, 5) },
    { label: "Crude oil (Brent)", value: pct(x.brent), score: 0 - sign(x.brent, 2) },
    { label: "Stocks above their 20-day average", value: x.breadth == null ? "not available" : `${Math.round(x.breadth * 100)}%`, score: x.breadth == null ? 0 : x.breadth >= 0.6 ? 1 : x.breadth <= 0.4 ? -1 : 0 },
  ];
  const score = parts.reduce((s, p) => s + p.score, 0);
  return { score, parts, verdict: score >= 2 ? "Good for buying" : score <= -2 ? "Bad for buying" : "Mixed" };
}
