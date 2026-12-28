import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./paths";
import { todayIST } from "./dates";
import { lastFinalSession } from "./historyStore";
import { intradayBars } from "./market";
import type { Candle } from "./types";

/**
 * 5-minute bars kept in data/intraday5/ for the intraday backtest. Yahoo only offers about the last
 * 60 days, so each update adds to what is already saved and the history grows from here.
 */
const DIR = path.join(DATA_DIR, "intraday5");
type Packed = [date: string, time: string, o: number, h: number, l: number, c: number, v: number];
const fileFor = (s: string) => path.join(DIR, `${encodeURIComponent(s)}.json`);
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function readIntraday(symbol: string): Promise<Candle[]> {
  try {
    const j = JSON.parse(await fs.readFile(fileFor(symbol), "utf8")) as { bars: Packed[] };
    return j.bars.map(([date, time, open, high, low, close, volume]) => ({ date, time, open, high, low, close, volume }));
  } catch { return []; }
}

/** Add the finished sessions that are missing. Returns false if there was nothing to do. */
export async function updateIntraday(symbol: string): Promise<boolean> {
  const have = await readIntraday(symbol);
  const last = have.at(-1)?.date ?? "", final = lastFinalSession();
  if (last >= final) return false;
  const days = last ? Math.ceil((Date.parse(todayIST()) - Date.parse(last)) / 864e5) + 2 : 59;
  const fresh = (await intradayBars(symbol, days)).filter((b) => b.date > last && b.date <= final);
  if (!fresh.length) return false;
  const bars = [...have, ...fresh].map((b): Packed => [b.date, b.time ?? "", r2(b.open), r2(b.high), r2(b.low), r2(b.close), b.volume]);
  await fs.mkdir(DIR, { recursive: true });
  const tmp = `${fileFor(symbol)}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ symbol, bars }));
  await fs.rename(tmp, fileFor(symbol));
  return true;
}

export async function updateIntradayAll(symbols: string[], concurrency = 4): Promise<{ failed: string[] }> {
  const queue = [...symbols], failed: string[] = [];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) { try { await updateIntraday(s); } catch { failed.push(s); } }
  }));
  return { failed };
}
