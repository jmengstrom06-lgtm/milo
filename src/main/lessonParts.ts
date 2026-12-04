// A homework lesson as an ordered list of parts (A, B, C…), each with its own place on screen and its own lines.
// Pure logic (no Electron, no AI): the plan, the box that follows Milo's voice, the voice controls, the opening
// line, and "explain it differently". The renderer and the main process both use it; tests/lessonParts.test.ts.

export type PBox = { x: number; y: number; width: number; height: number };
export type PStep = { say: string; write: string; part?: string };
/** A part as the model returned it (box already in the same units as the problem's box). */
export type RawPart = { label?: string; starts?: string; answer?: string; box?: PBox | null };
export type LessonLike = { steps: PStep[]; problem_text?: string; target_label?: string };
export type PlanPart = {
  /** "A", "B"… or "" for a single-part problem (no label is ever shown then) */
  label: string;
  box: PBox;
  /** indexes into lesson.steps, in speaking order */
  steps: number[];
  answer: string;
};
export type LessonPlan = {
  parts: PlanPart[];
  /** indexes into lesson.steps in the order Milo says them (problem order: A, B, C) */
  order: number[];
  /** the problem's number as printed ("37"), or "" */
  problem: string;
  /** said once when the model claimed parts that could not be found in the problem: one problem, said plainly */
  note: string;
  /** why the parts were kept or dropped (for the log, never spoken) */
  why: string;
};

/** Milo purple: the "where Milo is looking" box. */
export const BOX_PURPLE = "#A77BFF";
/** Teach mode: the breath after a part before "Ready for part B?" */
export const PART_PAUSE_MS = 600;
export const ONE_PROBLEM_NOTE = "I can't pick out separate parts on this one, so I'll treat it as one problem.";
export const WHICH_PROBLEM = "Which problem? Point me to it or say its number.";
export const WORKED_EXAMPLE_OFFER = "Want me to show it with a fully worked example?";

const letter = (s: unknown) => {
  const m = String(s ?? "").toLowerCase().match(/^\s*(?:part\s+)?\(?([a-z])\)?[.:)]?\s*$/);
  return m ? m[1] : "";
};

/** The part labels really printed in the problem's text: "(a)", "a.", "a)", "a:" at the start of a line or after a space. */
export function printedParts(text: string): string[] {
  const out: string[] = [];
  const re = /(?:^|[\s;])\(?([a-z])[.):](?=\s)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(` ${text ?? ""} `))) {
    const l = m[1].toLowerCase();
    // a run that starts at "a" and climbs one letter at a time: "a. b. c." (a stray "e." mid-sentence is not a part)
    if (l === String.fromCharCode(97 + out.length)) out.push(l);
  }
  return out.length >= 2 ? out : [];
}

const area = (b: PBox) => Math.max(0, b.width) * Math.max(0, b.height);
function overlap(a: PBox, b: PBox) {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}
const okBox = (b: PBox | null | undefined): b is PBox =>
  !!b && [b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n)) && b.width > 4 && b.height > 4;

/**
 * The lock-on result is kept only if it is still the same question: it overlaps the first guess AND it did not
 * shrink to a sliver of it (Dec 4: a 437pt problem "locked on" to one 36pt line, part c, while he said "part a").
 */
export function acceptRefine(refined: PBox, first: PBox): boolean {
  if (!okBox(refined) || !okBox(first)) return false;
  const inter = overlap(refined, first);
  return inter > 0.3 * Math.min(area(refined), area(first)) && area(refined) >= 0.5 * area(first);
}

/**
 * Turn a lesson into its plan. Parts are kept only when every one of them is really printed in the problem's
 * text, has its own place inside the problem's box, and has something to say. Anything else is ONE problem.
 */
export function planLesson(lesson: LessonLike, box: PBox, rawParts: RawPart[] = []): LessonPlan {
  const steps = Array.isArray(lesson.steps) ? lesson.steps : [];
  const all = steps.map((_, i) => i);
  const problem = String(lesson.target_label ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim().slice(0, 8);
  const single = (why: string, note = ""): LessonPlan => ({ parts: [{ label: "", box, steps: all, answer: "" }], order: all, problem, note, why });

  const claimed = (Array.isArray(rawParts) ? rawParts : []).filter(Boolean);
  if (claimed.length < 2) return single(claimed.length ? "one_part" : "no_parts");
  const fail = (why: string) => single(why, ONE_PROBLEM_NOTE);

  const labels = claimed.map((p) => letter(p.label));
  if (labels.some((l) => !l)) return fail("bad_label");
  if (new Set(labels).size !== labels.length) return fail("repeated_label");
  // really in the problem: each label is printed in the problem's own text
  const printed = printedParts(String(lesson.problem_text ?? ""));
  if (!printed.length) return fail("no_markers_in_text");
  if (labels.some((l) => !printed.includes(l))) return fail("label_not_in_text");
  // problem order (A, B, C), whatever order the model listed them in
  const sorted = claimed.map((p, i) => ({ p, l: labels[i] })).sort((a, b) => printed.indexOf(a.l) - printed.indexOf(b.l));
  // each has its own place on screen, inside the problem
  const pad = { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 };
  for (const { p } of sorted) {
    if (!okBox(p.box)) return fail("bad_box");
    if (overlap(p.box, pad) < 0.6 * area(p.box)) return fail("box_outside_problem");
  }
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i].p.box!;
      const b = sorted[j].p.box!;
      if (overlap(a, b) > 0.8 * Math.min(area(a), area(b))) return fail("boxes_same_place");
    }

  // every step belongs to a part: its own tag, else the part of the step before it (the first part to begin with)
  const parts: PlanPart[] = sorted.map(({ p, l }) => ({ label: l.toUpperCase(), box: p.box!, steps: [], answer: String(p.answer ?? "").trim() }));
  let cur = -1;
  let tagged = 0;
  steps.forEach((s, i) => {
    const l = letter(s?.part);
    const at = l ? parts.findIndex((p) => p.label === l.toUpperCase()) : -1;
    if (at >= 0) {
      cur = at;
      tagged++;
    }
    parts[Math.max(0, cur)].steps.push(i);
  });
  if (!tagged) return fail("steps_not_tagged");
  const taught = parts.filter((p) => p.steps.length);
  if (taught.length < 2) {
    // they asked for one part ("just do part b"): that part, with its label, but never "of 1"
    return { parts: taught, order: taught.flatMap((p) => p.steps), problem, note: "", why: "one_part_taught" };
  }
  return { parts: taught, order: taught.flatMap((p) => p.steps), problem, note: "", why: "ok" };
}

export const isMulti = (plan: LessonPlan | null | undefined) => !!plan && plan.parts.length > 1;
/** Which part a step belongs to. */
export const partOfStep = (plan: LessonPlan, step: number) => Math.max(0, plan.parts.findIndex((p) => p.steps.includes(step)));

/** The small label on the box: "Part A of 3". Nothing for a single-part problem. */
export function partLabel(plan: LessonPlan | null | undefined, i: number): string {
  if (!plan || plan.parts.length < 2) return "";
  const p = plan.parts[i];
  return p?.label ? `Part ${p.label} of ${plan.parts.length}` : "";
}

/** "parts A to C" / "parts A and B" / "" */
export function partsSpan(labels: string[]): string {
  const L = labels.map((l) => l.toUpperCase());
  if (L.length < 2) return "";
  return L.length === 2 ? `parts ${L[0]} and ${L[1]}` : `parts ${L[0]} to ${L[L.length - 1]}`;
}

// ---- the box follows the voice --------------------------------------------------------------------------------

/**
 * Where the box is. It starts on the whole problem and moves ONLY when the voice engine reports that the first
 * chunk of a step has started playing: never on a timer, never when a line is merely queued or being made.
 */
export class BoxDirector {
  /** -1 until Milo has started speaking a part */
  part = -1;
  box: PBox;
  constructor(readonly plan: LessonPlan, readonly whole: PBox) {
    this.box = whole;
  }
  /** The voice engine: chunk `chunk` of step `step` just started playing. True when the box moved. */
  chunkStart(step: number, chunk: number): boolean {
    if (chunk !== 0) return false; // only a step's FIRST chunk moves the box
    const at = this.plan.parts.findIndex((p) => p.steps.includes(step));
    if (at < 0 || at === this.part) return false;
    this.part = at;
    this.box = this.plan.parts[at].box;
    return true;
  }
  label() {
    return this.part < 0 ? "" : partLabel(this.plan, this.part);
  }
}

export type RunEnd =
  | { end: "done" } // every part said
  | { end: "waiting"; next: number } // teach: "Ready for part B?" asked, waiting for "next"
  | { end: "interrupted"; step: number } // they barged in: `step` is where to pick back up
  | { end: "cancelled" };
export type RunDeps = {
  /** Speak one line. onChunk(i) fires when chunk i of this line STARTS playing (the voice engine's event). */
  say: (text: string, onChunk: (chunk: number) => void) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** false = this run was replaced or closed: stop quietly */
  alive: () => boolean;
  interrupted: () => boolean;
  /** a step's line goes on the notebook page (the page may lead; the BOX may not) */
  onStep: (step: number) => void;
  /** the box moved to a part (called from a chunk-start event only) */
  onPart: (part: number, box: PBox) => void;
};
export const readyLine = (label: string) => `Ready for part ${label}?`;

/**
 * Say the lesson from a part on, in problem order. Teach and hint modes stop after each part and ask
 * "Ready for part B?"; do mode (and a nonstop set) flows on through the parts.
 */
export async function runParts(
  plan: LessonPlan,
  steps: PStep[],
  director: BoxDirector,
  o: { mode: "teach" | "help" | "do"; fromPart: number; fromStep?: number; only?: boolean; flow?: boolean },
  d: RunDeps
): Promise<RunEnd> {
  for (let p = Math.max(0, o.fromPart); p < plan.parts.length; p++) {
    const part = plan.parts[p];
    for (const i of part.steps) {
      if (o.fromStep !== undefined && p === o.fromPart && i < o.fromStep) continue;
      if (!d.alive()) return { end: "cancelled" };
      d.onStep(i);
      await Promise.all([
        d.say(steps[i].say, (chunk) => {
          if (d.alive() && director.chunkStart(i, chunk)) d.onPart(director.part, director.box);
        }),
        d.sleep(900),
      ]);
      if (!d.alive()) return { end: "cancelled" };
      if (d.interrupted()) return { end: "interrupted", step: nextStep(plan, i) };
    }
    if (o.only) return { end: "done" };
    const next = plan.parts[p + 1];
    if (next && o.mode !== "do" && !o.flow) {
      await d.sleep(PART_PAUSE_MS);
      if (!d.alive()) return { end: "cancelled" };
      await d.say(readyLine(next.label), () => {}); // the box stays on this part until the next one is spoken
      if (!d.alive()) return { end: "cancelled" };
      return { end: "waiting", next: p + 1 };
    }
  }
  return { end: "done" };
}
/** The step said after this one (plan order), or -1 at the end. */
function nextStep(plan: LessonPlan, step: number) {
  const at = plan.order.indexOf(step);
  return at >= 0 && at + 1 < plan.order.length ? plan.order[at + 1] : -1;
}

// ---- steering: "next", "go back", "repeat that", "just do part B", arrow keys ---------------------------------

export type Nav = { kind: "next" } | { kind: "back" } | { kind: "repeat" } | { kind: "part"; label: string; only: boolean };
const clean = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:ok|okay|alright|all right|yeah|yes|yep|sure|cool|um|uh|and|so|now|then|please|can you|could you|let's|lets) /, "")
    .replace(/ (?:please|now|milo|for me)$/, "")
    .trim();
const PART_WORD: Record<string, string> = { one: "a", two: "b", three: "c", four: "d", five: "e", six: "f", first: "a", second: "b", third: "c", fourth: "d", fifth: "e", "1": "a", "2": "b", "3": "c", "4": "d", "5": "e", "6": "f", be: "b", bee: "b", see: "c", sea: "c", dee: "d", ay: "a", eh: "a" };

/** What the student said, as a lesson control. waiting = Milo just asked "Ready for part B?" (a bare "yes" counts). (pure) */
export function parseLessonNav(raw: string, ctx: { waiting?: boolean } = {}): Nav | null {
  const t = clean(raw);
  if (!t || t.split(" ").length > 8) return null;
  if (/^(?:next|next (?:part|one|step)|go (?:on )?to the next (?:part|one)|on to the next (?:part|one)|go next|move on|go forward|forward|skip this part)$/.test(t)) return { kind: "next" };
  // "keep going" / "continue" mean next only when he is waiting on "Ready for part B?" (mid-part they resume the line he was on)
  if (ctx.waiting && /^(?:go on|go ahead|continue|keep going|carry on)$/.test(t)) return { kind: "next" };
  if (ctx.waiting && /^(?:yes|yeah|yep|yup|sure|ready|i'?m ready|ok|okay|go|do it|let'?s go|go for it|i am ready)$/.test(raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim())) return { kind: "next" };
  if (/^(?:go back|back|back up|go back one|go back a part|previous|previous (?:part|one)|the (?:part|one) before|last part again|go to the previous (?:part|one))$/.test(t)) return { kind: "back" };
  if (/^(?:repeat|repeat that|repeat (?:it|this|this part|that part)|say (?:that|it) again|again|one more time|come again|what was that|what did you say|can you repeat that|do that (?:part )?again|that part again)$/.test(t)) return { kind: "repeat" };
  const m = t.match(/^(just |only )?(?:(?:do|teach|explain|show|solve|go to|skip to|jump to|take me to|go back to|start (?:with|at|on)|let'?s do|i want|what about|how about) )?(just |only )?(?:me )?(?:the )?part ([a-z]|\d|one|two|three|four|five|six|be|bee|see|sea|dee|ay|eh)(?: only| alone)?$/) ?? t.match(/^(just |only )?()(?:do|teach|explain|show|solve|go to|skip to|jump to) (?:the )?(first|second|third|fourth|fifth) (?:part|one)$/);
  if (m) {
    const w = m[3];
    const label = (PART_WORD[w] ?? w).toUpperCase();
    return { kind: "part", label, only: !!(m[1] || m[2]) || / (?:only|alone)$/.test(t) };
  }
  return null;
}

/** A specific part named in the first ask ("teach me part b of 37", "just do part c"). */
export function wantedPart(request: string): { label: string; only: boolean } | null {
  const t = clean(request);
  const m = t.match(/\bpart ([a-z])\b(?! (?:of the|one|two)\b)/);
  if (!m || /\bparts\b/.test(t)) return null;
  return { label: m[1].toUpperCase(), only: /\b(?:just|only)\b/.test(t) };
}

export type NavMove =
  | { go: number; only: boolean } // start speaking this part from its first line
  | { edge: "first" | "last"; say: string }
  | { missing: string; say: string };
/** Where a control lands, with bounds: no going back from the first part, no going past the last. (pure) */
export function navMove(plan: LessonPlan, cur: number, nav: Nav): NavMove {
  const n = plan.parts.length;
  const at = Math.min(Math.max(cur, 0), n - 1);
  if (nav.kind === "repeat") return { go: at, only: false };
  if (nav.kind === "next") {
    if (cur < 0) return { go: 0, only: false };
    return at + 1 < n ? { go: at + 1, only: false } : { edge: "last", say: n > 1 ? "That was the last part." : "That's all of it." };
  }
  if (nav.kind === "back") return at > 0 ? { go: at - 1, only: false } : { edge: "first", say: n > 1 ? "This is the first part." : "This is the start." };
  const i = plan.parts.findIndex((p) => p.label === nav.label);
  if (i < 0) return { missing: nav.label, say: n > 1 ? `I only see ${partsSpan(plan.parts.map((p) => p.label))} here.` : "I don't see separate parts on this one." };
  return { go: i, only: nav.only };
}
/** Right Arrow = next, Left Arrow = back, while a lesson is up. */
export function keyNav(key: string): Nav | null {
  return key === "ArrowRight" ? { kind: "next" } : key === "ArrowLeft" ? { kind: "back" } : null;
}

// ---- homework guidance ---------------------------------------------------------------------------------------

/** Did they say HOW they want help (teach / hint / do)? "Help me with this" and "look at 37" did not. (pure) */
export function modeIsClear(text: string): boolean {
  const t = text.toLowerCase();
  return /\b(teach|explain|walk me|show me how|how do (?:i|you)|step by step|break (?:it|this) down|hint|nudge|i'?m stuck|do (?:it|this|that|them|these|number|problem|question|part|all|the)\b|for me|solve|answer (?:it|this|that|these|them|number|question)|finish|complete|work it out|just (?:give|tell)|the answers?)\b/.test(t);
}

export type HomeworkSeen = { homework?: boolean; problem?: string; parts?: { label?: string; starts?: string }[] };
/** The part letters a quick look reported, kept only if they run a, b, c… and each has words printed after it. */
export function seenParts(parts: HomeworkSeen["parts"]): string[] {
  const list = (Array.isArray(parts) ? parts : []).filter(Boolean);
  if (list.length < 2) return [];
  const ok = list.every((p, i) => letter(p.label) === String.fromCharCode(97 + i) && String(p.starts ?? "").trim().split(/\s+/).filter(Boolean).length >= 1);
  return ok ? list.map((p) => letter(p.label).toUpperCase()) : [];
}
/** Homework is on screen and they didn't say how to help: one line, then they choose. (pure) */
export function openingLine(seen: HomeworkSeen): string {
  const num = String(seen.problem ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim();
  const span = partsSpan(seenParts(seen.parts));
  const what = num ? `This is problem ${num}${span ? `, ${span}` : ""}.` : span ? `This one has ${span}.` : "I see the problem.";
  return `${what} Want me to teach it, or do it and show my work?`;
}
/** Their answer to the opening line. */
export function openingAnswer(raw: string): "teach" | "do" | null {
  const t = raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 10) return null;
  if (/\b(teach|explain|walk me|show me how|learn)\b/.test(t)) return "teach";
  if (/\b(do (?:it|this|that|them)|do the (?:problem|work)|for me|show (?:me )?(?:your|the) work|solve (?:it|this)|just the answers?)\b/.test(t)) return "do";
  return null;
}
/**
 * "Help me with this": what Milo says. Homework on screen = the opening line with two choices; something else on
 * screen = the usual offers; nothing found = he asks which problem. Never silence. (pure)
 */
export function helpOpening(seen: (HomeworkSeen & { seen?: string; options?: { label: string; say: string }[] }) | null): { kind: "homework" | "offers" | "ask"; say: string } {
  if (seen?.homework) return { kind: "homework", say: openingLine(seen) };
  const options = seen?.options ?? [];
  if (seen && options.length) return { kind: "offers", say: `${String(seen.seen ?? "").trim() ? `${String(seen.seen).trim()} ` : ""}Want me to ${options[0].label.toLowerCase()}?` };
  return { kind: "ask", say: WHICH_PROBLEM };
}

// ---- "explain it differently" --------------------------------------------------------------------------------

/** "Explain it differently", "I don't get it", "simpler", "that didn't make sense"… (pure) */
export function isReexplain(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:hey|ok|okay) )?milo /, "");
  if (!t || t.split(" ").length > 16) return false;
  return (
    /\b(?:explain|say|put|teach|show|try) (?:it|that|this|me)?\s*(?:to me )?(?:again )?(?:differently|another way|a different way|in a different way|in another way|some other way|in simpler (?:terms|words)|more simply|simpler|like i'?m (?:five|5|a kid|ten|10))\b/.test(t) ||
    /\b(?:a |another |different )(?:different |other )?(?:way|approach|explanation)\b.*\b(?:explain|please|try|show)\b|\b(?:try|use|give me) (?:a |an)?(?:different|another|other) (?:way|approach|explanation|example|analogy)\b/.test(t) ||
    /\bi (?:still |really |just )*(?:don'?t|do not|didn'?t|did not) (?:really |quite )?(?:get|understand|follow|see) (?:it|that|this|any of (?:it|that))\b|\bi (?:still |really |just )*(?:don'?t|do not|didn'?t) (?:really |quite )?(?:get|understand|follow)$/.test(t) ||
    /^(?:simpler|more simply|simpler please|make it simpler|can you (?:make|say) (?:it|that) simpler|dumb it down|break it down more|smaller steps|in english|eli5|i'?m (?:lost|confused)|i am (?:lost|confused)|that (?:didn'?t|doesn'?t|did not|does not) make (?:any )?sense|that makes no sense|huh i'?m lost|still (?:lost|confused)|what do you mean)$/.test(t)
  );
}

export const APPROACHES = [
  "a different analogy from everyday life",
  "smaller steps: one tiny move at a time, each with its reason",
  "a fully worked example with NEW numbers (not the problem's own), then tie it back to the problem",
  "a visual: describe a simple picture, number line or table and walk through it",
] as const;
export type Again = { previous: string; part?: string; tries: number; worked?: boolean };
/** The new approach to ask for on this retry (1 = first retry). A worked example when they said yes to one. */
export const approachFor = (a: Pick<Again, "tries" | "worked">) => (a.worked ? APPROACHES[2] : [APPROACHES[1], APPROACHES[0], APPROACHES[3], APPROACHES[2]][(Math.max(1, a.tries) - 1) % 4]);

/** What is added to the lesson prompt for a retry: the same problem and part, the old explanation, a new approach. (pure) */
export function reexplainPrompt(a: Again): string {
  const prev = String(a.previous ?? "").replace(/\s+/g, " ").trim().slice(0, 1800);
  return [
    `The student did NOT understand your last explanation and asked you to explain it differently. Stay on the SAME problem${a.part ? `, and ONLY part ${a.part} of it (write steps for part ${a.part} alone, each tagged with that part)` : ""}.`,
    `YOUR PREVIOUS EXPLANATION (do not reuse this approach, its wording, its analogy or its order of steps):\n"""${prev}"""`,
    `Explain it again with a DIFFERENT approach: ${approachFor(a)}. Other ways you may mix in: ${APPROACHES.filter((x) => x !== approachFor(a)).join("; ")}.`,
    `Start the intro by saying in a few words that you'll come at it another way. Never repeat a sentence from the previous explanation.`,
  ].join("\n");
}
/** What Milo already said for the part they're on (or the whole lesson when it has no parts). */
export function previousExplanation(steps: PStep[], plan: LessonPlan | null, part: number): string {
  const idx = plan && plan.parts[part] ? plan.parts[part].steps : steps.map((_, i) => i);
  return idx.map((i) => `${steps[i]?.say ?? ""} ${steps[i]?.write ? `[wrote: ${steps[i].write}]` : ""}`.trim()).join(" ");
}

/** Counts retries per problem and part. The third ask on the same step gets the worked-example offer instead. */
export class RetryCount {
  private n = new Map<string, number>();
  /** Call on each "explain it differently". offer=true: don't re-explain, ask WORKED_EXAMPLE_OFFER. */
  ask(key: string): { tries: number; offer: boolean } {
    const tries = (this.n.get(key) ?? 0) + 1;
    this.n.set(key, tries);
    return { tries, offer: tries === 3 };
  }
  reset(key?: string) {
    if (key === undefined) this.n.clear();
    else this.n.delete(key);
  }
}

/** Put a retry's new lines in place of the current part's lines; every other part stays as it was. (pure) */
export function spliceRetry<S extends PStep>(steps: S[], plan: LessonPlan, part: number, fresh: S[]): S[] {
  const p = plan.parts[part];
  if (!p || plan.parts.length < 2 || !fresh.length) return fresh.length ? fresh : steps;
  const tag = p.label.toLowerCase();
  const out: S[] = [];
  plan.parts.forEach((q, qi) => {
    if (qi === part) out.push(...fresh.map((s) => ({ ...s, part: tag })));
    else out.push(...q.steps.map((i) => ({ ...steps[i], part: q.label.toLowerCase() })));
  });
  return out;
}
/** The same parts and boxes, re-pointed at a spliced list of steps (see spliceRetry). */
export function replanAfterRetry(plan: LessonPlan, part: number, freshCount: number): LessonPlan {
  if (plan.parts.length < 2) {
    const all = Array.from({ length: freshCount }, (_, i) => i);
    return { ...plan, parts: [{ ...plan.parts[0], steps: all }], order: all, note: "" };
  }
  let at = 0;
  const parts = plan.parts.map((q, qi) => {
    const n = qi === part ? freshCount : q.steps.length;
    const steps = Array.from({ length: n }, (_, i) => at + i);
    at += n;
    return { ...q, steps };
  });
  return { ...plan, parts, order: parts.flatMap((p) => p.steps), note: "" };
}
