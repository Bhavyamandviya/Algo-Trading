// All "days" in this app are Indian market days (IST, UTC+5:30).
const IST_OFFSET_MS = 5.5 * 3600e3;

export const istNow = () => new Date(Date.now() + IST_OFFSET_MS); // read with getUTC*
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const todayIST = () => ymd(istNow());

export function addDays(day: string, n: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

/** Monday of the week containing `day`. */
export function mondayOf(day: string) {
  const d = new Date(day + "T00:00:00Z");
  return addDays(day, -((d.getUTCDay() + 6) % 7));
}

export function niceDate(day: string | null | undefined) {
  if (!day) return "—";
  return new Date(day + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export type DayKind = "trade" | "review" | "prep";

export function dayInfo() {
  const d = istNow();
  const wd = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const name = d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  if (wd === 6) return { name, kind: "review" as DayKind, msg: "Review day" };
  if (wd === 0) return { name, kind: "prep" as DayKind, msg: "Prep day, market closed" };
  const msg = mins < 555 ? "Pre-market" : mins < 930 ? "Market open" : "Market closed for the day";
  return { name, kind: "trade" as DayKind, msg };
}

const isWeekend = (day: string) => [0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay());

/** Monday–Friday between 9:15 and 15:30 IST (NSE holidays aren't tracked). */
export function marketOpen() {
  const d = istNow();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return !isWeekend(ymd(d)) && mins >= 555 && mins < 930;
}

/** The session a new order is for: today until the close, otherwise the next weekday. */
export function nextSession() {
  const d = istNow();
  let day = ymd(d);
  if (!isWeekend(day) && d.getUTCHours() * 60 + d.getUTCMinutes() < 930) return day;
  do day = addDays(day, 1); while (isWeekend(day));
  return day;
}

/** The weekday `n` sessions after `day`. */
export function addSessions(day: string, n: number) {
  let d = day;
  for (let k = 0; k < n; ) { d = addDays(d, 1); if (!isWeekend(d)) k++; }
  return d;
}

/** The week Sunday prep is for: next week on Sat/Sun, the current week otherwise. */
export function prepWeek() {
  const t = todayIST();
  return dayInfo().kind === "trade" ? mondayOf(t) : addDays(mondayOf(t), 7);
}
