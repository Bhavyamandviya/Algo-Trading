import "server-only";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { totp } from "./totp";
import type { Candle, LiveQuote } from "./types";

/**
 * Read-only client for the Groww Trade API (https://groww.in/trade-api/docs/curl).
 * This app is for paper trading, so it only ever calls market-data endpoints.
 * Order, portfolio and margin endpoints are deliberately not reachable from here.
 */
const BASE = "https://api.groww.in";
const READ_ONLY = [/^\/v1\/live-data\/quote$/, /^\/v1\/live-data\/ltp$/, /^\/v1\/historical\/candles$/];
const TOKEN_FILE = path.join(process.cwd(), "data", "groww.json");

export class GrowwError extends Error {
  constructor(message: string, public auth = false) { super(message); }
}

type Source = "pasted" | "env-token" | "api-key" | "totp";
interface Cached { token: string; expiresAt: number; source: Source }
let cached: Cached | null = null;

/** Groww access tokens expire every day at 6:00 AM IST. */
function next6amIST(from = Date.now()) {
  const ist = new Date(from + 5.5 * 3600e3);
  const six = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 6, 0) - 5.5 * 3600e3;
  return six > from ? six : six + 864e5;
}

async function readPasted(): Promise<Cached | null> {
  try {
    const j = JSON.parse(await fs.readFile(TOKEN_FILE, "utf8")) as { token?: string; savedAt?: number };
    if (!j.token || !j.savedAt) return null;
    const expiresAt = next6amIST(j.savedAt);
    return expiresAt > Date.now() ? { token: j.token, expiresAt, source: "pasted" } : null;
  } catch {
    return null;
  }
}

export async function savePastedToken(token: string) {
  await fs.mkdir(path.dirname(TOKEN_FILE), { recursive: true });
  await fs.writeFile(TOKEN_FILE, JSON.stringify({ token: token.trim(), savedAt: Date.now() }));
  cached = null;
}

export async function clearPastedToken() {
  await fs.rm(TOKEN_FILE, { force: true });
  cached = null;
}

/** Which way of signing in is set up, without making any request. */
export async function configuredSource(): Promise<Source | null> {
  if (await readPasted()) return "pasted";
  if (process.env.GROWW_ACCESS_TOKEN) return "env-token";
  if (process.env.GROWW_API_KEY && process.env.GROWW_API_SECRET) return "api-key";
  if (process.env.GROWW_TOTP_TOKEN && process.env.GROWW_TOTP_SECRET) return "totp";
  return null;
}

async function generate(body: Record<string, string>, bearer: string, source: Source): Promise<Cached> {
  const r = await fetch(`${BASE}/v1/token/api/access`, {
    method: "POST",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  const token = j?.token ?? j?.payload?.token;
  if (!r.ok || !token) {
    const why = j?.error?.message ?? j?.message ?? `HTTP ${r.status}`;
    throw new GrowwError(`Groww sign-in failed: ${why}. If you use an API key, approve it for today on the Groww API Keys page.`, true);
  }
  return { token, expiresAt: next6amIST(), source };
}

async function getToken(): Promise<Cached> {
  if (cached && cached.expiresAt > Date.now() + 60e3) return cached;
  const pasted = await readPasted();
  if (pasted) return (cached = pasted);
  if (process.env.GROWW_ACCESS_TOKEN) return (cached = { token: process.env.GROWW_ACCESS_TOKEN, expiresAt: next6amIST(), source: "env-token" });
  const key = process.env.GROWW_API_KEY, secret = process.env.GROWW_API_SECRET;
  if (key && secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    const checksum = createHash("sha256").update(secret + ts).digest("hex");
    return (cached = await generate({ key_type: "approval", checksum, timestamp: ts }, key, "api-key"));
  }
  const tt = process.env.GROWW_TOTP_TOKEN, ts = process.env.GROWW_TOTP_SECRET;
  if (tt && ts) return (cached = await generate({ key_type: "totp", totp: totp(ts) }, tt, "totp"));
  throw new GrowwError("Groww isn't connected. Paste today's access token on the Positions page, or set Groww keys in .env.", true);
}

async function get<T>(p: string, params: Record<string, string>, retried = false): Promise<T> {
  if (!READ_ONLY.some((re) => re.test(p))) throw new GrowwError(`Blocked: ${p} is not a read-only market data endpoint.`);
  const tok = await getToken();
  const r = await fetch(`${BASE}${p}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${tok.token}`, Accept: "application/json", "X-API-VERSION": "1.0" },
    cache: "no-store",
  });
  const j = await r.json().catch(() => null);
  if (r.ok && j?.status === "SUCCESS") return j.payload as T;
  const code = j?.error?.code as string | undefined;
  // 403 with a working token means the account's plan doesn't include this data, not an expired token.
  if (r.status === 403) throw new GrowwError("Groww accepted the token but refused market data (403). Your Trading API plan probably doesn't include live data; check the subscription on Groww's Trading APIs page.");
  const authFail = r.status === 401 || code === "GA005";
  if (authFail) {
    cached = null;
    if (!retried && tok.source !== "pasted" && tok.source !== "env-token") return get<T>(p, params, true);
    throw new GrowwError(tok.source === "pasted" || tok.source === "env-token"
      ? "Groww rejected the access token. It expires every day at 6 AM, so paste a fresh one on the Positions page."
      : "Groww rejected the sign-in. Check your API keys and today's approval.", true);
  }
  if (r.status === 429) throw new GrowwError("Groww rate limit reached. Wait a minute and try again.");
  throw new GrowwError(`Groww: ${j?.error?.message ?? `HTTP ${r.status}`}${code ? ` (${code})` : ""}`);
}

const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(+v) ? +v : null);

/** The REST docs show ohlc as either an object or a loose string like "{open: 1,high: 2,...}". */
function parseOhlc(o: unknown) {
  if (o && typeof o === "object") {
    const x = o as Record<string, unknown>;
    return { open: num(x.open), high: num(x.high), low: num(x.low), close: num(x.close) };
  }
  if (typeof o === "string") {
    const pick = (k: string) => num(o.match(new RegExp(`${k}\\s*:\\s*(-?[\\d.]+)`))?.[1]);
    return { open: pick("open"), high: pick("high"), low: pick("low"), close: pick("close") };
  }
  return { open: null, high: null, low: null, close: null };
}

export async function quote(ticker: string, exchange: "NSE" | "BSE" = "NSE"): Promise<LiveQuote> {
  const q = await get<Record<string, unknown>>("/v1/live-data/quote", { exchange, segment: "CASH", trading_symbol: ticker });
  const ohlc = parseOhlc(q.ohlc);
  const depth = (q.depth ?? {}) as { buy?: { price: unknown; quantity: unknown }[]; sell?: { price: unknown; quantity: unknown }[] };
  const lvl = (a?: { price: unknown; quantity: unknown }[]) => (a ?? []).slice(0, 5).map((d) => ({ price: num(d.price) ?? 0, quantity: num(d.quantity) ?? 0 }));
  const ltt = num(q.last_trade_time);
  return {
    price: num(q.last_price),
    change: num(q.day_change),
    changePct: num(q.day_change_perc),
    open: ohlc.open, high: ohlc.high, low: ohlc.low, prevClose: ohlc.close,
    volume: num(q.volume),
    avgPrice: num(q.average_price),
    upperCircuit: num(q.upper_circuit_limit),
    lowerCircuit: num(q.lower_circuit_limit),
    totalBuyQty: num(q.total_buy_quantity),
    totalSellQty: num(q.total_sell_quantity),
    week52High: num(q.week_52_high),
    week52Low: num(q.week_52_low),
    depth: { buy: lvl(depth.buy), sell: lvl(depth.sell) },
    time: ltt ? new Date(ltt).toISOString() : null,
  };
}

/** Last traded prices, keyed by ticker. Up to 50 per call. */
export async function ltp(tickers: string[], exchange: "NSE" | "BSE" = "NSE"): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let i = 0; i < tickers.length; i += 50) {
    const chunk = tickers.slice(i, i + 50);
    const p = await get<Record<string, unknown>>("/v1/live-data/ltp", { segment: "CASH", exchange_symbols: chunk.map((t) => `${exchange}_${t}`).join(",") });
    for (const t of chunk) {
      const v = num(p[`${exchange}_${t}`]);
      if (v != null) out[t] = v;
    }
  }
  return out;
}

export type Interval = "1minute" | "5minute" | "15minute" | "1hour" | "1day";

const istStamp = (ms: number) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 19).replace("T", " ");

/** Candles in IST. 5-minute data reaches back 30 days per request, daily 180 days. */
export async function candles(ticker: string, fromMs: number, toMs: number, interval: Interval, exchange: "NSE" | "BSE" = "NSE"): Promise<Candle[]> {
  const p = await get<{ candles?: unknown[][] }>("/v1/historical/candles", {
    exchange, segment: "CASH", groww_symbol: `${exchange}-${ticker}`,
    start_time: istStamp(fromMs), end_time: istStamp(toMs), candle_interval: interval,
  });
  return (p.candles ?? [])
    .map((c) => {
      const ts = typeof c[0] === "number" ? istStamp(c[0] * 1000) : String(c[0]).replace("T", " ");
      return { date: ts.slice(0, 10), time: ts.slice(11, 16), open: num(c[1]) ?? NaN, high: num(c[2]) ?? NaN, low: num(c[3]) ?? NaN, close: num(c[4]) ?? NaN, volume: num(c[5]) ?? 0 };
    })
    .filter((c) => isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close));
}

let lastStatus: { at: number; value: { connected: boolean; source: Source | null; message: string } } | null = null;

/** Connection check, cached for 2 minutes so page loads don't spend rate limit. */
export async function status(fresh = false) {
  if (!fresh && lastStatus && Date.now() - lastStatus.at < 120e3) return lastStatus.value;
  const value = await checkStatus();
  lastStatus = { at: Date.now(), value };
  return value;
}

async function checkStatus() {
  const source = await configuredSource();
  if (!source) return { connected: false, source: null, message: "Not connected. Prices come from Yahoo Finance (delayed)." };
  try {
    const q = await quote("RELIANCE");
    const t = await getToken();
    const until = new Date(t.expiresAt + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    return { connected: q.price != null, source, message: `Connected. Live NSE data until ${until} IST.` };
  } catch (e) {
    return { connected: false, source, message: e instanceof Error ? e.message : String(e) };
  }
}
