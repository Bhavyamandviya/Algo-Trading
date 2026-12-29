import type { MetricRow, TradeVerdict } from "./types";

/** The parts of the morning note that are plain rules, kept apart from the AI so they can be tested. */

export interface TradeFacts {
  price: number; entry: number; stop: number; target: number;
  /** Average daily range (ATR), 50-day average and weekly stage (1 to 4), where known. */
  atr: number | null; ma50: number | null; stage: number | null;
  /** Next results date and today's date, YYYY-MM-DD. */
  results: string | null; today: string; weekAhead: string;
  sessionsHeld: number;
}

const ORDER: TradeVerdict[] = ["Still valid", "Weaker", "Broken"];
/** The AI may be more cautious than the rules, never less. */
export const worse = (a: TradeVerdict, b: TradeVerdict): TradeVerdict => ORDER[Math.max(ORDER.indexOf(a), ORDER.indexOf(b))];

const r2 = (v: number) => v.toFixed(2);

/** What the price alone says about a long trade held for days or longer. */
export function ruleCheck(f: TradeFacts): { verdict: TradeVerdict; flags: string[] } {
  const flags: string[] = [];
  let verdict: TradeVerdict = "Still valid";
  const mark = (v: TradeVerdict, s: string) => { verdict = worse(verdict, v); flags.push(s); };
  if (f.price <= f.stop) mark("Broken", `The price (₹${r2(f.price)}) is at or below the stop (₹${r2(f.stop)}).`);
  else if (f.atr && f.price - f.stop < 0.5 * f.atr) mark("Weaker", `Only ₹${r2(f.price - f.stop)} above the stop, less than half a normal day's move (₹${r2(f.atr)}).`);
  if (f.ma50 && f.price < f.ma50) mark("Weaker", `Below its 50-day average (₹${r2(f.ma50)}).`);
  if (f.stage === 3 || f.stage === 4) mark("Weaker", f.stage === 4 ? "The weekly chart is in a downtrend (Stage 4)." : "The weekly uptrend is stalling (Stage 3).");
  // Worth knowing, but they don't make the trade worse by themselves.
  if (f.results && f.results >= f.today && f.results <= f.weekAhead) flags.push(`Results are due on ${f.results}: the price could jump past the stop.`);
  if (f.target > f.price && f.target - f.price < 0.5 * (f.atr ?? 0)) flags.push(`Within half a normal day's move of the target (₹${r2(f.target)}).`);
  if (f.sessionsHeld >= 20 && f.price < f.entry + 0.25 * (f.target - f.entry)) flags.push(`Held ${f.sessionsHeld} sessions with little progress towards the target.`);
  return { verdict, flags };
}

/**
 * Drop AI sentences that contain a figure not found in the data it was given. A figure may be rounded:
 * "₹245" matches 245.33. Single digits are let through ("3 trades"), since they match almost anything.
 */
export function grounded(lines: string[], source: string): string[] {
  // Dates are not figures: without this, "12%" would match the 12 in 2026-12-29.
  const undated = (s: string) => s.replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/\b\d{1,2}(?:st|nd|rd|th)? (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:,? \d{4})?|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:,? \d{4})?/g, " ");
  const nums = (s: string) => [...undated(s).replace(/(\d),(?=\d)/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
  const known = nums(source).map(Number);
  return lines.filter((l) => nums(l).every((n) => {
    if (/^\d$/.test(n)) return true;
    const half = 0.5 * 10 ** -(n.split(".")[1]?.length ?? 0) + 1e-9;
    return known.some((k) => Math.abs(k - Number(n)) <= half);
  }));
}

export const factRow = (label: string, value: string, note?: string): MetricRow => ({ label, value, signal: "", ...(note && { note }) });
