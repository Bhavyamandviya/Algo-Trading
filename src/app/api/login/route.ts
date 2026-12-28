import { NextResponse } from "next/server";
import { COOKIE, passwordHash } from "@/proxy";
import { body } from "@/lib/http";

export async function POST(req: Request) {
  const pw = process.env.APP_PASSWORD;
  const b = await body<{ password?: string }>(req);
  if (!pw) return process.env.VERCEL ? NextResponse.json({ error: "Set APP_PASSWORD in the Vercel project settings, then redeploy." }, { status: 503 }) : NextResponse.json({ ok: true });
  if (!b?.password || b.password !== pw) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await passwordHash(pw), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 30 * 864e2 });
  return res;
}
