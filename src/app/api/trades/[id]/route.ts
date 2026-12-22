import { todayIST } from "@/lib/dates";
import { body, fail, ok } from "@/lib/http";
import { mutate } from "@/lib/store";
import { istStamp } from "@/lib/trades";

/** Close a filled trade at a given exit price, or cancel a pending order. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const b = await body<{ exit?: number; cancel?: boolean }>(req);
  if (!b?.cancel && !(typeof b?.exit === "number" && b.exit > 0)) return fail("Enter an exit price above 0.");
  const r = await mutate((db) => {
    const t = db.trades.find((x) => x.id === id);
    if (!t) return { error: "Trade not found.", status: 404 };
    if (b.cancel) {
      if (t.status !== "pending") return { error: "Only an order that hasn't filled can be cancelled.", status: 400 };
      Object.assign(t, { status: "cancelled", exitReason: "Cancelled", closedOn: todayIST() });
      return { t };
    }
    if (t.status !== "open") return { error: t.status === "pending" ? "This order hasn't filled yet. Cancel it instead." : "This trade is already closed.", status: 400 };
    Object.assign(t, { status: "closed", exit: b.exit, closedOn: todayIST(), exitReason: "Manual exit", lastPrice: b.exit, lastChecked: istStamp() });
    return { t };
  });
  return "t" in r ? ok(r.t) : fail(r.error!, r.status);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const removed = await mutate((db) => {
    const n = db.trades.length;
    db.trades = db.trades.filter((x) => x.id !== id);
    return db.trades.length < n;
  });
  return removed ? ok({ ok: true }) : fail("Trade not found.", 404);
}
