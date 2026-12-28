"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import CandleChart from "@/components/CandleChart";
import { Feed, FnoPanel, Quarters, SetupTable } from "@/components/DeepData";
import { MetricTable, Pill, Points, Score, Spinner, api } from "@/components/ui";
import { dayInfo, marketOpen, niceDate, todayIST } from "@/lib/dates";
import { fmt, httpsOnly, rupees, tone } from "@/lib/format";
import { breakEvenMove, tradeCharges } from "@/lib/charges";
import { side, suggestQty } from "@/lib/trades";
import { useClient } from "@/lib/useClient";
import type { PatternHit } from "@/lib/patterns";
import { HORIZONS, HORIZON_KEYS, type Analysis, type Horizon, type LiveQuote, type Scenario, type Settings, type Trade } from "@/lib/types";

function Routine() {
  const kind = useClient(() => dayInfo().kind);
  if (!kind) return null;
  if (kind === "review")
    return <div className="routine"><b>Saturday routine</b><ol><li><Link href="/positions">Update positions</Link> one last time</li><li>Open the <Link href="/review">Weekly review</Link></li><li>Write the review and note next week&apos;s rules</li></ol></div>;
  if (kind === "prep")
    return <div className="routine"><b>Sunday routine</b><ol><li>Update your <Link href="/prep">watchlist</Link></li><li>Press Prepare next week</li><li>Analyse the top-ranked stocks in each holding period</li></ol></div>;
  return <div className="routine"><b>Daily routine, Mon–Fri</b><ol><li>Analyse 1–3 ideas from your prep list</li><li>Add the ones you&apos;d take as paper trades</li><li>After 3:30 PM, <Link href="/positions">update positions</Link></li></ol></div>;
}

/** How a pattern did before in this stock, against the "any day" baseline. */
function pastRecord(h: PatternHit) {
  const p = h.history;
  if (!p) return { text: h.bias === "Neutral" ? "Neutral pattern: no direction to test" : "", verdict: "" };
  if (!p.n) return { text: "Never seen before in the stored history", verdict: "" };
  const way = h.bias === "Bullish" ? "higher" : "lower";
  const text = `${p.n} times before: ${way} ${p.days} session${p.days === 1 ? "" : "s"} later in ${p.winRate}% (avg ${p.avgMovePct >= 0 ? "+" : ""}${fmt(p.avgMovePct)}%), vs ${p.baseRate}% on any day`;
  const edge = p.winRate - p.baseRate;
  const verdict = p.n < 10 ? "Too few to judge" : edge >= 10 ? "Better than chance" : edge <= -10 ? "Worse than chance" : "No real edge";
  return { text, verdict };
}

function ChartReading({ r, forming }: { r: NonNullable<Analysis["chartRead"]>; forming?: string }) {
  return (
    <section className="panel">
      <h2>Chart reading <span className="meta">found by rules in code from ~5 years of daily bars, not by the AI</span></h2>
      <p style={{ margin: "0 0 6px" }}><b>Structure:</b> {r.structure}</p>
      {r.stage && <p style={{ margin: "0 0 10px" }}><b>Weinstein stage (weekly):</b> {r.stage}</p>}
      {r.hits.length ? (
        <div className="tblwrap"><table>
          <thead><tr><th>Pattern</th><th>What it means</th><th>This stock&apos;s past record</th></tr></thead>
          <tbody>
            {r.hits.map((h, i) => {
              const rec = pastRecord(h);
              return (
                <tr key={i}>
                  <td style={{ whiteSpace: "nowrap" }}>{h.name}<div className="note">{h.kind} · {niceDate(h.date)}</div><Pill>{h.bias}</Pill>{h.status && <div className="note">{h.status}</div>}</td>
                  <td>{h.detail}</td>
                  <td>{rec.text}{rec.verdict && <div style={{ marginTop: 4 }}><Pill>{rec.verdict}</Pill></div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      ) : <p className="meta">No candlestick, breakout or chart pattern in the last few sessions.</p>}
      {forming && <p className="note" style={{ marginTop: 8 }}>Today&apos;s candle ({niceDate(forming)}) is still forming until the 3:30 PM close, so patterns dated today, and the confirmed/failed status of yesterday&apos;s, can still change.</p>}
      {r.zones.length > 0 && (
        <p className="note" style={{ marginTop: 8 }}>
          Zones (clusters of swing highs and lows over the last year): {r.zones.map((z) => `${z.kind.toLowerCase()} ${fmt(z.low)}–${fmt(z.high)} (${z.touches} turns)`).join(" · ")}
        </p>
      )}
      <p className="note">
        &quot;Past record&quot; counts every earlier time the same pattern appeared in this stock and checks where price was a set number of sessions later.
        Compare it with the &quot;any day&quot; figure: if they are close, the pattern added nothing. Under 10 cases proves very little.
      </p>
    </section>
  );
}

function Scenarios({ a, onUse }: { a: Analysis; onUse: (x: Scenario) => void }) {
  if (!a.scenarios?.length && !a.uncertainty?.length) return null;
  return (
    <section className="panel">
      <h2>Scenarios, not a buy/sell call {a.confidence && <span className="meta">· confidence: {a.confidence}</span>}</h2>
      <div className="grid2">
        {a.scenarios?.map((x, i) => (
          <div key={i} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 12 }}>
            <p className="sub"><Pill>{x.bias}</Pill> {x.name}</p>
            <p style={{ margin: "4px 0" }}><b>If:</b> {x.trigger}</p>
            <p className="meta" style={{ margin: "4px 0" }}>Entry ₹{fmt(x.entry)} · stop ₹{fmt(x.stop)} · target ₹{fmt(x.target)} · reward:risk <b>{fmt(x.rr, 1)}</b>{x.rr < 2 ? " (under 2: weak)" : ""}</p>
            {x.invalidation && <p style={{ margin: "4px 0" }}><b>Wrong if:</b> {x.invalidation}</p>}
            {x.odds && <p className="meta" style={{ margin: "4px 0" }}>Odds vs the other path: {x.odds}</p>}
            <button type="button" className="mini" onClick={() => onUse(x)}>Use these levels</button>
          </div>
        ))}
      </div>
      {!!a.uncertainty?.length && (<><p className="sub" style={{ marginTop: 12 }}>What could make this wrong</p><Points items={a.uncertainty} /></>)}
    </section>
  );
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
  const [show, setShow] = useState({ zones: true, lines: true, bb: false, st: false, ema200: false });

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
            <li>Real daily prices from Yahoo Finance (kept in a local store, about 5 years per stock) give the daily and weekly charts, moving averages, RSI, MACD, ADX, Supertrend, Bollinger Bands, Stochastic and pivots.</li>
            <li>Rules in code read the chart: support/resistance zones, trendlines, candlestick and chart patterns, trend structure and stage, and how each pattern worked out before in the same stock.</li>
            <li>For intraday, a 5-minute chart with VWAP and its bands (Groww when connected, otherwise Yahoo).</li>
            <li>The AI (Claude with web search, or a free model fed with BSE results and Google News headlines) adds fundamentals, money flow, news, peers and upcoming results, then lays out a bullish and a bearish scenario with levels, reward:risk and what could make it wrong. It does not give a plain buy/sell call.</li>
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
              <h2>5-minute chart, {niceDate(a.intraday.date)} <span className="meta">{a.intraday.source ?? "Groww"}</span></h2>
              <div className="chartbox">
                <CandleChart
                  intraday
                  candles={a.intraday.candles}
                  overlays={[
                    { label: "VWAP", color: "var(--warn)", values: a.intraday.vwap },
                    ...(a.intraday.bands ? [
                      { label: "+1σ", color: "var(--muted)", values: a.intraday.bands.up1 }, { label: "−1σ", color: "var(--muted)", values: a.intraday.bands.lo1 },
                      { label: "+2σ", color: "var(--accent)", values: a.intraday.bands.up2 }, { label: "−2σ", color: "var(--accent)", values: a.intraday.bands.lo2 },
                    ] : []),
                  ]}
                  setup={a.horizon === "intraday" ? { entry: e, stop: s, target: t, rationale: "" } : undefined}
                  levels={[
                    { label: "OR high", value: a.intraday.orHigh, color: "var(--muted)" },
                    { label: "OR low", value: a.intraday.orLow, color: "var(--muted)" },
                  ]}
                />
              </div>
              <p className="note">
                Opening range (first 15 min) {fmt(a.intraday.orLow)} – {fmt(a.intraday.orHigh)} · VWAP {fmt(a.intraday.vwap[a.intraday.vwap.length - 1])}
                {a.intraday.bands && ` (bands: price beyond ±2σ is stretched for the day; ±1σ is the usual range)`}
                {a.intraday.prevDay && ` · Previous day high ${fmt(a.intraday.prevDay.high)}, low ${fmt(a.intraday.prevDay.low)}, close ${fmt(a.intraday.prevDay.close)}`}
              </p>
            </section>
          )}

          <section className="panel">
            <h2>Daily chart, last 6 months <span className="meta">Yahoo Finance, stored locally</span></h2>
            {a.chartRead && (
              <div className="row" style={{ gap: 14, marginBottom: 6, flexWrap: "wrap" }}>
                {([["zones", "Support/resistance zones"], ["lines", "Trendlines"], ["bb", "Bollinger Bands"], ["st", "Supertrend"], ["ema200", "200 EMA"]] as const).map(([k, l]) => (
                  <label key={k} className="meta" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                    <input type="checkbox" checked={show[k]} onChange={() => setShow({ ...show, [k]: !show[k] })} />{l}
                  </label>
                ))}
              </div>
            )}
            <div className="chartbox">
              <CandleChart
                candles={a.candles}
                overlays={[
                  { label: "20 DMA", color: "var(--warn)", values: a.overlays.sma20 },
                  { label: "50 DMA", color: "var(--accent)", values: a.overlays.sma50 },
                  ...(show.ema200 && a.overlays.ema200 ? [{ label: "200 EMA", color: "var(--ink)", values: a.overlays.ema200 }] : []),
                  ...(show.bb && a.overlays.bbUpper && a.overlays.bbLower ? [{ label: "BB upper", color: "var(--muted)", values: a.overlays.bbUpper }, { label: "BB lower", color: "var(--muted)", values: a.overlays.bbLower }] : []),
                  ...(show.st && a.overlays.supertrend ? [{ label: "Supertrend", color: "var(--violet)", values: a.overlays.supertrend }] : []),
                ]}
                setup={{ entry: e, stop: s, target: t, rationale: "" }}
                zones={show.zones ? (a.chartRead?.zones ?? []).map((z) => ({ label: `${z.kind} ${fmt(z.low, 0)}–${fmt(z.high, 0)}`, low: z.low, high: z.high, color: z.kind === "Support" ? "var(--up)" : "var(--down)" })) : []}
                lines={show.lines ? (a.chartRead?.lines ?? []).map((l) => ({ ...l, label: l.label, color: l.kind === "Support" ? "var(--up)" : "var(--down)", dashed: l.broken })) : []}
              />
            </div>
            {show.lines && !!a.chartRead?.lines.length && <p className="note">Trendlines join swing lows (rising support) or swing highs (falling resistance); dashed means price has closed through it.</p>}
          </section>

          {a.weekly && a.weekly.candles.length > 10 && (
            <section className="panel">
              <h2>Weekly chart, last 2 years <span className="meta">the bigger trend: check it before the daily chart</span></h2>
              <div className="chartbox">
                <CandleChart
                  label="Weekly price chart"
                  candles={a.weekly.candles}
                  overlays={[{ label: "10-week avg", color: "var(--warn)", values: a.weekly.sma10 }, { label: "30-week avg", color: "var(--accent)", values: a.weekly.sma30 }]}
                />
              </div>
            </section>
          )}

          {a.chartRead && <ChartReading r={a.chartRead} forming={marketOpen() && a.candles.at(-1)?.date === todayIST() ? todayIST() : undefined} />}

          {!!a.setups?.length && <SetupTable rows={a.setups} />}

          <Scenarios a={a} onUse={(x) => setForm({ ...form, entry: String(x.entry), stop: String(x.stop), target: String(x.target), thesis: `${x.name}: ${x.trigger}${x.invalidation ? ` Wrong if: ${x.invalidation}` : ""}` })} />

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
          <Quarters a={a} />
          {a.fno && <FnoPanel f={a.fno} />}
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
          {!!a.feed?.length && <Feed items={a.feed} />}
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
