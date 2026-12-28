import { NextResponse, type NextRequest } from "next/server";

/**
 * Password gate. Off unless APP_PASSWORD is set, so the local app stays open; set it on Vercel so
 * nobody else can see your trades or spend your API keys. Signing in stores a cookie holding a hash
 * of the password, valid for 30 days.
 */
export const COOKIE = "pd_auth";

export async function passwordHash(pw: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`paper-desk:${pw}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function proxy(req: NextRequest) {
  // Scheduled jobs carry their own secret, checked in the route.
  if (req.nextUrl.pathname.startsWith("/api/cron/")) return NextResponse.next();
  const pw = process.env.APP_PASSWORD;
  // On Vercel with a database connected, your trades would be open to anyone with the link: stay shut until a password is set.
  const exposed = !!process.env.VERCEL && !!(process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL);
  if (!pw && !exposed) return NextResponse.next();
  if (pw && req.cookies.get(COOKIE)?.value === (await passwordHash(pw))) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|login|api/login).*)"],
};
