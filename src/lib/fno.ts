/**
 * Futures & options paper trading: the rules, with no storage or network code, so the page, the
 * server and the tests share them.
 *
 * Only two shapes are allowed: a bought option, or a spread that buys one option and sells another
 * further away. Both have a known worst case. There are no futures and no option is ever sold on its own.
 *
 * Prices are NSE's official end-of-day figures. Nothing here estimates an option's price: if a
 * contract didn't trade that day, the trade simply waits.
 */
import { addDays, isTradingDay } from "./dates";

export const FNO = {
  capital: 100000,      // F&O's own paper money, separate from the cash account
  maxLoss: 2000,        // whole possible loss on a trade, charges included
  dayLoss: 2000,        // losses recorded today plus a new trade's possible loss
  minTrades: 100,       // a contract must have changed hands this often to be suggested
};

/** Checked 30 Dec 2026: NSE/FATAX/73524 (tax), NSE/FA/73061 (fees), NSE stamp duty page, Groww's F&O pricing. */
export const FNO_RATES = {
  brokerage: 20,        // per executed order; each leg is an order
  sttSell: 0.0015,      // 0.15% of the premium when selling
  sttExercise: 0.0015,  // 0.15% of what a bought option is worth when it settles
  exchange: 0.0003553,  // ₹3,553 per crore of premium, both sides
  sebi: 0.000001,
  stampBuy: 0.00003,    // 0.003% of premium, buyer only
  gst: 0.18,            // on brokerage + exchange + SEBI fees
  // Extreme loss margin on a sold option, as a share of contract value. Index options get another 2% on expiry day.
  elmIndex: 0.02, elmIndexExpiry: 0.04, elmStock: 0.035,
};

export type OptType = "CE" | "PE";

/** One option on one day, from NSE's file. `settle` is the final index or share value on expiry day. */
export interface OptRow { exp: string; strike: number; opt: OptType; open: number; high: number; low: number; close: number; settle: number; trades: number; lot: number }
export interface FnoSymbol { index: boolean; spot: number; rows: OptRow[] }
export interface FnoDay { date: string; symbols: Record<string, FnoSymbol> }

export interface FnoContract { symbol: string; index: boolean; expiry: string; opt: OptType; buy: number; sell: number | null; lot: number; lots: number }
/** Prices of the bought and sold option. */
export interface Legs { buy: number; sell: number }

export interface FnoTrade extends FnoContract {
  id: string;
  status: "pending" | "open" | "closed" | "cancelled";
  placedAt: string;          // YYYY-MM-DD HH:mm IST
  validFrom: string;         // first session whose prices may fill it
  limit: number;             // most you'd pay per share: the premium, or the spread's cost
  stop: number;
  target: number;
  maxLoss: number;           // worst case in ₹ with charges; recalculated at the fill
  margin: number;            // estimate of cash blocked, premium included
  spotAtPlan: number;
  pricedOn: string;          // date of the NSE file it was planned from
  thesis: string;
  auto?: boolean;            // placed by the automatic rule, not by you
  entry?: Legs; filledOn?: string;
  exit?: Legs; closedOn?: string; exitReason?: string; settled?: boolean;
  recordedOn?: string;       // the day this app found out about the exit
  last?: Legs; lastOn?: string; lastSession?: string;
  closeFrom?: string;        // you asked to close: the first session whose close may be used
  note?: string;
}

/** What the automatic picker decided from one NSE file. Saved once per file, so two servers can't both act on it. */
export interface FnoPick { date: string; at: string; text: string; tradeId?: string }

const r2 = (v: number) => Math.round(v * 100) / 100;
export const qty = (c: { lot: number; lots: number }) => c.lot * c.lots;
export const net = (l: Legs) => Math.round((l.buy - l.sell) * 1e4) / 1e4; // keeps half-paise; only float noise is dropped
export const width = (c: FnoContract) => (c.sell == null ? Infinity : Math.abs(c.sell - c.buy));
export const isRise = (c: { opt: OptType }) => c.opt === "CE";
export const contractName = (c: FnoContract) => `${c.symbol} ${c.buy}${c.sell == null ? "" : `/${c.sell}`} ${c.opt === "CE" ? "call" : "put"}${c.sell == null ? "" : " spread"}`;

/** What an option is worth at settlement. */
export const intrinsic = (opt: OptType, strike: number, at: number) => r2(Math.max(0, opt === "CE" ? at - strike : strike - at));

/** Charges for opening, and for closing by an order or by settlement at expiry. */
export function fnoCharges(c: FnoContract, entry: Legs, exit: Legs | null, settled = false): number {
  const q = qty(c), spread = c.sell != null, R = FNO_RATES;
  let brokerage = R.brokerage * (spread ? 2 : 1), turnover = (entry.buy + entry.sell) * q;
  let stt = entry.sell * q * R.sttSell, stamp = entry.buy * q * R.stampBuy;
  if (exit && settled) {
    // No order at expiry. We assume the broker charges its flat fee for each option that settles with value.
    brokerage += R.brokerage * ((exit.buy > 0 ? 1 : 0) + (exit.sell > 0 ? 1 : 0));
    stt += exit.buy * q * R.sttExercise;
  } else if (exit) {
    brokerage += R.brokerage * (spread ? 2 : 1);
    turnover += (exit.buy + exit.sell) * q;
    stt += exit.buy * q * R.sttSell;
    stamp += exit.sell * q * R.stampBuy; // buying back the sold option
  }
  const fees = turnover * (R.exchange + R.sebi);
  return r2(brokerage + stt + stamp + fees + (brokerage + fees) * R.gst);
}

export const fnoPnl = (c: FnoContract, entry: Legs, exit: Legs, settled = false) =>
  r2((net(exit) - net(entry)) * qty(c) - fnoCharges(c, entry, exit, settled));

/**
 * Worst case: everything paid is lost and you still pay to close it. A spread can be worthless while
 * both options still have a price, and tax is due on that price, so allow for it.
 */
export const maxLossOf = (c: FnoContract, entry: Legs) => r2(-fnoPnl(c, entry, { buy: entry.sell, sell: entry.sell }));

/** Best case for a spread: both options settle in the money, so it's worth its full width. */
export function maxGainOf(c: FnoContract, entry: Legs): number | null {
  if (c.sell == null) return null;
  return fnoPnl(c, entry, { buy: width(c), sell: 0 }, true);
}

/** Index or share price at expiry that just pays back the cost and charges. */
export function breakEven(c: FnoContract, entry: Legs): number {
  const need = net(entry) + fnoCharges(c, entry, { buy: net(entry), sell: 0 }, true) / qty(c);
  return r2(c.buy + (c.opt === "CE" ? need : -need));
}

/** Cash blocked: what you pay, plus for a spread an estimate of the broker's margin on the sold option. */
export function marginOf(c: FnoContract, entry: Legs, spot: number, expiryDay = false): number {
  const elm = c.sell == null ? 0 : c.index ? (expiryDay ? FNO_RATES.elmIndexExpiry : FNO_RATES.elmIndex) : FNO_RATES.elmStock;
  return Math.round(net(entry) * qty(c) + elm * spot * qty(c));
}

/* ---------- sessions ---------- */

export function nextTradingDay(day: string) { let d = addDays(day, 1); while (!isTradingDay(d)) d = addDays(d, 1); return d; }

/** Stock options turn into real shares at expiry, so they are closed on the session before. */
export const isLastSession = (c: { index: boolean; expiry: string }, day: string) =>
  c.index ? day >= c.expiry : nextTradingDay(day) >= c.expiry;

/**
 * First session that may fill an order placed now (IST clock, read with getUTC*). A day's high and
 * low include prices from before the order, so once the market has opened a single option waits for
 * the next session. A spread uses closing prices only, so today's close still counts until 3:30 PM.
 */
export function firstSession(now: Date, closingPriceOnly: boolean): string {
  const day = now.toISOString().slice(0, 10), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return isTradingDay(day) && mins < (closingPriceOnly ? 930 : 555) ? day : nextTradingDay(day);
}

/* ---------- planning ---------- */

export const findRow = (day: FnoDay, c: FnoContract, strike: number) =>
  day.symbols[c.symbol]?.rows.find((r) => r.exp === c.expiry && r.opt === c.opt && r.strike === strike);

/** Both options' closing prices, or null if either didn't trade or the pair makes no sense together. */
function closes(day: FnoDay, c: FnoContract): Legs | null {
  const b = findRow(day, c, c.buy), s = c.sell == null ? null : findRow(day, c, c.sell);
  if (!b || !(b.trades > 0) || b.lot !== c.lot) return null;
  if (c.sell == null) return { buy: b.close, sell: 0 };
  if (!s || !(s.trades > 0) || s.lot !== c.lot) return null;
  const v = r2(b.close - s.close);
  return v > 0 && v < width(c) ? { buy: b.close, sell: s.close } : null;
}

export interface Idea extends FnoContract {
  close: Legs; cost: number; premium: number; maxLoss: number; maxGain: number | null; margin: number; marginExpiry: number;
  breakEven: number; movePct: number; trades: number; fits: boolean;
}

function idea(c: FnoContract, close: Legs, spot: number, trades: number): Idea {
  const be = breakEven(c, close), maxLoss = maxLossOf(c, close), marginExpiry = marginOf(c, close, spot, true);
  return {
    ...c, close, cost: net(close), premium: r2(net(close) * qty(c)), maxLoss, maxGain: maxGainOf(c, close), margin: marginOf(c, close, spot), marginExpiry,
    breakEven: be, movePct: r2(((be - spot) / spot) * 100), trades, fits: maxLoss <= FNO.maxLoss && marginExpiry <= FNO.capital,
  };
}

/** One-lot trades for a view on one symbol, at the last close. Only trades within the limits, busiest contracts first. */
export function ideas(day: FnoDay, symbol: string, opt: OptType, session: string): { fit: Idea[]; atm: Idea | null; expiries: string[] } {
  const s = day.symbols[symbol];
  if (!s) return { fit: [], atm: null, expiries: [] };
  const usable = (e: string) => !isLastSession({ index: s.index, expiry: e }, session);
  const expiries = [...new Set(s.rows.map((r) => r.exp))].filter(usable).sort().slice(0, 3);
  const fit: Idea[] = [];
  let atm: Idea | null = null;
  for (const expiry of expiries) {
    const rows = s.rows.filter((r) => r.exp === expiry && r.opt === opt && r.trades >= FNO.minTrades && Math.abs(r.strike / s.spot - 1) <= 0.06)
      .sort((a, b) => (opt === "CE" ? a.strike - b.strike : b.strike - a.strike));
    rows.forEach((b, i) => {
      const base = { symbol, index: s.index, expiry, opt, buy: b.strike, lot: b.lot, lots: 1 };
      const one = idea({ ...base, sell: null }, { buy: b.close, sell: 0 }, s.spot, b.trades);
      if (one.fits) fit.push(one);
      if (expiry === expiries[0] && (!atm || Math.abs(b.strike - s.spot) < Math.abs(atm.buy - s.spot))) atm = one;
      for (const x of rows.slice(i + 1, i + 6)) {
        const c = { ...base, sell: x.strike }, l = closes(day, c);
        if (!l) continue;
        const two = idea(c, l, s.spot, Math.min(b.trades, x.trades));
        if (two.fits && (two.maxGain ?? 0) >= two.maxLoss) fit.push(two);
      }
    });
  }
  // Busiest first: the more a contract trades, the more its closing price can be trusted.
  fit.sort((a, b) => b.trades - a.trades || a.maxLoss - b.maxLoss);
  return { fit, atm, expiries };
}

export interface OrderInput { symbol: string; expiry: string; opt: OptType; buy: number; sell: number | null; lots: number; limit: number; stop: number; target: number }

/** Entry prices implied by a limit: the sold option at its last close, the bought one making up the rest. */
export const legsAtLimit = (limit: number, close: Legs): Legs => ({ buy: r2(limit + close.sell), sell: close.sell });

/** Check an order against the last file and the limits. Returns a message in plain words if it isn't allowed. */
export function planOrder(day: FnoDay, o: OrderInput, live: FnoTrade[], today: string, session: string): { error: string } | { contract: FnoContract; maxLoss: number; margin: number; spot: number } {
  const s = day.symbols[o.symbol];
  if (!s) return { error: `${o.symbol} has no options in NSE's file for ${day.date}.` };
  if (live.some((t) => t.status === "open" || t.status === "pending")) return { error: "One F&O trade at a time: close or cancel the current one first." };
  if (!Number.isInteger(o.lots) || o.lots < 1) return { error: "Lots must be a whole number, 1 or more." };
  const base = { symbol: o.symbol, index: s.index, expiry: o.expiry, opt: o.opt, buy: o.buy, sell: o.sell, lots: o.lots, lot: 0 };
  const row = findRow(day, base, o.buy);
  if (!row || !(row.lot > 0)) return { error: "That option isn't in NSE's latest file." };
  const c: FnoContract = { ...base, lot: row.lot };
  if (o.sell != null && (o.opt === "CE" ? o.sell <= o.buy : o.sell >= o.buy)) return { error: "The option you sell must be further away than the one you buy, or the loss isn't limited the way this page assumes." };
  const close = closes(day, c);
  if (!close) return { error: `NSE's file for ${day.date} has no usable closing price for this trade, so it can't be priced honestly.` };
  if (isLastSession(c, session)) return { error: s.index ? "This contract expires on the day the order would fill. Pick a later expiry." : "Stock options are closed the session before expiry, so it's too late to open this one. Pick a later expiry." };
  if (![o.limit, o.stop, o.target].every((v) => Number.isFinite(v) && v > 0)) return { error: "Fill in the most you'd pay, the stop and the target." };
  if (![o.limit, o.stop, o.target].every((v) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-6)) return { error: "NSE option prices move in steps of ₹0.05, so use prices like 24.65 or 24.70." };
  if (!(o.stop < o.limit && o.limit < o.target)) return { error: "The stop must be below the price you pay, and the target above it. That's true for a fall view too, because you're buying the option either way." };
  if (o.target >= width(c)) return { error: `This spread can never be worth more than ₹${width(c)} a share, so set the target below that.` };
  const entry = legsAtLimit(o.limit, close), maxLoss = maxLossOf(c, entry), margin = marginOf(c, entry, s.spot);
  if (maxLoss > FNO.maxLoss) return { error: `The most this could lose is ₹${maxLoss.toFixed(0)}, over the ₹${FNO.maxLoss} limit.` };
  const lost = lossesOn(live, today);
  if (lost + maxLoss > FNO.dayLoss) return { error: `₹${lost.toFixed(0)} of F&O losses were recorded today. Adding this trade's ₹${maxLoss.toFixed(0)} could pass the ₹${FNO.dayLoss} daily limit, so it has to wait until tomorrow.` };
  const money = FNO.capital + realised(live), blocked = marginOf(c, entry, s.spot, true);
  if (blocked > money) return { error: `This could block about ₹${blocked}, more than the ₹${money.toFixed(0)} of F&O paper money.` };
  if (fnoPnl(c, entry, legsAtLimit(o.target, close)) <= 0) return { error: "Even at the target, charges would eat the whole gain. Set the target higher." };
  return { contract: c, maxLoss, margin, spot: s.spot };
}

/* ---------- results ---------- */

export const tradePnl = (t: FnoTrade) => (t.status === "closed" && t.entry && t.exit ? fnoPnl(t, t.entry, t.exit, t.settled) : null);
export const openPnl = (t: FnoTrade) => (t.status === "open" && t.entry && t.last ? fnoPnl(t, t.entry, t.last) : null);
export const realised = (ts: FnoTrade[]) => ts.reduce((s, t) => s + (tradePnl(t) ?? 0), 0);
/** Losing trades recorded on a day, as a positive amount. */
export const lossesOn = (ts: FnoTrade[], day: string) => ts.reduce((s, t) => (t.recordedOn === day ? s + Math.max(0, -(tradePnl(t) ?? 0)) : s), 0);

/* ---------- moving a trade through one session ---------- */

/**
 * Apply one session's file to a trade. `today` is the date it is being recorded. Returns the changed
 * fields, or null if this session isn't for this trade. Call it once per session, in date order.
 */
export function evaluateFno(t: FnoTrade, day: FnoDay, today: string): Partial<FnoTrade> | null {
  const d = day.date;
  if ((t.status !== "open" && t.status !== "pending") || d < t.validFrom || (t.lastSession && d <= t.lastSession)) return null;
  const seen: Partial<FnoTrade> = { lastSession: d, note: undefined };
  const row = findRow(day, t, t.buy), short = t.sell == null ? null : findRow(day, t, t.sell);
  const known = !!row && row.lot === t.lot && (t.sell == null || (!!short && short.lot === t.lot));
  const px = closes(day, t);
  const single = t.sell == null;
  let entry = t.entry, atOpen = true; // atOpen: the whole day's range came after the entry

  if (t.status === "pending") {
    const no = (exitReason: string): Partial<FnoTrade> => ({ ...seen, status: "cancelled", exitReason, closedOn: d });
    if (isLastSession(t, d)) return no("Not filled: too close to expiry");
    if (!known) return no("Not filled: contract not in NSE's file");
    if (single) {
      if (!(row!.trades > 0)) return no("Not filled: no trades that day");
      if (row!.open > 0 && row!.open <= t.limit) entry = { buy: row!.open, sell: 0 };
      else if (row!.low <= t.limit) { entry = { buy: t.limit, sell: 0 }; atOpen = false; }
      else return no("Not filled: price stayed above your limit");
    } else {
      if (!px) return no("Not filled: no usable closing prices");
      if (net(px) > t.limit) return no("Not filled: price stayed above your limit");
      if (maxLossOf(t, px) > FNO.maxLoss) return no("Not filled: would have passed the loss limit");
      entry = px;
    }
    Object.assign(seen, { status: "open", entry, filledOn: d, maxLoss: maxLossOf(t, entry) });
  }

  const end = (exit: Legs, exitReason: string, settled = false): Partial<FnoTrade> =>
    ({ ...seen, status: "closed", exit, exitReason, settled, closedOn: d, recordedOn: today, last: exit, lastOn: d });
  const filledNow = t.status === "pending";

  if (single && known && row!.trades > 0) {
    const r = row!;
    if (!filledNow && r.open > 0 && r.open <= t.stop) return end({ buy: r.open, sell: 0 }, "Stop hit");
    if (!filledNow && r.open >= t.target) return end({ buy: r.open, sell: 0 }, "Target hit");
    // If one day touched both, count the stop. After a limit fill partway through the day, a low under
    // the stop must have come after the fill, but the high may have come before it.
    if (r.low <= t.stop) return end({ buy: Math.min(t.stop, entry!.buy), sell: 0 }, "Stop hit");
    if (atOpen && r.high >= t.target) return end({ buy: t.target, sell: 0 }, "Target hit");
  }
  if (!single && !filledNow && px && !(t.index && d >= t.expiry)) {
    if (net(px) <= t.stop) return end(px, "Stop hit");
    if (net(px) >= t.target) return end(px, "Target hit");
  }

  if (isLastSession(t, d)) {
    if (t.index) {
      // On expiry day NSE puts the final settlement value of the index in the option's settlement column.
      // Check it against the index itself before trusting it.
      const at = row?.settle ?? 0, spot = day.symbols[t.symbol]?.spot ?? 0;
      if (d === t.expiry && known && at > 0 && Math.abs(at / spot - 1) < 0.05)
        return end({ buy: intrinsic(t.opt, t.buy, at), sell: t.sell == null ? 0 : intrinsic(t.opt, t.sell, at) }, "Expired", true);
      return { ...seen, note: `Expired, but NSE's file for ${d} has no settlement value this app can use. Left open rather than guessed.` };
    }
    if (px) return end(px, d < t.expiry ? "Closed before expiry" : "Closed on expiry day");
    // No usable trades, so use the settlement price NSE itself works out and publishes for the day. A spread
    // can't be worth less than nothing or more than its width, so a pair outside that is held to the edge.
    if (known && d < t.expiry && row!.settle > 0) {
      const buy = row!.settle, sell = short ? Math.min(buy, Math.max(short.settle, r2(buy - width(t)))) : 0;
      return end({ buy, sell }, "Closed before expiry (settlement price)");
    }
    return { ...seen, note: `Should have been closed by ${d}, but NSE's file has no price for it. Left open rather than guessed.` };
  }

  if (t.closeFrom && d >= t.closeFrom && px) return end(px, "Closed by you");
  if (px) return { ...seen, last: px, lastOn: d };
  return { ...seen, note: known ? `No usable closing price on ${d}, so the last price is older.` : `This contract is missing or changed in NSE's file for ${d}. That can follow a bonus or split, and this app doesn't adjust for those.` };
}
