// Exact date windows in the student's own time zone: "today", "tomorrow", "this week", "overdue". Calendar days
// are counted in that zone (not 24-hour steps), so midnight and daylight-saving changes land where a student
// expects. "Tomorrow" never includes today. Pure: every function takes `now` and the zone.

const DAY = 86400e3;
/** Same name and due dates this close = the same item (time zones and rounding differ); further apart = a repeat
 *  ("Weekly Quiz"). Used by the class store and the radar alike. */
export const SAME_ITEM_MS = 2 * 3600e3;
/** How far back past-due work is still shown, everywhere (class store, radar, due list): work the LMS says wasn't
 *  turned in for a week; work whose turn-in status is unknown for a day. */
export const PAST_SHOWN = { notTurnedIn: 7 * DAY, unknown: DAY } as const;
/** Is past-due work still worth showing? done: true = turned in (never), false = not turned in, null = unknown. */
export const stillShown = (due: number, done: boolean | null | undefined, now: number): boolean =>
  done !== true && due < now && due >= now - (done === false ? PAST_SHOWN.notTurnedIn : PAST_SHOWN.unknown);

type Parts = { y: number; m: number; d: number; h: number; mi: number; s: number };
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsIn(t: number, tz: string): Parts {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
/** The zone's offset from UTC at instant t, in ms (Chicago in winter: -6h). */
function offsetAt(t: number, tz: string): number {
  const p = partsIn(t, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}
/** The instant a wall-clock time happens in the zone (a time skipped by DST resolves to just after the jump). */
export function zonedTime(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const t1 = guess - offsetAt(guess, tz);
  return guess - offsetAt(t1, tz);
}
/** Midnight at the start of the calendar day `plusDays` days from the day `t` falls on, in the zone. */
export function startOfDay(t: number, tz: string, plusDays = 0): number {
  const p = partsIn(t, tz);
  const noon = Date.UTC(p.y, p.m - 1, p.d + plusDays, 12); // date arithmetic on the calendar, not in hours
  const q = new Date(noon);
  return zonedTime(q.getUTCFullYear(), q.getUTCMonth() + 1, q.getUTCDate(), 0, 0, tz);
}
/** Due exactly 12:00 AM reads as the night before ("due Tuesday at midnight" = Tuesday night). */
const isMidnight = (t: number, tz: string) => {
  const p = partsIn(t, tz);
  return p.h === 0 && p.mi === 0 && p.s === 0;
};
/** Calendar days from now's day to t's day in the zone (0 = today, 1 = tomorrow, -1 = yesterday). A due time of
 *  exactly midnight belongs to the day that's ending. */
export function dayOffset(t: number, now: number, tz: string): number {
  return Math.round((startOfDay(isMidnight(t, tz) ? t - 1 : t, tz) - startOfDay(now, tz)) / DAY);
}

export type WindowName = "overdue" | "past_day" | "today" | "tomorrow" | "week" | "two_weeks" | "all";
export type Window = { name: WindowName; from: number; to: number };

/** The window as [from, to) instants. today / week / two_weeks start at `now` (something due an hour ago is
 *  past due, not "due today"); tomorrow is exactly the next calendar day; week = today through 7 days out;
 *  overdue = the last 7 days, past_day = the last 24 hours (PAST_SHOWN). Day edges sit 1 ms after midnight, so due at exactly 12:00 AM counts for the
 *  night before. */
export function windowOf(name: WindowName, now: number, tz: string): Window {
  const edge = (plus: number) => startOfDay(now, tz, plus) + 1;
  switch (name) {
    case "overdue":
      return { name, from: now - PAST_SHOWN.notTurnedIn, to: now };
    case "past_day":
      return { name, from: now - PAST_SHOWN.unknown, to: now };
    case "today":
      return { name, from: now, to: edge(1) };
    case "tomorrow":
      return { name, from: edge(1), to: edge(2) };
    case "week":
      return { name, from: now, to: edge(8) };
    case "two_weeks":
      return { name, from: now, to: edge(15) };
    default:
      return { name: "all", from: now, to: Infinity };
  }
}
export const inWindow = (t: number | null, w: Window): boolean => t != null && t >= w.from && t < w.to;

/** The radar's "days" (0 today, 1 tomorrow, 7 this week, 14 two weeks, Infinity everything) as a window name. */
export function windowForDays(days: number): WindowName {
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : days <= 7 ? "week" : days <= 14 ? "two_weeks" : "all";
}

/** "today at 11:59 PM", "tomorrow at 9:00 AM", "Friday at 5:00 PM", "Dec 12 at 11:59 PM", in the zone. */
export function dueText(t: number, now: number, tz: string): string {
  const midnight = isMidnight(t, tz);
  const time = midnight ? "midnight" : new Date(t).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const days = dayOffset(t, now, tz);
  if (midnight) {
    if (days === 0) return "tonight at midnight";
    if (days === 1) return "tomorrow night at midnight";
    t -= 1; // the day it belongs to
  }
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  const day = new Date(t).toLocaleDateString("en-US", days > 1 && days < 7 ? { timeZone: tz, weekday: "long" } : { timeZone: tz, month: "short", day: "numeric" });
  return `${day} at ${time}`;
}
