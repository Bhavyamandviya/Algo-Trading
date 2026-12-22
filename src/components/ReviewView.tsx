"use client";
import { useEffect, useState } from "react";
import LessonsPanel from "@/components/LessonsPanel";
import { Pill, Points, Spinner, Tile, api } from "@/components/ui";
import { addDays, dayInfo, mondayOf, niceDate, todayIST } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import { factorRows, weekStats } from "@/lib/stats";
import { pnl } from "@/lib/trades";
import type { Review, Trade } from "@/lib/types";
import { useClient } from "@/lib/useClient";

export default function ReviewView() {
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const thisWeek = useClient(() => mondayOf(todayIST()));
  const isSat = useClient(() => dayInfo().kind === "review");
  const [picked, setWeek] = useState<string | null>(null);
  const week = picked ?? thisWeek;
  const [lessonsKey, setLessonsKey] = useState(0);
  const [scope, setScope] = useState<"week" | "all">("week");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  useEffect(() => {
    Promise.all([api<Trade[]>("/api/trades"), api<Record<string, Review>>("/api/reviews")])
      .then(([t, r]) => { setTrades(t); setReviews(r); })
      .catch((e) => setMsg({ text: (e as Error).message, err: true }));
  }, []);

  if (!trades || !week) return <p className="status">{msg.text ? <span className="err">{msg.text}</span> : <><Spinner />Loading…</>}</p>;

  const wk: string = week;
  const ws = weekStats(trades, wk);
  const fr = factorRows(scope === "all" ? trades : ws.closed);
  const rv = reviews[week];

  async function generate() {
    setBusy(true);
    setMsg({ text: "Claude is reviewing the week and checking how the market moved. About a minute…" });
    try {
      const r = await api<Review>("/api/reviews/generate", { method: "POST", json: { week: wk } });
      setReviews({ ...reviews, [wk]: r });
      setLessonsKey((k) => k + 1);
      setMsg({ text: "Review saved." });
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="view">
      <div className="weeknav">
        <button type="button" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>‹</button>
        <b>Week of {niceDate(week)} – {niceDate(addDays(week, 4))}</b>
        <button type="button" aria-label="Next week" disabled={week >= (thisWeek ?? week)} onClick={() => setWeek(addDays(week, 7))}>›</button>
      </div>
      <div className="tiles">
        <Tile k="Trades taken" n={ws.taken} />
        <Tile k="Closed" n={ws.closed.length} />
        <Tile k="Win rate" n={ws.winRate != null ? `${ws.winRate}%` : "—"} />
        <Tile k="P&L" n={ws.closed.length ? rupees(ws.pl) : "—"} className={tone(ws.pl)} />
        <Tile k="Avg R" n={fmt(ws.avgR)} />
        <Tile k="Orders not filled" n={ws.unfilled.length} />
      </div>
      <section className="grid2">
        <div className="panel">
          <h2>What worked, by signal</h2>
          <div className="row" style={{ marginBottom: 8 }}>
            <select id="scope" aria-label="Period" value={scope} onChange={(e) => setScope(e.target.value as "week" | "all")}>
              <option value="week">This week</option><option value="all">All time</option>
            </select>
          </div>
          {fr.some((r) => r.n) ? (
            <div className="tblwrap"><table>
              <thead><tr><th>Signal</th><th className="v">Trades</th><th className="v">Win rate</th><th className="v">P&amp;L</th></tr></thead>
              <tbody>{fr.filter((r) => r.n).map((r) => <tr key={r.label}><td>{r.label}</td><td className="v">{r.n}</td><td className="v">{r.rate}%</td><td className={`v ${tone(r.pl)}`}>{rupees(r.pl)}</td></tr>)}</tbody>
            </table></div>
          ) : <p className="empty">No closed trades in this period yet. Once stops or targets are hit, you&apos;ll see which signals won.</p>}
          <p className="note">A win is a closed trade with a profit. Compare win rates within each pair to see which signals deserve more weight.</p>
        </div>
        <div className="panel">
          <h2>This week&apos;s trades</h2>
          {ws.trades.length ? (
            <div className="tblwrap"><table><tbody>
              {ws.trades.map((t) => {
                const p = t.status === "closed" ? pnl(t, t.exit) : pnl(t, t.lastPrice);
                return (
                  <tr key={t.id}>
                    <td><b>{t.ticker}</b><div className="note">{t.thesis.slice(0, 160)}</div></td>
                    <td><Pill>{t.status === "closed" ? t.exitReason : "Open"}</Pill></td>
                    <td className={`v ${tone(p)}`}>{rupees(p)}{t.status === "open" && <div className="note">unrealised</div>}</td>
                  </tr>
                );
              })}
            </tbody></table></div>
          ) : <p className="empty">No trades taken or closed this week.</p>}
        </div>
      </section>
      <section className="panel">
        <h2>Weekly review</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          <button className="primary" type="button" onClick={generate} disabled={busy || !(ws.trades.length + ws.unfilled.length)}>{rv ? "Rewrite this week's review" : "Write this week's review"}</button>
          <span className={`meta ${msg.err ? "err" : ""}`}>{busy && <Spinner />}{msg.text}</span>
        </div>
        {rv ? (
          <>
            <div className="grid2">
              <div>
                <div className="meta">Grade for the week</div>
                <div className="grade">{rv.grade}</div>
                <p style={{ maxWidth: "70ch" }}>{rv.summary}</p>
                <p className="meta">Market: {rv.marketContext}</p>
              </div>
              <div>
                <p className="sub up">What went in our favour</p><Points items={rv.wentRight} />
                <p className="sub down" style={{ marginTop: 12 }}>What didn&apos;t</p><Points items={rv.wentWrong} />
              </div>
            </div>
            <div className="grid2" style={{ marginTop: 16 }}>
              <div><p className="sub">Lessons</p><Points items={rv.lessons} /></div>
              <div><p className="sub">Rules for next week</p><Points items={rv.nextWeekRules} /></div>
            </div>
            <p className="note" style={{ marginTop: 10 }}>Written {niceDate(rv.createdOn)}</p>
          </>
        ) : (
          <p className="empty">No review for this week yet. {isSat ? "It's Saturday, so press the button above." : "The review is meant for Saturday, but you can write one any time."}</p>
        )}
      </section>
      <LessonsPanel refreshKey={lessonsKey} />
    </div>
  );
}
