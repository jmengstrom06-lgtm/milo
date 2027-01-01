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
//
// Only showing answers (asked to, or nowhere to type): a question is known by its PLACE on the page (samePlace.ts),
// never by its label, so scrolling can't count it twice and another question can't take its line on the card.

import { COULD_NOT, honest } from "./noAnswer";
import { COULDNT } from "./verify";

export type SweepItemCore = {
  label: string;
  answer: string;
  /** how he got it */
  work?: string;
  kind: "type" | "choose" | "select" | "none";
  later?: boolean;
  /** which spot of the page it is (samePlace.ts); absent = known by its label only */
  place?: number;
  /** more of it shows than the last time (it was cut off) */
  fuller?: boolean;
  /** its number is printed on the page (false = the AI numbered it) */
  printed?: boolean;
};
export type SweepResult = { label: string; answer: string; filled: boolean };
/** What the AI read on one screen. `look`: the number of its picture. */
export type SweepReading<T> = { ok: true; /** no room this month to go on: these questions still go in, then he stops and says this */ short?: string; items: T[]; more: boolean; next?: unknown; area?: unknown; look?: number };
export type SweepDeps<T extends SweepItemCore> = {
  plan: (skip: string[]) => Promise<SweepReading<T> | { ok: false; text: string }>;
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
  /** showing answers: from the first reading on, the fast loop takes over (readThrough.ts). Absent = this loop does it. */
  through?: (first: { look: number; read: SweepReading<T> }, o: { fromTop: boolean }) => Promise<SweepOutcome>;
};
export type SweepOutcome = { /** he stopped after what he had: not enough left this month for the rest */ short?: string; results: SweepResult[]; missed: string[]; unseen?: string[]; empty?: boolean; error?: string; stopped?: boolean; readOnly?: boolean; /** The read-back that checks the answers landed couldn't run (RC4). */ unchecked?: boolean; /** showing: labels after which a part of the page could not be read */ unread?: string[]; /** showing: the question he started at, when there may be more above it */ from?: string; /** showing: there is more, but no scroll moved the page */ stuck?: boolean; /** showing: many of the questions do have somewhere to type */ boxes?: boolean; /** showing: every answer is on the card */ onCard?: boolean; /** it failed, and was given back: the line that says so */ back?: string; /** the whole homework was listed first (homeworkRun.ts): these need a file he could not get, these he could not work out */ whole?: { need: string[]; failed: string[]; /** only these were asked for */ some?: { left: number; told: string } } };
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

export async function sweepCore<T extends SweepItemCore>(dIn: SweepDeps<T>, optIn: { fill: boolean; maxPages?: number; start?: "here" | "top"; noScroll?: boolean; range?: SweepRange | null }): Promise<SweepOutcome> {
  const opt = { ...optIn };
  const max = opt.maxPages ?? 30;
  const range = opt.range ?? null;
  // never change the caller's deps; a picked area is a fixed spot on the screen: scrolling would slide other content into it
  const d: SweepDeps<T> = opt.noScroll ? { ...dIn, scroll: async () => false, up: async () => false, top: async () => {} } : { ...dIn };
  // a range keeps its numbers (and unnumbered fields like Name); numbers outside it are dropped
  const inRange = (it: T) => !range || isNaN(labelNum(it.label)) || (labelNum(it.label) >= range.from && labelNum(it.label) <= range.to);
  let placed = false; // questions carry their place
  const plan0: typeof dIn.plan = async (skip) => {
    const read = await dIn.plan(skip), p = read.ok ? { ...read, items: read.items.map(honest) } : read;
    if (p.ok && p.items.some((it) => it.place !== undefined)) placed = true;
    return p;
  };
  let pastRange = false;
  let readOnly = false;
  let unchecked = false; // a read-back of the page failed (RC4)
  type Plan = Awaited<ReturnType<typeof dIn.plan>>;
  const ranged = (p: Plan): Plan => {
    if (!p.ok || !range) return p;
    if (p.items.some((it) => labelNum(it.label) > range.to)) pastRange = true;
    return { ...p, items: p.items.filter(inRange) };
  };
  d.plan = async (skip) => ranged(await plan0(skip));
  /** Nothing to type: what he could not work out never goes into a box. */
  const never = (it: T) => opt.fill && it.answer === COULD_NOT;
  d.fill = async (it, items) => !never(it) && dIn.fill(it, items);
  const addOpen = () => {
    for (const r of results) if (r.answer === COULD_NOT && !r.filled && !missed.includes(r.label)) missed.push(r.label);
  };
  /** Where the set starts: the student's place, moved up only as far as the first question they want (never
   *  the top of a long doc, whose notes may have their own "1."s). Without a way up, the top.
   *  Returns the reading when nothing was tried after it: page 0 is not read twice. (After any scroll it is read again:
   *  "it did not move" is only a rough look, and an old reading types into the wrong boxes.) */
  const first = range?.from ?? 1;
  const atStart = (items: T[]) => {
    const ns = items.map((it) => labelNum(it.label)).filter((n) => !isNaN(n));
    return !ns.length || Math.min(...ns) <= first;
  };
  /** Nowhere to type on this screen (a PDF, a doc in a viewer): the answers are shown. */
  const nowhere = (items: T[]) => items.filter((it) => it.kind === "none").length >= Math.ceil(items.length * 0.7);
  const goReadOnly = (data: Record<string, unknown>) => {
    readOnly = true;
    opt.fill = false;
    d.onReadOnly?.();
    d.log?.("sweep_read_only", data);
  };
  /** Showing answers: the fast loop takes it from this reading on. null = it is not for that one. */
  const through = async (p: Plan, fromTop: boolean): Promise<SweepOutcome | null> => {
    if (!d.through || !p.ok || !p.items.length || d.stopped()) return null;
    if (opt.fill) {
      if (!nowhere(p.items)) return null;
      goReadOnly({ items: p.items.length });
    }
    const { boxes, ...out } = await d.through({ look: p.look ?? 0, read: p }, { fromTop });
    return { ...out, readOnly: readOnly && !boxes, onCard: true };
  };
  let done0: SweepOutcome | null = null; // the fast loop did it all
  let opening = true; // nothing was filled in yet
  const seekStart = async (): Promise<Plan | null> => {
    if (opt.noScroll) return null;
    const here = await plan0([]);
    if (here.ok && here.short && here.items.length) return here; // (these go in, wherever the set starts)
    if (opening && (done0 = await through(here, false))) return null;
    if (here.ok && here.items.length && atStart(here.items)) return here;
    if (d.stopped()) return null;
    if (!here.ok || !here.items.length || !d.up) return await d.top(), null;
    for (let i = 0; i < 10; i++) {
      if (!(await d.up())) return null;
      const p = await plan0([]);
      if (d.stopped() || !p.ok || (p.items.length && atStart(p.items))) return null;
    }
    return null;
  };
  const results: SweepResult[] = [];
  const seen = new Set<string>();
  const record = (it: T, filled: boolean) => {
    const i = results.findIndex((r) => r.label === it.label), answer = it.answer === COULD_NOT ? results[i]?.answer ?? COULD_NOT : it.answer;
    if (i >= 0) results[i] = { label: it.label, answer, filled: filled || results[i].filled };
    else results.push({ label: it.label, answer, filled });
  };
  /** showing answers, and questions are known by their place */
  const byPlace = () => !opt.fill && placed;
  // (by place, the AI is never told to leave something out: its labels may mean another question by now)
  const done = () => (byPlace() ? [] : results.filter((r) => r.filled || !opt.fill).map((r) => r.label));
  const at = new Map<number, SweepResult>(); // the line on the card of each place
  /** A label no other place has: the next number for a question the page doesn't number, else "5 (2)". */
  const freeLabel = (it: T, items: T[]): string => {
    const taken = (l: string) => results.some((r) => r.label === l);
    if (!taken(it.label)) return it.label;
    if (it.printed === false) {
      const printed = items.filter((x) => x.printed !== false).map((x) => x.label);
      return String(Math.max(0, ...[...results.map((r) => r.label), ...printed].map(labelNum).filter((n) => !isNaN(n))) + 1);
    }
    let n = 2;
    while (taken(`${it.label} (${n})`)) n++;
    return `${it.label} (${n})`;
  };
  const recordPlace = (it: T, filled: boolean) => {
    const r = { label: it.label, answer: it.answer, filled };
    results.push(r);
    if (it.place !== undefined) at.set(it.place, r);
  };

  const missed: string[] = [];
  let none = 0; // screens in a row without a question
  let pagesTurned = 0; // a quiz with a Next button: earlier pages can't be re-checked from the top
  d.onPhase?.("reading");
  let ready: Plan | null = null; // page 0, already read
  if (opt.start === "top") await d.top();
  else ready = await seekStart();
  if (done0) return done0;
  if (d.stopped()) return { results, missed: [], stopped: true };
  opening = false;
  pastRange = false;
  let fromTop = opt.start === "top";
  for (let page = 0; page < max; page++) {
    let plan = page === 0 && ready ? ranged(ready) : await d.plan(done());
    if (d.stopped()) return { results, missed: [], stopped: true };
    if (!plan.ok) return { results, missed: [], error: plan.text };
    if (!plan.items.length && page === 0 && !fromTop && !opt.noScroll) {
      // nothing where they are: start from the top of the page instead
      fromTop = true;
      await d.top();
      pastRange = false;
      plan = await d.plan(done());
      if (d.stopped()) return { results, missed: [], stopped: true };
      if (!plan.ok) return { results, missed: [], error: plan.text };
    }
    if (!plan.items.length && page === 0) return { results, missed: [], empty: true };
    const fast = page === 0 ? await through(plan, fromTop) : null;
    if (fast) return fast;
    // nowhere to type on this page: show every answer instead of failing to fill
    if (page === 0 && opt.fill && nowhere(plan.items)) goReadOnly({ items: plan.items.length });
    let tried = 0, took = 0;
    const onCard = (it: T) => (byPlace() && it.place !== undefined ? at.get(it.place) : undefined);
    // a question already on the card keeps its label there, before anything on this screen is shown
    for (const it of plan.items) it.label = onCard(it)?.label ?? it.label;
    for (const it of plan.items) {
      const known = onCard(it);
      if (known && (it.later || !it.fuller)) continue;
      if (byPlace() && !known && !it.later) it.label = freeLabel(it, plan.items);
      seen.add(it.label);
      if (it.later) continue; // half hidden at the bottom: after the scroll
      if (d.stopped()) return { results, missed: [], stopped: true };
      const ok = await d.fill(it, plan.items);
      if (opt.fill && it.kind !== "none" && !never(it)) (tried++, ok && took++);
      if (known) Object.assign(known, { answer: it.answer, filled: ok || known.filled }); // it was cut off when he first read it
      else if (byPlace()) recordPlace(it, ok);
      else record(it, ok);
    }
    // typing went nowhere on the first screen (a viewer that only looks like it has blanks): show answers instead
    if (page === 0 && opt.fill && tried >= 2 && !took) {
      for (const r of results) r.filled = false;
      if (placed) {
        // from here on they are known by their place: page 0 goes on the card again that way
        results.length = 0;
        for (const it of plan.items) if (!it.later) (it.label = freeLabel(it, plan.items)), recordPlace(it, false);
      }
      goReadOnly({ why: "nothing took", tried });
    }
    d.log?.("sweep_page", { page, items: plan.items.map((i) => i.label), later: plan.items.filter((i) => i.later).map((i) => i.label), next: !!plan.next });
    // showing, and 6 screens in a row without a question: done, whatever the pictures say about the page's end
    none = plan.items.length ? 0 : none + 1;
    if (!opt.fill && results.length && none >= 6) break;
    if (plan.short) {
      // Nothing further down. What he typed is read back once, as ever
      const check = opt.fill && tried ? await d.plan([]) : null;
      if (d.stopped()) return { results, missed: [], stopped: true };
      if (check?.ok) for (const it of check.items) if (!it.later && it.kind !== "none" && seen.has(it.label)) (results.find((r) => r.label === it.label) ?? { filled: false }).filled = false, missed.push(it.label);
      addOpen();
      return { results, missed, readOnly, short: plan.short, ...(check && !check.ok ? { unchecked: true } : {}) };
    }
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
    else await seekStart();
    for (let page = 0; page < max; page++) {
      const plan = await d.plan([]);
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
  addOpen();
  return { results, missed, unseen, readOnly, ...(unchecked && opt.fill ? { unchecked: true } : {}) };
}

const FEW = `(?:(?:doing|do|answer|fill in|the|out|problems?|questions?|numbers?|q|#)\\s*)*(${NUM.replace("(", "(?:")}(?:\\s*(?:,\\s*and|,|and|or|&|-|to|through|thru)\\s*(?:(?:problems?|questions?|numbers?|#)\\s*)?${NUM.replace("(", "(?:")})*)\\b(?!\\s*(?:pages?|minutes?|mins?|hours?|times?|points?|sentences?|words?|%))`;
const numbersIn = (list: string) => {
  const out = new Set<number>();
  let last = NaN, to = false;
  for (const m of list.matchAll(new RegExp(`(-|\\b(?:to|through|thru)\\b)|${NUM}`, "g"))) {
    if (m[1]) { to = true; continue; }
    const n = toNum(m[2]);
    for (let k = to && n - last <= 300 ? last : n; k <= n; k++) out.add(k);
    (last = n), (to = false);
  }
  return out;
};
/** Which numbers he said to leave: "skip 3 and 5" those, "only 2 and 14" all others. null = he named none. (pure) */
export function toldToLeave(said: string): ((n: number) => boolean) | null {
  const t = said.toLowerCase().replace(/[–—]/g, "-").replace(/[’‘]/g, "'");
  const skip = [...t.matchAll(new RegExp(`\\b(?:skip(?:ping)?|except(?: for)?|besides|without|leave|leaving|not|don't)\\s+${FEW}`, "g"))], only = [...t.matchAll(new RegExp(`\\b(?:only|just)\\s+${FEW}`, "g"))];
  for (let i = skip.length - 1; i >= 0; i--) if (/\b(?:don't|do not|never|not)\s+(?:\w+\s+)?$/.test(t.slice(0, skip[i].index))) skip.splice(i, 1); // ("don't skip 5")
  if (!skip.length && !only.length) return null;
  const no = new Set(skip.flatMap((m) => [...numbersIn(m[1])])), yes = new Set(only.flatMap((m) => [...numbersIn(m[1])]));
  return (n) => no.has(n) || (yes.size > 0 && !yes.has(n));
}
/** He named some of the questions, or some to leave out ("only 2 and 14", "skip the last one", "only part b"). (pure) */
export const namesSome = (said: string) => !!toldToLeave(said) || /\b(?:only|just|skip(?:ping)?|except(?: for)?|but not|leave out|don'?t do|not)\s+(?:do(?:ing)?\s+)?(?:the\s+)?(?:first|second|third|last|odd|even|parts?\s+[a-h]\b)(?!\s+pages?)/i.test(said);
/** What Milo says at the end: only what's true. `said` = what he was asked: a gap he was told to leave is not "never seen". (pure) */
export function sweepSummary(o: SweepOutcome, fill: boolean, said = ""): string {
  const n = o.results.length;
  if (o.short && !n) return o.short;
  if (o.short) {
    const { short, ...rest } = o, said1 = sweepSummary({ ...rest, unseen: [] }, fill, said).replace(/^Done\. /, "").replace(/^All (\d+) filled in\. Give it a quick look before you submit\.$/, "I filled in $1.");
    return `${said1} ${short}`;
  }
  const filled = o.results.filter((r) => r.filled).length;
  if (!n) return "I didn't find any questions I could answer on this page.";
  const nums = (xs: string[]) => (xs.length === 1 ? `number ${xs[0]}` : `numbers ${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const notFound = !fill && o.unseen?.length ? ` I couldn't find ${nums(o.unseen)} on the page.` : "";
  // a part he could not read is said plainly, with the question it comes after
  const gaps = (o.unread ?? []).map((l) => (l ? `after number ${l}` : "before the first one"));
  const notRead = !fill && gaps.length ? ` I couldn't read ${gaps.length === 1 ? "the part" : "the parts"} ${gaps.join(" and ")}, so check there.` : "";
  if (o.whole) {
    const { need, failed } = o.whole, open = need.length + failed.length, these = (xs: string[]) => (xs.length > 4 ? `${xs.length} of them` : xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
    const more = `${notFound}${o.stuck ? " I may not have seen the whole page, so check that nothing is left." : ""}`;
    const { some } = o.whole, rest = some?.left ? " I left out the rest, as you asked." : "";
    if (!open && some?.told) return `Done. ${some.told[0].toUpperCase()}${some.told.slice(1)} ${/ and |,/.test(some.told) ? "are" : "is"} answered on the card.${rest}${more}`;
    if (!open) return `Done. ${n === 1 ? "The one question is" : `All ${n} questions are`} answered on the card.${rest}${more}`;
    return `${some ? "You asked for" : "I found"} ${n} question${n === 1 ? "" : "s"}, and ${n - open} ${n - open === 1 ? "is" : "are"} answered on the card.${need.length ? ` ${these(need)} need${need.length === 1 ? "s" : ""} a file I couldn't get.` : ""}${failed.length ? ` I couldn't work out ${these(failed)}.` : ""}${rest}${more}`;
  }
  // what he could not work out is no answer, on the card or not
  const none = o.results.filter((r) => r.answer === COULD_NOT && !r.filled).map((r) => r.label), got = n - none.length;
  const shown = !fill || !!o.readOnly, notOut = shown && none.length ? ` I couldn't work out ${nums(none)}.` : "";
  const above = !fill && o.from ? ` I started at ${o.from}. There may be more above it.` : "";
  const only = !fill && o.stuck ? " I could only read what is on the screen. The page didn't move when I scrolled, so there may be more." : "";
  if (shown && !got) return `${notOut.trim()}${only}${above}${notFound}${notRead}`;
  if (o.readOnly) return `This page can't be typed into, so ${notOut ? (got === 1 ? "the 1 answer I have is" : `the ${got} answers I have are`) : n === 1 ? "the answer is" : n === 2 ? "both answers are" : `all ${n} answers are`} on the card.${notOut}${only}${above}${notFound}${notRead}`;
  if (!fill) return `${only ? "" : "Done. "}${got} answer${got === 1 ? "" : "s"} on ${o.onCard ? "the card" : "screen"} for you to type in.${notOut}${only}${above}${notFound}${notRead}`;
  // (only what he named himself was "left"; any other gap may be a real miss, and he says so)
  const leave = toldToLeave(said), left = (o.unseen ?? []).filter((l) => leave?.(labelNum(l))), gone = (o.unseen ?? []).filter((l) => !left.includes(l));
  const unseen = `${left.length ? (left.length > 4 ? " I left the others empty." : ` I left ${nums(left)} empty.`) : ""}${gone.length ? ` I never saw ${nums(gone)}, so check ${gone.length === 1 ? "it's" : "they're"} answered.` : ""}`;
  const check = o.unchecked ? ` ${COULDNT.readBack}` : "";
  if (!o.missed.length) return unseen || check ? `Filled ${filled}.${unseen}${check}` : `Done. All ${filled} filled in. Give it a quick look before you submit.`;
  const have = o.missed.filter((l) => !none.includes(l)).length; // (what he has no answer for is not "on the card")
  return `Filled ${filled} of ${n}. I couldn't fill ${nums(o.missed)}. Can you do ${o.missed.length === 1 ? "that one" : "those"}?${have ? ` The answers${have < o.missed.length ? " I have" : ""} are on the card.` : ""}${unseen}${check}`;
}
