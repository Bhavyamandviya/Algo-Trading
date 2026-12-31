import "server-only";
import { intradayExit, marketUpDays, r2, stats, stockTrades, swingBacktest, type SwingOptions } from "./backtest";
import { roundTripCharges } from "./charges";
import { fillOpeningVolume, history } from "./market";
import { readStored } from "./historyStore";
import { readIntraday, updateIntradayAll } from "./intradayStore";
import { MIN_NET_TARGET, NIFTY_LONG_LIMIT, buildScan, rulePicks, sessionFraction, validate } from "./intradayDesk";
import { liveTape, tapeAllows } from "./marketRules";
import { industries } from "./nse";
import { kvGet, kvSet, read } from "./store";
import { istStamp } from "./trades";
import { SWING, SWING_IDS, swingSignals, type SwingId } from "./swing";
import type { BacktestResult, BtTrade, Candle, SetupRecord } from "./types";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./paths";

/** Loads stored prices, runs the backtests, and keeps the latest result of each kind. */
type Kind = "swing" | "intraday";
interface Job { kind: Kind; step: string; error?: string; done: boolean }
const g = globalThis as unknown as { __pdBacktest?: Job; __pdBacktestRun?: Promise<void> };
export const backtestJob = () => g.__pdBacktest ?? null;
const pause = () => new Promise<void>((r) => setImmediate(r));

export async function savedBacktest(kind: Kind): Promise<BacktestResult | null> {
  try { return JSON.parse((await kvGet(`backtest-${kind}`)) ?? "null"); } catch { return null; }
}

export function startBacktest(kind: Kind, opts: { marketFilter?: boolean } = {}): Job {
  if (g.__pdBacktest && !g.__pdBacktest.done) return g.__pdBacktest;
  const job: Job = (g.__pdBacktest = { kind, step: "Reading stored prices…", done: false });
  g.__pdBacktestRun = (async () => {
    const r = kind === "swing" ? await runSwing(job, opts.marketFilter ?? true) : await runIntraday(job);
    await kvSet(`backtest-${kind}`, JSON.stringify(r));
  })().catch((e) => { job.error = e instanceof Error ? e.message : String(e); console.error("[paper-desk] backtest failed:", e); }).finally(() => { job.done = true; });
  return job;
}

async function storedSymbols(): Promise<string[]> {
  const names = await fs.readdir(path.join(DATA_DIR, "history")).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith(".json")).map((n) => decodeURIComponent(n.slice(0, -5)));
}

/** Stored NSE stocks with at least a year of daily prices. */
export async function storedStocks(): Promise<{ ticker: string; bars: Candle[] }[]> {
  const out: { ticker: string; bars: Candle[] }[] = [];
  for (const s of await storedSymbols()) {
    if (!s.endsWith(".NS")) continue;
    const f = await readStored(s);
    if (f && f.bars.length > 260) out.push({ ticker: s.slice(0, -3), bars: f.bars });
  }
  return out;
}

/** Rerun the swing backtest if its saved result is missing or over a week old. */
export async function freshSwing(): Promise<BacktestResult | null> {
  const old = await savedBacktest("swing");
  if (old && Date.now() - Date.parse(old.ranAt.replace(" ", "T") + "+05:30") < 7 * 864e5) return old;
  if (backtestJob()?.done !== false) startBacktest("swing");
  await g.__pdBacktestRun;
  return savedBacktest("swing");
}

/** Fixed before looking at any result, and not tuned afterwards. */
export const SWING_OPTIONS = { riskPct: 1, maxOpen: 5, stopAtr: 2, rewardR: 2, maxDays: 20, slippagePct: 0.05 };
const row = (label: string, t: BtTrade[], group: "day" | "month") => ({ label, stats: stats(t, 100000, [], group) });

async function runSwing(job: Job, marketFilter: boolean): Promise<BacktestResult> {
  const capital = (await read()).settings.capital;
  const stocks = await storedStocks();
  const nifty = (await readStored("^NSEI"))?.bars ?? [];
  if (stocks.length < 20 || nifty.length < 260) throw new Error("Not enough stored prices yet. Press “Update stored prices” first.");
  job.step = `Testing ${stocks.length} stocks…`;
  const o: SwingOptions = { ...SWING_OPTIONS, capital, marketFilter };
  const r = await swingBacktest(stocks, nifty, SWING_IDS, o, pause);
  if (!r.all.length) throw new Error("No setup fired in the stored prices.");
  const dates = r.all.map((t) => t.entryDate).sort(), from = r.equity[0].date, to = r.equity.at(-1)!.date;
  const mid = dates[Math.floor(dates.length / 2)];
  const nb = nifty.filter((b) => b.date >= from && b.date <= to);
  let peak = 0, dd = 0;
  for (const b of nb) { peak = Math.max(peak, b.close); dd = Math.max(dd, 1 - b.close / peak); }
  return {
    kind: "swing", ranAt: istStamp(), from, to, stocks: stocks.length, sessions: r.equity.length, capital,
    settings: [`₹${capital.toLocaleString("en-IN")} account, at most ${o.maxOpen} positions, ${o.riskPct}% of the account risked per trade`, `Buy at the next day's open; stop ${o.stopAtr}× ATR below, target ${o.rewardR}× the risk, sell after ${o.maxDays} sessions at the latest`, `Real delivery charges plus ${o.slippagePct}% slippage each way`, marketFilter ? "Only buys while Nifty 50 is above its 200-day average" : "Buys in any market"],
    notes: [
      "The stocks are today's most traded ones. Companies that collapsed or dropped out since 2022 are missing, so every figure here is flattered. Compare each setup with “Any day”, which is flattered the same way.",
      `${r.skipped} signals were passed over because the account already held ${o.maxOpen} stocks or had no cash.`,
      "Dividends, and tax on profits, are not counted.",
    ],
    main: stats(r.portfolio, capital, r.equity), equity: r.equity, trades: r.portfolio,
    tables: [
      { title: "Each setup, every signal", note: "Every time the setup appeared in any stock, not just the ones the account had room for. A setup has an edge only if it clearly beats “Any day”.", rows: [...SWING_IDS.map((id) => row(SWING[id].name, r.all.filter((t) => t.setup === id), "month")), row("Any day (no setup)", r.baseline, "month")] },
      { title: "Did it hold up over time?", note: "The same signals split in two by date. An edge that shows up in only one half is probably luck.", rows: SWING_IDS.flatMap((id) => [row(`${SWING[id].name}, to ${mid}`, r.all.filter((t) => t.setup === id && t.entryDate < mid), "month"), row(`${SWING[id].name}, after`, r.all.filter((t) => t.setup === id && t.entryDate >= mid), "month")]).concat([row(`Any day, to ${mid}`, r.baseline.filter((t) => t.entryDate < mid), "month"), row("Any day, after", r.baseline.filter((t) => t.entryDate >= mid), "month")]) },
    ],
    luck: { low: r2(r.spread[4]), mid: r2(r.spread[20]), high: r2(r.spread[35]) },
    benchmark: { label: "Holding Nifty 50 instead", returnPct: r2((nb.at(-1)!.close / nb[0].close - 1) * 100), maxDrawdownPct: r2(dd * 100) },
  };
}

/* ---------- intraday: the desk's own scan, filters and limits, replayed on 5-minute bars ---------- */

interface DayData { ticker: string; day: Candle[]; prev: Candle[]; prevClose: number; avgVol: number; cum: number[] }
export interface IntradayVariant { label: string; niftyLongLimit?: number; lastEntry?: string; stopAtr?: number; tape?: boolean }
const VARIANTS: IntradayVariant[] = [
  { label: "Desk rules as they are", niftyLongLimit: NIFTY_LONG_LIMIT, tape: true },
  { label: "Without the rule to follow the live market", niftyLongLimit: NIFTY_LONG_LIMIT },
  { label: "Without the rule against longs when Nifty is down over 0.5%", tape: true },
  { label: "No new entries after 1:30 PM", niftyLongLimit: NIFTY_LONG_LIMIT, lastEntry: "13:30", tape: true },
  { label: "Wider stop: 0.7× ATR, target still 2× the risk", niftyLongLimit: NIFTY_LONG_LIMIT, stopAtr: 0.7, tape: true },
];
const LIQUID = ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "AXISBANK", "BHARTIARTL", "LT", "TATASTEEL", "BAJFINANCE", "M&M"];
const SLIP = 0.0005;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** One day of the desk. Scans at 9:35 and every 20 minutes to 2:15 PM; a scan at T sees only bars finished by T and fills at the bar that opens at T. */
export function replayDay(date: string, data: DayData[], nifty: { day: Candle[]; prevClose: number } | null, sector: Record<string, string>, capital: number, riskPct: number, max: number, perDay: number, v: IntradayVariant): BtTrade[] {
  const trades: (BtTrade & { sector: string })[] = [];
  const riskRs = (capital * riskPct) / 100;
  for (let m = 575; m < 870; m += 20) {
    const t = hhmm(m);
    if (v.lastEntry && t >= v.lastEntry) break;
    const over = trades.filter((x) => x.exitTime! <= t), live = trades.length - over.length;
    if (-over.reduce((s, x) => s + x.net, 0) >= riskRs * 3) break; // the desk's daily loss limit
    const free = Math.min(max - live, perDay - trades.length);
    if (free <= 0) continue;
    const upto = (bars: Candle[]) => { let n = 0; while (n < bars.length && bars[n].time! < t) n++; return n; };
    // Whole-market screen, as in universe.ts topMovers().
    const frac = sessionFraction(t);
    const movers = data.flatMap((d) => {
      const n = upto(d.day);
      if (n < 3) return [];
      const last = d.day[n - 1].close, chg = (last / d.prevClose - 1) * 100, turnover = (d.avgVol * last) / 1e7;
      if (last < 50 || turnover < 50 || Math.abs(chg) > 7) return [];
      return [{ d, n, score: Math.min(Math.abs(chg), 5) + Math.min(d.cum[n - 1] / (d.avgVol * frac), 4) + Math.min(turnover / 500, 1) }];
    }).sort((a, b) => b.score - a.score);
    const names = new Set([...movers.slice(0, 30).map((x) => x.d.ticker), ...LIQUID]);
    const scans = data.filter((d) => names.has(d.ticker)).flatMap((d) => { const s = buildScan(d.ticker, d.prev, d.day.slice(0, upto(d.day))); return s && s.turnoverCr >= 50 && s.atrPct >= 0.8 ? [s] : []; });
    scans.sort((a, b) => b.score - a.score);
    const nn = nifty ? upto(nifty.day) : 0;
    const niftyPct = nifty && nn ? (nifty.day[nn - 1].close / nifty.prevClose - 1) * 100 : 0;
    let up = 0, seen = 0;
    if (v.tape) for (const d of data) { const n = upto(d.day); if (n) { seen++; if (d.day[n - 1].close > d.prevClose) up++; } }
    const tape = v.tape ? liveTape(nifty && nn ? nifty.day[nn - 1].close - nifty.day[0].open : null, seen ? up / seen : null) : null;
    let placed = 0;
    const shortlist = scans.slice(0, 12);
    for (const pick of rulePicks(shortlist)) {
      if (placed >= free) break;
      const s = shortlist.find((x) => x.ticker === pick.ticker)!, long = pick.side === "Long", dir = long ? 1 : -1;
      const p = v.stopAtr ? { ...pick, stop: r2(pick.entry - dir * v.stopAtr * s.atr), target: r2(pick.entry + 2 * dir * v.stopAtr * s.atr) } : pick;
      if (trades.some((x) => x.ticker === p.ticker)) continue;
      const sec = sector[p.ticker] ?? "";
      if (sec && trades.some((x) => x.sector === sec && x.exitTime! > t)) continue;
      if (long && v.niftyLongLimit != null && niftyPct < v.niftyLongLimit) continue;
      if (tape && !tapeAllows(tape, long ? "Long" : "Short")) continue;
      if (validate(p, s, t)) continue;
      const d = data.find((x) => x.ticker === p.ticker)!, i = upto(d.day);
      if (i >= d.day.length) continue;
      const entry = d.day[i].open * (long ? 1 + SLIP : 1 - SLIP);
      if (long ? entry <= p.stop || entry >= p.target : entry >= p.stop || entry <= p.target) continue; // price already ran past a level
      const qty = Math.max(1, Math.min(Math.floor(riskRs / Math.abs(p.entry - p.stop)), Math.floor((capital * 0.5) / p.entry)));
      const charge = (exit: number) => roundTripCharges((long ? entry : exit) * qty, (long ? exit : entry) * qty, true).total;
      if (charge(p.target) > Math.abs(p.target - p.entry) * qty * 0.25) continue;
      if (Math.abs(p.target - p.entry) * qty - charge(p.target) < MIN_NET_TARGET) continue;
      const x = intradayExit(d.day, i, long, p.stop, p.target);
      const exit = x.price * (long ? 1 - SLIP : 1 + SLIP), cost = charge(exit);
      const net = (long ? exit - entry : entry - exit) * qty - cost;
      // The exit happens some time inside bar j, so the slot is free from the next bar on.
      const exitMin = +d.day[x.j].time!.slice(0, 2) * 60 + +d.day[x.j].time!.slice(3) + 5;
      trades.push({ ticker: p.ticker, setup: "Opening range + VWAP", side: long ? "Long" : "Short", entryDate: date, exitDate: date, entryTime: t, exitTime: hhmm(exitMin), entry: r2(entry), stop: p.stop, exit: r2(exit), qty, net: Math.round(net), charges: Math.round(cost), r: r2(net / (Math.abs(entry - p.stop) * qty)), reason: x.reason, sector: sec });
      placed++;
    }
  }
  return trades.map(({ sector: _s, ...t }) => (void _s, t));
}

async function runIntraday(job: Job): Promise<BacktestResult> {
  const db = await read();
  const symbols = await storedSymbols();
  job.step = "Downloading 5-minute prices that aren't saved yet (first time takes a minute or two)…";
  const { failed } = await updateIntradayAll(symbols);
  job.step = "Reading 5-minute prices…";
  const byDate = new Map<string, DayData[]>();
  const nifty = new Map<string, { day: Candle[]; prevClose: number }>();
  let used = 0;
  for (const sym of symbols) {
    const [bars, daily] = [await readIntraday(sym), (await readStored(sym))?.bars ?? []];
    if (!bars.length || daily.length < 30) continue;
    used++;
    const days = new Map<string, Candle[]>();
    for (const b of bars) { const l = days.get(b.date); if (l) l.push(b); else days.set(b.date, [b]); }
    const at = new Map(daily.map((b, i) => [b.date, i]));
    for (const [date, raw] of days) {
      const i = at.get(date);
      if (i == null || i < 30 || raw.length < 60) continue; // half days and gaps in Yahoo's data
      const day = fillOpeningVolume(raw, daily[i].volume);
      const prev = daily.slice(Math.max(0, i - 62), i), prevClose = prev.at(-1)!.close;
      if (sym === "^NSEI") { nifty.set(date, { day, prevClose }); continue; }
      if (!sym.endsWith(".NS")) continue;
      let v = 0;
      const d: DayData = { ticker: sym.slice(0, -3), day, prev, prevClose, avgVol: prev.reduce((s, b) => s + b.volume, 0) / prev.length, cum: day.map((b) => (v += b.volume)) };
      if (!d.avgVol) continue;
      const l = byDate.get(date); if (l) l.push(d); else byDate.set(date, [d]);
    }
    await pause();
  }
  const sessions = [...byDate].filter(([, l]) => l.length >= used * 0.5).map(([d]) => d).sort();
  if (sessions.length < 5) throw new Error("Fewer than 5 sessions of 5-minute prices are available, too few to test.");
  const sector = await industries().catch(() => ({}));
  const { capital, intradayRiskPct = 0.5, intradayMax = 3, intradayPerDay = 50 } = db.settings;
  const results: { v: IntradayVariant; trades: BtTrade[] }[] = VARIANTS.map((v) => ({ v, trades: [] }));
  for (const [k, d] of sessions.entries()) {
    job.step = `Replaying ${d} (${k + 1} of ${sessions.length})…`;
    for (const r of results) { r.trades.push(...replayDay(d, byDate.get(d)!, nifty.get(d) ?? null, sector, capital, intradayRiskPct, intradayMax, intradayPerDay, r.v)); await pause(); }
  }
  const main = results[0].trades;
  let value = capital;
  const equity = sessions.map((d) => ({ date: d, value: (value += main.filter((t) => t.entryDate === d).reduce((s, t) => s + t.net, 0)) }));
  const by = (label: string, f: (t: BtTrade) => boolean) => row(label, main.filter(f), "day");
  return {
    kind: "intraday", ranAt: istStamp(), from: sessions[0], to: sessions.at(-1)!, stocks: used, sessions: sessions.length, capital,
    settings: [`₹${capital.toLocaleString("en-IN")} account, ${intradayRiskPct}% risked per trade, at most ${intradayMax} open and ${intradayPerDay} a day`, "Same screen, filters, stop (0.35× ATR), target (2× risk) and limits as the live desk", "Scans at 9:35 AM and every 20 minutes to 2:15 PM; anything open closes at the end of the day", `Real intraday charges plus ${SLIP * 100}% slippage each way`],
    notes: [
      "This tests the desk's written opening-range + VWAP rule. The live desk lets the AI choose from the same shortlist, and an AI's past choices can't be replayed fairly, so live results will differ.",
      `Yahoo only offers about 60 days of 5-minute prices, so this covers just ${sessions.length} sessions. The app now saves them, so the test gets longer over time. Treat differences between rules as hints, not proof.`,
      "The live desk also reads each stock's latest headlines, which can't be replayed here.",
      "The live desk also makes one opening scan at 9:15 AM, which is not part of this test.",
      "Only stocks that are liquid today are included, and sectors come from NSE's list instead of Yahoo's.",
      ...(failed.length ? [`5-minute prices couldn't be updated for ${failed.length} stocks.`] : []),
    ],
    main: stats(main, capital, [{ date: "", value: capital }, ...equity], "day"), equity, trades: main,
    tables: [
      { title: "Would a rule change have helped?", note: "The same days replayed with one change at a time. Look at the range: if two rows overlap a lot, there is no real evidence that one is better.", rows: results.map((r) => row(r.v.label, r.trades, "day")) },
      { title: "Where the results came from", note: "The desk's rules as they are, split up.", rows: [by("Longs", (t) => t.side === "Long"), by("Shorts", (t) => t.side === "Short"), by("Entered before 11 AM", (t) => t.entryTime! < "11:00"), by("11 AM to 1:30 PM", (t) => t.entryTime! >= "11:00" && t.entryTime! < "13:30"), by("After 1:30 PM", (t) => t.entryTime! >= "13:30")] },
    ],
  };
}

/** For one stock: which setups fired in the last few sessions, and how each has done, in this stock and across the market. */
export async function setupRecords(ticker: string, bars: Candle[]): Promise<SetupRecord[]> {
  if (bars.length < 260) return [];
  const saved = await savedBacktest("swing");
  const nifty = (await readStored("^NSEI"))?.bars ?? (await history("^NSEI", 1800).catch(() => []));
  const o: SwingOptions = { ...SWING_OPTIONS, capital: 100000, marketFilter: true };
  const r = stockTrades(ticker, bars, SWING_IDS, o, nifty.length > 200 ? marketUpDays(nifty) : null);
  const recent = swingSignals(bars).signals.filter((s) => s.i >= bars.length - 3);
  const find = (label: string) => saved?.tables[0].rows.find((x) => x.label === label)?.stats ?? null;
  return SWING_IDS.map((id: SwingId) => {
    const mine = r.all.filter((t) => t.setup === id), hit = recent.filter((s) => s.id === id).at(-1);
    return { id, name: SWING[id].name, rule: SWING[id].rule, firedOn: hit ? bars[hit.i].date : null, stock: mine.length ? stats(mine, 100000, []) : null, market: find(SWING[id].name), anyDay: find("Any day (no setup)") };
  });
}
