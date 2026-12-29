---
name: chart-reading
description: Rules and checklists for reading stock charts and judging trades in the Indian market, distilled from the classic books (Murphy, Nison, Edwards & Magee, Van Tharp, Weinstein, O'Neil/Minervini) plus NSE specifics (circuits, MIS, STT and charges, F&O lots). Use when analysing a stock, reviewing a Paper Desk trade, writing or changing the app's analysis/intraday prompts, pattern detection (src/lib/patterns.ts), indicators, or lessons (src/lib/bookRules.ts, src/lib/lessons.ts).
---

# Chart reading for Paper Desk

Paper Desk is a paper-trading app for a learner. Everything here is educational, not investment
advice. Explain in plain language, show the levels, and never hand down a bare BUY or SELL.

## The analysis routine (always in this order)

1. **Data**: daily history from the local store (`storedHistory`, about 5 years) plus today's live
   bar; intraday uses 5-minute bars (Groww if connected, else Yahoo).
2. **Weekly chart first**: trend and Weinstein stage (30-week average and its slope). See
   [stage analysis](references/stage-analysis.md).
3. **Daily chart**: trend structure (higher highs/lows), EMA 20/50/200, RSI, MACD, ADX, ATR,
   Supertrend, Bollinger width. See [trend and indicators](references/trend-and-indicators.md).
4. **Levels**: support/resistance zones from repeated swing turns, trendlines, pivots.
5. **Volume**: does it confirm the move or breakout? (≈1.5× average or more on the breakout day.)
6. **News and fundamentals**: results dates, corporate actions, growth, debt, ownership.
7. **History check**: how did the same pattern play out before in this stock? Compare with the
   "any day" baseline; under ~10 cases is anecdote, not evidence.
8. **Backtest** when a defined, mechanical setup is being judged: use the records from
   `src/lib/backtestRun.ts` (`setupRecords`), never a remembered figure. Compare with "any day", check
   both halves of the period, and call a 95% range that includes 0 "unproven". See
   [reading a backtest](references/reading-a-backtest.md).
9. **Scenarios**: a bullish and a bearish path, each with trigger, entry, stop, target, reward:risk,
   what would prove it wrong, and which is more likely and why. State the confidence and the main
   uncertainties.

## Non-negotiable trade rules

- Stop first: decide where the idea is wrong before entry; put the stop beyond a real level
  (zone, swing point, VWAP/opening range for intraday), never inside normal noise (≥ ~0.3× daily
  ATR intraday, ~1–1.5× ATR for swings).
- Size from the stop: shares = (capital × risk %) ÷ (entry − stop). 1–2% risk per trade is the
  classic range. See [position sizing](references/position-sizing.md).
- Reward at least 2× risk for swings, 1.5× intraday, **after charges**.
- Trade with the higher timeframe; a daily long in a weekly Stage 4 is a low-odds trade.
- Breakouts need a close beyond the level and expanding volume; don't chase extended moves. (The
  volume part is the books' rule: on our NSE data it did not improve results.)
- Candlesticks need location and confirmation. See [candlesticks](references/candlesticks.md).
- Never average down, never widen a stop, cut losses at the stop.
- Same-sector positions move together: count them as one bet.

## How much to trust any of this

Measured on this app's NSE prices, no single pattern was a proven edge, and intraday breakouts only
broke even before costs. Read [the evidence](references/nse-evidence.md) before stating odds, and never
quote a book's success rate as if it were measured here. Charts are for levels, stops, size and scenarios.

## Reference files

- [references/nse-evidence.md](references/nse-evidence.md): measured record of every pattern the app
  detects, intraday results, time-of-day volume, and published studies.
- [references/chart-gallery.md](references/chart-gallery.md): real NSE charts of each pattern, one that
  worked and one that failed (pictures in `charts/`).
- [references/trend-and-indicators.md](references/trend-and-indicators.md): Dow-style trend,
  support/resistance, volume, moving averages, oscillators, ADX, Bollinger, Supertrend, VWAP (Murphy).
- [references/candlesticks.md](references/candlesticks.md): single, double and triple candle
  patterns and how to use them (Nison).
- [references/chart-patterns.md](references/chart-patterns.md): reversal and continuation patterns,
  measured moves, failure signs (Edwards & Magee).
- [references/position-sizing.md](references/position-sizing.md): R-multiples, expectancy, sizing,
  drawdown maths (Van Tharp).
- [references/stage-analysis.md](references/stage-analysis.md): the four stages, relative strength,
  when to buy and sell (Weinstein).
- [references/growth-leaders.md](references/growth-leaders.md): CAN SLIM, VCP, pivots, sell rules
  (O'Neil, Minervini).
- [references/indian-market.md](references/indian-market.md): sessions, circuits, MIS, charges and
  tax, F&O lots and expiries, settlement.
- [references/video-lessons.md](references/video-lessons.md): what six YouTube lessons teach, and which of
  their ideas held up on NSE prices.
- [references/reading-a-backtest.md](references/reading-a-backtest.md): how the app's backtests work,
  their known biases, and what they can and can't show.

## Where these rules live in the app

- `src/lib/bookRules.ts`: `BOOK_LESSONS` (general rules shown with your lessons and checked
  against every setup) and `bookRulesPrompt(horizon)` (checklists added to the analysis and intraday
  prompts). Keep it in step with this skill.
- `src/lib/patterns.ts`: the pattern detectors and the "past record" statistics.
- `src/lib/swing.ts`: the four swing setups. The backtest and the research agent share this one
  definition: change it and the old records no longer apply, so rerun the backtest.
- `src/lib/researchAgent.ts`: the evening screen, research and picks.
- `src/lib/indicators.ts`: indicator maths and the technicals table.
- The intraday desk's own trading rules (`validate()` in `src/lib/intradayDesk.ts`) are the user's:
  don't change them without asking.
