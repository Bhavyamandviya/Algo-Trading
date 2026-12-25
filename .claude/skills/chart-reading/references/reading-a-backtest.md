# Reading a backtest

How Paper Desk tests rules (`src/lib/backtest.ts`, `src/lib/backtestRun.ts`):

- A signal at one close is traded at the next bar's open. If a bar touches both stop and target it
  counts as the stop; gaps past a stop fill at the open. Real charges plus 0.05% slippage each way.
- **1R** is the amount risked. The average R after charges is the figure that matters, not the win rate.

What to check, in order:

1. **Against "any day".** Buying on every 10th day with the same stop, target and time limit is the
   baseline. A setup that doesn't clearly beat it has added nothing.
2. **The 95% range.** If it includes 0, say "could be luck". Trades opened in the same month (swing) or
   day (intraday) count as one piece of evidence, because they move together.
3. **Both halves.** An edge in only one half of the period is probably that period's market.
4. **The account line is fragile.** One account can hold only a few of the signals. Quote the range from
   the random-order check with it, never the single figure alone.
5. **A few days.** Remove the 10 busiest days and see whether the result survives. See the gap-down trap
   in [the evidence](nse-evidence.md).
6. **Sample.** Under 30 trades is too few to judge. One stock's record is an anecdote.

Known biases, always worth saying:

- The stocks are today's liquid ones, so past collapses are missing and every swing figure is flattered.
- The intraday test covers only the sessions with stored 5-minute prices, and it replays the desk's
  written rule, not the AI's choices from the shortlist.
- Trying many rule changes and keeping the best one finds luck. Decide the change first, then test it.

Results as of 25 Dec 2026 (rerun on the Backtest page before quoting):

- Intraday rule, 40 sessions: 202 trades, 40% wins, -0.12R (range -0.27 to +0.02), about break-even
  before charges. (An earlier run showed -0.17R because Yahoo's opening volume was missing.)
- Swing setups since Oct 2022: breakout and pullback +0.11R, oversold bounce +0.06R, squeeze -0.09R,
  any ordinary day +0.05R. Every range includes 0, so none has a proven edge.
