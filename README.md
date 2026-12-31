# Paper Desk

A paper-trading desk for the Indian stock market (NSE/BSE), built with Next.js.

- **Sunday prep:** keep a watchlist and press **Prepare next week**. Each stock gets a focus ranking, its upcoming results date and recent news, and a holding period (Intraday, 1–3 months, 4–6 months, 6–12 months or 1 year+).
- **Monday to Friday, Analyse:** get a real daily candlestick chart and indicators, plus fundamentals, FII/DII money flow, news, peers and a trade setup. Add the trades you'd take.
- **Monday to Friday, Positions:** after market close, update prices. Trades close automatically when the stop-loss or target was touched.
- **Saturday, Weekly review:** see win rate, P&L and R for the week, which signals worked, and Claude's review with rules for next week.

Educational only, not investment advice.

## Where the data comes from

| What | Source |
|---|---|
| Prices, candles, indices, P/E, ROE, debt, growth, results-date estimate | Yahoo Finance (`yahoo-finance2`), free, no key |
| RSI, MACD, moving averages, ATR, MFI, OBV, pivots, technical score | Computed in `src/lib/indicators.ts` from daily candles |
| FII/DII and promoter holding, delivery %, news, peers, confirmed results dates, analyst view, setup, weekly review | Claude (`claude-opus-5-5`) with web search |

## Groww live data (optional)

With a Groww Trading API subscription, the app adds:

- **Live NSE quote:** price, VWAP, circuit limits and the top-5 order book.
- **5-minute chart:** VWAP and the opening range drawn on it.
- **F&O paper trades:** bought options and two-option spreads only, placed by you or by an optional automatic rule (off by default, see the test result beside its switch), with their own ₹1 lakh and record. Prices come from NSE's end-of-day file, so fills, stops and targets show up in the evening. At most ₹2,000 can be lost per trade and per day. No futures, no real orders.
- **Minute-accurate position checks:** stops and targets are checked against 5-minute bars, and intraday trades close at the end of the session.

It uses only Groww's read-only market-data endpoints (`/v1/live-data/quote`, `/v1/live-data/ltp`, `/v1/historical/candles`). `src/lib/groww.ts` blocks every other path, so no order can ever be placed.

To connect, use one of these:

- **Paste a token:** each morning, paste the access token from groww.in → Profile → Trading APIs on the **Positions** page. Tokens expire at 6:00 AM daily.
- **API key and secret:** set `GROWW_API_KEY` and `GROWW_API_SECRET` in `.env` to refresh the token automatically. You still approve the key daily on Groww.
- **TOTP:** set `GROWW_TOTP_TOKEN` and `GROWW_TOTP_SECRET` in `.env`.

The header shows **Live: Groww** or **Delayed: Yahoo** so you always know which data you're seeing.

## Setup

1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env.local` and add your Anthropic API key (from https://console.anthropic.com/settings/keys):
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```
3. Install and run:
   ```
   npm install
   npm run dev
   ```
4. Open http://localhost:3000.

Without an API key, the app still shows charts, indicators, Yahoo fundamentals and the positions tracker. Claude's sections show an error instead.

## Cost

Each Claude call uses Claude Opus 5.5 with web search. Rough costs per call:

- **Analyse:** about 8 searches.
- **Weekly review:** about 5 searches.
- **Sunday prep:** one call per 6 stocks.

You can lower cost with `CLAUDE_EFFORT=low` in `.env.local`, or pick another model with `CLAUDE_MODEL`.

Requests also set `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`). If Opus 5.5 declines a request on safety grounds, the API retries it on a fallback model.

## Storage

All trades, reviews, prep and settings are saved in `data/paper-desk.json`, which is created on first save and git-ignored. Back that file up to keep your history.

To use the app on Vercel too, connect Upstash Redis (below). Then this computer and the website share the same trades.

## Running on Vercel

On Vercel nothing runs between visits, so `vercel.json` sets two [Vercel Schedules](https://vercel.com/docs/schedules) (beta, included in the free plan):

| Schedule | When (India time, Mon to Fri) | What it does |
|---|---|---|
| `market-check` | Every 15 minutes, 8:01 AM to 4:46 PM | Before the open: the morning note, with a check on each multi-day trade. After it: alerts, the intraday desk when a scan is due, fills, stops and targets |
| `evening-research` | 6:30 PM, again at 8:30 PM if the first didn't finish | Final prices, setup alerts, the research agent |

On the free plan each run can start up to 15 minutes late. Stops and targets are still checked on every 5-minute bar, so results stay right; they just show up later.

Set-up, in this order:

1. In Vercel, open the project, then **Storage**, and add **Upstash for Redis** (region Mumbai). Connect it to the project.
2. Copy `KV_REST_API_URL` and `KV_REST_API_TOKEN` into `.env` here and open the local app once. This copies your trades, picks and backtests into the shared database. Do it before the website first uses the database.
3. In Vercel, under **Settings → Environment Variables**, add `APP_PASSWORD`, `CRON_SECRET` (random, 16+ characters) and your AI keys (`GEMINI_API_KEY`, and `OPENROUTER_API_KEY` if you use it).
4. Deploy. The schedules appear in the project's dashboard, where you can also run one by hand.

Good to know:

- With a database but no `APP_PASSWORD`, the website stays locked, so your trades are never public.
- Both copies can run at once: a lock in the database stops them placing the same trades.
- Backtests run only on your computer, because Vercel keeps no price files. Their results show on the website. Open the local app every few weeks so it saves 5-minute prices before Yahoo drops them (about 60 days).

## Project layout

```
src/lib/        market data, indicators, Claude research, storage, trade rules
src/app/api/    route handlers: analyse, trades, fno, positions/update, reviews, prep, settings, indices
src/components/ the four views, candlestick chart, shared UI
```
