/* eslint-disable @typescript-eslint/no-require-imports */
/* Tests the rules in src/lib/fnoRules.ts on NSE's past end-of-day files, using the app's own planOrder and evaluateFno.
   Needs: data/nse-history/ (scripts/fno-download.cjs) and Nifty's daily closes from the app's history store.
   Usage: node scripts/fno-backtest.cjs <path to data/history/%5ENSEI.json> [--save]
   --save writes src/lib/fnoBacktest.json, which the F&O page shows. */
const fs = require("fs"), path = require("path"), ts = require("typescript"), Module = require("module");
const ROOT = path.join(__dirname, ".."), DIR = path.join(ROOT, "data", "nse-history"), SMALL = path.join(DIR, "nifty");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: { module: "commonjs", target: "es2022", esModuleInterop: true } }).outputText, f);
const load = Module._load; Module._load = (r, ...a) => (r === "server-only" ? {} : load(r, ...a));
const lib = (n) => require(path.join(ROOT, "src", "lib", n));
const { NSE_HOLIDAYS } = lib("dates.ts"), F = lib("fno.ts"), R = lib("fnoRules.ts"), N = lib("nse.ts");

const GAP = 0.25;       // ASSUMPTION: ₹ lost per share on each option bought or sold, for the gap between buyers' and sellers' prices
const EARLY = 0.6;      // settings are chosen on this first share of the sessions
const RUNS = 1000;      // coin-flip runs per rule

/* ---------- data ---------- */
const closed = JSON.parse(fs.readFileSync(path.join(DIR, "no-file.json"), "utf8"));
closed.forEach((d) => NSE_HOLIDAYS.add(d)); // past weekday holidays, which the app's list doesn't hold
fs.mkdirSync(SMALL, { recursive: true });
const dates = fs.readdirSync(DIR).filter((f) => /^\d{4}.*\.zip$/.test(f)).map((f) => f.slice(0, 10)).sort();
const bad = [], days = [];
for (const d of dates) {
  const f = path.join(SMALL, `${d}.json`);
  try {
    if (!fs.existsSync(f)) {
      const lines = N.unzipFirst(fs.readFileSync(path.join(DIR, `${d}.zip`))).split(/\r?\n/);
      fs.writeFileSync(f, JSON.stringify(N.parseContracts([lines[0], ...lines.filter((l) => l.includes(",NIFTY,"))].join("\n"))));
    }
    const day = N.unpackDay(JSON.parse(fs.readFileSync(f, "utf8")));
    if (day.date !== d || !day.symbols.NIFTY) throw new Error(`holds ${day.date}`);
    days.push(day);
  } catch (e) { bad.push(`${d}: ${e.message}`); }
}
if (process.argv.includes("--unpack")) { console.log("unpacked", days.length, "bad", bad.length); process.exit(0); }
const bars = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).bars, at = new Map(bars.map((b, i) => [b.date, i]));
const closesTo = days.map((d) => (at.has(d.date) ? bars.slice(Math.max(0, at.get(d.date) - 59), at.get(d.date) + 1).map((b) => b.close) : []));
const off = days.filter((d) => at.has(d.date) && Math.abs(bars[at.get(d.date)].close / d.symbols.NIFTY.spot - 1) > 0.001).map((d) => d.date);
const cut = Math.floor(days.length * EARLY);

/* ---------- one trade, exactly as the app would run it ---------- */
const memo = new Map();
function outcome(i, opt, s) {
  const key = `${i}|${opt}|${s.sessions}|${s.exit}`;
  if (memo.has(key)) return memo.get(key);
  const day = days[i], session = F.nextTradingDay(day.date), pick = R.pickSpread(day, opt, session, s);
  let out;
  if (!pick) out = { kind: "none" };
  else {
    const p = F.planOrder(day, pick.order, [], day.date, session);
    if ("error" in p) out = { kind: "none", why: p.error };
    else {
      let t = { ...p.contract, ...pick.order, lot: p.contract.lot, id: key, status: "pending", validFrom: session, maxLoss: p.maxLoss, margin: p.margin }, j = i + 1;
      for (; j < days.length; j++) { const u = F.evaluateFno(t, days[j], days[j].date); if (u) t = { ...t, ...u }; if (t.status === "closed" || t.status === "cancelled" || days[j].date >= t.expiry) break; }
      if (t.status === "cancelled") out = { kind: "unfilled", end: j, why: t.exitReason };
      else if (t.status !== "closed") out = { kind: "unfinished", end: Math.min(j, days.length - 1), why: t.note };
      else {
        const pnl = F.tradePnl(t);
        if (-pnl > t.maxLoss + 0.01) throw new Error(`Lost more than its maximum: ${JSON.stringify(t)}`);
        out = { kind: "trade", end: j, i, opt, plan: p.maxLoss, pnl, gapCost: GAP * F.qty(t) * (t.settled ? 2 : 4), t };
      }
    }
  }
  memo.set(key, out);
  return out;
}

/** Walk the sessions one trade at a time. `way` may change the rule's direction. */
function walk(s, from, to, way = (o) => o) {
  const trades = [], count = { signals: 0, none: 0, unfilled: 0, unfinished: 0, waited: 0 };
  let last = null;
  for (let i = from; i < to;) {
    const d = closesTo[i].length ? R.direction(s.rule, closesTo[i]) : null;
    if (!d) { i++; continue; }
    count.signals++;
    const o = outcome(i, way(d), s);
    if (o.kind === "none") { count.none++; i++; continue; }
    if (last && last.end === i && o.plan && Math.max(0, -last.pnl) + o.plan > F.FNO.dayLoss) { count.waited++; i++; continue; } // daily loss limit
    if (o.kind === "trade") { trades.push(o); last = o; } else count[o.kind]++;
    i = Math.max(i + 1, o.end);
  }
  return { trades, count };
}

/* ---------- figures ---------- */
let seed = 20261231;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const sum = (v) => v.reduce((a, b) => a + b, 0), r0 = (v) => Math.round(v);
function stats(trades, gap) {
  const v = trades.map((t) => t.pnl - gap * t.gapCost), n = v.length;
  if (!n) return { n: 0 };
  let run = 0, worst = 0, eq = 0, peak = 0, dd = 0, streak = 0, longest = 0;
  for (const x of v) {
    if (x < 0) { run += x; streak++; } else { run = 0; streak = 0; }
    worst = Math.min(worst, run); longest = Math.max(longest, streak);
    eq += x; peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak);
  }
  const boot = Array.from({ length: 5000 }, () => { let t = 0; for (let k = 0; k < n; k++) t += v[Math.floor(rnd() * n)]; return t / n; }).sort((a, b) => a - b);
  return { n, win: r0((100 * v.filter((x) => x > 0).length) / n), avg: r0(sum(v) / n), total: r0(sum(v)), worstRun: r0(worst), longest, drawdown: r0(dd), lo: r0(boot[125]), hi: r0(boot[4874]) };
}
const flip = (o) => (o === "CE" ? "PE" : "CE");
const line = (name, x) => console.log(name.padEnd(30), x.n ? `n ${String(x.n).padStart(3)}  win ${x.win}%  avg ${x.avg}  total ${x.total}  worst run ${x.worstRun} (${x.longest})  drawdown ${x.drawdown}  95% ${x.lo}..${x.hi}` : "no trades");
const name = (s) => `${s.rule} / ${s.sessions}+ sessions / ${s.exit}`;

console.log(`Sessions ${days.length}: ${days[0].date} to ${days.at(-1).date}; settings chosen up to ${days[cut - 1].date}, judged from ${days[cut].date}`);
console.log(`Unreadable files ${bad.length} ${bad.slice(0, 5).join("; ")}; sessions without a Nifty close ${closesTo.filter((c) => !c.length).length}; Yahoo and NSE closes differ by over 0.1% on ${off.length}: ${off.slice(0, 5)}`);
console.log(`\nEARLY PART, after charges and an assumed ₹${GAP} per share per option order`);
const early = R.ALL_SETTINGS.map((s) => ({ s, ...walk(s, 0, cut) })).map((x) => ({ ...x, st: stats(x.trades, 1) }));
early.forEach((x) => { line(name(x.s), x.st); console.log("   ", JSON.stringify(x.count)); });
const usable = early.filter((x) => x.st.n >= 20).sort((a, b) => b.st.avg - a.st.avg);
if (!usable.length) { console.log("No setting made 20 trades in the early part."); process.exit(1); }
const best = usable[0].s;
console.log(`\nCHOSEN: ${name(best)}`);

const late = walk(best, cut, days.length), opposite = walk(best, cut, days.length, flip);
const L = { charges: stats(late.trades, 0), gap: stats(late.trades, 1), gap2: stats(late.trades, 2) };
console.log("\nLATER PART"); line("chosen, charges only", L.charges); line("chosen, with gap cost", L.gap); line("chosen, double gap cost", L.gap2); console.log("   ", JSON.stringify(late.count));
const opp = stats(opposite.trades, 1); line("opposite direction", opp);
const coin = Array.from({ length: RUNS }, () => { const t = walk(best, cut, days.length, () => (rnd() < 0.5 ? "CE" : "PE")).trades; return sum(t.map((x) => x.pnl - x.gapCost)) / (t.length || 1); }).sort((a, b) => a - b);
const random = { avg: r0(sum(coin) / RUNS), lo: r0(coin[25]), hi: r0(coin[974]), asGood: r0((100 * coin.filter((x) => x >= L.gap.avg).length) / RUNS) };
console.log(`coin-flip direction: avg ${random.avg}, 95% of runs ${random.lo}..${random.hi}; ${random.asGood}% of runs did at least as well`);
console.log("\nFor information only, the other 11 in the later part (not used to choose anything)");
const others = R.ALL_SETTINGS.filter((s) => s !== best).map((s) => ({ s, st: stats(walk(s, cut, days.length).trades, 1) }));
others.forEach((x) => line(name(x.s), x.st));
const reasons = {}; late.trades.forEach((t) => { reasons[t.t.exitReason] = (reasons[t.t.exitReason] ?? 0) + 1; }); console.log("\nExits:", JSON.stringify(reasons), "rise/fall:", late.trades.filter((t) => t.opt === "CE").length, late.trades.filter((t) => t.opt === "PE").length);

if (process.argv.includes("--save")) {
  const out = {
    ranOn: new Date().toISOString().slice(0, 10), from: days[0].date, to: days.at(-1).date, judgedFrom: days[cut].date, sessions: days.length, tried: R.ALL_SETTINGS.length,
    chosen: best, gap: GAP, early: stats(early.find((x) => x.s === best).trades, 1), later: L.gap, laterNoGap: L.charges, opposite: opp, random,
    proven: L.gap.lo > 0, othersPositive: others.filter((x) => x.st.lo > 0).length,
  };
  fs.writeFileSync(path.join(ROOT, "src", "lib", "fnoBacktest.json"), `${JSON.stringify(out, null, 2)}\n`);
  fs.writeFileSync(path.join(DIR, "later-trades.json"), JSON.stringify(late.trades.map((x) => ({ ...x.t, pnl: x.pnl, signal: days[x.i].date }))));
  console.log("Saved.");
}
