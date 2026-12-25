import { body, errMessage, fail, ok } from "@/lib/http";
import { orderPick, pickQty, researchStatus, runResearch, runsWithOutcomes } from "@/lib/researchAgent";
import { read } from "@/lib/store";

export async function GET() {
  const { settings } = await read();
  const runs = await runsWithOutcomes();
  return ok({ status: researchStatus(), auto: !!settings.researchAuto, runs: runs.map((r) => ({ ...r, picks: r.picks.map((p) => ({ ...p, qty: pickQty(settings.capital, p) })) })) });
}

/** {"run":true} starts the agent (poll GET); {"runId","ticker","qty"} places a paper order for one pick. */
export async function POST(req: Request) {
  const b = await body<{ run?: boolean; runId?: string; ticker?: string; qty?: number }>(req);
  if (b?.run) { runResearch().catch(() => {}); return ok(researchStatus()); }
  if (!b?.runId || !b.ticker) return fail("Choose a pick to order.");
  if (b.qty != null && !(Number.isInteger(b.qty) && b.qty >= 1)) return fail("Quantity must be a whole number above 0.");
  try { return ok(await orderPick(b.runId, b.ticker, b.qty)); } catch (e) { return fail(errMessage(e)); }
}
