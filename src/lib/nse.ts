import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { DATA_DIR } from "./paths";
import { inflateRawSync } from "zlib";
import { addDays, isTradingDay, istNow, todayIST } from "./dates";
import type { FnoDay, OptType } from "./fno";
import type { DeliveryInfo, FnoInfo, MetricRow } from "./types";

/**
 * NSE's own end-of-day files (free, official, published each evening):
 * - F&O bhavcopy: every future and option contract with close, open interest and lot size
 * - full bhavcopy: delivery quantity and % per stock
 * - Nifty 500 list: industry per stock
 *
 * NSE's website blocks scripts from its live option chain, so this is the picture at the last close,
 * never live. Each day is boiled down to one JSON file in data/nse/ and downloaded once.
 */
const DIR = path.join(DATA_DIR, "nse");
const HOST = "https://nsearchives.nseindia.com";
const mem = new Map<string, unknown>();
const missing = new Map<string, number>(); // "not there" answers, remembered for 20 minutes
const busy = new Map<string, Promise<unknown>>();

async function getFile(url: string): Promise<Buffer | null> {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(30e3) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`NSE file: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** Load a parsed day from memory, then disk, then NSE. Null when NSE has no file for it (holiday, or not out yet). */
async function daily<T>(key: string, url: string, parse: (b: Buffer) => T): Promise<T | null> {
  if (mem.has(key)) return mem.get(key) as T;
  if (Date.now() - (missing.get(key) ?? 0) < 20 * 60e3) return null;
  if (busy.has(key)) return busy.get(key) as Promise<T | null>;
  const p = (async () => {
    const file = path.join(DIR, `${key}.json`);
    try { const v = JSON.parse(await fs.readFile(file, "utf8")) as T; mem.set(key, v); return v; } catch { /* not stored yet */ }
    const buf = await getFile(url);
    if (!buf) { missing.set(key, Date.now()); return null; }
    const v = parse(buf);
    mem.set(key, v);
    try { await fs.mkdir(DIR, { recursive: true }); await fs.writeFile(file, JSON.stringify(v)); } catch { /* read-only disk */ }
    return v;
  })().finally(() => busy.delete(key));
  busy.set(key, p);
  return p;
}

/** The latest `n` weekday sessions whose files could be out (NSE posts them in the evening). */
function recentSessions(n: number): string[] {
  const out: string[] = [];
  let d = istNow().getUTCHours() >= 17 ? todayIST() : addDays(todayIST(), -1);
  while (out.length < n) { if (isTradingDay(d)) out.push(d); d = addDays(d, -1); }
  return out;
}

/** Unpack a zip that holds a single file. */
export function unzipFirst(z: Buffer): string {
  const central = z.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  if (z.readUInt32LE(0) !== 0x04034b50 || central < 0) throw new Error("NSE sent something that isn't a zip file.");
  const start = 30 + z.readUInt16LE(26) + z.readUInt16LE(28);
  return inflateRawSync(z.subarray(start, start + z.readUInt32LE(central + 20))).toString("utf8");
}

/* ---------- F&O ---------- */

const BUILDUP = {
  long: { name: "Long build-up", signal: "Bullish", note: "Price up and open interest up: new buyers are adding positions." },
  short: { name: "Short build-up", signal: "Bearish", note: "Price down and open interest up: new sellers are adding positions." },
  cover: { name: "Short covering", signal: "Bullish", note: "Price up but open interest down: sellers are closing out. Often weaker than fresh buying." },
  unwind: { name: "Long unwinding", signal: "Bearish", note: "Price down and open interest down: buyers are giving up." },
  flat: { name: "No clear build-up", signal: "Neutral", note: "Price or open interest barely moved." },
} as const;

export function buildup(pricePct: number, oiPct: number) {
  if (Math.abs(pricePct) < 0.1 || Math.abs(oiPct) < 0.5) return BUILDUP.flat;
  return pricePct > 0 ? (oiPct > 0 ? BUILDUP.long : BUILDUP.cover) : oiPct > 0 ? BUILDUP.short : BUILDUP.unwind;
}

interface Row { exp: string; strike: number; opt: string; close: number; prev: number; spot: number; oi: number; chg: number; vol: number; lot: number }

/** One symbol's futures and options boiled down. Options use the nearest expiry after the file's date. */
export function summariseFno(symbol: string, date: string, fut: Row[], opt: Row[]): FnoInfo {
  fut.sort((a, b) => a.exp.localeCompare(b.exp));
  const near = fut.find((r) => r.exp > date) ?? fut[0];
  const oi = fut.reduce((s, r) => s + r.oi, 0), chg = fut.reduce((s, r) => s + r.chg, 0);
  const spot = near?.spot || opt[0]?.spot || 0;
  const pricePct = near && near.prev ? ((near.close - near.prev) / near.prev) * 100 : 0;
  const oiPct = oi - chg > 0 ? (chg / (oi - chg)) * 100 : 0;
  const exp = [...new Set(opt.map((r) => r.exp))].filter((e) => e > date).sort()[0];
  const o = opt.filter((r) => r.exp === exp);
  let options: FnoInfo["options"] = null;
  if (o.length) {
    const strikes = new Map<number, { strike: number; ceOi: number; ceChg: number; cePx: number; peOi: number; peChg: number; pePx: number }>();
    for (const r of o) {
      const s = strikes.get(r.strike) ?? { strike: r.strike, ceOi: 0, ceChg: 0, cePx: 0, peOi: 0, peChg: 0, pePx: 0 };
      if (r.opt === "CE") { s.ceOi = r.oi; s.ceChg = r.chg; s.cePx = r.close; } else { s.peOi = r.oi; s.peChg = r.chg; s.pePx = r.close; }
      strikes.set(r.strike, s);
    }
    const all = [...strikes.values()].sort((a, b) => a.strike - b.strike);
    const sum = (f: (x: Row) => number, side: string) => o.filter((r) => r.opt === side).reduce((s, r) => s + f(r), 0);
    const ce = sum((r) => r.oi, "CE"), pe = sum((r) => r.oi, "PE"), cv = sum((r) => r.vol, "CE"), pv = sum((r) => r.vol, "PE");
    // Max pain: the expiry price at which all option buyers together would receive the least.
    let maxPain = 0, least = Infinity;
    for (const k of all) {
      const pay = all.reduce((s, x) => s + x.ceOi * Math.max(0, k.strike - x.strike) + x.peOi * Math.max(0, x.strike - k.strike), 0);
      if (pay < least) { least = pay; maxPain = k.strike; }
    }
    const top = (key: "ceOi" | "peOi") => [...all].sort((a, b) => b[key] - a[key]).filter((x) => x[key] > 0).slice(0, 3).map((x) => ({ strike: x.strike, oi: x[key] }));
    const atm = all.reduce((best, x, i) => (Math.abs(x.strike - spot) < Math.abs(all[best].strike - spot) ? i : best), 0);
    options = { expiry: exp, pcrOi: ce ? pe / ce : null, pcrVol: cv ? pv / cv : null, maxPain, callWalls: top("ceOi"), putWalls: top("peOi"), chain: all.slice(Math.max(0, atm - 7), atm + 8) };
  }
  const b = buildup(pricePct, oiPct);
  return { symbol, date, spot, lot: near?.lot || opt[0]?.lot || 0, future: near ? { expiry: near.exp, close: near.close, pricePct, oi, oiPct, buildup: b.name, signal: b.signal, note: b.note } : null, options };
}

export function parseFno(csv: string): Record<string, FnoInfo> {
  const lines = csv.split(/\r?\n/);
  const head = lines[0].split(",");
  const at = (n: string) => { const i = head.indexOf(n); if (i < 0) throw new Error(`NSE's F&O file changed: no ${n} column.`); return i; };
  const c = { type: at("FinInstrmTp"), sym: at("TckrSymb"), exp: at("XpryDt"), strike: at("StrkPric"), opt: at("OptnTp"), close: at("ClsPric"), prev: at("PrvsClsgPric"), spot: at("UndrlygPric"), oi: at("OpnIntrst"), chg: at("ChngInOpnIntrst"), vol: at("TtlTradgVol"), lot: at("NewBrdLotQty"), date: at("TradDt") };
  const by = new Map<string, { fut: Row[]; opt: Row[] }>();
  let date = "";
  for (const l of lines.slice(1)) {
    const v = l.split(",");
    if (v.length < head.length - 6) continue;
    date ||= v[c.date];
    const g = by.get(v[c.sym]) ?? { fut: [], opt: [] };
    const row: Row = { exp: v[c.exp], strike: +v[c.strike], opt: v[c.opt], close: +v[c.close], prev: +v[c.prev], spot: +v[c.spot], oi: +v[c.oi], chg: +v[c.chg], vol: +v[c.vol], lot: +v[c.lot] };
    (v[c.type].endsWith("F") ? g.fut : g.opt).push(row);
    by.set(v[c.sym], g);
  }
  return Object.fromEntries([...by].map(([s, g]) => [s, summariseFno(s, date, g.fut, g.opt)]));
}

/** Every F&O stock and index at the last published close. */
export async function fnoAll(): Promise<Record<string, FnoInfo> | null> {
  for (const d of recentSessions(6)) {
    const r = await daily(`fno-${d}`, `${HOST}/content/fo/BhavCopy_NSE_FO_0_0_0_${d.replace(/-/g, "")}_F_0000.csv.zip`, (b) => parseFno(unzipFirst(b)));
    if (r) return r;
  }
  return null;
}
export const fnoFor = async (ticker: string): Promise<FnoInfo | null> => (await fnoAll())?.[ticker] ?? null;

/* ---------- F&O contracts, for paper trading ---------- */

type PackedDay = { date: string; symbols: Record<string, { index: boolean; spot: number; rows: [exp: string, strike: number, opt: OptType, open: number, high: number, low: number, close: number, settle: number, trades: number, lot: number][] }> };

/** Every option expiring within about three months, with the day's real prices. Rows are stored as lists to keep the file small. */
export function parseContracts(csv: string): PackedDay {
  const lines = csv.split(/\r?\n/);
  const head = lines[0].split(",");
  const at = (n: string) => { const i = head.indexOf(n); if (i < 0) throw new Error(`NSE's F&O file changed: no ${n} column.`); return i; };
  const c = { type: at("FinInstrmTp"), sym: at("TckrSymb"), exp: at("FininstrmActlXpryDt"), strike: at("StrkPric"), opt: at("OptnTp"), open: at("OpnPric"), high: at("HghPric"), low: at("LwPric"), close: at("ClsPric"), settle: at("SttlmPric"), spot: at("UndrlygPric"), trades: at("TtlNbOfTxsExctd"), lot: at("NewBrdLotQty"), date: at("TradDt") };
  const out: PackedDay = { date: "", symbols: {} };
  let until = "";
  for (const l of lines.slice(1)) {
    const v = l.split(",");
    if (v.length < head.length - 6) continue;
    if (!out.date) { out.date = v[c.date]; until = addDays(out.date, 100); }
    if (!v[c.type].endsWith("O") || v[c.exp] > until) continue;
    const s = (out.symbols[v[c.sym]] ??= { index: v[c.type] === "IDO", spot: +v[c.spot], rows: [] });
    s.rows.push([v[c.exp], +v[c.strike], v[c.opt] as OptType, +v[c.open], +v[c.high], +v[c.low], +v[c.close], +v[c.settle], +v[c.trades], +v[c.lot]]);
  }
  if (!out.date) throw new Error("NSE's F&O file is empty.");
  return out;
}

export const unpackDay = (p: PackedDay): FnoDay => ({
  date: p.date,
  symbols: Object.fromEntries(Object.entries(p.symbols).map(([k, s]) => [k, { index: s.index, spot: s.spot, rows: s.rows.map(([exp, strike, opt, open, high, low, close, settle, trades, lot]) => ({ exp, strike, opt, open, high, low, close, settle, trades, lot })) }])),
});

let lastDay: FnoDay | null = null; // one day in memory is enough; the rest stay on disk

/** Option prices for one session. Null when NSE has no file for it: a holiday, or not published yet. */
export async function contractsOn(d: string): Promise<FnoDay | null> {
  if (lastDay?.date === d) return lastDay;
  const key = `contracts-${d}`;
  const p = await daily(key, `${HOST}/content/fo/BhavCopy_NSE_FO_0_0_0_${d.replace(/-/g, "")}_F_0000.csv.zip`, (b) => parseContracts(unzipFirst(b)));
  mem.delete(key);
  if (!p) return null;
  const day = unpackDay(p);
  if (!lastDay || day.date > lastDay.date) lastDay = day;
  return day;
}

/** The newest published session. */
export async function latestContracts(): Promise<FnoDay | null> {
  for (const d of recentSessions(6)) { const r = await contractsOn(d); if (r) return r; }
  return null;
}

/* ---------- delivery ---------- */

type DeliveryDay = Record<string, [pct: number, qty: number]>;

export function parseDelivery(csv: string): DeliveryDay {
  const lines = csv.split(/\r?\n/);
  const head = lines[0].split(",").map((x) => x.trim());
  const s = head.indexOf("SYMBOL"), ser = head.indexOf("SERIES"), q = head.indexOf("DELIV_QTY"), p = head.indexOf("DELIV_PER");
  if ([s, ser, q, p].some((i) => i < 0)) throw new Error("NSE's delivery file changed its columns.");
  const out: DeliveryDay = {};
  for (const l of lines.slice(1)) {
    const v = l.split(",").map((x) => x.trim());
    if (v[ser] === "EQ" && isFinite(+v[p]) && v[p] !== "") out[v[s]] = [+v[p], +v[q]];
  }
  return out;
}

/** Delivery % for one stock: latest day against its average over the previous sessions. */
export async function deliveryFor(ticker: string, sessions = 10): Promise<DeliveryInfo | null> {
  const days = recentSessions(sessions + 2);
  const got = await Promise.all(days.map(async (d) => {
    const [y, m, dd] = d.split("-");
    const r = await daily(`deliv-${d}`, `${HOST}/products/content/sec_bhavdata_full_${dd}${m}${y}.csv`, (b) => parseDelivery(b.toString("utf8"))).catch(() => null);
    return r?.[ticker] ? { date: d, pct: r[ticker][0], qty: r[ticker][1] } : null;
  }));
  const have = got.filter((x) => x != null).slice(0, sessions + 1);
  if (!have.length) return null;
  const prev = have.slice(1);
  return { date: have[0].date, pct: have[0].pct, avgPct: prev.length >= 3 ? prev.reduce((s, x) => s + x.pct, 0) / prev.length : null, days: prev.length };
}

export function deliveryRow(d: DeliveryInfo): MetricRow {
  const up = d.avgPct != null && d.pct >= d.avgPct * 1.2, low = d.avgPct != null && d.pct <= d.avgPct * 0.8;
  return { label: "Delivery %", value: `${d.pct.toFixed(1)}%`, signal: up ? "Good" : low ? "Caution" : "Neutral", note: `NSE, ${d.date}${d.avgPct != null ? `; ${d.days}-session average ${d.avgPct.toFixed(1)}%` : ""}. Share of traded stock actually kept, not sold the same day` };
}

/* ---------- industries ---------- */

/** NSE industry per stock, from the Nifty 500 list (refreshed monthly). */
export async function industries(): Promise<Record<string, string>> {
  return (await daily(`industry-${todayIST().slice(0, 7)}`, `${HOST}/content/indices/ind_nifty500list.csv`, (b) =>
    Object.fromEntries(b.toString("utf8").split(/\r?\n/).slice(1).map((l) => l.split(",")).filter((v) => v.length >= 5).map((v) => [v[v.length - 3].trim(), v[v.length - 4].trim()])))) ?? {};
}

export function fnoPrompt(f: FnoInfo | null): string {
  if (!f) return "(not an F&O stock, or NSE's file is unavailable)";
  const o = f.options;
  return [
    `As of the ${f.date} close (end-of-day, not live). Lot size ${f.lot}.`,
    f.future ? `- Futures (all expiries): price ${f.future.pricePct.toFixed(2)}%, open interest ${f.future.oiPct.toFixed(1)}% → ${f.future.buildup}. ${f.future.note}` : "",
    o ? `- Options, ${o.expiry} expiry: put-call ratio ${o.pcrOi?.toFixed(2) ?? "?"} by open interest; most call OI at ${o.callWalls.map((x) => x.strike).join(", ")} (often acts as resistance); most put OI at ${o.putWalls.map((x) => x.strike).join(", ")} (often support); max pain ${o.maxPain}.` : "",
  ].filter(Boolean).join("\n");
}
