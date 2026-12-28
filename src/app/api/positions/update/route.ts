import { errMessage, fail, ok } from "@/lib/http";
import { lastUpdate, updatePositions } from "@/lib/updatePositions";

/** Run a price check now. */
export async function POST() {
  try {
    return ok(await updatePositions());
  } catch (e) {
    return fail(errMessage(e), 500);
  }
}

/** When the last check ran (by you or the background refresh), without running a new one. */
export async function GET() {
  return ok(await lastUpdate());
}
