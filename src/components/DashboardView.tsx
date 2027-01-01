"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import IntradayPanel from "@/components/IntradayPanel";
import LiveChartPanel from "@/components/LiveChartPanel";
import MorningNotePanel from "@/components/MorningNotePanel";
import { Spinner, Tile, api } from "@/components/ui";
import { addDays, niceDate, todayIST } from "@/lib/dates";
import { httpsOnly } from "@/lib/format";
import type { CorpAction, NewsItem, ResultEvent } from "@/lib/feeds";

interface Data {
  fetchedAt: string;
  tickers: string[];
  myResults: ResultEvent[];
  allResults: ResultEvent[];
  myActions: CorpAction[];
  actions: CorpAction[];
  marketNews: NewsItem[];
  stockNews: Record<string, NewsItem[]>;
  errors: string[];
}

const ago = (iso: string | null) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};

function daysAway(date: string) {
  const d = Math.round((Date.parse(date) - Date.parse(todayIST())) / 864e5);
  return d === 0 ? "Today" : d === 1 ? "Tomorrow" : `In ${d} days`;
}

function News({ items }: { items: NewsItem[] }) {
  if (!items.length) return <p className="meta">No headlines in the last few days.</p>;
  return (
    <ul className="pts" style={{ listStyle: "none", paddingLeft: 0 }}>
      {items.map((n) => (
        <li key={n.url}>
          {httpsOnly(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{n.title}</a> : n.title}
          <div className="note">{n.source}{n.time ? ` · ${ago(n.time)}` : ""}</div>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardView() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [topic, setTopic] = useState<"All" | NonNullable<NewsItem["topic"]>>("All");

  const load = useCallback(() => {
    return api<Data>("/api/dashboard").then((x) => { setD(x); setErr(""); }).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10 * 60e3);
    return () => clearInterval(t);
  }, [load]);

  if (!d) return <p className="status">{err ? <span className="err">{err}</span> : <><Spinner />Loading results calendar and news…</>}</p>;

  const week = addDays(todayIST(), 7);
  const mineThisWeek = d.myResults.filter((r) => r.date <= week);
  const q = filter.trim().toUpperCase();
  const all = d.allResults.filter((r) => !q || r.symbol.includes(q) || r.name.toUpperCase().includes(q));

  return (
    <div className="view">
      <div className="row">
        <button type="button" onClick={() => { setBusy(true); load(); }} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</button>
        <span className="meta">
          Updated {new Date(d.fetchedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })} IST · refreshes every 10 minutes
        </span>
      </div>
      {d.errors.length > 0 && <div className="banner">Some sources didn&apos;t respond: {d.errors.join("; ")}. Everything else is shown.</div>}

      <MorningNotePanel />

      <LiveChartPanel />
      <IntradayPanel />

      <div className="tiles">
        <Tile k="Your stocks reporting this week" n={mineThisWeek.length} />
        <Tile k="Results meetings, next 14 days" n={d.allResults.length} />
        <Tile k="Ex-dates for your stocks, 30 days" n={d.myActions.length} />
        <Tile k="Stocks tracked" n={d.tickers.length} />
      </div>

      <section className="grid2">
        <div className="panel">
          <h2>Upcoming results: your stocks</h2>
          {d.myResults.length ? (
            <div className="tblwrap"><table>
              <thead><tr><th>Date</th><th>Stock</th><th>Source</th><th /></tr></thead>
              <tbody>{d.myResults.map((r) => (
                <tr key={r.symbol}>
                  <td style={{ whiteSpace: "nowrap" }}><b>{niceDate(r.date)}</b><div className="note">{daysAway(r.date)}</div></td>
                  <td><b>{r.symbol}</b><div className="note">{r.name}</div></td>
                  <td><span className={`pill ${r.source === "BSE" ? "p-bull" : "p-caution"}`}>{r.source === "BSE" ? "Announced" : "Estimate"}</span></td>
                  <td><Link href={`/?q=${encodeURIComponent(r.symbol)}&h=1-3m`}><button type="button" className="mini">Analyse</button></Link></td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="empty">No results dates found for your watchlist or open trades yet.</p>}
          <p className="note">&quot;Announced&quot; means the company has told the exchange about a board meeting for results. &quot;Estimate&quot; is Yahoo Finance&apos;s guess.</p>
          {d.myActions.length > 0 && (
            <>
              <p className="sub" style={{ marginTop: 12 }}>Dividends, bonuses and splits</p>
              <ul className="pts">{d.myActions.map((a) => <li key={a.symbol + a.exDate}><b>{a.symbol}</b> {a.purpose} · ex-date {niceDate(a.exDate)}</li>)}</ul>
            </>
          )}
        </div>

        <div className="panel">
          <h2>Market news <span className="meta">{d.marketNews.length} headlines, last 2 days</span></h2>
          <div className="row" role="group" aria-label="News topic" style={{ marginBottom: 8 }}>
            {(["All", "India", "Companies", "World", "Economy"] as const).map((t) => <button key={t} type="button" className="mini" aria-pressed={topic === t} style={topic === t ? { fontWeight: 700 } : undefined} onClick={() => setTopic(t)}>{t}</button>)}
          </div>
          <div style={{ maxHeight: 520, overflowY: "auto" }}><News items={d.marketNews.filter((n) => topic === "All" || n.topic === topic)} /></div>
        </div>
      </section>

      <section className="panel">
        <h2>News for your stocks <span className="meta">last 3 days</span></h2>
        {d.tickers.length ? (
          <div className="buckets">
            {d.tickers.map((t) => (
              <div className="bucket" key={t}>
                <h3>{t}<span className="meta">{d.stockNews[t]?.length ?? 0}</span></h3>
                <News items={d.stockNews[t] ?? []} />
              </div>
            ))}
          </div>
        ) : <p className="empty">Add stocks to your watchlist on the <Link href="/prep">Sunday prep</Link> tab.</p>}
      </section>

      <section className="grid2">
        <div className="panel">
          <h2>All results meetings, next 14 days <span className="meta">BSE</span></h2>
          <input id="resFilter" type="text" placeholder="Filter by symbol or name" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter results" style={{ width: "100%", marginBottom: 8 }} />
          <div className="tblwrap" style={{ maxHeight: 420, overflowY: "auto" }}><table>
            <tbody>{all.map((r) => (
              <tr key={r.symbol + r.date}>
                <td style={{ whiteSpace: "nowrap" }}>{niceDate(r.date)}</td>
                <td><b>{r.symbol}</b><div className="note">{r.name}</div></td>
                <td><Link href={`/?q=${encodeURIComponent(r.symbol)}&h=1-3m`}><button type="button" className="mini">Analyse</button></Link></td>
              </tr>
            ))}</tbody>
          </table></div>
          {!all.length && <p className="empty">No results meetings match.</p>}
        </div>
        <div className="panel">
          <h2>Corporate actions, next 30 days <span className="meta">BSE</span></h2>
          {d.actions.length ? (
            <div className="tblwrap" style={{ maxHeight: 470, overflowY: "auto" }}><table>
              <tbody>{d.actions.map((a) => (
                <tr key={a.symbol + a.exDate + a.purpose}>
                  <td style={{ whiteSpace: "nowrap" }}>{niceDate(a.exDate)}</td>
                  <td><b>{a.symbol}</b><div className="note">{a.name}</div></td>
                  <td>{a.purpose}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="empty">No corporate actions listed.</p>}
        </div>
      </section>
      <p className="note">
        Sources: BSE India public results calendar and corporate actions; news from Moneycontrol, Economic Times, Mint, BusinessLine, CNBC-TV18, NDTV Profit, Business Standard and Google News; Yahoo Finance results estimates.
        All free, no keys. Headlines link to the original publishers.
      </p>
    </div>
  );
}
