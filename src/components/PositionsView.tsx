"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import ChargesPanel from "@/components/ChargesPanel";
import GrowwPanel from "@/components/GrowwPanel";
import { Pill, Spinner, Tile, api } from "@/components/ui";
import { marketOpen, niceDate } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import { charges, costBasis, grossPnl, pnl, rMultiple, side } from "@/lib/trades";
import { HORIZONS, type Settings, type Trade } from "@/lib/types";

/** "22 Dec, 10:05" from "YYYY-MM-DD HH:mm", or "22 Dec" from a date alone. */
function when(s: string | null | undefined) {
  if (!s) return "";
  const t = s.slice(11, 16);
  return `${niceDate(s.slice(0, 10))}${t && t !== "23:59" ? `, ${t}` : ""}`;
}

export default function PositionsView() {
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [exits, setExits] = useState<Record<string, string>>({});
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [cap, setCap] = useState({ capital: "", riskPct: "" });

  const load = useCallback(() =>
    Promise.all([api<Trade[]>("/api/trades"), api<Settings>("/api/settings")])
      .then(([t, s]) => {
        setTrades(t);
        setSettings(s);
        setCap({ capital: String(s.capital), riskPct: String(s.riskPct) });
      })
      .catch((e) => setMsg({ text: (e as Error).message, err: true })), []);
  useEffect(() => { load(); }, [load]);

  // The local server re-checks prices every 2 minutes in market hours. Reload the table every 30 s.
  // Where no background job runs (Vercel), this page also asks for a check itself, at most every 2 minutes.
  const [autoAt, setAutoAt] = useState<string | null>(null);
  useEffect(() => {
    let lastAsked = 0;
    const checkedAt = () => api<{ at: string } | null>("/api/positions/update").then((r) => {
      if (r?.at) setAutoAt(r.at);
      const age = r?.at ? Date.now() - Date.parse(r.at.replace(" ", "T") + ":00+05:30") : Infinity;
      if (marketOpen() && age > 150e3 && Date.now() - lastAsked > 120e3) {
        lastAsked = Date.now();
        api<{ at: string }>("/api/positions/update", { method: "POST" }).then((u) => { setAutoAt(u.at); load(); }).catch(() => {});
      }
    }).catch(() => {});
    const poll = () => { load(); checkedAt(); };
    checkedAt();
    const t = setInterval(poll, 30e3);
    return () => clearInterval(t);
  }, [load]);

  async function update() {
    setBusy(true);
    setMsg({ text: "Fetching daily prices for open positions…" });
    try {
      const r = await api<{ updated: number; closed: number; filled: number; expired: number; missing: string[]; source: string; growwNote: string | null }>("/api/positions/update", { method: "POST" });
      const src = r.source === "groww" ? " Checked with Groww 5-minute data." : r.growwNote ? ` Groww failed (${r.growwNote}), so daily Yahoo data was used.` : " Checked with daily Yahoo data.";
      const parts = [
        r.filled && `${r.filled} order${r.filled === 1 ? "" : "s"} filled`,
        r.closed && `${r.closed} closed by stop, target or intraday close`,
        r.expired && `${r.expired} order${r.expired === 1 ? "" : "s"} expired unfilled`,
      ].filter(Boolean);
      setMsg({ text: `Checked ${r.updated} order${r.updated === 1 ? "" : "s"} and position${r.updated === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ", nothing changed"}.${src}${r.missing.length ? ` No data for ${r.missing.join(", ")}.` : ""}` });
      await load();
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  }

  async function close(id: string) {
    const v = parseFloat(exits[id] ?? "");
    if (!(v > 0)) { setMsg({ text: "Enter an exit price first.", err: true }); return; }
    try { await api(`/api/trades/${id}`, { method: "PATCH", json: { exit: v } }); await load(); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  async function cancel(id: string) {
    try { await api(`/api/trades/${id}`, { method: "PATCH", json: { cancel: true } }); await load(); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  async function del(id: string) {
    if (confirmDel !== id) { setConfirmDel(id); setTimeout(() => setConfirmDel((c) => (c === id ? null : c)), 4000); return; }
    try { await api(`/api/trades/${id}`, { method: "DELETE" }); setConfirmDel(null); await load(); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  const [setMsgText, setSetMsg] = useState<{ text: string; err?: boolean }>({ text: "" });
  async function saveSettings() {
    try {
      const s = await api<Settings>("/api/settings", { method: "PUT", json: { capital: +cap.capital, riskPct: +cap.riskPct } });
      setSettings(s);
      setSetMsg({ text: `Saved: ₹${s.capital.toLocaleString("en-IN")} capital, ${s.riskPct}% risk per trade.` });
    } catch (e) {
      setSetMsg({ text: (e as Error).message, err: true });
    }
  }

  if (!trades || !settings) return <p className="status">{msg.text ? <span className="err">{msg.text}</span> : <><Spinner />Loading positions…</>}</p>;

  const pending = trades.filter((t) => t.status === "pending").sort((a, b) => b.openedOn.localeCompare(a.openedOn));
  const unfilled = trades.filter((t) => t.status === "cancelled").sort((a, b) => (b.closedOn ?? "").localeCompare(a.closedOn ?? "")).slice(0, 10);
  const open = trades.filter((t) => t.status === "open").sort((a, b) => (b.filledOn ?? b.openedOn).localeCompare(a.filledOn ?? a.openedOn));
  const closed = trades.filter((t) => t.status === "closed").sort((a, b) => (b.closedOn ?? "").localeCompare(a.closedOn ?? ""));
  const real = closed.reduce((s, t) => s + (pnl(t, t.exit) ?? 0), 0);
  const unreal = open.reduce((s, t) => s + (pnl(t, t.lastPrice) ?? 0), 0);
  const wins = closed.filter((t) => (pnl(t, t.exit) ?? 0) > 0).length;

  return (
    <div className="view">
      <div className="tiles">
        <Tile k="Virtual capital" n={rupees(settings.capital + real)} />
        <Tile k="Realised P&L, after charges" n={closed.length ? rupees(real) : "—"} className={tone(real)} />
        <Tile k="Open P&L, after charges" n={open.length ? rupees(unreal) : "—"} className={tone(unreal)} />
        <Tile k="Win rate" n={closed.length ? `${Math.round((wins * 100) / closed.length)}%` : "—"} />
      </div>

      <div className="row">
        <button className="primary" type="button" onClick={update} disabled={busy || !(open.length + pending.length)}>Update prices: check fills, SL and target</button>
        <span className={`meta ${msg.err ? "err" : ""}`}>{busy && <Spinner />}{msg.text}</span>
      </div>
      <p className="note" style={{ margin: 0 }}>
        Prices refresh automatically every 2 minutes in market hours (Mon–Fri 9:15 AM–3:30 PM) and once after the close, while the app is running. In between, the app on your computer looks every 15 seconds whether a price has reached an entry, stop or target.
        {autoAt && ` Last check ${when(autoAt)} IST.`} Yahoo&apos;s NSE prices are usually seconds old; BSE prices can be 15 minutes late.
      </p>

      <section className="panel">
        <h2>Pending orders <span className="meta">waiting for price to reach the entry</span></h2>
        {pending.length ? (
          <div className="tblwrap"><table>
            <thead><tr><th>Stock</th><th>Placed</th><th className="v">Qty</th><th>Fills when</th><th className="v">Last</th><th className="v">SL / Target</th><th>Valid until</th><th /></tr></thead>
            <tbody>
              {pending.map((t) => {
                const gap = t.lastPrice ? ((t.entry - t.lastPrice) / t.lastPrice) * 100 : null;
                return (
                  <tr key={t.id}>
                    <td><b>{t.ticker}</b> <Pill>{side(t)}</Pill><div className="note">{HORIZONS[t.horizon]?.label}</div></td>
                    <td>{when(t.openedAt ?? t.openedOn)}</td>
                    <td className="v">{t.qty}</td>
                    <td>{t.trigger === "above" ? "Price rises to" : "Price falls to"} <b>₹{fmt(t.entry)}</b>{gap != null && <div className="note">{gap >= 0 ? "+" : ""}{fmt(gap, 1)}% from last</div>}</td>
                    <td className="v">{fmt(t.lastPrice)}<div className="note">{when(t.lastChecked)}</div></td>
                    <td className="v">{fmt(t.stop)} / {fmt(t.target)}</td>
                    <td>{t.expiresOn ? `${niceDate(t.expiresOn)}, 3:30 PM` : "Until cancelled"}</td>
                    <td><button type="button" onClick={() => cancel(t.id)}>Cancel order</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <p className="empty">No pending orders.</p>}
        <p className="note">
          An order counts as bought only when a real price bar reaches the entry. If price opened past it, the fill is at the open.
          Unfilled orders expire after 5 sessions (intraday orders after their session) and don&apos;t count in your win rate.
        </p>
        {unfilled.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary className="meta">Orders that didn&apos;t fill ({unfilled.length})</summary>
            <div className="tblwrap"><table>
              <tbody>{unfilled.map((t) => (
                <tr key={t.id}>
                  <td><b>{t.ticker}</b></td>
                  <td>{t.trigger === "above" ? "Needed a rise to" : "Needed a fall to"} ₹{fmt(t.entry)}</td>
                  <td className="v">Last ₹{fmt(t.lastPrice)}</td>
                  <td><Pill>{t.exitReason}</Pill> <span className="meta">{niceDate(t.closedOn)}</span></td>
                  <td><button type="button" onClick={() => del(t.id)}>{confirmDel === t.id ? "Confirm delete" : "Delete"}</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          </details>
        )}
      </section>

      <section className="panel">
        <h2>Open positions</h2>
        {open.length ? (
          <div className="tblwrap"><table>
            <thead><tr><th>Stock</th><th>Filled</th><th className="v">Qty</th><th className="v">Fill price</th><th className="v">Last</th><th className="v">SL / Target</th><th className="v">P&amp;L if sold now</th><th>Close manually</th><th /></tr></thead>
            <tbody>
              {open.map((t) => {
                const p = pnl(t, t.lastPrice), c = charges(t, t.lastPrice);
                return (
                  <tr key={t.id}>
                    <td><b>{t.ticker}</b> <Pill>{side(t)}</Pill><div className="note">{HORIZONS[t.horizon]?.label}</div></td>
                    <td>{when(t.filledAt ?? t.filledOn ?? t.openedOn)}</td>
                    <td className="v">{t.qty}</td>
                    <td className="v">{fmt(costBasis(t))}{t.fillPrice != null && t.fillPrice !== t.entry && <div className="note">planned {fmt(t.entry)}</div>}</td>
                    <td className="v">{fmt(t.lastPrice)}<div className="note">{when(t.lastChecked)}</div></td>
                    <td className="v">{fmt(t.stop)} / {fmt(t.target)}{t.maxSessions && <div className="note">sold after {t.maxSessions} trading days at most</div>}</td>
                    <td className={`v ${tone(p)}`}>{rupees(p)}<div className="note">after ₹{fmt(c)} charges</div></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <input id={`exit-${t.id}`} type="number" step="any" placeholder="Exit ₹" style={{ width: 96 }} aria-label={`Exit price for ${t.ticker}`} value={exits[t.id] ?? ""} onChange={(e) => setExits({ ...exits, [t.id]: e.target.value })} />{" "}
                      <button type="button" onClick={() => close(t.id)}>Close</button>
                    </td>
                    <td><button type="button" onClick={() => del(t.id)}>{confirmDel === t.id ? "Confirm delete" : "Delete"}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <p className="empty">No open positions. <Link href="/">Analyse a stock</Link> and place a paper order; it appears here once price reaches the entry.</p>}
        <p className="note">Run the update after 3:30 PM IST, or any time during the day with Groww connected. It checks every price bar since the fill (5-minute bars with Groww, daily bars otherwise): the first touch of the stop or target closes it there, at the open if price gapped past it. If one bar touched both, or the stop was touched on the fill bar, it counts as a stop. Intraday trades close at the day&apos;s last price once the session ends. Research agent trades close at the end of their 20th trading day if neither level was reached.</p>
      </section>

      <section className="panel">
        <h2>Closed trades</h2>
        {closed.length ? (
          <div className="tblwrap"><table>
            <thead><tr><th>Stock</th><th>Held</th><th className="v">Fill</th><th className="v">Exit</th><th>Outcome</th><th className="v">Gross</th><th className="v">Charges</th><th className="v">Net P&amp;L</th><th className="v">R</th><th /></tr></thead>
            <tbody>
              {closed.map((t) => {
                const p = pnl(t, t.exit), r = rMultiple(t), g = grossPnl(t, t.exit), c = charges(t, t.exit);
                return (
                  <tr key={t.id}>
                    <td><b>{t.ticker}</b><div className="note">{side(t)} · {t.qty} sh · {HORIZONS[t.horizon]?.label}</div></td>
                    <td>{niceDate(t.filledOn ?? t.openedOn)} → {niceDate(t.closedOn)}</td>
                    <td className="v">{fmt(costBasis(t))}</td>
                    <td className="v">{fmt(t.exit)}</td>
                    <td><Pill>{t.exitReason}</Pill></td>
                    <td className={`v ${tone(g)}`}>{rupees(g)}</td>
                    <td className="v">{rupees(c == null ? null : -c)}</td>
                    <td className={`v ${tone(p)}`}><b>{rupees(p)}</b></td>
                    <td className={`v ${tone(r)}`}>{fmt(r, 1)}</td>
                    <td><button type="button" onClick={() => del(t.id)}>{confirmDel === t.id ? "Confirm delete" : "Delete"}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <p className="empty">Closed trades appear here once a stop-loss or target is hit, or you close one manually.</p>}
      </section>

      <section className="panel">
        <h2>Settings</h2>
        <div className="row">
          <label htmlFor="cap">Virtual capital ₹</label>
          <input id="cap" type="number" min={1000} step={1000} style={{ width: 140 }} value={cap.capital} onChange={(e) => setCap({ ...cap, capital: e.target.value })} />
          <label htmlFor="risk">Risk per trade %</label>
          <input id="risk" type="number" min={0.1} max={100} step={0.1} style={{ width: 80 }} value={cap.riskPct} onChange={(e) => setCap({ ...cap, riskPct: e.target.value })} />
          <button type="button" onClick={saveSettings}>Save</button>
          <span className={`meta ${setMsgText.err ? "err" : ""}`} role="status">{setMsgText.text}</span>
        </div>
        {+cap.riskPct > 5 && (
          <p className="banner" style={{ marginTop: 8 }}>
            At {cap.riskPct}% per trade, {Math.ceil(Math.log(0.5) / Math.log(1 - +cap.riskPct / 100))} stop-losses in a row would halve your capital.
            Most traders keep this at 1–2%, but it&apos;s your paper account to experiment with.
          </p>
        )}
        <p className="note">Quantity is suggested so that hitting the stop-loss loses only this % of your capital. It&apos;s also capped so one trade never uses more than your whole capital.</p>
      </section>

      <ChargesPanel trades={trades} settings={settings} onSaved={load} />

      <GrowwPanel />
    </div>
  );
}
