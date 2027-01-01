import { errMessage, fail, ok } from "@/lib/http";
import { intradayView } from "@/lib/intraday";
import { liveChart } from "@/lib/market";

/** ?symbol=RELIANCE.NS&minutes=5: the latest session's candles, VWAP and last price, for the live chart. */
export async function GET(req: Request) {
  const u = new URL(req.url), symbol = (u.searchParams.get("symbol") ?? "").toUpperCase();
  if (!/^(\^[A-Z]{2,12}|[A-Z0-9&-]{1,20}\.(NS|BO))$/.test(symbol)) return fail("Unknown symbol.");
  try {
    const c = await liveChart(symbol, u.searchParams.get("minutes") === "1" ? 1 : 5);
    if (!c) return fail("No prices for this symbol yet.", 502);
    // An index has no traded volume, so it has no VWAP.
    return ok({ ...c, vwap: c.bars.some((b) => b.volume > 0) ? intradayView(c.bars)!.vwap : null });
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}
