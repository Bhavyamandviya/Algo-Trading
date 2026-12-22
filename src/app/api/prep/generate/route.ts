import { prepWeek, todayIST } from "@/lib/dates";
import { body, errMessage } from "@/lib/http";
import { activeLessons } from "@/lib/lessons";
import { discover, rankChunk } from "@/lib/prep";
import { mutate, read } from "@/lib/store";
import type { PrepStock } from "@/lib/types";

export const maxDuration = 300; // Vercel Hobby allows at most 300 s

/**
 * Builds next week's prep and streams progress as newline-delimited JSON:
 * {type:"progress", message} … then {type:"done", prep} or {type:"error", message}.
 * Each finished batch is saved, so an error part-way keeps what was done.
 */
export async function POST(req: Request) {
  const b = await body<{ discover?: boolean }>(req);
  const week = prepWeek();
  const db0 = await read();
  const { watchlist } = db0.settings;
  const lessons = activeLessons(db0.lessons, db0.trades, db0.settings.riskPct);
  const enc = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        if (!watchlist.length && !b?.discover) throw new Error("Add stocks to the watchlist or tick the option to find new ones.");
        send({ type: "progress", message: "Checking next week's market calendar…" });
        const { outlook, found } = await discover(week, watchlist, !!b?.discover);
        const items = [
          ...watchlist.map((ticker) => ({ ticker, source: "watchlist" as const })),
          ...found.map((ticker) => ({ ticker, source: "discovered" as const })),
        ].slice(0, 40);
        const stocks: PrepStock[] = [];
        const missing: string[] = [];
        for (let i = 0; i < items.length; i += 6) {
          const chunk = items.slice(i, i + 6);
          send({ type: "progress", message: `Researching ${chunk.map((c) => c.ticker).join(", ")} (${Math.min(i + 6, items.length)} of ${items.length})…` });
          const r = await rankChunk(week, chunk, lessons);
          stocks.push(...r.stocks);
          missing.push(...r.missing);
          const prep = { week, createdOn: todayIST(), outlook, stocks: [...stocks] };
          await mutate((db) => { db.prep[week] = prep; });
        }
        const prep = (await read()).prep[week] ?? { week, createdOn: todayIST(), outlook, stocks };
        send({ type: "done", prep, missing });
      } catch (e) {
        send({ type: "error", message: errMessage(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
