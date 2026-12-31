import "server-only";
import { randomUUID } from "crypto";
import { addDays, isTradingDay, istNow, todayIST } from "./dates";
import { evaluateFno, firstSession, ideas, nextTradingDay, planOrder, type FnoDay, type FnoPick, type FnoTrade, type OptType, type OrderInput } from "./fno";
import saved from "./fnoBacktest.json";
import { direction, pickSpread, RULE_SYMBOL, type RuleSetting } from "./fnoRules";
import { errMessage } from "./http";
import { history } from "./market";
import { contractsOn, latestContracts } from "./nse";
import { mutate, read, type DB } from "./store";
import { istStamp } from "./trades";

/** F&O paper trades: placed by you, or by the automatic rule if you switch it on. Priced only from NSE's end-of-day files. No broker is ever contacted. */

export interface FnoUpdate { sessions: string[]; changed: string[]; error: string | null }

const g = globalThis as unknown as { __pdFno?: Promise<FnoUpdate> | null };

/** Bring live F&O trades up to date, one published session at a time. Overlapping calls share one run. */
export function updateFno(): Promise<FnoUpdate> {
  g.__pdFno ??= run().finally(() => { g.__pdFno = null; });
  return g.__pdFno;
}

async function run(): Promise<FnoUpdate> {
  const out: FnoUpdate = { sessions: [], changed: [], error: null };
  const live = (await read()).fno.filter((t) => t.status === "open" || t.status === "pending");
  if (!live.length) return out;
  const today = todayIST();
  let d = live.map((t) => (t.lastSession ? addDays(t.lastSession, 1) : t.validFrom)).sort()[0];
  for (; d <= today; d = addDays(d, 1)) {
    if (!isTradingDay(d)) continue;
    let day: FnoDay | null;
    // A failed download must not look like a holiday: stop here and pick up from the same day next time.
    try { day = await contractsOn(d); } catch (e) { out.error = `Couldn't get NSE's file for ${d}: ${errMessage(e)}`; break; }
    if (!day) continue; // a holiday, or not published yet
    const file = day;
    const changed = await mutate((db) => {
      const names: string[] = [];
      for (const t of db.fno) {
        const was = t.status, u = evaluateFno(t, file, today);
        if (!u) continue;
        Object.assign(t, u);
        if (t.status !== was) names.push(`${t.symbol}: ${t.exitReason ?? "filled"}`);
      }
      return names;
    });
    out.sessions.push(d);
    out.changed.push(...changed);
    if (!(await read()).fno.some((t) => t.status === "open" || t.status === "pending")) break;
  }
  return out;
}

/** How many one-lot trades fit the limits, per symbol. Worked out once per file. */
let counts: { key: string; list: { symbol: string; index: boolean; CE: number; PE: number }[] } | null = null;

export async function fnoChain(symbol: string, opt: OptType) {
  const day = await latestContracts();
  if (!day) return null;
  const session = firstSession(istNow(), true), key = `${day.date}|${session}`;
  if (counts?.key !== key) {
    counts = {
      key,
      list: Object.entries(day.symbols).map(([s, v]) => ({ symbol: s, index: v.index, CE: ideas(day, s, "CE", session).fit.length, PE: ideas(day, s, "PE", session).fit.length }))
        .sort((a, b) => +b.index - +a.index || a.symbol.localeCompare(b.symbol)),
    };
  }
  const s = day.symbols[symbol];
  if (!s) return { date: day.date, symbols: counts.list, picked: null };
  const { fit, atm, expiries } = ideas(day, symbol, opt, session);
  return { date: day.date, symbols: counts.list, picked: { symbol, index: s.index, spot: s.spot, lot: atm?.lot ?? s.rows[0]?.lot ?? 0, expiries, total: fit.length, fit: fit.slice(0, 15), atm } };
}

export async function placeFno(o: OrderInput, thesis: string): Promise<{ error: string } | { trade: FnoTrade }> {
  const day = await latestContracts();
  if (!day) return { error: "NSE's option prices aren't available right now, so nothing can be priced. Try again later." };
  const session = firstSession(istNow(), o.sell != null);
  return mutate((db) => {
    // The limits are checked inside the save, so two quick clicks can't both get through.
    return addOrder(db, day, o, session, thesis);
  });
}

function addOrder(db: DB, day: FnoDay, o: OrderInput, session: string, thesis: string, auto = false): { error: string } | { trade: FnoTrade } {
  const p = planOrder(day, o, db.fno, todayIST(), session);
  if ("error" in p) return p;
  const trade: FnoTrade = {
    ...p.contract, id: randomUUID(), status: "pending", placedAt: istStamp(), validFrom: session,
    limit: o.limit, stop: o.stop, target: o.target, maxLoss: p.maxLoss, margin: p.margin, spotAtPlan: p.spot, pricedOn: day.date, thesis, ...(auto ? { auto } : {}),
  };
  db.fno.push(trade);
  return { trade };
}

const WHY = {
  trend: { CE: "Nifty closed above its 20-day average, which is above its 50-day average", PE: "Nifty closed below its 20-day average, which is below its 50-day average" },
  breakout: { CE: "Nifty made its highest close in 20 sessions", PE: "Nifty made its lowest close in 20 sessions" },
  pullback: { CE: "Nifty fell three sessions in a row but is still above its 50-day average", PE: "Nifty rose three sessions in a row but is still below its 50-day average" },
};

/**
 * The automatic rule, if it's switched on: decide once from the newest NSE file and order for the next
 * session. The decision and the order are saved together, and only if no decision for that file exists,
 * so your computer and the website can't both place it. Run updateFno first.
 */
export async function autoFno(): Promise<string | null> {
  const before = await read();
  if (!before.settings.fnoAuto) return null;
  if (before.fno.some((t) => t.status === "open" || t.status === "pending")) return "automatic rule: waiting, a trade is already on";
  const day = await latestContracts();
  if (!day) return "automatic rule: waiting for NSE's file";
  if (before.fnoPicks.some((p) => p.date === day.date)) return null;
  const session = firstSession(istNow(), true);
  if (session !== nextTradingDay(day.date)) return "automatic rule: waiting for the newest NSE file";
  const bars = (await history("^NSEI", 120)).filter((b) => b.date <= day.date), last = bars[bars.length - 1];
  // Both sources must agree on the day and the close before anything is decided from them.
  if (last?.date !== day.date || !(Math.abs(last.close / (day.symbols[RULE_SYMBOL]?.spot ?? 0) - 1) < 0.005)) return "automatic rule: waiting for Nifty's official close";
  const rule = saved.chosen as RuleSetting, way = direction(rule.rule, bars.map((b) => b.close));
  const pick = way && pickSpread(day, way, session, rule);
  return mutate((db) => {
    if (!db.settings.fnoAuto || db.fnoPicks.some((p) => p.date === day.date)) return null;
    if (db.fno.some((t) => t.status === "open" || t.status === "pending")) return "automatic rule: waiting, a trade is already on";
    const done = (text: string, tradeId?: string) => {
      const p: FnoPick = { date: day.date, at: istStamp(), text, ...(tradeId ? { tradeId } : {}) };
      db.fnoPicks = [...db.fnoPicks, p].slice(-30);
      return `automatic rule: ${text}`;
    };
    if (!way) return done("No trade. The rule saw no signal in Nifty's closing prices.");
    const why = `${WHY[rule.rule][way]}, so the rule expects a ${way === "CE" ? "rise" : "fall"}.`;
    if (!pick) return done(`No trade. ${why} But no well-traded spread fits the limits.`);
    // Losses count against the session they happened in as well as the day they were recorded, so the
    // answer is the same whether this runs in the evening or after midnight.
    const early = planOrder(day, pick.order, db.fno.map((t) => ({ ...t, recordedOn: t.closedOn })), day.date, session);
    const r = "error" in early ? early : addOrder(db, day, pick.order, session, why, true);
    return "error" in r ? done(`No trade. ${why} But: ${r.error}`) : done(`Order placed. ${why}`, r.trade.id);
  });
}

/** Cancel an unfilled order, ask for an open trade to be closed at the next closing price, or take that back. */
export function changeFno(id: string, action: "cancel" | "close" | "keep"): Promise<{ error: string; status: number } | { trade: FnoTrade }> {
  return mutate((db) => {
    const t = db.fno.find((x) => x.id === id);
    if (!t) return { error: "Trade not found.", status: 404 };
    if (action === "cancel") {
      if (t.status !== "pending") return { error: "Only an order that hasn't filled can be cancelled.", status: 400 };
      // Prices for its session may already be settled even though the file isn't read yet.
      if (firstSession(istNow(), t.sell != null) > t.validFrom) return { error: `This order's session (${t.validFrom}) has already started or finished. NSE's file will show whether it filled.`, status: 400 };
      Object.assign(t, { status: "cancelled", exitReason: "Cancelled by you", closedOn: todayIST() });
    } else {
      if (t.status !== "open") return { error: "This trade isn't open.", status: 400 };
      t.closeFrom = action === "close" ? firstSession(istNow(), true) : undefined;
    }
    return { trade: t };
  });
}
