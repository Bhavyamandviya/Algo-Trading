import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./paths";
import { addDays, istNow, isTradingDay, todayIST } from "./dates";
import type { Candle } from "./types";

/**
 * Local store of daily bars, one JSON file per symbol in data/history/ (not in git).
 *
 * The first request for a symbol downloads about 5 years from Yahoo and saves it. After that only
 * the missing days are fetched (a small request), and when the store is already up to date and the
 * market is shut, nothing is fetched at all. Backtests and scans read the files directly.
 *
 * Only finished sessions are saved: today's bar keeps changing until the close, so it is added to
 * what callers get but written to disk only after 4:30 PM IST, once Yahoo has the official close.
 * If an overlapping day no longer matches what was saved (a split or bonus issue makes Yahoo
 * re-scale old prices), the whole history is downloaded again.
 */

export type DailyFetcher = (symbol: string, from: Date) => Promise<Candle[]>;

interface StoredFile { symbol: string; from: string; savedAt: string; bars: Candle[] }
interface Mem { at: number; file: StoredFile; live: Candle | null }

const DIR = path.join(DATA_DIR, "history");
const FULL_DAYS = 5 * 366;
const FINAL_MINS = 16 * 60 + 30; // after 4:30 PM IST today's daily bar is final
const g = globalThis as unknown as { __pdHist?: Map<string, Mem>; __pdHistBusy?: Map<string, Promise<Mem>> };
const mem: Map<string, Mem> = (g.__pdHist ??= new Map());
const busy: Map<string, Promise<Mem>> = (g.__pdHistBusy ??= new Map());

const fileFor = (symbol: string) => path.join(DIR, `${encodeURIComponent(symbol)}.json`);
const minsIST = () => { const d = istNow(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

/** The latest session whose daily bar is final. */
export function lastFinalSession(): string {
  const today = todayIST();
  if (isTradingDay(today) && minsIST() >= FINAL_MINS) return today;
  let d = addDays(today, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

/** Trading day, between 9:00 AM and 4:30 PM: today's bar is live. */
const liveSession = () => isTradingDay(todayIST()) && minsIST() >= 540 && minsIST() < FINAL_MINS;

export async function readStored(symbol: string): Promise<StoredFile | null> {
  try {
    const f = JSON.parse(await fs.readFile(fileFor(symbol), "utf8")) as StoredFile;
    return Array.isArray(f.bars) ? f : null;
  } catch {
    return null;
  }
}

async function save(f: StoredFile) {
  try {
    await fs.mkdir(DIR, { recursive: true });
    const target = fileFor(f.symbol);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(f));
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(tmp, target); return; } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if ((code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") || attempt >= 8) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
      }
    }
  } catch {
    // Disk not writable: carry on without the file; data still comes from Yahoo.
  }
}

/** Split the fetched bars into final sessions and today's still-changing bar. */
function splitFinal(bars: Candle[]): { final: Candle[]; live: Candle | null } {
  const last = lastFinalSession();
  const final = bars.filter((b) => b.date <= last);
  const after = bars.filter((b) => b.date > last);
  return { final, live: after.at(-1) ?? null };
}

async function refresh(symbol: string, fetcher: DailyFetcher, needFrom: string): Promise<Mem> {
  const today = todayIST();
  let file = mem.get(symbol)?.file ?? (await readStored(symbol));
  const fullFetch = async () => {
    const from = addDays(today, -Math.max(FULL_DAYS, Math.ceil((Date.parse(today) - Date.parse(needFrom)) / 864e5) + 5));
    const { final, live } = splitFinal(await fetcher(symbol, new Date(from + "T00:00:00+05:30")));
    const f: StoredFile = { symbol, from, savedAt: new Date().toISOString(), bars: final };
    await save(f);
    return { at: Date.now(), file: f, live };
  };
  if (!file || !file.bars.length || file.from > needFrom) return fullFetch();

  const lastSaved = file.bars[file.bars.length - 1].date;
  // Up to date and nothing is trading: no request at all.
  if (lastSaved >= lastFinalSession() && !liveSession()) return { at: Date.now(), file, live: null };

  const fresh = await fetcher(symbol, new Date(addDays(lastSaved, -10) + "T00:00:00+05:30"));
  const byDate = new Map(file.bars.map((b) => [b.date, b]));
  // A changed price on a day we already had means Yahoo re-scaled history (split/bonus): start over.
  const rescaled = fresh.some((b) => { const o = byDate.get(b.date); return o && o.close > 0 && Math.abs(b.close - o.close) / o.close > 0.02; });
  if (rescaled) return fullFetch();
  const { final, live } = splitFinal(fresh);
  for (const b of final) byDate.set(b.date, b);
  const bars = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (bars.length !== file.bars.length || final.some((b) => b.date >= lastSaved)) {
    file = { ...file, savedAt: new Date().toISOString(), bars };
    await save(file);
  }
  return { at: Date.now(), file, live };
}

/**
 * Daily candles for the last `days` calendar days, oldest first, including today's live bar during
 * market hours. Same result as asking Yahoo directly, but from the local store where possible.
 */
export async function cachedHistory(symbol: string, days: number, fetcher: DailyFetcher): Promise<Candle[]> {
  const needFrom = addDays(todayIST(), -days);
  const m = mem.get(symbol);
  const ttl = liveSession() ? 30e3 : 15 * 60e3;
  let got: Mem;
  if (m && Date.now() - m.at < ttl && m.file.from <= needFrom) got = m;
  else {
    let p = busy.get(symbol);
    if (!p) {
      p = refresh(symbol, fetcher, needFrom).finally(() => busy.delete(symbol));
      busy.set(symbol, p);
    }
    got = await p;
    mem.set(symbol, got);
  }
  const bars = got.live && got.live.date > (got.file.bars.at(-1)?.date ?? "") ? [...got.file.bars, got.live] : got.file.bars;
  return bars.filter((b) => b.date >= needFrom);
}

/** Bring many symbols up to date, a few at a time (used after the close and from the API). */
export async function warmHistory(symbols: string[], fetcher: DailyFetcher, concurrency = 4): Promise<{ ok: number; failed: string[] }> {
  let ok = 0;
  const failed: string[] = [];
  const queue = [...symbols];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try { await cachedHistory(s, FULL_DAYS - 10, fetcher); ok++; } catch { failed.push(s); }
    }
  }));
  return { ok, failed };
}

/** What is stored: symbols, bars and the newest day. */
export async function historyStatus() {
  let names: string[] = [];
  try { names = (await fs.readdir(DIR)).filter((n) => n.endsWith(".json")); } catch { /* no store yet */ }
  let bars = 0, newest = "", oldest = "";
  for (const n of names) {
    const f = await readStored(decodeURIComponent(n.slice(0, -5)));
    if (!f?.bars.length) continue;
    bars += f.bars.length;
    const last = f.bars.at(-1)!.date, first = f.bars[0].date;
    if (last > newest) newest = last;
    if (!oldest || first < oldest) oldest = first;
  }
  return { symbols: names.length, bars, oldest, newest, lastFinalSession: lastFinalSession(), dir: "data/history" };
}
