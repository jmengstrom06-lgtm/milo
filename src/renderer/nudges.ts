// Milo speaks first: short heads-ups from the desktop frog, only when they're worth it.
// Pure: the frog decides *when* (calm moment, not paused, not quiet hours); this decides *what*.
import { fixWeek, pileLabel, piles, type WItem } from "./home/weekFix";

export type Nudge = { id: string; text: string; actions: ("week" | "did" | "start" | "checkup" | "dismiss")[]; start?: string };

const HOUR = 3600e3;
const DAY = 24 * HOUR;

/** "Thursday's stacked": once a day, if the coming week has a real problem, offer to fix it. `portal`: the student has
 *  D2L (App passes it), so the items are work D2L itself lists as not turned in: "Heads up", "Start with". Without one
 *  (a calendar feed only, `portal: false`) the turn-in status is unknown: neutral words, what the calendar says ("On
 *  your calendar: ..."), never "Heads up" or a nudge to start. */
export function weekNudge(items: WItem[], now: number, lastShown: number, opts: { portal?: boolean } = {}): Nudge | null {
  const calm = opts.portal === false;
  const h = new Date(now).getHours();
  if (h < 10 || h >= 21) return null;
  if (now - lastShown < 20 * HOUR) return null;
  const f = fixWeek(items, [], now);
  const id = `week-${new Date(now).toDateString()}`;
  // the biggest same-night pile (not just the first day with two things), and where to start: the week planner's
  // own order (its first study block for that night's work)
  const big = piles(items, now)[0];
  if (big) {
    const ids = new Set(big.items.map((i) => i.id));
    const firstBlock = f.blocks.filter((b) => ids.has(b.itemId)).sort((a, b) => a.start - b.start)[0];
    const first = big.items.find((i) => i.id === firstBlock?.itemId) ?? big.items[0];
    const exam = big.items.find((i) => i.kind === "exam");
    const pile = `${big.items.length} things due ${pileLabel(big)}${exam ? `, including ${exam.title}` : ""}.`;
    if (calm) return { id, text: `On your calendar: ${pile} Want me to plan the week around them?`, actions: ["week", "dismiss"] };
    return { id, text: `Heads up: ${pile} Start with ${first.title}. Want me to spread the work out?`, actions: ["week", "dismiss"] };
  }
  const p = f.problems.find((x) => x.kind === "crunch" || x.kind === "tight");
  if (!p) return null;
  if (calm) return { id, text: `On your calendar: ${p.text} Want me to plan the week around it?`, actions: ["week", "dismiss"] };
  return { id, text: `Heads up: ${p.text} Want me to spread the work out?`, actions: ["week", "dismiss"] };
}

type Act = { at: number; title: string; undone?: number };
type Due = { title: string; course?: string; dueAt: number | null; firstSeen: number; kind?: string };

/** Welcome back after being away a while: what Milo did, what's new, what's next. Null if there's nothing worth saying.
 *  `portal`: the student has D2L (App passes it), so the work is what D2L lists: a "Start" button for the next thing
 *  due. Without one (`portal: false`, a calendar feed only) the turn-in status is unknown: what the calendar says, and
 *  no "Start" (J1). */
export function backNudge(awayMs: number, now: number, acts: Act[], due: Due[], opts: { portal?: boolean } = {}): Nudge | null {
  const calm = opts.portal === false;
  if (awayMs < 30 * 60e3) return null;
  const since = now - awayMs;
  const did = acts.filter((a) => a.at >= since && !a.undone);
  const fresh = due.filter((d) => d.firstSeen >= since && (d.dueAt == null || d.dueAt > now));
  const soon = due.filter((d) => d.dueAt != null && d.dueAt > now && d.dueAt - now < DAY).sort((a, b) => a.dueAt! - b.dueAt!);
  const bits: string[] = [];
  const lecture = did.find((a) => /^Took notes on a lecture/i.test(a.title));
  if (lecture) bits.push(`I took your notes: ${lecture.title.replace(/^Took notes on a lecture:\s*/i, "")}`);
  const others = did.filter((a) => a !== lecture);
  if (others.length) bits.push(`I did ${others.length} thing${others.length > 1 ? "s" : ""} for you`);
  if (fresh.length) bits.push(`${fresh.length} new thing${fresh.length > 1 ? "s" : ""} got posted${fresh[0].course ? ` (${fresh[0].course})` : ""}`);
  if (soon.length) bits.push(`${soon[0].title} ${soon[0].kind === "closes" ? "closes" : "is due"} in ${Math.max(1, Math.round((soon[0].dueAt! - now) / HOUR))} hours`);
  if (!bits.length) return null;
  const where = awayMs >= 50 * 60e3 && awayMs < 4 * HOUR ? "While you were in class" : "While you were away";
  const actions: Nudge["actions"] = [];
  if (did.length) actions.push("did");
  const start = !calm && soon.length ? soon[0].title : undefined;
  if (start) actions.push("start");
  actions.push("dismiss");
  return { id: `back-${Math.round(now / 60e3)}`, text: `${where}: ${bits.join(". ")}.`, actions, ...(start ? { start } : {}) };
}
