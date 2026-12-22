"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Pill, Spinner, api } from "@/components/ui";
import { addDays, niceDate, prepWeek } from "@/lib/dates";
import { cleanSymbol, fmt } from "@/lib/format";
import { HORIZONS, HORIZON_KEYS, type Prep, type PrepStock, type Settings } from "@/lib/types";
import { useClient } from "@/lib/useClient";

export default function PrepView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [preps, setPreps] = useState<Record<string, Prep>>({});
  const defaultWeek = useClient(prepWeek);
  const [picked, setWeek] = useState<string | null>(null);
  const week = picked ?? defaultWeek;
  const [add, setAdd] = useState("");
  const [findNew, setFindNew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  useEffect(() => {
    Promise.all([api<Settings>("/api/settings"), api<Record<string, Prep>>("/api/prep")])
      .then(([s, p]) => { setSettings(s); setPreps(p); })
      .catch((e) => setMsg({ text: (e as Error).message, err: true }));
  }, []);

  async function saveWatch(list: string[]) {
    try { setSettings(await api<Settings>("/api/settings", { method: "PUT", json: { watchlist: list } })); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  async function prepare() {
    setBusy(true);
    setMsg({ text: "Starting…" });
    const target = prepWeek();
    setWeek(target);
    try {
      const r = await fetch("/api/prep/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ discover: findNew }) });
      if (!r.body) throw new Error("No response from the server.");
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const ev = JSON.parse(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          if (ev.type === "progress") setMsg({ text: ev.message });
          if (ev.type === "done") {
            setPreps((p) => ({ ...p, [target]: ev.prep }));
            setMsg({ text: `Done. ${ev.prep.stocks.length} stocks ranked for the week of ${niceDate(target)}.${ev.missing?.length ? ` No price data for ${ev.missing.join(", ")}.` : ""}` });
          }
          if (ev.type === "error") {
            setMsg({ text: ev.message, err: true });
            api<Record<string, Prep>>("/api/prep").then(setPreps).catch(() => {});
          }
        }
      }
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  }

  if (!settings || !week) return <p className="status">{msg.text ? <span className="err">{msg.text}</span> : <><Spinner />Loading…</>}</p>;

  const wl = settings.watchlist;
  const p = preps[week];
  const stocks = [...(p?.stocks ?? [])].sort((a, b) => (b.focusScore ?? 0) - (a.focusScore ?? 0));
  const cal = stocks.filter((s) => s.resultsDate || s.event).sort((a, b) => (a.resultsDate ?? "9").localeCompare(b.resultsDate ?? "9"));
  const go = (s: PrepStock) => `/?q=${encodeURIComponent(s.ticker)}&h=${s.horizon}`;

  return (
    <div className="view">
      <section className="panel">
        <h2>Watchlist <span className="meta">{wl.length ? `· ${wl.length} stocks` : ""}</span></h2>
        <form className="search" onSubmit={(e) => {
          e.preventDefault();
          const next = [...new Set([...wl, ...add.split(/[\s,]+/).map(cleanSymbol).filter(Boolean)])].slice(0, 40);
          setAdd("");
          if (next.length !== wl.length) saveWatch(next);
        }}>
          <input type="text" id="wq" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add NSE symbols, comma separated, e.g. INFY, HDFCBANK" autoComplete="off" aria-label="Symbols to add" />
          <button type="submit">Add to watchlist</button>
        </form>
        <div className="chips" style={{ marginTop: 10 }}>
          {wl.length ? wl.map((s) => (
            <span className="chip" key={s}>{s}<button type="button" aria-label={`Remove ${s}`} onClick={() => saveWatch(wl.filter((x) => x !== s))}>×</button></span>
          )) : <span className="meta">Your watchlist is empty. Add the NSE symbols you follow, or let Claude find stocks with results next week.</span>}
        </div>
        <label className="row" style={{ gap: 6, marginTop: 14 }}>
          <input type="checkbox" id="disc" checked={findNew} onChange={(e) => setFindNew(e.target.checked)} /> Also find stocks with results or big news next week
        </label>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" type="button" onClick={prepare} disabled={busy}>Prepare next week</button>
          <span className={`meta ${msg.err ? "err" : ""}`}>{busy && <Spinner />}{msg.text}</span>
        </div>
        <p className="note">Pulls real technicals for every stock, then Claude checks results dates and news, ranks them by how much focus they need, and sorts them by holding period. About a minute for every 6 stocks.</p>
      </section>

      <div className="weeknav">
        <button type="button" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>‹</button>
        <b>Prep for {niceDate(week)} – {niceDate(addDays(week, 4))}</b>
        <button type="button" aria-label="Next week" disabled={week >= prepWeek()} onClick={() => setWeek(addDays(week, 7))}>›</button>
      </div>
      {p?.outlook && <div className="routine"><b>Market outlook</b><span>{p.outlook}</span></div>}

      <section className="panel">
        <h2>Focus ranking</h2>
        {stocks.length ? (
          <div className="tblwrap"><table>
            <thead><tr><th className="v">#</th><th>Stock</th><th className="v">Focus</th><th>Why it needs focus</th><th>Technicals</th><th>Results / event</th><th>Hold</th><th /></tr></thead>
            <tbody>
              {stocks.map((s, i) => (
                <tr key={s.ticker}>
                  <td className="v">{i + 1}</td>
                  <td><b>{s.ticker}</b> {s.source === "discovered" && <Pill>New</Pill>}<div className="note">{s.name}{s.price != null ? ` · ₹${fmt(s.price)}` : ""}</div></td>
                  <td className="v">{s.focusScore != null ? Math.round(s.focusScore) : "—"}</td>
                  <td style={{ minWidth: 220 }}>{s.reason}{s.news.length > 0 && <div className="note">{s.news.slice(0, 2).join(" · ")}</div>}</td>
                  <td style={{ minWidth: 190 }}><Pill>{s.bias}</Pill> <span className="meta">{s.trend}{s.rsi != null ? ` · RSI ${Math.round(s.rsi)}` : ""}</span><div className="note">S {fmt(s.support, 0)} / R {fmt(s.resistance, 0)}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>{niceDate(s.resultsDate)}<div className="note">{s.event}</div></td>
                  <td><span className="pill p-neutral">{HORIZONS[s.horizon]?.label}</span></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <Link href={go(s)}><button type="button" className="mini">Analyse</button></Link>{" "}
                    {!wl.includes(s.ticker) && <button type="button" className="mini" onClick={() => saveWatch([...wl, s.ticker])}>+ Watch</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <p className="empty">{p ? "No stocks came back for this week." : "No prep for this week yet. Press Prepare next week."}</p>}
      </section>

      {stocks.length > 0 && (
        <>
          <section className="panel">
            <h2>Stock list by holding period</h2>
            <div className="buckets">
              {HORIZON_KEYS.map((h) => {
                const g = stocks.filter((s) => s.horizon === h);
                return (
                  <div className="bucket" key={h}>
                    <h3>{HORIZONS[h].label}<span className="meta">{g.length}</span></h3>
                    {g.length ? (
                      <ol>{g.map((s) => <li key={s.ticker}><Link href={go(s)}><b>{s.ticker}</b></Link> <span className="meta">focus {s.focusScore != null ? Math.round(s.focusScore) : "—"}</span><div className="note">{s.horizonWhy}</div></li>)}</ol>
                    ) : <div className="meta">No stocks fit here this week.</div>}
                  </div>
                );
              })}
            </div>
            <p className="note">Placed by Claude from each stock&apos;s real trend, momentum and fundamentals. Intraday picks are only candidates to watch at the open; recheck them on the day.</p>
          </section>
          <section className="panel">
            <h2>Results &amp; events</h2>
            {cal.length ? (
              <div className="tblwrap"><table>
                <thead><tr><th>Date</th><th>Stock</th><th>Event</th><th>News mood</th></tr></thead>
                <tbody>{cal.map((s) => <tr key={s.ticker}><td style={{ whiteSpace: "nowrap" }}>{niceDate(s.resultsDate)}</td><td><b>{s.ticker}</b></td><td>{s.event || "Quarterly results"}</td><td><Pill>{s.newsSentiment}</Pill></td></tr>)}</tbody>
              </table></div>
            ) : <p className="empty">No results or events found for these stocks.</p>}
          </section>
        </>
      )}
    </div>
  );
}
