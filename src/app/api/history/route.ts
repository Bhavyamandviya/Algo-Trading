import { after } from "next/server";
import { errMessage, fail, ok } from "@/lib/http";
import { storeInfo, warmUniverse } from "@/lib/historyUniverse";
import { storedHistory } from "@/lib/market";

export const maxDuration = 300;

/** Local history store status, or ?symbol=RELIANCE.NS&days=400 to read (and update) one symbol. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol");
  try {
    if (!symbol) return ok(await storeInfo());
    const days = Math.min(5 * 366, Math.max(5, Number(u.searchParams.get("days")) || 400));
    const bars = await storedHistory(symbol.toUpperCase(), days);
    return ok({ symbol, bars: bars.length, first: bars[0]?.date ?? null, last: bars.at(-1) ?? null });
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}

/** Start updating the whole store in the background (liquid NSE stocks + yours). */
export async function POST() {
  after(warmUniverse().catch(() => {})); // on Vercel, keeps the server alive until it finishes
  return ok(await storeInfo());
}
