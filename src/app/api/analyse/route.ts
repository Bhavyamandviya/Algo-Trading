import { analyse } from "@/lib/analyse";
import { body, errMessage, fail, ok } from "@/lib/http";
import { HORIZON_KEYS, type Horizon } from "@/lib/types";

export const maxDuration = 300;

export async function POST(req: Request) {
  const b = await body<{ query?: string; exchange?: string; horizon?: string }>(req);
  const query = b?.query?.trim();
  if (!query) return fail("Type a stock symbol or company name.");
  const exchange = b?.exchange === "BSE" ? "BSE" : "NSE";
  const horizon = (HORIZON_KEYS as string[]).includes(b?.horizon ?? "") ? (b!.horizon as Horizon) : "1-3m";
  try {
    return ok(await analyse(query, exchange, horizon));
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}
