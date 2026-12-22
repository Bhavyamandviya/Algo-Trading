import { errMessage, fail, ok } from "@/lib/http";
import { quotes } from "@/lib/market";

export async function GET() {
  try {
    const q = await quotes(["^NSEI", "^BSESN", "^NSEBANK"]);
    const label: Record<string, string> = { "^NSEI": "Nifty 50", "^BSESN": "Sensex", "^NSEBANK": "Bank Nifty" };
    return ok(q.map((x) => ({ ...x, name: label[x.symbol] ?? x.name })));
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}
