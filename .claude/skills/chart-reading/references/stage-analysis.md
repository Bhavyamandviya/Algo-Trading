# Stage analysis

Our own summary of the stage approach associated with Stan Weinstein (*Secrets for Profiting in
Bull and Bear Markets*). Read it on the **weekly** chart with the **30-week moving average**
(≈ 150 trading days).

## The four stages

1. **Stage 1, basing**: after a decline, price moves sideways around a 30-week average that has
   flattened. Volume is dull. Not yet a buy: the base can last months.
2. **Stage 2, advancing**: price breaks out above the base's resistance on strong volume and
   stays above a **rising** 30-week average. This is the stage to own stocks.
3. **Stage 3, topping**: after an advance, the average flattens and price swings across it with
   heavy volume and wide ranges. Tighten stops; no new buying.
4. **Stage 4, declining**: price breaks below the top's support and stays below a **falling**
   30-week average. Never buy here, however "cheap" it looks; shorts are favoured (intraday only in
   the Indian cash market).

## Buying rules

- Best entry: the breakout from Stage 1 into Stage 2 on volume at least about twice the recent
  average, or the first pullback towards the breakout level / 30-week average.
- Prefer stocks stronger than the market (relative strength vs Nifty rising, ideally positive) and
  in strong sectors; a breakout in a weak sector is less reliable.
- Avoid overhead resistance: lots of prior trading just above the breakout caps the move.

## Selling rules

- Initial stop below the base's low (or the pullback low).
- Trail the stop below successive swing lows, staying below the 30-week average; exit when the
  stock enters Stage 3 (flat average, closes below it) or Stage 4.

## In Paper Desk

`stageOf()` in `src/lib/patterns.ts` computes the stage from weekly bars built out of the stored
daily history: slope of the 30-week average over 4 weeks (±0.5% counts as flat) and price
above/below it, with transitional labels when the two disagree.
