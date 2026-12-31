import "server-only";
import { isTradingDay, todayIST } from "./dates";
import { fetchDaily } from "./market";
import { scoreView, type MarketView } from "./marketRules";
import { kvGet, kvSet, mutate } from "./store";
import { istStamp } from "./trades";
import type { Candle } from "./types";

const KEY = "market-view", BREADTH_KEY = "market-breadth";

export async function savedView(): Promise<MarketView | null> {
  try { return JSON.parse((await kvGet(KEY)) ?? "null"); } catch { return null; }
}

/** Saved by the evening research run, which has every stock's prices at hand. */
export const saveBreadth = (session: string, share: number) => kvSet(BREADTH_KEY, JSON.stringify({ session, share }));

/** Today's market view from the last finished sessions only, so it is the same whenever it is worked out. */
export async function buildView(): Promise<MarketView> {
  const today = todayIST();
  // Not through the local price store: it treats 3:30 PM IST as the end of the day, which is mid-session in the US.
  const get = (s: string, days: number) => fetchDaily(s, new Date(Date.now() - days * 864e5)).then((b) => b.filter((x) => x.date < today)).catch(() => [] as Candle[]);
  const [sp, vix, brent, nifty, saved] = await Promise.all([get("^GSPC", 15), get("^INDIAVIX", 15), get("BZ=F", 15), get("^NSEI", 100), kvGet(BREADTH_KEY).catch(() => null)]);
  const change = (b: Candle[]) => (b.length > 1 ? (b.at(-1)!.close / b.at(-2)!.close - 1) * 100 : null);
  const avg = (n: number) => nifty.slice(-n).reduce((s, b) => s + b.close, 0) / n;
  const last = nifty.at(-1), known = nifty.length >= 50 && !!last;
  let breadth: number | null = null;
  try { const b = JSON.parse(saved ?? "null"); if (b && b.session === last?.date) breadth = b.share; } catch { /* scored as 0 */ }
  return {
    date: today, ranAt: istStamp(),
    ...scoreView({ us: change(sp), vix: change(vix), brent: change(brent), aboveBoth: known ? last.close > avg(20) && last.close > avg(50) : null, belowBoth: known ? last.close < avg(20) && last.close < avg(50) : null, breadth }),
  };
}

/**
 * Once a day, before the open if possible: work out the view, and unless it is good for buying, cancel
 * research orders that haven't been bought yet. Open positions keep their own stop and target.
 */
export async function morningGate(): Promise<string | null> {
  const today = todayIST();
  if (!isTradingDay(today) || (await savedView())?.date === today) return null;
  const view = await buildView();
  if (view.parts.every((p) => p.value === "not available")) throw new Error("no market prices available yet");
  let cancelled: string[] = [];
  if (view.score < 2) {
    cancelled = await mutate((db) => db.trades.filter((t) => t.status === "pending" && t.maxSessions).map((t) => {
      Object.assign(t, { status: "cancelled", exitReason: "Cancelled", closedOn: today });
      return t.ticker;
    }));
  }
  await kvSet(KEY, JSON.stringify(view));
  return `market view: ${view.verdict} (${view.score})${cancelled.length ? `; held back ${cancelled.join(", ")}` : ""}`;
}
