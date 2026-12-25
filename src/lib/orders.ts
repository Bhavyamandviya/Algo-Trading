import { randomUUID } from "crypto";
import { addSessions, marketOpen, nextSession, todayIST } from "./dates";
import { istStamp } from "./trades";
import { HORIZON_KEYS, type Analysis, type Horizon, type Trade } from "./types";

export type OrderSource = Pick<Analysis, "ticker" | "symbol" | "name" | "exchange" | "horizon" | "price" | "asOf" | "bias" | "scores" | "technicals" | "fundamentals" | "moneyFlow" | "live">;

/** A new paper order, used by the Analyse page and the research agent alike. */
export function newOrder(a: OrderSource, l: { entry: number; stop: number; target: number; qty: number }, thesis: string): Trade {
  const sig = (rows: Analysis["technicals"]) => (rows ?? []).map((r) => ({ label: r.label, value: r.value, signal: r.signal }));
  const horizon = (HORIZON_KEYS as string[]).includes(a.horizon) ? (a.horizon as Horizon) : "1-3m";
  const price = a.live?.price ?? a.price;
  const now = istStamp();
  // Entry at the live price during market hours fills straight away; anything else waits for price to get there.
  const fillsNow = marketOpen() && Math.abs(l.entry - price) / price <= 0.001;
  const session = nextSession();
  const order: Partial<Trade> = fillsNow
    ? { status: "open", fillPrice: price, filledOn: todayIST(), filledAt: now }
    : { status: "pending", trigger: l.entry < price ? "below" : "above", expiresOn: horizon === "intraday" ? session : addSessions(session, 4) };
  return {
    id: randomUUID(), ticker: a.ticker, symbol: a.symbol, name: a.name, exchange: a.exchange, horizon,
    openedOn: todayIST(), openedAt: now, ...l, status: "pending", ...order,
    bias: a.bias, scores: a.scores, thesis: thesis.slice(0, 2000),
    signals: { technical: sig(a.technicals), fundamental: sig(a.fundamentals), moneyFlow: sig(a.moneyFlow) },
    lastPrice: price, lastChecked: a.asOf,
  };
}
