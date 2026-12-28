import { createHash, timingSafeEqual } from "crypto";
import { fail, ok } from "@/lib/http";
import { istNow } from "@/lib/dates";
import { eveningCheck, marketCheck, waitForOpen } from "@/lib/jobs";
import { storageKind } from "@/lib/store";

export const maxDuration = 300;

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Called by the schedule in vercel.json. Vercel sends CRON_SECRET; without it nothing runs. */
export async function POST(req: Request, { params }: { params: Promise<{ job: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !timingSafeEqual(hash(req.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`))) return fail("Not allowed.", 401);
  const { job } = await params;
  if (job !== "market" && job !== "evening") return fail("Unknown job.", 404);
  if (process.env.VERCEL && storageKind() !== "redis") return fail("Connect the Upstash Redis database first: without it nothing can be saved.", 503);
  const started = Date.now();
  const wait = job === "market" ? waitForOpen(istNow()) : 0;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  const log = job === "market" ? await marketCheck() : await eveningCheck();
  for (const line of log) console.log(`[paper-desk] ${line}`);
  return ok({ job, seconds: Math.round((Date.now() - started) / 1000), log });
}
