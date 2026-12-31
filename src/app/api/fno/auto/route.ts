import { ok } from "@/lib/http";
import { read } from "@/lib/store";

/** Whether the automatic rule is on (changed through /api/settings), and its latest decisions, newest first. */
export async function GET() {
  const db = await read();
  return ok({ on: db.settings.fnoAuto === true, picks: db.fnoPicks.slice(-10).reverse() });
}
