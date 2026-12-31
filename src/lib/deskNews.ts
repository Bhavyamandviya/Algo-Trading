import "server-only";
import { addDays, isTradingDay } from "./dates";
import { balanced, corporateActions, marketNews, stockNews, upcomingResults, type NewsItem } from "./feeds";

/**
 * News for the intraday desk: headlines since the last market close, plus results and ex-dates due
 * today, for each shortlisted stock. A slow or failed source is left out, so news never holds up a scan.
 */
const WAIT_MS = 8000;
const soft = <T,>(p: Promise<T>, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), WAIT_MS))]);
/** Quote pages, price targets and forecasts are published every day and aren't news. */
const FILLER = /price target|target price|share price (today|live|history)|stock price, news|price prediction|stock price today|live updates|referral code|promo code|market cap\b/i;

/** The last close before `today` (3:30 PM IST), as an ISO time. */
export function lastClose(today: string): string {
  let d = addDays(today, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return `${d}T10:00:00.000Z`;
}
export const fresh = (items: NewsItem[], since: string, n: number) => items.filter((x) => x.time && x.time >= since && !FILLER.test(x.title)).slice(0, n);

export async function deskNews(stocks: { ticker: string; name: string }[], today: string): Promise<{ market: string[]; byStock: Map<string, string[]> }> {
  const since = lastClose(today);
  const [market, results, actions, news] = await Promise.all([
    soft(marketNews().then((r) => balanced(fresh(r.items, since, 200), 16).map((n) => `${n.topic}: ${n.title}`)), []),
    soft(upcomingResults(), []),
    soft(corporateActions(30), []),
    Promise.all(stocks.map((s) => soft(stockNews(s.ticker, s.name || s.ticker, 5, 20).then((l) => fresh(l, since, 3)), [] as NewsItem[]))),
  ]);
  const ist = (t: string) => new Date(Date.parse(t) + 198e5).toISOString().slice(5, 16).replace("T", " ");
  return {
    market,
    byStock: new Map(stocks.map((s, i) => [s.ticker, [
      ...results.filter((r) => r.symbol === s.ticker && r.date === today).map(() => "Quarterly results due today (BSE)"),
      ...actions.filter((a) => a.symbol === s.ticker && a.exDate === today).map((a) => `Ex-date today: ${a.purpose} (BSE)`),
      ...news[i].map((n) => `${n.title} (${n.source}, ${ist(n.time!)})`),
    ]])),
  };
}
