import { fnoChain } from "@/lib/fnoDesk";
import { errMessage, fail, ok } from "@/lib/http";

/** Trades that fit the limits for one symbol and view, at NSE's last published close. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const r = await fnoChain((q.get("symbol") ?? "NIFTY").toUpperCase(), q.get("opt") === "PE" ? "PE" : "CE");
    return r ? ok(r) : fail("NSE's option prices aren't available right now.", 503);
  } catch (e) {
    return fail(`NSE's option prices aren't available right now (${errMessage(e)}).`, 503);
  }
}
