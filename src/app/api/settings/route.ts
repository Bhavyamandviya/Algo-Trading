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
  if (b.intradayRiskPct != null && !(b.intradayRiskPct >= 0.1 && b.intradayRiskPct <= 10)) return fail("Intraday risk per trade must be between 0.1% and 10%.");
  if (b.intradayMax != null && !(Number.isInteger(b.intradayMax) && b.intradayMax >= 1 && b.intradayMax <= 10)) return fail("Intraday trades open at once must be 1 to 10.");
  if (b.intradayPerDay != null && !(Number.isInteger(b.intradayPerDay) && b.intradayPerDay >= 1 && b.intradayPerDay <= 50)) return fail("Intraday trades a day must be 1 to 50.");
  if (b.taxSlabPct != null && !(b.taxSlabPct >= 0 && b.taxSlabPct <= 45)) return fail("Tax slab must be between 0% and 45%.");
  const s = await mutate((db) => {
    if (b.taxSlabPct != null) db.settings.taxSlabPct = b.taxSlabPct;
    if (typeof b.researchAuto === "boolean") db.settings.researchAuto = b.researchAuto;
    if (typeof b.fnoAuto === "boolean") db.settings.fnoAuto = b.fnoAuto;
    if (typeof b.alertEmail === "boolean") db.settings.alertEmail = b.alertEmail;
    if (typeof b.intradayAuto === "boolean") db.settings.intradayAuto = b.intradayAuto;
    if (typeof b.intradayRecord === "boolean") db.settings.intradayRecord = b.intradayRecord;
    if (b.intradayRiskPct != null) db.settings.intradayRiskPct = b.intradayRiskPct;
    if (b.intradayMax != null) db.settings.intradayMax = b.intradayMax;
    if (b.intradayPerDay != null) db.settings.intradayPerDay = b.intradayPerDay;
    if (b.capital != null) db.settings.capital = b.capital;
    if (b.riskPct != null) db.settings.riskPct = b.riskPct;
    if (Array.isArray(b.watchlist)) db.settings.watchlist = [...new Set(b.watchlist.map(cleanSymbol).filter(Boolean))].slice(0, 40);
    return db.settings;
  });
  return ok(s);
}
