import "server-only";
import { z } from "zod";
import { canSearchWeb, research } from "./ai";
import { balanced, corporateActions, marketNews, stockNews, upcomingResults } from "./feeds";
import { addDays, todayIST } from "./dates";
import { snapshot, techScore } from "./indicators";
import { fundamentals, history } from "./market";
import { cleanSymbol } from "./format";
import { lessonsPrompt } from "./lessons";
import { HORIZON_KEYS, type Horizon, type Lesson, type PrepStock } from "./types";

const DiscoverSchema = z.object({ outlook: z.string(), stocks: z.array(z.object({ ticker: z.string(), why: z.string() })) });

const RankSchema = z.object({
  stocks: z.array(z.object({
    ticker: z.string(),
    focusScore: z.coerce.number(),
    reason: z.string(),
    resultsDate: z.string().nullable(),
    event: z.string(),
    news: z.array(z.string()),
    newsSentiment: z.string(),
    bias: z.string(),
    horizon: z.string(),
    horizonWhy: z.string(),
  })),
});

export async function discover(weekStart: string, watchlist: string[], findNew: boolean) {
  const weekEnd = addDays(weekStart, 4);
  const [news, results] = await Promise.all([marketNews().catch(() => ({ items: [] })), upcomingResults().catch(() => [])]);
  const prompt = `Today is ${todayIST()} (IST). ${canSearchWeb() ? "Search the web for" : "Using the data below and your general knowledge (no browsing), give"} the Indian stock market outlook for the week ${weekStart} to ${weekEnd}: key events (RBI, economic data, F&O expiry, global cues, FII flows) and the main companies announcing quarterly results or with major news that week.
Results board meetings announced on BSE for that week: ${results.filter((r) => r.date >= weekStart && r.date <= weekEnd).map((r) => `${r.symbol} ${r.date}`).join(", ") || "none listed"}.
Latest market headlines:
${balanced(news.items, 32).map((n) => `- ${n.topic}: ${n.title} (${n.source})`).join("\n") || "(none)"}
${findNew ? `Pick up to 8 NSE-listed stocks NOT in this list that are worth watching that week because of results, major news or strong technical setups${canSearchWeb() ? "" : " (prefer stocks named in the data above)"}: ${watchlist.join(", ") || "(none)"}.` : "Return an empty stocks list."}
Return JSON: {"outlook":"2-3 sentences","stocks":[{"ticker":"NSE symbol","why":"short"}]}`;
  const { data } = await research(DiscoverSchema, prompt, { maxSearches: 6 });
  return { outlook: data.outlook, found: [...new Set(data.stocks.map((s) => cleanSymbol(s.ticker)).filter((t) => t && !watchlist.includes(t)))] };
}

interface Tech { ticker: string; name: string; price: number; trend: string; rsi: number | null; support: number; resistance: number; score: number; summary: string; nextEarnings: string | null }

async function techFor(ticker: string): Promise<Tech | null> {
  try {
    const sym = ticker + ".NS";
    const [c, f] = await Promise.all([history(sym, 420), fundamentals(sym).catch(() => null)]);
    if (c.length < 30) return null;
    const s = snapshot(c);
    const pos = (ma: number | null, n: string) => (ma == null ? "" : `${s.price >= ma ? "above" : "below"} ${n}`);
    const summary = [s.trend, pos(s.sma20, "20 DMA"), pos(s.sma50, "50 DMA"), pos(s.sma200, "200 DMA"),
      s.rsi != null ? `RSI ${s.rsi.toFixed(0)}` : "", s.macd != null && s.macdSignal != null ? `MACD ${s.macd > s.macdSignal ? "above" : "below"} signal` : "",
      s.mfi != null ? `MFI ${s.mfi.toFixed(0)}` : "", `OBV ${s.obvTrend.toLowerCase()}`, s.volRatio != null ? `volume ${s.volRatio.toFixed(1)}× avg` : "",
      `20-day range ${s.low20.toFixed(1)}-${s.high20.toFixed(1)}`, s.atr != null ? `ATR ${((s.atr / s.price) * 100).toFixed(1)}%` : "",
      s.change3m != null ? `3m ${s.change3m.toFixed(1)}%` : ""].filter(Boolean).join(", ");
    return { ticker, name: f?.name ?? ticker, price: s.price, trend: s.trend, rsi: s.rsi, support: s.low20, resistance: s.high20, score: techScore(s), summary, nextEarnings: f?.nextEarnings ?? null };
  } catch {
    return null;
  }
}

export async function rankChunk(weekStart: string, items: { ticker: string; source: PrepStock["source"] }[], lessons: Lesson[] = []): Promise<{ stocks: PrepStock[]; missing: string[] }> {
  const tech = (await Promise.all(items.map((i) => techFor(i.ticker)))).filter((t): t is Tech => t != null);
  const missing = items.filter((i) => !tech.some((t) => t.ticker === i.ticker)).map((i) => i.ticker);
  if (!tech.length) return { stocks: [], missing };
  const [results, actions, heads] = await Promise.all([
    upcomingResults().catch(() => []),
    corporateActions(30).catch(() => []),
    Promise.all(tech.map((t) => stockNews(t.ticker, t.name).catch(() => []))),
  ]);
  const prompt = `You are preparing a PAPER-TRADING plan for the Indian stock market week ${weekStart} to ${addDays(weekStart, 4)}. Today is ${todayIST()} (IST).
Real data (treat as correct):
${tech.map((t, i) => {
    const r = results.find((x) => x.symbol === t.ticker);
    const a = actions.filter((x) => x.symbol === t.ticker).map((x) => `${x.exDate} ${x.purpose}`).join("; ");
    const h = heads[i].slice(0, 5).map((n) => `"${n.title}"`).join(" | ");
    return `- ${t.ticker} (${t.name}) at ₹${t.price.toFixed(2)}: ${t.summary}. Technical score ${t.score}/100. Results meeting on BSE: ${r?.date ?? "none announced"}; Yahoo estimate: ${t.nextEarnings ?? "unknown"}. Corporate actions: ${a || "none"}. Headlines, last 3 days: ${h || "none"}.`;
  }).join("\n")}
${canSearchWeb() ? "For each stock, search the web for the confirmed upcoming results date or board meeting (or dividend record date, AGM, other scheduled event), and the most important recent news." : "Use only these facts for dates and news; don't invent any."}
Then:
- focusScore 0-100: how much attention it needs next week. Results or big events that week, fresh news, price at a breakout or breakdown level, and unusual volume all raise it.
- horizon: the ONE holding period its technical and fundamental picture fits best: "intraday" (liquid, volatile, near a trigger level), "1-3m" (clear swing setup), "4-6m" (developing positional trend), "6-12m" (solid trend with improving fundamentals), "1y+" (quality business for long-term holding).
${lessonsPrompt(lessons).replace('if this setup breaks any of them, say which in "ruleWarnings"', "rank lower any stock whose setup breaks them, and say so in its reason")}Return JSON: {"stocks":[{"ticker","focusScore","reason":"one sentence","resultsDate":"YYYY-MM-DD or null","event":"short or empty","news":["1-3 short headlines"],"newsSentiment":"Positive|Negative|Neutral|Mixed","bias":"Bullish|Bearish|Neutral","horizon":"intraday|1-3m|4-6m|6-12m|1y+","horizonWhy":"short"}]}`;
  const { data } = await research(RankSchema, prompt, { maxSearches: Math.min(12, tech.length * 2) });
  const stocks: PrepStock[] = tech.map((t) => {
    const a = data.stocks.find((x) => cleanSymbol(x.ticker) === t.ticker);
    const src = items.find((i) => i.ticker === t.ticker)!.source;
    return {
      ticker: t.ticker, name: t.name, source: src, price: t.price,
      focusScore: a?.focusScore ?? null, reason: a?.reason ?? "",
      resultsDate: a?.resultsDate && /^\d{4}-\d{2}-\d{2}$/.test(a.resultsDate) ? a.resultsDate : t.nextEarnings,
      event: a?.event ?? "", news: a?.news?.slice(0, 3) ?? [], newsSentiment: a?.newsSentiment ?? "",
      trend: t.trend, rsi: t.rsi, support: t.support, resistance: t.resistance, technical: t.summary,
      bias: a?.bias ?? (t.trend === "Uptrend" ? "Bullish" : t.trend === "Downtrend" ? "Bearish" : "Neutral"),
      horizon: (HORIZON_KEYS as string[]).includes(a?.horizon ?? "") ? (a!.horizon as Horizon) : "1-3m",
      horizonWhy: a?.horizonWhy ?? "",
    };
  });
  return { stocks, missing };
}
