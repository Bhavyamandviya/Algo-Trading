import { todayIST } from "@/lib/dates";
import { errMessage, fail, ok } from "@/lib/http";
import { runIntradayDesk } from "@/lib/intradayDesk";
import { read, withLock } from "@/lib/store";

export const maxDuration = 300;

/** Today's intraday desk (if it has run), recent days, and the settings that control it. */
export async function GET() {
  const db = await read();
  const days = Object.values(db.intraday).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  const { intradayAuto, intradayRecord, intradayRiskPct, intradayMax, intradayPerDay, capital } = db.settings;
  return ok({ today: db.intraday[todayIST()] ?? null, days, settings: { intradayAuto, intradayRecord: intradayRecord === true, intradayRiskPct, intradayMax, intradayPerDay, capital } });
}

/** Run today's scan now (again, if it already ran) and place the paper orders, or only save the picks in record-only mode. */
export async function POST() {
  try {
    const r = await withLock("desk", 290, () => runIntradayDesk(true));
    return r ? ok(r) : fail("An automatic scan is running right now. Try again in a minute.", 409);
  } catch (e) {
    return fail(errMessage(e), 400);
  }
}
