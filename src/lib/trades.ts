import { tradeCharges } from "./charges";
import type { Candle, Trade } from "./types";

export const side = (t: Pick<Trade, "entry" | "target">) => (t.target >= t.entry ? "Long" : "Short");
export const isLong = (t: Pick<Trade, "entry" | "target">) => side(t) === "Long";

/** The price actually paid: the fill if the order has filled, else the planned entry. */
export const costBasis = (t: Pick<Trade, "entry"> & { fillPrice?: number }) => t.fillPrice ?? t.entry;

type PnlTrade = Pick<Trade, "entry" | "target" | "qty" | "horizon"> & { fillPrice?: number };

/** Price gain or loss before any charges. */
export function grossPnl(t: PnlTrade, px: number | null | undefined) {
  if (px == null || !isFinite(px)) return null;
  return (px - costBasis(t)) * t.qty * (isLong(t) ? 1 : -1);
}

/** Round-trip charges (brokerage, STT, exchange, SEBI, stamp duty, GST, DP) if closed at `px`. */
export function charges(t: PnlTrade, px: number | null | undefined) {
  if (px == null || !isFinite(px)) return null;
  return tradeCharges(t, costBasis(t), px).total;
}

/** Profit or loss after all trading charges: what you'd actually keep (before income tax). */
export function pnl(t: PnlTrade, px: number | null | undefined) {
  const g = grossPnl(t, px);
  return g == null ? null : g - (charges(t, px) ?? 0);
}

export function rMultiple(t: Trade) {
  const basis = costBasis(t);
  if (t.exit == null || basis === t.stop) return null;
  return ((t.exit - basis) * (isLong(t) ? 1 : -1)) / Math.abs(basis - t.stop);
}

export type TradeUpdate = Partial<Pick<Trade,
  "status" | "exit" | "closedOn" | "exitReason" | "fillPrice" | "filledOn" | "filledAt" | "lastPrice" | "lastChecked">>;

/** "YYYY-MM-DD HH:mm" in IST. */
export const istStamp = (ms = Date.now()) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");

const r2 = (v: number) => Math.round(v * 100) / 100;
const stamp = (b: Candle) => (b.time ? `${b.date} ${b.time}` : b.date);

/** Has the 15:30 close of `day` passed at `now` ("YYYY-MM-DD HH:mm")? */
const sessionOver = (day: string, now: string) => now.slice(0, 10) > day || (now.slice(0, 10) === day && now.slice(11) >= "15:30");

/**
 * Replay real price bars since the order was placed.
 *
 * Pending orders fill only when a bar reaches the entry: a "below" order when the low falls to it,
 * an "above" order when the high rises to it. If the bar opened past the entry, the fill is at the open.
 * Unfilled orders are cancelled as "Not filled" after their last valid session.
 *
 * Filled trades close at the first stop or target touch. A gap past either level exits at the open.
 * If one bar touches both, it counts as a stop, since we can't know which came first; on the bar the
 * order filled, only the stop is checked, for the same reason. Intraday trades close at the session's
 * official closing price, once it is published, and so do trades with a time limit (`maxSessions`) on
 * their last day. Uses 5-minute bars (Groww) where available and daily bars (Yahoo) for anything older.
 */
export function evaluate(t: Trade, daily: Candle[], intra: Candle[] | null = null, ltp: number | null = null, now = istStamp()): TradeUpdate | null {
  const intraday = t.horizon === "intraday";
  const pending = t.status === "pending";
  // Old trades have no time: assume added before the open for intraday, after the close otherwise.
  const from = (pending ? t.openedAt : t.filledAt ?? t.openedAt) ?? `${t.openedOn} ${intraday ? "00:00" : "23:59"}`;
  const fromDay = from.slice(0, 10), fromTime = from.slice(11) || "23:59";
  const intraStart = intra?.length ? intra[0].date : null;
  let bars: Candle[] = [
    // A daily bar counts only if the whole session came after the order (placed before 9:15).
    ...daily.filter((b) => (b.date > fromDay || (b.date === fromDay && fromTime < "09:15")) && (!intraStart || b.date < intraStart)),
    ...(intra ?? []).filter((b) => `${b.date} ${b.time ?? "00:00"}` > `${fromDay} ${fromTime}`),
  ];
  const session = intraday ? t.expiresOn ?? t.openedOn : null;
  if (session) bars = bars.filter((b) => b.date === session);
  const long = isLong(t);
  const latest = bars[bars.length - 1] ?? (intra?.length ? intra[intra.length - 1] : daily[daily.length - 1]);
  const mark = (): TradeUpdate => (ltp != null ? { lastPrice: ltp, lastChecked: now } : latest ? { lastPrice: latest.close, lastChecked: stamp(latest) } : {});

  const upd: TradeUpdate = {};
  let i = 0;
  let basis = costBasis(t);

  if (pending) {
    const lastDay = t.expiresOn ?? "9999-12-31";
    for (; i < bars.length && bars[i].date <= lastDay; i++) {
      const b = bars[i];
      const hit = t.trigger === "above" ? b.high >= t.entry : b.low <= t.entry;
      if (!hit) continue;
      basis = r2(t.trigger === "above" ? Math.max(t.entry, b.open) : Math.min(t.entry, b.open));
      Object.assign(upd, { status: "open", fillPrice: basis, filledOn: b.date, filledAt: stamp(b) });
      const stopHit = long ? b.low <= t.stop : b.high >= t.stop;
      if (stopHit) {
        const exit = long ? Math.min(t.stop, basis) : Math.max(t.stop, basis);
        return { ...upd, status: "closed", exit: r2(exit), closedOn: b.date, exitReason: "Stop hit", lastPrice: b.close, lastChecked: stamp(b) };
      }
      i++;
      break;
    }
    if (upd.status !== "open") {
      if (sessionOver(lastDay, now)) return { ...mark(), status: "cancelled", exitReason: "Not filled", closedOn: lastDay };
      return mark();
    }
  }

  // Daily bars exist only for days the market opened, so counting them skips weekends and holidays.
  const lastDay = session ?? (t.maxSessions ? daily.filter((b) => b.date >= (upd.filledOn ?? t.filledOn ?? t.openedOn))[t.maxSessions - 1]?.date ?? null : null);

  for (; i < bars.length && (!lastDay || bars[i].date <= lastDay); i++) {
    const b = bars[i];
    const exitAt = (exit: number, reason: "Stop hit" | "Target hit"): TradeUpdate =>
      ({ ...upd, status: "closed", exit: r2(exit), closedOn: b.date, exitReason: reason, lastPrice: b.close, lastChecked: stamp(b) });
    // Gaps: the open is the first price of the bar, so a level crossed at the open is filled there.
    if (long ? b.open <= t.stop : b.open >= t.stop) return exitAt(b.open, "Stop hit");
    if (long ? b.open >= t.target : b.open <= t.target) return exitAt(b.open, "Target hit");
    if (long ? b.low <= t.stop : b.high >= t.stop) return exitAt(t.stop, "Stop hit");
    if (long ? b.high >= t.target : b.low <= t.target) return exitAt(t.target, "Target hit");
  }

  if (lastDay && sessionOver(lastDay, now)) {
    // Close at the session's official closing price, not the last 5-minute bar seen. Yahoo posts it
    // as a 15:30 bar a few minutes after the close; until then the 15:25 bar is still changing.
    // Groww has no 15:30 bar, so after 16:00 fall back to the day's daily close.
    const closeBar = (intra ?? []).find((b) => b.date === lastDay && (b.time ?? "") >= "15:30")
      ?? (now.slice(0, 10) > lastDay || now.slice(11) >= "16:00"
        ? daily.find((b) => b.date === lastDay) : undefined);
    if (closeBar) {
      const exit = r2(closeBar.close);
      return { ...upd, status: "closed", exit, closedOn: lastDay, exitReason: session ? "Intraday close" : "Time up", lastPrice: exit, lastChecked: `${lastDay} 15:30` };
    }
  }
  const m = mark();
  return Object.keys(upd).length || Object.keys(m).length ? { ...upd, ...m } : null;
}

export function suggestQty(capital: number, riskPct: number, entry: number, stop: number) {
  if (!(entry > 0) || entry === stop) return null;
  const byRisk = Math.floor((capital * riskPct) / 100 / Math.abs(entry - stop));
  const byCash = Math.floor(capital / entry);
  return Math.max(1, Math.min(byRisk, byCash));
}
