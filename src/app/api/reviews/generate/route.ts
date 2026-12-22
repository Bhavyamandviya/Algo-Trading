import { todayIST } from "@/lib/dates";
import { body, errMessage, fail, ok } from "@/lib/http";
import { activeLessons } from "@/lib/lessons";
import { writeReview } from "@/lib/review";
import { mutate, read } from "@/lib/store";

export const maxDuration = 300;

export async function POST(req: Request) {
  const b = await body<{ week?: string }>(req);
  if (!b?.week || !/^\d{4}-\d{2}-\d{2}$/.test(b.week)) return fail("Pick a week to review.");
  const db = await read();
  try {
    const review = await writeReview(db.trades, b.week, db.settings, activeLessons(db.lessons, db.trades, db.settings.riskPct));
    await mutate((d) => {
      d.reviews[b.week!] = review;
      // The newest review's rules replace earlier review rules; your own rules are left alone.
      for (const l of d.lessons) if (l.source === "review") l.active = false;
      d.lessons = d.lessons.filter((l) => !(l.source === "review" && l.week === b.week));
      review.nextWeekRules.forEach((text, i) => d.lessons.push({ id: `review:${b.week}:${i}`, text, source: "review", week: b.week, createdOn: todayIST(), active: true }));
    });
    return ok(review);
  } catch (e) {
    return fail(errMessage(e), 502);
  }
}
