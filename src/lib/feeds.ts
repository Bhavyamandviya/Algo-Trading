import "server-only";
import { addDays, todayIST } from "./dates";
import { fundamentals } from "./market";
import type { FeedItem, QuarterRow } from "./types";

/**
 * Free public sources, no keys:
 * - BSE India public API: forthcoming results board meetings, and corporate actions (dividends, bonus, splits)
 * - Google News RSS (per stock), Economic Times Markets RSS, Moneycontrol market reports RSS
 * - Yahoo Finance results-date estimates, as a fallback for watchlist stocks BSE doesn't list yet
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
const BSE = { "User-Agent": UA, Accept: "application/json", Referer: "https://www.bseindia.com/", Origin: "https://www.bseindia.com" };

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ttlMs) return c.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

const MON: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
/** "23 Dec 2026" → "2026-12-23" */
const bseDate = (s: string) => {
  const m = s?.match(/(\d{1,2}) (\w{3}) (\d{4})/);
  return m && MON[m[2]] ? `${m[3]}-${MON[m[2]]}-${m[1].padStart(2, "0")}` : null;
};

export interface ResultEvent { symbol: string; name: string; date: string; source: "BSE" | "Yahoo estimate"; url?: string }
export interface CorpAction { symbol: string; name: string; exDate: string; purpose: string }
export interface NewsItem { title: string; url: string; source: string; time: string | null }

/** Every company with a results board meeting announced on BSE. */
export function upcomingResults(): Promise<ResultEvent[]> {
  return cached("bse-results", 30 * 60e3, async () => {
    const r = await fetch("https://api.bseindia.com/BseIndiaAPI/api/Corpforthresults/w", { headers: BSE, cache: "no-store" });
    if (!r.ok) throw new Error(`BSE results calendar: HTTP ${r.status}`);
    const rows = (await r.json()) as { short_name: string; Long_Name: string; meeting_date: string; URL?: string }[];
    return rows
      .map((x) => ({ symbol: x.short_name?.trim(), name: x.Long_Name?.trim(), date: bseDate(x.meeting_date) ?? "", source: "BSE" as const, url: x.URL?.startsWith("https://") ? x.URL : undefined }))
      .filter((x) => x.symbol && x.date && x.date >= todayIST())
      .sort((a, b) => a.date.localeCompare(b.date));
  });
}

/** Dividends, bonuses, splits and other corporate actions with ex-dates in the next `days` days. */
export function corporateActions(days = 30): Promise<CorpAction[]> {
  return cached(`bse-ca-${days}`, 30 * 60e3, async () => {
    const f = todayIST().replace(/-/g, ""), t = addDays(todayIST(), days).replace(/-/g, "");
    const u = `https://api.bseindia.com/BseIndiaAPI/api/DefaultData/w?Fdate=${f}&Purposecode=&TDate=${t}&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S`;
    const r = await fetch(u, { headers: BSE, cache: "no-store" });
    if (!r.ok) throw new Error(`BSE corporate actions: HTTP ${r.status}`);
    const rows = (await r.json()) as { short_name: string; long_name: string; exdate: string; Purpose: string }[];
    return rows
      .map((x) => ({ symbol: x.short_name?.trim(), name: x.long_name?.trim(), exDate: /^\d{8}$/.test(x.exdate) ? `${x.exdate.slice(0, 4)}-${x.exdate.slice(4, 6)}-${x.exdate.slice(6)}` : "", purpose: x.Purpose?.trim() }))
      .filter((x) => x.symbol && x.exDate)
      .sort((a, b) => a.exDate.localeCompare(b.exDate));
  });
}

/** Results dates for your stocks: BSE where announced, otherwise Yahoo's estimate. */
export async function resultsFor(tickers: string[]): Promise<{ events: ResultEvent[]; error?: string }> {
  let bse: ResultEvent[] = [], error: string | undefined;
  try { bse = await upcomingResults(); } catch (e) { error = (e as Error).message; }
  const events = await Promise.all(tickers.map(async (t): Promise<ResultEvent | null> => {
    const hit = bse.find((x) => x.symbol === t);
    if (hit) return hit;
    try {
      const f = await cached(`yf-${t}`, 6 * 3600e3, () => fundamentals(`${t}.NS`));
      return f.nextEarnings && f.nextEarnings >= todayIST() ? { symbol: t, name: f.name, date: f.nextEarnings, source: "Yahoo estimate" } : null;
    } catch { return null; }
  }));
  return { events: events.filter((x): x is ResultEvent => !!x).sort((a, b) => a.date.localeCompare(b.date)), error };
}

const decode = (s: string) => s
  .replace(/<!\[CDATA\[|\]\]>/g, "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;|#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/<[^>]+>/g, "").trim();

async function rss(url: string, source: string, limit: number): Promise<NewsItem[]> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
  if (!r.ok) throw new Error(`${source}: HTTP ${r.status}`);
  const xml = await r.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, limit).map(([, it]) => {
    const tag = (n: string) => decode(it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] ?? "");
    const pub = tag("pubDate");
    const src = tag("source");
    let title = tag("title");
    if (src && title.endsWith(` - ${src}`)) title = title.slice(0, -(src.length + 3));
    return { title, url: tag("link"), source: src || source, time: pub && !isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : null };
  }).filter((n) => n.title && n.url.startsWith("http"));
}

/** Today's market news from Economic Times and Moneycontrol, newest first. */
export function marketNews(): Promise<{ items: NewsItem[]; errors: string[] }> {
  return cached("market-news", 10 * 60e3, async () => {
    const feeds = [
      rss("https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", "Economic Times", 25),
      rss("https://www.moneycontrol.com/rss/marketreports.xml", "Moneycontrol", 10),
      rss("https://news.google.com/rss/search?q=Sensex%20OR%20Nifty%20when:1d&hl=en-IN&gl=IN&ceid=IN:en", "Google News", 15),
    ];
    const res = await Promise.allSettled(feeds);
    const cutoff = new Date(Date.now() - 2 * 864e5).toISOString();
    const items = res.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).filter((n) => !n.time || n.time >= cutoff);
    const seen = new Set<string>();
    return {
      items: items.filter((n) => { const k = n.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
        .sort((a, b) => (b.time ?? "").localeCompare(a.time ?? "")).slice(0, 40),
      errors: res.flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : [])),
    };
  });
}

/** Google News headlines for one stock, the last 3 days unless told otherwise. */
export function stockNews(ticker: string, name: string, days = 3, limit = 8): Promise<NewsItem[]> {
  const short = name.replace(/\b(Limited|Ltd\.?|Ventures|Industries|India)\b/gi, "").trim();
  const q = encodeURIComponent(`("${short}" OR "${ticker}") (share OR stock OR shares) when:${days}d`);
  const first = short.split(/\s+/)[0].toLowerCase();
  return cached(`news-${ticker}-${days}`, 15 * 60e3, async () => {
    const items = await rss(`https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`, "Google News", 60);
    return items
      // The headline must name the company, and the company's own blog or marketing pages don't count as news.
      .filter((n) => {
        const t = n.title.toLowerCase();
        // CUMMINSIND got headlines about the cricketer Pat Cummins and Cummins Inc. in the US (31 Dec 2026).
        if (/\((nyse|nasdaq|lse|asx|tsx)\b/.test(t)) return false;
        if (t.includes(ticker.toLowerCase()) || (short.includes(" ") && t.includes(short.toLowerCase()))) return true;
        return t.includes(first) && /\b(shares?|stocks?|nse|bse|sensex|nifty|crore|cr|rs\.?|ltd|limited|india|q[1-4]|ipo)\b|₹/.test(t);
      })
      .filter((n) => { const s = n.source.toLowerCase(); return !s.startsWith(first) && !s.startsWith(ticker.toLowerCase()); })
      .slice(0, limit);
  });
}

/** One dated list per stock: upcoming results and corporate actions, past results, and 30 days of news. */
export async function stockFeed(ticker: string, name: string, quarters: QuarterRow[] = []): Promise<FeedItem[]> {
  const [news, results, actions] = await Promise.all([
    stockNews(ticker, name, 30, 20).catch(() => []),
    resultsFor([ticker]).then((r) => r.events).catch(() => []),
    corporateActions(60).catch(() => []),
  ]);
  const cr = (v: number | null) => (v == null ? "?" : `₹${v.toLocaleString("en-IN")} Cr`);
  const yoy = (v: number | null) => (v == null ? "" : ` (${v >= 0 ? "+" : ""}${v.toFixed(0)}% vs a year ago)`);
  const items: FeedItem[] = [
    ...results.map((r) => ({ kind: "Results" as const, date: r.date, title: r.source === "BSE" ? "Results board meeting" : "Results expected (Yahoo estimate)", url: r.url, source: r.source, upcoming: true })),
    ...actions.filter((x) => x.symbol === ticker).map((x) => ({ kind: "Corporate action" as const, date: x.exDate, title: `${x.purpose} (ex-date)`, source: "BSE", upcoming: true })),
    ...news.map((n) => ({ kind: "News" as const, date: n.time?.slice(0, 10) ?? "", title: n.title, url: n.url, source: n.source })),
    ...quarters.map((x) => ({ kind: "Results" as const, date: x.period, title: `Quarter ended: sales ${cr(x.revenueCr)}${yoy(x.revenueYoY)}, profit ${cr(x.profitCr)}${yoy(x.profitYoY)}`, source: "Yahoo Finance" })),
  ];
  return items.sort((a, b) => Number(!!b.upcoming) - Number(!!a.upcoming) || (a.upcoming ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
}
