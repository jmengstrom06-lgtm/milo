// This month's AI, as the server counts it (backend/milo/spendCore.ts decides; here it is only shown). Every answer of the AI door
// says where the month stands in a header; an older server says nothing, and then nothing is shown. A second header says if everyday
// questions, which have an allowance of their own, still have room (docs/cost-plan.md).
import { app } from "electron";
import { createHash } from "node:crypto";
import path from "node:path";
import { log as bb } from "./blackbox";
import { LEVELS, monthLine, readLeft, readMonth, type Left, type Level, type Month } from "./monthWords";
import { readSafe, writeSafe } from "./safeFile";

export { monthLine, readMonth } from "./monthWords";
export type { Everyday, Left, Level, Month } from "./monthWords";
type Kept = Month & { who: string; /** lines shown this month */ said: Level[]; /** the percent `left` was counted at */ leftAt?: number };

const file = () => path.join(app.getPath("userData"), "month.json");
let kept: Kept | null = null, loaded = false;
/** Refused by the server: `all` when nothing has room any more, else only these very requests (by their hash):
 *  a used-up month still has room for everyday questions, and only the server knows which ones those are. For a while: Jake
 *  may give them more. */
let refused: { who: string; all: boolean; asks: Set<string>; until: number; text: string; resets: string } | null = null;
const HOLD_OFF_MS = 5 * 60_000;
const hashOf = (ask: string) => createHash("sha256").update(ask).digest("base64");
const SHOW_MS = 12_000; // (a line shown while his answer comes would be gone at once)
let show: ((line: string) => void) | null = null, timer: ReturnType<typeof setTimeout> | undefined;
export const onMonthLine = (fn: (line: string) => void) => void (show = fn);

/** The month is over (in Chicago, as the server counts). */
const over = (resets: string, now: number) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) >= resets;
function load() {
  if (loaded) return;
  loaded = true;
  const d = readSafe<Kept>(file), m = readMonth(d);
  const left = readLeft(d?.left);
  if (d && m && typeof d.who === "string") kept = { ...m, who: d.who, said: Array.isArray(d.said) ? d.said.filter((x) => LEVELS.includes(x)) : [], ...(left && typeof d.leftAt === "number" ? { left, leftAt: d.leftAt } : {}) };
}
function save() {
  try {
    writeSafe(file(), JSON.stringify(kept));
  } catch {
    /* not fatal: it comes with the next answer */
  }
}
/** `left` comes only with /usage, the percent with every answer: what was used since is taken off. */
function leftNow(k: Kept): Left | undefined {
  if (!k.left || k.leftAt === undefined || k.leftAt === k.percent) return k.left;
  const of = (100 - k.percent) / Math.max(1, 100 - k.leftAt);
  return Object.fromEntries(Object.entries(k.left).map(([kind, n]) => [kind, Math.floor(n * of)]));
}
const shown = (k: Kept): Month => { const left = leftNow(k); return { percent: k.percent, level: k.level, resets: k.resets, ...(k.everyday ? { everyday: k.everyday } : {}), ...(left ? { left } : {}) }; };
/** Where the month stands, for Home and Settings: the last the server said (offline too). null: it never did. */
export function monthNow(who: string | null, now = Date.now()): Month | null {
  load();
  return kept && kept.who === who && !over(kept.resets, now) ? shown(kept) : null;
}
/** Does the server count this student's month? Then the server holds every limit, and nothing on this Mac does (usage.ts). Also when
 *  that month is over: on the 1st the first answer hasn't come yet, and the server still counts. */
export const monthCounted = (who: string | null): boolean => (load(), !!who && kept?.who === who);
/** What the server just said. */
export function noteMonth(who: string | null, v: unknown, every?: unknown, counts?: Left | null): void {
  const m = readMonth(v, every);
  if (!m || !who) return;
  load();
  const same = kept?.who === who && kept.resets === m.resets ? kept : null;
  if (same?.percent === m.percent && same.level === m.level && same.everyday === m.everyday && !timer && !counts) return;
  kept = { ...m, who, said: same?.said ?? [], ...(counts ? { left: counts, leftAt: m.percent } : same?.left ? { left: same.left, leftAt: same.leftAt } : {}) };
  if (counts || !same || same.percent !== m.percent || same.level !== m.level || same.everyday !== m.everyday) save();
  if (m.level === "ok" || kept.said.includes(m.level)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    if (!show || !kept || kept.level === "ok" || kept.said.includes(kept.level)) return;
    const line = monthLine(shown(kept));
    kept.said = LEVELS.slice(1, LEVELS.indexOf(kept.level) + 1); // (at 90% the line for 75% is over too)
    save();
    bb("usage", "month_line", { level: kept.level, percent: kept.percent });
    show(line);
  }, SHOW_MS);
  timer.unref?.();
}
/** The server refused this request: the month has no room for it. */
export function noteRefused(who: string | null, ask: string, d: { text?: unknown; resets?: unknown; everyday?: unknown }, now = Date.now()): void {
  if (!who) return;
  const m = monthNow(who, now), all = m?.level === "paused" && (d.everyday ?? m.everyday) !== "on", before = refused?.who === who && refused.until > now ? refused.asks : [];
  refused = { who, all, asks: new Set([...before, hashOf(ask)]), until: now + HOLD_OFF_MS, text: typeof d.text === "string" ? d.text : "You've used all of this month's AI.", resets: typeof d.resets === "string" ? d.resets : "" };
  bb("usage", "month_limit", { all });
}
/** Is it known already that this request would be refused? Then these are the server's words for it, and nothing is sent. */
export function stillRefused(who: string | null, ask: string, now = Date.now()): { text: string; resets: string } | null {
  if (!refused || refused.who !== who || refused.until <= now || (refused.resets && over(refused.resets, now)) || !(refused.all || refused.asks.has(hashOf(ask)))) return null;
  return { text: refused.text, resets: refused.resets };
}
/** What /usage said is newer than any refusal: with room again, nothing is held back. */
export function noteUsage(who: string | null, v: unknown, left?: unknown): void {
  const m = readMonth(v);
  if (m && (m.level !== "paused" || m.everyday === "on") && refused?.who === who && refused.all) refused = null;
  noteMonth(who, v, undefined, readLeft(left));
}
