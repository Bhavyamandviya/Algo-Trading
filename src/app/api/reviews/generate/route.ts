import { body, errMessage, fail, ok } from "@/lib/http";
import { writeReview } from "@/lib/review";
import { mutate, read } from "@/lib/store";

export const maxDuration = 300;

export async function POST(req: Request) {
  const b = await body<{ week?: string }>(req);
  if (!b?.week || !/^\d{4}-\d{2}-\d{2}$/.test(b.week)) return fail("Pick a week to review.");
  const db = await read();
  try {
    const review = await writeReview(db.trades, b.week, db.settings);
    await mutate((d) => { d.reviews[b.week!] = review; });
    return ok(review);
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}
