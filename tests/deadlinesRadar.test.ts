// W3 (deadlines): the radar's warnings and words, pure (no D2L, no clock: every function takes `now`).
// 1) Day-before warnings must never be marked "warned" without being shown (crunch nights have more than 5).
// 2) Something due at exactly 12:00 AM belongs to the night before, the same rule the class store uses
//    (src/main/lms/when.ts): Monday at 9 AM, "due Tuesday 12:00 AM" is due TONIGHT, never "tomorrow at 12:00 AM".
//    Also across daylight-saving weeks in Fort Worth, and on a Mac set to Los Angeles.
process.env.TZ = "America/Chicago";

import { describe, it, expect, afterEach } from "vitest";
import * as R from "../src/renderer/radar";
import type { Alert, Radar, ScanItem } from "../src/renderer/radar";

const pad = (n: number) => String(n).padStart(2, "0");
/** The radar's date format: the Mac's local wall clock ("2027-02-23T00:00"). */
const iso = (y: number, m: number, d: number, h: number, mi: number) => `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(mi)}`;
const local = (y: number, m: number, d: number, h: number, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
const item = (title: string, due_iso: string, course = "ACCT 20653"): ScanItem => ({ title, course, due: due_iso, due_iso, kind: "assignment" });
/** The radar after its first scan a week earlier (so nothing is "new"), then the scan at `now`. */
function radarWith(items: ScanItem[], now: number): Radar {
  const first = R.mergeScan(R.emptyRadar(), items, now - 7 * 86400e3);
  return R.mergeScan(first, items, now);
}

const ZONE = process.env.TZ;
afterEach(() => {
  process.env.TZ = ZONE;
});

// ---------- 1) day-before warnings past 5 ----------
// Today App.checkAlerts marks EVERY pending alert warned (markWarned(radar, pa)) but the card shows only
// pa.slice(0, 5) and the voice names only the first: on a crunch night 2 of 7 day-before warnings are marked
// "said" and never seen. The fix needs one pure step the App calls, in radar.ts:
//
//   alertBatch(r: Radar, now: number, max: number): { shown: Alert[]; radar: Radar }
//
// `shown` = the alerts to put on the card now (at most `max`, soonest first); `radar` = r with ONLY those marked
// warned, so the rest are still pending at the next check (App checks every 10 minutes, 8 AM to 11 PM).
type Batch = (r: Radar, now: number, max: number) => { shown: Alert[]; radar: Radar };
const batchFn = (): Batch => {
  const fn = (R as unknown as { alertBatch?: Batch }).alertBatch;
  expect(typeof fn, "radar.ts must expose alertBatch(r, now, max) -> { shown, radar }: today App marks every alert warned and shows 5").toBe("function");
  return fn!;
};

/** A day of the app being open: an alert check every 10 minutes, 8 AM to 11 PM, card of 5. */
function runDay(r: Radar, dayStart: number, alertBatch: Batch) {
  const shown = new Map<string, R.Warn[]>(); // title -> every reason it was shown with
  const unseen: string[] = [];
  for (let t = dayStart + 8 * 3600e3; t < dayStart + 23 * 3600e3; t += 10 * 60e3) {
    const before = new Map(r.items.map((x) => [x.id, JSON.stringify(x.warned)]));
    const b = alertBatch(r, t, 5);
    expect(b.shown.length).toBeLessThanOrEqual(5);
    for (const a of b.shown) shown.set(a.item.title, [...(shown.get(a.item.title) ?? []), ...a.why]);
    // anything whose warnings changed must be on the card this time
    for (const x of b.radar.items) if (before.get(x.id) !== JSON.stringify(x.warned) && !b.shown.some((a) => a.item.id === x.id)) unseen.push(`${x.title} @${new Date(t).toTimeString().slice(0, 5)}`);
    r = b.radar;
  }
  return { shown, unseen, r };
}

describe("W3 radar: every warning marked is a warning shown", () => {
  const MON = local(2027, 2, 22, 0); // Monday, Fort Worth
  const seven = (day: number, h: number, mi: number) =>
    ["Homework 6", "Problem Set 2", "Problem Set 3", "Essay 3 Rough Draft", "Lab 4", "Reading Check 7", "Case Brief"].map((t, i) => item(t, iso(2027, 2, 22 + day, h, mi), `Class ${i}`));

  it("7 things due tomorrow: all 7 get their day-before warning on screen, none marked unseen", () => {
    const alertBatch = batchFn();
    const r = radarWith(seven(1, 23, 59), MON + 7 * 3600e3);
    const { shown, unseen } = runDay(r, MON, alertBatch);
    expect(unseen, "marked warned but never shown").toEqual([]);
    for (const x of seven(1, 23, 59)) expect(shown.get(x.title), `${x.title}: day-before warning shown Monday`).toContain("d1");
  });

  it("7 things due tonight: all 7 get their 'today' warning on screen, none marked unseen", () => {
    const alertBatch = batchFn();
    const r = radarWith(seven(0, 23, 59), MON + 7 * 3600e3);
    const { shown, unseen } = runDay(r, MON, alertBatch);
    expect(unseen, "marked warned but never shown").toEqual([]);
    for (const x of seven(0, 23, 59)) expect(shown.get(x.title), `${x.title}: 'today' warning shown`).toContain("today");
  });
});

// ---------- 2) 12:00 AM is the night before ----------
// The radar has its own day math (radar.ts startOfDay / daysUntil, whenText, chipText) with no midnight rule, so
// it calls a Monday-night deadline "tomorrow at 12:00 AM" and warns "d1" instead of "today". lms/when.ts already
// has the rule and the words: "tonight at midnight", "tomorrow night at midnight".
function check(now: number, dueIso: string) {
  const r = radarWith([item("Reading Check: Chapter 7", dueIso)], now);
  const x = r.items[0];
  const alert = R.pendingAlerts(r, now).find((a) => a.item.id === x.id);
  return { r, x, why: alert?.why ?? [], words: R.whenText(x.dueAt, now, x.due), chip: R.chipText(x.dueAt, now, x.due), line: alert ? R.alertLine([alert], now) : "" };
}

describe("W3 radar: due at 12:00 AM means the night before", () => {
  it("Monday 9 AM, due Tuesday 12:00 AM: today, 'tonight at midnight', never 'tomorrow at 12:00 AM'", () => {
    const now = local(2027, 2, 22, 9);
    const c = check(now, "2027-02-23T00:00");
    // guards (pass today): the shared windows already put it in today's list, not tomorrow's
    expect(R.listDue(c.r, now, 0).map((x) => x.title)).toContain(c.x.title);
    expect(R.listDue(c.r, now, 1).map((x) => x.title)).not.toContain(c.x.title);
    expect(c.why, "warning reason").toContain("today");
    expect(c.why).not.toContain("d1");
    expect(c.words).toBe("tonight at midnight");
    expect(c.chip).toBe("Today");
    expect(c.line).not.toMatch(/tomorrow|12:00 AM/);
    expect(c.line).toMatch(/tonight at midnight/);
  });

  it("Monday 11 PM, due Tuesday 12:00 AM: still tonight", () => {
    const now = local(2027, 2, 22, 23);
    const c = check(now, "2027-02-23T00:00");
    expect(c.words).toBe("tonight at midnight");
    expect(c.chip).toBe("Today");
  });

  it("daylight saving starts (Sun Mar 14 2027, Fort Worth): midnight deadlines on either side of the jump", () => {
    // guard (passes today): a normal 11:59 PM deadline two days out reads as its weekday
    const sat = local(2027, 3, 13, 9);
    expect(check(sat, "2027-03-15T23:59").words).toBe("Monday");
    // Saturday 9 AM (CST), due Monday 12:00 AM (CDT) = Sunday night = tomorrow night
    const a = check(sat, "2027-03-15T00:00");
    expect(a.why, "Saturday: day-before warning").toContain("d1");
    expect(a.words).toBe("tomorrow night at midnight");
    expect(a.chip).toBe("Tomorrow");
    // Sunday 9 AM (CDT, the day of the jump), due Monday 12:00 AM = tonight
    const b = check(local(2027, 3, 14, 9), "2027-03-15T00:00");
    expect(b.why).toContain("today");
    expect(b.words).toBe("tonight at midnight");
  });

  it("daylight saving ends (Sun Nov 7 2027, Fort Worth): midnight deadlines on either side of the fall back", () => {
    const sat = local(2027, 11, 6, 9);
    expect(check(sat, "2027-11-08T23:59").words).toBe("Monday"); // guard
    // Saturday 9 AM (CDT), due Monday 12:00 AM (CST) = Sunday night = tomorrow night
    const a = check(sat, "2027-11-08T00:00");
    expect(a.why).toContain("d1");
    expect(a.words).toBe("tomorrow night at midnight");
    // Sunday 9 AM (CST, after the fall back), due Monday 12:00 AM = tonight
    const b = check(local(2027, 11, 7, 9), "2027-11-08T00:00");
    expect(b.why).toContain("today");
    expect(b.words).toBe("tonight at midnight");
    expect(b.chip).toBe("Today");
  });

  it("a Mac set to Los Angeles: midnight there is the night before too; a Fort Worth midnight is 10 PM there", () => {
    process.env.TZ = "America/Los_Angeles";
    const now = local(2027, 2, 22, 9); // Monday 9 AM Pacific
    // guard (passes today): TCU's 12:00 AM Central Tuesday is 10:00 PM Monday on this Mac
    const ftw = new Date("2027-02-23T06:00:00Z");
    expect(check(now, iso(ftw.getFullYear(), ftw.getMonth() + 1, ftw.getDate(), ftw.getHours(), ftw.getMinutes())).words).toBe("today at 10:00 PM");
    // due 12:00 AM Tuesday on this Mac's clock = Monday night
    const c = check(now, "2027-02-23T00:00");
    expect(c.why).toContain("today");
    expect(c.words).toBe("tonight at midnight");
    expect(c.chip).toBe("Today");
  });
});
