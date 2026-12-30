import { updateFno } from "@/lib/fnoDesk";
import { errMessage, fail, ok } from "@/lib/http";

export async function POST() {
  try { return ok(await updateFno()); } catch (e) { return fail(errMessage(e), 500); }
}
