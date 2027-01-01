"use client";
import { useEffect, useState } from "react";
import { Pill, Spinner, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { ARMS, PASS_TEXT, type ScoreCard } from "@/lib/deskScore";
import { fmt, rupees, tone } from "@/lib/format";
import type { RecordedPick } from "@/lib/types";

interface Data { date: string | null; picks: RecordedPick[]; score: ScoreCard }

const state = (p: RecordedPick) =>
  p.status === "waiting" ? `Waiting for ₹${fmt(p.entry)}` : p.status === "unfilled" ? "Price never reached the entry" : p.status === "open" ? `Running, last ₹${fmt(p.last)}` : `${p.exitReason} at ₹${fmt(p.exit)}`;
const signed = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`);

/** What the record-only desk picked, and whether the AI or the written rule is beating a random stock. */
export default function DeskRecordPanel({ stamp }: { stamp: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const load = () => { api<Data>("/api/intraday/record").then((x) => { setD(x); setErr(""); }).catch((e) => setErr((e as Error).message)); };
    load();
    const t = setInterval(load, 2 * 60e3);
    return () => clearInterval(t);
  }, [stamp]);
  if (!d) return <p className="meta">{err ? <span className="err">{err}</span> : <><Spinner />Loading recorded picks…</>}</p>;
  const picks = [...d.picks].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <>
      <p className="sub" style={{ marginTop: 14 }}>Recorded picks{d.date ? `, ${niceDate(d.date)}` : ""} <span className="meta">followed on real prices, never traded</span></p>
      {picks.length ? (
        <div className="tblwrap" style={{ maxHeight: 360, overflowY: "auto" }}><table>
          <thead><tr><th>Time</th><th>Picked by</th><th>Stock</th><th className="v">Entry</th><th className="v">Stop / target</th><th>Now</th><th className="v">Would have made</th></tr></thead>
          <tbody>{picks.map((p) => (
            <tr key={p.id}>
              <td>{p.at.slice(11)}</td><td>{ARMS[p.arm]}</td>
              <td><b>{p.ticker}</b> <Pill>{p.side}</Pill><span className="meta"> {p.qty} sh</span>{p.arm === "ai" && <div className="note">{p.why}</div>}</td>
              <td className="v">{fmt(p.fill ?? p.entry)}</td><td className="v">{fmt(p.stop)} / {fmt(p.target)}</td>
              <td>{state(p)}</td><td className={`v ${tone(p.net)}`}>{p.net == null ? "—" : rupees(p.net)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="empty">No picks recorded yet. Picks are saved only while the market has a clear direction.</p>}

      <p className="sub" style={{ marginTop: 14 }}>Is anything better than luck?</p>
      <div className="tblwrap"><table>
        <thead><tr><th>Picked by</th><th className="v">Finished</th><th className="v">Made money</th><th className="v">Average result</th><th className="v">Likely range</th><th className="v">Total</th></tr></thead>
        <tbody>{d.score.arms.map((a) => (
          <tr key={a.arm}><td>{ARMS[a.arm]}</td><td className="v">{a.n}</td><td className="v">{a.n ? a.wins : "—"}</td>
            <td className={`v ${tone(a.avgR)}`}>{signed(a.avgR)}{a.avgR != null && "R"}</td><td className="v">{a.low == null ? "after 10 days" : `${signed(a.low)} to ${signed(a.high)}`}</td>
            <td className={`v ${tone(a.n ? a.net : null)}`}>{a.n ? rupees(a.net) : "—"}</td></tr>
        ))}</tbody>
      </table></div>
      <p style={{ margin: "8px 0 0" }}><b>{d.score.verdict}</b></p>
      <p className="note">R is the result divided by the amount risked (about ₹500). Results include charges and a slightly worse price than shown (0.05% each way). To pass: {PASS_TEXT} This was fixed on 1 Jan 2027, before the first pick. Passing would not switch trading back on by itself.</p>
    </>
  );
}
