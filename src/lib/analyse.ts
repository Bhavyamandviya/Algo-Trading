import "server-only";
import { z } from "zod";
import { canSearchWeb, research } from "./ai";
import { corporateActions, resultsFor, stockNews } from "./feeds";
import { flowRows, snapshot, sma, techRows, techScore, type TechSnapshot } from "./indicators";
import { fundamentals, history, resolveSymbol } from "./market";
import { todayIST } from "./dates";
import { activeLessons, lessonsPrompt } from "./lessons";
import { read } from "./store";
import * as groww from "./groww";
import { intradayView } from "./intraday";
import { HORIZONS, type Analysis, type Horizon, type Setup } from "./types";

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
    history(symbol),
    fundamentals(symbol).catch(() => null),
    useGroww ? groww.quote(ticker, exch).catch((e: Error) => e) : null,
    useGroww ? groww.candles(ticker, Date.now() - 7 * 864e5, Date.now(), "5minute", exch).catch((e: Error) => e) : null,
  ]);
  if (candles.length < 30) throw new Error(`Not enough price history for ${symbol}.`);
  const growwError = live instanceof Error ? live.message : intraBars instanceof Error ? intraBars.message : undefined;
  const liveQ = live && !(live instanceof Error) && live.price != null ? live : undefined;
  const intra = intraBars && !(intraBars instanceof Error) ? intradayView(intraBars) ?? undefined : undefined;
  const s = snapshot(candles);
  const tRows = techRows(s);
  const fRows = flowRows(s);
  const tScore = techScore(s);
  const prev = candles[candles.length - 2]?.close;
  const name = fund?.name ?? ticker;
  const price = liveQ?.price ?? s.price;
  const web = canSearchWeb();
  // Free data for every provider; it's all a model without web search has to go on.
  const [headlines, results, actions] = await Promise.all([
    stockNews(ticker, name).catch(() => []),
    resultsFor([ticker]).catch(() => ({ events: [] })),
    corporateActions(60).catch(() => []),
  ]);
  const resultDate = results.events[0];
  const myActions = actions.filter((a) => a.symbol === ticker);

  const fmtRows = (rows: { label: string; value: string; note?: string }[]) => rows.map((r) => `- ${r.label}: ${r.value}${r.note ? ` (${r.note})` : ""}`).join("\n");

  const prompt = `Today is ${todayIST()} (IST). Analyse ${name} (${exchange}: ${ticker}) for a ${HORIZONS[horizon].prompt}.

Real data computed from daily prices (last close ${s.price.toFixed(2)} on ${candles[candles.length - 1].date}):
${fmtRows(tRows)}
${fmtRows(fRows)}
Rule-based technical score: ${tScore}/100.
${liveQ ? `
Live NSE quote from Groww (${liveQ.time ?? "now"}): last ${liveQ.price}, day change ${liveQ.changePct?.toFixed(2) ?? "?"}%, open ${liveQ.open ?? "?"}, high ${liveQ.high ?? "?"}, low ${liveQ.low ?? "?"}, VWAP ${liveQ.avgPrice ?? "?"}, volume ${liveQ.volume ?? "?"}, total buy qty ${liveQ.totalBuyQty ?? "?"} vs sell qty ${liveQ.totalSellQty ?? "?"}, circuit ${liveQ.lowerCircuit ?? "?"}-${liveQ.upperCircuit ?? "?"}.` : ""}
${intra ? `5-minute data for ${intra.date}: opening range (first 15 min) ${intra.orLow.toFixed(2)}-${intra.orHigh.toFixed(2)}, day range ${intra.dayLow.toFixed(2)}-${intra.dayHigh.toFixed(2)}, VWAP ${intra.vwap[intra.vwap.length - 1].toFixed(2)}, last ${intra.last.toFixed(2)}${intra.prevDay ? `; previous day ${intra.prevDay.date} high ${intra.prevDay.high.toFixed(2)}, low ${intra.prevDay.low.toFixed(2)}, close ${intra.prevDay.close.toFixed(2)}` : ""}.` : ""}

Fundamentals from Yahoo Finance:
${fund ? fmtRows(fund.rows) : "(unavailable)"}
Sector: ${fund?.sector || "?"} / ${fund?.industry || "?"}. Next earnings (estimate): ${fund?.nextEarnings ?? "unknown"}. Last ex-dividend: ${fund?.exDividend ?? "unknown"}.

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
 "extraFundamentals": [rows NOT already listed above, e.g. industry P/E, ROCE, 3-year sales and profit CAGR, promoter pledge] as {"label","value","signal":"Good|Poor|Neutral|Caution","note"},
 "moneyFlow": [rows from the latest shareholding pattern and market data: FII/FPI holding and change last quarter, DII/mutual fund holding and change, promoter holding and pledge, delivery % recent, any bulk/block deals in the last month] as {"label","value","signal":"Bullish|Bearish|Neutral|Caution","note"},
 "bull": ["3-4 short points"], "bear": ["3-4 short points"],
 "view": "3-4 sentences combining the technical data above with what you found, written for this holding period",
 "patterns": ["chart or candlestick patterns you can infer from the indicator data, e.g. breakout above 20-day high, pullback to 50 DMA, bearish divergence"],
 "catalysts": ["upcoming dated events: results date, board meeting, dividend record date, AGM, sector or policy events"],
 "sentiment": "Positive|Negative|Neutral|Mixed",
 "news": [{"date","headline","impact":"Positive|Negative|Neutral","url"}] (4-6 recent, most relevant first${web ? "" : "; choose only from the numbered headlines above and copy each headline exactly; url may be null"}),
 "peers": [{"name","pe","roe","chg1y"}] (3-4 closest listed Indian peers),
 "setup": {"entry","stop","target","rationale"} — a hypothetical paper-trade plan for this holding period using the real levels above (moving averages, 20-day range, pivots, ATR ${s.atr?.toFixed(2) ?? "?"}). Entry within a few % of ${s.price.toFixed(2)}. For a long, stop < entry < target. ${horizon === "intraday"
    ? `A bearish intraday view may be a short (stop above entry, target below). Use ${intra ? "VWAP, the opening range, the previous day's high/low and" : ""} pivot levels, and about 0.5× ATR for the stop.`
    : "Delivery trades can't be shorted in the Indian cash market, so always give a long setup; if the view is bearish, make it a buy-at-support plan and say in the rationale to wait. Aim for at least 1:2 risk-reward."}
}
${lessonsPrompt(lessons)}${lessons.length ? `Also return "ruleWarnings": ["one short line per lesson this setup breaks, naming the lesson"] (an empty list if it breaks none).` : ""}`;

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
  // Without web search, figures the model adds (industry P/E, ROCE, holdings, peers) are from its memory, not a source.
  const tag = web ? "" : "AI estimate, not verified";
  const clean = <T extends { note?: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, note: [r.note, tag].filter(Boolean).join(" · ") || undefined }));

  return {
    symbol, ticker, exchange: exch, name,
    sector: fund?.sector ?? "", industry: fund?.industry ?? "",
    price,
    changePct: liveQ?.changePct ?? (prev ? ((s.price - prev) / prev) * 100 : null),
    asOf: liveQ?.time ? `${new Date(Date.parse(liveQ.time) + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} IST, live` : candles[candles.length - 1].date,
    horizon,
    candles: candles.slice(-shown),
    overlays: { sma20: sma(close, 20).slice(-shown), sma50: sma(close, 50).slice(-shown) },
    bias: ai?.bias ?? (s.trend === "Uptrend" ? "Bullish" : s.trend === "Downtrend" ? "Bearish" : "Neutral"),
    scores: { technical: tScore, fundamental: ai?.fundamentalScore ?? null, moneyFlow: ai?.moneyFlowScore ?? null },
    technicals: tRows,
    fundamentals: [...(fund?.rows ?? []), ...clean(ai?.extraFundamentals ?? [])],
    moneyFlow: [...clean(ai?.moneyFlow ?? []), ...fRows],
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
