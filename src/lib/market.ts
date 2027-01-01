import "server-only";
import YahooFinance from "yahoo-finance2";
import { cachedHistory } from "./historyStore";
import type { Candle, MetricRow } from "./types";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const DAY = 864e5;
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

/**
 * Daily candles for the last `days` calendar days, oldest first, with today's live bar during market
 * hours. Read through the local store in data/history (see historyStore.ts): only missing days are
 * downloaded from Yahoo.
 */
export async function history(symbol: string, days = 420): Promise<Candle[]> {
  return cachedHistory(symbol, days, fetchDaily);
}

/** Daily candles from Yahoo since `from`, oldest first (what the local history store downloads). */
export async function fetchDaily(symbol: string, from: Date): Promise<Candle[]> {
  const c = await yf.chart(symbol, { period1: from, interval: "1d" });
  return c.quotes
    .filter((q) => q.open != null && q.high != null && q.low != null && q.close != null)
    .map((q) => ({ date: istDay(q.date), open: q.open!, high: q.high!, low: q.low!, close: q.close!, volume: q.volume ?? 0 }));
}

/** Same as `history` (kept for callers written while the store was being introduced). */
export const storedHistory = history;

const istStamp = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");

/**
 * 5-minute (or 1-minute) candles from Yahoo (free, close to live), oldest first, IST date and time.
 * Yahoo keeps about 60 days of 5-minute data and 7 days of 1-minute data. Only bars inside the 9:15–15:30 session are kept.
 */
export async function intradayBars(symbol: string, days = 5, interval: "5m" | "1m" = "5m"): Promise<Candle[]> {
  const c = await yf.chart(symbol, { period1: new Date(Date.now() - Math.min(days, interval === "1m" ? 6 : 59) * DAY), interval });
  const bars = c.quotes
    .filter((q) => q.open != null && q.high != null && q.low != null && q.close != null)
    .map((q): Candle & { time: string } => { const s = istStamp(q.date); return { date: s.slice(0, 10), time: s.slice(11), open: q.open!, high: q.high!, low: q.low!, close: q.close!, volume: q.volume ?? 0 }; })
    // Keep the 15:30 bar: Yahoo posts the official closing price there a few minutes after the close.
    .filter((b) => b.time >= "09:15" && b.time <= "15:30");
  const last = bars.at(-1)?.date, at = c.meta.regularMarketTime;
  if (last && c.meta.regularMarketVolume && at && istStamp(new Date(at)).slice(0, 10) === last) {
    const from = bars.findIndex((b) => b.date === last);
    return [...bars.slice(0, from), ...fillOpeningVolume(bars.slice(from), c.meta.regularMarketVolume)];
  }
  return bars;
}

/**
 * Yahoo reports zero volume on about 9 in 10 opening (9:15) bars of NSE stocks, normally one of the
 * busiest of the day, which skews VWAP and volume comparisons. The missing amount is the day's total
 * so far minus the other bars. Left alone if the bar has volume or the gap looks wrong.
 */
export function fillOpeningVolume(day: Candle[], dayVolume: number): Candle[] {
  const first = day[0];
  if (!first || first.time !== "09:15" || first.volume || day.length < 2) return day;
  const missing = dayVolume - day.reduce((s, b) => s + b.volume, 0);
  return missing > 0 && missing < dayVolume * 0.6 ? [{ ...first, volume: missing }, ...day.slice(1)] : day;
}

export interface LiveChart { date: string; bars: (Candle & { time: string })[]; price: number; at: string }

/** The latest session's candles and the last traded price with its time, for the live chart. */
export async function liveChart(symbol: string, minutes: 1 | 5): Promise<LiveChart | null> {
  const c = await yf.chart(symbol, { period1: new Date(Date.now() - 6 * DAY), interval: minutes === 1 ? "1m" : "5m" });
  const at = c.meta.regularMarketTime, price = c.meta.regularMarketPrice;
  if (!at || !price) return null;
  const bars: LiveChart["bars"] = [];
  for (const q of c.quotes) {
    if (q.open == null || q.high == null || q.low == null || q.close == null) continue;
    const s = istStamp(q.date), date = s.slice(0, 10), m = +s.slice(11, 13) * 60 + +s.slice(14, 16);
    if (m < 555 || m > 930) continue;
    // Yahoo adds the latest trade as an extra point with an odd time: fold it into the candle it belongs to.
    const start = m - (m % minutes), time = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
    const last = bars.at(-1);
    if (last && last.date === date && last.time === time) Object.assign(last, { high: Math.max(last.high, q.high), low: Math.min(last.low, q.low), close: q.close, volume: last.volume + (q.volume ?? 0) });
    else bars.push({ date, time, open: q.open, high: q.high, low: q.low, close: q.close, volume: q.volume ?? 0 });
  }
  const date = bars.at(-1)?.date;
  return date ? { date, bars: fillOpeningVolume(bars.filter((b) => b.date === date), c.meta.regularMarketVolume ?? 0) as LiveChart["bars"], price, at: new Date(at).toISOString() } : null;
}

/** Turn what the user typed ("tcs", "Tata Consultancy", "RELIANCE.NS") into a Yahoo symbol. */
export async function resolveSymbol(input: string, exchange: "NSE" | "BSE" = "NSE"): Promise<string> {
  const q = input.trim().toUpperCase();
  if (/\.(NS|BO)$/.test(q)) return q;
  const suffix = exchange === "BSE" ? ".BO" : ".NS";
  if (/^[A-Z0-9&-]{2,20}$/.test(q)) {
    try {
      const qt = await yf.quote(q + suffix);
      if (qt?.regularMarketPrice != null) return q + suffix;
    } catch { /* fall through to search */ }
  }
  const s = await yf.search(input, { quotesCount: 10, newsCount: 0 });
  const hits = s.quotes.filter((x): x is typeof x & { symbol: string } => "symbol" in x && typeof x.symbol === "string");
  const hit = hits.find((x) => x.symbol.endsWith(suffix)) ?? hits.find((x) => /\.(NS|BO)$/.test(x.symbol));
  if (!hit) throw new Error(`Couldn't find "${input}" on ${exchange}. Try the exact NSE symbol, e.g. RELIANCE.`);
  return hit.symbol;
}

export async function quotes(symbols: string[]) {
  if (!symbols.length) return [];
  const r = await yf.quote(symbols);
  return (Array.isArray(r) ? r : [r]).map((q) => ({
    symbol: q.symbol,
    name: q.longName ?? q.shortName ?? q.symbol,
    price: q.regularMarketPrice ?? null,
    changePct: q.regularMarketChangePercent ?? null,
    time: q.regularMarketTime ? new Date(q.regularMarketTime).toISOString() : null,
  }));
}

export interface Snapshot { symbol: string; price: number; changePct: number; volume: number; avgVolume: number; open: number; prevClose: number; dayHigh: number; dayLow: number }

/** Live snapshot of many symbols at once, 200 per request (the whole NSE takes about 6 seconds). */
export async function snapshots(symbols: string[]): Promise<Snapshot[]> {
  const fields = ["regularMarketPrice", "regularMarketChangePercent", "regularMarketVolume", "averageDailyVolume10Day", "regularMarketOpen", "regularMarketPreviousClose", "regularMarketDayHigh", "regularMarketDayLow"];
  const out: Snapshot[] = [];
  for (let i = 0; i < symbols.length; i += 200) {
    const batch = () => yf.quote(symbols.slice(i, i + 200), { fields }, { validateResult: false });
    // Yahoo sometimes refuses a batch: wait and try twice more before giving up on those 200 stocks.
    const r = await batch().catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(batch)).catch(() => new Promise((ok) => setTimeout(ok, 4000)).then(batch))
      .catch((e) => { console.error(`[paper-desk] market snapshot: ${Math.min(200, symbols.length - i)} stocks missing:`, e instanceof Error ? e.message.slice(0, 120) : e); return []; });
    for (const q of (Array.isArray(r) ? r : [r]) as Record<string, number | string | undefined>[]) {
      const n = (k: string) => (typeof q[k] === "number" ? (q[k] as number) : 0);
      if (!n("regularMarketPrice")) continue;
      out.push({ symbol: String(q.symbol), price: n("regularMarketPrice"), changePct: n("regularMarketChangePercent"), volume: n("regularMarketVolume"), avgVolume: n("averageDailyVolume10Day"), open: n("regularMarketOpen"), prevClose: n("regularMarketPreviousClose"), dayHigh: n("regularMarketDayHigh"), dayLow: n("regularMarketDayLow") });
    }
  }
  return out;
}

const pct = (v?: number | null, d = 1) => (v == null ? null : `${(v * 100).toFixed(d)}%`);
const crore = (v?: number | null) => (v == null ? null : `₹${Math.round(v / 1e7).toLocaleString("en-IN")} Cr`);

export interface Fundamentals {
  name: string;
  sector: string;
  industry: string;
  rows: MetricRow[];
  nextEarnings: string | null;
  exDividend: string | null;
  raw: Record<string, number | string | null>;
}

export async function fundamentals(symbol: string): Promise<Fundamentals> {
  const r = await yf.quoteSummary(symbol, {
    modules: ["price", "summaryDetail", "defaultKeyStatistics", "financialData", "calendarEvents", "majorHoldersBreakdown", "assetProfile"],
  });
  const sd = r.summaryDetail, ks = r.defaultKeyStatistics, fd = r.financialData, mh = r.majorHoldersBreakdown;
  const pe = sd?.trailingPE ?? null, pb = ks?.priceToBook ?? null, roe = fd?.returnOnEquity ?? null;
  const de = fd?.debtToEquity != null ? fd.debtToEquity / 100 : null;
  const rg = fd?.revenueGrowth ?? null, eg = fd?.earningsGrowth ?? null, pm = fd?.profitMargins ?? null;
  const rows: MetricRow[] = [];
  const add = (label: string, value: string | null, signal: string, note?: string) => value != null && rows.push({ label, value, signal, note });
  add("Market cap", crore(sd?.marketCap), "Neutral");
  add("P/E (trailing)", pe?.toFixed(1) ?? null, pe == null ? "Neutral" : pe < 0 ? "Poor" : pe > 60 ? "Caution" : "Neutral", "Compare with the industry P/E below");
  add("Price / book", pb?.toFixed(2) ?? null, pb != null && pb > 8 ? "Caution" : "Neutral");
  add("Return on equity", pct(roe), roe == null ? "Neutral" : roe >= 0.15 ? "Good" : roe < 0.08 ? "Poor" : "Neutral");
  add("Debt / equity", de?.toFixed(2) ?? null, de == null ? "Neutral" : de < 0.5 ? "Good" : de > 1.5 ? "Poor" : "Neutral");
  add("Revenue growth (YoY)", pct(rg), rg == null ? "Neutral" : rg >= 0.12 ? "Good" : rg < 0 ? "Poor" : "Neutral");
  add("Earnings growth (YoY)", pct(eg), eg == null ? "Neutral" : eg >= 0.15 ? "Good" : eg < 0 ? "Poor" : "Neutral");
  add("Profit margin", pct(pm), pm == null ? "Neutral" : pm >= 0.12 ? "Good" : pm < 0.03 ? "Poor" : "Neutral");
  add("Dividend yield", pct(sd?.dividendYield, 2), "Neutral");
  add("Insider / promoter held", pct(mh?.insidersPercentHeld), "Neutral", "Yahoo's figure; promoter data in money flow is from filings");
  const earn = r.calendarEvents?.earnings?.earningsDate?.[0];
  const exd = r.calendarEvents?.exDividendDate;
  return {
    name: r.price?.longName ?? r.price?.shortName ?? symbol,
    sector: r.assetProfile?.sector ?? "",
    industry: r.assetProfile?.industry ?? "",
    rows,
    nextEarnings: earn ? istDay(new Date(earn)) : null,
    exDividend: exd ? istDay(new Date(exd)) : null,
    raw: { pe, pb, roe, debtToEquity: de, revenueGrowth: rg, earningsGrowth: eg, profitMargin: pm, marketCap: sd?.marketCap ?? null },
  };
}
