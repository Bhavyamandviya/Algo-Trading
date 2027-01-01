import "server-only";
import * as groww from "./groww";
import { errMessage } from "./http";
import { history, intradayBars, quotes } from "./market";
import { kvGet, kvSet, mutate, read, storageKind } from "./store";
import { marketOpen, todayIST } from "./dates";
import { evaluate, isLong, istStamp, type TradeUpdate } from "./trades";
import type { Candle, Trade } from "./types";

const DAY = 864e5;

export interface UpdateResult {
  updated: number; closed: number; filled: number; expired: number;
  missing: string[]; source: "groww" | "yahoo" | "none"; growwNote: string | null; at: string;
}

// Kept on globalThis: the background refresh and the API routes load this module separately.
const g = globalThis as unknown as { __pdLast?: UpdateResult | null; __pdRunning?: Promise<UpdateResult> | null };


/** The most recent update, whether started by you, the background refresh or Vercel's schedule. */
export async function lastUpdate(): Promise<UpdateResult | null> {
  if (storageKind() !== "redis") return g.__pdLast ?? null;
  try { return JSON.parse((await kvGet("last-check")) ?? "null"); } catch { return g.__pdLast ?? null; }
}

/**
 * Check every open trade and pending order against the latest prices and close or fill any that
 * reached their levels. Daily bars come from Yahoo (NSE prices are usually seconds old, BSE up to 15 minutes);
 * with Groww connected, the last 29 days use 5-minute bars and Groww's last traded price.
 * Overlapping calls share one run.
 */
export function updatePositions(): Promise<UpdateResult> {
  g.__pdRunning ??= run().then(async (r) => { if (storageKind() === "redis") await kvSet("last-check", JSON.stringify(r)).catch(() => {}); return (g.__pdLast = r); }).finally(() => { g.__pdRunning = null; });
  return g.__pdRunning;
}

/** Has `price` reached a level that should fill or close this trade? */
export function touches(t: Trade, price: number): boolean {
  if (t.status === "pending") return t.trigger === "above" ? price >= t.entry : price <= t.entry;
  if (t.status !== "open") return false;
  return isLong(t) ? price <= t.stop || price >= t.target : price >= t.stop || price <= t.target;
}

/**
 * The quick check between full ones: one small request for the latest prices, and a full check only
 * when a price has reached an entry, stop or target. Returns what was touched, or null.
 */
export async function quickCheck(): Promise<string | null> {
  if (!marketOpen()) return null;
  const live = (await read()).trades.filter((t) => t.status === "open" || t.status === "pending");
  if (!live.length) return null;
  const px = new Map((await quotes([...new Set(live.map((t) => t.symbol))])).map((q) => [q.symbol, q.price]));
  const hit = live.filter((t) => { const p = px.get(t.symbol); return p != null && touches(t, p); });
  if (!hit.length) return null;
  const r = await updatePositions();
  return `quick check ${r.at} IST: ${hit.map((t) => t.ticker).join(", ")} reached a level; ${r.filled} filled, ${r.closed} closed`;
}

async function run(): Promise<UpdateResult> {
  const open = (await read()).trades.filter((t) => t.status === "open" || t.status === "pending");
  if (!open.length) return ({ updated: 0, closed: 0, filled: 0, expired: 0, missing: [], source: "none", growwNote: null, at: istStamp() });
  const symbols = [...new Set(open.map((t) => t.symbol))];
  const daily = new Map<string, Candle[]>();
  const intra = new Map<string, Candle[]>();
  let ltps: Record<string, number> = {};
  const missing: string[] = [];
  let growwNote: string | null = null;
  let yahooIntra = 0;

  await Promise.all(symbols.map(async (s) => {
    try { daily.set(s, await history(s, 400)); } catch { missing.push(s.replace(/\.(NS|BO)$/, "")); }
  }));

  if ((await groww.configuredSource()) != null) {
    try {
      const nse = symbols.filter((s) => s.endsWith(".NS")).map((s) => s.slice(0, -3));
      ltps = await groww.ltp(nse, "NSE");
      for (const s of symbols.filter((x) => x.endsWith(".NS"))) {
        const earliest = Math.min(...open.filter((o) => o.symbol === s).map((o) => Date.parse(o.openedOn + "T00:00:00+05:30")));
        intra.set(s, await groww.candles(s.slice(0, -3), Math.max(earliest, Date.now() - 29 * DAY), Date.now(), "5minute", "NSE"));
      }
    } catch (e) {
      growwNote = errMessage(e);
    }
  }

  // Without Groww data, use Yahoo's free 5-minute candles (about 60 days back) for recent trades,
  // so fills, stops and targets are checked minute by minute, not on daily highs and lows.
  await Promise.all(symbols.filter((s) => !intra.has(s)).map(async (s) => {
    const earliest = Math.min(...open.filter((o) => o.symbol === s).map((o) => Date.parse(o.openedOn + "T00:00:00+05:30")));
    const days = Math.ceil((Date.now() - earliest) / DAY) + 1;
    if (days > 55) return; // older trades keep using daily bars for the early part
    try {
      const bars = await intradayBars(s, days);
      if (bars.length) { intra.set(s, bars); yahooIntra++; }
    } catch { /* daily bars still work */ }
  }));

  // Intraday trades are judged on 1-minute candles: the 5-minute candle in which an order filled can't be
  // used (what came first is unknown), which left up to 5 minutes where a touched stop went unseen.
  const fine = new Map<string, Candle[]>();
  await Promise.all([...new Set(open.filter((t) => t.horizon === "intraday" && t.openedOn === todayIST()).map((t) => t.symbol))].map(async (s) => {
    try {
      const bars = await intradayBars(s, 1, "1m");
      // Only the 5-minute data carries the official close, as a 15:30 candle.
      if (bars.length) fine.set(s, [...bars.filter((b) => (b.time ?? "") < "15:30"), ...(intra.get(s) ?? []).filter((b) => b.date === todayIST() && (b.time ?? "") >= "15:30")]);
    } catch { /* 5-minute candles still work */ }
  }));

  const counts = await mutate((db) => {
    let updated = 0, closed = 0, filled = 0, expired = 0;
    for (const t of db.trades) {
      if ((t.status !== "open" && t.status !== "pending") || !daily.has(t.symbol)) continue;
      const u: TradeUpdate | null = evaluate(t, daily.get(t.symbol)!, (t.horizon === "intraday" ? fine.get(t.symbol) : null) ?? intra.get(t.symbol) ?? null, ltps[t.ticker] ?? null);
      if (!u) continue;
      // Today's daily bar is the latest price so far: label it with the time it was fetched.
      if (u.lastChecked === todayIST()) u.lastChecked = istStamp();
      if (t.status === "pending" && u.fillPrice != null) filled++;
      Object.assign(t, u);
      updated++;
      if (u.status === "closed") closed++;
      if (u.status === "cancelled") expired++;
    }
    return { updated, closed, filled, expired };
  });
  return ({ ...counts, missing, source: intra.size > yahooIntra ? "groww" : "yahoo", growwNote, at: istStamp() });
}
