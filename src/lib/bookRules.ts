import type { Horizon, Lesson } from "./types";

/**
 * Core rules from the classic trading books, summarised in our own words (no book text). The full
 * notes and checklists live in .claude/skills/chart-reading/. Two parts:
 * - BOOK_LESSONS: a few general rules shown with your lessons and checked against every setup
 * - bookRulesPrompt(horizon): the checklist for that kind of trade, added to the AI prompts
 */

const L = (id: string, text: string): Lesson => ({ id: `book:${id}`, text, source: "book", createdOn: "", active: true });

export const BOOK_LESSONS: Lesson[] = [
  L("trend", "For trades held longer than a day, trade with the bigger trend: read the weekly chart first, buy only in Stage 2 (price above a rising 30-week average) and don't buy a stock in Stage 4 (below a falling one). (Weinstein; Murphy)"),
  L("stop-first", "Decide the stop before entering, at the price where the idea is proved wrong (beyond a support/resistance zone or swing point, not a round number), then size the position so that stop costs a small fixed share of capital. (Van Tharp)"),
  L("reward", "Take a trade only if the target is at least 2× the risk for swings (1.5× intraday) after charges; skip it if the nearest resistance (support, for shorts) sits closer than that. (Van Tharp)"),
  L("volume", "A breakout counts only on a close beyond the level with clearly higher volume (about 1.5× normal or more). Breakouts on light volume fail more often; wait for the close, not the intraday poke. (Edwards & Magee; O'Neil)"),
  L("candles", "A candlestick pattern is a clue, not a signal: it needs a location (at support/resistance, after a real move) and the next session to confirm it. (Nison)"),
  L("no-chase", "Don't chase a stock far above its breakout point or moving average: buy the pullback to old resistance turned support, or skip it. More than ~5% past the pivot is extended. (Minervini; Murphy)"),
  L("cut-losers", "Never average down a losing trade or move a stop further away. Cut losers at the stop (swing losses capped around 7–8%), and let winners reach the target or a trailing stop. (O'Neil; Minervini)"),
];

const SHARED = `How to reason (from the classic technical-analysis books):
- Top-down: weekly trend and stage first, then the daily chart, then the entry level. A daily signal against the weekly trend is lower odds.
- Price levels: support/resistance zones from repeated swing turns matter more than single lines; a broken level tends to flip role.
- Volume should rise in the direction of the trend and on breakouts; a move on shrinking volume is suspect.
- Indicators confirm, they don't lead: RSI/MACD/Stochastic divergences warn; ADX < 20 means a range (fade the edges, distrust breakouts), ADX > 25 means a trend (trade pullbacks with it).
- Patterns: measure targets from the pattern's height, and treat them as possible, not certain. Small samples (under ~10 past cases) prove nothing.
- Never give a plain buy/sell call: lay out the bullish and bearish paths, the level that decides between them, and the uncertainty.`;

/** Measured on this app's stored NSE prices, 25 Dec 2026 (.claude/skills/chart-reading/references/nse-evidence.md). */
const MEASURED_DAILY = `Measured on about 435 NSE stocks, 2023-2026 (use it to keep confidence honest):
- No single candlestick or chart pattern moved prices much differently from the average stock over the next 10 sessions. Never present one as a high-probability signal.
- Breakouts on high volume did no better than those on low volume, and buying the break of a resistance zone or falling trendline did slightly worse than average. Stage 2 stocks did slightly better (+0.2%), Stage 3 slightly worse.`;
const MEASURED_INTRADAY = `Measured on NSE 5-minute prices, 40 sessions to 24 Dec 2026 (use it to keep confidence honest):
- Opening-range breaks with VWAP were about break-even before costs and lost about 0.2R per trade after them. Costs are the main enemy: fewer, clearer trades beat many, and picking nothing is a good answer on an unclear day.
- Least bad: trades in Nifty's direction, stocks with a daily ATR over 3%, and entries before 10 AM. Worst: trades against Nifty, ATR under 2%, and entries after 1 PM.
- About 13% of a day's volume is normally done by 9:35 AM and 31% by 10:35, so "volume x normal for this time" reads up to 2.6x too high early in the day: treat 2x at 9:35 as ordinary.`;

const INTRADAY = `Intraday checklist (Indian cash market, MIS):
- Let the first 15 minutes set the opening range; trade breaks of it in the direction of VWAP (longs above VWAP, shorts below).
- Check Nifty's direction: fighting the index lowers the odds. On a weak day, short setups are as valid as longs.
- Stops beyond a real level and at least ~0.3× the daily ATR; after 11 AM don't chase a stock at its day's extreme: wait for a pullback towards VWAP.
- Camarilla S3/R3: price often turns back there in a range; a break of S4/R4 often runs.
- The trade has to work before about 3:15 PM (brokers square off MIS positions around 3:20), and the target must clear the ~0.1–0.15% break-even from charges (brokerage, STT on the sell side, exchange fees, GST, stamp duty).
- Avoid stocks close to their circuit (price band) limit: they can freeze with no way out.`;

const SWING = `Swing checklist (days to ~3 months, delivery, long only in the cash market):
- Weekly: Stage 2 (price above a rising 30-week average), weekly higher highs and higher lows.
- Daily: price above a rising 50-day average; entries on a pullback to the 20-day EMA or a support zone, or on a breakout from a tight base (VCP: each pullback shallower, volume drying up) with volume.
- Stop below the pullback low or base low, roughly 1–1.5× ATR away and no more than ~7–8% from entry.
- Target at the next resistance zone or a measured move; at least 2× the risk. Avoid holding through results with full size: gaps skip stops.`;

const POSITION = `Position checklist (months to years):
- Weekly Stage 2 only; leaders near 52-week highs beat laggards near lows.
- CAN SLIM-style fundamentals: strong recent quarterly earnings growth (~25%+), solid annual growth, a new product/catalyst, leadership in a strong sector, rising institutional ownership, and a market (Nifty) in an uptrend.
- Exit or cut size when the weekly chart turns Stage 3 (flat 30-week average) or Stage 4.`;

export function bookRulesPrompt(horizon: Horizon): string {
  const part = horizon === "intraday" ? INTRADAY : horizon === "1-3m" ? SWING : POSITION;
  return `\n${SHARED}\n\n${part}\n\n${horizon === "intraday" ? MEASURED_INTRADAY : MEASURED_DAILY}\n`;
}
