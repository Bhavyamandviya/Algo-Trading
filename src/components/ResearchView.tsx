"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import CandleWatchPanel from "@/components/CandleWatchPanel";
import { MetricTable, Pill, Points, Spinner, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import type { ResearchPick, ResearchRun, Settings, Trade } from "@/lib/types";

type P = ResearchPick & { qty: number };
interface Data { status: { running: boolean; step: string; error?: string }; auto: boolean; runs: (Omit<ResearchRun, "picks"> & { picks: P[] })[] }

function PickCard({ p, runId, onDone }: { p: P; runId: string; onDone: () => void }) {
  const [qty, setQty] = useState(p.qty >= 1 ? String(p.qty) : "");
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const q = Number(qty);
  async function order() {
    setBusy(true); setMsg({ text: "" });
    try {
      const t = await api<Trade>("/api/research", { method: "POST", json: { runId, ticker: p.ticker, qty: q } });
      setMsg({ text: t.status === "open" ? `Bought ${t.qty} at ₹${fmt(t.fillPrice)} on paper.` : `Paper order placed: buy ${t.qty} when price ${t.trigger === "above" ? "is at or above" : "falls to"} ₹${fmt(t.entry)}, until ${niceDate(t.expiresOn)}.` });
      onDone();
    } catch (e) { setMsg({ text: (e as Error).message, err: true }); } finally { setBusy(false); }
  }
  return (
    <section className="panel">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <p className="name">{p.ticker} <span className="meta">{p.name}{p.industry && ` · ${p.industry}`}</span></p>
        <Pill>{`${p.conviction} conviction`}</Pill>
      </div>
      <p style={{ margin: "4px 0 10px" }}><b>{p.setupName}</b> on {niceDate(p.firedOn)} · buy ₹{fmt(p.entry)} · stop ₹{fmt(p.stop)} <span className="down">({fmt((p.stop / p.entry - 1) * 100, 1)}%)</span> · target ₹{fmt(p.target)} <span className="up">(+{fmt((p.target / p.entry - 1) * 100, 1)}%)</span></p>
      <div className="grid2">
        <div><p className="sub">Why</p><Points items={p.why} /></div>
        <div><p className="sub">What could go wrong</p><Points items={p.risks} /></div>
      </div>
      <details style={{ margin: "12px 0" }}><summary>The figures behind it</summary><MetricTable rows={p.facts} /></details>
      <div className="row">
        {p.tradeId ? <Link href="/positions">Ordered. See it in Positions</Link> : <>
          <label className="meta">Shares <input type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 90 }} aria-label={`Shares of ${p.ticker}`} /></label>
          <button type="button" className="primary" onClick={order} disabled={busy || !(Number.isInteger(q) && q >= 1)}>Place paper order</button>
          {q >= 1 && <span className="meta">Uses {rupees(q * p.entry)}, risks about {rupees(q * (p.entry - p.stop))}</span>}
        </>}
        <Link href={`/?q=${encodeURIComponent(p.ticker)}&h=1-3m`}>Full analysis</Link>
      </div>
      {msg.text && <p className={msg.err ? "err" : "meta"} role="status" style={{ margin: "8px 0 0" }}>{msg.text}</p>}
    </section>
  );
}

export default function ResearchView() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<Data>("/api/research").then(setD).catch((e) => setErr((e as Error).message)), []);
  const running = !!d?.status.running;
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!running) return; const t = setInterval(load, 3000); return () => clearInterval(t); }, [running, load]);
  if (!d) return <p className="status">{err ? <span className="err">{err}</span> : <><Spinner />Loading…</>}</p>;
  async function start() {
    setErr("");
    try { const status = await api<Data["status"]>("/api/research", { method: "POST", json: { run: true } }); setD((x) => x && { ...x, status }); } catch (e) { setErr((e as Error).message); }
  }
  async function auto(on: boolean) {
    setErr("");
    try { await api<Settings>("/api/settings", { method: "PUT", json: { researchAuto: on } }); setD((x) => x && { ...x, auto: on }); } catch (e) { setErr((e as Error).message); }
  }
  const [r, ...older] = d.runs;
  const past = older.flatMap((x) => x.picks.map((p) => ({ ...p, session: x.session, runId: x.id })));
  const done = past.filter((p) => p.outcome && !["Waiting", "Open"].includes(p.outcome.status));
  const problem = err || (!running && d.status.error);
  return (
    <div className="view">
      <section className="panel">
        <h2>Research agent</h2>
        <p style={{ margin: "0 0 10px", maxWidth: "80ch" }}>After each trading day it screens every stored stock with the four tested swing setups, studies the best few (chart, fundamentals, news, results dates, F&amp;O) and writes at most 3 picks with reasons. It runs by itself from 6 PM while the app is open.</p>
        <div className="row">
          <button type="button" className="primary" onClick={start} disabled={running}>{r ? "Run again now" : "Run now"}</button>
          <label className="meta"><input type="checkbox" checked={d.auto} onChange={(e) => auto(e.target.checked)} /> Place paper orders for its picks by itself</label>
          <span className={`meta ${problem ? "err" : ""}`} role="status">{running ? <><Spinner />{d.status.step}</> : problem || ""}</span>
        </div>
        <p className="note" style={{ marginTop: 10 }}>None of these setups has a proven edge: see the <Link href="/backtest">backtest</Link>. Treat picks as ideas to study on paper, not advice.</p>
      </section>
      {!r ? <p className="empty">No research yet. Press Run now; it takes a minute or two.</p> : (
        <>
          <section className="panel">
            <h2>Picks after {niceDate(r.session)} <span className="meta">{r.fired} of {r.screened} stocks had a setup · {r.by} · run {r.ranAt}</span></h2>
            <p style={{ margin: 0, maxWidth: "80ch" }}>{r.marketNote}</p>
            {r.note && <p style={{ margin: "8px 0 0" }}><b>{r.note}</b></p>}
          </section>
          {r.picks.map((p) => <PickCard key={r.id + p.ticker} p={p} runId={r.id} onDone={load} />)}
          {!!r.passed.length && (
            <section className="panel"><h2>Looked at and passed over</h2>
              <div className="tblwrap"><table><tbody>{r.passed.map((x) => <tr key={x.ticker}><td><b>{x.ticker}</b></td><td>{x.reason}</td></tr>)}</tbody></table></div>
            </section>
          )}
        </>
      )}
      {!!past.length && (
        <section className="panel">
          <h2>How earlier picks turned out <span className="meta">{done.length ? `${done.filter((p) => (p.outcome!.r ?? 0) > 0).length} of ${done.length} finished picks made money, before charges` : "none finished yet"}</span></h2>
          <div className="tblwrap"><table>
            <thead><tr><th>After</th><th>Stock</th><th>Setup</th><th>Conviction</th><th>Now</th><th className="v">Sessions</th><th className="v">Result</th><th /></tr></thead>
            <tbody>{past.map((p) => (
              <tr key={p.runId + p.ticker}><td>{niceDate(p.session)}</td><td><b>{p.ticker}</b></td><td>{p.setupName}</td><td>{p.conviction}</td><td>{p.outcome?.status}</td><td className="v">{p.outcome?.days}</td><td className={`v ${tone(p.outcome?.r)}`}>{p.outcome?.r != null ? `${p.outcome.r > 0 ? "+" : ""}${fmt(p.outcome.r)}R` : "—"}</td><td className="s">{p.tradeId ? <Pill>You took it</Pill> : null}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="note">Follows every pick&apos;s plan on real prices whether or not you took it: buy at the next open, then stop, target or 20 sessions. 1R is the amount risked.</p>
        </section>
      )}
      <CandleWatchPanel />
    </div>
  );
}
