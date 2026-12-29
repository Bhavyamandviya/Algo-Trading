"use client";
import { useEffect, useState } from "react";
import { Spinner, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { fmt, tone } from "@/lib/format";
import type { CandleWatch } from "@/lib/types";

const ENOUGH = 100;
const R = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${fmt(v)}R`);
const mean = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);

/** One candlestick setup followed on new days, without trading it. */
export default function CandleWatchPanel() {
  const [w, setW] = useState<CandleWatch | null | undefined>(undefined);
  const [err, setErr] = useState("");
  useEffect(() => { api<{ watch: CandleWatch | null }>("/api/watch").then((r) => setW(r.watch)).catch((e) => { setErr((e as Error).message); setW(null); }); }, []);
  // Judge only setups whose 20 days are over: quick stops and targets would otherwise count before slow ones.
  const old = (w?.signals ?? []).filter((s) => s.full), avg = mean(old.map((s) => s.r)), extra = mean(old.flatMap((s) => (s.extra == null ? [] : [s.extra])));
  return (
    <section className="panel">
      <h2>Being tested, not traded <span className="meta">bullish candle setup</span></h2>
      <p style={{ margin: "0 0 10px", maxWidth: "80ch" }}>A bullish candle near the 60-day low on at least 1.3× normal volume, then a close above that candle&apos;s high the next day. Followed from that close: stop below the pattern, target 2× the risk, 20 trading days at most.</p>
      {w === undefined ? <p className="meta"><Spinner />Loading…</p> : err ? <p className="err">{err}</p> : !w ? <p className="empty">The first count appears after 4:35 PM on a trading day, once the final prices are saved on your computer.</p> : (
        <>
          <p style={{ margin: "0 0 8px" }}><b>{old.length} of {ENOUGH} finished{old.length ? `: average ${R(avg)} after charges, ${R(extra)} against any stock bought the same day` : ""}.</b> {old.length < ENOUGH ? "Too few to judge yet." : "Enough to review."}</p>
          {w.signals.length ? (
            <div className="tblwrap" style={{ maxHeight: 360, overflowY: "auto" }}><table>
              <thead><tr><th>Confirmed</th><th>Stock</th><th>Pattern</th><th className="v">From</th><th className="v">Stop / target</th><th>Now</th><th className="v">Days</th><th className="v">Result</th></tr></thead>
              <tbody>{w.signals.map((s) => <tr key={s.date + s.ticker}><td>{niceDate(s.date)}</td><td><b>{s.ticker}</b></td><td>{s.pattern}</td><td className="v">{fmt(s.entry)}</td><td className="v">{fmt(s.stop)} / {fmt(s.target)}</td><td>{s.status}</td><td className="v">{s.days}</td><td className={`v ${tone(s.r)}`}>{R(s.r)}</td></tr>)}</tbody>
            </table></div>
          ) : <p className="empty">No stock has shown this setup since {niceDate(w.from)}. Expect about 3 a week.</p>}
          <p className="note">Counting from {niceDate(w.from)}, prices to {niceDate(w.session)}, {w.stocks} stocks. In past prices this setup beat other stocks by about 0.12R, but it was the best of many tried, so part of that may be luck. 1R is the amount risked.</p>
        </>
      )}
    </section>
  );
}
