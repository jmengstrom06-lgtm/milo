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

export type SweepItemCore = {
  label: string;
  answer: string;
  kind: "type" | "choose" | "select" | "none";
  later?: boolean;
};
export type SweepResult = { label: string; answer: string; filled: boolean };
export type SweepDeps<T extends SweepItemCore> = {
  plan: (skip: string[]) => Promise<{ ok: true; items: T[]; more: boolean; next?: unknown; area?: unknown } | { ok: false; text: string }>;
  /** click a page's Next / Continue button (one question per page quizzes). Never Submit. */
  next?: (at: unknown) => Promise<void>;
  /** put one answer in (or just show it); true = it went in */
  fill: (item: T, items: T[]) => Promise<boolean>;
  /** scroll down about half of what's scrolling (`area` = an embedded frame or panel, if the AI saw one); false = it didn't move (the end) */
  scroll: (area?: unknown) => Promise<boolean>;
  top: () => Promise<void>;
  stopped: () => boolean;
  log?: (ev: string, data: Record<string, unknown>) => void;
  onPhase?: (phase: "reading" | "checking") => void;
  /** the page has nowhere to type (all answers are shown instead) */
  onReadOnly?: () => void;
};
export type SweepOutcome = { results: SweepResult[]; missed: string[]; unseen?: string[]; empty?: boolean; error?: string; stopped?: boolean; readOnly?: boolean };
export type SweepRange = { from: number; to: number };

/** The question number at the start of a label: "3", "Q3", "3a", "2 top" -> 3. NaN for "Name". (pure) */
export const labelNum = (label: string) => Number((label.trim().match(/^(?:q|question|problem|#|no\.?)?\s*(\d+)/i) ?? [])[1] ?? NaN);

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const NUM = "(\\d{1,3}|(?:twenty|thirty|forty|fifty)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : w.split(/[\s-]+/).reduce((n, x) => n + (WORDS[x] ?? 0), 0));
/** "1 through 13", "questions four to nine", "1-10", "the first ten": which questions they want. (pure) */
export function wantedRange(text: string): SweepRange | null {
  const t = text.toLowerCase().replace(/[–—]/g, "-");
  const span = t.match(new RegExp(`\\b${NUM}\\s*(?:through|thru|to|-|until|till)\\s*${NUM}\\b`));
  if (span) {
    const a = toNum(span[1]), b = toNum(span[2]);
    if (a >= 1 && b >= a && b <= 300) return { from: a, to: b };
  }
  const first = t.match(new RegExp(`\\bfirst\\s+${NUM}\\b`));
  if (first) {
    const n = toNum(first[1]);
    if (n >= 1 && n <= 300) return { from: 1, to: n };
  }
  return null;
}

export async function sweepCore<T extends SweepItemCore>(dIn: SweepDeps<T>, optIn: { fill: boolean; maxPages?: number; start?: "here" | "top"; noScroll?: boolean; range?: SweepRange | null }): Promise<SweepOutcome> {
  const opt = { ...optIn };
  const max = opt.maxPages ?? 30;
  const range = opt.range ?? null;
  // a picked area is a fixed spot on the screen: scrolling would slide other content into it
  const d: SweepDeps<T> = opt.noScroll ? { ...dIn, scroll: async () => false, top: async () => {} } : dIn;
  const inRange = (it: T) => !range || (labelNum(it.label) >= range.from && labelNum(it.label) <= range.to);
  const plan0 = d.plan;
  let pastRange = false;
  let readOnly = false;
  d.plan = async (skip) => {
    const p = await plan0(skip);
    if (!p.ok || !range) return p;
    if (p.items.some((it) => labelNum(it.label) > range.to)) pastRange = true;
    return { ...p, items: p.items.filter(inRange) };
  };
  const results: SweepResult[] = [];
  const seen = new Set<string>();
  const record = (it: T, filled: boolean) => {
    const i = results.findIndex((r) => r.label === it.label);
    if (i >= 0) results[i] = { label: it.label, answer: it.answer, filled: filled || results[i].filled };
    else results.push({ label: it.label, answer: it.answer, filled });
  };
  const done = () => results.filter((r) => r.filled || !opt.fill).map((r) => r.label);

  const missed: string[] = [];
  let pagesTurned = 0; // a quiz with a Next button: earlier pages can't be re-checked from the top
  d.onPhase?.("reading");
  if (opt.start === "top") await d.top();
  let fromTop = opt.start === "top";
  for (let page = 0; page < max; page++) {
    let plan = await d.plan(done());
    if (d.stopped()) return { results, missed: [], stopped: true };
    if (!plan.ok) return { results, missed: [], error: plan.text };
    if (!plan.items.length && page === 0 && !fromTop && !opt.noScroll) {
      // nothing where they are: start from the top of the page instead
      fromTop = true;
      await d.top();
      plan = await d.plan(done());
      if (d.stopped()) return { results, missed: [], stopped: true };
      if (!plan.ok) return { results, missed: [], error: plan.text };
    }
    if (!plan.items.length && page === 0) return { results, missed: [], empty: true };
    // nowhere to type on this page (a PDF, a doc in a viewer): show every answer instead of failing to fill
    if (page === 0 && opt.fill && plan.items.every((it) => it.kind === "none")) {
      readOnly = true;
      opt.fill = false;
      d.onReadOnly?.();
      d.log?.("sweep_read_only", { items: plan.items.length });
    }
    for (const it of plan.items) {
      seen.add(it.label);
      if (it.later) continue; // half hidden at the bottom: after the scroll
      if (d.stopped()) return { results, missed: [], stopped: true };
      record(it, await d.fill(it, plan.items));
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
          if (again.ok) for (const it of again.items) if (!it.later && blanks.some((b) => b.label === it.label) && !missed.includes(it.label)) missed.push(it.label);
        }
      }
    }
    await d.next(plan.next);
    pagesTurned++;
  }

  if (opt.fill && !d.stopped() && !pagesTurned) {
    d.onPhase?.("checking");
    await d.top();
    for (let page = 0; page < max; page++) {
      const plan = await d.plan([]);
      if (d.stopped() || !plan.ok) break;
      const blanks = plan.items.filter((it) => !it.later && it.kind !== "none");
      d.log?.("sweep_verify", { page, blanks: blanks.map((b) => b.label) });
      for (const it of blanks) {
        seen.add(it.label);
        if (d.stopped()) break;
        record(it, await d.fill(it, plan.items));
      }
      if (blanks.length) {
        const again = await d.plan([]);
        if (again.ok) for (const it of again.items) if (!it.later && blanks.some((b) => b.label === it.label) && !missed.includes(it.label)) missed.push(it.label);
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
  return { results, missed, unseen, readOnly };
}

/** What Milo says at the end: only what's true. (pure) */
export function sweepSummary(o: SweepOutcome, fill: boolean): string {
  const n = o.results.length;
  const filled = o.results.filter((r) => r.filled).length;
  if (!n) return "I didn't find any questions I could answer on this page.";
  if (o.readOnly) return `This page can't be typed into, so all ${n} answer${n === 1 ? " is" : "s are"} on the card.`;
  if (!fill) return `Done. ${n} answer${n === 1 ? "" : "s"} on screen for you to type in.`;
  const nums = (xs: string[]) => (xs.length === 1 ? `number ${xs[0]}` : `numbers ${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const unseen = o.unseen?.length ? ` I never saw ${nums(o.unseen)}, so check ${o.unseen.length === 1 ? "it's" : "they're"} answered.` : "";
  if (!o.missed.length) return unseen ? `Filled ${filled}.${unseen}` : `Done. All ${filled} filled in. Give it a quick look before you submit.`;
  return `Filled ${filled} of ${n}. I couldn't fill ${nums(o.missed)}. Can you do ${o.missed.length === 1 ? "that one" : "those"}? The answers are on the card.${unseen}`;
}
