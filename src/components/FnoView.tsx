"use client";
import { useCallback, useEffect, useState } from "react";
import { Pill, Spinner, Tile, api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import { FNO, contractName, fnoCharges, fnoPnl, isRise, legsAtLimit, marginOf, maxGainOf, maxLossOf, breakEven, net, openPnl, qty, realised, tradePnl, type FnoPick, type FnoTrade, type Idea, type OptType } from "@/lib/fno";
import saved from "@/lib/fnoBacktest.json";
import { RULES, type RuleSetting } from "@/lib/fnoRules";
import { fmt, rupees, tone } from "@/lib/format";

interface Chain {
  date: string;
  symbols: { symbol: string; index: boolean; CE: number; PE: number }[];
  picked: { symbol: string; index: boolean; spot: number; lot: number; expiries: string[]; total: number; fit: Idea[]; atm: Idea | null } | null;
}
interface Form { limit: string; stop: string; target: string; lots: string; thesis: string }

const tick = (v: number) => (Math.max(0.05, Math.round(v * 20) / 20)).toFixed(2);
/** Starting values only: stop at half the cost, target the same distance above it (or halfway to a spread's full width). */
function startForm(i: Idea): Form {
  const top = i.sell == null ? i.cost * 1.5 : i.cost + (Math.abs(i.sell - i.buy) - i.cost) / 2;
  return { limit: tick(i.cost), stop: tick(i.cost / 2), target: tick(top), lots: "1", thesis: "" };
}
const move = (v: number) => `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v), 1)}%`;

export default function FnoView() {
  const [trades, setTrades] = useState<FnoTrade[] | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainErr, setChainErr] = useState("");
  const [symbol, setSymbol] = useState("NIFTY");
  const [opt, setOpt] = useState<OptType>("CE");
  const [pick, setPick] = useState<Idea | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });
  const [orderMsg, setOrderMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  const load = useCallback(() => api<FnoTrade[]>("/api/fno").then(setTrades), []);

  const refresh = useCallback(() =>
    api<{ sessions: string[]; changed: string[]; error: string | null }>("/api/fno/update", { method: "POST" })
      .then(async (r) => {
        await load();
        setMsg(r.error ? { text: r.error, err: true } : { text: r.changed.length ? r.changed.join(", ") : r.sessions.length ? `Checked prices up to ${niceDate(r.sessions[r.sessions.length - 1])}.` : "" });
        return r;
      })
      .catch((e) => { setMsg({ text: (e as Error).message, err: true }); return null; }), [load]);

  useEffect(() => {
    load().catch((e) => setMsg({ text: (e as Error).message, err: true }));
    refresh();
  }, [load, refresh]);

  useEffect(() => {
    let stale = false;
    api<Chain>(`/api/fno/chain?symbol=${encodeURIComponent(symbol)}&opt=${opt}`)
      .then((c) => { if (!stale) { setChain(c); setChainErr(""); } })
      .catch((e) => { if (!stale) setChainErr((e as Error).message); });
    return () => { stale = true; };
  }, [symbol, opt]);

  const choose = (i: Idea | null) => { setPick(i); setForm(i && startForm(i)); setOrderMsg({ text: "" }); };

  async function checkNow() {
    setBusy(true);
    const r = await refresh();
    if (r && !r.error && !r.sessions.length) setMsg({ text: "Nothing new: NSE usually publishes each day's prices in the evening." });
    setBusy(false);
  }

  async function act(id: string, action: "cancel" | "close" | "keep") {
    try { await api(`/api/fno/${id}`, { method: "PATCH", json: { action } }); await load(); setMsg({ text: "" }); }
    catch (e) { setMsg({ text: (e as Error).message, err: true }); }
  }

  async function place() {
    if (!pick || !form) return;
    setBusy(true);
    try {
      const { symbol: s, expiry, opt: o, buy, sell } = pick;
      const t = await api<FnoTrade>("/api/fno", { method: "POST", json: { symbol: s, expiry, opt: o, buy, sell, limit: +form.limit, stop: +form.stop, target: +form.target, lots: +form.lots, thesis: form.thesis } });
      choose(null);
      setOrderMsg({ text: `Paper order placed: ${contractName(t)}. It can fill on prices from ${niceDate(t.validFrom)}, which NSE publishes that evening.` });
      await load();
    } catch (e) { setOrderMsg({ text: (e as Error).message, err: true }); }
    setBusy(false);
  }

  if (!trades) return <p className="status">{msg.err ? <span className="err">{msg.text}</span> : <><Spinner />Loading F&amp;O trades…</>}</p>;

  const live = trades.filter((t) => t.status === "open" || t.status === "pending");
  const closed = trades.filter((t) => t.status === "closed").sort((a, b) => (b.closedOn ?? "").localeCompare(a.closedOn ?? ""));
  const unfilled = trades.filter((t) => t.status === "cancelled").sort((a, b) => (b.closedOn ?? "").localeCompare(a.closedOn ?? "")).slice(0, 10);
  const total = realised(trades), wins = closed.filter((t) => (tradePnl(t) ?? 0) > 0).length;
  const p = chain?.picked?.symbol === symbol ? chain.picked : null;
  const ready = p && (p.atm?.opt ?? p.fit[0]?.opt ?? opt) === opt ? p : null;

  return (
    <div className="view">
      <p className="banner" style={{ margin: 0 }}>
        <b>Practice only.</b> F&amp;O can lose money much faster than shares: an option can lose everything you paid in a few days.
        This page never places real orders.
      </p>

      <div className="tiles">
        <Tile k="F&O paper money" n={rupees(FNO.capital + total)} />
        <Tile k="F&O result, after charges" n={closed.length ? rupees(total) : "—"} className={tone(total)} />
        <Tile k="Closed F&O trades" n={closed.length} />
        <Tile k="Winners" n={closed.length ? `${wins} of ${closed.length}` : "—"} />
      </div>
      <p className="note" style={{ margin: 0 }}>This is a separate ₹1,00,000. Your cash trades and their results are not mixed in.</p>

      <section className="panel">
        <h2>Current trade <span className="meta">one at a time</span></h2>
        {live.map((t) => <LiveTrade key={t.id} t={t} act={act} />)}
        {!live.length && <p className="empty">No F&amp;O trade is open.</p>}
        <div className="row">
          <button type="button" onClick={checkNow} disabled={busy || !live.length}>Check for new prices</button>
          <span className={`meta ${msg.err ? "err" : ""}`} role="status">{msg.text}</span>
        </div>
      </section>

      <AutoRule />

      <section className="panel">
        <h2>New trade {chain && <span className="meta">NSE closing prices for {niceDate(chain.date)}, not live</span>}</h2>
        <div className="row">
          <label htmlFor="fno-sym">Index or stock</label>
          <select id="fno-sym" value={symbol} onChange={(e) => { setSymbol(e.target.value); choose(null); }}>
            {(chain?.symbols ?? [{ symbol: "NIFTY", CE: 0, PE: 0, index: true }]).map((s) => (
              <option key={s.symbol} value={s.symbol}>{s.symbol}{chain ? ` (${s[opt] || "none"} fit)` : ""}</option>
            ))}
          </select>
          <label htmlFor="fno-view">You expect it to</label>
          <select id="fno-view" value={opt} onChange={(e) => { setOpt(e.target.value as OptType); choose(null); }}>
            <option value="CE">rise (buy a call)</option>
            <option value="PE">fall (buy a put)</option>
          </select>
        </div>
        {chainErr && <p className="status err">{chainErr}</p>}
        {!chain && !chainErr && <p className="status"><Spinner />Loading NSE&apos;s option prices. The first time each day takes a few seconds.</p>}

        {ready && (
          <>
            <p className="note" style={{ margin: "8px 0" }}>
              {ready.symbol} closed at {fmt(ready.spot)}. One lot is {ready.lot}, so one futures lot would control {rupees(ready.spot * ready.lot)} and gain or lose about {rupees((ready.spot * ready.lot) / 100)} for each 1% move. That&apos;s why this page has no futures.
            </p>
            {ready.fit.length ? (
              <div className="tblwrap"><table>
                <thead><tr><th>Trade</th><th>Expires</th><th className="v">Cost per share</th><th className="v">Most you can lose</th><th className="v">Most you can make</th><th className="v">Needs by expiry</th><th className="v">Trades that day</th><th /></tr></thead>
                <tbody>
                  {ready.fit.map((i) => (
                    <tr key={`${i.expiry}-${i.buy}-${i.sell}`}>
                      <td><b>{i.sell == null ? `Buy ${i.buy} ${isRise(i) ? "call" : "put"}` : `Buy ${i.buy}, sell ${i.sell} ${isRise(i) ? "call" : "put"}`}</b><div className="note">{i.sell == null ? "Bought option" : "Spread"}</div></td>
                      <td>{niceDate(i.expiry)}</td>
                      <td className="v">{fmt(i.cost)}</td>
                      <td className="v">{rupees(i.maxLoss)}</td>
                      <td className="v">{i.maxGain == null ? "No fixed limit" : rupees(i.maxGain)}</td>
                      <td className="v">{fmt(i.breakEven)}<div className="note">{move(i.movePct)} to break even</div></td>
                      <td className="v">{fmt(i.trades, 0)}</td>
                      <td><button type="button" onClick={() => choose(i)} aria-pressed={pick === i} disabled={live.length > 0}>{pick === i ? "Chosen" : "Choose"}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : <p className="empty">Nothing for {ready.symbol} on this view fits the {rupees(FNO.maxLoss)} loss limit.</p>}
            <p className="note">
              {ready.total > ready.fit.length && `Showing the ${ready.fit.length} busiest out of ${ready.total}, because their closing prices are the most dependable. `}
              {ready.atm && !ready.atm.fits && `For comparison, the option nearest today's price (${ready.atm.buy}) costs ${rupees(ready.atm.premium)} a lot, too much for the limit. `}
              These are trades that fit your limits, not recommendations. A large possible gain usually means it&apos;s less likely to happen.
            </p>
            {live.length > 0 && <p className="note">You can choose a new trade once the current one is finished.</p>}
          </>
        )}

        {pick && form && <OrderForm pick={pick} spot={p?.spot ?? 0} form={form} setForm={setForm} place={place} busy={busy} />}
        {orderMsg.text && <p className={`status ${orderMsg.err ? "err" : ""}`} role="status">{orderMsg.text}</p>}
      </section>

      <section className="panel">
        <h2>Finished F&amp;O trades</h2>
        {closed.length ? (
          <div className="tblwrap"><table>
            <thead><tr><th>Trade</th><th>Held</th><th className="v">Paid</th><th className="v">Got back</th><th>Outcome</th><th className="v">Charges</th><th className="v">Result</th></tr></thead>
            <tbody>
              {closed.map((t) => {
                const r = tradePnl(t);
                return (
                  <tr key={t.id}>
                    <td><b>{contractName(t)}</b><div className="note">{t.auto && "Automatic · "}{t.lots} lot{t.lots === 1 ? "" : "s"} of {t.lot} · expiry {niceDate(t.expiry)}</div></td>
                    <td>{niceDate(t.filledOn)} → {niceDate(t.closedOn)}</td>
                    <td className="v">{t.entry && fmt(net(t.entry))}</td>
                    <td className="v">{t.exit && fmt(net(t.exit))}</td>
                    <td><Pill>{t.exitReason}</Pill></td>
                    <td className="v">{t.entry && t.exit && rupees(-fnoCharges(t, t.entry, t.exit, t.settled))}</td>
                    <td className={`v ${tone(r)}`}><b>{rupees(r)}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <p className="empty">Finished trades appear here with their result after charges.</p>}
        {unfilled.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary className="meta">Orders that didn&apos;t fill ({unfilled.length})</summary>
            <ul className="pts">{unfilled.map((t) => <li key={t.id}>{contractName(t)}, most you&apos;d pay ₹{fmt(t.limit)}: {t.exitReason} ({niceDate(t.closedOn)})</li>)}</ul>
          </details>
        )}
      </section>

      <section className="panel">
        <h2>How this works</h2>
        <ul className="pts">
          <li><b>Prices:</b> NSE&apos;s official file, published each evening. Orders, stops and targets are checked once a day against it, so you see results in the evening.</li>
          <li><b>Single options</b> are checked against the day&apos;s open, high and low. If both the stop and target were touched, it counts as a stop. <b>Spreads</b> use closing prices only, so a stop can trigger late and at a worse price than you set. The two closing prices may come from slightly different moments.</li>
          <li><b>Limits:</b> {rupees(FNO.maxLoss)} most you can lose on a trade with charges, {rupees(FNO.dayLoss)} a day, one trade at a time.</li>
          <li><b>Expiry:</b> index trades settle in cash at NSE&apos;s final value. Stock trades close the session before expiry, because holding them can mean buying or selling a full lot of real shares.</li>
          <li><b>Not covered:</b> the gap between buyers&apos; and sellers&apos; prices, live prices, exact broker margin, the extra margin brokers ask on some stock options in the last days before expiry, and tax. Real results would usually be a little worse.</li>
        </ul>
      </section>
    </div>
  );
}

/** The switch for the automatic rule, with its test result beside it. */
function AutoRule() {
  const [d, setD] = useState<{ on: boolean; picks: FnoPick[] } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ on: boolean; picks: FnoPick[] }>("/api/fno/auto").then(setD).catch((e) => setErr((e as Error).message)); }, []);
  async function toggle(on: boolean) {
    setBusy(true); setErr("");
    try { await api("/api/settings", { method: "PUT", json: { fnoAuto: on } }); setD((x) => x && { ...x, on }); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  const s = saved, rule = s.chosen as RuleSetting, last = d?.picks[0];
  const row = (name: string, x: { n: number; win?: number; avg?: number; total?: number; worstRun?: number; lo?: number; hi?: number }) => (
    <tr><td>{name}</td><td className="v">{x.n}</td><td className="v">{x.n ? `${x.win}%` : "—"}</td><td className={`v ${tone(x.avg)}`}>{x.n ? rupees(x.avg!) : "—"}</td><td className={`v ${tone(x.total)}`}>{x.n ? rupees(x.total!) : "—"}</td><td className="v">{x.n ? rupees(x.worstRun!) : "—"}</td><td className="v">{x.n ? `${rupees(x.lo!)} to ${rupees(x.hi!)}` : "—"}</td></tr>
  );
  return (
    <section className="panel">
      <h2>Automatic picking <span className="meta">paper trades only</span></h2>
      <label className="row"><input type="checkbox" checked={d?.on ?? false} disabled={!d || busy} onChange={(e) => toggle(e.target.checked)} /> Let the rule place one Nifty spread at a time</label>
      {err && <p className="status err">{err}</p>}
      <p className={s.proven ? "note" : "banner"}>
        <b>{s.proven ? "Positive in the past test, which doesn't promise the same again." : "Not proven to make money."}</b>{" "}
        On {s.later.n} past trades from {day(s.judgedFrom)} to {day(s.to)}, it {s.later.avg! < 0 ? "lost" : "made"} {rupees(Math.abs(s.later.avg!))} a trade on average after costs.
        {!s.proven && ` The true average could be anywhere from ${rupees(s.later.lo!)} to ${rupees(s.later.hi!)}, so there's no sign it makes money.`}
      </p>
      <p className="note"><b>The rule:</b> {RULES[rule.rule]} It buys the spread that needs the smallest move to break even, with at least {rule.sessions} sessions left. {rule.exit === "half" ? "The stop is half the cost, and the target is halfway to the most the spread can be worth." : "It's normally held until expiry."}</p>
      {last && <p className="note"><b>Latest decision</b> (from {niceDate(last.date)} prices): {last.text}</p>}
      <details>
        <summary className="meta">Test results in full</summary>
        <div className="tblwrap"><table>
          <thead><tr><th>After charges</th><th className="v">Trades</th><th className="v">Won</th><th className="v">Average</th><th className="v">Total</th><th className="v">Worst losing run</th><th className="v">95% range of average</th></tr></thead>
          <tbody>
            {row("Earlier part, used to choose the rule", s.early)}
            {row("Later part, the real test", s.later)}
            {row("Later part, without the price-gap cost", s.laterNoGap)}
            {row("Later part, opposite direction", s.opposite)}
          </tbody>
        </table></div>
        <ul className="pts">
          <li>Tested on {s.sessions} sessions of NSE&apos;s end-of-day prices, {day(s.from)} to {day(s.to)}. {s.tried} combinations were tried, and the one with the best average in the earlier part was judged on the later part.</li>
          <li>Picking the direction by coin flip instead averaged {rupees(s.random.avg)} a trade. {s.random.asGood}% of coin-flip runs did at least as well as the rule. Taking the opposite direction did better here, but its range also includes a loss, so that isn&apos;t a rule to follow either.</li>
          <li>The price-gap cost is an assumption: ₹{s.gap.toFixed(2)} a share for each option bought or sold. It is not taken off your paper trades above. Charges are today&apos;s rates throughout.</li>
        </ul>
      </details>
      <p className="note">It decides once each evening from NSE&apos;s newest file and orders for the next session, within the same limits as your own trades. You can cancel its order or close its trade. Switching it off doesn&apos;t close a trade that&apos;s already on.</p>
    </section>
  );
}
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function LiveTrade({ t, act }: { t: FnoTrade; act: (id: string, a: "cancel" | "close" | "keep") => void }) {
  const p = openPnl(t);
  return (
    <div style={{ marginBottom: 12 }}>
      <p className="sub">{contractName(t)} <Pill>{t.status === "open" ? "Open" : "Waiting to fill"}</Pill> {t.auto && <Pill>Automatic</Pill>}</p>
      <div className="tblwrap"><table><tbody>
        <tr><td>View</td><td className="v">{isRise(t) ? "Rise" : "Fall"}</td><td>Expires</td><td className="v">{niceDate(t.expiry)}</td></tr>
        <tr><td>Size</td><td className="v">{t.lots} × {t.lot} = {qty(t)}</td><td>Most you can lose</td><td className="v">{rupees(t.maxLoss)}</td></tr>
        <tr><td>{t.entry ? `Paid on ${niceDate(t.filledOn)}` : "Most you'd pay"}</td><td className="v">{fmt(t.entry ? net(t.entry) : t.limit)}</td><td>Stop / target</td><td className="v">{fmt(t.stop)} / {fmt(t.target)}</td></tr>
        <tr><td>Money blocked (estimate)</td><td className="v">{rupees(t.margin)}</td>
          {t.status === "open" ? <><td>Result if closed at {t.lastOn ? `${niceDate(t.lastOn)}'s` : "the"} close{t.last ? ` (${fmt(net(t.last))})` : ""}</td><td className={`v ${tone(p)}`}><b>{rupees(p)}</b></td></> : <><td>Can fill on</td><td className="v">{niceDate(t.validFrom)}</td></>}
        </tr>
      </tbody></table></div>
      {t.thesis && <p className="note">{t.auto ? "Why it was picked" : "Your reason"}: {t.thesis}</p>}
      {t.note && <p className="banner">{t.note}</p>}
      <div className="row" style={{ marginTop: 8 }}>
        {t.status === "pending" && <button type="button" onClick={() => act(t.id, "cancel")}>Cancel order</button>}
        {t.status === "open" && !t.closeFrom && <button type="button" onClick={() => act(t.id, "close")}>Close at the next closing price</button>}
        {t.status === "open" && t.closeFrom && <><span className="meta">Closing at the first usable closing price from {niceDate(t.closeFrom)}.</span><button type="button" onClick={() => act(t.id, "keep")}>Keep it open instead</button></>}
      </div>
    </div>
  );
}

function OrderForm({ pick, spot, form, setForm, place, busy }: { pick: Idea; spot: number; form: Form; setForm: (f: Form) => void; place: () => void; busy: boolean }) {
  const lots = Math.max(1, Math.floor(+form.lots) || 1), c = { ...pick, lots };
  const [limit, stop, target] = [+form.limit, +form.stop, +form.target];
  const entry = legsAtLimit(limit, pick.close), at = (v: number) => legsAtLimit(v, pick.close);
  const ok = limit > 0 && stop > 0 && target > 0;
  const loss = maxLossOf(c, entry), gain = maxGainOf(c, entry), be = breakEven(c, entry);
  const atStop = fnoPnl(c, entry, at(stop)), atTarget = fnoPnl(c, entry, at(target));
  const field = (k: "lots" | "limit" | "stop" | "target", label: string, step: string) => (
    <label>{label}<input type="number" min={0} step={step} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>
  );
  return (
    <div style={{ marginTop: 16 }}>
      <p className="sub">{contractName(pick)}, expires {niceDate(pick.expiry)}</p>
      <div className="setup">
        {field("lots", `Lots of ${pick.lot}`, "1")}
        {field("limit", "Most you'd pay", "0.05")}
        {field("stop", "Stop", "0.05")}
        {field("target", "Target", "0.05")}
      </div>
      <p className="note">Prices are per share{pick.sell != null && ", for the bought option minus the sold one"}. The stop and target are only starting points, so set your own.</p>
      {ok && (
        <div className="tblwrap"><table><tbody>
          <tr><td>Most you can lose, with charges</td><td className={`v ${loss > FNO.maxLoss ? "down" : ""}`}><b>{rupees(loss)}</b>{loss > FNO.maxLoss && <div className="note err">Over the {rupees(FNO.maxLoss)} limit</div>}</td></tr>
          <tr><td>Most you can make, with charges</td><td className="v">{gain == null ? "No fixed limit" : rupees(gain)}</td></tr>
          <tr><td>If it closes at your stop</td><td className={`v ${tone(atStop)}`}>{rupees(atStop)}</td></tr>
          <tr><td>If it closes at your target</td><td className={`v ${tone(atTarget)}`}>{rupees(atTarget)}<div className="note">after about {rupees(fnoCharges(c, entry, at(target)))} charges</div></td></tr>
          <tr><td>{pick.symbol} level needed at expiry to break even</td><td className="v">{fmt(be)}<div className="note">{move(((be - spot) / spot) * 100)} from the last close</div></td></tr>
          <tr><td>Money needed{pick.sell != null && <div className="note">Includes a margin estimate for the sold option. Brokers may ask for more.</div>}</td><td className="v">{rupees(marginOf(c, entry, spot))}{pick.sell != null && pick.index && <div className="note">about {rupees(marginOf(c, entry, spot, true))} on expiry day</div>}</td></tr>
        </tbody></table></div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <input type="text" aria-label="Why this trade?" placeholder="Why this trade? (optional)" maxLength={500} style={{ flex: "1 1 260px" }} value={form.thesis} onChange={(e) => setForm({ ...form, thesis: e.target.value })} />
        <button type="button" className="primary" onClick={place} disabled={busy || !ok}>Place paper order</button>
      </div>
      <p className="note">The order lasts one session. If the price stays above the most you&apos;d pay, it isn&apos;t filled.</p>
    </div>
  );
}
