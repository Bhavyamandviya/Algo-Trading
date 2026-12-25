"use client";
import { useState } from "react";
import { niceDate } from "@/lib/dates";
import { rupees } from "@/lib/format";

const W = 1000, H = 260, L = 78, R = 16, T = 16, B = 28;
const full = (d: string) => `${niceDate(d)} ${d.slice(0, 4)}`;

/** Account value over time, with the starting amount as a dashed reference line. */
export default function EquityChart({ points, start }: { points: { date: string; value: number }[]; start: number }) {
  const [at, setAt] = useState<number | null>(null);
  if (points.length < 2) return <p className="meta">Not enough sessions for a chart.</p>;
  const vs = [...points.map((p) => p.value), start];
  const lo = Math.min(...vs), hi = Math.max(...vs), step = [1000, 2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 500000, 1000000].find((s) => (hi - lo) / s <= 5) ?? 2000000;
  const mn = Math.floor(lo / step) * step, mx = Math.max(mn + step, Math.ceil(hi / step) * step);
  const x = (i: number) => L + ((W - L - R) * i) / (points.length - 1);
  const y = (v: number) => T + ((mx - v) * (H - T - B)) / (mx - mn);
  const ticks = Array.from({ length: Math.round((mx - mn) / step) + 1 }, (_, i) => mn + i * step);
  const every = Math.ceil(points.length / 7);
  const p = at != null ? points[at] : null;
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((((e.clientX - b.left) / b.width) * W - L) / (W - L - R)) * (points.length - 1));
    setAt(Math.max(0, Math.min(points.length - 1, i)));
  };
  const tx = at != null ? Math.min(Math.max(x(at), L + 90), W - R - 90) : 0;
  return (
    <div className="chartbox">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 560, touchAction: "pan-y" }} role="img" aria-label={`Account value from ${full(points[0].date)} to ${full(points[points.length - 1].date)}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 8} y={y(t) + 4} textAnchor="end">{rupees(t)}</text></g>)}
        {points.map((q, i) => (i % every === 0 && x(i) < W - 70 ? <text key={q.date} x={x(i)} y={H - 8} textAnchor={i ? "middle" : "start"}>{points.length > 200 ? new Date(q.date + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) : niceDate(q.date)}</text> : null))}
        <line x1={L} x2={W - R} y1={y(start)} y2={y(start)} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="6 4" />
        <text x={W - R} y={y(start) + 15} textAnchor="end">Start {rupees(start)}</text>
        <path d={points.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(q.value).toFixed(1)}`).join("")} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {p && at != null && (
          <g pointerEvents="none">
            <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--muted)" />
            <circle cx={x(at)} cy={y(p.value)} r={5} fill="var(--accent)" stroke="var(--panel)" strokeWidth={2} />
            <rect x={tx - 86} y={T} width={172} height={24} rx={5} fill="var(--panel)" stroke="var(--line)" />
            <text x={tx} y={T + 16} textAnchor="middle"><tspan style={{ fill: "var(--ink)", fontWeight: 700 }}>{rupees(p.value)}</tspan> · {full(p.date)}</text>
          </g>
        )}
      </svg>
    </div>
  );
}
