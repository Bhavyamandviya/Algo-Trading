import "server-only";
import { z } from "zod";
import { canSearchWeb, research } from "./ai";
import { deepFundamentals } from "./deepFundamentals";
import { corporateActions, resultsFor, stockFeed, stockNews } from "./feeds";
import { deliveryFor, deliveryRow, fnoFor, fnoPrompt } from "./nse";
import { bookRulesPrompt } from "./bookRules";
import { bollinger, ema, flowRows, snapshot, sma, supertrend, techRows, techScore, weekly, type TechSnapshot } from "./indicators";
import { fundamentals, intradayBars, resolveSymbol, storedHistory } from "./market";
import { setupRecords } from "./backtestRun";
import { detectPatterns, patternsPrompt } from "./patterns";
import { todayIST } from "./dates";
import { activeLessons, lessonsPrompt } from "./lessons";
import { read } from "./store";
import * as groww from "./groww";
import { intradayView } from "./intraday";
import { HORIZONS, type Analysis, type ChartLine, type Horizon, type Scenario, type SetupRecord, type Setup } from "./types";

const Row = z.object({ label: z.string(), value: z.coerce.string(), signal: z.string(), note: z.string().nullable().optional() });

const AiSchema = z.object({
  bias: z.string(),
  fundamentalScore: z.coerce.number().nullable(),
  moneyFlowScore: z.coerce.number().nullable(),
  extraFundamentals: z.array(Row),
  moneyFlow: z.array(Row),
  bull: z.array(z.string()),
  bear: z.array(z.string()),
  view: z.string(),
  patterns: z.array(z.string()),
  catalysts: z.array(z.string()),
  sentiment: z.string(),
  news: z.array(z.object({ date: z.string(), headline: z.string(), impact: z.string(), url: z.string().nullable().optional() })),
  peers: z.array(z.object({ name: z.string(), pe: z.string(), roe: z.string(), chg1y: z.string() })),
  setup: z.object({ entry: z.coerce.number(), stop: z.coerce.number(), target: z.coerce.number(), rationale: z.string() }),
  ruleWarnings: z.array(z.string()).default([]),
  scenarios: z.array(z.object({
    name: z.string(), bias: z.string(), trigger: z.string(),
    entry: z.coerce.number(), stop: z.coerce.number(), target: z.coerce.number(),
    invalidation: z.string().default(""), odds: z.string().default(""),
  })).default([]),
  confidence: z.string().default(""),
  uncertainty: z.array(z.string()).default([]),
});

const r2 = (v: number) => Math.round(v * 100) / 100;

/** A sane fallback setup from real levels, used when Claude's setup is missing or inconsistent. */
function fallbackSetup(s: TechSnapshot, horizon: Horizon, bullish: boolean): Setup {
  const atr = s.atr ?? s.price * 0.02;
  const mult = horizon === "intraday" ? 0.5 : horizon === "1-3m" ? 1.5 : horizon === "4-6m" ? 2.5 : 3.5;
  const risk = atr * mult;
  if (bullish) return { entry: r2(s.price), stop: r2(s.price - risk), target: r2(s.price + 2 * risk), rationale: `Basic plan from real levels: stop ${mult}× ATR below price, target at 2× the risk.` };
  if (horizon === "intraday") return { entry: r2(s.price), stop: r2(s.price + risk), target: r2(s.price - 2 * risk), rationale: `Basic intraday short from real levels: stop ${mult}× ATR above price, target at 2× the risk.` };
  // Delivery trades can't be shorted in the cash market, so a bearish view becomes a wait-for-support plan.
  const entry = Math.min(s.price, s.low20);
  return { entry: r2(entry), stop: r2(entry - risk), target: r2(entry + 2 * risk), rationale: `Trend is down: rather than buying now, wait for price to hold the 20-day low near ${entry.toFixed(1)}. Stop ${mult}× ATR below it.` };
}

function validSetup(x: Setup | undefined, price: number, horizon: Horizon): x is Setup {
  if (!x || ![x.entry, x.stop, x.target].every((v) => typeof v === "number" && v > 0)) return false;
  const long = x.target > x.entry;
  if (!long && horizon !== "intraday") return false; // no delivery shorts in the cash market
  if (long ? !(x.stop < x.entry) : !(x.stop > x.entry)) return false;
  return Math.abs(x.entry - price) / price < 0.25; // entry must be near the real price
}

export async function analyse(input: string, exchange: "NSE" | "BSE", horizon: Horizon): Promise<Analysis> {
  const db = await read();
  const lessons = activeLessons(db.lessons, db.trades, db.settings.riskPct);
  const symbol = await resolveSymbol(input, exchange);
  const ticker = symbol.replace(/\.(NS|BO)$/, "");
  const exch = symbol.endsWith(".BO") ? "BSE" : "NSE";
  const useGroww = (await groww.configuredSource()) != null;
  const [candles, fund, live, intraBars] = await Promise.all([
    storedHistory(symbol, 5 * 366 - 10), // about 5 years, from the local store; past pattern outcomes need the depth
    fundamentals(symbol).catch(() => null),
    useGroww ? groww.quote(ticker, exch).catch((e: Error) => e) : null,
    useGroww ? groww.candles(ticker, Date.now() - 7 * 864e5, Date.now(), "5minute", exch).catch((e: Error) => e) : null,
  ]);
  if (candles.length < 30) throw new Error(`Not enough price history for ${symbol}.`);
  const growwError = live instanceof Error ? live.message : intraBars instanceof Error ? intraBars.message : undefined;
  const liveQ = live && !(live instanceof Error) && live.price != null ? live : undefined;
  let intra = intraBars && !(intraBars instanceof Error) ? intradayView(intraBars) ?? undefined : undefined;
  if (intra) intra.source = "Groww";
  // Without Groww, intraday analysis uses Yahoo's free 5-minute bars (a few minutes behind at most).
  if (!intra && horizon === "intraday") {
    const yb = await intradayBars(symbol, 5).catch(() => []);
    intra = intradayView(yb) ?? undefined;
    if (intra) intra.source = "Yahoo Finance";
  }
  const s = snapshot(candles);
  const tRows = techRows(s);
  const fRows = flowRows(s);
  const tScore = techScore(s);
  const prev = candles[candles.length - 2]?.close;
  // While the market is open, today's daily bar is unfinished: project its volume to a full session.
  const nowIST = new Date(Date.now() + 5.5 * 3600e3);
  const mins = nowIST.getUTCHours() * 60 + nowIST.getUTCMinutes();
  const forming = candles.at(-1)?.date === todayIST() && mins < 930 ? Math.max(0.05, (mins - 555) / 375) : null;
  const pat = detectPatterns(candles, horizon === "intraday" ? 1 : horizon === "1-3m" ? 10 : 20, { lastBarFraction: forming ?? 1 });
  const wk = weekly(candles);
  const wkLines = wk.slice(-8).map((b, i, arr) => {
    const p0 = i ? arr[i - 1].close : wk[wk.length - 9]?.close;
    return `${b.date}: close ${b.close.toFixed(2)}${p0 ? ` (${(((b.close - p0) / p0) * 100).toFixed(1)}%)` : ""}, range ${b.low.toFixed(2)}–${b.high.toFixed(2)}, volume ${(b.volume / 1e5).toFixed(1)} lakh`;
  });
  const name = fund?.name ?? ticker;
  const price = liveQ?.price ?? s.price;
  const web = canSearchWeb();
  // Free data for every provider; it's all a model without web search has to go on.
  const [headlines, results, actions, deep, fno, deliv] = await Promise.all([
    stockNews(ticker, name).catch(() => []),
    resultsFor([ticker]).catch(() => ({ events: [] })),
    corporateActions(60).catch(() => []),
    deepFundamentals(symbol, fund?.sector).catch(() => ({ rows: [], quarters: [] })),
    fnoFor(ticker).catch(() => null),
    deliveryFor(ticker).catch(() => null),
  ]);
  const [feed, setups] = await Promise.all([
    stockFeed(ticker, name, deep.quarters).catch(() => []),
    // The setups are daily swing rules for NSE stocks: they say nothing about an intraday trade.
    horizon !== "intraday" && symbol.endsWith(".NS") ? setupRecords(ticker, forming ? candles.slice(0, -1) : candles).catch(() => []) : [],
  ]);
  const rec = (x: SetupRecord["stock"]) => (x ? `${x.trades} trades, ${x.winRate}% won, average ${x.avgR}R (95% range ${x.rLow ?? "?"} to ${x.rHigh ?? "?"})` : "no trades");
  if (deliv) fRows.unshift(deliveryRow(deliv));
  const fundRows = [...(fund?.rows ?? []), ...deep.rows];
  const resultDate = results.events[0];
  const myActions = actions.filter((a) => a.symbol === ticker);

  const fmtRows = (rows: { label: string; value: string; note?: string }[]) => rows.map((r) => `- ${r.label}: ${r.value}${r.note ? ` (${r.note})` : ""}`).join("\n");

  const prompt = `Today is ${todayIST()} (IST). Analyse ${name} (${exchange}: ${ticker}) for a ${HORIZONS[horizon].prompt}. This is for a learner's paper trading (educational, not investment advice).

Work through it like a careful analyst, in this order: (1) the weekly chart and trend stage, (2) the daily chart and indicators (RSI, MACD, EMA 20/50/200, ATR, ADX), (3) support and resistance, (4) volume and whether any breakout is confirmed, (5) news and fundamentals, (6) how the detected patterns played out before in this same stock (the past-outcome figures below are computed from its own history; small samples or results no better than the "any day" baseline are weak evidence, say so), (7) the backtest records of the mechanical swing setups, if given, then (8) bullish and bearish scenarios with risk/reward. Do NOT give a plain BUY or SELL call: explain the reasoning, which level decides between the scenarios, and how uncertain this is.

Real data computed from ${candles.length} daily bars (last close ${s.price.toFixed(2)} on ${candles[candles.length - 1].date}):
${fmtRows(tRows)}
${fmtRows(fRows)}
Rule-based technical score: ${tScore}/100.${forming ? `
Note: the market is open and today's daily bar is still forming (${Math.round(forming * 100)}% of the session gone). Today's volume in the indicator rows is partial; the pattern checks below already scale it to a full day.` : ""}

Weekly chart (last 8 weeks):
${wkLines.join("\n")}

Backtest of fixed swing rules, after charges (buy next open, stop 2× ATR, target 2× risk, 20 sessions at most):
${setups.length ? `${setups.map((x) => `- ${x.name}${x.firedOn ? ` [FIRED HERE on ${x.firedOn}]` : ""}: this stock ${rec(x.stock)}; all stored stocks ${rec(x.market)}`).join("\n")}
- Buying on any day with no setup, all stocks: ${rec(setups[0].anyDay)}
If no setup fired, say there is no rule-based entry now. A setup whose range includes 0, or that barely beats "any day", has no proven edge: say so. Don't quote other backtest figures.` : "(not run for this holding period; don't claim one)"}

Chart reading done in code from the daily bars (trust these levels over guesses):
${patternsPrompt(pat)}
${liveQ ? `
Live NSE quote from Groww (${liveQ.time ?? "now"}): last ${liveQ.price}, day change ${liveQ.changePct?.toFixed(2) ?? "?"}%, open ${liveQ.open ?? "?"}, high ${liveQ.high ?? "?"}, low ${liveQ.low ?? "?"}, VWAP ${liveQ.avgPrice ?? "?"}, volume ${liveQ.volume ?? "?"}, total buy qty ${liveQ.totalBuyQty ?? "?"} vs sell qty ${liveQ.totalSellQty ?? "?"}, circuit ${liveQ.lowerCircuit ?? "?"}-${liveQ.upperCircuit ?? "?"}.` : ""}
${intra ? `5-minute data for ${intra.date}: opening range (first 15 min) ${intra.orLow.toFixed(2)}-${intra.orHigh.toFixed(2)}, day range ${intra.dayLow.toFixed(2)}-${intra.dayHigh.toFixed(2)}, VWAP ${intra.vwap[intra.vwap.length - 1].toFixed(2)}, last ${intra.last.toFixed(2)}${intra.prevDay ? `; previous day ${intra.prevDay.date} high ${intra.prevDay.high.toFixed(2)}, low ${intra.prevDay.low.toFixed(2)}, close ${intra.prevDay.close.toFixed(2)}` : ""}.` : ""}

Fundamentals from Yahoo Finance:
${fundRows.length ? fmtRows(fundRows) : "(unavailable)"}
Quarterly history: ${deep.quarters.map((x) => `${x.period}: sales ₹${x.revenueCr ?? "?"} Cr, profit ₹${x.profitCr ?? "?"} Cr${x.profitYoY != null ? ` (${x.profitYoY.toFixed(0)}% YoY)` : ""}`).join("; ") || "unavailable"}.
Sector: ${fund?.sector || "?"} / ${fund?.industry || "?"}. Next earnings (estimate): ${fund?.nextEarnings ?? "unknown"}. Last ex-dividend: ${fund?.exDividend ?? "unknown"}.

Futures and options (NSE end-of-day file):
${fnoPrompt(fno)}

Free data gathered just now:
- Results board meeting: ${resultDate ? `${resultDate.date} (${resultDate.source === "BSE" ? "announced on BSE" : "Yahoo estimate"})` : "none announced"}
- Corporate actions in the next 60 days: ${myActions.length ? myActions.map((a) => `${a.exDate} ${a.purpose}`).join("; ") : "none listed on BSE"}
- Headlines from the last 3 days (Google News):
${headlines.length ? headlines.map((h, i) => `  ${i + 1}. [${h.time?.slice(0, 10) ?? "?"}] ${h.title} (${h.source})`).join("\n") : "  (none found)"}

${web ? "Search the web, then return" : "Using only the data above and your general knowledge (no browsing), return"} JSON with exactly these keys:
{
 "bias": "Bullish|Bearish|Neutral|Mixed",
 "fundamentalScore": 0-100,
 "moneyFlowScore": 0-100,
 "extraFundamentals": [rows NOT already listed above, e.g. industry P/E, promoter pledge] as {"label","value","signal":"Good|Poor|Neutral|Caution","note"},
 "moneyFlow": [rows from the latest shareholding pattern and market data: FII/FPI holding and change last quarter, DII/mutual fund holding and change, promoter holding and pledge, any bulk/block deals in the last month] as {"label","value","signal":"Bullish|Bearish|Neutral|Caution","note"},
 "bull": ["3-4 short points"], "bear": ["3-4 short points"],
 "view": "3-4 sentences combining the technical data above with what you found, written for this holding period",
 "patterns": ["2-4 short points interpreting the detected patterns and levels above for this holding period (which matter, which are weak); add a pattern only if the data clearly shows it"],
 "catalysts": ["upcoming dated events: results date, board meeting, dividend record date, AGM, sector or policy events"],
 "sentiment": "Positive|Negative|Neutral|Mixed",
 "news": [{"date","headline","impact":"Positive|Negative|Neutral","url"}] (4-6 recent, most relevant first${web ? "" : "; choose only from the numbered headlines above and copy each headline exactly; url may be null"}),
 "peers": [{"name","pe","roe","chg1y"}] (3-4 closest listed Indian peers),
 "scenarios": [{"name":"short label","bias":"Bullish|Bearish","trigger":"what price must do first, naming the level","entry","stop","target","invalidation":"what would prove this path wrong","odds":"Higher|Similar|Lower than the other path, and why in a few words"}] (exactly two: one bullish and one bearish${horizon === "intraday" ? "" : "; a bearish path for a delivery trade means stay out or wait lower, so give the level to wait for and its own stop/target as a long from there"}),
 "confidence": "Low|Medium|High, with one short reason",
 "uncertainty": ["2-4 things that could make this analysis wrong, e.g. results date, conflicting weekly and daily trends, small pattern samples, missing data"],
 "setup": {"entry","stop","target","rationale"} — a hypothetical paper-trade plan for the path you think has better odds for this holding period using the real levels above (moving averages, 20-day range, pivots, ATR ${s.atr?.toFixed(2) ?? "?"}). Entry within a few % of ${s.price.toFixed(2)}. For a long, stop < entry < target. ${horizon === "intraday"
    ? `A bearish intraday view may be a short (stop above entry, target below). Use ${intra ? "VWAP, the opening range, the previous day's high/low and" : ""} pivot levels, and about 0.5× ATR for the stop.`
    : "Delivery trades can't be shorted in the Indian cash market, so always give a long setup; if the view is bearish, make it a buy-at-support plan and say in the rationale to wait. Aim for at least 1:2 risk-reward."}
}
${bookRulesPrompt(horizon)}${lessonsPrompt(lessons)}${lessons.length ? `Also return "ruleWarnings": ["one short line per lesson this setup breaks, naming the lesson"] (an empty list if it breaks none).` : ""}`;

  let ai: z.infer<typeof AiSchema> | null = null;
  let sources: Analysis["sources"] = headlines.filter((h) => h.url.startsWith("https://")).map((h) => ({ title: `${h.title} (${h.source})`, url: h.url }));
  let aiError: string | undefined;
  let researchBy: string | undefined;
  try {
    const r = await research(AiSchema, prompt, { maxSearches: 8 });
    ai = r.data;
    researchBy = r.by;
    sources = [...r.sources.filter((x) => x.url.startsWith("https://")), ...sources].slice(0, 14);
  } catch (e) {
    aiError = e instanceof Error ? e.message : String(e);
  }

  const bullish = ai ? !/bear/i.test(ai.bias) : s.trend !== "Downtrend";
  const setup = validSetup(ai?.setup, price, horizon) ? { ...ai!.setup, entry: r2(ai!.setup.entry), stop: r2(ai!.setup.stop), target: r2(ai!.setup.target) } : fallbackSetup(s, horizon, bullish);
  const close = candles.map((c) => c.close);
  const shown = 130;
  const off = Math.max(0, candles.length - shown);
  const tail = <T,>(v: T[]) => v.slice(-shown);
  const bb = bollinger(close), st = supertrend(candles);
  // Trendlines in the chart's own index space, extended to the last candle (cut at the chart's left edge).
  const lines: ChartLine[] = pat.trendlines.map((t) => {
    const slope = (t.p2 - t.p1) / (t.i2 - t.i1);
    const x1 = Math.max(t.i1, off);
    return { label: t.kind === "Support" ? "Rising support" : "Falling resistance", kind: t.kind, broken: t.broken, x1: x1 - off, y1: r2(t.p1 + slope * (x1 - t.i1)), x2: candles.length - 1 - off, y2: t.now };
  });
  const scenarios: Scenario[] = (ai?.scenarios ?? [])
    .filter((x) => [x.entry, x.stop, x.target].every((v) => v > 0) && x.entry !== x.stop && Math.abs(x.entry - price) / price < 0.3)
    .map((x) => ({ ...x, entry: r2(x.entry), stop: r2(x.stop), target: r2(x.target), rr: r2(Math.abs(x.target - x.entry) / Math.abs(x.entry - x.stop)) }));
  const wc = wk.map((b) => b.close);
  // Without web search, figures the model adds (industry P/E, ROCE, holdings, peers) are from its memory, not a source.
  const tag = web ? "" : "AI estimate, not verified";
  // Rows that only restate a real figure shown elsewhere would wrongly carry the "not verified" tag.
  const key = (l: string) => l.toLowerCase().replace(/\(.*?\)|[^a-z]/g, "");
  const given = new Set([...fundRows, ...fRows, ...tRows].map((r) => key(r.label)));
  const notRepeated = <T extends { label: string }>(rows: T[]) => rows.filter((r) => !given.has(key(r.label)) && !(fundRows.length && /roce|return on capital|free cash|debt|interest cover/i.test(r.label)) && !(fno && /pcr|put.?call|open interest|build.?up/i.test(r.label)) && !(deliv && /delivery/i.test(r.label)));
  const clean = <T extends { note?: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, note: [r.note, tag].filter(Boolean).join(" · ") || undefined }));

  return {
    symbol, ticker, exchange: exch, name,
    sector: fund?.sector ?? "", industry: fund?.industry ?? "",
    price,
    changePct: liveQ?.changePct ?? (prev ? ((s.price - prev) / prev) * 100 : null),
    asOf: liveQ?.time ? `${new Date(Date.parse(liveQ.time) + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} IST, live` : candles[candles.length - 1].date,
    horizon,
    candles: candles.slice(-shown),
    overlays: { sma20: tail(sma(close, 20)), sma50: tail(sma(close, 50)), ema200: tail(ema(close, 200)), bbUpper: tail(bb.upper), bbLower: tail(bb.lower), supertrend: tail(st.line) },
    chartRead: { hits: pat.hits, zones: pat.zones, lines, structure: pat.structure, stage: pat.stage?.label ?? null },
    weekly: { candles: wk.slice(-104), sma10: sma(wc, 10).slice(-104), sma30: sma(wc, 30).slice(-104) },
    scenarios,
    confidence: ai?.confidence || undefined,
    uncertainty: ai?.uncertainty ?? [],
    quarters: deep.quarters,
    fno: fno ?? undefined,
    feed,
    setups,
    bias: ai?.bias ?? (s.trend === "Uptrend" ? "Bullish" : s.trend === "Downtrend" ? "Bearish" : "Neutral"),
    scores: { technical: tScore, fundamental: ai?.fundamentalScore ?? null, moneyFlow: ai?.moneyFlowScore ?? null },
    technicals: tRows,
    fundamentals: [...fundRows, ...clean(notRepeated(ai?.extraFundamentals ?? []))],
    moneyFlow: [...clean(notRepeated(ai?.moneyFlow ?? [])), ...fRows],
    bull: ai?.bull ?? [], bear: ai?.bear ?? [],
    view: ai?.view ?? "", patterns: ai?.patterns ?? [],
    catalysts: [...(fund?.nextEarnings && !(ai?.catalysts ?? []).some((c) => /result|earning/i.test(c)) ? [`Quarterly results (Yahoo estimate): ${fund.nextEarnings}`] : []), ...(ai?.catalysts ?? [])],
    sentiment: ai?.sentiment ?? "",
    news: ai?.news?.length
      ? ai.news.map((n) => {
        const match = headlines.find((h) => h.title.toLowerCase() === n.headline.toLowerCase());
        const url = n.url?.startsWith("https://") ? n.url : match?.url;
        return { ...n, url: url ?? undefined };
      })
      : headlines.slice(0, 6).map((h) => ({ date: h.time?.slice(0, 10) ?? "", headline: h.title, impact: "Neutral", url: h.url })),
    researchBy,
    peers: (ai?.peers ?? []).map((p) => (web ? p : { ...p, name: `${p.name} (AI estimate)` })),
    setup,
    sources,
    aiError,
    ruleWarnings: ai?.ruleWarnings ?? [],
    live: liveQ,
    intraday: intra,
    growwError,
  };
}
