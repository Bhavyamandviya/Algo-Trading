export const isNum = (v: unknown): v is number => typeof v === "number" && isFinite(v);

export const fmt = (v: number | null | undefined, d = 2) =>
  isNum(v) ? v.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—";

export function rupees(v: number | null | undefined, d = 0) {
  if (!isNum(v)) return "—";
  const r = Math.round(v * 10 ** d) / 10 ** d; // avoid "−₹0" from float noise
  return `${r < 0 ? "−" : ""}₹${Math.abs(r).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d })}`;
}

export const tone = (v: number | null | undefined) => (isNum(v) ? (v > 0 ? "up" : v < 0 ? "down" : "") : "");

export const cleanSymbol = (s: string) =>
  String(s || "").toUpperCase().replace(/^NSE:|\.NS$/g, "").replace(/[^A-Z0-9&-]/g, "").slice(0, 20);

export const httpsOnly = (url?: string) => (url && url.startsWith("https://") ? url : undefined);
