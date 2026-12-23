import "server-only";
import YahooFinance from "yahoo-finance2";
import type { Candle, MetricRow } from "./types";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const DAY = 864e5;
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Daily candles, oldest first. */
export async function history(symbol: string, days = 420): Promise<Candle[]> {
  const c = await yf.chart(symbol, { period1: new Date(Date.now() - days * DAY), interval: "1d" });
  return c.quotes
    .filter((q) => q.open != null && q.high != null && q.low != null && q.close != null)
    .map((q) => ({ date: istDay(q.date), open: q.open!, high: q.high!, low: q.low!, close: q.close!, volume: q.volume ?? 0 }));
}

const istStamp = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");

/**
 * 5-minute candles from Yahoo (free, close to live), oldest first, IST date and time.
 * Yahoo keeps about 60 days of 5-minute data. Only bars inside the 9:15–15:30 session are kept.
 */
export async function intradayBars(symbol: string, days = 5): Promise<Candle[]> {
  const c = await yf.chart(symbol, { period1: new Date(Date.now() - Math.min(days, 59) * DAY), interval: "5m" });
  return c.quotes
    .filter((q) => q.open != null && q.high != null && q.low != null && q.close != null)
    .map((q) => { const s = istStamp(q.date); return { date: s.slice(0, 10), time: s.slice(11), open: q.open!, high: q.high!, low: q.low!, close: q.close!, volume: q.volume ?? 0 }; })
    // Keep the 15:30 bar: Yahoo posts the official closing price there a few minutes after the close.
    .filter((b) => b.time >= "09:15" && b.time <= "15:30");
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
