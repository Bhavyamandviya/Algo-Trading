/**
 * Mechanical F&O picking rules, shared by the backtest (scripts/fno-backtest.cjs) and the automatic
 * picker, so both make exactly the same decision. No storage or network code.
 *
 * Fixed on 31 Dec 2026, before any result was seen: 3 rules x 4 settings = 12 combinations.
 * The best combination on the first 60% of sessions is chosen, then judged once on the last 40%.
 *
 * Everything is decided after a session's close from that day's NSE file and earlier Nifty closes.
 * The order fills, if it does, at the NEXT session's closing prices.
 */
import { addSessions } from "./dates";
import { ideas, legsAtLimit, maxLossOf, FNO, type FnoDay, type Idea, type OptType, type OrderInput } from "./fno";

export const RULE_SYMBOL = "NIFTY"; // the most heavily traded options, so closing prices mean the most

export const RULES = {
  trend: "Nifty closed above its 20-day average, and that is above its 50-day average (rise). The reverse for a fall.",
  breakout: "Nifty made its highest close in 20 sessions (rise), or its lowest (fall).",
  pullback: "Nifty fell three sessions in a row but is still above its 50-day average (rise). The reverse for a fall.",
} as const;
export type RuleId = keyof typeof RULES;

/** `sessions`: least sessions left to expiry after the fill. `exit`: half = stop at half the cost, target halfway to full width. */
export interface RuleSetting { rule: RuleId; sessions: 3 | 8; exit: "half" | "hold" }
export const ALL_SETTINGS: RuleSetting[] = (Object.keys(RULES) as RuleId[]).flatMap((rule) =>
  ([3, 8] as const).flatMap((sessions) => (["half", "hold"] as const).map((exit) => ({ rule, sessions, exit }))));

export const MIN_CLOSES = 50;
const RULE_TRADES = 1000; // both options must have changed hands this often that day
const ROOM = 1.15;        // pay up to 15% more than the last close, or only trades that moved the wrong way would fill

const avg = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

/** Which way a rule points, from daily closes (oldest first, the last one being the decision day). */
export function direction(rule: RuleId, closes: number[]): OptType | null {
  if (closes.length < MIN_CLOSES) return null;
  const c = closes[closes.length - 1], m50 = avg(closes.slice(-50));
  if (rule === "trend") {
    const m20 = avg(closes.slice(-20));
    return c > m20 && m20 > m50 ? "CE" : c < m20 && m20 < m50 ? "PE" : null;
  }
  if (rule === "breakout") {
    const w = closes.slice(-21, -1);
    return c > Math.max(...w) ? "CE" : c < Math.min(...w) ? "PE" : null;
  }
  const d = closes.slice(-4), falls = d[1] < d[0] && d[2] < d[1] && d[3] < d[2], rises = d[1] > d[0] && d[2] > d[1] && d[3] > d[2];
  return falls && c > m50 ? "CE" : rises && c < m50 ? "PE" : null;
}

const tick = (v: number) => Math.max(0.05, Math.round(v * 20) / 20);

/** The spread to buy for a direction: within every limit, well traded, and needing the smallest move to break even. */
export function pickSpread(day: FnoDay, opt: OptType, session: string, s: Pick<RuleSetting, "sessions" | "exit">): { idea: Idea; order: OrderInput } | null {
  const { fit, expiries } = ideas(day, RULE_SYMBOL, opt, session);
  const expiry = expiries.find((e) => e >= addSessions(session, s.sessions));
  const need = (i: Idea) => (opt === "CE" ? i.movePct : -i.movePct);
  const best = fit
    .filter((i) => i.sell != null && i.expiry === expiry && i.trades >= RULE_TRADES && maxLossOf(i, legsAtLimit(tick(i.cost * ROOM), i.close)) <= FNO.maxLoss)
    .sort((a, b) => need(a) - need(b) || b.trades - a.trades)[0];
  if (!best) return null;
  const w = Math.abs(best.sell! - best.buy), hold = s.exit === "hold";
  return {
    idea: best,
    order: {
      symbol: RULE_SYMBOL, expiry: best.expiry, opt, buy: best.buy, sell: best.sell, lots: 1,
      limit: tick(best.cost * ROOM), stop: hold ? 0.05 : tick(best.cost / 2), target: tick(hold ? w - 0.05 : best.cost + (w - best.cost) / 2),
    },
  };
}
