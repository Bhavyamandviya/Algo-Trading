import { errMessage, fail, ok } from "@/lib/http";
import { savedView } from "@/lib/marketView";
import { runMorningNote, savedNotes } from "@/lib/morningNote";
import { withLock } from "@/lib/store";

export const maxDuration = 300;

/** The latest morning note, or null before the first one. */
export async function GET() {
  return ok({ note: (await savedNotes())[0] ?? null, view: await savedView() });
}

/** Write today's note again with the latest prices and news. */
export async function POST() {
  try {
    const note = await withLock("note", 200, runMorningNote);
    return note ? ok({ note }) : fail("The note is being written right now. Try again in a minute.", 409);
  } catch (e) {
    return fail(errMessage(e));
  }
}
