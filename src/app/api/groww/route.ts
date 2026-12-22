import * as groww from "@/lib/groww";
import { body, fail, ok } from "@/lib/http";

/** Connection status. Makes one live quote request to confirm the token works. */
export async function GET() {
  return ok(await groww.status());
}

/** Save an access token copied from Groww's Trading APIs page, then check it. */
export async function PUT(req: Request) {
  const b = await body<{ token?: string }>(req);
  const token = b?.token?.trim();
  if (!token || token.length < 20) return fail("Paste the full access token from Groww.");
  await groww.savePastedToken(token);
  const s = await groww.status(true);
  if (!s.connected) await groww.clearPastedToken();
  return s.connected ? ok(s) : fail(s.message, 400);
}

export async function DELETE() {
  await groww.clearPastedToken();
  return ok(await groww.status(true));
}
