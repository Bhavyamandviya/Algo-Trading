"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Pill, Spinner, api } from "@/components/ui";
import { ALERT_KEYS, ALERT_KINDS, describe } from "@/lib/alertRules";
import { niceDate } from "@/lib/dates";
import { fmt, tone } from "@/lib/format";
import type { Alert, AlertKind, Settings, Watchlist } from "@/lib/types";

interface Row { ticker: string; price: number | null; changePct: number | null; rsi?: number | null; trend?: string; volRatio?: number | null; fromHigh?: number | null; setup?: { name: string; on: string } | null; note?: string }
interface AlertData { alerts: Alert[]; unseen: number; email: { ready: boolean; on: boolean } }
type Msg = { text: string; err?: boolean };
const none: Msg = { text: "" };

function Lists({ onAlert }: { onAlert: (t: string) => void }) {
  const [lists, setLists] = useState<Watchlist[] | null>(null);
  const [id, setId] = useState("main");
  const [rows, setRows] = useState<{ key: string; rows: Row[] } | null>(null);
  const [add, setAdd] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"" | "new" | "rename" | "delete">("");
  const [msg, setMsg] = useState<Msg>(none);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Watchlist[]>("/api/watchlists").then(setLists).catch((e) => setMsg({ text: (e as Error).message, err: true })); }, []);
  const w = lists?.find((x) => x.id === id) ?? lists?.[0];
  const key = w ? `${w.id}:${w.tickers.join(",")}` : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () => api<Row[]>(`/api/watchlists?id=${encodeURIComponent(key.split(":")[0])}`).then((r) => { if (live) setRows({ key, rows: r }); }).catch((e) => { if (live) setMsg({ text: (e as Error).message, err: true }); });
    load();
    const t = setInterval(load, 60e3);
    return () => { live = false; clearInterval(t); };
  }, [key]);
  async function post(json: object, done?: string) {
    setBusy(true); setMsg(none);
    try {
      const r = await api<{ id: string; lists: Watchlist[]; unknown: string[] }>("/api/watchlists", { method: "POST", json });
      setLists(r.lists); setId(r.id); setMode(""); setName(""); setAdd("");
      setMsg(r.unknown.length ? { text: `Not found on NSE: ${r.unknown.join(", ")}`, err: true } : { text: done ?? "" });
    } catch (e) { setMsg({ text: (e as Error).message, err: true }); } finally { setBusy(false); }
  }
  if (!lists || !w) return <p className="status">{msg.text ? <span className="err">{msg.text}</span> : <><Spinner />Loading…</>}</p>;
  const shown = rows?.key.split(":")[0] === w.id ? rows.rows.filter((r) => w.tickers.includes(r.ticker)) : null;
  return (
    <section className="panel">
      <h2>Watchlists</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        {lists.map((x) => <button key={x.id} type="button" className={x.id === w.id ? "primary" : ""} aria-pressed={x.id === w.id} onClick={() => { setId(x.id); setMode(""); setMsg(none); }}>{x.name} ({x.tickers.length})</button>)}
        <button type="button" onClick={() => { setMode("new"); setName(""); }}>New list</button>
      </div>
      {(mode === "new" || mode === "rename") && (
        <form className="search" style={{ marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); post(mode === "new" ? { create: name } : { id: w.id, rename: name }); }}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="List name, e.g. Banks" aria-label="List name" maxLength={40} style={{ textTransform: "none" }} autoFocus />
          <button type="submit" className="primary" disabled={busy || !name.trim()}>{mode === "new" ? "Create list" : "Save name"}</button>
          <button type="button" onClick={() => setMode("")}>Cancel</button>
        </form>
      )}
      <form className="search" onSubmit={(e) => { e.preventDefault(); if (add.trim()) post({ id: w.id, add }); }}>
        <input type="text" value={add} onChange={(e) => setAdd(e.target.value)} placeholder={`Add NSE symbols to ${w.name}, e.g. INFY, HDFCBANK`} aria-label="Symbols to add" autoComplete="off" />
        <button type="submit" disabled={busy}>Add stocks</button>
      </form>
      {msg.text && <p className={msg.err ? "err" : "meta"} role="status">{msg.text}</p>}
      {!w.tickers.length ? <p className="empty">This list is empty. Add NSE symbols above.</p> : !shown ? <p className="status"><Spinner />Loading prices…</p> : (
        <div className="tblwrap" style={{ marginTop: 10 }}><table>
          <thead><tr><th>Stock</th><th className="v">Price</th><th className="v">Day</th><th className="v">RSI</th><th>Trend</th><th className="v">Volume</th><th className="v">From 1-year high</th><th>Swing setup</th><th /></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.ticker}>
              <td><Link href={`/?q=${encodeURIComponent(r.ticker)}`}><b>{r.ticker}</b></Link></td>
              <td className="v">{fmt(r.price)}</td><td className={`v ${tone(r.changePct)}`}>{r.changePct != null ? `${r.changePct >= 0 ? "+" : ""}${fmt(r.changePct)}%` : "—"}</td>
              {r.note ? <td colSpan={5} className="meta">{r.note}</td> : <><td className="v">{fmt(r.rsi, 0)}</td><td><Pill>{r.trend}</Pill></td><td className="v">{r.volRatio != null ? `${fmt(r.volRatio, 1)}×` : "—"}</td><td className="v">{r.fromHigh != null ? `${fmt(r.fromHigh, 1)}%` : "—"}</td><td>{r.setup ? <>{r.setup.name}<div className="note">{niceDate(r.setup.on)}</div></> : <span className="meta">None</span>}</td></>}
              <td style={{ whiteSpace: "nowrap" }}><button type="button" className="mini" onClick={() => onAlert(r.ticker)}>Set alert</button> <button type="button" className="mini" onClick={() => post({ id: w.id, drop: r.ticker })} disabled={busy} aria-label={`Remove ${r.ticker} from ${w.name}`}>Remove</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        {w.id === "main" ? <span className="meta">The intraday desk and Sunday prep use the Main list. Volume is against the 20-day average.</span> : mode === "delete" ? (
          <><span>Delete {w.name} and its {w.tickers.length} stock{w.tickers.length === 1 ? "" : "s"}?</span><button type="button" onClick={() => post({ id: w.id, remove: true }, `${w.name} deleted.`)} disabled={busy}>Delete list</button><button type="button" onClick={() => setMode("")}>Keep it</button></>
        ) : <><button type="button" className="mini" onClick={() => { setMode("rename"); setName(w.name); }}>Rename list</button><button type="button" className="mini" onClick={() => setMode("delete")}>Delete list</button></>}
      </div>
    </section>
  );
}

function Alerts({ ticker, setTicker }: { ticker: string; setTicker: (t: string) => void }) {
  const [d, setD] = useState<AlertData | null>(null);
  const [kind, setKind] = useState<AlertKind>("price_above");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(none);
  const [busy, setBusy] = useState(false);
  const bad = (e: unknown) => setMsg({ text: (e as Error).message, err: true });
  const load = useCallback(() => api<AlertData>("/api/alerts").then(setD).catch(bad), []);
  useEffect(() => { load(); const t = setInterval(load, 60e3); return () => clearInterval(t); }, [load]);
  const changed = () => { load(); window.dispatchEvent(new Event("pd-alerts")); };
  async function go(f: () => Promise<string>) {
    setBusy(true); setMsg(none);
    try { setMsg({ text: await f() }); changed(); } catch (e) { bad(e); } finally { setBusy(false); }
  }
  const patch = (json: object) => go(async () => { await api("/api/alerts", { method: "PATCH", json }); return ""; });
  const k = ALERT_KINDS[kind];
  const fired = (d?.alerts ?? []).filter((a) => a.firedAt).sort((a, b) => b.firedAt!.localeCompare(a.firedAt!));
  const waiting = (d?.alerts ?? []).filter((a) => !a.firedAt);
  const buttons = (a: Alert) => (
    <td style={{ whiteSpace: "nowrap", width: "1%" }}>
      <button type="button" className="mini" disabled={busy} onClick={() => patch({ id: a.id, active: !a.active })}>{a.active ? "Pause" : a.firedAt ? "Set again" : "Resume"}</button>{" "}
      <button type="button" className="mini" disabled={busy} onClick={() => patch({ id: a.id, remove: true })}>Delete</button>
    </td>
  );
  return (
    <section className="panel" id="alerts">
      <h2>Alerts</h2>
      {!!fired.length && <>
        <div className="row" style={{ justifyContent: "space-between" }}><p className="sub">Gone off</p>{!!d?.unseen && <button type="button" className="mini" onClick={() => patch({ seen: true })}>Mark all as read</button>}</div>
        <div className="tblwrap" style={{ marginBottom: 14 }}><table><tbody>{fired.map((a) => (
          <tr key={a.id}><td><Link href={`/?q=${encodeURIComponent(a.ticker)}`}><b>{a.ticker}</b></Link> {!a.seen && <Pill>New</Pill>}</td><td>{describe(a)}<div className="note">{a.firedText}{a.note && ` · Your note: ${a.note}`}</div></td><td className="meta" style={{ whiteSpace: "nowrap" }}>{niceDate(a.firedAt!.slice(0, 10))} {a.firedAt!.slice(11)}</td>{buttons(a)}</tr>
        ))}</tbody></table></div>
      </>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); go(async () => { const a = await api<Alert>("/api/alerts", { method: "POST", json: { ticker, kind, value: Number(value), note } }); setValue(""); setNote(""); return `Alert set for ${a.ticker}: ${describe(a)}.`; }); }}>
        <input id="alert-ticker" type="text" value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder="Symbol" aria-label="Stock symbol" style={{ width: 130 }} />
        <select value={kind} onChange={(e) => setKind(e.target.value as AlertKind)} aria-label="Alert me when">{ALERT_KEYS.map((x) => <option key={x} value={x}>{ALERT_KINDS[x].label}</option>)}</select>
        {kind !== "setup" && <label className="meta">{k.unit === "₹" && "₹ "}<input type="number" step="any" min={0} value={value} onChange={(e) => setValue(e.target.value)} placeholder={k.hint} aria-label="Level" style={{ width: 170 }} /> {k.unit !== "₹" && k.unit}</label>}
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note to yourself (optional)" aria-label="Note" maxLength={200} style={{ flex: "1 1 180px" }} />
        <button type="submit" className="primary" disabled={busy || !ticker.trim() || (kind !== "setup" && !value)}>Set alert</button>
      </form>
      {(msg.text || busy) && <p className={msg.err ? "err" : "meta"} role="status">{busy ? <><Spinner />Checking…</> : msg.text}</p>}
      {waiting.length ? (
        <div className="tblwrap" style={{ marginTop: 10 }}><table><tbody>{waiting.map((a) => (
          <tr key={a.id} style={{ opacity: a.active ? 1 : "var(--fade, 0.55)" }}><td><b>{a.ticker}</b></td><td>{describe(a)}{a.note && <div className="note">{a.note}</div>}</td><td className="meta">{a.active ? "Watching" : "Paused"} since {niceDate(a.createdAt.slice(0, 10))}</td>{buttons(a)}</tr>
        ))}</tbody></table></div>
      ) : d && <p className="empty">No alerts are waiting. Set one above, or press Set alert next to a stock.</p>}
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="mini" disabled={busy || !waiting.some((a) => a.active)} onClick={() => go(async () => { const r = await api<{ checked: number; fired: Alert[]; failed: string[] }>("/api/alerts", { method: "POST", json: { check: true } }); return `Checked ${r.checked}: ${r.fired.length ? `${r.fired.length} went off` : "none went off"}${r.failed.length ? `; no price for ${r.failed.join(", ")}` : ""}.`; })}>Check now</button>
        {d && <label className="meta"><input type="checkbox" checked={d.email.on} disabled={!d.email.ready && !d.email.on} onChange={(e) => { const on = e.target.checked; go(async () => { await api<Settings>("/api/settings", { method: "PUT", json: { alertEmail: on } }); return on ? "Alerts will also be emailed to you." : "Email is off."; }); }} /> Also email me</label>}
      </div>
      <p className="note">Each alert goes off once. Checked every 2 minutes in market hours while the app is running, on Yahoo prices that lag a few minutes; a brief spike can be missed.{d && !d.email.ready && " Email needs a free Resend key: add RESEND_API_KEY and ALERT_EMAIL_TO to .env and restart the app."}</p>
    </section>
  );
}

export default function WatchlistsView() {
  const [ticker, setTicker] = useState("");
  return (
    <div className="view">
      <Lists onAlert={(t) => { setTicker(t); document.getElementById("alerts")?.scrollIntoView({ behavior: "smooth" }); document.getElementById("alert-ticker")?.focus({ preventScroll: true }); }} />
      <Alerts ticker={ticker} setTicker={setTicker} />
    </div>
  );
}
