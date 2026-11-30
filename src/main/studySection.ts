// Teaching a whole section of what's on screen (a lab, a chapter, a unit), and moving on to the next one.
// Nov 30: Jake studied his Geology Lab study guide lab by lab. "Move on to lab two" made Milo teach from memory,
// "move on to lab three" got "I can't move you", and a routing hiccup typed the request into ChatGPT.
// Now Milo finds the section in the student's own document (scrolling up or down to it), reads ALL of it
// (across as many screens as it runs, up to the next section's heading), teaches only from it, and knows
// which section comes next. Pure steps with injected screen/scroll/AI, so the bench runs this same code.

/** pane = where the document itself sits on the shot (below the browser's toolbar), in pixels */
export type Shot = { b64: string; size: { width: number; height: number }; pane?: { y: number; height: number } };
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
  /** scroll by dy pixels of a shot (negative = up), with the pointer at x (pixels) when given; false = didn't move */
  scroll: (dyPx: number, atX?: number) => Promise<boolean>;
  /** the main section headings on this shot, top to bottom (not sub-headings, not numbered questions) */
  scan: (shot: Shot) => Promise<Heading[]>;
  teach: (shots: Shot[], section: string, request: string, next: string | null) => Promise<SectionLesson | null>;
  stopped: () => boolean;
  log?: (ev: string, data: Record<string, unknown>) => void;
};
export type SectionResult =
  | { ok: true; section: string; lesson: SectionLesson; headings: string[]; next: string | null; prev: string | null; heading: Heading; shot: Shot; screens: number }
  | { ok: false; why: "not_found" | "stopped" | "teach_failed" | "no_sections"; headings: string[]; text: string; detail?: string };

const WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10" };
/** "Lab 3   Igneous rocks" -> "lab 3 igneous rocks"; "lab three" -> "lab 3"; "Chapter IV" left alone. (pure) */
export const normHeading = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/(\d)\.(\d)/g, "$1·$2") // "2.3" stays one number
    .replace(/[^a-z0-9·]+/g, " ")
    .replace(/·/g, ".")
    .split(" ")
    .map((w) => WORDS[w] ?? w)
    .join(" ")
    .trim();
const KIND = /\b(lab|labs|chapter|ch|unit|section|module|part|lecture|week|topic|lesson|exercise|activity)\b/;
/** The kind-and-number of a heading ("lab 3"), if it has one. (pure) */
export function sectionKey(s: string): { kind: string; n: number; id: string } | null {
  const m = normHeading(s).match(/\b(lab|chapter|ch|unit|section|module|part|lecture|week|topic|lesson|exercise|activity)s?\s+(\d+(?:\.\d+)?)(?![\d.])/);
  return m ? { kind: m[1] === "ch" ? "chapter" : m[1], n: Number(m[2]), id: m[2] } : null;
}
/** Does this heading match what they named? "lab 3" matches "Lab 3 Igneous rocks"; "minerals" matches
 *  "Lab 2 Minerals"; "lab 2 minerals" matches it too. (pure) */
export function matchesName(heading: string, name: string): boolean {
  const h = normHeading(heading), n = normHeading(name);
  if (!n) return false;
  const hk = sectionKey(heading), nk = sectionKey(name);
  if (nk) return !!hk && hk.kind === nk.kind && hk.id === nk.id;
  if (h === n || h.includes(n)) return true;
  // a topic name: every real word of it appears in the heading
  const words = n.split(" ").filter((w) => w.length > 2 && !KIND.test(w));
  return words.length > 0 && words.every((w) => h.includes(w));
}
const same = (a: string, b: string) => {
  if (normHeading(a) === normHeading(b)) return true;
  const ka = sectionKey(a), kb = sectionKey(b);
  return !!ka && !!kb && ka.kind === kb.kind && ka.id === kb.id;
};
/** In a numbered document ("Lab 1", "Lab 2"...), only headings of the same kind count as sections: a sub-heading
 *  or a static title never ends a section or becomes "next". (pure) */
export function sectionsOnly(list: string[], anchor: string): string[] {
  const k = sectionKey(anchor);
  if (!k) return list;
  const kept = list.filter((h) => sectionKey(h)?.kind === k.kind || /\b(practice (final|test|exam)|answer key|review|final exam|appendix|glossary)\b/i.test(h));
  return kept.length ? kept : list;
}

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
export function directionTo(want: Want, visible: string[], known: string[] = []): "down" | "up" | "unknown" {
  const base = "name" in want ? want.name : "after" in want ? want.after : want.before;
  const bk = sectionKey(base);
  const target = bk ? { ...bk, n: "after" in want ? bk.n + 1 : "before" in want ? bk.n - 1 : bk.n } : null;
  if (target) {
    const ns = visible.map(sectionKey).filter((k): k is NonNullable<ReturnType<typeof sectionKey>> => !!k && k.kind === target.kind).map((k) => k.n);
    if (ns.length) return Math.max(...ns) < target.n ? "down" : Math.min(...ns) > target.n ? "up" : "unknown";
  }
  // a topic name ("minerals") or an unnumbered section: where it sits among the sections already seen
  const ti = known.findIndex((h) => matchesName(h, base));
  const vi = visible.map((v) => known.findIndex((h) => same(h, v))).filter((i) => i >= 0);
  if (ti >= 0 && vi.length) {
    const t = "after" in want ? ti + 1 : "before" in want ? ti - 1 : ti;
    if (Math.max(...vi) < t) return "down";
    if (Math.min(...vi) > t) return "up";
  }
  if ("after" in want) return "down";
  if ("before" in want) return "up";
  return "unknown";
}

export async function teachSection(d: SectionDeps, want: Want, request: string, known: string[] = [], opts: { maxScreens?: number; maxSearch?: number } = {}): Promise<SectionResult> {
  const maxScreens = opts.maxScreens ?? 8; // a long lab with a specimen table runs 5 or 6 screens
  const maxSearch = opts.maxSearch ?? 20;
  let headings = [...known];
  let net = 0; // how far the page moved, to put it back if the section isn't found
  let atX: number | undefined; // scroll where the document's headings are (not over a sidebar or chat)
  const paneOf = (sh: Shot) => sh.pane ?? { y: 0, height: sh.size.height };
  let prevVis: Heading[] = [];
  /** headings on this screen, minus a static title that sits still while the page scrolls (a file name bar) */
  const read = async (sh: Shot, moved: boolean) => {
    const v = await d.scan(sh);
    const kept = moved ? v.filter((h) => !prevVis.some((p) => normHeading(p.text) === normHeading(h.text) && Math.abs(p.y - h.y) < 4)) : v;
    prevVis = v;
    const withX = kept.find((h) => typeof h.x === "number");
    if (withX) atX = withX.x! + (withX.width ?? 0) / 2;
    return kept;
  };
  const scroll = async (dy: number) => {
    const ok = await d.scroll(dy, atX);
    if (ok) net += dy;
    return ok;
  };
  let home: Heading | null = null; // a heading from where they started, to land back exactly
  const putBack = async () => {
    if (!net) return;
    await d.scroll(-net, atX);
    net = 0;
    if (!home) return;
    const v = await d.scan(await d.capture()); // the page's end can make the way back short: line it up again
    const h = v.find((x) => normHeading(x.text) === normHeading(home!.text));
    if (h && Math.abs(h.y - home.y) > 4) await d.scroll(h.y - home.y, atX);
  };
  let shot = await d.capture();
  let vis = await read(shot, false);
  home = vis[0] ?? null;
  headings = mergeHeadings(headings, vis.map((h) => h.text));
  const anchorOf = () => ("name" in want ? want.name : "after" in want ? want.after : want.before);
  const pick = (v: Heading[]): Heading | null => {
    if ("name" in want) return v.find((h) => matchesName(h.text, want.name)) ?? null;
    const base = "after" in want ? want.after : want.before;
    const k = sectionKey(base);
    // numbered: the next (or previous) number of the same kind, wherever it shows up
    if (k) {
      const n = "after" in want ? k.n + 1 : k.n - 1;
      const hit = v.find((h) => {
        const hk = sectionKey(h.text);
        return !!hk && hk.kind === k.kind && Math.floor(hk.n) === n && !String(hk.id).includes(".");
      });
      if (hit) return hit;
      // decimal sections (2.3 -> 2.4) and unnumbered gaps: by the order of the sections seen so far
    }
    const list = sectionsOnly(headings, base);
    const j = list.findIndex((h) => same(h, base) || matchesName(h, base));
    const name = j >= 0 ? list["after" in want ? j + 1 : j - 1] : undefined;
    if (name) return v.find((h) => same(h.text, name)) ?? null;
    if (!k) {
      const i = v.findIndex((h) => same(h.text, base) || matchesName(h.text, base));
      const cand = i >= 0 ? v["after" in want ? i + 1 : i - 1] : undefined;
      return cand ?? null;
    }
    return null;
  };
  // 1. find the heading: here, else scroll toward it (by section numbers or known order), then the other way
  let target = pick(vis);
  let go: "down" | "up" = directionTo(want, vis.map((h) => h.text), headings) === "up" ? "up" : "down";
  let flipped = false;
  let blank = vis.length ? 0 : 1;
  for (let k = 0; !target && k < maxSearch; k++) {
    if (d.stopped()) return (await putBack(), { ok: false, why: "stopped", headings, text: "" });
    const step = paneOf(shot).height * 0.85; // searching: a little overlap is enough to never jump past a heading
    if (!(await scroll(go === "down" ? step : -step))) {
      if (flipped) break;
      flipped = true;
      go = go === "down" ? "up" : "down";
      continue;
    }
    shot = await d.capture();
    vis = await read(shot, true);
    headings = mergeHeadings(headings, vis.map((h) => h.text), go);
    target = pick(vis);
    blank = vis.length ? 0 : blank + 1;
    if (blank >= 3 && !headings.length) break; // no sections anywhere: stop scrolling the page around
    // went the wrong way by the numbers / known order: turn around once
    if (!target && !flipped) {
      const now = directionTo(want, vis.map((h) => h.text), headings);
      if (now !== "unknown" && now !== go) {
        flipped = true;
        go = now;
      }
    }
  }
  d.log?.("section_find", { want, found: target?.text ?? null, headings });
  if (!target) {
    await putBack(); // never leave the page somewhere random
    return { ok: false, why: headings.length ? "not_found" : "no_sections", headings, text: "", detail: anchorOf() };
  }

  // 2. bring its heading to the top of the document pane, then read down to the next section's heading
  const top = () => paneOf(shot).y + Math.round(paneOf(shot).height * 0.06);
  const align = async () => {
    if (Math.abs(target!.y - top()) <= paneOf(shot).height * 0.04) return;
    if (!(await scroll(target!.y - top()))) return;
    shot = await d.capture();
    vis = await read(shot, true);
    headings = mergeHeadings(headings, vis.map((h) => h.text), target!.y - top() > 0 ? "down" : "up");
    target = vis.find((h) => same(h.text, target!.text)) ?? { ...target!, y: top() };
  };
  await align();
  const first = { shot, heading: target };
  const isEnd = (h: Heading) => {
    if (same(h.text, first.heading.text)) return false;
    const fk = sectionKey(first.heading.text);
    if (!fk) return true;
    const hk = sectionKey(h.text);
    // a numbered section ends at the next one of its kind, or at a big end section (practice final, answer key)
    return (!!hk && hk.kind === fk.kind) || sectionsOnly([h.text], first.heading.text).length === 1 && !hk && /\b(practice (final|test|exam)|answer key|review|final exam|appendix|glossary)\b/i.test(h.text);
  };
  const shots: Shot[] = [shot];
  let down = 0;
  let ended = vis.some((h) => h.y > first.heading.y + 10 && isEnd(h));
  while (!ended && shots.length < maxScreens) {
    if (d.stopped()) return (await putBack(), { ok: false, why: "stopped", headings, text: "" });
    const step = Math.round(paneOf(shot).height * 0.7); // overlap, so no row is ever skipped between screens
    if (!(await scroll(step))) break;
    down += step;
    shot = await d.capture();
    shots.push(shot);
    vis = await read(shot, true);
    headings = mergeHeadings(headings, vis.map((h) => h.text), "down");
    ended = vis.some(isEnd);
  }
  // back to the top of the section, so the student reads along from the start while Milo teaches
  if (down) {
    await scroll(-down);
    shot = await d.capture();
    vis = await read(shot, true);
    const again = vis.find((h) => same(h.text, first.heading.text));
    if (again && Math.abs(again.y - top()) > paneOf(shot).height * 0.08) await scroll(again.y - top()); // the page's end can make the way back short
  }
  const list = sectionsOnly(headings, first.heading.text);
  const i = list.findIndex((h) => same(h, first.heading.text));
  const next = i >= 0 ? list[i + 1] ?? null : null;
  const prev = i > 0 ? list[i - 1] : null;
  d.log?.("section_read", { section: first.heading.text, screens: shots.length, next, ended });

  // 3. teach it from those screens only
  if (d.stopped()) return { ok: false, why: "stopped", headings, text: "" };
  const lesson = await d.teach(shots, first.heading.text, request, next);
  if (!lesson || !lesson.steps.length) return { ok: false, why: "teach_failed", headings, text: "" };
  return { ok: true, section: first.heading.text, lesson, headings, next, prev, heading: first.heading, shot: first.shot, screens: shots.length };
}
