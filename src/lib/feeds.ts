import "server-only";
import { addDays, todayIST } from "./dates";
import { fundamentals } from "./market";
import type { FeedItem, QuarterRow } from "./types";

/**
 * Free public sources, no keys:
 * - BSE India public API: forthcoming results board meetings, and corporate actions (dividends, bonus, splits)
 * - News RSS: Moneycontrol, Economic Times, Mint, BusinessLine, CNBC-TV18, NDTV Profit, Business Standard and Google News
 * - Yahoo Finance results-date estimates, as a fallback for watchlist stocks BSE doesn't list yet
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
const BSE = { "User-Agent": UA, Accept: "application/json", Referer: "https://www.bseindia.com/", Origin: "https://www.bseindia.com" };

const cache = new Map<string, { at: number; value: Promise<unknown> }>();
/** Callers asking at the same time share one download; a failed one isn't kept. */
function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ttlMs) return c.value as Promise<T>;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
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
export type NewsTopic = "India" | "Companies" | "World" | "Economy";
export interface NewsItem { title: string; url: string; source: string; time: string | null; topic?: NewsTopic }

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
    const r = await fetch(u, { headers: BSE, cache: "no-store" }).catch(() => { throw new Error("BSE's list of dividends and splits isn't answering properly right now"); });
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
  const r = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(7000) })
    .catch((e) => { throw new Error(`${source}: ${(e as Error).name === "TimeoutError" ? "too slow to answer" : "couldn't connect"}`); });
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

const google = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;

/**
 * Market news sources. Moneycontrol's own RSS files still answer but stopped updating in April 2024
 * (found 31 Dec 2026), and Business Standard blocks apps, so both come through Google News.
 */
const FEEDS: { source: string; topic: NewsTopic; url: string; limit: number }[] = [
  { source: "Moneycontrol", topic: "India", url: google("site:moneycontrol.com (stocks OR shares OR Nifty OR results) when:1d"), limit: 40 },
  { source: "Economic Times", topic: "India", url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", limit: 40 },
  { source: "Google News", topic: "India", url: google("Sensex OR Nifty when:1d"), limit: 25 },
  { source: "Mint", topic: "India", url: "https://www.livemint.com/rss/markets", limit: 35 },
  { source: "BusinessLine", topic: "India", url: "https://www.thehindubusinessline.com/markets/feeder/default.rss", limit: 40 },
  { source: "CNBC-TV18", topic: "India", url: "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml", limit: 40 },
  { source: "NDTV Profit", topic: "India", url: google("site:ndtvprofit.com (stocks OR shares OR Nifty) when:1d"), limit: 25 },
  { source: "Business Standard", topic: "Companies", url: google("site:business-standard.com (shares OR stock OR order OR results) when:1d"), limit: 40 },
  { source: "Mint", topic: "Companies", url: "https://www.livemint.com/rss/companies", limit: 25 },
  { source: "Google News", topic: "Companies", url: google('("stocks to watch" OR "stocks in news" OR "stocks in focus") when:1d'), limit: 25 },
  { source: "Google News", topic: "World", url: google('("Wall Street" OR "Dow Jones" OR Nasdaq OR "GIFT Nifty" OR "Asian markets") when:1d'), limit: 30 },
  { source: "Google News", topic: "Economy", url: google('(RBI OR rupee OR "crude oil" OR FII OR "Federal Reserve") India markets when:1d'), limit: 30 },
];
/** Quote pages, forums, long-range forecasts and show business: never market news. */
const JUNK = /\bforum\b|major holders|stock price, news|price & chart|live nse:|financials: income|elliott wave|interactive stock chart|valuation measures|ipo 1970|read all news|expense ratio|\bby 20[3-9]\d\b|bollywood|box office|\bactor\b|\bactress\b|romantic|announces engagement|horoscope|cricket(er)?\b/i;
/** The world search also returns articles about single US stocks; keep the ones about whole markets. */
const WORLD = /wall st|\bdow\b|nasdaq|s&p|futures|asia|europe|ftse|nikkei|hang seng|gift nifty|\bfed\b|treasur|\boil\b|crude|global|us (stocks|markets)|indian (shares|stocks|markets)/i;
const STALE_MS = 4 * 864e5; // longer than a holiday weekend
const titleKey = (n: NewsItem) => n.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 50);
function unique(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items.filter((n) => { const k = titleKey(n); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Each source's last good answer, used when it fails or is slow. Old headlines still drop out by their own date. */
const lastGood = new Map<string, NewsItem[]>();

/** Market news from every source above, newest first. A source that fails or has stopped updating is named in `errors`. */
export function marketNews(): Promise<{ items: NewsItem[]; errors: string[] }> {
  return cached("market-news", 10 * 60e3, async () => {
    const res = await Promise.allSettled(FEEDS.map((f) => rss(f.url, f.source, f.limit).then(
      (l) => { lastGood.set(f.url, l); return l; },
      (e) => { const old = lastGood.get(f.url); if (old) return old; throw e; },
    )));
    const cutoff = new Date(Date.now() - 2 * 864e5).toISOString(), stale = new Date(Date.now() - STALE_MS).toISOString();
    const errors: string[] = [];
    const items = res.flatMap((r, i) => {
      const f = FEEDS[i];
      if (r.status === "rejected") { errors.push(`${f.source} (${f.topic}) news isn't available right now: ${(r.reason as Error).message}`); return []; }
      const newest = r.value.reduce((m, n) => (n.time && n.time > m ? n.time : m), "");
      if (newest < stale) errors.push(`${f.source} (${f.topic}) news has ${newest ? `had nothing new since ${newest.slice(0, 10)}` : "no dated headlines"}, so it isn't used.`);
      return r.value.filter((n) => n.time && n.time >= cutoff && !JUNK.test(n.title) && (f.topic !== "World" || WORLD.test(n.title))).map((n) => ({ ...n, topic: f.topic }));
    });
    return { items: unique(items.sort((a, b) => b.time!.localeCompare(a.time!))).slice(0, 200), errors };
  });
}

/** `n` headlines taken in turn from each topic, so one busy subject can't crowd out the rest. */
export function balanced(items: NewsItem[], n: number): NewsItem[] {
  const by = new Map<string, NewsItem[]>();
  for (const x of items) by.set(x.topic ?? "", [...(by.get(x.topic ?? "") ?? []), x]);
  const out: NewsItem[] = [];
  for (let i = 0; out.length < Math.min(n, items.length); i++) for (const l of by.values()) if (l[i] && out.length < n) out.push(l[i]);
  return out;
}

/** Headlines naming one stock, from Google News and the market feeds, the last 3 days unless told otherwise. */
export function stockNews(ticker: string, name: string, days = 3, limit = 8): Promise<NewsItem[]> {
  const short = name.replace(/\b(Limited|Ltd\.?|Ventures|Industries|India)\b/gi, "").trim();
  const q = encodeURIComponent(`("${short}" OR "${ticker}") (share OR stock OR shares) when:${days}d`);
  const first = short.split(/\s+/)[0].toLowerCase();
  return cached(`news-${ticker}-${days}`, 15 * 60e3, async () => {
    const [found, market] = await Promise.all([
      // If Google is slow, the market feeds may still have the story.
      rss(`https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`, "Google News", 60).catch((e: Error) => e),
      marketNews().then((r) => r.items).catch(() => []),
    ]);
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const fromMarket = market.filter((n) => n.time! >= since);
    if (found instanceof Error && !fromMarket.length) throw found;
    return unique([...(found instanceof Error ? [] : found), ...fromMarket])
      // The headline must name the company, and the company's own blog or marketing pages don't count as news.
      .filter((n) => {
        if (JUNK.test(n.title)) return false;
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
