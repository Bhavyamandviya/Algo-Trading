import { BOOK_LESSONS } from "./bookRules";
import { factorRows } from "./stats";
import { charges, costBasis, grossPnl, isLong, pnl, rMultiple } from "./trades";
import type { Lesson, Trade } from "./types";

/**
 * Lessons the app applies to every new analysis and prep:
 * - from your record: worked out from closed trades and unfilled orders, no AI involved
 * - from weekly reviews: the "rules for next week" of the latest review
 * - your own rules
 */

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const pct = (n: number, d: number) => `${n} of ${d}`;

export function recordLessons(trades: Trade[], riskPct: number): Lesson[] {
  const out: Lesson[] = [];
  const add = (id: string, text: string, basedOn?: number) => out.push({ id: `record:${id}`, text, source: "record", ...(basedOn != null && { basedOn }), createdOn: "", active: true });
  const closed = trades.filter((t) => t.status === "closed").sort((a, b) => (a.closedOn ?? "").localeCompare(b.closedOn ?? ""));

  // Signals that did clearly worse or better than your trades overall (at least 3 closed trades,
  // and not simply every trade, which would say nothing about the signal).
  const allWins = closed.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length;
  const overall = closed.length ? (allWins * 100) / closed.length : 0;
  const money = (v: number) => `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
  for (const r of factorRows(trades)) {
    if (r.n < 3 || r.rate == null || r.n === closed.length) continue;
    if (r.rate <= 40 && r.rate <= overall - 20) add(`weak:${r.label}`, `Your trades with "${r.label}" have won only ${pct(r.wins, r.n)} (${money(r.pl)}), well below your overall ${Math.round(overall)}%. Be stricter before taking another one.`, r.n);
    else if (r.rate >= 60 && r.rate >= overall + 20) add(`strong:${r.label}`, `Your trades with "${r.label}" have won ${pct(r.wins, r.n)} (${money(r.pl)}), well above your overall ${Math.round(overall)}%. Favour this signal.`, r.n);
  }

  // Stops hit very quickly usually mean the stop sat inside the stock's normal daily noise.
  const quickStops = closed.filter((t) => t.exitReason === "Stop hit" && t.horizon !== "intraday" && daysBetween(t.filledOn ?? t.openedOn, t.closedOn ?? t.openedOn) <= 2);
  if (quickStops.length >= 2) add("quick-stops", `${quickStops.length} stop-losses (${quickStops.slice(-3).map((t) => t.ticker).join(", ")}) were hit within 2 days of entry. Place stops beyond the stock's normal daily range (at least 1–1.5× ATR) or wait for a calmer entry.`);

  // Stops gapped through: the loss was bigger than planned.
  const gapped = closed.filter((t) => t.exitReason === "Stop hit" && t.exit != null && (isLong(t) ? t.exit < t.stop : t.exit > t.stop));
  if (gapped.length) add("gaps", `${gapped.length} stop-loss${gapped.length === 1 ? " was" : "es were"} gapped through (${gapped.slice(-3).map((t) => `${t.ticker} exit ₹${t.exit} vs stop ₹${t.stop}`).join("; ")}). Avoid holding through results or big news with full size.`);

  // Orders that never filled: entries set too far away.
  const orders = trades.filter((t) => t.trigger).slice(-8);
  const unfilled = orders.filter((t) => t.status === "cancelled" && t.exitReason === "Not filled");
  if (orders.length >= 3 && unfilled.length / orders.length >= 0.4) add("unfilled", `${pct(unfilled.length, orders.length)} recent orders never filled. Entries may be too greedy: set them nearer to support the price has actually tested.`);

  // Losers that once showed a good profit (only visible when the target was close).
  const nearMisses = closed.filter((t) => (pnl(t, t.exit) ?? 0) < 0 && t.target && Math.abs(t.target - costBasis(t)) / costBasis(t) > 0.12);
  if (nearMisses.length >= 2) add("far-targets", `${nearMisses.length} losing trades had targets more than 12% away. For 1–3 month swings, a nearer first target may lock in more wins.`);

  // Overall edge once there's enough history.
  const rs = closed.map(rMultiple).filter((x): x is number => x != null);
  if (closed.length >= 5) {
    const wins = closed.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length;
    const avgR = rs.reduce((a, b) => a + b, 0) / (rs.length || 1);
    if (avgR < 0) add("edge", `Overall ${pct(wins, closed.length)} closed trades won and the average result is ${avgR.toFixed(2)}R. Take fewer trades and only the setups that match your strong signals.`, closed.length);
  }

  // Charges eating the edge.
  const gross = closed.reduce((s, t) => s + (grossPnl(t, t.exit) ?? 0), 0);
  const fees = closed.reduce((s, t) => s + (charges(t, t.exit) ?? 0), 0);
  if (closed.length >= 3 && gross > 0 && fees / gross > 0.25) add("charges", `Charges (₹${Math.round(fees)}) have taken ${Math.round((fees / gross) * 100)}% of your gross profit. Trade bigger moves or fewer, larger positions, not many small ones.`);
  const chargeLosers = closed.filter((t) => (grossPnl(t, t.exit) ?? 0) > 0 && (pnl(t, t.exit) ?? 0) <= 0);
  if (chargeLosers.length >= 2) add("charge-losers", `${chargeLosers.length} trades made money on price but lost after charges (${chargeLosers.slice(-3).map((t) => t.ticker).join(", ")}). Targets need to clear the break-even move.`);

  if (riskPct > 5) add("risk", `Risk per trade is ${riskPct}%. Five losses in a row would cost about ${Math.round((1 - (1 - riskPct / 100) ** 5) * 100)}% of capital. Most traders keep it at 1–2%.`);
  return out;
}

/** All lessons currently applied, newest review rules first. */
export function activeLessons(stored: Lesson[], trades: Trade[], riskPct: number): Lesson[] {
  return [...recordLessons(trades, riskPct), ...BOOK_LESSONS, ...stored.filter((l) => l.active)];
}

/**
 * Lessons without the win-rate ones that rest on too few trades. On 29 Dec 2026 "Short trades have won
 * only 0 of 6" made the intraday desk's AI rule out every short: 6 trades can't show that.
 */
export const MIN_LESSON_TRADES = 20;
export const provenLessons = (lessons: Lesson[]) => lessons.filter((l) => l.basedOn == null || l.basedOn >= MIN_LESSON_TRADES);

/** Text block for AI prompts. Empty when there's nothing learned yet. */
export function lessonsPrompt(lessons: Lesson[]): string {
  if (!lessons.length) return "";
  return `\nThe learner's own lessons from past results (take them seriously; if this setup breaks any of them, say which in "ruleWarnings"):\n${lessons.map((l) => `- ${l.text}`).join("\n")}\n`;
}
