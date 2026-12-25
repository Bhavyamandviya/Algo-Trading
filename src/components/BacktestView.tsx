"use client";
import { useCallback, useEffect, useState } from "react";
import EquityChart from "@/components/EquityChart";
import { Pill, Spinner, Tile, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import { SWING, type SwingId } from "@/lib/swing";
import type { BacktestResult, BacktestStats } from "@/lib/types";

type Kind = "swing" | "intraday";
interface Job { kind: Kind; step: string; error?: string; done: boolean }
interface Data { job: Job | null; swing: BacktestResult | null; intraday: BacktestResult | null }
const R = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}R`);
const full = (d: string) => `${niceDate(d)} ${d.slice(0, 4)}`;

/** Plain verdict from the 95% range of the average result. */
function verdict(s: BacktestStats) {
  if (s.trades < 30 || s.rLow == null || s.rHigh == null) return "Too few to judge";
  return s.rLow > 0 ? "Made money" : s.rHigh < 0 ? "Lost money" : "Could be luck";
}

function Result({ r }: { r: BacktestResult }) {
  const m = r.main;
  const last = [...r.trades].sort((a, b) => b.exitDate.localeCompare(a.exitDate) || (b.exitTime ?? "").localeCompare(a.exitTime ?? "")).slice(0, 40);
  return (
    <>
      <div className="tiles">
        <Tile k="Net result" n={rupees(m.net)} className={tone(m.net)} />
        <Tile k="Win rate" n={`${fmt(m.winRate, 0)}%`} />
        <Tile k="Average result" n={R(m.avgR)} className={tone(m.avgR)} />
        <Tile k="Worst fall" n={`${fmt(m.maxDrawdownPct, 1)}%`} />
        <Tile k="Charges paid" n={rupees(m.charges)} />
        <Tile k="Trades" n={m.trades} />
      </div>
      <section className="panel">
        <h2>Account value <span className="meta">{full(r.from)} to {full(r.to)} · {r.stocks} stocks · {r.sessions} sessions · run {r.ranAt}</span></h2>
        <EquityChart points={r.equity} start={r.capital} />
        <p style={{ margin: "8px 0 0", maxWidth: "80ch" }}>
          <b>{fmt(m.returnPct, 1)}%</b> after charges, {verdict(m) === "Could be luck" ? "but the range for the average trade" : "with the range for the average trade"} is {R(m.rLow)} to {R(m.rHigh)}{verdict(m) === "Could be luck" ? ", which includes zero: this could be luck." : "."}
          {r.benchmark && ` ${r.benchmark.label}: ${fmt(r.benchmark.returnPct, 1)}%, worst fall ${fmt(r.benchmark.maxDrawdownPct, 1)}%.`}
        </p>
        {r.luck && <p style={{ margin: "8px 0 0", maxWidth: "80ch" }}>The account can hold only a few stocks, so it matters which signals it had room for. Choosing at random among the same signals usually ended between <b>{fmt(r.luck.low, 0)}%</b> and <b>{fmt(r.luck.high, 0)}%</b>, with {fmt(r.luck.mid, 0)}% in the middle. Trust the tables below more than this one line.</p>}
        <p className="note">1R is the amount risked on a trade (entry to stop). Before charges the result was {rupees(m.gross)}.</p>
      </section>
      {r.tables.map((t) => (
        <section className="panel" key={t.title}>
          <h2>{t.title}</h2>
          <p style={{ margin: "0 0 8px", maxWidth: "80ch" }}>{t.note}</p>
          <div className="tblwrap"><table>
            <thead><tr><th>Rule</th><th className="v">Trades</th><th className="v">Win rate</th><th className="v">Average</th><th className="v">95% range</th><th className="v">Net per trade</th><th /></tr></thead>
            <tbody>{t.rows.map((x) => (
              <tr key={x.label}><td>{x.label}</td><td className="v">{x.stats.trades.toLocaleString("en-IN")}</td><td className="v">{x.stats.trades ? `${fmt(x.stats.winRate, 0)}%` : "—"}</td><td className={`v ${tone(x.stats.avgR)}`}>{x.stats.trades ? R(x.stats.avgR) : "—"}</td>
                <td className="v">{R(x.stats.rLow)} to {R(x.stats.rHigh)}</td><td className="v">{x.stats.trades ? rupees(x.stats.net / x.stats.trades) : "—"}</td><td className="s"><Pill>{verdict(x.stats)}</Pill></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      ))}
      <section className="grid2">
        <div className="panel"><h2>How it was tested</h2><ul className="pts">{r.settings.map((x) => <li key={x}>{x}</li>)}</ul></div>
        <div className="panel"><h2>What to keep in mind</h2><ul className="pts">{r.notes.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </section>
      <section className="panel">
        <details>
          <summary>Latest {last.length} simulated trades</summary>
          <div className="tblwrap" style={{ marginTop: 8 }}><table>
            <thead><tr><th>Stock</th><th>Rule</th><th>In</th><th>Out</th><th className="v">Entry</th><th className="v">Exit</th><th className="v">Net</th><th className="v">Result</th><th>Closed by</th></tr></thead>
            <tbody>{last.map((t, i) => (
              <tr key={i}><td><b>{t.ticker}</b> <span className="meta">{t.side}</span></td><td>{SWING[t.setup as SwingId]?.name ?? t.setup}</td><td>{niceDate(t.entryDate)} {t.entryTime}</td><td>{niceDate(t.exitDate)} {t.exitTime}</td><td className="v">{fmt(t.entry)}</td><td className="v">{fmt(t.exit)}</td><td className={`v ${tone(t.net)}`}>{rupees(t.net)}</td><td className="v">{R(t.r)}</td><td>{t.reason}</td></tr>
            ))}</tbody>
          </table></div>
        </details>
      </section>
    </>
  );
}

export default function BacktestView() {
  const [d, setD] = useState<Data | null>(null);
  const [kind, setKind] = useState<Kind>("swing");
  const [filter, setFilter] = useState(true);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<Data>("/api/backtest").then(setD).catch((e) => setErr((e as Error).message)), []);
  const running = !!d?.job && !d.job.done;
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [running, load]);
  async function run() {
    setErr("");
    try { const job = await api<Job>("/api/backtest", { method: "POST", json: { kind, marketFilter: filter } }); setD((x) => (x ? { ...x, job } : x)); } catch (e) { setErr((e as Error).message); }
  }
  const r = d?.[kind];
  const jobErr = d?.job?.kind === kind ? d.job.error : undefined;
  return (
    <div className="view">
      <section className="panel">
        <h2>Backtest: would these rules have made money?</h2>
        <p style={{ margin: "0 0 10px", maxWidth: "80ch" }}>Replays fixed rules on stored real prices, with real charges and slippage. It shows how the rules did before, which is not a promise about what comes next.</p>
        <div className="row">
          <select id="kind" aria-label="What to test" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="swing">Swing setups (daily prices)</option><option value="intraday">Intraday desk (5-minute prices)</option>
          </select>
          {kind === "swing" && <label className="meta"><input type="checkbox" checked={filter} onChange={(e) => setFilter(e.target.checked)} /> Buy only when Nifty is above its 200-day average</label>}
          <button type="button" className="primary" onClick={run} disabled={running}>{r ? "Run again" : "Run backtest"}</button>
          <span className={`meta ${err || jobErr ? "err" : ""}`} role="status">{running ? <><Spinner />{d.job!.step}</> : err || jobErr || ""}</span>
        </div>
        {kind === "swing" && <details style={{ marginTop: 10 }}><summary>The four swing setups</summary><ul className="pts" style={{ marginTop: 6 }}>{Object.values(SWING).map((s) => <li key={s.name}><b>{s.name}:</b> {s.rule}</li>)}</ul></details>}
      </section>
      {r ? <Result r={r} /> : d ? <p className="empty">No {kind} backtest has been run yet. Press Run backtest.</p> : !err && <p className="status"><Spinner />Loading…</p>}
    </div>
  );
}
