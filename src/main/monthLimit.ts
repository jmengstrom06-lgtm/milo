// This month's AI, as the server counts it (backend/milo/spendCore.ts decides; here it is only shown). Every answer of the AI door
// says where the month stands in a header; an older server says nothing, and then nothing is shown.
import { app } from "electron";
import path from "node:path";
import { log as bb } from "./blackbox";
import { monthDay } from "./limitWords";
import { readSafe, writeSafe } from "./safeFile";

export type Level = "ok" | "warn" | "small" | "paused";
export type Month = { percent: number; level: Level; /** the day it starts again: 2027-01-01 */ resets: string };
type Kept = Month & { who: string; /** lines shown this month */ said: Level[] };

const LEVELS: Level[] = ["ok", "warn", "small", "paused"];
/** From the server's header, or from /usage. null: not said (an older server), or not readable. (pure) */
export function readMonth(v: unknown): Month | null {
  const h = typeof v === "string" ? v.match(/^percent=(\d{1,3}); level=(\w+); resets=(\S+)$/) : null;
  const m = (h ? { percent: Number(h[1]), level: h[2], resets: h[3] } : v) as Partial<Month> | null;
  if (!m || typeof m !== "object" || typeof m.percent !== "number" || !(m.percent >= 0 && m.percent <= 100)) return null;
  if (!LEVELS.includes(m.level as Level) || typeof m.resets !== "string" || !/^\d{4}-\d\d-\d\d$/.test(m.resets) || Number.isNaN(Date.parse(m.resets))) return null;
  return { percent: Math.floor(m.percent), level: m.level as Level, resets: m.resets };
}
/** The one quiet line for each step. (pure) */
export const monthLine = (m: Month): string =>
  m.level === "paused" ? `You've used all of this month's AI. It starts again ${monthDay(m.resets)}.` : m.level === "small" ? `You've used ${m.percent}% of this month's AI. I'm using my quicker brain until ${monthDay(m.resets)}.` : `You've used ${m.percent}% of this month's AI. It starts again ${monthDay(m.resets)}.`;

const file = () => path.join(app.getPath("userData"), "month.json");
let kept: Kept | null = null, loaded = false;
/** Refused by the server: a request this long, or longer, isn't sent again for a while (0: none is). In case Jake gives them more. */
let refused: { who: string; from: number; until: number; text: string; resets: string } | null = null;
const HOLD_OFF_MS = 5 * 60_000;
const SHOW_MS = 12_000; // (a line shown while his answer comes would be gone at once)
let show: ((line: string) => void) | null = null, timer: ReturnType<typeof setTimeout> | undefined;
export const onMonthLine = (fn: (line: string) => void) => void (show = fn);

/** The month is over (in Chicago, as the server counts). */
const over = (resets: string, now: number) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) >= resets;
function load() {
  if (loaded) return;
  loaded = true;
  const d = readSafe<Kept>(file), m = readMonth(d);
  if (d && m && typeof d.who === "string") kept = { ...m, who: d.who, said: Array.isArray(d.said) ? d.said.filter((x) => LEVELS.includes(x)) : [] };
}
function save() {
  try {
    writeSafe(file(), JSON.stringify(kept));
  } catch {
    /* not fatal: it comes with the next answer */
  }
}
/** Where the month stands, for Settings: the last the server said (offline too). null: it never did. */
export function monthNow(who: string | null, now = Date.now()): Month | null {
  load();
  return kept && kept.who === who && !over(kept.resets, now) ? { percent: kept.percent, level: kept.level, resets: kept.resets } : null;
}
/** What the server just said. */
export function noteMonth(who: string | null, v: unknown): void {
  const m = readMonth(v);
  if (!m || !who) return;
  load();
  const same = kept?.who === who && kept.resets === m.resets ? kept : null;
  if (same?.percent === m.percent && same.level === m.level && !timer) return;
  kept = { ...m, who, said: same?.said ?? [] };
  if (!same || same.percent !== m.percent || same.level !== m.level) save();
  if (m.level === "ok" || kept.said.includes(m.level)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    if (!show || !kept || kept.level === "ok" || kept.said.includes(kept.level)) return;
    const line = monthLine(kept);
    kept.said = LEVELS.slice(1, LEVELS.indexOf(kept.level) + 1); // (at 90% the line for 75% is over too)
    save();
    bb("usage", "month_line", { level: kept.level, percent: kept.percent });
    show(line);
  }, SHOW_MS);
  timer.unref?.();
}
/** The server refused a request this long: the month has no room for it. */
export function noteRefused(who: string | null, size: number, d: { text?: unknown; resets?: unknown }, now = Date.now()): void {
  if (!who) return;
  const at100 = monthNow(who, now)?.level === "paused", resets = typeof d.resets === "string" ? d.resets : "";
  refused = { who, from: at100 ? 0 : Math.min(size, refused && refused.who === who && refused.until > now ? refused.from : size), until: now + HOLD_OFF_MS, text: typeof d.text === "string" ? d.text : "You've used all of this month's AI.", resets };
  bb("usage", "month_limit", { all: at100 });
}
/** Is it known already that this request would be refused? Then these are the server's words for it, and nothing is sent. */
export function stillRefused(who: string | null, size: number, now = Date.now()): { text: string; resets: string } | null {
  if (!refused || refused.who !== who || refused.until <= now || size < refused.from || (refused.resets && over(refused.resets, now))) return null;
  return { text: refused.text, resets: refused.resets };
}
/** What /usage said is newer than any refusal: with room again, nothing is held back. */
export function noteUsage(who: string | null, v: unknown): void {
  const m = readMonth(v);
  if (m && m.level !== "paused" && refused?.who === who && refused?.from === 0) refused = null;
  noteMonth(who, v);
}
