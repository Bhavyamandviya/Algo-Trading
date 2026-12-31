import "server-only";
import { snapshots } from "./market";

/**
 * The whole NSE cash market for the intraday desk: every "EQ" series stock from NSE's own list
 * (about 2,450; BE/BZ series are trade-to-trade and can't be traded intraday). The list is
 * downloaded once a day; if NSE can't be reached, the desk falls back to its own liquid stocks.
 */
const LIST_URL = "https://archives.nseindia.com/content/equities/EQUITY_L.csv";
const g = globalThis as unknown as { __pdNse?: { day: string; tickers: string[] } };

export async function nseTickers(day: string): Promise<string[]> {
  if (g.__pdNse?.day === day) return g.__pdNse.tickers;
  const res = await fetch(LIST_URL, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`NSE stock list: HTTP ${res.status}`);
  const tickers = (await res.text()).split(/\r?\n/).slice(1).map((l) => l.split(",")).filter((c) => c[2]?.trim() === "EQ").map((c) => c[0].trim());
  if (tickers.length < 1000) throw new Error(`NSE stock list looks wrong (${tickers.length} stocks)`);
  g.__pdNse = { day, tickers };
  return tickers;
}

export interface Mover { ticker: string; changePct: number; relVol: number; turnoverCr: number; score: number }

/**
 * Screen the whole market on one live snapshot and return the stocks most worth a full intraday
 * scan: liquid (₹50 Cr+ a day), priced ₹50+, moving and trading more than usual for the time of
 * day. Stocks near a price band (circuit) are dropped: they can lock and stop trading.
 */
export async function topMovers(day: string, sessionFraction: number, limit = 30): Promise<{ movers: Mover[]; screened: number; liquid: number; down: number }> {
  const tickers = await nseTickers(day);
  const snaps = await snapshots(tickers.map((t) => `${t}.NS`));
  let liquid = 0, down = 0; // how many liquid stocks are falling: Nifty alone can hide a weak market
  const movers = snaps.flatMap((q) => {
    const turnoverCr = (q.avgVolume * q.price) / 1e7;
    if (q.price < 50 || turnoverCr < 50 || !q.avgVolume) return [];
    liquid++;
    if (q.changePct < 0) down++;
    if (Math.abs(q.changePct) > 7) return []; // near 10% / 20% bands, or already a huge move
    const relVol = q.volume / (q.avgVolume * sessionFraction);
    const score = Math.min(Math.abs(q.changePct), 5) + Math.min(relVol, 4) + Math.min(turnoverCr / 500, 1);
    return [{ ticker: q.symbol.replace(/\.NS$/, ""), changePct: q.changePct, relVol, turnoverCr, score }];
  });
  movers.sort((a, b) => b.score - a.score);
  return { movers: movers.slice(0, limit), screened: snaps.length, liquid, down };
}
