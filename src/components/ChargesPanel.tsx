"use client";
import { useState } from "react";
import { api } from "@/components/ui";
import { estimateTax, fyOf, tradeCharges } from "@/lib/charges";
import { todayIST } from "@/lib/dates";
import { fmt, rupees, tone } from "@/lib/format";
import { costBasis, grossPnl, pnl } from "@/lib/trades";
import type { Settings, Trade } from "@/lib/types";

/** Charges paid this financial year and a rough income-tax estimate on realised profits. */
export default function ChargesPanel({ trades, settings, onSaved }: { trades: Trade[]; settings: Settings; onSaved: () => void }) {
  const fy = fyOf(todayIST());
  const [slab, setSlab] = useState(String(settings.taxSlabPct ?? 30));
  const [msg, setMsg] = useState("");
  const closed = trades.filter((t) => t.status === "closed" && t.exit != null && t.closedOn && fyOf(t.closedOn) === fy);
  const sum = { brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, dp: 0, total: 0 };
  for (const t of closed) {
    const c = tradeCharges(t, costBasis(t), t.exit!);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += c[k];
  }
  const gross = closed.reduce((s, t) => s + (grossPnl(t, t.exit) ?? 0), 0);
  const net = closed.reduce((s, t) => s + (pnl(t, t.exit) ?? 0), 0);
  const tax = estimateTax(closed.map((t) => ({ ...t, net: pnl(t, t.exit) ?? 0 })), fy, settings.taxSlabPct ?? 30);

  async function saveSlab() {
    try { await api("/api/settings", { method: "PUT", json: { taxSlabPct: +slab } }); setMsg("Saved."); onSaved(); }
    catch (e) { setMsg((e as Error).message); }
  }

  const rows: [string, number][] = [["Brokerage", sum.brokerage], ["STT", sum.stt], ["Exchange charges", sum.exchange], ["SEBI fee", sum.sebi], ["Stamp duty", sum.stamp], ["GST", sum.gst], ["DP charges", sum.dp]];

  return (
    <section className="panel">
      <h2>Charges &amp; tax <span className="meta">financial year {fy}, closed trades</span></h2>
      <div className="grid2">
        <div className="tblwrap"><table><tbody>
          <tr><td>Gross P&amp;L (price moves only)</td><td className={`v ${tone(gross)}`}>{rupees(gross)}</td></tr>
          {rows.map(([k, v]) => <tr key={k}><td className="meta">{k}</td><td className="v">{rupees(-v, 2)}</td></tr>)}
          <tr><td><b>Total charges</b>{gross > 0 && <div className="note">{fmt((sum.total / gross) * 100, 0)}% of gross profit</div>}</td><td className="v"><b>{rupees(-sum.total, 2)}</b></td></tr>
          <tr><td><b>Net P&amp;L after charges</b></td><td className={`v ${tone(net)}`}><b>{rupees(net)}</b></td></tr>
        </tbody></table></div>
        <div className="tblwrap"><table><tbody>
          <tr><td>Intraday (business income at your {settings.taxSlabPct ?? 30}% slab)<div className="note">net {rupees(tax.intradayNet)}</div></td><td className="v">{rupees(tax.intradayTax)}</td></tr>
          <tr><td>Short-term gains, held ≤ 12 months (20%)<div className="note">net {rupees(tax.stcgNet)}</div></td><td className="v">{rupees(tax.stcgTax)}</td></tr>
          <tr><td>Long-term gains, held &gt; 12 months (12.5% above ₹1.25 lakh)<div className="note">net {rupees(tax.ltcgNet)}</div></td><td className="v">{rupees(tax.ltcgTax)}</td></tr>
          <tr><td><b>Estimated income tax</b> <span className="meta">incl. 4% cess</span></td><td className="v"><b>{rupees(tax.total)}</b></td></tr>
          <tr><td><b>Kept after charges and tax</b></td><td className={`v ${tone(net - tax.total)}`}><b>{rupees(net - tax.total)}</b></td></tr>
        </tbody></table></div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <label htmlFor="slab">Your income-tax slab %</label>
        <input id="slab" type="number" min={0} max={45} step={1} style={{ width: 70 }} value={slab} onChange={(e) => setSlab(e.target.value)} />
        <button type="button" onClick={saveSlab}>Save</button>
        <span className="meta" role="status">{msg}</span>
      </div>
      <p className="note">
        Every P&amp;L in the app is after charges (Groww-style brokerage: ₹20 or 0.1% per order, whichever is lower; STT; NSE and SEBI fees; stamp duty; 18% GST; DP charge on delivery sells).
        A trade counts as a win only if it&apos;s profitable after charges. Income tax is a rough estimate: it sets off losses only within each type and ignores your other income,
        so check with a tax adviser before filing. Rates change: update them in <code>src/lib/charges.ts</code> if Groww&apos;s pricing page differs.
      </p>
    </section>
  );
}
