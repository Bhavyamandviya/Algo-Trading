import { addDays } from "./dates";
import { pnl, rMultiple, side } from "./trades";
import { HORIZONS, HORIZON_KEYS, type Trade } from "./types";

const filled = (t: Trade) => t.status === "open" || t.status === "closed";
const within = (d: string | undefined, monday: string) => !!d && d >= monday && d <= addDays(monday, 6);

/** A filled trade that was entered or closed in the week. Orders that never filled don't count as trades. */
export const inWeek = (t: Trade, monday: string) => filled(t) && (within(t.filledOn ?? t.openedOn, monday) || within(t.closedOn, monday));

export function weekStats(trades: Trade[], monday: string) {
  const wt = trades.filter((t) => inWeek(t, monday));
  const taken = wt.filter((t) => within(t.filledOn ?? t.openedOn, monday));
  const closed = wt.filter((t) => t.status === "closed" && within(t.closedOn, monday));
  const unfilled = trades.filter((t) => t.status === "cancelled" && within(t.closedOn, monday));
  const wins = closed.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length;
  const pl = closed.reduce((a, t) => a + (pnl(t, t.exit) ?? 0), 0);
  const rs = closed.map(rMultiple).filter((x): x is number => x != null);
  return {
    trades: wt, taken: taken.length, closed, unfilled, wins, pl,
    winRate: closed.length ? Math.round((wins * 100) / closed.length) : null,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
  };
}

export interface FactorRow { label: string; n: number; wins: number; rate: number | null; pl: number }

/** Win rate by signal, so the review can show which signals actually worked. */
export function factorRows(list: Trade[]): FactorRow[] {
  const closed = list.filter((t) => t.status === "closed");
  const F: [string, (t: Trade) => boolean][] = [
    ["Bias: Bullish", (t) => /bull/i.test(t.bias)],
    ["Bias: not Bullish", (t) => !/bull/i.test(t.bias)],
    ["Technical score ≥ 60", (t) => (t.scores?.technical ?? 0) >= 60],
    ["Technical score < 60", (t) => !((t.scores?.technical ?? 0) >= 60)],
    ["Fundamental score ≥ 60", (t) => (t.scores?.fundamental ?? 0) >= 60],
    ["Fundamental score < 60", (t) => !((t.scores?.fundamental ?? 0) >= 60)],
    ["Money flow score ≥ 60", (t) => (t.scores?.moneyFlow ?? 0) >= 60],
    ["Money flow score < 60", (t) => !((t.scores?.moneyFlow ?? 0) >= 60)],
    ["Long trades", (t) => side(t) === "Long"],
    ["Short trades", (t) => side(t) === "Short"],
    ...HORIZON_KEYS.map((h): [string, (t: Trade) => boolean] => [`Holding: ${HORIZONS[h].label}`, (t) => t.horizon === h]),
  ];
  return F.map(([label, f]) => {
    const g = closed.filter(f);
    const wins = g.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length;
    return { label, n: g.length, wins, rate: g.length ? Math.round((wins * 100) / g.length) : null, pl: g.reduce((a, t) => a + (pnl(t, t.exit) ?? 0), 0) };
  });
}
