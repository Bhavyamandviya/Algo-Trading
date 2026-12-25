import { randomUUID } from "crypto";
import { ALERT_KEYS, met, valueError } from "@/lib/alertRules";
import { checkAlerts, emailReady, factsFor } from "@/lib/alerts";
import { cleanSymbol } from "@/lib/format";
import { body, errMessage, fail, ok } from "@/lib/http";
import { mutate, read } from "@/lib/store";
import { istStamp } from "@/lib/trades";
import type { Alert, AlertKind } from "@/lib/types";

export async function GET() {
  const db = await read();
  return ok({ alerts: db.alerts, unseen: db.alerts.filter((a) => a.firedAt && !a.seen).length, email: { ready: emailReady(), on: !!db.settings.alertEmail } });
}

/** Add an alert, or {"check":true} to check them all now. */
export async function POST(req: Request) {
  const b = await body<{ check?: boolean; ticker?: string; kind?: AlertKind; value?: number; note?: string }>(req);
  try {
    if (b?.check) return ok(await checkAlerts());
    const ticker = cleanSymbol(b?.ticker ?? ""), kind = b?.kind, value = Number(b?.value ?? 0);
    if (!ticker) return fail("Enter an NSE symbol.");
    if (!kind || !ALERT_KEYS.includes(kind)) return fail("Choose what to be alerted about.");
    const bad = valueError(kind, value);
    if (bad) return fail(bad);
    const facts = await factsFor(ticker, { kind, value });
    if (!facts) return fail(`No price found for ${ticker} on NSE. Check the symbol.`);
    const already = met({ kind, value }, facts);
    if (already) return fail(`That is already true now (${already}), so the alert would go off at once.`);
    const a: Alert = { id: randomUUID(), ticker, kind, value: kind === "setup" ? 0 : value, note: b?.note?.trim().slice(0, 200) || undefined, createdAt: istStamp(), active: true };
    await mutate((db) => { if (db.alerts.length >= 200) throw new Error("200 alerts is the limit. Delete some first."); db.alerts.push(a); });
    return ok(a);
  } catch (e) { return fail(errMessage(e), 502); }
}

/** {"seen":true} marks fired alerts as read; {"id","active"} re-arms or pauses one; {"id","remove":true} deletes it. */
export async function PATCH(req: Request) {
  const b = await body<{ seen?: boolean; id?: string; active?: boolean; remove?: boolean }>(req);
  const found = await mutate((db) => {
    if (b?.seen) { db.alerts.forEach((a) => { if (a.firedAt) a.seen = true; }); return true; }
    const a = db.alerts.find((x) => x.id === b?.id);
    if (!a) return false;
    if (b?.remove) db.alerts = db.alerts.filter((x) => x !== a);
    else if (typeof b?.active === "boolean") Object.assign(a, { active: b.active, ...(b.active ? { createdAt: istStamp(), firedAt: undefined, firedText: undefined, seen: undefined } : {}) });
    return true;
  });
  return found ? ok({ ok: true }) : fail("That alert no longer exists.", 404);
}
