# Ideas from six YouTube lessons, tested on NSE prices

The user shared these on 29 Dec 2026. Notes are in our own words, from the videos' transcripts (videos
1 and 2 read in full; 3 to 6 searched for their rules on entry, stop, volume and confirmation).

1. [Easiest Way to Start Trading like a PRO](https://www.youtube.com/watch?v=Y6JlMRpAbO4) (Groww)
2. [How to Read Trading Charts Like a Pro](https://www.youtube.com/watch?v=gfGMtIoPJyY) (Umar Punjabi; gold, London session). Sells courses and promotes brokers, and "guarantees" results: treat its claims with care.
3. [Learn Candlestick Patterns Completely](https://www.youtube.com/watch?v=giGznZfKFC0) (Trading with Groww)
4. Pushkar Raj Thakur, candlesticks: [one candle](https://www.youtube.com/watch?v=EVlQgmirnCg), [two](https://www.youtube.com/watch?v=_zpOuUopkUU), [three](https://www.youtube.com/watch?v=EiCacRM_zG0). His "80 to 90%" odds for a pattern did not show up in our data.

## Worth keeping (process, not forecasts)

- Size from the loss you accept (1 to 2% at most); fix the stop before entry where the idea is wrong; never widen it.
- Set a daily loss limit and stop there. Never trade to win a loss back. Keep a journal.
- Trade intraday only when the view is about today: a fresh result, or a market clearly trending one way.
- Mark the higher-timeframe levels first. When price sits between them, or signals conflict, no trade is a decision.
- After a very large move, let price settle before trading it.
- Candles come last: trend, level, volume, next candle agreeing, then timeframe (daily beats 5-minute).

## Tested here, 29 Dec 2026

Intraday, the desk's written rule, 41 sessions, 335 trades, after costs (the live desk's AI picks can't be replayed):

| Idea | Result | Reading |
|---|---|---|
| Desk rule as it is | −0.04R, −₹8,523 | baseline |
| Move the stop to break-even at 1R | −0.07R, −₹12,511 | no help; difference not proven |
| Sell half at 1R, then break-even | −0.11R, −₹18,925 | **worse** (by ₹4,700 to ₹16,100) |
| Skip trades with yesterday's or the 20-day high/low before the target | −0.05R kept, −0.02R skipped | no help |
| Stop after 3 losses in a row | −0.04R, −₹7,062 | about the same; still sensible protection |
| Entered after moving over 1.2 ATR on the day | −0.16R (−0.46 to +0.13), 71 trades, −₹6,844 | a hint against chasing, not proof |

Daily candles, about 435 stocks, Mar 2023 to Dec 2026, stop at the pattern's extreme, target 2R, 20 sessions at most:

- Waiting for the next candle to confirm did not, by itself, make a pattern beat the average stock.
- Bearish patterns had no edge even with confirmation, level and volume.
- **Best candidate: a bullish pattern + close above its high next day + within 1 ATR of the 60-day low + 1.3x volume.** 588 trades: +0.28R before and +0.22R after costs (−0.02 to +0.46). Any stock bought the same day with the same stop made +0.16R before costs, so the pattern added about +0.12R (+0.01 to +0.24): +0.08R in the first half, +0.16R in the second, +0.12R without the 10 busiest days.
- That was the best of more than 20 rows looked at, so some of it is probably luck. Test it on new days before using it. It is a multi-day buy setup and says nothing about intraday.
