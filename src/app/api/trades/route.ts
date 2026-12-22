import { randomUUID } from "crypto";
import { addSessions, marketOpen, nextSession, todayIST } from "@/lib/dates";
import { body, fail, ok } from "@/lib/http";
import { istStamp } from "@/lib/trades";
import { mutate, read } from "@/lib/store";
import { HORIZON_KEYS, type Analysis, type Horizon, type Trade } from "@/lib/types";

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
  const sig = (rows: Analysis["technicals"]) => (rows ?? []).map((r) => ({ label: r.label, value: r.value, signal: r.signal }));
  const horizon = (HORIZON_KEYS as string[]).includes(a.horizon) ? (a.horizon as Horizon) : "1-3m";
  const price = a.live?.price ?? a.price;
  const now = istStamp();
  // Entry at the live price during market hours fills straight away; anything else waits for price to get there.
  const fillsNow = marketOpen() && Math.abs(entry! - price) / price <= 0.001;
  const session = nextSession();
  const order: Partial<Trade> = fillsNow
    ? { status: "open", fillPrice: price, filledOn: todayIST(), filledAt: now }
    : { status: "pending", trigger: entry! < price ? "below" : "above", expiresOn: horizon === "intraday" ? session : addSessions(session, 4) };
  const t: Trade = {
    id: randomUUID(), ticker: a.ticker, symbol: a.symbol, name: a.name, exchange: a.exchange, horizon,
    openedOn: todayIST(), openedAt: now, entry: entry!, stop: stop!, target: target!, qty: qty!, status: "pending", ...order,
    bias: a.bias, scores: a.scores, thesis: (b?.thesis ?? "").slice(0, 2000),
    signals: { technical: sig(a.technicals), fundamental: sig(a.fundamentals), moneyFlow: sig(a.moneyFlow) },
    lastPrice: price, lastChecked: a.asOf,
  };
  await mutate((db) => { db.trades.push(t); });
  return ok(t);
}
