import { randomUUID } from "crypto";
import { cleanSymbol } from "@/lib/format";
import { body, errMessage, fail, ok } from "@/lib/http";
import { snapshot } from "@/lib/indicators";
import { history, snapshots } from "@/lib/market";
import { mutate, read, type DB } from "@/lib/store";
import { SWING, swingSignals } from "@/lib/swing";
import type { Watchlist } from "@/lib/types";

/** The main list lives in settings.watchlist, because the intraday desk and Sunday prep read it there. */
const all = (db: DB): Watchlist[] => [{ id: "main", name: "Main", tickers: db.settings.watchlist }, ...db.watchlists];

/** All lists, or ?id=… for one list with prices and a quick technical reading. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  const lists = all(await read());
  if (!id) return ok(lists);
  const w = lists.find((x) => x.id === id);
  if (!w) return fail("That list no longer exists.", 404);
  try {
    const px = new Map((await snapshots(w.tickers.map((t) => `${t}.NS`))).map((s) => [s.symbol, s]));
    return ok(await Promise.all(w.tickers.map(async (ticker) => {
      const p = px.get(`${ticker}.NS`);
      const base = { ticker, price: p?.price ?? null, changePct: p?.changePct ?? null };
      try {
        const bars = await history(`${ticker}.NS`, 700);
        if (bars.length < 30) return { ...base, note: "Too little price history" };
        const s = snapshot(bars);
        const hit = swingSignals(bars).signals.filter((x) => x.i >= bars.length - 3).at(-1);
        return { ...base, rsi: s.rsi, trend: s.trend, volRatio: s.volRatio, fromHigh: s.high52 ? (s.price / s.high52 - 1) * 100 : null, setup: hit ? { name: SWING[hit.id].name, on: bars[hit.i].date } : null };
      } catch { return { ...base, note: "No price history found" }; }
    })));
  } catch (e) { return fail(errMessage(e), 502); }
}

/** {"create":"Banks"} | {"id","rename"} | {"id","add":"INFY, TCS"} | {"id","drop":"INFY"} | {"id","remove":true} */
export async function POST(req: Request) {
  const b = await body<{ create?: string; id?: string; rename?: string; add?: string; drop?: string; remove?: boolean }>(req);
  const name = (b?.create ?? b?.rename ?? "").trim().slice(0, 40);
  try {
    let add: string[] = [], unknown: string[] = [];
    if (b?.add) {
      const want = [...new Set(b.add.split(/[\s,]+/).map(cleanSymbol).filter(Boolean))].slice(0, 50);
      const known = new Set((await snapshots(want.map((t) => `${t}.NS`))).map((s) => s.symbol));
      add = want.filter((t) => known.has(`${t}.NS`)); unknown = want.filter((t) => !known.has(`${t}.NS`));
    }
    const res = await mutate((db): { error: string } | { id: string } => {
      if (b?.create != null || b?.rename != null) {
        if (!name) return { error: "Give the list a name." };
        if (all(db).some((w) => w.name.toLowerCase() === name.toLowerCase() && w.id !== b.id)) return { error: `You already have a list called ${name}.` };
      }
      if (b?.create != null) {
        if (db.watchlists.length >= 20) return { error: "20 lists is the limit." };
        const w = { id: randomUUID(), name, tickers: [] };
        db.watchlists.push(w);
        return { id: w.id };
      }
      const change = (t: string[]) => [...new Set([...t, ...add])].filter((x) => x !== b?.drop);
      if (b?.id === "main") {
        if (b.remove || b.rename) return { error: "The main list can't be renamed or deleted: the intraday desk and Sunday prep use it." };
        const next = change(db.settings.watchlist);
        if (next.length > 40) return { error: "The main list holds up to 40 stocks." };
        db.settings.watchlist = next;
        return { id: "main" };
      }
      const w = db.watchlists.find((x) => x.id === b?.id);
      if (!w) return { error: "That list no longer exists." };
      if (b?.remove) { db.watchlists = db.watchlists.filter((x) => x !== w); return { id: "main" }; }
      if (b?.rename) w.name = name;
      const next = change(w.tickers);
      if (next.length > 100) return { error: "A list holds up to 100 stocks." };
      w.tickers = next;
      return { id: w.id };
    });
    if ("error" in res) return fail(res.error);
    return ok({ ...res, lists: all(await read()), unknown });
  } catch (e) { return fail(errMessage(e), 502); }
}
