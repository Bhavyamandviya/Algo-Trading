# Position sizing, R-multiples and expectancy

Our own summary of ideas made popular by Van K. Tharp (*Trade Your Way to Financial Freedom*). The
key idea is that how much you risk per trade matters as much as which trades you pick.

## R: risk as the unit

- **1R** = the amount you lose if the stop is hit: (entry − stop) × shares, plus charges.
- Express every result in R: a ₹3,000 profit on a trade that risked ₹1,000 is +3R.
- Paper Desk shows R per trade (`rMultiple` in `src/lib/trades.ts`).

## Expectancy

- Expectancy = average R per trade = (win rate × average win in R) − (loss rate × average loss in R).
- A system can win only 35% of the time and still be good if winners average 3R and losers 1R
  (0.35 × 3 − 0.65 × 1 = +0.4R per trade). A 70% win rate with 0.3R wins and 1R losses loses money.
- You need enough trades (30+, ideally 100) before trusting an expectancy figure.

## Sizing

- Fixed-fractional risk: risk the same % of current capital on each trade.
  Shares = (capital × risk%) ÷ (entry − stop). Wider stop → fewer shares; the rupee risk stays fixed.
- 1–2% per trade is the classic range for swing traders; intraday traders often use less per
  trade with a daily loss limit.
- Losing streaks are normal. At 2% risk, ten losses in a row cost about 18%; at 15% risk, five
  losses cost about 56%. Recovering from a drawdown takes a larger gain (−50% needs +100%).
- Cap the position value too (Paper Desk: at most half the capital in one intraday position), and
  count correlated positions (same sector) as one risk.

## Exits

- Decide the stop before entry; move it only in the direction of the trade (trailing).
- Profit-taking can be a target, a trailing stop (ATR, Supertrend, swing lows), or partial exits.
  Cutting winners early while letting losers run destroys expectancy.

## Psychology notes

- Most errors come from breaking your own rules (moving stops, revenge trading, oversizing after
  wins). Writing the plan before entry (Paper Desk's thesis box) and reviewing weekly fixes this.
