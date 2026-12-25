import { backtestJob, savedBacktest, startBacktest } from "@/lib/backtestRun";
import { body, fail, ok } from "@/lib/http";

/** Latest swing and intraday results, and the run in progress if there is one. */
export async function GET() {
  const [swing, intraday] = await Promise.all([savedBacktest("swing"), savedBacktest("intraday")]);
  return ok({ job: backtestJob(), swing, intraday });
}

/** Start a run in the background: {"kind":"swing"|"intraday","marketFilter":true}. Poll GET for the result. */
export async function POST(req: Request) {
  const b = await body<{ kind?: string; marketFilter?: boolean }>(req);
  if (b?.kind !== "swing" && b?.kind !== "intraday") return fail("Choose a swing or intraday backtest.");
  return ok(startBacktest(b.kind, { marketFilter: b.marketFilter }));
}
