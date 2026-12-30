import { changeFno } from "@/lib/fnoDesk";
import { body, fail, ok } from "@/lib/http";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = (await body<{ action?: string }>(req))?.action;
  if (a !== "cancel" && a !== "close" && a !== "keep") return fail("Unknown action.");
  const r = await changeFno(id, a);
  return "error" in r ? fail(r.error, r.status) : ok(r.trade);
}
