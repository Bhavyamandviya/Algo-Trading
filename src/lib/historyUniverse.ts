import "server-only";
import { todayIST } from "./dates";
import { fetchDaily, snapshots } from "./market";
import { historyStatus, warmHistory } from "./historyStore";
import { read } from "./store";
import { nseTickers } from "./universe";

/**
 * Which symbols the local history store keeps up to date: the liquid NSE stocks the intraday desk
 * can trade (priced ₹50+, ₹50 Cr+ traded a day, from one live snapshot of the whole market), plus
 * your watchlists, every stock you have traded, and the Nifty 50 index.
 */
export async function liquidUniverse(): Promise<string[]> {
  const db = await read();
  const own = [...db.settings.watchlist, ...db.watchlists.flatMap((w) => w.tickers), ...db.alerts.filter((a) => a.active).map((a) => a.ticker), ...db.trades.map((t) => t.ticker)].map((t) => `${t.replace(/\.(NS|BO)$/, "")}.NS`);
  let liquid: string[] = [];
  try {
    const snaps = await snapshots((await nseTickers(todayIST())).map((t) => `${t}.NS`));
    liquid = snaps.filter((q) => q.price >= 50 && (q.avgVolume * q.price) / 1e7 >= 50).sort((a, b) => b.avgVolume * b.price - a.avgVolume * a.price).map((q) => q.symbol);
  } catch { /* NSE list unavailable: keep your own stocks only */ }
  return [...new Set(["^NSEI", ...own, ...liquid])];
}

const g = globalThis as unknown as { __pdWarm?: Promise<{ ok: number; failed: string[]; symbols: number; at: string }> | null; __pdWarmLast?: { ok: number; failed: string[]; symbols: number; at: string } };

/** Update the whole store (one run at a time). The first run downloads ~5 years per stock. */
export function warmUniverse(limit = 800) {
  g.__pdWarm ??= (async () => {
    const symbols = (await liquidUniverse()).slice(0, limit);
    const r = await warmHistory(symbols, fetchDaily, 4);
    g.__pdWarmLast = { ...r, symbols: symbols.length, at: new Date().toISOString() };
    return g.__pdWarmLast;
  })().finally(() => { g.__pdWarm = null; });
  return g.__pdWarm;
}

export async function storeInfo() {
  return { ...(await historyStatus()), updating: !!g.__pdWarm, lastRun: g.__pdWarmLast ?? null };
}
