import { addDays, todayIST } from "@/lib/dates";
import { corporateActions, marketNews, resultsFor, stockNews, upcomingResults, type NewsItem } from "@/lib/feeds";
import { errMessage, ok } from "@/lib/http";
import { read } from "@/lib/store";

export const maxDuration = 60;

/** Everything the dashboard shows, from free public sources. Cached server-side for 10–30 minutes. */
export async function GET() {
  const db = await read();
  const active = db.trades.filter((t) => t.status === "open" || t.status === "pending").map((t) => t.ticker);
  const tickers = [...new Set([...db.settings.watchlist, ...active])];
  const names = new Map(db.trades.map((t) => [t.ticker, t.name]));
  const errors: string[] = [];
  const soft = async <T,>(p: Promise<T>, fallback: T) => { try { return await p; } catch (e) { errors.push(errMessage(e)); return fallback; } };

  const [mine, all, actions, market] = await Promise.all([
    resultsFor(tickers),
    soft(upcomingResults(), []),
    soft(corporateActions(30), []),
    soft(marketNews(), { items: [], errors: [] }),
  ]);
  if (mine.error) errors.push(mine.error);
  errors.push(...market.errors);

  const resultName = new Map(mine.events.map((e) => [e.symbol, e.name]));
  const perStock: Record<string, NewsItem[]> = {};
  await Promise.all(tickers.map(async (t) => {
    perStock[t] = await soft(stockNews(t, names.get(t) ?? resultName.get(t) ?? t), []);
  }));

  const horizon = addDays(todayIST(), 14);
  return ok({
    fetchedAt: new Date().toISOString(),
    tickers,
    myResults: mine.events,
    allResults: all.filter((r) => r.date <= horizon),
    myActions: actions.filter((a) => tickers.includes(a.symbol)),
    actions: actions.slice(0, 40),
    marketNews: market.items,
    stockNews: perStock,
    errors: [...new Set(errors)],
  });
}
