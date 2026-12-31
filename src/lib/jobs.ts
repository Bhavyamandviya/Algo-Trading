import "server-only";
import { checkAlerts } from "./alerts";
import { istNow, isTradingDay, marketOpen } from "./dates";
import { autoFno, updateFno } from "./fnoDesk";
import { lastFinalSession } from "./historyStore";
import { errMessage } from "./http";
import { intradaySlots, runIntradayDesk } from "./intradayDesk";
import { noteDue, runMorningNote } from "./morningNote";
import { runResearch, savedRuns } from "./researchAgent";
import { read, withLock } from "./store";
import { updatePositions } from "./updatePositions";

/**
 * The app's automatic work, shared by the timer on your computer (backgroundRefresh.ts) and Vercel's
 * schedule (/api/cron). Everything here is safe to run twice: each part first checks whether it is
 * due, and a lock in the shared database stops two servers from placing the same trades.
 */
/** Today, and minutes since midnight, in India. */
const clock = () => { const d = istNow(); return { day: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() }; };

/**
 * Runs start up to 15 minutes late (14 min 48 s on 28 Dec 2026), so the 9:01 run lands around the open.
 * If it arrives between 9:14:00 and 9:16:30, wait until 9:16:30, when the first prices are in.
 */
export function waitForOpen(now: Date): number {
  if (!isTradingDay(now.toISOString().slice(0, 10))) return 0;
  const s = now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const from = (9 * 60 + 14) * 60, to = (9 * 60 + 16) * 60 + 30;
  return s >= from && s < to ? (to - s) * 1000 : 0;
}

/** Before the open: the morning note. In market hours: alerts, the intraday desk when it is due, then fills, stops and targets. */
export async function marketCheck(): Promise<string[]> {
  const { day, mins } = clock();
  // After the close, keep checking until 4:30 PM so intraday trades close at the official closing
  // price once Yahoo posts it (usually a few minutes after 3:30). Re-running is harmless.
  const afterClose = mins >= 932 && mins < 990 && isTradingDay(day);
  if (await noteDue().catch(() => false)) {
    // Several checks can land before the open; the lock and noteDue keep it to one note.
    try { return [await withLock("note", 200, async () => ((await noteDue()) ? `morning note: ${(await runMorningNote()).error ?? "ready"}` : "morning note: already done")) ?? "morning note: running elsewhere"]; } catch (e) { return [`Morning note failed: ${errMessage(e)}`]; }
  }
  if (!marketOpen() && !afterClose) return ["Market closed: nothing to do."];
  const log: string[] = [];
  const attempt = async (what: string, f: () => Promise<string | null>) => {
    try { const s = await f(); if (s) log.push(s); } catch (e) { log.push(`${what} failed: ${errMessage(e)}`); }
  };
  const alerts = attempt("Alert check", async () => { const r = await checkAlerts(); return r.fired.length ? `alerts fired: ${r.fired.map((a) => a.ticker).join(", ")}` : null; });
  // Intraday desk between 9:15 and 2:30 if switched on: an opening scan at 9:15 (at most one trade),
  // then again every 20 minutes while a slot is free (a trade closed, or nothing was clear earlier).
  // If Yahoo has no prices for today yet, the opening scan saves nothing and the next check retries.
  if (marketOpen() && mins >= 555 && mins < 870) {
    await attempt("Intraday desk", () => withLock("desk", 290, async () => {
      const db = await read();
      const last = db.intraday[day]?.ranAt.slice(11);
      const lastMins = last ? +last.slice(0, 2) * 60 + +last.slice(3, 5) : -1;
      const due = !db.intraday[day] || (mins - lastMins >= 20 && intradaySlots(db, day).free > 0);
      if (!db.settings.intradayAuto || !due) return null;
      const r = await runIntradayDesk(true);
      return `intraday desk ${r.ranAt}: ${r.picks.filter((p) => p.tradeId).length} orders placed from ${r.scanned.length} stocks (${r.by})`;
    }));
  }
  await alerts;
  await attempt("Price check", async () => {
    const r = await updatePositions();
    return `price check ${r.at} IST: ${r.updated} checked, ${r.filled} filled, ${r.closed} closed, ${r.expired} expired (${r.source})`;
  });
  return log;
}

/**
 * Research agent: once per finished session, from 6 PM (NSE's delivery and F&O files are out by then)
 * or any time the market is shut before 9 AM or on a non-trading day.
 */
export async function researchDue(): Promise<boolean> {
  const { day, mins } = clock(), session = lastFinalSession();
  if (marketOpen() || !(mins >= 1080 || mins < 540 || !isTradingDay(day))) return false;
  return !(await savedRuns()).some((r) => r.session === session && !r.note?.includes("didn't finish"));
}

export async function researchJob(): Promise<string> {
  const r = await withLock("research", 300, async () => ((await researchDue()) ? runResearch() : null));
  return r ? `research agent: ${r.picks.length} picks from ${r.screened} stocks (${r.by})` : "research agent: already done, or running elsewhere";
}

/** Check F&O paper trades against NSE's evening file, then let the automatic rule decide if it's switched on. */
export async function fnoJob(): Promise<string> {
  const r = await updateFno();
  // With prices still missing, a trade may look open or a loss may not be counted yet, so don't decide.
  const auto = r.error ? null : await autoFno().catch((e) => `automatic rule failed: ${errMessage(e)}`);
  return `F&O paper trades: ${r.error ?? (r.changed.join(", ") || (r.sessions.length ? `checked to ${r.sessions[r.sessions.length - 1]}` : "nothing new"))}${auto ? `; ${auto}` : ""}`;
}

/** Vercel's evening run: a last price check on final prices, setup alerts, F&O paper trades, then research. */
export async function eveningCheck(): Promise<string[]> {
  const log: string[] = [];
  for (const [what, f] of [
    ["Price check", async () => { const r = await updatePositions(); return `price check: ${r.updated} checked, ${r.closed} closed, ${r.expired} expired`; }],
    ["Alert check", async () => `alerts fired: ${(await checkAlerts()).fired.length}`],
    ["F&O paper trades", fnoJob],
    ["Research agent", researchJob],
  ] as [string, () => Promise<string>][]) {
    try { log.push(await f()); } catch (e) { log.push(`${what} failed: ${errMessage(e)}`); }
  }
  return log;
}
