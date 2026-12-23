import { istNow, marketOpen } from "./dates";
import { runIntradayDesk } from "./intradayDesk";
import { read } from "./store";
import { updatePositions } from "./updatePositions";

/**
 * While the app is running, check positions and pending orders every 2 minutes during
 * market hours (Mon–Fri 9:15–15:30 IST), plus once just after the close so intraday trades
 * and the day's last price are recorded. Runs on the server, so no page needs to be open.
 */
const EVERY_MS = 2 * 60e3;
const g = globalThis as unknown as { __paperDeskTimer?: ReturnType<typeof setInterval>; __paperDeskClosedFor?: string };

async function tick() {
  const now = istNow();
  const day = now.toISOString().slice(0, 10);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const afterClose = mins >= 932 && mins < 960 && ![0, 6].includes(now.getUTCDay()) && g.__paperDeskClosedFor !== day;
  if (!marketOpen() && !afterClose) return;
  // Daily intraday desk: once a day between 9:35 and 2:30, if switched on and not yet run.
  if (marketOpen() && mins >= 575 && mins < 870) {
    try {
      const db = await read();
      if (db.settings.intradayAuto && !db.intraday[day]) {
        const r = await runIntradayDesk();
        console.log(`[paper-desk] intraday desk ${r.ranAt}: ${r.picks.filter((p) => p.tradeId).length} orders placed from ${r.scanned.length} stocks (${r.by})`);
      }
    } catch (e) {
      console.error("[paper-desk] intraday desk failed:", e instanceof Error ? e.message : e);
    }
  }
  try {
    const r = await updatePositions();
    if (afterClose) g.__paperDeskClosedFor = day;
    console.log(`[paper-desk] auto price check ${r.at} IST: ${r.updated} checked, ${r.filled} filled, ${r.closed} closed, ${r.expired} expired (${r.source})`);
  } catch (e) {
    console.error("[paper-desk] auto price check failed:", e instanceof Error ? e.message : e);
  }
}

// Replace any timer left by an earlier copy of this module, so the newest code is the one running.
if (g.__paperDeskTimer) clearInterval(g.__paperDeskTimer);
g.__paperDeskTimer = setInterval(tick, EVERY_MS);
setTimeout(tick, 5000);
