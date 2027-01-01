import { roundTripCharges } from "./charges";
import { evaluate } from "./trades";
import type { Candle, DeskRecord, RecordedPick, Trade } from "./types";

/**
 * Record-only intraday (the user's choice, 1 Jan 2027, after 25 paper trades lost ₹7,692 and a review
 * found no proven edge). Each scan saves three picks and places nothing: the AI's, the written rule's,
 * and a random stock from the same shortlist. All three face the same checks and costs.
 *
 * The pass mark was fixed before the first pick was saved, so it must not be changed to suit the results.
 */
export const ARMS = { ai: "AI", rule: "Written rule", random: "Random stock" } as const;
export type Arm = keyof typeof ARMS;
export const PASS_DAYS = 120;
export const PASS_TEXT = `${PASS_DAYS} trading days recorded, an average result after costs above zero with a 95% range that stays above zero, and better than the random picks.`;
/** Real orders fill a little worse than the price on screen: this share of the value, on the way in and out. */
export const SLIPPAGE = 0.0005;
/** An entry not reached in this many minutes no longer counts, as on the desk. */
export const WAIT_MINS = 20;
const MIN_RANGE_DAYS = 10;

const mins = (stamp: string) => +stamp.slice(11, 13) * 60 + +stamp.slice(14, 16);
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Result in rupees after charges and slippage. */
export function netResult(p: Pick<RecordedPick, "side" | "qty">, fill: number, exit: number): number {
  const a = fill * p.qty, b = exit * p.qty, long = p.side === "Long";
  return (long ? b - a : a - b) - roundTripCharges(long ? a : b, long ? b : a, true).total - (a + b) * SLIPPAGE;
}

/** Work out a pick from its day's candles. Always starts from the saved pick, so it can be run again safely. */
export function followPick(p: RecordedPick, daily: Candle[], bars: Candle[], now: string): RecordedPick {
  const t = {
    entry: p.entry, stop: p.stop, target: p.target, qty: p.qty, horizon: "intraday", openedOn: p.date, openedAt: p.at, expiresOn: p.date,
    ...(p.trigger ? { status: "pending", trigger: p.trigger } : { status: "open", fillPrice: p.fill, filledOn: p.date, filledAt: p.at }),
  } as Trade;
  const u = evaluate(t, daily, bars, null, now);
  if (!u) return p;
  const fill = u.fillPrice ?? (p.trigger ? undefined : p.fill), filledAt = u.filledAt ?? (p.trigger ? undefined : p.at);
  const seen = bars.filter((b) => b.date === p.date).at(-1)?.time;
  if (p.trigger && (filledAt ? mins(filledAt) - mins(p.at) > WAIT_MINS : u.status === "cancelled" || (!!seen && mins(`${p.date} ${seen}`) - mins(p.at) > WAIT_MINS)))
    return { ...p, status: "unfilled", fill: undefined, filledAt: undefined };
  const out: RecordedPick = { ...p, fill, filledAt, last: u.lastPrice ?? p.last, status: fill == null ? "waiting" : "open" };
  const px = u.status === "closed" ? u.exit : out.last;
  if (fill != null && px != null) { out.net = r2(netResult(p, fill, px)); out.r = r2(out.net / (Math.abs(p.entry - p.stop) * p.qty)); }
  return u.status === "closed" ? { ...out, status: "done", exit: u.exit, exitReason: u.exitReason } : out;
}

export interface ArmScore { arm: Arm; n: number; days: number; wins: number; net: number; avgR: number | null; low: number | null; high: number | null }

/** Finished picks only. Picks on one day move together, so the range treats each day as one piece of evidence. */
export function armScore(picks: RecordedPick[], arm: Arm): ArmScore {
  const done = picks.filter((p) => p.arm === arm && p.status === "done" && p.r != null), n = done.length;
  const byDay = new Map<string, number[]>();
  for (const p of done) byDay.set(p.date, [...(byDay.get(p.date) ?? []), p.r!]);
  const days = byDay.size, avgR = n ? done.reduce((s, p) => s + p.r!, 0) / n : null;
  let low: number | null = null, high: number | null = null;
  if (avgR != null && days >= MIN_RANGE_DAYS) {
    const sq = [...byDay.values()].reduce((s, rs) => s + rs.reduce((a, r) => a + r - avgR, 0) ** 2, 0);
    const half = (1.96 * Math.sqrt((sq * days) / (days - 1))) / n;
    low = avgR - half; high = avgR + half;
  }
  return { arm, n, days, wins: done.filter((p) => p.net! > 0).length, net: done.reduce((s, p) => s + p.net!, 0), avgR, low, high };
}

export interface ScoreCard { from: string | null; days: number; arms: ArmScore[]; verdict: string }

export function scoreCard(rec: DeskRecord): ScoreCard {
  const arms = (Object.keys(ARMS) as Arm[]).map((a) => armScore(rec.picks, a)), random = arms.find((a) => a.arm === "random")!;
  const passed = arms.filter((a) => a.arm !== "random" && a.low != null && a.low > 0 && a.avgR! > (random.avgR ?? Infinity));
  const verdict = rec.days.length < PASS_DAYS ? `Too early to judge: ${rec.days.length} of ${PASS_DAYS} trading days recorded.`
    : passed.length ? `Passed: ${passed.map((a) => ARMS[a.arm]).join(" and ")}.` : "Not passed: nothing here has shown a reliable profit.";
  return { from: [...rec.days].sort()[0] ?? null, days: rec.days.length, arms, verdict };
}
