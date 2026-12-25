# Indian market specifics (NSE/BSE)

Practical facts for Paper Desk. Rules and rates change: check NSE, SEBI and the broker's pricing
page before relying on a number. `src/lib/charges.ts` holds the rates the app uses.

## Sessions and prices

- Pre-open 9:00–9:15 AM IST (orders 9:00–9:08, then price discovery); normal market 9:15 AM–3:30 PM.
- NSE's official **closing price** is the volume-weighted average of trades in the last 30 minutes
  (3:00–3:30 PM), not the last trade. Yahoo shows it a few minutes after the close.
- Settlement is T+1 for equity delivery.
- Holidays: NSE publishes the year's list in December; Paper Desk reads `NSE_HOLIDAYS` in
  `src/lib/dates.ts` (add each year's list).

## Circuits (price bands)

- Most stocks have daily price bands of 2%, 5%, 10% or 20%. At the band the stock can "freeze"
  with only buyers or only sellers, so you can't get out. Avoid intraday trades in stocks close to
  their band (the intraday desk skips moves over 7%).
- Stocks in F&O have no fixed band but dynamic price ranges that widen in steps.
- Index-wide circuit breakers halt the whole market on 10%, 15% and 20% index moves.
- Surveillance lists (ASM/GSM) and trade-to-trade (BE/BZ series) stocks can't be traded intraday or
  need higher margins: the intraday universe uses EQ series only.

## Intraday (MIS)

- MIS positions must be closed the same day; brokers auto-square-off around 3:15–3:25 PM (often
  with a fee), so a trade has to work before then.
- Leverage on intraday equity is limited by SEBI margin rules (roughly up to 5× on many stocks,
  varies by stock and broker). Paper Desk sizes by risk, not by available leverage.
- Shorting in the cash market is intraday only; delivery shorts aren't possible (use F&O).

## Charges and tax (as coded in `src/lib/charges.ts`)

- Brokerage (Groww-style): 0.1% capped at ₹20 per executed order, minimum ₹5.
- STT: delivery 0.1% on buy and sell; intraday 0.025% on the sell side.
- Exchange transaction charge ≈ 0.00297%, SEBI fee ₹10 per crore, stamp duty 0.015% (delivery buy)
  or 0.003% (intraday buy), GST 18% on brokerage + exchange + SEBI (+ DP) charges, DP charge per
  stock sold from delivery.
- Effect: a ₹40,000 intraday round trip costs roughly ₹55–65, so price must move ~0.13–0.15%
  just to break even; small targets are eaten by charges.
- Tax: intraday profit is speculative business income at your slab rate. Delivery gains held
  under 12 months are short-term capital gains (20% currently); over 12 months, long-term (12.5%
  above an annual exemption, currently ₹1.25 lakh). Check the current Finance Act.

## F&O basics

- Futures and options trade in lots; lot sizes are set by NSE so a contract is worth a minimum
  value (for index derivatives, around ₹15 lakh or more after SEBI's 2024 changes) and are revised
  periodically. Always read the current lot size from NSE's contract file instead of memory.
- Index options have one weekly expiry per exchange plus monthly expiries; stock F&O expire monthly.
  The expiry weekday has changed several times, so check the current calendar.
- STT on options is charged on the premium when sold (and on intrinsic value if exercised);
  futures STT is on the sell side.
- Open interest (OI) and price together: price up + OI up = long build-up; price down + OI up =
  short build-up; price up + OI down = short covering; price down + OI down = long unwinding.
- Put-call ratio (PCR) of OI is a sentiment gauge: very high or very low readings are often
  contrarian. NSE's website blocks most automated scraping, so free F&O data is unreliable.

## Market context

- Nifty 50, Bank Nifty and sector indices set the tone; most stocks follow the index on strong days.
- FII and DII daily flows (published by NSE after the close) show who is buying.
- Results season (mid-January, April, July, October) brings gaps: check results dates before
  holding a swing trade through them.
