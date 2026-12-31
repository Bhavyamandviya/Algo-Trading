"use client";
import { useCallback, useEffect, useState } from "react";
import { Points, Spinner, api } from "@/components/ui";
import { niceDate, todayIST } from "@/lib/dates";
import { httpsOnly } from "@/lib/format";
import type { MarketView } from "@/lib/marketRules";
import type { MorningNote, TradeCheck } from "@/lib/types";

const TONE: Record<TradeCheck["verdict"], string> = { "Still valid": "p-bull", Weaker: "p-caution", Broken: "p-bear" };

function Links({ items }: { items: { title: string; url: string; source: string }[] }) {
  return <ul className="pts">{items.map((n) => <li key={n.url}>{httpsOnly(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{n.title}</a> : n.title} <span className="meta">{n.source}</span></li>)}</ul>;
}

/** The morning note: overnight markets, today's events, what to watch, and a check on each multi-day trade. */
export default function MorningNotePanel() {
  const [note, setNote] = useState<MorningNote | null | undefined>(undefined);
  const [view, setView] = useState<MarketView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<{ note: MorningNote | null; view: MarketView | null }>("/api/note").then((r) => { setNote(r.note); setView(r.view); }).catch((e) => { setErr((e as Error).message); setNote((n) => n ?? null); }), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60e3);
    return () => clearInterval(t);
  }, [load]);

  async function write() {
    setBusy(true); setErr("");
    try { setNote((await api<{ note: MorningNote }>("/api/note", { method: "POST" })).note); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const old = note && note.date !== todayIST();
  return (
    <section className="panel">
      <h2>Morning note {note && <span className="meta">{old ? `from ${niceDate(note.date)}` : "today"}, {note.ranAt.slice(11)} IST</span>}</h2>
      <div className="row" style={{ marginBottom: 10 }}>
        <button type="button" onClick={write} disabled={busy}>{note && !old ? "Update now" : "Write today's note"}</button>
        <span className={`meta ${err ? "err" : ""}`}>{busy ? <><Spinner />Reading prices and news. Up to a minute…</> : err}</span>
      </div>
      {view && (
        <div style={{ marginBottom: 12 }}>
          <p style={{ margin: "0 0 4px" }}><b>Market view{view.date === todayIST() ? "" : ` from ${niceDate(view.date)}`}:</b> <span className={`pill ${view.score >= 2 ? "p-bull" : view.score <= -2 ? "p-bear" : "p-caution"}`}>{view.verdict}</span></p>
          <p className="note" style={{ marginTop: 0 }}>{view.parts.map((p) => `${p.label}: ${p.value} (${p.score > 0 ? "+1" : p.score < 0 ? "−1" : "0"})`).join(" · ")}. New multi-day buys need a total of +2 or more; this one is {view.score}.</p>
        </div>
      )}
      {note === undefined ? <p className="meta"><Spinner />Loading…</p> : !note ? <p className="empty">No note yet. It is written by itself between 8:00 and 9:12 AM on trading days, or press the button.</p> : (
        <>
          {note.error && <p className="note">{note.error}</p>}
          {note.topCall && <p style={{ margin: "0 0 8px" }}><b>{note.topCall}</b></p>}
          {note.points.length > 0 && <Points items={note.points} />}

          <p className="sub" style={{ marginTop: 14 }}>Your multi-day trades: is the reason still true?</p>
          {note.checks.length ? note.checks.map((c) => (
            <div key={c.tradeId} style={{ marginBottom: 12 }}>
              <p style={{ margin: "0 0 4px" }}><b>{c.ticker}</b> <span className={`pill ${TONE[c.verdict]}`}>{c.verdict}</span></p>
              <p className="note" style={{ marginTop: 0 }}>{c.facts.map((f) => `${f.label}: ${f.value}${f.note ? ` (${f.note})` : ""}`).join(" · ")}</p>
              {c.flags.length > 0 && <Points items={c.flags} />}
              {c.reasons.length > 0 && <><p className="note" style={{ marginBottom: 0 }}>AI&apos;s reading of your original reason:</p><Points items={c.reasons} /></>}
              {c.against && <p className="note"><b>Against it:</b> {c.against}</p>}
              {c.watch && <p className="note">What would change this: {c.watch}</p>}
              {c.news.length > 0 && <details><summary className="meta">News it read ({c.news.length})</summary><Links items={c.news} /></details>}
            </div>
          )) : <p className="empty">No multi-day trades open.</p>}

          {note.watch.length > 0 && <><p className="sub" style={{ marginTop: 14 }}>Worth watching</p><ul className="pts">{note.watch.map((w) => <li key={w.ticker}><b>{w.ticker}</b> {w.why}</li>)}</ul></>}
          {note.events.length > 0 && <><p className="sub" style={{ marginTop: 14 }}>Today&apos;s events</p><Points items={note.events} /></>}
          {note.markets.length > 0 && <><p className="sub" style={{ marginTop: 14 }}>Markets when this was written</p><p className="note" style={{ marginTop: 0 }}>{note.markets.map((m) => `${m.label} ${m.value}`).join(" · ")}</p></>}
          {note.headlines.length > 0 && <details><summary className="meta">Market headlines</summary><Links items={note.headlines} /></details>}
          <p className="note">Prices, events and flags are real data. The summary, reasons and watch list are written by AI ({note.by}) from that data and headlines only, so check them. A verdict describes the reason you bought, not whether the price will rise.</p>
        </>
      )}
    </section>
  );
}
