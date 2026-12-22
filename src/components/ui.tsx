import type { ReactNode } from "react";
import type { MetricRow } from "@/lib/types";

const PILL: Record<string, string> = {
  bullish: "p-bull", positive: "p-bull", strong: "p-bull", good: "p-bull", "target hit": "p-bull", long: "p-bull", uptrend: "p-bull",
  bearish: "p-bear", negative: "p-bear", weak: "p-bear", poor: "p-bear", "stop hit": "p-bear", short: "p-bear", downtrend: "p-bear",
  caution: "p-caution", mixed: "p-caution", open: "p-caution",
};

export function Pill({ children }: { children?: string | null }) {
  const k = String(children || "").toLowerCase();
  return <span className={`pill ${PILL[k] ?? "p-neutral"}`}>{children || "n/a"}</span>;
}

export function Score({ title, value }: { title: string; value: number | null | undefined }) {
  const v = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="panel">
      <h2>{title}</h2>
      <div className="score">{v ?? "—"}{v != null && <small> /100</small>}</div>
      <div className="bar"><i style={{ width: `${v ?? 0}%` }} /></div>
    </div>
  );
}

export function MetricTable({ rows }: { rows: MetricRow[] }) {
  if (!rows.length) return <p className="empty">Nothing reported.</p>;
  return (
    <div className="tblwrap">
      <table>
        <thead><tr><th>Metric</th><th className="v">Value</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.label}{r.note && <div className="note">{r.note}</div>}</td>
              <td className="v">{r.value}</td>
              <td className="s"><Pill>{r.signal}</Pill></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Points({ items, empty = "None reported." }: { items?: string[]; empty?: string }) {
  if (!items?.length) return <p className="meta">{empty}</p>;
  return <ul className="pts">{items.map((s, i) => <li key={i}>{s}</li>)}</ul>;
}

export function Panel({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title} {extra}</h2>
      {children}
    </section>
  );
}

export function Tile({ k, n, className }: { k: string; n: ReactNode; className?: string }) {
  return (
    <div className="panel tile">
      <div className="k">{k}</div>
      <div className={`n ${className ?? ""}`}>{n}</div>
    </div>
  );
}

export function Spinner() {
  return <span className="spin" aria-hidden="true" />;
}

/** fetch JSON and turn API errors into thrown Errors with the server's message. */
export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const r = await fetch(url, json !== undefined ? { ...rest, headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) } : rest);
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.error ?? `Request failed (${r.status})`);
  return data as T;
}
