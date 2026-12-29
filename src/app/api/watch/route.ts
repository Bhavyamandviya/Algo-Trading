import { candleWatch } from "@/lib/candleWatch";
import { errMessage, fail, ok } from "@/lib/http";

export const maxDuration = 60;

/** The candlestick setup being followed on new days, or null before the first count. */
export async function GET() {
  try { return ok({ watch: await candleWatch() }); } catch (e) { return fail(errMessage(e)); }
}
