import { randomUUID } from "crypto";
import { todayIST } from "@/lib/dates";
import { body, fail, ok } from "@/lib/http";
import { BOOK_LESSONS } from "@/lib/bookRules";
import { recordLessons } from "@/lib/lessons";
import { mutate, read } from "@/lib/store";

/** Lessons worked out from your record (always on) plus stored review rules and your own. */
export async function GET() {
  const db = await read();
  return ok({ record: [...recordLessons(db.trades, db.settings.riskPct), ...BOOK_LESSONS], stored: [...db.lessons].reverse() });
}

/** Add your own rule. */
export async function POST(req: Request) {
  const b = await body<{ text?: string }>(req);
  const text = b?.text?.trim();
  if (!text) return fail("Write the rule first.");
  const l = { id: randomUUID(), text: text.slice(0, 400), source: "you" as const, createdOn: todayIST(), active: true };
  await mutate((db) => { db.lessons.push(l); });
  return ok(l);
}

/** Turn a stored lesson on or off, or delete it. */
export async function PATCH(req: Request) {
  const b = await body<{ id?: string; active?: boolean; remove?: boolean }>(req);
  if (!b?.id) return fail("Which lesson?");
  const found = await mutate((db) => {
    const i = db.lessons.findIndex((l) => l.id === b.id);
    if (i < 0) return false;
    if (b.remove) db.lessons.splice(i, 1);
    else if (typeof b.active === "boolean") db.lessons[i].active = b.active;
    return true;
  });
  return found ? ok({ ok: true }) : fail("Lesson not found.", 404);
}
