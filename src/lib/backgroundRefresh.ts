import { checkAlerts } from "./alerts";
import { candleWatch } from "./candleWatch";
import { istNow, isTradingDay } from "./dates";
import { lastFinalSession } from "./historyStore";
import { liquidUniverse, warmUniverse } from "./historyUniverse";
import { updateIntradayAll } from "./intradayStore";
import { fnoJob, marketCheck, researchDue, researchJob } from "./jobs";
import { quickCheck } from "./updatePositions";

/**
 * While the app is running on your computer, do its automatic work (see jobs.ts) every 2 minutes, so
 * no page needs to be open. On Vercel no server stays running between visits, so this timer is off
 * there and the schedule in vercel.json calls /api/cron instead.
 */
const EVERY_MS = 2 * 60e3;
const QUICK_MS = 15e3; // between those, only look whether a price has reached an entry, stop or target
const g = globalThis as unknown as { __paperDeskTimer?: ReturnType<typeof setInterval>; __pdQuick?: ReturnType<typeof setInterval>; __pdQuickBusy?: boolean; __pdHistWarmDay?: string; __pdFnoAt?: number; __pdResearchTry?: { session: string; at: number; n: number } };
const say = (what: string) => (e: unknown) => console.error(`[paper-desk] ${what} failed:`, e instanceof Error ? e.message : e);

async function tick() {
  const now = istNow();
  const day = now.toISOString().slice(0, 10);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  // Once a day after 4:35 PM (today's daily bar is final by then), bring the local history store up
  // to date for the liquid NSE stocks. The first run downloads ~5 years per stock and takes a while.
  if (mins >= 995 && isTradingDay(day) && g.__pdHistWarmDay !== day) {
    g.__pdHistWarmDay = day;
    warmUniverse()
      .then(async (r) => {
        console.log(`[paper-desk] history store updated: ${r.ok} of ${r.symbols} symbols${r.failed.length ? `, ${r.failed.length} failed` : ""}`);
        await checkAlerts().catch(say("alert check")); // setups are judged on the finished day
        await candleWatch().catch(say("candle setup count")); // followed on paper only, never traded
        // Yahoo drops 5-minute prices after about 60 days, so save them daily for the intraday backtest.
        await updateIntradayAll(await liquidUniverse());
      })
      .catch((e) => console.error("[paper-desk] history store update failed:", e instanceof Error ? e.message : e));
  }
  // F&O paper trades: NSE posts the day's prices in the evening, so look every 20 minutes outside market hours.
  if ((mins >= 1020 || mins < 540 || !isTradingDay(day)) && Date.now() - (g.__pdFnoAt ?? 0) > 20 * 60e3) {
    g.__pdFnoAt = Date.now();
    fnoJob().then((s) => { if (!s.endsWith("nothing new")) console.log(`[paper-desk] ${s}`); }).catch(say("F&O paper trades"));
  }
  // Research agent, up to 3 tries an hour apart.
  if (await researchDue().catch(() => false)) {
    const session = lastFinalSession(), t = g.__pdResearchTry;
    if (t?.session !== session || (t.n < 3 && Date.now() - t.at > 3600e3)) {
      g.__pdResearchTry = { session, at: Date.now(), n: t?.session === session ? t.n + 1 : 1 };
      researchJob().then((s) => console.log(`[paper-desk] ${s}`)).catch(say("research agent"));
    }
  }
  for (const line of await marketCheck()) if (!line.startsWith("Market closed")) console.log(`[paper-desk] ${line}`);
}

async function quick() {
  if (g.__pdQuickBusy) return;
  g.__pdQuickBusy = true;
  try { const s = await quickCheck(); if (s) console.log(`[paper-desk] ${s}`); } finally { g.__pdQuickBusy = false; }
}

// Replace any timer left by an earlier copy of this module, so the newest code is the one running.
if (g.__paperDeskTimer) clearInterval(g.__paperDeskTimer);
g.__paperDeskTimer = setInterval(() => { tick().catch(say("background check")); }, EVERY_MS);
if (g.__pdQuick) clearInterval(g.__pdQuick);
g.__pdQuickBusy = false;
g.__pdQuick = setInterval(() => { quick().catch(say("quick price check")); }, QUICK_MS);
setTimeout(() => { tick().catch(say("background check")); }, 5000);
