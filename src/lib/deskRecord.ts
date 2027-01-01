import "server-only";
import { addDays, todayIST } from "./dates";
import { followPick } from "./deskScore";
import { history, intradayBars } from "./market";
import { kvGet, kvSet, withLock } from "./store";
import { istStamp } from "./trades";
import type { Candle, DeskRecord, RecordedPick } from "./types";

/** Saved by month, away from the main document: about 50 picks a day would make every page slower. */
const START = "2027-01";
const keyOf = (month: string) => `desk-record-${month}`;
const g = globalThis as unknown as { __pdFollowAt?: number };
const unfinished = (p: RecordedPick) => p.status === "waiting" || p.status === "open";

async function load(month: string): Promise<DeskRecord> {
  const s = await kvGet(keyOf(month));
  return s ? (JSON.parse(s) as DeskRecord) : { days: [], picks: [] };
}

/** Change one month's record. The lock stops your computer and the website from overwriting each other. */
async function change(month: string, f: (r: DeskRecord) => DeskRecord): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const ok = await withLock("desk-record", 20, async () => { await kvSet(keyOf(month), JSON.stringify(f(await load(month)))); return true; });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
  }
  throw new Error("Couldn't save the recorded picks: the record stayed locked.");
}

/** Save a scan's picks. A scan that found nothing still counts its day. */
export const saveScan = (day: string, picks: RecordedPick[]) =>
  change(day.slice(0, 7), (r) => ({ days: [...new Set([...r.days, day])], picks: [...r.picks, ...picks] }));

export const picksOn = async (day: string) => (await load(day.slice(0, 7))).picks.filter((p) => p.date === day);

export async function fullRecord(): Promise<DeskRecord> {
  const months: string[] = [], end = todayIST().slice(0, 7);
  for (let m = START; m <= end; m = addDays(`${m}-28`, 7).slice(0, 7)) months.push(m);
  const all = await Promise.all(months.map(load));
  return { days: all.flatMap((r) => r.days), picks: all.flatMap((r) => r.picks) };
}

/** Bring unfinished picks up to date, at most every 10 minutes. Days missed while everything was off are caught up. */
export async function followRecord(force = false): Promise<string | null> {
  if (!force && Date.now() - (g.__pdFollowAt ?? 0) < 10 * 60e3) return null;
  const today = todayIST(), months = [...new Set([addDays(today, -40).slice(0, 7), today.slice(0, 7)])].filter((m) => m >= START);
  let finished = 0, checked = 0;
  for (const month of months) {
    const todo = (await load(month)).picks.filter(unfinished);
    if (!todo.length) continue;
    g.__pdFollowAt = Date.now();
    const symbols = [...new Set(todo.map((p) => p.ticker))], now = istStamp(), done = new Map<string, RecordedPick>();
    for (let i = 0; i < symbols.length; i += 8) {
      await Promise.all(symbols.slice(i, i + 8).map(async (s) => {
        const mine = todo.filter((p) => p.ticker === s), first = mine.map((p) => p.date).sort()[0];
        const back = Math.ceil((Date.now() - Date.parse(`${first}T00:00:00+05:30`)) / 864e5) + 1;
        try {
          const [daily, five, one] = await Promise.all([history(`${s}.NS`, back + 10), intradayBars(`${s}.NS`, back), intradayBars(`${s}.NS`, back, "1m").catch(() => [] as Candle[])]);
          for (const p of mine) {
            const on = (l: Candle[]) => l.filter((b) => b.date === p.date), fine = on(one);
            // 1-minute candles where Yahoo still has them (7 days). Only the 5-minute data has the official close, at 15:30.
            const bars = fine.length ? [...fine.filter((b) => b.time! < "15:30"), ...on(five).filter((b) => b.time! >= "15:30")] : on(five);
            if (bars.length) done.set(p.id, followPick(p, daily, bars, now));
          }
        } catch { /* tried again at the next check */ }
      }));
    }
    await change(month, (r) => ({ ...r, picks: r.picks.map((p) => (unfinished(p) ? done.get(p.id) ?? p : p)) }));
    checked += done.size;
    finished += [...done.values()].filter((p) => !unfinished(p)).length;
  }
  return checked ? `recorded picks: ${checked} checked, ${finished} finished` : null;
}
