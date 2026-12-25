# Growth leaders: CAN SLIM and the volatility contraction pattern

Our own summary of the growth-stock methods associated with William O'Neil (CAN SLIM, *How to
Make Money in Stocks*) and Mark Minervini (trend template, VCP). Their research is on US stocks;
apply the ideas to Indian stocks with care.

## CAN SLIM checklist

- **C, current earnings**: latest quarterly EPS up strongly year on year (≈25%+), ideally accelerating.
- **A, annual earnings**: several years of solid growth and a good return on equity (≈15%+).
- **N, new**: a new product, management, industry change, or a new price high out of a proper base.
- **S, supply and demand**: breakouts on heavy volume; smaller floats move faster.
- **L, leader or laggard**: buy the strongest stocks in the strongest sectors (high relative strength).
- **I, institutional sponsorship**: rising ownership by quality funds (in India: FII/DII and
  mutual-fund holding trends from shareholding patterns).
- **M, market direction**: most stocks follow the market. Don't buy breakouts when Nifty is in a
  downtrend or distributing (several heavy-volume down days in a few weeks).

## Trend template (before considering a buy)

- Price above the 150- and 200-day averages, the 150 above the 200, and the 200 rising for at
  least a month.
- The 50-day above the 150- and 200-day; price above the 50-day.
- Price well off its 52-week low (≥ ~25–30%) and near its 52-week high (within ~25%).
- Relative strength better than most of the market.

## Bases and the VCP

- A base is a sideways consolidation after an advance (cup with handle, flat base, double bottom).
- **Volatility contraction pattern**: inside the base, each pullback is shallower than the last
  (e.g. 20% → 12% → 6%), and volume dries up on the right side. It shows supply being absorbed.
- **Pivot**: the high of the last, tightest contraction. Buy only on a move through the pivot on
  expanding volume; buying more than ~5% above the pivot is chasing (extended).

## Sell rules

- Cut any loss at about 7–8% below the purchase price, no exceptions; ideally the stop is much
  tighter because the entry was at a low-risk pivot.
- Take some profit into strength (e.g. 20–25% gains) unless the stock is a very strong leader.
- Warning signs: the biggest one-day drop since the advance began on heavy volume, a climax run,
  breaking the 50-day average on volume.

## In Paper Desk

`vcp()` in `src/lib/patterns.ts` flags a VCP-like base when the last three pullbacks shrink, the
last is under 10%, price is above the 50-day average and recent volume is below normal. Fundamentals
come from Yahoo (`fundamentals` in `src/lib/market.ts`); Stage 2 of the roadmap deepens them.
