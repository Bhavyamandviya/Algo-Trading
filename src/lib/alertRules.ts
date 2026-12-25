import type { Alert, AlertKind } from "./types";

/** Alert wording and conditions, shared by the page and the server. */
export const ALERT_KINDS: Record<AlertKind, { label: string; unit: string; hint: string }> = {
  price_above: { label: "Price rises to", unit: "₹", hint: "e.g. a resistance level" },
  price_below: { label: "Price falls to", unit: "₹", hint: "e.g. a support level" },
  day_up: { label: "Up on the day by", unit: "%", hint: "e.g. 3" },
  day_down: { label: "Down on the day by", unit: "%", hint: "e.g. 3" },
  rsi_above: { label: "Daily RSI rises above", unit: "", hint: "70 is often called overbought" },
  rsi_below: { label: "Daily RSI falls below", unit: "", hint: "30 is often called oversold" },
  ma_above: { label: "Price above its moving average of", unit: "days", hint: "20, 50 or 200" },
  ma_below: { label: "Price below its moving average of", unit: "days", hint: "20, 50 or 200" },
  setup: { label: "A tested swing setup fires", unit: "", hint: "" },
};
export const ALERT_KEYS = Object.keys(ALERT_KINDS) as AlertKind[];

export function describe(a: Pick<Alert, "kind" | "value">) {
  const k = ALERT_KINDS[a.kind];
  return a.kind === "setup" ? k.label : `${k.label} ${k.unit === "₹" ? "₹" : ""}${a.value}${k.unit === "%" ? "%" : k.unit === "days" ? " days" : ""}`;
}

export interface Facts { price: number; changePct: number; rsi: number | null; ma: number | null }
const n = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** What happened, if the condition is met; otherwise null. */
export function met(a: Pick<Alert, "kind" | "value">, f: Facts): string | null {
  const day = `${f.changePct >= 0 ? "+" : ""}${f.changePct.toFixed(2)}% on the day`;
  switch (a.kind) {
    case "price_above": return f.price >= a.value ? `₹${n(f.price)}, at or above ₹${n(a.value)}` : null;
    case "price_below": return f.price <= a.value ? `₹${n(f.price)}, at or below ₹${n(a.value)}` : null;
    case "day_up": return f.changePct >= a.value ? `${day}, at ₹${n(f.price)}` : null;
    case "day_down": return f.changePct <= -a.value ? `${day}, at ₹${n(f.price)}` : null;
    case "rsi_above": return f.rsi != null && f.rsi > a.value ? `RSI ${f.rsi.toFixed(1)}, at ₹${n(f.price)}` : null;
    case "rsi_below": return f.rsi != null && f.rsi < a.value ? `RSI ${f.rsi.toFixed(1)}, at ₹${n(f.price)}` : null;
    case "ma_above": return f.ma != null && f.price > f.ma ? `₹${n(f.price)}, above the ${a.value}-day average ₹${n(f.ma)}` : null;
    case "ma_below": return f.ma != null && f.price < f.ma ? `₹${n(f.price)}, below the ${a.value}-day average ₹${n(f.ma)}` : null;
    default: return null;
  }
}

export function valueError(kind: AlertKind, v: number): string | null {
  if (kind === "setup") return null;
  if (!(v > 0)) return "Enter a number above 0.";
  if (kind.startsWith("rsi") && v >= 100) return "RSI runs from 0 to 100.";
  if (kind.startsWith("ma") && ![20, 50, 200].includes(v)) return "Use a 20, 50 or 200-day average.";
  if (kind.startsWith("day") && v > 20) return "A stock's daily limit is 20% or less.";
  return null;
}
