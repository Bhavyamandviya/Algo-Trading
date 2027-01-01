"use client";
import { useCallback, useEffect, useState } from "react";
import DeskRecordPanel from "@/components/DeskRecordPanel";
import { Pill, Spinner, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { deskRows } from "@/lib/deskStats";
import { fmt, rupees, tone } from "@/lib/format";
import { pnl } from "@/lib/trades";
import type { IntradayDay, Trade } from "@/lib/types";

interface Data { today: IntradayDay | null; days: IntradayDay[]; settings: { intradayAuto: boolean; intradayRecord: boolean; intradayRiskPct: number; intradayMax: number; intradayPerDay: number; capital: number } }

function status(t: Trade | undefined) {
  if (!t) return { label: "—", p: null as number | null };
  if (t.status === "pending") return { label: `Waiting for ${t.trigger === "above" ? "a rise" : "a dip"} to ₹${fmt(t.entry)}`, p: null };
  if (t.status === "cancelled") return { label: t.exitReason === "Not filled" ? "Didn't fill" : "Cancelled", p: null };
  if (t.status === "open") return { label: `Open, last ₹${fmt(t.lastPrice)}`, p: pnl(t, t.lastPrice) };
  return { label: t.exitReason ?? "Closed", p: pnl(t, t.exit) };
}

/** Today's intraday stock picks: what the desk chose, the paper orders it placed, and how they're doing. */
export default function IntradayPanel() {
  const [d, setD] = useState<Data | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  const load = useCallback(() => Promise.all([api<Data>("/api/intraday"), api<Trade[]>("/api/trades")])
    .then(([x, t]) => { setD(x); setTrades(t); }).catch((e) => setMsg({ text: (e as Error).message, err: true })), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30e3);
    return () => clearInterval(t);
  }, [load]);

  const recording = d?.settings.intradayRecord === true;
  async function runNow() {
    setBusy(true);
    setMsg({ text: "Scanning 5-minute prices and picking setups. Up to a minute…" });
    try {
      const r = await api<IntradayDay>("/api/intraday", { method: "POST" });
      setMsg({ text: recording ? "Scan finished. Picks are saved below; nothing was placed." : `Placed ${r.picks.filter((p) => p.tradeId).length} paper order(s) from ${r.scanned.length} stocks scanned.` });
      await load();
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  }

  async function save(change: Partial<Data["settings"]>) {
    try { await api("/api/settings", { method: "PUT", json: change }); await load(); setMsg({ text: "Saved." }); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  if (!d) return <section className="panel"><h2>Today&apos;s intraday desk</h2><p className="meta">{msg.text || <><Spinner />Loading…</>}</p></section>;

  const byId = new Map(trades.map((t) => [t.id, t]));
  const today = d.today;
  const learned = deskRows(trades);
  const placed = today?.picks.filter((p) => p.tradeId) ?? [];
  const dayPl = placed.reduce((s, p) => s + (status(byId.get(p.tradeId!)).p ?? 0), 0);
  const history = d.days.filter((x) => x.date !== today?.date).slice(0, 5).map((x) => {
    const ts = x.picks.filter((p) => p.tradeId).map((p) => byId.get(p.tradeId!)).filter(Boolean) as Trade[];
    const closed = ts.filter((t) => t.status === "closed");
    return { date: x.date, n: ts.length, filled: ts.filter((t) => t.status !== "cancelled").length, wins: closed.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length, closed: closed.length, pl: closed.reduce((s, t) => s + (pnl(t, t.exit) ?? 0), 0) };
  });

  return (
    <section className="panel">
      <h2>Today&apos;s intraday desk <span className="meta">{recording ? "recording picks, placing no trades" : "stocks, paper only"} · {d.settings.intradayAuto ? `runs by itself from 9:15 AM, then every 20 min${recording ? "" : " while a slot is free"}` : "manual"}</span></h2>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="primary" type="button" onClick={runNow} disabled={busy}>{today ? "Scan again now" : "Run intraday scan now"}</button>
        <span className={`meta ${msg.err ? "err" : ""}`}>{busy && <Spinner />}{msg.text}</span>
      </div>

      {today ? (
        <>
          <p style={{ margin: "0 0 8px" }}>{today.note}</p>
          <p className="note" style={{ marginTop: 0 }}>Ran {today.runs && today.runs.length > 1 ? `${today.runs.length} times, last ` : ""}{today.ranAt.slice(11)} IST · {today.by} · scanned {today.scanned.length} stocks{placed.length ? ` · day P&L so far ` : ""}{placed.length ? <b className={tone(dayPl)}>{rupees(dayPl)}</b> : ""}</p>
          {today.picks.length ? (
            <div className="tblwrap"><table>
              <thead><tr><th>Stock</th><th className="v">Entry</th><th className="v">Stop</th><th className="v">Target</th><th>Status</th><th className="v">P&amp;L</th></tr></thead>
              <tbody>{today.picks.map((p, i) => {
                const t = p.tradeId ? byId.get(p.tradeId) : undefined;
                const s = status(t);
                return (
                  <tr key={i} style={{ opacity: p.skipped ? "var(--fade, 0.55)" : 1 }}>
                    <td><b>{p.ticker}</b> <Pill>{p.side}</Pill>{t && <span className="meta"> {t.qty} sh</span>}<div className="note">{p.skipped ? `Skipped: ${p.skipped}` : p.rationale}</div></td>
                    <td className="v">{fmt(p.entry)}</td><td className="v">{fmt(p.stop)}</td><td className="v">{fmt(p.target)}</td>
                    <td>{p.skipped ? "—" : s.label}</td>
                    <td className={`v ${tone(s.p)}`}>{s.p == null ? "—" : rupees(s.p)}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <p className="empty">{recording ? "No trades placed today." : "No setups today. Sitting out is a valid trade."}</p>}
        </>
      ) : <p className="empty">Today&apos;s scan hasn&apos;t run yet. {d.settings.intradayAuto ? "It runs by itself from 9:15 AM on trading days while the app or its Vercel schedule is running, or press the button." : "Press the button during market hours."}</p>}

      {recording && <DeskRecordPanel stamp={today?.ranAt ?? ""} />}

      {history.length > 0 && (
        <>
          <p className="sub" style={{ marginTop: 14 }}>Recent days</p>
          <div className="tblwrap"><table><tbody>{history.map((h) => (
            <tr key={h.date}><td>{niceDate(h.date)}</td><td>{h.n} orders, {h.filled} filled</td><td>{h.closed ? `${h.wins} of ${h.closed} won` : "—"}</td><td className={`v ${tone(h.pl)}`}>{h.closed ? rupees(h.pl) : "—"}</td></tr>
          ))}</tbody></table></div>
        </>
      )}

      {learned.length > 0 && (
        <>
          <p className="sub" style={{ marginTop: 14 }}>What closed intraday trades show</p>
          <div className="tblwrap"><table>
            <thead><tr><th>Trades</th><th className="v">Won</th><th className="v">Average result</th><th className="v">Net P&amp;L</th><th>Compared with the rest</th></tr></thead>
            <tbody>{learned.map((r, i) => (
              <tr key={r.label}><td>{r.label}</td><td className="v">{r.wins} of {r.n}</td><td className="v">{r.avgR!.toFixed(2)}R</td><td className={`v ${tone(r.net)}`}>{rupees(r.net)}</td>
                <td>{i === 0 ? "—" : r.verdict === "too few" ? "Too few trades to tell" : r.verdict === "unclear" ? "No clear difference" : `Clearly ${r.verdict}`}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="note">After charges. R is the result divided by the planned risk. A row becomes a lesson for the desk only when it is clearly better or worse than the other trades, with at least 20 trades on each side over 5 or more days.</p>
        </>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" id="intraAuto" checked={d.settings.intradayAuto} onChange={(e) => save({ intradayAuto: e.target.checked })} /> Run by itself each trading day</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" id="intraRecord" checked={recording} onChange={(e) => save({ intradayRecord: e.target.checked })} /> Record picks only, place no trades</label>
        <label htmlFor="intraRisk">Risk per intraday trade %</label>
        <input id="intraRisk" type="number" min={0.1} max={10} step={0.1} style={{ width: 70 }} defaultValue={d.settings.intradayRiskPct} onBlur={(e) => +e.target.value !== d.settings.intradayRiskPct && save({ intradayRiskPct: +e.target.value })} />
        <label htmlFor="intraMax">Max open at once</label>
        <input id="intraMax" type="number" min={1} max={10} step={1} style={{ width: 60 }} defaultValue={d.settings.intradayMax} onBlur={(e) => +e.target.value !== d.settings.intradayMax && save({ intradayMax: +e.target.value })} />
        <label htmlFor="intraDay">Max a day</label>
        <input id="intraDay" type="number" min={1} max={50} step={1} style={{ width: 60 }} defaultValue={d.settings.intradayPerDay} onBlur={(e) => +e.target.value !== d.settings.intradayPerDay && save({ intradayPerDay: +e.target.value })} />
      </div>
      <p className="note">
        Screens the whole NSE market (about 2,450 stocks) and scans the 30 strongest movers plus your watchlist, Sunday prep&apos;s intraday picks and 12 liquid Nifty stocks on Yahoo&apos;s free 5-minute prices. The price is looked up again at the moment of ordering, and the trade is dropped if it has already reached the stop or target.
        It takes up to &ldquo;max a day&rdquo; trades, and stops for the day once intraday losses reach 3× the per-trade risk.
        Picks use the opening range, VWAP, pivots and the previous day&apos;s levels, are checked against your lessons, and take in each stock&apos;s headlines since the last close. A trade must be able to make at least ₹500 after charges at its target; that is what it aims for, not what it is sure to earn.
        Orders fill only if price reaches the entry, and close at the stop, the target, or the day&apos;s last price. It picks at most one stock per sector (and none from a sector you already hold), so trades don&apos;t all move together. The market decides first: it buys only while Nifty is above its open and at least 60% of stocks are up, shorts only while Nifty is below its open and at least 60% are down, and does nothing on mixed days. An order that isn&apos;t filled in 20 minutes is cancelled. Intraday risk is separate from your swing-trade risk;
        one position never uses more than half your capital.
      </p>
    </section>
  );
}
