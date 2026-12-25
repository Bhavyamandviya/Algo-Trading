import { checkAlerts } from "./alerts";
import { istNow, isTradingDay, marketOpen } from "./dates";
import { lastFinalSession } from "./historyStore";
import { liquidUniverse, warmUniverse } from "./historyUniverse";
import { updateIntradayAll } from "./intradayStore";
import { intradaySlots, runIntradayDesk } from "./intradayDesk";
import { runResearch, savedRuns } from "./researchAgent";
import { read } from "./store";
import { updatePositions } from "./updatePositions";

/**
 * While the app is running, check positions and pending orders every 2 minutes during
 * market hours (Mon–Fri 9:15–15:30 IST), plus once just after the close so intraday trades
 * and the day's last price are recorded. Runs on the server, so no page needs to be open.
 */
const EVERY_MS = 2 * 60e3;
const g = globalThis as unknown as { __paperDeskTimer?: ReturnType<typeof setInterval>; __pdHistWarmDay?: string; __pdResearchTry?: { session: string; at: number; n: number } };
const say = (what: string) => (e: unknown) => console.error(`[paper-desk] ${what} failed:`, e instanceof Error ? e.message : e);

async function tick() {
  const now = istNow();
  const day = now.toISOString().slice(0, 10);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  // After the close, keep checking until 4:30 PM so intraday trades close at the official closing
  // price once Yahoo posts it (usually a few minutes after 3:30). Re-running is harmless.
  const afterClose = mins >= 932 && mins < 990 && isTradingDay(day);
  // Once a day after 4:35 PM (today's daily bar is final by then), bring the local history store up
  // to date for the liquid NSE stocks. The first run downloads ~5 years per stock and takes a while.
  if (mins >= 995 && isTradingDay(day) && g.__pdHistWarmDay !== day) {
    g.__pdHistWarmDay = day;
    warmUniverse()
      .then(async (r) => {
        console.log(`[paper-desk] history store updated: ${r.ok} of ${r.symbols} symbols${r.failed.length ? `, ${r.failed.length} failed` : ""}`);
        await checkAlerts().catch(say("alert check")); // setups are judged on the finished day
        // Yahoo drops 5-minute prices after about 60 days, so save them daily for the intraday backtest.
        await updateIntradayAll(await liquidUniverse());
      })
      .catch((e) => console.error("[paper-desk] history store update failed:", e instanceof Error ? e.message : e));
  }
  // Research agent: once per finished session, from 6 PM (NSE's delivery and F&O files are out by
  // then), or whenever the app is next running outside market hours. Up to 3 tries, an hour apart.
  const session = lastFinalSession();
  if (!marketOpen() && (mins >= 1080 || mins < 540 || !isTradingDay(day))) {
    const t = g.__pdResearchTry;
    const due = t?.session !== session || (t.n < 3 && Date.now() - t.at > 3600e3);
    if (due && !(await savedRuns()).some((r) => r.session === session && !r.note?.includes("didn't finish"))) {
      g.__pdResearchTry = { session, at: Date.now(), n: t?.session === session ? t.n + 1 : 1 };
      runResearch().then((r) => console.log(`[paper-desk] research agent: ${r.picks.length} picks from ${r.screened} stocks (${r.by})`)).catch(say("research agent"));
    }
  }
  if (!marketOpen() && !afterClose) return;
  checkAlerts().then((r) => { if (r.fired.length) console.log(`[paper-desk] alerts fired: ${r.fired.map((a) => a.ticker).join(", ")}`); }).catch(say("alert check"));
  // Intraday desk between 9:35 and 2:30 if switched on: first scan at 9:35, then again every
  // 20 minutes while a slot is free (a trade closed, or nothing was clear earlier).
  if (marketOpen() && mins >= 575 && mins < 870) {
    try {
      const db = await read();
      const last = db.intraday[day]?.ranAt.slice(11);
      const lastMins = last ? +last.slice(0, 2) * 60 + +last.slice(3, 5) : -1;
      const due = !db.intraday[day] || (mins - lastMins >= 20 && intradaySlots(db, day).free > 0);
      if (db.settings.intradayAuto && due) {
        const r = await runIntradayDesk(true);
        console.log(`[paper-desk] intraday desk ${r.ranAt}: ${r.picks.filter((p) => p.tradeId).length} orders placed from ${r.scanned.length} stocks (${r.by})`);
      }
    } catch (e) {
      console.error("[paper-desk] intraday desk failed:", e instanceof Error ? e.message : e);
    }
  }
  try {
    const r = await updatePositions();
    console.log(`[paper-desk] auto price check ${r.at} IST: ${r.updated} checked, ${r.filled} filled, ${r.closed} closed, ${r.expired} expired (${r.source})`);
  } catch (e) {
    console.error("[paper-desk] auto price check failed:", e instanceof Error ? e.message : e);
  }
}

// Replace any timer left by an earlier copy of this module, so the newest code is the one running.
if (g.__paperDeskTimer) clearInterval(g.__paperDeskTimer);
g.__paperDeskTimer = setInterval(tick, EVERY_MS);
setTimeout(tick, 5000);
