// The worksheet sweep, as pure steps (no screen, no UI): the Mac app and the worksheet test bench
// (evals/run-sweep.ts, real pages in a headless browser) run this exact same loop, so a fix proven on
// the bench is the fix the app ships.
//
// 1. Start where the student is (their place in a long document matters; Nov 30: jumping to the top of a study
//    guide lost the practice test they were on). Nothing here? Then the top. Plan what's visible, fill it,
//    scroll ~60% of a screen, repeat until the page stops moving. A picked area never scrolls (it's a fixed
//    spot on the screen), and a range ("1 through 13") stops once it's past the last one.
//    A page with no boxes at all (a PDF, a doc in a viewer) is read-only: show the answers, never "couldn't fill".
//    A box too close to the bottom edge waits for the next scroll. Only what was really filled is skipped later.
// 2. Fill mode: back to the top and walk the whole page again looking for anything still blank. Fill it,
//    look once more: still blank = missed. Anything seen but never filled = missed.
// 3. Report only what's true.

import { COULDNT } from "./verify";

export type SweepItemCore = {
  label: string;
  answer: string;
  kind: "type" | "choose" | "select" | "none";
  later?: boolean;
  /** the question's own words: how it is recognised again when the page prints no numbers */
  question?: string;
  /** false = the page prints no number for it, so the label is made up (missing = printed) */
  printed?: boolean;
};
export type SweepAnswered = { label: string; question?: string };
export type SweepResult = { label: string; answer: string; filled: boolean };
export type SweepDeps<T extends SweepItemCore> = {
  plan: (skip: string[], answered?: SweepAnswered[]) => Promise<{ ok: true; items: T[]; more: boolean; next?: unknown; area?: unknown } | { ok: false; text: string }>;
  /** click a page's Next / Continue button (one question per page quizzes). Never Submit. */
  next?: (at: unknown) => Promise<void>;
  /** put one answer in (or just show it); true = it went in */
  fill: (item: T, items: T[]) => Promise<boolean>;
  /** scroll down about half of what's scrolling (`area` = an embedded frame or panel, if the AI saw one); false = it didn't move (the end) */
  scroll: (area?: unknown) => Promise<boolean>;
  /** scroll UP about half a screen (to find the start of a set the student scrolled past); false = didn't move */
  up?: () => Promise<boolean>;
  top: () => Promise<void>;
  stopped: () => boolean;
  log?: (ev: string, data: Record<string, unknown>) => void;
  onPhase?: (phase: "reading" | "checking") => void;
  /** the page has nowhere to type (all answers are shown instead) */
  onReadOnly?: () => void;
};
export type SweepOutcome = { results: SweepResult[]; missed: string[]; unseen?: string[]; empty?: boolean; error?: string; stopped?: boolean; readOnly?: boolean; /** The read-back that checks the answers landed couldn't run (RC4). */ unchecked?: boolean };
export type SweepRange = { from: number; to: number };

/** Is a question inside the area they picked? Its center, with a little slack for a loose box. (pure) */
export function inArea(b: { x: number; y: number; width: number; height: number }, a: { x: number; y: number; width: number; height: number }, pad = 12): boolean {
  const cx = b.x + b.width / 2, cy = b.y + Math.min(b.height, 40) / 2; // a tall box: judge by its first line
  return cx >= a.x - pad && cx <= a.x + a.width + pad && cy >= a.y - pad && cy <= a.y + a.height + pad;
}

/** The question number at the start of a label: "3", "Q3", "3a", "2 top" -> 3. NaN for "Name". (pure) */
export const labelNum = (label: string) => Number((label.trim().match(/^(?:q|question|problem|#|no\.?)?\s*(\d+)/i) ?? [])[1] ?? NaN);

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const NUM = "(\\d{1,3}|(?:twenty|thirty|forty|fifty)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : w.split(/[\s-]+/).reduce((n, x) => n + (WORDS[x] ?? 0), 0));
/** "do 1 through 13", "questions four to nine", "problems 1-10", "the first ten questions": which questions they
 *  want. Only with a question word or a do-word right before it, so "in 2-3 sentences", "from 1 to 4", "10 to 15
 *  points", "pages 10-12" or "the first ten minutes" never turn into a set of questions. (pure) */
export function wantedRange(text: string): SweepRange | null {
  const t = text.toLowerCase().replace(/[–—]/g, "-");
  const lead = "(?:\\b(?:questions?|problems?|numbers?|q's?|items?|parts?)\\s*(?:#\\s*)?|#\\s*|\\b(?:do|answer|solve|complete|finish|work|go through|work through)\\s+(?:questions?\\s+|problems?\\s+|numbers?\\s+)?)";
  const unit = /^\s*(sentences?|words?|points?|pts|minutes?|mins?|hours?|seconds?|days?|weeks?|pages?|percent|%|pm|am|lines?|paragraphs?|times?)\b/;
  const span = t.match(new RegExp(`${lead}${NUM}\\s*(?:through|thru|to|-|until|till)\\s*${NUM}\\b`));
  if (span && !unit.test(t.slice((span.index ?? 0) + span[0].length))) {
    const a = toNum(span[1]), b = toNum(span[2]);
    if (a >= 1 && b >= a && b <= 300) return { from: a, to: b };
  }
  const first = t.match(new RegExp(`\\bfirst\\s+${NUM}\\s+(?:questions?|problems?|ones?|items?)\\b`));
  if (first && !/\bskip(?:ping)?\s+(?:the\s+)?$/.test(t.slice(0, first.index))) {
    const n = toNum(first[1]);
    if (n >= 1 && n <= 300) return { from: 1, to: n };
  }
  return null;
}

// ---- is this the question already answered? -----------------------------------------------
// With no printed numbers the AI makes a new one up after every scroll, so the words decide (Dec 22: two
// problems answered seven times). Its wording drifts between looks; two problems can share a long opening.

const SPELLED: Record<string, string> = { "≤": "<=", "≥": ">=", "≠": "!=", "×": "*", "÷": "/", "−": "-", "–": "-", "²": "^2", "³": "^3" };
const SHORT: Record<string, string> = { hr: "hour", hrs: "hour", mins: "minute", sec: "second", secs: "second", yrs: "year", approx: "approximately", vs: "versus" };
const FILLER = new Set(["a", "an", "the", "and"]);
/** One of these on one side only turns the question around. */
const TURNS = new Set("not no except never without least most minimum maximum smallest largest fewest greatest lowest highest increase decrease true false correct incorrect".split(" "));

const clean = (text: string) => {
  let t = text.toLowerCase().replace(/^\s*\(?\d{1,3}[.)]\s+/, "").replace(/[≤≥≠×÷−–²³]/g, (c) => SPELLED[c]).replace(/\$/g, "");
  t = t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/\bpercent\b/g, "%");
  return t.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/g, (w) => String(WORDS[w]));
};
const numbersIn = (t: string) => (t.match(/\d+(?:\.\d+)?|\.\d+/g) ?? []).map(Number);
const opsIn = (t: string) => (t.match(/<=|>=|!=|[+*/^=<>√]|(?<=[\da-z)]\s*)-(?=\s*\d)|(?<=\d\s*)-(?=\s*[a-z(])/g) ?? []).sort().join(" ");
const stem = (w: string) => SHORT[w] ?? (w.length > 4 && /(ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const wordsIn = (t: string) => new Set((t.match(/[a-z]+(?:'[a-z]+)?/g) ?? []).map(stem).filter((w) => !FILLER.has(w)));
const ended = (t: string) => /[.?!]["')\]]?\s*$/.test(t);
/** The sentence that asks. */
const askIn = (t: string) => {
  const s = t.split(/(?<=[.?!])\s+/).filter((x) => x.trim());
  return [...s].reverse().find((x) => x.includes("?")) ?? s.at(-1) ?? "";
};
function compare(a: Set<string>, b: Set<string>) {
  const onlyA = [...a].filter((w) => !b.has(w)), onlyB = [...b].filter((w) => !a.has(w));
  const shared = a.size - onlyA.length;
  return { onlyA, onlyB, both: onlyA.length > 0 && onlyB.length > 0, overlap: shared / Math.max(1, a.size + onlyB.length) };
}
/** The numbers in an answer, signed; a percent also stands for its fraction (24.17% = 0.2417). */
const valuesIn = (t: string) =>
  [...t.matchAll(/((?<![\da-z)]\s*)-)?(\d+(?:\.\d+)?|\.\d+)(\s*%)?/g)].map((m) => {
    const v = Number(m[2]) * (m[1] ? -1 : 1);
    return m[3] ? [v, v / 100] : [v];
  });
const near = (a: number[], b: number[]) => a.some((x) => b.some((y) => Math.abs(x - y) <= 0.01 * Math.max(Math.abs(x), Math.abs(y))));
/** Two answers say the same thing: their numbers match within 1% (as sets), or with no numbers, their letters. */
function sameAnswer(a: string, b: string): boolean {
  const x = clean(a), y = clean(b);
  const m = valuesIn(x), n = valuesIn(y);
  if (m.length || n.length) return m.every((v) => n.some((w) => near(v, w))) && n.every((v) => m.some((w) => near(v, w)));
  return x.replace(/[^a-z]/g, "") === y.replace(/[^a-z]/g, "");
}
/** A choice letter or True/False: many different questions share these. */
const isLetter = (answer: string) => /^\s*\(?\s*(?:[a-e]|true|false)\s*[).]?\s*$/i.test(answer);
/** What follows the number: "2 row1" and "2 row3" are two boxes, never one question. */
const boxOf = (label: string) => label.toLowerCase().trim().replace(/^\(?(?:q|question|problem|#|no\.?)?\s*\d+/, "").replace(/[\s.():_-]+/g, "");
/** The AI's text stopped partway: everything in the shorter one is the start of the longer one. */
function cutOff(a: string, b: string): boolean {
  const tokens = (t: string) => t.match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];
  const [short, long] = tokens(a).length <= tokens(b).length ? [a, b] : [b, a];
  const s = tokens(short), l = tokens(long);
  return !ended(short) && s.length >= 8 && s.every((w, i) => (i < s.length - 1 ? l[i] === w : l[i].startsWith(w)));
}

const numberSet = (t: string) => new Set(numbersIn(t));
const nested = (a: Set<number>, b: Set<number>) => [...a].every((n) => b.has(n)) || [...b].every((n) => a.has(n));
/** The sentences that ask (a bare "p(x) = ?" says nothing by itself). */
const asksIn = (t: string) => {
  const s = t.split(/(?<=[.?!])\s+/).filter((x) => x.trim());
  const q = s.filter((x) => x.includes("?") && (x.match(/[a-z]{2,}/g) ?? []).length >= 3);
  return (q.length ? q : s.slice(-1)).join(" ");
};
/** The asking sentences use the same words and the same numbers. */
function sameAsk(x: string, y: string): boolean {
  const p = asksIn(x), q = asksIn(y), c = compare(wordsIn(p), wordsIn(q));
  const m = numberSet(p), n = numberSet(q);
  return m.size === n.size && nested(m, n) && !c.onlyA.length && !c.onlyB.length;
}
/** A long word problem seen twice, however its story was retold: both finished, same ask, same answer, and no
 *  number that only one side has against the other. */
function twin(x: string, y: string, agree: boolean): boolean {
  const m = numberSet(x), n = numberSet(y);
  return agree && ended(x) && ended(y) && Math.min(m.size, n.size) >= 2 && Math.min(wordsIn(x).size, wordsIn(y).size) >= 10 && wordsIn(asksIn(x)).size >= 5 && nested(m, n) && sameAsk(x, y);
}

type Compared = Pick<SweepItemCore, "label" | "question" | "printed" | "answer"> & { kind?: SweepItemCore["kind"] };

/** Two sweep items are the same question. A duplicate is annoying, a skipped question is a failing grade: in
 *  doubt they are two. The question's words and numbers decide, never the answer alone. (pure, symmetric) */
export function sameQuestion(a: Compared, b: Compared): boolean {
  if (boxOf(a.label) !== boxOf(b.label)) return false;
  const printed = a.printed !== false && b.printed !== false;
  if (!a.question || !b.question) return a.label === b.label;
  const x = clean(a.question), y = clean(b.question);
  const agree = sameAnswer(String(a.answer), String(b.answer));
  if (!agree && !sameAsk(x, y)) return false; // another thing asked, another answer
  const wx = wordsIn(x), wy = wordsIn(y);
  const c = compare(wx, wy);
  if ((isLetter(String(a.answer)) || isLetter(String(b.answer))) && c.both) return false;
  if (printed) {
    // the same number again is the same question, unless it is plainly another one (a new section starts at 1)
    if (a.label === b.label) return nested(numberSet(x), numberSet(y)) && c.overlap >= 0.3;
    // two different numbers: only a page that prints none would read like this
    return /^\d+$/.test(a.label) && /^\d+$/.test(b.label) && a.kind === "none" && b.kind === "none" && twin(x, y, agree);
  }
  if (twin(x, y, agree)) return true;
  const inOrder = numbersIn(x), otherOrder = numbersIn(y);
  const m = numberSet(x), n = numberSet(y);
  if (m.size !== n.size || !nested(m, n)) {
    // only a number lost off a cut-off end still counts
    const [few, many] = inOrder.length < otherOrder.length ? [inOrder, otherOrder] : [otherOrder, inOrder];
    return agree && cutOff(x, y) && few.every((v, i) => many[i] === v);
  }
  if ([...c.onlyA, ...c.onlyB].some((w) => TURNS.has(w))) return false;
  const fewest = Math.min(wx.size, wy.size);
  if (!agree) {
    if (c.both || opsIn(x) !== opsIn(y) || inOrder.join() !== otherOrder.join()) return false;
    // the very same short words with no numbers ("find the area of the shaded part", two figures)
    if (!m.size && !c.onlyA.length && !c.onlyB.length && fewest < 10) return false;
  } else if (!c.both && m.size && fewest >= 6) return true; // words only went missing (a dropped opening)
  if (c.both && fewest < 10) return false; // too short to let a different word slide
  if (ended(x) && ended(y)) {
    const ask = compare(wordsIn(askIn(x)), wordsIn(askIn(y)));
    if (ask.both && ask.overlap < 0.7) return false; // same story, a different thing asked
  }
  return c.overlap >= 0.7;
}

/** A long question keeps its start and its end: what is asked (and its numbers) usually comes last. (pure) */
export function clipQuestion(q: unknown, max: number): string {
  const s = String(q ?? "").replace(/\s+/g, " ").trim();
  // whole words only: half a number would read as a different one
  return s.length <= max ? s : `${s.slice(0, 80).replace(/\s\S*$/, "")} ... ${s.slice(85 - max).replace(/^\S*\s/, "")}`;
}

export async function sweepCore<T extends SweepItemCore>(dIn: SweepDeps<T>, optIn: { fill: boolean; maxPages?: number; start?: "here" | "top"; noScroll?: boolean; range?: SweepRange | null }): Promise<SweepOutcome> {
  const opt = { ...optIn };
  const max = opt.maxPages ?? 30;
  const range = opt.range ?? null;
  // never change the caller's deps; a picked area is a fixed spot on the screen: scrolling would slide other content into it
  const d: SweepDeps<T> = opt.noScroll ? { ...dIn, scroll: async () => false, up: async () => false, top: async () => {} } : { ...dIn };
  // a range keeps its numbers (and unnumbered fields like Name); numbers outside it are dropped
  const inRange = (it: T) => !range || isNaN(labelNum(it.label)) || (labelNum(it.label) >= range.from && labelNum(it.label) <= range.to);
  const plan0 = dIn.plan;
  let pastRange = false;
  let readOnly = false;
  let unchecked = false; // a read-back of the page failed (RC4)

  const results: SweepResult[] = [];
  const seen = new Set<string>();
  const printedSeen = new Set<string>(); // only numbers the page prints can leave a gap
  const missed: string[] = [];
  /** Numbers Milo gave out itself to a question the page does number. */
  const ours = new Set<string>();
  /** Every question met so far: the item as first seen, and the number it goes by from then on. */
  const known: { item: T; label: string }[] = [];
  const nextNum = (also: T[]) => Math.max(0, ...[...known.map((k) => k.label), ...also.filter((it) => it.printed !== false).map((it) => it.label)].map((l) => labelNum(l) || 0)) + 1;
  const freeLabel = (label: string, num: number) => (isNaN(labelNum(label)) ? `${label} ${num}` : `${num}${label.match(/^\D*\d+(.*)$/)?.[1] ?? ""}`);
  /** The page prints this number: a made-up one holding it moves to a free one, everywhere it was noted. */
  const makeRoom = (label: string, items: T[]) => {
    const k = known.find((x) => x.label === label && (x.item.printed === false || x.label !== x.item.label));
    if (!k) return;
    const to = freeLabel(label, nextNum(items));
    k.label = to;
    for (const r of results) if (r.label === label) r.label = to;
    if (seen.delete(label)) seen.add(to);
    const i = missed.indexOf(label);
    if (i >= 0) missed[i] = to;
    printedSeen.delete(label);
    ours.delete(label);
    if (k.item.printed !== false) ours.add(to);
  };
  /** Give each item of a plan its lasting number (a copy when it changes; the caller's items are left alone). */
  const named = (items: T[]): T[] => {
    const claimed = new Set<number>(); // two items of one look are two boxes, even with the same words
    const fresh: { raw: T; at: number }[] = [];
    const where = items.map((it) => {
      let at = -1;
      let best = -1;
      known.forEach((k, i) => {
        if (claimed.has(i) || !sameQuestion(it, k.item)) return;
        const score = (k.item.label === it.label ? 2 : 0) + (k.item.answer === it.answer ? 1 : 0);
        if (score > best) (at = i), (best = score);
      });
      // listed twice in one look
      if (at < 0) at = known.findIndex((k, i) => claimed.has(i) && k.item.label === it.label && (!it.question || sameAnswer(String(it.answer), String(k.item.answer))) && sameQuestion(it, k.item));
      if (at < 0) {
        if (it.printed !== false) makeRoom(it.label, items);
        let label = it.label;
        const num = labelNum(it.label);
        // a range counts made-up numbers itself, in reading order, never by the AI's
        if (known.some((k) => k.label === it.label) || (range && it.printed === false && !isNaN(num))) {
          // the other boxes of this same question ("2 top", "2 bottom") share its number
          const twinBox = fresh.find((f) => !!it.question && f.raw.question === it.question && labelNum(f.raw.label) === num && f.raw.label !== it.label);
          label = freeLabel(it.label, twinBox ? labelNum(known[twinBox.at].label) : nextNum(items));
          if (it.printed !== false) ours.add(label);
        }
        at = known.push({ item: it, label }) - 1;
        fresh.push({ raw: it, at });
      }
      claimed.add(at);
      return at;
    });
    // read the numbers last: a later item of this look may have moved an earlier one
    return items.map((it, i) => (known[where[i]].label === it.label ? it : { ...it, label: known[where[i]].label }));
  };
  type Plan = Awaited<ReturnType<SweepDeps<T>["plan"]>>;
  /** `below`: made-up numbers that haven't reached the range yet, so keep reading down */
  const sorted = (p: Plan): Plan & { below?: boolean } => {
    if (!p.ok) return p;
    const items = named(p.items);
    if (!range) return { ...p, items };
    if (items.some((it) => labelNum(it.label) > range.to)) pastRange = true;
    return { ...p, items: items.filter(inRange), below: items.some((it) => it.printed === false && labelNum(it.label) < range.from) };
  };
  d.plan = async (skip, answered) => sorted(await plan0(skip, answered));

  /** Where the set starts: the student's place, moved up only as far as the first question they want (never
   *  the top of a long doc, whose notes may have their own "1."s). Without a way up, the top.
   *  Returns the look that still shows the screen as it is now, so it isn't paid for twice. */
  const first = range?.from ?? 1;
  const printedNums = (items: T[]) => items.filter((it) => it.printed !== false).map((it) => labelNum(it.label)).filter((n) => !isNaN(n));
  const atStart = (items: T[]) => {
    const ns = printedNums(items);
    return !ns.length || Math.min(...ns) <= first;
  };
  const seekStart = async (): Promise<Plan | null> => {
    if (opt.noScroll) return null;
    const here = await plan0([]);
    // a range over questions with no numbers: "the first two" can only be counted from the top
    if (range && here.ok && !printedNums(here.items).length && here.items.some((it) => it.printed === false)) {
      let moved = false;
      for (let i = 0; d.up && i < 10; i++) {
        if (!(await d.up())) return moved ? null : here;
        moved = true;
      }
      await d.top();
      return null;
    }
    if (here.ok && here.items.length && atStart(here.items)) return here;
    if (!here.ok || !here.items.length || !d.up) {
      await d.top();
      return null;
    }
    let last: Plan = here;
    for (let i = 0; i < 10; i++) {
      if (!(await d.up())) return last;
      last = await plan0([]);
      if (d.stopped() || !last.ok) return null;
      if (last.items.length && atStart(last.items)) return last;
    }
    return last;
  };
  const see = (it: T) => {
    seen.add(it.label);
    if (it.printed !== false && !ours.has(it.label)) printedSeen.add(it.label);
  };
  const record = (it: T, filled: boolean) => {
    const i = results.findIndex((r) => r.label === it.label);
    if (i >= 0) results[i] = { label: it.label, answer: it.answer, filled: filled || results[i].filled };
    else results.push({ label: it.label, answer: it.answer, filled });
  };
  const done = (label: string) => results.some((r) => r.label === label && (r.filled || !opt.fill));
  let stale = 0; // looks in a row with nothing new and nothing below
  let pagesTurned = 0; // a quiz with a Next button: earlier pages can't be re-checked from the top
  let turnedAt = 0; // where this page's questions start in `known`
  /** What the next look is told: printed numbers to skip, and number and words of each unnumbered one answered
   *  (never its words alone: several boxes can share them). */
  const toSkip = () => {
    // filling in after Next: the last page's numbers start over, and what is filled is plain to see
    const told = known.slice(opt.fill ? turnedAt : 0).filter((k) => done(k.label));
    return {
      skip: told.filter((k) => k.item.printed !== false).map((k) => k.item.label),
      answered: told.filter((k) => k.item.printed === false && k.item.question).map((k) => ({ label: k.label, question: k.item.question })),
    };
  };

  d.onPhase?.("reading");
  let ready: Plan | null = null;
  if (opt.start === "top") await d.top();
  else ready = await seekStart();
  pastRange = false;
  let checked = false; // the first screen with questions on it says whether the page takes typing
  let fromTop = opt.start === "top";
  for (let page = 0; page < max; page++) {
    const told = toSkip();
    let plan: Plan & { below?: boolean } = ready ? sorted(ready) : await d.plan(told.skip, told.answered);
    ready = null;
    if (d.stopped()) return { results, missed: [], stopped: true };
    if (!plan.ok) return { results, missed: [], error: plan.text };
    if (!plan.items.length && !plan.below && page === 0 && !fromTop && !opt.noScroll) {
      // nothing where they are: start from the top of the page instead
      fromTop = true;
      await d.top();
      pastRange = false;
      plan = await d.plan(told.skip, told.answered);
      if (d.stopped()) return { results, missed: [], stopped: true };
      if (!plan.ok) return { results, missed: [], error: plan.text };
    }
    if (!plan.items.length && !plan.below && page === 0) return { results, missed: [], empty: true };
    // nowhere to type on this page (a PDF, a doc in a viewer): show every answer instead of failing to fill
    const firstLook = !checked && plan.items.length > 0;
    if (firstLook) checked = true;
    if (firstLook && opt.fill && plan.items.filter((it) => it.kind === "none").length >= Math.ceil(plan.items.length * 0.7)) {
      readOnly = true;
      opt.fill = false;
      d.onReadOnly?.();
      d.log?.("sweep_read_only", { items: plan.items.length });
    }
    let tried = 0, took = 0;
    const fresh = plan.items.some((it) => !results.some((r) => r.label === it.label));
    for (const it of plan.items) {
      see(it);
      if (it.later) continue; // half hidden at the bottom: after the scroll
      if (!opt.fill && it.question && done(it.label)) continue; // only showing: already answered, seen again (filling never skips)
      if (d.stopped()) return { results, missed: [], stopped: true };
      const ok = await d.fill(it, plan.items);
      if (opt.fill && it.kind !== "none") (tried++, ok && took++);
      record(it, ok);
    }
    // typing went nowhere on the first screen (a viewer that only looks like it has blanks): show answers instead
    if (firstLook && opt.fill && tried >= 2 && !took) {
      readOnly = true;
      opt.fill = false;
      for (const r of results) r.filled = false;
      d.onReadOnly?.();
      d.log?.("sweep_read_only", { why: "nothing took", tried });
    }
    d.log?.("sweep_page", { page, items: plan.items.map((i) => i.label), later: plan.items.filter((i) => i.later).map((i) => i.label), next: !!plan.next });
    if (range && (pastRange || [...seen].some((l) => labelNum(l) >= range.to))) break; // got to the last one they asked for
    stale = fresh || plan.more ? 0 : stale + 1;
    if (!opt.fill && page > 0 && stale >= 2 && !plan.next) break; // only showing, and two looks in a row had nothing new
    if (await d.scroll(plan.area)) continue;
    // the end of this page. One question per page? Check this page took, then Next.
    if (!plan.next || !d.next) break;
    if (opt.fill) {
      const check = await d.plan([]);
      if (check.ok) {
        const blanks = check.items.filter((it) => !it.later && it.kind !== "none");
        for (const it of blanks) record(it, await d.fill(it, check.items));
        if (blanks.length) {
          const again = await d.plan([]);
          if (again.ok) {
            for (const it of again.items) {
              if (!it.later && blanks.some((b) => b.label === it.label) && !missed.includes(it.label)) missed.push(it.label);
            }
          } else {
            unchecked = true; // the re-read failed: never "filled" on faith
          }
        }
      } else unchecked = true; // couldn't read the page back: never "all filled" on faith
    }
    await d.next(plan.next);
    pagesTurned++;
    turnedAt = known.length;
  }

  if (opt.fill && !d.stopped() && !pagesTurned) {
    d.onPhase?.("checking");
    // back to where the set started (the top only when that's where it started)
    if (opt.start === "top") await d.top();
    else ready = await seekStart();
    for (let page = 0; page < max; page++) {
      const plan: Plan = ready ? sorted(ready) : await d.plan([]);
      ready = null;
      if (d.stopped()) break;
      if (!plan.ok) {
        unchecked = true; // the read-back failed: the answers may not have landed, so say so
        break;
      }
      const blanks = plan.items.filter((it) => !it.later && it.kind !== "none");
      d.log?.("sweep_verify", { page, blanks: blanks.map((b) => b.label) });
      for (const it of blanks) {
        see(it);
        if (d.stopped()) break;
        record(it, await d.fill(it, plan.items));
      }
      if (blanks.length) {
        const again = await d.plan([]);
        if (again.ok) {
          for (const it of again.items) {
            if (!it.later && blanks.some((b) => b.label === it.label) && !missed.includes(it.label)) missed.push(it.label);
          }
        } else {
          unchecked = true; // the re-read failed: never "filled" on faith
        }
      }
      if (!(await d.scroll(plan.area))) break;
    }
  }
  // numbered 1, 2, 4, 5: never saw 3 (scrolled past it). Say so rather than claim it's all done.
  // (it may already have been answered by the student, so it's "check it", not "couldn't fill it")
  const unseen: string[] = [];
  const numsOf = (labels: Set<string>) => [...labels].map((l) => l.match(/^(\d+)(?![\d.])/)?.[1]).filter(Boolean).map(Number);
  const nums = numsOf(printedSeen);
  if (opt.fill && nums.length >= 2) {
    const have = new Set(numsOf(seen));
    for (let k = Math.min(...nums); k < Math.max(...nums); k++)
      if (!have.has(k)) {
        unseen.push(String(k));
        d.log?.("sweep_gap", { label: k });
      }
  }
  if (opt.fill) {
    // seen but never filled (or filled and still blank on the second look)
    for (const label of seen) if (!results.some((r) => r.label === label && r.filled) && !missed.includes(label)) missed.push(label);
    for (const m of missed) {
      const r = results.find((x) => x.label === m);
      if (r) r.filled = false;
      else results.push({ label: m, answer: "", filled: false });
    }
  }
  // a range: any number in it never seen is said out loud, in every mode (never a silent gap)
  if (range && !d.stopped()) {
    const have = new Set([...seen].map(labelNum).filter((n) => !isNaN(n)));
    for (let k = range.from; k <= range.to; k++) if (!have.has(k) && !unseen.includes(String(k))) unseen.push(String(k));
  }
  return { results, missed, unseen, readOnly, ...(unchecked && opt.fill ? { unchecked: true } : {}) };
}

/** What Milo says at the end: only what's true. (pure) */
export function sweepSummary(o: SweepOutcome, fill: boolean): string {
  const n = o.results.length;
  const filled = o.results.filter((r) => r.filled).length;
  if (!n) return "I didn't find any questions I could answer on this page.";
  const nums = (xs: string[]) => (xs.length === 1 ? `number ${xs[0]}` : `numbers ${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const notFound = !fill && o.unseen?.length ? ` I couldn't find ${nums(o.unseen)} on the page.` : "";
  if (o.readOnly) return `This page can't be typed into, so ${n === 1 ? "the answer is" : n === 2 ? "both answers are" : `all ${n} answers are`} on the card.${notFound}`;
  if (!fill) return `Done. ${n} answer${n === 1 ? "" : "s"} on screen for you to type in.${notFound}`;
  const unseen = o.unseen?.length ? ` I never saw ${nums(o.unseen)}, so check ${o.unseen.length === 1 ? "it's" : "they're"} answered.` : "";
  const check = o.unchecked ? ` ${COULDNT.readBack}` : "";
  if (!o.missed.length) return unseen || check ? `Filled ${filled}.${unseen}${check}` : `Done. All ${filled} filled in. Give it a quick look before you submit.`;
  return `Filled ${filled} of ${n}. I couldn't fill ${nums(o.missed)}. Can you do ${o.missed.length === 1 ? "that one" : "those"}? The answers are on the card.${unseen}${check}`;
}
