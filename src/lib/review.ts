import "server-only";
import { z } from "zod";
import { research } from "./claude";
import { addDays, todayIST } from "./dates";
import { factorRows, weekStats } from "./stats";
import { pnl, rMultiple, side } from "./trades";
import type { Review, Settings, Trade } from "./types";

const ReviewSchema = z.object({
  grade: z.string(),
  summary: z.string(),
  marketContext: z.string(),
  wentRight: z.array(z.string()),
  wentWrong: z.array(z.string()),
  lessons: z.array(z.string()),
  nextWeekRules: z.array(z.string()),
});

export async function writeReview(trades: Trade[], monday: string, settings: Settings): Promise<Review> {
  const ws = weekStats(trades, monday);
  if (!ws.trades.length && !ws.unfilled.length) throw new Error("No trades were taken, closed or left unfilled this week, so there's nothing to review.");
  const slim = (t: Trade) => ({
    ticker: t.ticker, side: side(t), horizon: t.horizon, ordered: t.openedOn, filled: t.filledAt ?? t.filledOn ?? t.openedOn, closed: t.closedOn ?? null,
    outcome: t.exitReason ?? "still open", plannedEntry: t.entry, fillPrice: t.fillPrice ?? t.entry, stop: t.stop, target: t.target, exit: t.exit ?? null, lastPrice: t.lastPrice,
    pnl: Math.round((t.status === "closed" ? pnl(t, t.exit) : pnl(t, t.lastPrice)) ?? 0), R: rMultiple(t),
    bias: t.bias, scores: t.scores, thesis: t.thesis,
    keySignals: Object.fromEntries(Object.entries(t.signals ?? {}).map(([k, rows]) => [k, (rows ?? []).slice(0, 8).map((s) => `${s.label}: ${s.value} (${s.signal})`)])),
  });
  const prompt = `You are a trading coach reviewing a learner's PAPER trades on the Indian stock market for the week ${monday} to ${addDays(monday, 4)}. Today is ${todayIST()}.
Search the web for how Nifty 50, Sensex and the relevant sectors moved that week and the main market events (RBI, FII/DII flows, global cues, results).
Judge each trade: did the thesis play out? Was a loss due to a bad idea, a poor entry or stop placement, or normal market noise? Which signals (technical, fundamental, money flow, bias, holding period) were reliable and which misled? Was risk managed well (virtual capital ₹${settings.capital}, risk ${settings.riskPct}% per trade)?
Week summary: ${ws.taken} taken, ${ws.closed.length} closed, win rate ${ws.winRate ?? "n/a"}%, P&L ₹${Math.round(ws.pl)}.
This week's trades: ${JSON.stringify(ws.trades.map(slim))}
Orders that never filled because price didn't reach the entry (judge whether the entry was too greedy, or whether skipping them was lucky): ${JSON.stringify(ws.unfilled.map((t) => ({ ticker: t.ticker, entry: t.entry, trigger: t.trigger, validUntil: t.expiresOn, outcome: t.exitReason, lastPrice: t.lastPrice, thesis: t.thesis })))}
All-time signal stats on closed trades: ${JSON.stringify(factorRows(trades).filter((r) => r.n))}
Return JSON: {"grade":"A|B|C|D|F","summary":"2-3 sentences","marketContext":"1-2 sentences on the market that week","wentRight":["specific points naming stocks"],"wentWrong":["specific points naming stocks"],"lessons":["3-4 lessons"],"nextWeekRules":["2-4 concrete rules for next week"]}`;
  const { data } = await research(ReviewSchema, prompt, { maxSearches: 5 });
  return { week: monday, createdOn: todayIST(), ...data, grade: data.grade.slice(0, 2) };
}
