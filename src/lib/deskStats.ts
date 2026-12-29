import { costBasis, pnl, side } from "./trades";
import type { Lesson, Trade } from "./types";

/**
 * What the intraday desk's own closed trades show, split by how each trade was entered. A group turns
 * into a lesson for the desk's AI only when it clearly differs from the desk's other trades: a few
 * wins or losses in a row say nothing, and with this many groups some always look good or bad by luck.
 */
const MIN_TRADES = 20, MIN_DAYS = 5, MIN_T = 2.5;

export interface DeskRow { label: string; n: number; days: number; wins: number; net: number; avgR: number | null; verdict: "better" | "worse" | "unclear" | "too few" }

/** Result as a multiple of the planned risk, after charges. */
const netR = (t: Trade) => (pnl(t, t.exit) ?? 0) / (Math.abs(costBasis(t) - t.stop) * t.qty || 1);
const snapshot = (t: Trade) => t.signals.technical.find((m) => m.label === "Intraday snapshot")?.value ?? "";
const num = (t: Trade, re: RegExp) => { const m = snapshot(t).match(re); return m ? +m[1] : null; };
const volume = (t: Trade) => num(t, /volume ([\d.]+)× normal/);
const gap = (t: Trade) => num(t, /gap (-?[\d.]+)%/);
const time = (t: Trade) => t.openedAt?.slice(11) ?? "";
/** Is the index moving the trade's way? Null when nearly flat or not recorded. */
const withNifty = (t: Trade) => (t.desk?.niftyPct == null || Math.abs(t.desk.niftyPct) < 0.1 ? null : t.desk.niftyPct > 0 === (side(t) === "Long"));

const GROUPS: [string, (t: Trade) => boolean][] = [
  ["Longs", (t) => side(t) === "Long"],
  ["Shorts", (t) => side(t) === "Short"],
  ["Entered before 11 AM", (t) => time(t) !== "" && time(t) < "11:00"],
  ["Entered 11 AM to 1 PM", (t) => time(t) >= "11:00" && time(t) < "13:00"],
  ["Entered after 1 PM", (t) => time(t) >= "13:00"],
  ["Volume 1.5× normal or more", (t) => (volume(t) ?? 0) >= 1.5],
  ["Volume under 1.5× normal", (t) => { const v = volume(t); return v != null && v < 1.5; }],
  ["Opened with a gap of 1% or more", (t) => Math.abs(gap(t) ?? 0) >= 1],
  ["In Nifty's direction", (t) => withNifty(t) === true],
  ["Against Nifty's direction", (t) => withNifty(t) === false],
  ["With fresh news", (t) => t.desk?.news === true],
  ["Without fresh news", (t) => t.desk?.news === false],
  ["Picked by the AI", (t) => t.desk?.by === "AI"],
  ["Picked by the fallback rules", (t) => t.desk?.by === "Rules"],
];

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const spread = (a: number[]) => { const m = mean(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length; };

export function deskRows(trades: Trade[]): DeskRow[] {
  const closed = trades.filter((t) => t.horizon === "intraday" && t.status === "closed" && t.exit != null);
  const row = (label: string, g: Trade[], rest: Trade[]): DeskRow => {
    const rs = g.map(netR), days = new Set(g.map((t) => t.openedOn)).size;
    let verdict: DeskRow["verdict"] = "too few";
    if (g.length >= MIN_TRADES && rest.length >= MIN_TRADES && days >= MIN_DAYS) {
      const other = rest.map(netR), se = Math.sqrt(spread(rs) + spread(other)), diff = mean(rs) - mean(other);
      verdict = se > 0 && Math.abs(diff) / se >= MIN_T ? (diff > 0 ? "better" : "worse") : "unclear";
    }
    return { label, n: g.length, days, wins: g.filter((t) => netR(t) > 0).length, net: g.reduce((s, t) => s + (pnl(t, t.exit) ?? 0), 0), avgR: rs.length ? mean(rs) : null, verdict };
  };
  return [row("All intraday trades", closed, []), ...GROUPS.map(([label, f]) => row(label, closed.filter(f), closed.filter((t) => !f(t))))].filter((r) => r.n > 0);
}

/** The clear differences only, worded for the desk's AI. */
export function deskLessons(trades: Trade[]): Lesson[] {
  return deskRows(trades).filter((r) => r.verdict === "better" || r.verdict === "worse").map((r) => ({
    id: `record:desk:${r.label}`, source: "record", createdOn: "", active: true, basedOn: r.n,
    text: `Past intraday trades, "${r.label}": ${r.wins} of ${r.n} won over ${r.days} days, averaging ${r.avgR!.toFixed(2)}R after charges, clearly ${r.verdict} than the desk's other trades. ${r.verdict === "worse" ? "Need a much stronger setup before taking another." : "Prefer these when setups are otherwise equal."}`,
  }));
}
