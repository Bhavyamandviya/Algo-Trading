# Chart patterns

Our own summary of the classic pattern catalogue associated with Edwards & Magee's *Technical
Analysis of Stock Trends*. Patterns are areas where supply and demand balance before the next move.

## General rules

- A pattern is only **complete** on a decisive close beyond its boundary (neckline, trendline,
  range edge). Before that it is "forming" and may fail.
- **Volume**: usually shrinks while the pattern forms and expands on the breakout. Upside breakouts
  especially need volume; downside breaks can happen on light volume.
- **Measured move**: project the pattern's height from the breakout point for a first target. It
  is a guide, not a promise.
- **Pullbacks**: after many breakouts price returns to the broken boundary; that retest is a
  lower-risk entry with a tight stop.
- **Failure**: a breakout that quickly closes back inside the pattern is a warning; a full failure
  often leads to a sharp move the other way.
- Bigger patterns (longer, wider) lead to bigger moves.

## Reversal patterns

- **Head and shoulders top**: three peaks, the middle highest; neckline through the two troughs.
  Confirmed on a close below the neckline; target ≈ head-to-neckline height below it. The inverse
  is a bottom.
- **Double top**: two peaks at about the same price with a meaningful dip between (several % or
  more). Confirmed only when price closes below the dip low; target ≈ the pattern's height below.
  **Double bottom** mirrors it (confirmed above the middle high).
- **Triple tops/bottoms**: same logic with three tests.
- **Rounding bottoms (saucers)**: slow turn with volume drying up at the low, rising on the right side.
- **V-reversals**: sharp, hard to trade; need a catalyst and volume.

## Continuation patterns

- **Flags**: a sharp, near-vertical move (the pole) followed by a short, tight drift against it
  (days to ~3 weeks), retracing well under half the pole. Break in the pole's direction; target ≈
  pole length from the break. Pennants are the same with converging lines.
- **Triangles**: symmetrical (lower highs + higher lows, neutral, usually continues the prior
  trend), ascending (flat top + rising lows, bullish), descending (flat bottom + falling highs,
  bearish). Breaks are best before the apex (about two-thirds of the way); near the apex they lose force.
- **Rectangles (trading ranges)**: flat top and bottom; trade the edges or the breakout.
- **Wedges**: both lines slope the same way and converge. A rising wedge is usually bearish, a
  falling wedge usually bullish.
- **Cup with handle** (see growth leaders): a rounded base and a small, tight handle near the top.

## Market structure

- Higher highs and higher lows define an uptrend; the trend changes only when that sequence breaks.
- After a break, the first lower high (in an old uptrend) or first higher low (in an old downtrend)
  is the area where the new trend proves itself.

## How Paper Desk detects them

`src/lib/patterns.ts` uses swing points (a bar whose high/low is the extreme of 3–5 bars on each
side), clusters them into zones, fits trendlines through swing lows/highs, and applies the rules
above with ATR-based tolerances. Detection is deliberately simple and conservative. It can miss
patterns or see them where a human wouldn't, so always look at the chart.
