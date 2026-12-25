import { Pill } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { fmt, httpsOnly, tone } from "@/lib/format";
import type { Analysis, FnoInfo, SetupRecord } from "@/lib/types";

const n0 = (v: number) => v.toLocaleString("en-IN");
const R = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}R`;

/** Backtest record of each mechanical swing setup: in this stock, across the market, and against no setup. */
export function SetupTable({ rows }: { rows: SetupRecord[] }) {
  const cell = (s: SetupRecord["stock"]) => (s ? <>{fmt(s.winRate, 0)}% of {n0(s.trades)}, {R(s.avgR)}</> : "—");
  const fired = rows.filter((r) => r.firedOn);
  const any = rows[0]?.anyDay;
  return (
    <section className="panel">
      <h2>Backtest of swing setups <span className="meta">win rate, trades, average result after charges</span></h2>
      <p style={{ margin: "0 0 8px" }}>{fired.length ? <><b>Just fired here:</b> {fired.map((r) => `${r.name} (${niceDate(r.firedOn)})`).join(", ")}.</> : "None of the four tested setups fired in the last 3 sessions, so there is no rule-based entry right now."}</p>
      <div className="tblwrap"><table>
        <thead><tr><th>Setup</th><th className="v">In this stock</th><th className="v">Across all stored stocks</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.id}><td>{r.name}<div className="note">{r.rule}</div></td><td className="v">{cell(r.stock)}</td><td className="v">{cell(r.market)}</td></tr>)}
          {any && <tr><td>Any day, no setup<div className="note">Same stop, target and time limit. A setup has to beat this.</div></td><td className="v">—</td><td className="v">{cell(any)}</td></tr>}
        </tbody>
      </table></div>
      <p className="note">1R is the amount risked. {any ? "" : "Run the swing backtest on the Backtest page to fill in the last column. "}A handful of trades in one stock proves very little.</p>
    </section>
  );
}

export function FnoPanel({ f }: { f: FnoInfo }) {
  const o = f.options;
  const max = o ? Math.max(...o.chain.flatMap((x) => [x.ceOi, x.peOi]), 1) : 1;
  return (
    <section className="panel">
      <h2>Futures &amp; options <span className="meta">NSE end-of-day file, {niceDate(f.date)}; not live</span></h2>
      <div className="grid2">
        <div className="tblwrap"><table><tbody>
          <tr><td>Lot size</td><td className="v">{n0(f.lot)}</td></tr>
          {f.future && <><tr><td>Futures build-up<div className="note">{f.future.note}</div></td><td className="v"><Pill>{f.future.signal}</Pill><div>{f.future.buildup}</div></td></tr>
            <tr><td>Futures price / open interest change</td><td className="v"><span className={tone(f.future.pricePct)}>{fmt(f.future.pricePct)}%</span> / {fmt(f.future.oiPct, 1)}%</td></tr></>}
          {o && <><tr><td>Put-call ratio, by open interest<div className="note">{niceDate(o.expiry)} expiry. Extremes matter more than the middle.</div></td><td className="v">{fmt(o.pcrOi)}</td></tr>
            <tr><td>Most call positions<div className="note">Often acts as resistance</div></td><td className="v">{o.callWalls.map((x) => n0(x.strike)).join(", ")}</td></tr>
            <tr><td>Most put positions<div className="note">Often acts as support</div></td><td className="v">{o.putWalls.map((x) => n0(x.strike)).join(", ")}</td></tr>
            <tr><td>Max pain<div className="note">Expiry price where option buyers lose most; a weak guide</div></td><td className="v">{n0(o.maxPain)}</td></tr></>}
        </tbody></table></div>
        {o && <div className="tblwrap"><table>
          <thead><tr><th className="v">Call OI</th><th className="v">Call ₹</th><th className="v">Strike</th><th className="v">Put ₹</th><th className="v">Put OI</th></tr></thead>
          <tbody>{o.chain.map((x) => (
            <tr key={x.strike}>
              <td className="v" style={{ background: `linear-gradient(to left, var(--down-bg) ${(x.ceOi / max) * 100}%, transparent 0)` }}>{n0(x.ceOi)}</td><td className="v">{fmt(x.cePx)}</td>
              <td className="v"><b>{n0(x.strike)}</b></td><td className="v">{fmt(x.pePx)}</td>
              <td className="v" style={{ background: `linear-gradient(to right, var(--up-bg) ${(x.peOi / max) * 100}%, transparent 0)` }}>{n0(x.peOi)}</td>
            </tr>
          ))}</tbody>
        </table></div>}
      </div>
    </section>
  );
}

export function Quarters({ a }: { a: Analysis }) {
  const q = a.quarters ?? [];
  if (!q.length) return null;
  const g = (v: number | null) => (v == null ? <span className="meta">no year-ago figure</span> : <span className={tone(v)}>{v >= 0 ? "+" : ""}{fmt(v, 0)}%</span>);
  return (
    <section className="panel">
      <h2>Quarterly results <span className="meta">₹ crore, Yahoo Finance; missing quarters are left out</span></h2>
      <div className="tblwrap"><table>
        <thead><tr><th>Quarter to</th><th className="v">Sales</th><th className="v">vs a year ago</th><th className="v">Profit</th><th className="v">vs a year ago</th><th className="v">Net margin</th></tr></thead>
        <tbody>{[...q].reverse().map((x) => <tr key={x.period}><td>{niceDate(x.period)} {x.period.slice(0, 4)}</td><td className="v">{x.revenueCr != null ? n0(x.revenueCr) : "—"}</td><td className="v">{g(x.revenueYoY)}</td><td className="v">{x.profitCr != null ? n0(x.profitCr) : "—"}</td><td className="v">{g(x.profitYoY)}</td><td className="v">{x.marginPct != null ? `${fmt(x.marginPct, 1)}%` : "—"}</td></tr>)}</tbody>
      </table></div>
    </section>
  );
}

export function Feed({ items }: { items: NonNullable<Analysis["feed"]> }) {
  return (
    <section className="panel">
      <h2>News and results feed <span className="meta">upcoming events first, then the last 30 days of headlines and past results</span></h2>
      <div className="tblwrap" style={{ maxHeight: 420, overflowY: "auto" }}><table><tbody>
        {items.map((x, i) => (
          <tr key={i}>
            <td style={{ whiteSpace: "nowrap" }}>{x.date ? niceDate(x.date) : ""}{x.upcoming && <div><Pill>Upcoming</Pill></div>}</td>
            <td>{httpsOnly(x.url) ? <a href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a> : x.title}<div className="note">{x.kind} · {x.source}</div></td>
          </tr>
        ))}
      </tbody></table></div>
    </section>
  );
}
