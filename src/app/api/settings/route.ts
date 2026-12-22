import { body, fail, ok } from "@/lib/http";
import { cleanSymbol } from "@/lib/format";
import { mutate, read } from "@/lib/store";
import type { Settings } from "@/lib/types";

export async function GET() {
  return ok((await read()).settings);
}

export async function PUT(req: Request) {
  const b = await body<Partial<Settings>>(req);
  if (!b) return fail("Send the settings as JSON.");
  if (b.capital != null && !(b.capital >= 1000)) return fail("Capital must be at least ₹1,000.");
  if (b.riskPct != null && !(b.riskPct >= 0.1 && b.riskPct <= 100)) return fail("Risk per trade must be between 0.1% and 100%.");
  const s = await mutate((db) => {
    if (b.capital != null) db.settings.capital = b.capital;
    if (b.riskPct != null) db.settings.riskPct = b.riskPct;
    if (Array.isArray(b.watchlist)) db.settings.watchlist = [...new Set(b.watchlist.map(cleanSymbol).filter(Boolean))].slice(0, 40);
    return db.settings;
  });
  return ok(s);
}
