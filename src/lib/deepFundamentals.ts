import "server-only";
import YahooFinance from "yahoo-finance2";
import type { MetricRow, QuarterRow } from "./types";

/**
 * Income statement, balance sheet and cash flow over time, from Yahoo's reported figures. Only what
 * Yahoo has is shown: some companies are missing quarters, so "a year ago" is matched by date and
 * left out when that quarter isn't there, never guessed.
 */
const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
type Raw = Record<string, unknown>;
const cache = new Map<string, { at: number; v: DeepFundamentals }>();

export interface DeepFundamentals { rows: MetricRow[]; quarters: QuarterRow[] }

const num = (r: Raw | undefined, ...keys: string[]) => { for (const k of keys) { const v = r?.[k]; if (typeof v === "number" && isFinite(v)) return v; } return null; };
const day = (r: Raw) => new Date(r.date as string | Date).toISOString().slice(0, 10);
const cr = (v: number) => `₹${Math.round(v / 1e7).toLocaleString("en-IN")} Cr`;
const pc = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
/** Growth needs a positive base: a swing from loss to profit has no meaningful percentage. */
const growth = (now: number | null, then: number | null) => (now != null && then != null && then > 0 ? ((now - then) / then) * 100 : null);
const yearApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b) - 365 * 864e5) <= 20 * 864e5;

export function summariseStatements(qRaw: Raw[], aRaw: Raw[], isBank: boolean): DeepFundamentals {
  const q = [...qRaw].sort((a, b) => day(a).localeCompare(day(b))), a = [...aRaw].sort((x, y) => day(x).localeCompare(day(y)));
  const rev = (r?: Raw) => num(r, "totalRevenue", "operatingRevenue"), ni = (r?: Raw) => num(r, "netIncomeCommonStockholders", "netIncome");
  const quarters: QuarterRow[] = q.map((r) => {
    const ago = q.find((x) => yearApart(day(r), day(x)));
    const v = rev(r), p = ni(r);
    return { period: day(r), revenueCr: v != null ? Math.round(v / 1e7) : null, profitCr: p != null ? Math.round(p / 1e7) : null, revenueYoY: growth(v, rev(ago)), profitYoY: growth(p, ni(ago)), marginPct: v && p != null ? (p / v) * 100 : null };
  }).filter((x) => x.revenueCr != null || x.profitCr != null).slice(-6);
  const rows: MetricRow[] = [];
  const add = (label: string, value: string, signal: string, note: string) => rows.push({ label, value, signal, note });
  const lq = quarters.at(-1);
  if (lq?.revenueYoY != null) add("Quarterly sales vs a year ago", pc(lq.revenueYoY), lq.revenueYoY >= 12 ? "Good" : lq.revenueYoY < 0 ? "Poor" : "Neutral", `Quarter to ${lq.period}`);
  if (lq?.profitYoY != null) add("Quarterly profit vs a year ago", pc(lq.profitYoY), lq.profitYoY >= 25 ? "Good" : lq.profitYoY < 0 ? "Poor" : "Neutral", `Quarter to ${lq.period}: ₹${lq.profitCr?.toLocaleString("en-IN")} Cr. O'Neil looked for 25%+`);
  const L = a.at(-1);
  if (L) {
    const y = day(L).slice(0, 4);
    const back = a.find((x) => Number(y) - Number(day(x).slice(0, 4)) === 3);
    const cagr = (now: number | null, then: number | null) => (now != null && then != null && now > 0 && then > 0 ? ((now / then) ** (1 / 3) - 1) * 100 : null);
    const sc = cagr(rev(L), rev(back)), pcg = cagr(ni(L), ni(back));
    if (sc != null) add("Sales growth, 3 years a year", pc(sc), sc >= 12 ? "Good" : sc < 4 ? "Poor" : "Neutral", `FY${Number(y) - 3} to FY${y}`);
    if (pcg != null) add("Profit growth, 3 years a year", pc(pcg), pcg >= 15 ? "Good" : pcg < 0 ? "Poor" : "Neutral", `FY${Number(y) - 3} to FY${y}`);
    // Return on capital, debt and free cash flow don't mean the same thing for banks and lenders.
    if (!isBank) {
      const ebit = num(L, "EBIT", "operatingIncome"), ta = num(L, "totalAssets"), cl = num(L, "currentLiabilities");
      if (ebit != null && ta != null && cl != null && ta > cl) { const v = (ebit / (ta - cl)) * 100; add("Return on capital (ROCE)", `${v.toFixed(1)}%`, v >= 15 ? "Good" : v < 8 ? "Poor" : "Neutral", `FY${y}: operating profit ÷ (assets − current liabilities)`); }
      const fcf = num(L, "freeCashFlow");
      if (fcf != null) add("Free cash flow", cr(fcf), fcf > 0 ? "Good" : "Poor", `FY${y}: cash left after running and investing in the business`);
      const debt = num(L, "totalDebt"), prev = a.at(-2), d0 = num(prev, "totalDebt");
      if (debt != null) { const g = growth(debt, d0); add("Total debt", cr(debt), g == null ? "Neutral" : g > 15 ? "Caution" : g < -5 ? "Good" : "Neutral", g != null ? `${pc(g)} from the year before` : `FY${y}`); }
      const int = num(L, "interestExpense");
      if (ebit != null && int && int > 0) { const v = ebit / int; add("Interest cover", `${v.toFixed(1)}×`, v >= 4 ? "Good" : v < 1.5 ? "Poor" : "Neutral", "Operating profit ÷ interest cost"); }
    }
  }
  return { rows, quarters };
}

export async function deepFundamentals(symbol: string, sector = ""): Promise<DeepFundamentals> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.v;
  const get = async (type: "quarterly" | "annual") =>
    (await yf.fundamentalsTimeSeries(symbol, { period1: new Date(Date.now() - 2000 * 864e5), type, module: "all" }, { validateResult: false })) as unknown as Raw[];
  const [q, a] = await Promise.all([get("quarterly"), get("annual")]);
  const v = summariseStatements(q ?? [], a ?? [], /financ|bank|insur/i.test(sector));
  cache.set(symbol, { at: Date.now(), v });
  return v;
}
