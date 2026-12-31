import { placeFno } from "@/lib/fnoDesk";
import type { OrderInput } from "@/lib/fno";
import { body, fail, ok } from "@/lib/http";
import { read } from "@/lib/store";

export async function GET() {
  return ok((await read()).fno);
}

/** Place a paper order. Only the page's form calls this; the automatic rule places its trades in fnoDesk.ts. */
export async function POST(req: Request) {
  const b = await body<Partial<OrderInput> & { thesis?: string }>(req);
  if (typeof b?.symbol !== "string" || typeof b.expiry !== "string" || (b.opt !== "CE" && b.opt !== "PE") || typeof b.buy !== "number" || (b.sell !== null && typeof b.sell !== "number"))
    return fail("Pick a contract first.");
  if (![b.limit, b.stop, b.target, b.lots].every((v) => typeof v === "number")) return fail("Fill in lots, the most you'd pay, the stop and the target.");
  const r = await placeFno({ symbol: b.symbol, expiry: b.expiry, opt: b.opt, buy: b.buy, sell: b.sell, lots: b.lots!, limit: b.limit!, stop: b.stop!, target: b.target! }, String(b.thesis ?? "").slice(0, 500));
  return "error" in r ? fail(r.error) : ok(r.trade);
}
