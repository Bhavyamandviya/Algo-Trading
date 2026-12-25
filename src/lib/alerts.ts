import "server-only";
import { describe, met, type Facts } from "./alertRules";
import { lastFinalSession } from "./historyStore";
import { rsi, sma } from "./indicators";
import { history, snapshots } from "./market";
import { mutate, read } from "./store";
import { SWING, swingSignals } from "./swing";
import { istStamp } from "./trades";
import type { Alert } from "./types";

/**
 * Checks price and indicator alerts. Each alert fires once, is shown in the app, and then switches
 * itself off until you switch it back on. Checked every 2 minutes in market hours while the app is
 * running, on Yahoo's prices, so a brief spike between two checks can be missed.
 */
export async function factsFor(ticker: string, a: Pick<Alert, "kind" | "value">, price?: { price: number; changePct: number }): Promise<Facts | null> {
  const p = price ?? (await snapshots([`${ticker}.NS`]))[0];
  if (!p) return null;
  const f: Facts = { price: p.price, changePct: p.changePct, rsi: null, ma: null };
  if (a.kind.startsWith("rsi") || a.kind.startsWith("ma")) {
    const close = (await history(`${ticker}.NS`, 420)).map((b) => b.close);
    if (a.kind.startsWith("rsi")) f.rsi = rsi(close).at(-1) ?? null;
    else f.ma = sma(close, a.value).at(-1) ?? null;
  }
  return f;
}

/** A setup that fired on a finished session since the alert was set. */
async function setupFired(a: Alert): Promise<string | null> {
  const bars = (await history(`${a.ticker}.NS`, 700)).filter((b) => b.date <= lastFinalSession());
  const hit = swingSignals(bars).signals.filter((s) => s.i >= bars.length - 3 && bars[s.i].date >= a.createdAt.slice(0, 10)).at(-1);
  return hit ? `${SWING[hit.id].name} on ${bars[hit.i].date}, close ₹${bars[hit.i].close.toFixed(2)}` : null;
}

export async function checkAlerts(): Promise<{ checked: number; fired: Alert[]; failed: string[] }> {
  const active = (await read()).alerts.filter((a) => a.active);
  if (!active.length) return { checked: 0, fired: [], failed: [] };
  const snaps = new Map((await snapshots([...new Set(active.map((a) => `${a.ticker}.NS`))])).map((s) => [s.symbol, s]));
  const hits = new Map<string, string>(), failed: string[] = [];
  await Promise.all(active.map(async (a) => {
    try {
      const snap = snaps.get(`${a.ticker}.NS`);
      if (a.kind !== "setup" && !snap) throw new Error("no price");
      const f = a.kind === "setup" ? null : await factsFor(a.ticker, a, snap);
      const text = f ? met(a, f) : a.kind === "setup" ? await setupFired(a) : null;
      if (text) hits.set(a.id, text);
    } catch { failed.push(a.ticker); }
  }));
  if (!hits.size) return { checked: active.length, fired: [], failed };
  const { fired, email } = await mutate((db) => {
    const list = db.alerts.filter((a) => a.active && hits.has(a.id));
    for (const a of list) Object.assign(a, { active: false, firedAt: istStamp(), firedText: hits.get(a.id), seen: false });
    return { fired: list.map((a) => ({ ...a })), email: !!db.settings.alertEmail };
  });
  if (email && fired.length) await sendEmail(fired).catch((e) => console.error("[paper-desk] alert email failed:", e instanceof Error ? e.message : e));
  return { checked: active.length, fired, failed };
}

/** Email works only with your own keys in .env, and only after you switch it on. */
export const emailReady = () => !!(process.env.RESEND_API_KEY && process.env.ALERT_EMAIL_TO);

async function sendEmail(list: Alert[]) {
  if (!emailReady()) return;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.ALERT_EMAIL_FROM || "Paper Desk <onboarding@resend.dev>", to: [process.env.ALERT_EMAIL_TO],
      subject: list.length === 1 ? `${list[0].ticker}: ${describe(list[0])}` : `${list.length} stock alerts`,
      text: `${list.map((a) => `${a.ticker}: ${describe(a)}\n${a.firedText}${a.note ? `\nYour note: ${a.note}` : ""}`).join("\n\n")}\n\nPaper trading alerts from your own app. Not investment advice.`,
    }),
    signal: AbortSignal.timeout(20e3),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}
