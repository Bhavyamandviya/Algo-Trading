import { ok } from "@/lib/http";
import { read } from "@/lib/store";

export async function GET() {
  return ok((await read()).reviews);
}
