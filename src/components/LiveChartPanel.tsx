"use client";
import type { IChartApi, IPriceLine, ISeriesApi, ISeriesMarkersPluginApi, Time, UTCTimestamp } from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pill, api } from "@/components/ui";
import { marketOpen, todayIST } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { costBasis, isLong, pnl, side } from "@/lib/trades";
import type { Candle, Trade } from "@/lib/types";

interface Live { date: string; bars: (Candle & { time: string })[]; vwap: number[] | null; price: number; at: string }
interface Parts { chart: IChartApi; candles: ISeriesApi<"Candlestick">; vwap: ISeriesApi<"Line">; volume: ISeriesApi<"Histogram">; marks: ISeriesMarkersPluginApi<Time>; lines: IPriceLine[]; shown: string }

const NIFTY = "^NSEI";
const EVERY = 10e3;
// The chart library has no time zones, so Indian time is handed over as if it were UTC.
const at = (day: string, time: string) => (Date.parse(`${day}T${time}:00Z`) / 1000) as UTCTimestamp;
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const tradingView = (symbol: string) => `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(symbol === NIFTY ? "NSE:NIFTY" : `${symbol.endsWith(".BO") ? "BSE" : "NSE"}:${symbol.replace(/\.(NS|BO)$/, "").replace(/[&-]/g, "_")}`)}`;
const reached = (t: Trade, p: number) => t.status === "pending" ? (t.trigger === "above" ? p >= t.entry : p <= t.entry) : t.status === "open" && (isLong(t) ? p <= t.stop || p >= t.target : p >= t.stop || p <= t.target);

/** Live candles for the trade being followed, with its entry, stop and target, refreshed every 10 seconds. */
export default function LiveChartPanel() {
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null), parts = useRef<Parts | null>(null), asked = useRef(0);
  const [ready, setReady] = useState(0);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [picked, setPicked] = useState<string | null>(null); // null follows the newest trade by itself
  const [minutes, setMinutes] = useState<1 | 5>(5);
  const [data, setData] = useState<{ key: string; live: Live; age: number; got: number } | null>(null);
  const [err, setErr] = useState("");

  const loadTrades = useCallback(() => api<Trade[]>("/api/trades").then(setTrades).catch(() => {}), []);
  useEffect(() => { loadTrades(); const t = setInterval(loadTrades, 30e3); return () => clearInterval(t); }, [loadTrades]);

  const today = todayIST();
  const list = trades.filter((t) => t.status === "open" || t.status === "pending" || (t.horizon === "intraday" && t.openedOn === today && t.status === "closed"))
    .sort((a, b) => rank(a) - rank(b) || (b.openedAt ?? b.openedOn).localeCompare(a.openedAt ?? a.openedOn));
  const auto = list.find((t) => t.horizon === "intraday" && t.status !== "closed");
  const trade = picked === NIFTY ? undefined : list.find((t) => t.id === picked) ?? auto;
  const symbol = trade?.symbol ?? NIFTY, key = `${symbol}|${minutes}`;

  useEffect(() => {
    let on = true;
    const load = () => {
      if (document.hidden) return;
      api<Live>(`/api/live?symbol=${encodeURIComponent(symbol)}&minutes=${minutes}`)
        .then((live) => { if (!on) return; const got = Date.now(); setData({ key: `${symbol}|${minutes}`, live, got, age: Math.max(0, Math.round((got - Date.parse(live.at)) / 1000)) }); setErr(""); })
        .catch((e) => { if (on) setErr((e as Error).message); });
    };
    load();
    const t = setInterval(() => { if (marketOpen()) load(); }, EVERY);
    document.addEventListener("visibilitychange", load);
    return () => { on = false; clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [symbol, minutes]);

  const live = data?.key === key ? data.live : null, got = data?.got ?? 0;

  // The moment the price reaches a level, ask for a full check instead of waiting for the next one.
  useEffect(() => {
    if (!live || !trade || !marketOpen() || !reached(trade, live.price) || got - asked.current < 20e3) return;
    asked.current = got;
    api("/api/positions/update", { method: "POST" }).then(loadTrades).catch(() => {});
  }, [live, got, trade, loadTrades]);

  // Build the chart once the page and theme are known; rebuild it when the theme changes.
  useEffect(() => {
    if (!theme || !box.current) return;
    const el = box.current;
    let gone = false, chart: IChartApi | null = null;
    import("lightweight-charts").then((lc) => {
      if (gone) return;
      const line = css("--line"), up = css("--up"), down = css("--down");
      chart = lc.createChart(el, {
        autoSize: true,
        layout: { background: { color: "transparent" }, textColor: css("--muted"), fontSize: 11 },
        grid: { vertLines: { color: line }, horzLines: { color: line } },
        rightPriceScale: { borderColor: line }, timeScale: { borderColor: line, timeVisible: true, secondsVisible: false },
        crosshair: { mode: lc.CrosshairMode.Normal },
      });
      const candles = chart.addSeries(lc.CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false });
      const vwap = chart.addSeries(lc.LineSeries, { color: css("--violet"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      const volume = chart.addSeries(lc.HistogramSeries, { priceScaleId: "", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
      volume.priceScale().applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
      parts.current = { chart, candles, vwap, volume, marks: lc.createSeriesMarkers(candles, []), lines: [], shown: "" };
      setReady((n) => n + 1);
    }).catch(() => { if (!gone) setErr("The chart couldn't load. Reload the page."); });
    return () => { gone = true; parts.current = null; chart?.remove(); };
  }, [theme]);

  useEffect(() => {
    const p = parts.current;
    if (!p || !ready) return;
    const bars = live?.bars ?? [], up = css("--up"), down = css("--down"), accent = css("--accent");
    // Levels must stay in view even when the price is far from them (intraday trades only).
    const near = trade?.horizon === "intraday" ? [trade.entry, trade.stop, trade.target] : [];
    p.candles.applyOptions({
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const r = original();
        return r?.priceRange && near.length ? { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...near), maxValue: Math.max(r.priceRange.maxValue, ...near) } } : r;
      },
    });
    p.candles.setData(bars.map((b) => ({ time: at(b.date, b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    p.vwap.setData(live?.vwap ? bars.map((b, i) => ({ time: at(b.date, b.time), value: live.vwap![i] })) : []);
    p.volume.setData(bars.map((b) => ({ time: at(b.date, b.time), value: b.volume, color: `${b.close >= b.open ? up : down}55` })));
    p.lines.forEach((l) => p.candles.removePriceLine(l));
    p.lines = trade && bars.length ? [[costBasis(trade), accent, trade.status === "pending" ? "Entry (waiting)" : "Entry"], [trade.stop, down, "Stop"], [trade.target, up, "Target"]]
      .map(([price, color, title]) => p.candles.createPriceLine({ price: price as number, color: color as string, title: title as string, lineWidth: 1, lineStyle: 2, axisLabelVisible: true })) : [];
    const first = bars[0], filled = trade?.filledAt;
    if (trade && first && filled && filled.slice(0, 10) === first.date) {
      const t = filled.slice(11), bar = [...bars].reverse().find((b) => b.time <= t), long = isLong(trade);
      p.marks.setMarkers(bar ? [{ time: at(bar.date, bar.time), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: accent, text: `${long ? "Bought" : "Sold"} ${t}` }] : []);
    } else p.marks.setMarkers([]);
    // Fit a newly chosen stock to the window, then leave the user's zoom alone.
    if (bars.length && p.shown !== key) { p.chart.timeScale().fitContent(); p.shown = key; }
  }, [live, trade, ready, key]);

  const closed = trade?.status === "closed", px = live?.price ?? null;
  const gain = !trade || trade.status === "pending" ? null : pnl(trade, closed ? trade.exit : px);
  const name = (t: Trade) => `${t.ticker} ${side(t).toLowerCase()}${t.horizon === "intraday" ? ", intraday" : ""}${t.status === "pending" ? " (waiting)" : t.status === "closed" ? " (closed)" : ""}`;
  return (
    <section className="panel">
      <h2>Live chart <span className="meta">refreshes every 10 seconds in market hours</span></h2>
      <div className="row" style={{ marginBottom: 10 }}>
        <select aria-label="Stock on the live chart" value={trade?.id ?? NIFTY} onChange={(e) => setPicked(e.target.value)}>
          <option value={NIFTY}>Nifty 50</option>
          {list.map((t) => <option key={t.id} value={t.id}>{name(t)}</option>)}
        </select>
        <select aria-label="Candle length" value={minutes} onChange={(e) => setMinutes(e.target.value === "1" ? 1 : 5)}>
          <option value={1}>1 minute</option><option value={5}>5 minutes</option>
        </select>
        {px != null && <b style={{ fontFamily: "var(--mono)" }}>{symbol === NIFTY ? "" : "₹"}{fmt(px)}</b>}
        {trade && <Pill>{closed ? trade.exitReason : side(trade)}</Pill>}
        {gain != null && <span className={tone(gain)}>{rupees(gain)} <span className="meta">after charges{closed ? "" : ", if closed now"}</span></span>}
        {live && data && <span className="meta">{marketOpen() ? `price ${data.age} seconds old` : `last session, ${live.date}`}</span>}
        <a href={tradingView(symbol)} target="_blank" rel="noreferrer">Open in TradingView</a>
      </div>
      {err && <p className="err" style={{ margin: "0 0 8px" }}>{err}</p>}
      <div ref={box} style={{ height: 380 }} role="img" aria-label={`Live candles for ${trade?.ticker ?? "Nifty 50"}`} />
      <p className="note">
        It follows the newest intraday trade by itself, and shows Nifty when there is none. Purple line: VWAP. Dashed lines: entry, stop and target.
        Prices come from Yahoo. TradingView&apos;s free NSE chart runs 15 minutes late, so use that link for its tools, not for timing. Chart library by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a>.
      </p>
    </section>
  );
}

/** Running intraday trades first, then waiting ones, then multi-day trades, then today's finished ones. */
function rank(t: Trade) { return t.status === "closed" ? 3 : t.horizon !== "intraday" ? 2 : t.status === "open" ? 0 : 1; }
