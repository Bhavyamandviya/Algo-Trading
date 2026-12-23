"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import CandleChart from "@/components/CandleChart";
import { MetricTable, Pill, Points, Score, Spinner, api } from "@/components/ui";
import { dayInfo, niceDate } from "@/lib/dates";
import { fmt, httpsOnly, rupees, tone } from "@/lib/format";
import { breakEvenMove, tradeCharges } from "@/lib/charges";
import { side, suggestQty } from "@/lib/trades";
import { useClient } from "@/lib/useClient";
import { HORIZONS, HORIZON_KEYS, type Analysis, type Horizon, type LiveQuote, type Settings, type Trade } from "@/lib/types";

function Routine() {
  const kind = useClient(() => dayInfo().kind);
  if (!kind) return null;
  if (kind === "review")
    return <div className="routine"><b>Saturday routine</b><ol><li><Link href="/positions">Update positions</Link> one last time</li><li>Open the <Link href="/review">Weekly review</Link></li><li>Write the review and note next week&apos;s rules</li></ol></div>;
  if (kind === "prep")
    return <div className="routine"><b>Sunday routine</b><ol><li>Update your <Link href="/prep">watchlist</Link></li><li>Press Prepare next week</li><li>Analyse the top-ranked stocks in each holding period</li></ol></div>;
  return <div className="routine"><b>Daily routine, Mon–Fri</b><ol><li>Analyse 1–3 ideas from your prep list</li><li>Add the ones you&apos;d take as paper trades</li><li>After 3:30 PM, <Link href="/positions">update positions</Link></li></ol></div>;
}

function LivePanel({ q }: { q: LiveQuote }) {
  const buy = q.totalBuyQty ?? 0, sell = q.totalSellQty ?? 0;
  const rows = Math.max(q.depth.buy.length, q.depth.sell.length);
  return (
    <section className="grid2">
      <div className="panel">
        <h2>Live market <span className="meta">Groww · NSE</span></h2>
        <div className="tblwrap"><table><tbody>
          <tr><td>Last traded</td><td className="v">₹{fmt(q.price)} <span className={tone(q.changePct)}>{q.changePct != null ? `${q.changePct >= 0 ? "+" : ""}${fmt(q.changePct)}%` : ""}</span></td></tr>
          <tr><td>Open / high / low</td><td className="v">{fmt(q.open)} / {fmt(q.high)} / {fmt(q.low)}</td></tr>
          <tr><td>Previous close</td><td className="v">{fmt(q.prevClose)}</td></tr>
          <tr><td>VWAP (today&apos;s average price)</td><td className="v">{fmt(q.avgPrice)} {q.price != null && q.avgPrice != null && <Pill>{q.price >= q.avgPrice ? "Bullish" : "Bearish"}</Pill>}</td></tr>
          <tr><td>Volume</td><td className="v">{q.volume != null ? q.volume.toLocaleString("en-IN") : "—"}</td></tr>
          <tr><td>Circuit limits</td><td className="v">{fmt(q.lowerCircuit)} – {fmt(q.upperCircuit)}</td></tr>
          <tr><td>52-week range</td><td className="v">{fmt(q.week52Low)} – {fmt(q.week52High)}</td></tr>
          <tr><td>Pending buy vs sell qty</td><td className="v">{buy.toLocaleString("en-IN")} / {sell.toLocaleString("en-IN")} {buy + sell > 0 && <Pill>{buy > sell * 1.2 ? "Bullish" : sell > buy * 1.2 ? "Bearish" : "Neutral"}</Pill>}</td></tr>
        </tbody></table></div>
        {q.time && <p className="note">Last trade {new Date(q.time).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</p>}
      </div>
      <div className="panel">
        <h2>Order book, top 5</h2>
        {rows ? (
          <div className="tblwrap"><table>
            <thead><tr><th className="v">Bid qty</th><th className="v">Bid</th><th className="v">Ask</th><th className="v">Ask qty</th></tr></thead>
            <tbody>{Array.from({ length: rows }, (_, i) => (
              <tr key={i}>
                <td className="v">{q.depth.buy[i]?.quantity.toLocaleString("en-IN") ?? ""}</td>
                <td className="v up">{q.depth.buy[i] ? fmt(q.depth.buy[i].price) : ""}</td>
                <td className="v down">{q.depth.sell[i] ? fmt(q.depth.sell[i].price) : ""}</td>
                <td className="v">{q.depth.sell[i]?.quantity.toLocaleString("en-IN") ?? ""}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <p className="meta">No order book outside market hours.</p>}
      </div>
    </section>
  );
}

export default function AnalyseView() {
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [exchange, setExchange] = useState<"NSE" | "BSE">("NSE");
  const [horizon, setHorizon] = useState<Horizon>((HORIZON_KEYS as string[]).includes(params.get("h") ?? "") ? (params.get("h") as Horizon) : "1-3m");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ msg: string; err?: boolean }>({ msg: "" });
  const [a, setA] = useState<Analysis | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState({ entry: "", stop: "", target: "", qty: "", thesis: "" });
  const [addMsg, setAddMsg] = useState("");
  const autoRan = useRef(false);

  useEffect(() => { api<Settings>("/api/settings").then(setSettings).catch(() => {}); }, []);

  const run = useCallback(async (query: string, h: Horizon, ex: "NSE" | "BSE") => {
    if (!query.trim()) return;
    setBusy(true);
    setAddMsg("");
    setStatus({ msg: `Researching ${query.toUpperCase()}: fetching prices, computing indicators, then the AI researches it. About a minute…` });
    try {
      const r = await api<Analysis>("/api/analyse", { method: "POST", json: { query, exchange: ex, horizon: h } });
      setA(r);
      setForm({ entry: String(r.setup.entry), stop: String(r.setup.stop), target: String(r.setup.target), qty: "", thesis: [r.setup.rationale, r.view].filter(Boolean).join(" ") });
      setStatus(r.aiError
        ? { msg: `Prices and indicators loaded, but the AI research failed: ${r.aiError}`, err: true }
        : { msg: `Analysis for ${r.name} ready. Check the sources before you trade on paper.` });
    } catch (e) {
      setStatus({ msg: (e as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!autoRan.current && params.get("q")) { autoRan.current = true; run(params.get("q")!, horizon, exchange); }
  }, [params, run, horizon, exchange]);

  const e = +form.entry, s = +form.stop, t = +form.target;
  const suggested = settings && e > 0 && s > 0 ? suggestQty(settings.capital, settings.riskPct, e, s) : null;
  const rr = e && s && t && e !== s ? Math.abs(t - e) / Math.abs(e - s) : null;
  const qty = form.qty ? parseInt(form.qty, 10) : suggested;

  async function addTrade() {
    if (!a) return;
    setAddMsg("");
    try {
      const tr = await api<Trade>("/api/trades", { method: "POST", json: { analysis: a, entry: e, stop: s, target: t, qty, thesis: form.thesis } });
      setAddMsg(tr.status === "open"
        ? `Bought ${qty} × ${a.ticker} at ₹${fmt(tr.fillPrice)} (live price). Track it under Positions.`
        : `Order placed: ${side(tr) === "Long" ? "buy" : "sell short"} ${qty} × ${a.ticker} when price ${tr.trigger === "above" ? "rises" : "falls"} to ₹${fmt(e)}. Valid until ${niceDate(tr.expiresOn)}, 3:30 PM. It counts as a trade only if that happens.`);
    } catch (err) {
      setAddMsg((err as Error).message);
    }
  }

  return (
    <div className="view">
      <Routine />
      <form className="search" onSubmit={(ev) => { ev.preventDefault(); run(q, horizon, exchange); }}>
        <input type="text" id="q" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="NSE symbol or company, e.g. RELIANCE" autoComplete="off" aria-label="Stock" />
        <select id="ex" value={exchange} onChange={(ev) => setExchange(ev.target.value as "NSE" | "BSE")} aria-label="Exchange"><option>NSE</option><option>BSE</option></select>
        <select id="hz" value={horizon} onChange={(ev) => setHorizon(ev.target.value as Horizon)} aria-label="Holding period">
          {HORIZON_KEYS.map((h) => <option key={h} value={h}>{HORIZONS[h].label}</option>)}
        </select>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Analysing…" : "Analyse"}</button>
      </form>
      <div className={`status ${status.err ? "err" : ""}`} role="status">{busy && <Spinner />}{status.msg}</div>

      {!a && !busy && (
        <section className="panel">
          <h2>How it works</h2>
          <ol className="pts">
            <li>Type an NSE symbol or company name and pick how long you&apos;d hold.</li>
            <li>Real daily prices from Yahoo Finance give the chart, moving averages, RSI, MACD, money flow index and pivots. With Groww connected you also get the live price, order book, VWAP and a 5-minute chart.</li>
            <li>The AI (Claude with web search, or a free model fed with BSE results and Google News headlines) adds fundamentals, money flow, news, peers and upcoming results, then suggests a paper-trade setup.</li>
            <li>Adjust the levels, write why you&apos;re taking it, and place a paper order. It becomes a trade only when real prices reach your entry.</li>
          </ol>
        </section>
      )}

      {a && (
        <>
          <section className="summary">
            <div className="panel id">
              <p className="name">{a.name}</p>
              <div className="meta">{[a.ticker, a.exchange, a.sector, a.industry].filter(Boolean).join(" · ")}</div>
              <div className="price">₹{fmt(a.price)}<span className={`chg ${tone(a.changePct)}`}>{a.changePct != null ? `${a.changePct >= 0 ? "+" : ""}${fmt(a.changePct)}%` : ""}</span></div>
              <div style={{ marginTop: 8 }}><Pill>{a.bias}</Pill> <span className="meta">Close of {a.asOf} · {HORIZONS[a.horizon].label}</span></div>
            </div>
            <Score title="Technical" value={a.scores.technical} />
            <Score title="Fundamental" value={a.scores.fundamental} />
            <Score title="Money flow" value={a.scores.moneyFlow} />
          </section>

          {a.growwError && <div className="banner">Groww live data unavailable: {a.growwError} Showing Yahoo Finance data instead.</div>}

          {a.live && <LivePanel q={a.live} />}

          {a.intraday && (
            <section className="panel">
              <h2>5-minute chart, {niceDate(a.intraday.date)} <span className="meta">Groww</span></h2>
              <div className="chartbox">
                <CandleChart
                  intraday
                  candles={a.intraday.candles}
                  overlays={[{ label: "VWAP", color: "var(--warn)", values: a.intraday.vwap }]}
                  setup={a.horizon === "intraday" ? { entry: e, stop: s, target: t, rationale: "" } : undefined}
                  levels={[
                    { label: "OR high", value: a.intraday.orHigh, color: "var(--muted)" },
                    { label: "OR low", value: a.intraday.orLow, color: "var(--muted)" },
                  ]}
                />
              </div>
              <p className="note">
                Opening range (first 15 min) {fmt(a.intraday.orLow)} – {fmt(a.intraday.orHigh)} · VWAP {fmt(a.intraday.vwap[a.intraday.vwap.length - 1])}
                {a.intraday.prevDay && ` · Previous day high ${fmt(a.intraday.prevDay.high)}, low ${fmt(a.intraday.prevDay.low)}, close ${fmt(a.intraday.prevDay.close)}`}
              </p>
            </section>
          )}

          <section className="panel">
            <h2>Daily chart, last 6 months <span className="meta">Yahoo Finance</span></h2>
            <div className="chartbox">
              <CandleChart
                candles={a.candles}
                overlays={[{ label: "20 DMA", color: "var(--warn)", values: a.overlays.sma20 }, { label: "50 DMA", color: "var(--accent)", values: a.overlays.sma50 }]}
                setup={{ entry: e, stop: s, target: t, rationale: "" }}
              />
            </div>
          </section>

          <section className="panel">
            <h2>Paper trade setup</h2>
            <div className="setup">
              <label>Entry<input id="entry" type="number" step="any" value={form.entry} onChange={(ev) => setForm({ ...form, entry: ev.target.value })} /></label>
              <label>Stop-loss<input id="stop" type="number" step="any" value={form.stop} onChange={(ev) => setForm({ ...form, stop: ev.target.value })} /></label>
              <label>Target<input id="target" type="number" step="any" value={form.target} onChange={(ev) => setForm({ ...form, target: ev.target.value })} /></label>
              <label>Quantity<input id="qty" type="number" min={1} step={1} placeholder={suggested ? String(suggested) : ""} value={form.qty} onChange={(ev) => setForm({ ...form, qty: ev.target.value })} /></label>
              <label>Risk : reward<input id="rr" readOnly tabIndex={-1} value={rr ? `1 : ${fmt(rr, 1)}` : "—"} /></label>
            </div>
            {settings && suggested && (
              <p className="meta" style={{ margin: "0 0 8px" }}>
                Suggested {suggested} shares: risking {rupees((settings.capital * settings.riskPct) / 100)} ({settings.riskPct}% of {rupees(settings.capital)}) with ₹{fmt(Math.abs(e - s))} per share to the stop.
                {a.horizon === "intraday" && " Intraday trades close at the day's close when you update positions."}
              </p>
            )}
            {qty && e > 0 && s > 0 && t > 0 && (() => {
              const intra = a.horizon === "intraday";
              const tr = { qty, horizon: a.horizon, entry: e, target: t };
              const atTarget = tradeCharges(tr, e, t).total, atStop = tradeCharges(tr, e, s).total;
              const be = breakEvenMove(qty, e, intra);
              const reward = Math.abs(t - e) * qty, risk = Math.abs(e - s) * qty;
              return (
                <p className="meta" style={{ margin: "0 0 8px" }}>
                  Charges for {qty} shares ({intra ? "intraday" : "delivery"}): about ₹{fmt(atTarget)} round trip. Price must move ₹{fmt(be)} a share ({fmt((be / e) * 100)}%) just to break even.
                  At target you keep <b className="up">{rupees(reward - atTarget)}</b>; at the stop you lose <b className="down">{rupees(risk + atStop)}</b>.
                </p>
              );
            })()}
            {!!a.ruleWarnings?.length && (
              <div className="banner" style={{ marginBottom: 10 }}>
                <b>This setup breaks {a.ruleWarnings.length === 1 ? "one of your lessons" : `${a.ruleWarnings.length} of your lessons`}:</b>
                <ul className="pts" style={{ marginTop: 6 }}>{a.ruleWarnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </div>
            )}
            <label className="meta" htmlFor="thesis">Why I&apos;m taking this trade (used in the Saturday review)</label>
            <textarea id="thesis" value={form.thesis} onChange={(ev) => setForm({ ...form, thesis: ev.target.value })} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" type="button" onClick={addTrade}>Place paper order</button>
              <span className="meta">{addMsg}</span>
            </div>
          </section>

          {(a.view || a.patterns.length > 0 || a.catalysts.length > 0) && (
            <section className="panel">
              <h2>Analyst view</h2>
              {a.view && <p style={{ margin: "0 0 12px", maxWidth: "80ch" }}>{a.view}</p>}
              <div className="grid2">
                <div><p className="sub">Patterns spotted</p><Points items={a.patterns} /></div>
                <div><p className="sub">Upcoming events</p><Points items={a.catalysts} /></div>
              </div>
            </section>
          )}

          <section className="grid2">
            <div className="panel"><h2>Technicals <span className="meta">from daily prices</span></h2><MetricTable rows={a.technicals} /></div>
            <div className="panel"><h2>Fundamentals</h2><MetricTable rows={a.fundamentals} /></div>
          </section>
          <section className="grid2">
            <div className="panel"><h2>Money flow &amp; ownership</h2><MetricTable rows={a.moneyFlow} /></div>
            <div className="panel">
              <h2>Bull vs bear case</h2>
              <p className="sub up">For</p><Points items={a.bull} />
              <p className="sub down" style={{ marginTop: 12 }}>Against</p><Points items={a.bear} />
            </div>
          </section>
          <section className="grid2">
            <div className="panel">
              <h2>News &amp; sentiment {a.sentiment && <Pill>{a.sentiment}</Pill>}</h2>
              {a.news.length ? (
                <div className="tblwrap"><table><tbody>
                  {a.news.map((n, i) => (
                    <tr key={i}>
                      <td style={{ whiteSpace: "nowrap" }}>{n.date}</td>
                      <td>{httpsOnly(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{n.headline}</a> : n.headline}</td>
                      <td className="s"><Pill>{n.impact}</Pill></td>
                    </tr>
                  ))}
                </tbody></table></div>
              ) : <p className="meta">No news returned.</p>}
            </div>
            <div className="panel">
              <h2>Peer comparison</h2>
              {a.peers.length ? (
                <div className="tblwrap"><table>
                  <thead><tr><th>Company</th><th className="v">P/E</th><th className="v">ROE</th><th className="v">1Y</th></tr></thead>
                  <tbody>{a.peers.map((p, i) => <tr key={i}><td>{p.name}</td><td className="v">{p.pe}</td><td className="v">{p.roe}</td><td className="v">{p.chg1y}</td></tr>)}</tbody>
                </table></div>
              ) : <p className="meta">No peers returned.</p>}
            </div>
          </section>
          {a.sources.length > 0 && (
            <section className="panel">
              <h2>Sources {a.researchBy && <span className="meta">research by {a.researchBy}</span>}</h2>
              <ul className="pts">{a.sources.map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noopener noreferrer">{x.title || x.url}</a></li>)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
