import { todayIST } from "@/lib/dates";
import { fullRecord } from "@/lib/deskRecord";
import { scoreCard } from "@/lib/deskScore";
import { errMessage, fail, ok } from "@/lib/http";

/** The record-only desk: the latest day's picks and the running score of each kind of pick. */
export async function GET() {
  try {
    const rec = await fullRecord(), today = todayIST();
    const date = rec.days.includes(today) ? today : [...rec.days].sort().at(-1) ?? null;
    return ok({ date, picks: rec.picks.filter((p) => p.date === date), score: scoreCard(rec) });
  } catch (e) {
    return fail(errMessage(e), 500);
  }
}
