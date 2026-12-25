import { fmt } from "@/lib/format";
import type { Candle, Setup } from "@/lib/types";

const W = 1000, H = 340, L = 64, R = 16, T = 14, VOL = 60, B = 26;

export interface Overlay { label: string; color: string; values: (number | null)[] }
interface Level { label: string; value: number; color: string }
/** A shaded price band (support/resistance zone). Drawn only where it falls inside the chart. */
export interface ZoneBand { label: string; low: number; high: number; color: string }
/** A straight line between two candle indexes (trendlines). */
export interface SlopedLine { label: string; x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean }

/** Candlesticks with line overlays (moving averages, VWAP), volume bars and price levels. */
export default function CandleChart({ candles, overlays = [], setup, levels: extra = [], intraday = false, zones = [], lines = [], label = "Daily price chart" }: { candles: Candle[]; overlays?: Overlay[]; setup?: Setup; levels?: Level[]; intraday?: boolean; zones?: ZoneBand[]; lines?: SlopedLine[]; label?: string }) {
  if (candles.length < 2) return <p className="meta">No price history.</p>;
  const lv = candles.flatMap((c) => [c.high, c.low]);
  overlays.forEach((o) => o.values.forEach((v) => v != null && lv.push(v)));
  extra.forEach((l) => lv.push(l.value));
  if (setup) lv.push(setup.entry, setup.stop, setup.target);
  let mn = Math.min(...lv), mx = Math.max(...lv);
  const pad = (mx - mn) * 0.05 || 1;
  mn -= pad; mx += pad;
  const priceH = H - T - B - VOL - 8;
  const step = (W - L - R) / candles.length;
  const x = (i: number) => L + step * (i + 0.5);
  const y = (v: number) => T + ((mx - v) * priceH) / (mx - mn);
  const vmax = Math.max(...candles.map((c) => c.volume)) || 1;
  const vy0 = H - B;
  const bw = Math.max(1, step * 0.65);
  const line = (s: (number | null)[]) => s.map((v, i) => (v == null ? "" : `${s[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");
  const ticks = Array.from({ length: 5 }, (_, i) => mn + ((mx - mn) * i) / 4);
  const months: { i: number; label: string }[] = [];
  candles.forEach((c, i) => {
    if (intraday) {
      if (c.time && /:00$/.test(c.time) && (i === 0 || c.time.slice(0, 2) !== candles[i - 1].time?.slice(0, 2))) months.push({ i, label: c.time });
      return;
    }
    const m = c.date.slice(0, 7);
    if (i === 0 || m !== candles[i - 1].date.slice(0, 7)) months.push({ i, label: new Date(c.date + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }) });
  });
  const lastC = candles[candles.length - 1];
  // Zone labels sit at the zone's top edge; skip any that would collide with the legend or another label.
  const zoneLabels = zones.filter((z) => z.high >= mn && z.low <= mx)
    .map((z) => ({ ...z, ty: y(Math.min(z.high, mx)) + 11 }))
    .sort((a, b) => a.ty - b.ty)
    .reduce<(ZoneBand & { ty: number | null })[]>((out, z) => {
      const prev = [...out].reverse().find((o) => o.ty != null)?.ty ?? -Infinity;
      return [...out, z.ty > T + 26 && z.ty - prev >= 13 ? z : { ...z, ty: null }];
    }, []);
  const legendX = overlays.reduce((xs, o) => [...xs, xs[xs.length - 1] + o.label.length * 8 + 18], [L + 4]);
  const clipId = `clip-${label.replace(/\W/g, "")}-${candles.length}`;
  const levels: Level[] = [
    ...(setup && setup.entry > 0 ? [{ label: "Entry", value: setup.entry, color: "var(--accent)" }] : []),
    ...(setup && setup.stop > 0 ? [{ label: "Stop", value: setup.stop, color: "var(--down)" }] : []),
    ...(setup && setup.target > 0 ? [{ label: "Target", value: setup.target, color: "var(--up)" }] : []),
    ...extra,
  ];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 560 }} role="img" aria-label={label}>
      <defs><clipPath id={clipId}><rect x={L} y={T} width={W - L - R} height={priceH} /></clipPath></defs>
      <g clipPath={`url(#${clipId})`}>
        {zoneLabels.map((z) => (
          <g key={`${z.label}${z.low}`}>
            <rect x={L} width={W - L - R} y={y(Math.min(z.high, mx))} height={Math.max(2, y(Math.max(z.low, mn)) - y(Math.min(z.high, mx)))} fill={z.color} opacity={0.12} />
            {z.ty != null && <text x={L + 4} y={z.ty} style={{ fill: z.color, fontSize: 11 }}>{z.label}</text>}
          </g>
        ))}
        {lines.map((l) => <line key={`${l.label}${l.x1}`} x1={x(l.x1)} y1={y(l.y1)} x2={x(l.x2)} y2={y(l.y2)} stroke={l.color} strokeWidth={1.6} strokeDasharray={l.dashed ? "6 4" : undefined} />)}
      </g>
      {ticks.map((v, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end">{fmt(v, 0)}</text>
        </g>
      ))}
      {months.slice(months[0]?.i === 0 && months.length > 1 && months[1].i < 8 ? 1 : 0).map((m) => (
        <text key={m.i} x={x(m.i)} y={H - 8} textAnchor="middle">{m.label}</text>
      ))}
      {candles.map((c, i) => {
        const upC = c.close >= c.open;
        const col = upC ? "var(--up)" : "var(--down)";
        const top = y(Math.max(c.open, c.close)), bot = y(Math.min(c.open, c.close));
        const vh = (c.volume / vmax) * VOL;
        return (
          <g key={`${c.date}${c.time ?? ""}`}>
            <rect x={x(i) - bw / 2} y={vy0 - vh} width={bw} height={vh} fill={col} opacity={0.25} />
            <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={col} />
            <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} fill={col} />
          </g>
        );
      })}
      {overlays.map((o) => <path key={o.label} d={line(o.values)} fill="none" stroke={o.color} strokeWidth={1.3} />)}
      {levels.map((l) => (
        <g key={l.label}>
          <line x1={L} x2={W - R} y1={y(l.value)} y2={y(l.value)} stroke={l.color} strokeDasharray="5 4" />
          <text x={W - R - 4} y={y(l.value) - 4} textAnchor="end" style={{ fill: l.color }}>{l.label} {fmt(l.value, 1)}</text>
        </g>
      ))}
      {overlays.map((o, i) => <text key={o.label} x={legendX[i]} y={T + 12} style={{ fill: o.color }}>{o.label}</text>)}
      <text x={legendX[overlays.length]} y={T + 12}>Last {fmt(lastC.close)} · {lastC.date}{lastC.time ? ` ${lastC.time}` : ""}</text>
    </svg>
  );
}
