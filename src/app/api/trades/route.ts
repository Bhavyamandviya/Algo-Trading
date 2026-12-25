import { body, fail, ok } from "@/lib/http";
import { newOrder } from "@/lib/orders";
import { mutate, read } from "@/lib/store";
import type { Analysis } from "@/lib/types";

export async function GET() {
  return ok((await read()).trades);
}

interface NewTrade { analysis?: Analysis; entry?: number; stop?: number; target?: number; qty?: number; thesis?: string }

export async function POST(req: Request) {
  const b = await body<NewTrade>(req);
  const a = b?.analysis;
  const { entry, stop, target, qty } = b ?? {};
  if (!a?.symbol) return fail("Analyse a stock before adding a trade.");
  if (![entry, stop, target].every((v) => typeof v === "number" && v > 0) || !Number.isInteger(qty) || qty! < 1)
    return fail("Fill in entry, stop-loss, target and a whole-number quantity above 0.");
  if ((target! > entry! && stop! >= entry!) || (target! < entry! && stop! <= entry!) || target === entry)
    return fail("The stop-loss and target must be on opposite sides of the entry.");
  const t = newOrder(a, { entry: entry!, stop: stop!, target: target!, qty: qty! }, b?.thesis ?? "");
  await mutate((db) => { db.trades.push(t); });
  return ok(t);
}
