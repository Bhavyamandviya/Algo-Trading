import "server-only";
import { promises as fs } from "fs";
import path from "path";
import type { Prep, Review, Settings, Trade } from "./types";

/**
 * A small JSON-file database for a single-user local app.
 * Writes go through a queue so concurrent requests never interleave.
 */
interface DB {
  trades: Trade[];
  reviews: Record<string, Review>;
  prep: Record<string, Prep>;
  settings: Settings;
}

const FILE = path.join(process.cwd(), "data", "paper-desk.json");
const EMPTY: DB = { trades: [], reviews: {}, prep: {}, settings: { capital: 100000, riskPct: 1, watchlist: [] } };

let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<DB> {
  try {
    const raw = JSON.parse(await fs.readFile(FILE, "utf8"));
    return { ...EMPTY, ...raw, settings: { ...EMPTY.settings, ...raw.settings } };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(EMPTY);
    throw e;
  }
}

async function save(db: DB) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = FILE + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(db, null, 2));
  await fs.rename(tmp, FILE);
}

export async function read(): Promise<DB> {
  await queue.catch(() => {});
  return load();
}

/** Run a mutation atomically against the stored data. */
export function mutate<T>(fn: (db: DB) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const db = await load();
    const out = await fn(db);
    await save(db);
    return out;
  });
  queue = run.catch(() => {});
  return run;
}
