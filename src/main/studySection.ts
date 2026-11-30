// Teaching a whole section of what's on screen (a lab, a chapter, a unit), and moving on to the next one.
// Nov 30: Jake studied his Geology Lab study guide lab by lab. "Move on to lab two" made Milo teach from memory,
// "move on to lab three" got "I can't move you", and a routing hiccup typed the request into ChatGPT.
// Now Milo finds the section in the student's own document (scrolling up or down to it), reads ALL of it
// (across as many screens as it runs, up to the next section's heading), teaches only from it, and knows
// which section comes next. Pure steps with injected screen/scroll/AI, so the bench runs this same code.

export type Shot = { b64: string; size: { width: number; height: number } };
/** A main section heading seen on a screenshot: its text and where it sits (pixels of that shot). */
export type Heading = { text: string; y: number; x?: number; width?: number; height?: number };
export type Want = { name: string } | { after: string } | { before: string };
export type SectionLesson = {
  topic: string;
  intro: string;
  steps: { say: string; write: string }[];
  summary: string;
  /** a faithful, compact copy of the section's content (for "sketch it", "quiz me on this", flashcards) */
  notes: string;
};
export type SectionDeps = {
  capture: () => Promise<Shot>;
  /** scroll by dy pixels of a shot (negative = up); false = the page didn't move */
  scroll: (dyPx: number) => Promise<boolean>;
  /** the main section headings on this shot, top to bottom (not sub-headings, not numbered questions) */
  scan: (shot: Shot) => Promise<Heading[]>;
  teach: (shots: Shot[], section: string, request: string, next: string | null) => Promise<SectionLesson | null>;
  stopped: () => boolean;
  log?: (ev: string, data: Record<string, unknown>) => void;
};
export type SectionResult =
  | { ok: true; section: string; lesson: SectionLesson; headings: string[]; next: string | null; prev: string | null; heading: Heading; shot: Shot; screens: number }
  | { ok: false; why: "not_found" | "stopped" | "teach_failed" | "no_sections"; headings: string[]; text: string };

const WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10" };
/** "Lab 3   Igneous rocks" -> "lab 3 igneous rocks"; "lab three" -> "lab 3"; "Chapter IV" left alone. (pure) */
export const normHeading = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .map((w) => WORDS[w] ?? w)
    .join(" ")
    .trim();
const KIND = /\b(lab|labs|chapter|ch|unit|section|module|part|lecture|week|topic|lesson|exercise|activity)\b/;
/** The kind-and-number of a heading ("lab 3"), if it has one. (pure) */
export function sectionKey(s: string): { kind: string; n: number } | null {
  const m = normHeading(s).match(/\b(lab|chapter|ch|unit|section|module|part|lecture|week|topic|lesson|exercise|activity)s?\s+(\d+)\b/);
  return m ? { kind: m[1] === "ch" ? "chapter" : m[1], n: Number(m[2]) } : null;
}
/** Does this heading match what they named? "lab 3" matches "Lab 3 Igneous rocks"; "minerals" matches
 *  "Lab 2 Minerals"; "lab 2 minerals" matches it too. (pure) */
export function matchesName(heading: string, name: string): boolean {
  const h = normHeading(heading), n = normHeading(name);
  if (!n) return false;
  const hk = sectionKey(heading), nk = sectionKey(name);
  if (nk) return !!hk && hk.kind === nk.kind && hk.n === nk.n;
  if (h === n || h.includes(n)) return true;
  // a topic name: every real word of it appears in the heading
  const words = n.split(" ").filter((w) => w.length > 2 && !KIND.test(w));
  return words.length > 0 && words.every((w) => h.includes(w));
}
const same = (a: string, b: string) => normHeading(a) === normHeading(b) || (!!sectionKey(a) && JSON.stringify(sectionKey(a)) === JSON.stringify(sectionKey(b)));

/** Merge headings seen on a new screen into the running list, keeping document order. New ones with nothing
 *  known around them go after everything when the page moved down, before everything when it moved up. (pure) */
export function mergeHeadings(list: string[], seen: string[], moved: "down" | "up" = "down"): string[] {
  const out = [...list];
  const firstKnown = seen.findIndex((h) => out.some((x) => same(x, h)));
  if (firstKnown < 0) return moved === "up" ? [...seen, ...out] : [...out, ...seen];
  // anchored: walk the screen in order, placing each new heading after the last known one
  let at = out.findIndex((x) => same(x, seen[firstKnown]));
  for (let i = firstKnown - 1; i >= 0; i--) out.splice(at, 0, seen[i]); // the ones above the anchor go before it
  at = out.findIndex((x) => same(x, seen[firstKnown]));
  for (const h of seen.slice(firstKnown + 1)) {
    const i = out.findIndex((x) => same(x, h));
    if (i >= 0) at = i;
    else out.splice(++at, 0, h);
  }
  return out;
}

/** Which way to look for it from here: by section numbers when there are any ("lab 5" is below "lab 2"). (pure) */
export function directionTo(want: Want, visible: string[]): "down" | "up" | "unknown" {
  const target = "name" in want ? sectionKey(want.name) : null;
  if (target) {
    const ns = visible.map(sectionKey).filter((k): k is { kind: string; n: number } => !!k && k.kind === target.kind).map((k) => k.n);
    if (ns.length) return Math.max(...ns) < target.n ? "down" : Math.min(...ns) > target.n ? "up" : "unknown";
  }
  if ("after" in want) return "down";
  if ("before" in want) return "up";
  return "unknown";
}

export async function teachSection(d: SectionDeps, want: Want, request: string, known: string[] = [], opts: { maxScreens?: number; maxSearch?: number; topPad?: number } = {}): Promise<SectionResult> {
  const maxScreens = opts.maxScreens ?? 8; // a long lab with a specimen table runs 5 or 6 screens
  const maxSearch = opts.maxSearch ?? 12;
  let headings = [...known];
  let shot = await d.capture();
  let vis = await d.scan(shot);
  headings = mergeHeadings(headings, vis.map((h) => h.text));
  const pick = (v: Heading[]): Heading | null => {
    if ("name" in want) return v.find((h) => matchesName(h.text, want.name)) ?? null;
    if ("after" in want) {
      const i = v.findIndex((h) => same(h.text, want.after) || matchesName(h.text, want.after));
      if (i >= 0) return v[i + 1] ?? null;
      // the section after it is known from earlier screens and on this one
      const j = headings.findIndex((h) => same(h, want.after) || matchesName(h, want.after));
      const nextName = j >= 0 ? headings[j + 1] : undefined;
      return nextName ? v.find((h) => same(h.text, nextName)) ?? null : null;
    }
    const i = v.findIndex((h) => same(h.text, want.before) || matchesName(h.text, want.before));
    if (i > 0) return v[i - 1];
    const j = headings.findIndex((h) => same(h, want.before) || matchesName(h, want.before));
    const prevName = j > 0 ? headings[j - 1] : undefined;
    return prevName ? v.find((h) => same(h.text, prevName)) ?? null : null;
  };
  // 1. find the heading: here, else scroll toward it (by numbers when it can tell), then the other way
  let target = pick(vis);
  let dir = directionTo(want, vis.map((h) => h.text));
  const tries: ("down" | "up")[] = dir === "up" ? ["up"] : dir === "down" ? ["down"] : ["down"];
  let flipped = false;
  for (let k = 0; !target && k < maxSearch; k++) {
    if (d.stopped()) return { ok: false, why: "stopped", headings, text: "" };
    const go = tries[0];
    const moved = await d.scroll(go === "down" ? shot.size.height * 0.7 : -shot.size.height * 0.7);
    if (!moved) {
      if (flipped) break;
      flipped = true;
      tries[0] = go === "down" ? "up" : "down";
      continue;
    }
    shot = await d.capture();
    vis = await d.scan(shot);
    headings = mergeHeadings(headings, vis.map((h) => h.text), tries[0]);
    target = pick(vis);
    // overshot by numbers: turn around once
    if (!target && "name" in want && !flipped) {
      const now = directionTo(want, vis.map((h) => h.text));
      if (now !== "unknown" && now !== go) {
        flipped = true;
        tries[0] = now;
      }
    }
  }
  d.log?.("section_find", { want, found: target?.text ?? null, headings });
  if (!target) return { ok: false, why: headings.length ? "not_found" : "no_sections", headings, text: "" };

  // 2. bring its heading near the top, then read down to the next section's heading
  const pad = opts.topPad ?? Math.round(shot.size.height * 0.08);
  if (Math.abs(target.y - pad) > shot.size.height * 0.05 && (await d.scroll(target.y - pad))) {
    shot = await d.capture();
    vis = await d.scan(shot);
    headings = mergeHeadings(headings, vis.map((h) => h.text), target.y - pad > 0 ? "down" : "up");
    target = vis.find((h) => same(h.text, target!.text)) ?? { ...target, y: pad };
  }
  const first = { shot, heading: target };
  const shots: Shot[] = [shot];
  let down = 0;
  const endsHere = (v: Heading[], startY: number) => v.some((h) => !same(h.text, first.heading.text) && h.y > startY + 10);
  let ended = endsHere(vis, target.y);
  while (!ended && shots.length < maxScreens) {
    if (d.stopped()) return { ok: false, why: "stopped", headings, text: "" };
    const step = Math.round(shot.size.height * 0.75);
    if (!(await d.scroll(step))) break;
    down += step;
    shot = await d.capture();
    shots.push(shot);
    vis = await d.scan(shot);
    headings = mergeHeadings(headings, vis.map((h) => h.text), "down");
    ended = vis.some((h) => !same(h.text, first.heading.text));
  }
  // back to the top of the section, so the student reads along from the start while Milo teaches
  if (down) {
    await d.scroll(-down);
  }
  const i = headings.findIndex((h) => same(h, first.heading.text));
  const next = i >= 0 ? headings[i + 1] ?? null : null;
  const prev = i > 0 ? headings[i - 1] : null;
  d.log?.("section_read", { section: first.heading.text, screens: shots.length, next });

  // 3. teach it from those screens only
  const lesson = await d.teach(shots, first.heading.text, request, next);
  if (!lesson || !lesson.steps.length) return { ok: false, why: "teach_failed", headings, text: "" };
  return { ok: true, section: first.heading.text, lesson, headings, next, prev, heading: first.heading, shot: first.shot, screens: shots.length };
}
