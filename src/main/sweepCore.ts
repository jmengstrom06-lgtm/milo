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
  /** the question's own words: how it is known again when only showing */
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

// ---- only showing: is this strictly a question already shown? ------------------------------
// A duplicate is annoying, a skipped question is a failing grade (Dec 22): anything short of the very same is new.

const SPELLED: Record<string, string> = { "≤": "<=", "≥": ">=", "≠": "!=", "×": "*", "÷": "/", "−": "-", "–": "-", "²": "^2", "³": "^3" };
const clean = (t: string) =>
  t.toLowerCase().replace(/[≤≥≠×÷−–²³]/g, (c) => SPELLED[c]).replace(/\$/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/\bpercent\b/g, "%").replace(/\balso\b,?/g, "");
/** "p(100 < x < 160) = ?": the AI keeps it in one look and leaves it out of the next. */
const PROB = /\bp\s*\([^()]*\)(\s*=\s*\?)?/g;
const probsIn = (t: string) => (t.match(PROB) ?? []).join().replace(/\s|=\?/g, "").replace(/([<>])=/g, "$1");
const numbersIn = (t: string) => (t.match(/\d+(?:\.\d+)?|\.\d+/g) ?? []).join(" ");
const opsIn = (t: string) => (t.match(/<=|>=|!=|[+*/^=<>√%]|(?<=\s)-(?=\s)|(?<![a-z]{2})-(?![a-z]{2})/g) ?? []).join(" ");
const wordsIn = (t: string) => (t.match(/[a-z]+(?:'[a-z]+)?/g) ?? []).filter((w) => !["a", "an", "the", "of", "also"].includes(w)).sort();
const ASKS = /\?|\b(what|which|who|whom|how|why|when|where|find|solve|calculate|compute|determine|estimate|simplify|evaluate|explain|describe|identify|write|prove|choose|select)\b/;
/** The sentences that ask (none: the last one). */
const asksIn = (t: string) => {
  const s = t.split(/(?<=[.?!;])\s+/).filter((x) => x.trim());
  const q = s.filter((x) => ASKS.test(x));
  return (q.length ? q : s.slice(-1)).join(" ");
};
/** Every word of `few` is in `many`, repeats counted. */
function within(few: string[], many: string[]): boolean {
  const left = [...many];
  return few.every((w) => {
    const i = left.indexOf(w);
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  });
}
function sameText(a: string, b: string): boolean {
  const p = clean(a), q = clean(b);
  if (probsIn(p) && probsIn(q) && probsIn(p) !== probsIn(q)) return false; // "p(3)" and "p(4)"
  const x = p.replace(PROB, ""), y = q.replace(PROB, "");
  const [few, many] = [wordsIn(x), wordsIn(y)].sort((m, n) => m.length - n.length);
  if (new Set(few).size < 8 || !numbersIn(x) || numbersIn(x) !== numbersIn(y) || opsIn(x) !== opsIn(y)) return false;
  if (!within(few, many) || many.length - few.length > 0.15 * many.length) return false;
  const m = asksIn(x), n = asksIn(y);
  return wordsIn(m).join() === wordsIn(n).join() && numbersIn(m) === numbersIn(n) && opsIn(m) === opsIn(n);
}
function sameAnswer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => clean(s).trim().replace(/^(?:p\s*\([^()]*\)|[a-z])\s*=\s*/, "").replace(/\.$/, ""));
  // a choice letter, true / false, yes / no up front: exactly the same one
  const lead = (t: string) => t.match(/^\W*(true|false|yes|no|[a-e](?=\s*(?:[).:,]|$)))(?![a-z])/)?.[1];
  if (lead(x) !== lead(y)) return false;
  // in order, signed; a percent also stands for its fraction (24.17% = 0.2417)
  const values = (t: string) =>
    [...t.matchAll(/((?<![\da-z)]\s*)-)?(\d+(?:\.\d+)?|\.\d+)(\s*%)?/g)].map((m) => {
      const v = Number(m[2]) * (m[1] ? -1 : 1);
      return m[3] ? [v, v / 100] : [v];
    });
  const near = (m: number[], n: number[]) => m.some((u) => n.some((v) => Math.abs(u - v) <= 0.01 * Math.max(Math.abs(u), Math.abs(v))));
  const m = values(x), n = values(y);
  if (m.length !== n.length || !m.every((v, i) => near(v, n[i]))) return false;
  const expression = (t: string) => /[+\-*/^=<>√]|\d[a-z](?![a-z])/.test(t) && !/[a-z]{3}/.test(t.replace(/sqrt|sin|cos|tan|log/g, ""));
  const shape = (t: string) => t.replace(/\d+(?:\.\d+)?|\.\d+/g, "#").replace(/[\s%]/g, "");
  if (expression(x) || expression(y)) return shape(x) === shape(y);
  return !!m.length || x.replace(/[^a-z]/g, "") === y.replace(/[^a-z]/g, "");
}
/** What follows the number: "2 row1" and "2 row3" are two boxes, never one question. */
const boxOf = (label: string) => label.toLowerCase().trim().replace(/^\(?(?:q|question|problem|#|no\.?)?\s*\d+/, "").replace(/[\s.():_-]+/g, "");

/** Is this strictly the same question? Two different printed numbers never are. (pure, symmetric) */
export function sameQuestion(a: Omit<SweepItemCore, "kind">, b: Omit<SweepItemCore, "kind">): boolean {
  if (a.printed !== false && b.printed !== false) {
    if (a.label !== b.label) return false;
    if (!a.question && !b.question) return true; // no words to go by: the number decides
  } else if (boxOf(a.label) !== boxOf(b.label)) return false;
  return !!a.question && !!b.question && sameText(a.question, b.question) && sameAnswer(String(a.answer), String(b.answer));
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
  type Plan = Awaited<ReturnType<SweepDeps<T>["plan"]>>;
  const ranged = (p: Plan): Plan => {
    if (!p.ok || !range) return p;
    if (p.items.some((it) => labelNum(it.label) > range.to)) pastRange = true;
    return { ...p, items: p.items.filter(inRange) };
  };
  d.plan = async (skip, answered) => ranged(await plan0(skip, answered));
  /** Where the set starts: the student's place, moved up only as far as the first question they want (never
   *  the top of a long doc, whose notes may have their own "1."s). Without a way up, the top.
   *  Returns the look that still shows the screen as it is now, so it isn't paid for twice. */
  const first = range?.from ?? 1;
  const atStart = (items: T[]) => {
    const ns = items.map((it) => labelNum(it.label)).filter((n) => !isNaN(n));
    return !ns.length || Math.min(...ns) <= first;
  };
  const seekStart = async (): Promise<Plan | null> => {
    if (opt.noScroll) return null;
    let last = await plan0([]);
    if (last.ok && last.items.length && atStart(last.items)) return last;
    if (!last.ok || !last.items.length || !d.up) {
      await d.top();
      return null;
    }
    for (let i = 0; i < 10; i++) {
      if (!(await d.up())) return last;
      last = await plan0([]);
      if (d.stopped() || !last.ok) return null;
      if (last.items.length && atStart(last.items)) return last;
    }
    return last;
  };
  const results: SweepResult[] = [];
  const seen = new Set<string>();
  const record = (it: T, filled: boolean) => {
    const i = results.findIndex((r) => r.label === it.label);
    if (i >= 0) results[i] = { label: it.label, answer: it.answer, filled: filled || results[i].filled };
    else results.push({ label: it.label, answer: it.answer, filled });
  };
  const done = () => results.filter((r) => r.filled || !opt.fill).map((r) => r.label);

  // only showing: what has been shown, as the AI read it, and the number it goes by on the card
  const shown: { item: T; label: string }[] = [];
  /** The next look: fill mode skips what's filled; showing skips printed numbers and lists the unnumbered ones. */
  const look = () => {
    if (opt.fill) return d.plan(done());
    const skip = shown.filter((k) => k.item.printed !== false).map((k) => k.item.label);
    const answered = shown.filter((k) => k.item.printed === false && k.item.question).map((k) => ({ label: k.label, question: k.item.question }));
    return d.plan([...new Set(skip)], answered);
  };
  /** Each item of one look gets its number (a copy when it changes). `again` = strictly one shown before. */
  const name = (items: T[]) => {
    const claimed = new Set<object>(); // two items on one look are never the same
    return items.map((raw) => {
      if (raw.later) return { it: raw, again: false };
      let k = shown.find((x) => !claimed.has(x) && sameQuestion(raw, x.item));
      const again = !!k && !!raw.question && !!k.item.question;
      if (!k) {
        let label = raw.label;
        if (shown.some((x) => x.label === label)) {
          const n = Math.max(0, ...[...shown.map((x) => x.label), ...items.map((x) => x.label)].map((l) => labelNum(l) || 0)) + 1;
          label = isNaN(labelNum(label)) ? `${label} ${n}` : `${n}${label.match(/^\D*\d+(.*)$/)?.[1] ?? ""}`;
        }
        shown.push((k = { item: raw, label }));
      }
      claimed.add(k);
      return { it: k.label === raw.label ? raw : { ...raw, label: k.label }, again };
    });
  };

  const missed: string[] = [];
  let pagesTurned = 0; // a quiz with a Next button: earlier pages can't be re-checked from the top
  d.onPhase?.("reading");
  let ready: Plan | null = null;
  if (opt.start === "top") await d.top();
  else ready = await seekStart();
  pastRange = false;
  let fromTop = opt.start === "top";
  for (let page = 0; page < max; page++) {
    let plan = ready ? ranged(ready) : await look();
    ready = null;
    if (d.stopped()) return { results, missed: [], stopped: true };
    if (!plan.ok) return { results, missed: [], error: plan.text };
    if (!plan.items.length && page === 0 && !fromTop && !opt.noScroll) {
      // nothing where they are: start from the top of the page instead
      fromTop = true;
      await d.top();
      pastRange = false;
      plan = await look();
      if (d.stopped()) return { results, missed: [], stopped: true };
      if (!plan.ok) return { results, missed: [], error: plan.text };
    }
    if (!plan.items.length && page === 0) return { results, missed: [], empty: true };
    // nowhere to type on this page (a PDF, a doc in a viewer): show every answer instead of failing to fill
    if (page === 0 && opt.fill && plan.items.filter((it) => it.kind === "none").length >= Math.ceil(plan.items.length * 0.7)) {
      readOnly = true;
      opt.fill = false;
      d.onReadOnly?.();
      d.log?.("sweep_read_only", { items: plan.items.length });
    }
    let tried = 0, took = 0;
    const named = opt.fill ? plan.items.map((it) => ({ it, again: false })) : name(plan.items);
    const items = named.map((n) => n.it);
    for (const [i, { it, again }] of named.entries()) {
      seen.add(plan.items[i].label); // the AI's own number: ranges stop and count by it
      if (it.later) continue; // half hidden at the bottom: after the scroll
      if (again) continue; // only showing, and already shown
      if (d.stopped()) return { results, missed: [], stopped: true };
      const ok = await d.fill(it, items);
      if (opt.fill && it.kind !== "none") (tried++, ok && took++);
      record(it, ok);
    }
    // typing went nowhere on the first screen (a viewer that only looks like it has blanks): show answers instead
    if (page === 0 && opt.fill && tried >= 2 && !took) {
      readOnly = true;
      opt.fill = false;
      d.onReadOnly?.();
      d.log?.("sweep_read_only", { why: "nothing took", tried });
      // this screen now counts as shown: two questions under one number each get their own card
      const own = name(plan.items).map((n) => n.it);
      const renumbered = own.some((it, i) => it !== plan.items[i]);
      results.length = 0;
      for (const it of own) {
        if (it.later) continue;
        if (renumbered) await d.fill(it, own);
        record(it, false);
      }
    }
    d.log?.("sweep_page", { page, items: plan.items.map((i) => i.label), later: plan.items.filter((i) => i.later).map((i) => i.label), next: !!plan.next });
    if (range && (pastRange || [...seen].some((l) => labelNum(l) >= range.to))) break; // got to the last one they asked for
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
  }

  if (opt.fill && !d.stopped() && !pagesTurned) {
    d.onPhase?.("checking");
    // back to where the set started (the top only when that's where it started)
    if (opt.start === "top") await d.top();
    else ready = await seekStart();
    for (let page = 0; page < max; page++) {
      const plan: Plan = ready ? ranged(ready) : await d.plan([]);
      ready = null;
      if (d.stopped()) break;
      if (!plan.ok) {
        unchecked = true; // the read-back failed: the answers may not have landed, so say so
        break;
      }
      const blanks = plan.items.filter((it) => !it.later && it.kind !== "none");
      d.log?.("sweep_verify", { page, blanks: blanks.map((b) => b.label) });
      for (const it of blanks) {
        seen.add(it.label);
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
  const nums = [...seen].map((l) => l.match(/^(\d+)(?![\d.])/)?.[1]).filter(Boolean).map(Number);
  if (opt.fill && nums.length >= 2) {
    const have = new Set(nums);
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
