import "server-only";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import type { FnoPick, FnoTrade } from "./fno";
import type { Alert, IntradayDay, Lesson, Prep, Review, Settings, Trade, Watchlist } from "./types";

/**
 * App data, as one JSON document.
 *
 * With Upstash Redis configured (KV_REST_API_URL + KV_REST_API_TOKEN from Vercel's Upstash
 * integration, or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN), the document lives in Redis,
 * so the local app and the Vercel deployment share it. The first time Redis is empty, it is seeded
 * from the local file, so existing trades carry over. Writes use compare-and-set on a version
 * number, so the local background refresh and the website can't overwrite each other.
 *
 * Without Redis, it is the local file data/paper-desk.json, as before.
 */
export interface DB {
  trades: Trade[];
  reviews: Record<string, Review>;
  prep: Record<string, Prep>;
  settings: Settings;
  lessons: Lesson[];
  intraday: Record<string, IntradayDay>;
  /** Named lists besides the main one (settings.watchlist, which the intraday desk and Sunday prep use). */
  watchlists: Watchlist[];
  alerts: Alert[];
  /** F&O paper trades: their own money and record, never mixed with `trades`. */
  fno: FnoTrade[];
  /** The automatic F&O picker's latest decisions, newest last. */
  fnoPicks: FnoPick[];
}

const FILE = path.join(process.cwd(), "data", "paper-desk.json");
const EMPTY: DB = { trades: [], reviews: {}, prep: {}, settings: { capital: 100000, riskPct: 1, watchlist: [], intradayAuto: true, intradayRiskPct: 0.5, intradayMax: 3, intradayPerDay: 50, taxSlabPct: 30 }, lessons: [], intraday: {}, watchlists: [], alerts: [], fno: [], fnoPicks: [] };
const KEY = "paper-desk:db", VER = "paper-desk:db:version";

const normalise = (raw: Partial<DB>): DB => ({ ...EMPTY, ...raw, settings: { ...EMPTY.settings, ...raw.settings }, lessons: raw.lessons ?? [], intraday: raw.intraday ?? {}, watchlists: raw.watchlists ?? [], alerts: raw.alerts ?? [], fno: raw.fno ?? [], fnoPicks: raw.fnoPicks ?? [] });

/* ---------- Upstash Redis over its REST API (no extra dependency) ---------- */

function redisConfig() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

export const storageKind = () => (redisConfig() ? "redis" : "file");

async function redis<T = unknown>(cmd: (string | number)[]): Promise<T> {
  const c = redisConfig()!;
  const r = await fetch(c.url, { method: "POST", headers: { Authorization: `Bearer ${c.token}` }, body: JSON.stringify(cmd), cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { result?: T; error?: string } | null;
  if (!r.ok || j?.error) throw new Error(`Database error: ${j?.error ?? `HTTP ${r.status}`}. Check the Upstash Redis settings.`);
  return j!.result as T;
}

/** Small values outside the main document (e.g. the pasted Groww token). */
export async function kvGet(key: string): Promise<string | null> {
  const file = () => fs.readFile(path.join(process.cwd(), "data", `${key}.json`), "utf8").catch(() => null);
  if (!redisConfig()) return file();
  const v = await redis<string | null>(["GET", `paper-desk:${key}`]);
  if (v != null || !/^(research-runs|backtest-)/.test(key)) return v;
  // First use of the shared database: carry over saved picks and backtests from this computer.
  const local = await file();
  if (local != null) await redis(["SET", `paper-desk:${key}`, local, "NX"]);
  return local;
}
export async function kvSet(key: string, value: string | null): Promise<void> {
  if (redisConfig()) { await redis(value == null ? ["DEL", `paper-desk:${key}`] : ["SET", `paper-desk:${key}`, value]); return; }
  const f = path.join(process.cwd(), "data", `${key}.json`);
  if (value == null) { await fs.rm(f, { force: true }); return; }
  await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.writeFile(f, value);
}

/**
 * Run `f` unless another server is already doing the same job; then returns null. Without the shared
 * database there is only one server, so it just runs. The lock frees itself after `seconds`, in case the server dies.
 */
export async function withLock<T>(name: string, seconds: number, f: () => Promise<T>): Promise<T | null> {
  if (!redisConfig()) return f();
  const key = `paper-desk:lock:${name}`, id = randomUUID();
  if ((await redis<string | null>(["SET", key, id, "NX", "EX", seconds])) !== "OK") return null;
  try { return await f(); } finally {
    await redis(["EVAL", "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", 1, key, id]).catch(() => {});
  }
}

const CAS = `if (redis.call('GET', KEYS[2]) or '0') == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2]); redis.call('SET', KEYS[2], ARGV[3]); return 1
else return 0 end`;

async function loadRedis(): Promise<{ db: DB; version: string }> {
  const [doc, ver] = await redis<[string | null, string | null]>(["MGET", KEY, VER]);
  if (doc) return { db: normalise(JSON.parse(doc)), version: ver ?? "0" };
  // First use: carry over whatever the local file has (on Vercel there is no file, so this is empty).
  const seed = await loadFile();
  if (seed.trades.length || seed.settings.watchlist.length || Object.keys(seed.reviews).length) {
    await redis(["EVAL", CAS, 2, KEY, VER, "0", JSON.stringify(seed), "1"]);
    return loadRedis();
  }
  return { db: seed, version: "0" };
}

/* ---------- local file ---------- */

async function loadFile(): Promise<DB> {
  try {
    return normalise(JSON.parse(await fs.readFile(FILE, "utf8")));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EROFS") return structuredClone(EMPTY);
    throw e;
  }
}

async function saveFile(db: DB) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2));
  // On Windows, replacing a file fails (EPERM/EBUSY) while another request has it open for reading.
  // Retry briefly; that read finishes within milliseconds.
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, FILE);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") || attempt >= 8) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
}

/* ---------- public API ---------- */

// On globalThis: the background job and the API routes load this module separately, and two queues
// writing the same file could overwrite each other's changes.
const q = globalThis as unknown as { __pdStoreQueue?: Promise<unknown> };

export async function read(): Promise<DB> {
  await q.__pdStoreQueue?.catch(() => {});
  return redisConfig() ? (await loadRedis()).db : loadFile();
}

/** Run a mutation atomically against the stored data. */
export function mutate<T>(fn: (db: DB) => T | Promise<T>): Promise<T> {
  const run = (q.__pdStoreQueue ?? Promise.resolve()).then(async () => {
    if (!redisConfig()) {
      const db = await loadFile();
      const out = await fn(db);
      await saveFile(db);
      return out;
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const { db, version } = await loadRedis();
      const out = await fn(db);
      const next = String(Number(version) + 1);
      if ((await redis<number>(["EVAL", CAS, 2, KEY, VER, version, JSON.stringify(db), next])) === 1) {
        // Keep a local copy as a backup when running on this computer; ignored on Vercel.
        saveFile(db).catch(() => {});
        return out;
      }
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 150)); // someone else saved first: retry on fresh data
    }
    throw new Error("Couldn't save: the data kept changing underneath. Try again.");
  });
  q.__pdStoreQueue = run.catch(() => {});
  return run;
}
