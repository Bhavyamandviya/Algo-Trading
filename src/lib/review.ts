import "server-only";
import { z } from "zod";
import { canSearchWeb, research } from "./ai";
import { balanced, marketNews } from "./feeds";
import { history } from "./market";
import { addDays, todayIST } from "./dates";
import { factorRows, weekStats } from "./stats";
import { pnl, rMultiple, side } from "./trades";
import type { Lesson, Review, Settings, Trade } from "./types";

const ReviewSchema = z.object({
  grade: z.string(),
  summary: z.string(),
  marketContext: z.string(),
  wentRight: z.array(z.string()),
  wentWrong: z.array(z.string()),
  lessons: z.array(z.string()),
  nextWeekRules: z.array(z.string()),
});

export async function writeReview(trades: Trade[], monday: string, settings: Settings, lessons: Lesson[] = []): Promise<Review> {
  const ws = weekStats(trades, monday);
  if (!ws.trades.length && !ws.unfilled.length) throw new Error("No trades were taken, closed or left unfilled this week, so there's nothing to review.");
  const slim = (t: Trade) => ({
    ticker: t.ticker, side: side(t), horizon: t.horizon, ordered: t.openedOn, filled: t.filledAt ?? t.filledOn ?? t.openedOn, closed: t.closedOn ?? null,
    outcome: t.exitReason ?? "still open", plannedEntry: t.entry, fillPrice: t.fillPrice ?? t.entry, stop: t.stop, target: t.target, exit: t.exit ?? null, lastPrice: t.lastPrice,
    pnl: Math.round((t.status === "closed" ? pnl(t, t.exit) : pnl(t, t.lastPrice)) ?? 0), R: rMultiple(t),
    bias: t.bias, scores: t.scores, thesis: t.thesis,
    keySignals: Object.fromEntries(Object.entries(t.signals ?? {}).map(([k, rows]) => [k, (rows ?? []).slice(0, 8).map((s) => `${s.label}: ${s.value} (${s.signal})`)])),
  });
  // Free market context for every provider: index moves for the week (Yahoo) and recent headlines.
  const weekMove = async (sym: string, label: string) => {
    const bars = await history(sym, 30);
    const before = bars.filter((b) => b.date < monday).at(-1), inWeek = bars.filter((b) => b.date >= monday && b.date <= addDays(monday, 6));
    const end = inWeek.at(-1);
    return before && end ? `${label} ${before.close.toFixed(0)} → ${end.close.toFixed(0)} (${(((end.close - before.close) / before.close) * 100).toFixed(2)}%)` : `${label}: no data`;
  };
  const [moves, news] = await Promise.all([
    Promise.all([weekMove("^NSEI", "Nifty 50"), weekMove("^BSESN", "Sensex"), weekMove("^NSEBANK", "Bank Nifty")]).catch(() => []),
    marketNews().catch(() => ({ items: [] })),
  ]);
  const prompt = `You are a trading coach reviewing a learner's PAPER trades on the Indian stock market for the week ${monday} to ${addDays(monday, 4)}. Today is ${todayIST()}.
Index moves that week (real data): ${moves.join("; ") || "unavailable"}.
Recent market headlines: ${balanced(news.items, 20).map((n) => `"${n.title}"`).join(" | ") || "none"}.
${canSearchWeb() ? "Search the web for how the relevant sectors moved that week and the main market events (RBI, FII/DII flows, global cues, results)." : "Use only these facts for what happened in the market; don't invent events."}
Judge each trade: did the thesis play out? Was a loss due to a bad idea, a poor entry or stop placement, or normal market noise? Which signals (technical, fundamental, money flow, bias, holding period) were reliable and which misled? Was risk managed well (virtual capital ₹${settings.capital}, risk ${settings.riskPct}% per trade)?
Week summary: ${ws.taken} taken, ${ws.closed.length} closed, win rate ${ws.winRate ?? "n/a"}%, P&L ₹${Math.round(ws.pl)}.
This week's trades: ${JSON.stringify(ws.trades.map(slim))}
Orders that never filled because price didn't reach the entry (judge whether the entry was too greedy, or whether skipping them was lucky): ${JSON.stringify(ws.unfilled.map((t) => ({ ticker: t.ticker, entry: t.entry, trigger: t.trigger, validUntil: t.expiresOn, outcome: t.exitReason, lastPrice: t.lastPrice, thesis: t.thesis })))}
All-time signal stats on closed trades: ${JSON.stringify(factorRows(trades).filter((r) => r.n))}
${lessons.length ? `Rules the learner was meant to follow this week:\n${lessons.map((l) => `- ${l.text}`).join("\n")}\nSay in wentRight/wentWrong which of these were followed or broken. Keep rules that still apply in nextWeekRules (reworded if needed) and drop ones that no longer matter.\n` : ""}Return JSON: {"grade":"A|B|C|D|F","summary":"2-3 sentences","marketContext":"1-2 sentences on the market that week","wentRight":["specific points naming stocks"],"wentWrong":["specific points naming stocks"],"lessons":["3-4 lessons"],"nextWeekRules":["2-4 concrete rules for next week"]}`;
  const { data } = await research(ReviewSchema, prompt, { maxSearches: 5 });
  return { week: monday, createdOn: todayIST(), ...data, grade: data.grade.slice(0, 2) };
}
