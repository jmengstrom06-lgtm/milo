// How long work takes and when a day has room for it. Pure: the week planner (renderer/home/weekFix.ts) and today's study
// plan (studyPlan.ts) count the same way.

export type WItem = { id: string; title: string; course: string; dueAt: number; kind?: "exam" | "quiz" | "assignment"; minutes?: number };
export type WEvent = { title: string; start: number; end: number };

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** How long a thing usually takes, in minutes, from its title. Students can't tell us, so guess sensibly. */
export function estimate(it: Pick<WItem, "title" | "kind" | "minutes">): number {
  if (it.minutes && it.minutes > 0) return Math.min(600, Math.round(it.minutes));
  const t = it.title.toLowerCase();
  if (it.kind === "exam" || /\b(midterm|final|exam)\b/.test(t)) return 180;
  if (it.kind === "quiz" || /\bquiz\b/.test(t)) return 60;
  if (/\b(paper|essay|draft|report|research)\b/.test(t)) return 150;
  if (/\b(problem set|homework|hw|ps ?\d|worksheet|lab)\b/.test(t)) return 120;
  if (/\b(response|reflection|reading)\b/.test(t)) return 75;
  if (/\b(discussion|post|reply|forum)\b/.test(t)) return 30;
  return 60;
}

const dayStart = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
/** That hour on that day's own clock: a day the clocks change on has 23 or 25 hours. */
const at = (day: number, h: number) => new Date(day).setHours(h, 0, 0, 0);

/** Free time from now through `days`, between wakeHour and sleepHour, around the calendar (15 min buffer). `step`: the
 *  first slot starts on a round half hour, and a gap shorter than that is no slot (both in minutes). */
export function freeSlots(now: number, events: WEvent[], days = 7, wakeHour = 9, sleepHour = 22, step = 30): { start: number; end: number }[] {
  const busy = events
    .filter((e) => e.end > now && e.end > e.start)
    .map((e) => ({ start: e.start - 15 * MIN, end: e.end + 15 * MIN }))
    .sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  const first = Math.ceil(now / (step * MIN)) * step * MIN;
  for (let d = 0; d < days; d++) {
    const day = dayStart(dayStart(now) + d * DAY + 12 * HOUR); // (noon: a changed clock never skips a day)
    let s = Math.max(at(day, wakeHour), first);
    const e = at(day, sleepHour);
    for (const b of busy) {
      if (b.end <= s || b.start >= e) continue;
      if (b.start > s) out.push({ start: s, end: Math.min(b.start, e) });
      s = Math.max(s, b.end);
      if (s >= e) break;
    }
    if (e - s >= step * MIN) out.push({ start: s, end: e });
  }
  return out.filter((x) => x.end - x.start >= step * MIN);
}
