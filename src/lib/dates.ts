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
  if (NSE_HOLIDAYS.has(ymd(d))) return { name, kind: "prep" as DayKind, msg: "NSE holiday, market closed" };
  const msg = mins < 555 ? "Pre-market" : mins < 930 ? "Market open" : "Market closed for the day";
  return { name, kind: "trade" as DayKind, msg };
}

/**
 * NSE trading holidays that fall on weekdays. Only dates confirmed here are listed: add the year's
 * list from https://www.nseindia.com/resources/exchange-communication-holidays when it is published.
 */
export const NSE_HOLIDAYS = new Set([
  "2026-12-25",
  // NSE circular CMTR78111, 22 Dec 2026. 29 Oct 2027 (Diwali) has only the short evening Muhurat session.
  "2027-01-26", "2027-03-10", "2027-03-22", "2027-03-26", "2027-04-14", "2027-04-15", "2027-04-19", "2027-05-17", "2027-06-16", "2027-10-29",
]);

/** Weekend or NSE holiday: no trading. (Name kept from before holidays were added.) */
const isWeekend = (day: string) => [0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay()) || NSE_HOLIDAYS.has(day);
export const isTradingDay = (day: string) => !isWeekend(day);

/** Trading days (not weekends or listed NSE holidays) between 9:15 and 15:30 IST. */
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
