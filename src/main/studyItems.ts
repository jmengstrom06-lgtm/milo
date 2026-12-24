// Study sets made from a class's own files, where every question carries its receipt (the page it is from) and has been
// checked a second time before a student sees it. The rules that never bend: "from your class" only when the words stand
// on that page; nothing judged wrong is in the set; what could not be checked says so; and with the class's files off no
// word of them goes to the AI. Pure but for the calls handed in (classSet.ts wires the real ones).
import type { ApiErr, ApiOk } from "./brain";
import { coverage, UNIT } from "./classGuide";
import type { StudyItem, StudyMode, StudySet, StudyStep } from "./kit";
import { findPieces, terms, whereLabel, type ClassIndex, type Piece } from "./materialIndex";
import { isQuantitative, numbersWritten, type MathVerdict } from "./mathcheck";
import { placeOf, tidy, wordCount } from "./quoteMatch";
import { topicKey } from "./topicKey";

export type Mode = StudyMode;
/** `quote`: the page's own words, "" when no one sentence settles the question. `label`: where they are, as a student
 *  reads it. Both stay in a saved set. */
export type Receipt = { piece: string; quote: string; label: string };
/** math: the calculator got the same. source: a second reading of the page did. second: a second answer, with no page.
 *  none: the check could not run. */
export type Checked = "math" | "source" | "second" | "none";
/** `worked`: only in a learn set: this one is solved for the student, the others are his. */
export type ClassItem = StudyItem & { src: Receipt | null; checked: Checked; worked?: boolean };
export type ClassPoint = StudyStep & { src: Receipt | null; checked: Checked };
export type Material = { tag: string; piece: Piece; label: string };
export type SetTopic = { name: string; detail: string; pieces: string[] };
/** What the writer sends back. It is the AI's: any of it can be missing or of the wrong kind. */
type Said = { source?: string | null; quote?: string | null };
export type RawItem = Partial<Omit<StudyItem, "id">> & Said & { worked?: boolean };
export type RawSet = { title: string; subject: string; say?: string; lesson?: { points: (StudyStep & Said)[] } | null; items: RawItem[]; /** part of it never came */ short?: boolean };
export type Verdict = "same" | "different" | "unclear";
/** `topics`: as the writer reads them ("name: detail"); `skills`: their names. `lesson`, `worked`: in a learn set, is the
 *  mini-lesson, is the worked example still to be written? */
export type WriteAsk = { request: string; mode: Mode; count: number; topics: string[]; skills?: string[]; exam?: string; weak: string[]; material: Material[]; avoid: string[]; lesson?: boolean; worked?: boolean };
export type ReadRow = { n: number; answer: string; unclear?: boolean; /** does the quoted sentence itself settle it? */ quoted?: boolean };
export type ItemDeps = {
  /** `part`: may be given what is written so far, so its check can begin before the rest is there. */
  write: (q: WriteAsk, part?: (raw: RawSet) => void) => Promise<ApiOk<RawSet> | ApiErr>;
  /** Answers the questions WITHOUT being shown our answers. A lesson's points come as statements to judge. */
  read: (q: { items: { n: number; prompt: string; passage: string | null; quote?: string }[] }) => Promise<ApiOk<ReadRow[]> | ApiErr>;
  same: (q: { items: { n: number; prompt: string; ours: string; theirs: string; passage: string | null }[] }) => Promise<ApiOk<{ n: number; verdict: Verdict }[]> | ApiErr>;
  math: (problem: string, answer: string, steps: StudyStep[]) => Promise<MathVerdict>;
  /** The class's switch, asked again right before every call that carries class words. */
  allowed: () => boolean;
  log: (ev: string, data: Record<string, unknown>) => void;
  /** What he is doing, in words for the student. */
  step?: (line: string) => void;
  /** A practice set that can be opened already, and each time it grew after that. It never shrinks. */
  grown?: (set: ClassSet) => void;
  /** A lesson that can be opened already: its points and its worked example are checked. Its questions follow. Once. */
  taught?: (set: ClassSet) => void;
};
export type SetAsk = { ix: ClassIndex | null; request: string; mode: Mode; count: number; topics: SetTopic[]; exam?: string; weak: string[]; avoid?: string[] };
export type ClassSet = Omit<StudySet, "lesson" | "items"> & { lesson: { points: ClassPoint[] } | null; items: ClassItem[]; note: string; fromClass: boolean; topics: string[] };

export const FILES_OFF = "Class files are off for this class now.";
const NOT_SURE = "I couldn't make questions I'm sure of from that. Try a smaller topic.";
const FAILED = "I couldn't make that set just now. Try again.";

// ---------- which pages the writer gets ----------
const PIECES = 14;
const CHARS = 20_000;
/** The words that ask, not the ones asked about ("make me 5 hard practice problems on ..."). */
const ASKING =
  /\b(quiz(zes)?|tests?|drill|teach|help|show|give|make|create|write|build|want|need|try|let|start|practi[cs]e|study(ing)?|review|prep(are)?|learn|understand|go over|walk|step by step|flash ?cards?|cards?|problems?|questions?|examples?|worked|exams?|midterms?|finals?|mock|set|mix|more|another|some|few|easy|easier|simpler|hard|harder|tougher|like|class(es)?|course|slides?|lectures?|notes?|reading|pdf|file|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\b/gi;

/** Does the request name nothing it is about ("make me a practice test")? (pure) */
export const asksOnly = (request: string): boolean => !coverage(request) && !terms(request.replace(ASKING, " ")).some((w) => !/^\d+$/.test(w));

/** The pieces that are about these words, best first. Pages that only share a stray word with what was asked (`name`) are
 *  not about it: then there is no material, and the set says it is general. */
function about(ix: ClassIndex, words: string, keys: string[], name = words): Piece[] {
  const units = coverage(words)?.units ?? [];
  const rest = words.replace(UNIT, " ");
  const ask = [...new Set(terms(name.replace(UNIT, " ")))].filter((w) => !/^\d+$/.test(w));
  // "chapter 6" and nothing else: the files of chapter 6, in course order
  if (!ask.length) return units.length ? ix.files.filter((f) => keys.includes(f.key) && f.units.some((u) => units.includes(u))).flatMap((f) => f.pieces) : [];
  const hits = findPieces(ix, rest, { n: PIECES, files: keys, units });
  if (!hits.length) return [];
  const near = hits.filter((h) => h.score >= hits[0].score / 4).map((h) => h.piece);
  const files = new Map(ix.files.map((f) => [f.key, `${f.title} ${f.path}`]));
  const there = new Set(near.flatMap((p) => terms(`${files.get(p.file)} ${p.text}`)));
  return ask.filter((w) => there.has(w)).length >= Math.min(4, Math.ceil(ask.length * 0.4)) ? near : [];
}

/** The pieces, and which topic each was taken for (-1: the request itself). */
function choose(ix: ClassIndex, q: { request: string; topics: SetTopic[] }): { piece: Piece; topic: number }[] {
  // a syllabus is about the course, not about its subject
  const keys = ix.files.filter((f) => f.source !== "syllabus").map((f) => f.key);
  const all = new Map(ix.files.filter((f) => keys.includes(f.key)).flatMap((f) => f.pieces).map((p) => [p.id, p]));
  const rows = q.topics.length
    ? q.topics.map((t, topic) => ({ topic, row: [...t.pieces.map((id) => all.get(id)).filter((p): p is Piece => !!p), ...about(ix, `${t.name} ${t.detail}`, keys, t.name)] }))
    : [{ topic: -1, row: about(ix, q.request.replace(ASKING, " "), keys) }];
  const out: { piece: Piece; topic: number }[] = [];
  const seen = new Set<string>(); // by its words: the same slides are often there twice
  let chars = 0;
  for (let k = 0; out.length < PIECES && rows.some((r) => k < r.row.length); k++) {
    for (const { topic, row } of rows) {
      const piece = row[k];
      if (!piece || out.length >= PIECES || seen.has(piece.text) || chars + piece.text.length > CHARS) continue;
      seen.add(piece.text);
      chars += piece.text.length;
      out.push({ piece, topic });
    }
  }
  return out;
}
const tagged = (ix: ClassIndex, pieces: { piece: Piece }[]): Material[] => pieces.map(({ piece }, i) => ({ tag: `S${i + 1}`, piece, label: whereLabel(ix, piece.id) ?? "" }));

/** Does a name say what it is about, and not only where it is ("Chapter 8", "Unit 3")? (pure) */
export const saysSomething = (name: string): boolean => terms(name.replace(UNIT, " ").replace(ASKING, " ")).some((w) => !/^\d+$/.test(w));

/** The class's own pages for a set: each topic's pieces turn by turn, or what the request is about. [] when the files
 *  have nothing on it. (pure) */
export function pickMaterial(ix: ClassIndex, q: { request: string; topics: SetTopic[]; count: number }): Material[] {
  return tagged(ix, choose(ix, q));
}

// ---------- the receipt ----------
/** The page these words stand on, among the pages the writer was given: the one it named, else the one that really holds
 *  them. Null: nowhere, and then nothing may say "from your class". With the question and its answer: words that have
 *  nothing to do with either are not where it is from. (pure) */
export function receiptFor(ix: ClassIndex, material: Material[], said: Said & { prompt?: unknown; answer?: unknown }): Receipt | null {
  const quote = typeof said.quote === "string" ? said.quote.trim().replace(/^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/g, "") : "";
  const t = tidy(quote);
  if (t.length < 12 || t.length > 300 || wordCount(t) < 3 || t.includes("\ufffd")) return null;
  if (said.prompt || said.answer) {
    const about = new Set(terms(`${text(said.prompt)} ${text(said.answer)}`));
    if (!terms(quote).some((w) => about.has(w))) return null;
  }
  const named = material.filter((m) => m.tag === said.source);
  for (const m of [...named, ...material.filter((x) => x.tag !== said.source)]) {
    const at = placeOf(m.piece.text, quote);
    if (at) return { piece: m.piece.id, quote: m.piece.text.slice(at.from, at.to), label: whereLabel(ix, m.piece.id) ?? m.label };
  }
  return null;
}

// ---------- numbers and their units ----------
const ROUNDED = /\b(?:about|approx\w*|around|roughly|nearly|thousand|million|billion|trillion)\b|[≈~]|\\approx/i;
/** Words that make a number written without a sign a negative one. */
const DOWN = /\b(?:loss|lost|losing|decreas\w*|declin\w*|down|below|under|deficit|short\w*|less|lower\w*|drop\w*|fell|falls?|credit\w*|owed?|outflow|unfavorable|reduc\w*)\b/i;
const UNITS: [string, RegExp][] = [
  ["$", /\$\s*-?[\d.(]|\d[\d,.]*\s*(?:[a-z]+\s+)?dollars?\b/i],
  ["%", /\d\s*\\?%|\d\s*percent\b/i],
  ["cents", /\d\s*(?:cents?\b|¢)/i],
  ["mm", /\d\s*(?:mm|millimet\w+)\b/i], ["cm", /\d\s*(?:cm|centimet\w+)\b/i], ["m", /(?<!\$[\d.,]*)\d\s*(?:m|met(?:er|re)s?)\b/], ["km", /\d\s*(?:km|kilomet\w+)\b/i],
  ["in", /\d\s*inch(?:es)?\b/i], ["ft", /\d\s*(?:ft|feet|foot)\b/i], ["mi", /\d\s*(?:mi|miles?)\b/i],
  ["mg", /\d\s*(?:mg|milligrams?)\b/i], ["g", /\d\s*(?:g|grams?)\b/], ["kg", /\d\s*(?:kg|kilograms?|kilos?)\b/i], ["lb", /\d\s*(?:lbs?|pounds?)\b/i],
  ["ml", /\d\s*(?:ml|millilit\w+)\b/i], ["l", /\d\s*(?:L|lit(?:er|re)s?)\b/],
  ["ms", /\d\s*(?:ms|milliseconds?)\b/i], ["s", /\d(?:\s+s|\s*(?:sec|seconds?))\b/], ["min", /\d\s*(?:min|minutes?)\b/i], ["h", /\d\s*(?:h|hrs?|hours?)\b/i], ["days", /\d\s*days?\b/i], ["weeks", /\d\s*weeks?\b/i], ["months", /\d\s*months?\b/i], ["years", /\d\s*(?:years?|yrs?)\b/i],
  ["bits", /\d\s*(?:bits?|[KMGT]b|[kmg]bps|[KMG]bps)\b/], ["bytes", /\d\s*(?:bytes?|[KMGT]B)\b/],
];
const unitsIn = (s: string) => UNITS.filter(([, re]) => re.test(s)).map(([u]) => u);
/** 0.25 and 25%, $0.71 and 71 cents: the same amount in hundredths. */
const HUNDREDTHS: [string, string | null][] = [["%", null], ["cents", "$"]];
/** Clearly not the same kind of number: cm and m, $ and %. Only when both say what theirs is. */
function unitsClash(a: string, b: string): boolean {
  const [x, y] = [unitsIn(a), unitsIn(b)];
  if (!x.length || !y.length || x.some((u) => y.includes(u))) return false;
  return !HUNDREDTHS.some(([h, big]) => big && ((x.includes(h) && y.includes(big)) || (y.includes(h) && x.includes(big))));
}
type Num = { v: number; half: number };
/** The same number, as far as it is written out? `x`, `y`: the texts they stand in (their sign words and units). */
function equal(a: Num, x: string, b: Num, y: string): boolean {
  // "about 12 million" is any 11.5 to 12.5
  const loose = ROUNDED.test(x) || ROUNDED.test(y);
  const wide = (n: Num) => (loose && Number.isInteger(n.v) ? Math.max(n.half, 0.5 * 10 ** (/0*$/.exec(String(Math.abs(n.v)))?.[0].length ?? 0)) : n.half);
  /** The one written shorter is the other one rounded: 3 is 2.5 and 7.5 is not 7. */
  const near = (p: number, ph: number, q: number, qh: number) => {
    const [short, long, h] = ph > qh ? [p, q, ph] : [q, p, qh];
    const off = Math.abs(p - q);
    const slack = h * 1e-6;
    return off < h - slack || (off <= h + slack && Math.abs(short) >= Math.abs(long));
  };
  // "-500" is "a loss of 500", never "a profit of 500"
  const agree = (p: Num, q: Num) => near(p.v, wide(p), q.v, wide(q)) || (p.v < 0 !== q.v < 0 && DOWN.test(p.v < 0 ? y : x) && near(Math.abs(p.v), wide(p), Math.abs(q.v), wide(q)));
  if (agree(a, b)) return true;
  const [ux, uy] = [unitsIn(x), unitsIn(y)];
  const times = (n: Num): Num => ({ v: n.v * 100, half: n.half * 100 });
  return HUNDREDTHS.some(([h]) => (ux.includes(h) && !uy.includes(h) && agree(a, times(b))) || (uy.includes(h) && !ux.includes(h) && agree(times(a), b)));
}
/** Two answers that can't both be right, whatever a judge says: both give numbers and share none, or their units differ.
 *  (pure) */
export function numbersClash(ours: string, theirs: string): boolean {
  const [a, b] = [numbersWritten(ours), numbersWritten(theirs)];
  if (!a.length || !b.length) return false;
  return unitsClash(ours, theirs) || !a.some((x) => b.some((y) => equal(x, ours, y, theirs)));
}

/** Numbers that only point somewhere ("see step 3") and asides with words ("(from 3 x 4)") are no result. */
const bare = (s: string) => s.replace(/\b(?:step|part|problem|question|line|page|chapter|equation|eq\.?|table|figure)s?\s*#?\d+/gi, " ").replace(/\([^()]*[a-z]{2,}[^()]*\)/gi, " ");
const COMES_TO = /=|≈|\\approx|→|:|\b(?:is|are|equals?|gives?|get|totals?|comes to)\b/gi;
/** What a line comes to: the number after its last "=" (or "is"), else its last number. */
function resultOf(line: string): { n: Num; text: string } | null {
  const said = bare(line).split(COMES_TO);
  for (let i = said.length - 1; i > 0; i--) if (numbersWritten(said[i]).length) return { n: numbersWritten(said[i])[0], text: said[i] };
  const all = numbersWritten(said[0] ?? "");
  return all.length ? { n: all[all.length - 1], text: said[0] } : null;
}
/** Do the worked steps end on the answer they are shown with? Only a last step that comes to a number can disagree. (pure) */
export function stepsAgree(steps: StudyStep[], answer: string): boolean {
  const last = steps[steps.length - 1];
  const line = last ? last.write || last.say : "";
  const got = resultOf(line);
  if (!got) return true;
  // "x = 2 or x = -3" has two results; "$7.50 per unit" has one number and no "="
  const parts = bare(answer).split(/\bor\b|\band\b|;|,\s/i);
  const want = parts.flatMap((p) => {
    const r = p.search(COMES_TO) >= 0 ? resultOf(p) : null;
    return r ? [r] : numbersWritten(p).map((n) => ({ n, text: p }));
  });
  const sign = `${got.text} ${DOWN.exec(line)?.[0] ?? ""}`;
  return !want.length || want.some((w) => equal(got.n, sign, w.n, DOWN.test(answer) ? `${w.text} ${DOWN.exec(answer)![0]}` : w.text) && !unitsClash(got.text, w.text));
}

// ---------- the set ----------
/** The switch went off while the set was being made. */
const STOP = Symbol("files off");
const text = (x: unknown): string => (typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "");
const stepsOf = (x: unknown): StudyStep[] =>
  (Array.isArray(x) ? x : []).map((s) => ({ say: text((s as StudyStep | null)?.say), write: text((s as StudyStep | null)?.write) })).filter((s) => s.say || s.write);
const pointsOf = (x: unknown) => (Array.isArray(x) ? x : []).map((p) => ({ say: text(p?.say), write: text(p?.write), said: { source: p?.source, quote: p?.quote } as Said })).filter((p) => p.say || p.write);
/** Calculator checks at the same time. (Each one starts a sandbox of its own.) */
const MATHS = 6;
async function sideBySide<T>(xs: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  const left = [...xs];
  await Promise.all(Array.from({ length: Math.min(n, left.length) }, async () => {
    for (let x = left.shift(); x !== undefined; x = left.shift()) await f(x);
  }));
}

/** Ask about these numbers; those with no usable line are asked once more. No answer after that: not in the map. */
async function lines<T>(ns: number[], ask: (ns: number[]) => Promise<ApiOk<unknown> | ApiErr>, read: (row: Record<string, unknown>, before: T | undefined) => T | undefined): Promise<Map<number, T>> {
  const got = new Map<number, T>();
  for (let i = 0; i < 2; i++) {
    const left = ns.filter((n) => !got.has(n));
    if (!left.length) break;
    const r = await ask(left).catch((e) => {
      if (e === STOP) throw e;
      return null;
    });
    for (const row of r?.ok && Array.isArray(r.data) ? r.data : []) {
      const n = Number(row?.n);
      const v = left.includes(n) ? read(row, got.get(n)) : undefined;
      if (v !== undefined) got.set(n, v);
    }
  }
  return got;
}

type Draft = Omit<ClassItem, "checked">;
type Why = "empty" | "repeat" | "steps" | "math" | "unclear" | "different";
/** `lost` also counts what never came, or came twice from two writers: made up for in the second round, but not "didn't
 *  pass my check". */
type Lost = Partial<Record<Why | "short", number>>;

/** A point of a lesson as the reader gets it. */
const POINT = "Is this supported by the passage or plainly true? Answer supported, wrong or unclear.";
const pointText = (p: StudyStep) => [p.say, p.write].filter(Boolean).join("\n");

/** Checks a batch of items, and the points of a lesson in the same round. `out` gets the items that hold, each marked with
 *  how it was checked, in their order; with `early` those the calculator settled don't wait for the reader. */
async function check(
  drafts: Draft[],
  points: (StudyStep & { src: Receipt | null })[],
  passage: (src: Receipt | null) => string | null,
  d: ItemDeps,
  h: { go: () => void; drop: (why: Why) => void; early: boolean; out: (items: ClassItem[]) => void },
): Promise<ClassPoint[]> {
  const found = new Map<Draft, Checked | null>(); // null: dropped
  const drop = (x: Draft, why: Why) => (found.set(x, null), h.drop(why));
  const give = (xs: Draft[]) => h.out(xs.filter((x) => found.get(x) !== null).map((x) => ({ ...x, checked: found.get(x) ?? "none" })));

  const sums = drafts.filter((x) => isQuantitative(x.prompt, x.answer));
  for (const x of sums) if (!stepsAgree(x.steps, x.answer)) drop(x, "steps");
  await sideBySide(sums.filter((x) => !found.has(x)), MATHS, async (x) => {
    h.go();
    const v = await (async () => d.math(x.prompt, x.answer, x.steps))().catch(() => null);
    if (v?.status === "match") found.set(x, "math");
    else if (v?.status === "mismatch") drop(x, "math");
  });

  const rest = drafts.filter((x) => !found.has(x));
  const settled = drafts.filter((x) => found.get(x));
  const split = h.early && settled.length > 0 && rest.length > 0;
  if (split) give(settled);
  const item = (n: number) => rest[n - 1];
  const point = (n: number) => points[n - 1 - rest.length];
  const ask = (n: number) =>
    n <= rest.length
      ? { n, prompt: item(n).prompt, passage: passage(item(n).src), ...(item(n).src ? { quote: item(n).src!.quote } : {}) }
      : { n, prompt: `${POINT}\n${pointText(point(n))}`, passage: passage(point(n).src) };
  const said = await lines<{ answer: string; unclear: boolean; quoted: boolean }>(
    [...rest, ...points].map((_, i) => i + 1),
    async (ns) => (h.go(), d.read({ items: ns.map(ask) })),
    (row, before) => {
      const answer = text(row.answer);
      if (row.unclear !== true && !answer) return undefined;
      // two answers to one question that are not the same one: he doesn't know
      const unclear = row.unclear === true || !!before?.unclear || (!!before && tidy(before.answer) !== tidy(answer));
      return { answer, unclear, quoted: row.quoted !== false && before?.quoted !== false };
    },
  );
  for (const [n, a] of said) if (n <= rest.length && a.unclear) drop(item(n), "unclear");
  const judged = await lines<Verdict>(
    [...said].filter(([n, a]) => n <= rest.length && !a.unclear).map(([n]) => n),
    async (ns) => (h.go(), d.same({ items: ns.map((n) => ({ n, prompt: item(n).prompt, ours: item(n).answer, theirs: said.get(n)!.answer, passage: passage(item(n).src) })) })),
    // two lines about one item that don't agree: the one against it counts
    (row, before) => (before && before !== "same" ? before : (["same", "different", "unclear"] as const).find((v) => v === text(row.verdict).toLowerCase())),
  );
  // two different numbers are never the same answer, whatever the judge said, or when he said nothing
  for (const [n, a] of said) if (n <= rest.length && !a.unclear && numbersClash(item(n).answer, a.answer)) judged.set(n, "different");
  for (const [n, v] of judged) {
    const x = item(n);
    if (v !== "same") drop(x, v);
    else {
      found.set(x, x.src ? "source" : "second");
      // the page settles it, but not that one sentence: the page is shown, nothing is marked
      if (x.src && !said.get(n)!.quoted) x.src = { ...x.src, quote: "" };
    }
  }
  give(split ? rest : drafts);
  return points.flatMap((p, i): ClassPoint[] => {
    const a = said.get(rest.length + i + 1);
    if (!a) return [{ ...p, checked: "none" }];
    if (!a.unclear && /^supported\b/i.test(a.answer)) return [{ ...p, checked: p.src ? "source" : "second" }];
    if (!a.unclear && /^(?:wrong|false|not\b|unsupported)/i.test(a.answer)) return [];
    return [{ ...p, src: null, checked: "none" }];
  });
}

/** Said when the set opens, from what is really in it: a file is named only when every item is from it. */
function sayOf(items: ClassItem[], ix: ClassIndex | null, names: string[], exam: string, growing: boolean): string {
  const files = new Set(items.map((x) => (x.src ? x.src.piece.slice(0, x.src.piece.lastIndexOf("#")) : "")));
  const file = files.size === 1 ? ix?.files.find((f) => files.has(f.key))?.title : undefined;
  const skills = new Set(items.map((x) => x.skill));
  const on = names.length === 1 ? names[0] : skills.size === 1 ? [...skills][0] : names.length === 2 ? names.join(" and ") : "";
  const what = file ? ` from your ${file}` : on ? ` on ${on}` : names.length && exam ? ` for ${exam}` : "";
  const n = items.length;
  if (growing) return `Here ${n === 1 ? "is the first one" : `are the first ${n}`}${what}. More are coming.`;
  return n === 1 ? `Here's one${what}.` : `Here are ${n}${what}.`;
}

const exampleFirst = (xs: ClassItem[]) => xs.sort((a, b) => Number(!!b.worked) - Number(!!a.worked));

async function make(q: SetAsk, d: ItemDeps): Promise<ApiOk<ClassSet> | ApiErr> {
  const on = d.allowed();
  const chosen = q.ix && on ? choose(q.ix, q) : [];
  const material = q.ix ? tagged(q.ix, chosen) : [];
  const topics = on ? q.topics : []; // (a topic can be named after a file)
  const names = topics.map((t) => t.name);
  const byKey = new Map(names.map((n) => [topicKey(n), n]));
  const pages = new Map(material.map((m) => [m.piece.id, m.piece.text]));
  const passage = (src: Receipt | null) => (src && pages.get(src.piece)) || null;
  /** Before every call, and after the last: class words go no further once the switch is off. */
  const go = () => {
    if (material.length && !d.allowed()) throw STOP;
  };
  /** The exam topic an item counts under: the writer's pick, else the one its page was taken for. */
  const skill = (said: string, src: Receipt | null): string => {
    const own = src && (topics.find((t) => t.pieces.includes(src.piece)) ?? topics[chosen.find((c) => c.piece.id === src.piece)?.topic ?? -1]);
    return byKey.get(topicKey(said)) ?? own?.name ?? (names.length === 1 ? names[0] : said);
  };

  const learn = q.mode === "learn";
  const early = !!d.grown && q.mode === "practice" && q.count >= 3;
  const kept: ClassItem[] = [];
  let points: ClassPoint[] = [];
  let taught = false; // the lesson went to be checked
  const asked = [...(q.avoid ?? [])];
  const seen = new Set(asked.map(tidy));
  const lost: Lost = {};
  const lose = (why: Why | "short") => (lost[why] = (lost[why] ?? 0) + 1);
  const failed = () => Object.entries(lost).some(([why, n]) => why !== "short" && n);
  let head: RawSet | null = null;
  let rounds = 0;
  let open = 0; // being checked
  const id = Date.now().toString(36);
  const set = (growing: boolean): ClassSet => ({
    title: text(head?.title) || names[0] || "Practice",
    subject: text(head?.subject),
    say: sayOf(kept, q.ix, names, q.exam ?? "", growing),
    lesson: points.length ? { points } : null,
    items: [...kept],
    note: !growing && kept.length < q.count && failed() ? `I made ${kept.length} good ${kept.length === 1 ? "one" : "ones"}. The rest didn't pass my check.` : "",
    fromClass: kept.some((x) => x.src),
    topics: names,
  });

  let shown = false; // the lesson is open already: what is in it keeps its order
  const tellLesson = () => {
    if (!learn || shown || !d.taught || !points.length || !kept.some((x) => x.worked) || kept.length >= q.count) return;
    shown = true;
    exampleFirst(kept);
    d.taught(set(true));
  };
  // a second time only for what is missing, and never a third
  while (rounds < 2 && kept.length < q.count && (!rounds || Object.keys(lost).length)) {
    go();
    const checks: Promise<void>[] = [];
    let broke: unknown; // the first thing that went wrong while the writer was still at it
    const taken = new Set<unknown>();
    const parts: Set<string>[] = []; // the questions of each part: two writers can ask the same
    const example = learn && !kept.some((x) => x.worked);
    /** What was written goes to be checked at once. */
    const take = (raw: RawSet | null | undefined) => {
      head ??= raw ?? null;
      const items = (Array.isArray(raw?.items) ? raw.items : []).filter((x) => !taken.has(x));
      const drafts: Draft[] = [];
      const mine = new Set<string>();
      const first = example && !parts.length && !items.some((x) => x?.worked === true) ? items[0] : undefined;
      for (const x of items) {
        if (kept.length + open + drafts.length >= q.count) break;
        if (x && typeof x === "object") taken.add(x);
        const [prompt, answer] = [text(x?.prompt), text(x?.answer)];
        const t = tidy(prompt);
        if (!prompt || !answer || seen.has(t)) {
          lose(!prompt || !answer ? "empty" : parts.some((p) => p.has(t)) ? "short" : "repeat");
          continue;
        }
        seen.add(t);
        mine.add(t);
        asked.push(prompt);
        const src = q.ix ? receiptFor(q.ix, material, x) : null;
        const graph = x.graph && typeof x.graph === "object" ? x.graph : null;
        const steps = stepsOf(x.steps);
        const worked = learn ? { worked: example && steps.length > 0 && (x === first || x.worked === true) } : {};
        drafts.push({ id: `${id}-${asked.length}`, kind: q.mode === "cards" ? "card" : "problem", skill: skill(text(x.skill), src), prompt, answer, hint: text(x.hint), steps, graph, src, ...worked });
      }
      parts.push(mine);
      const lesson = learn && !taught ? pointsOf(raw?.lesson?.points).map(({ said, ...p }) => ({ ...p, src: q.ix ? receiptFor(q.ix, material, { ...said, prompt: pointText(p) }) : null })) : [];
      taught ||= lesson.length > 0;
      if (!drafts.length && !lesson.length) return;
      open += drafts.length;
      d.step?.("Checking the answers");
      let mineOpen = drafts.length;
      const out = (xs: ClassItem[]) => {
        kept.push(...xs);
        mineOpen -= xs.length;
        open -= xs.length;
        if (early && kept.length >= 2 && kept.length < q.count) d.grown!(set(true));
      };
      checks.push(
        check(drafts, lesson, passage, d, { go, drop: lose, early, out })
          .then((ps) => {
            if (ps.length) points = ps;
            tellLesson();
          })
          .catch((e) => void (broke ??= e))
          .finally(() => (open -= mineOpen)),
      );
    };
    if (material.length && !rounds) d.step?.("Reading your pages");
    d.step?.("Writing questions");
    const ask: WriteAsk = {
      request: q.request, mode: q.mode, count: q.count - kept.length, topics: topics.map((t) => (t.detail ? `${t.name}: ${t.detail}` : t.name)), skills: names, exam: q.exam, weak: q.weak, material, avoid: [...asked],
      ...(learn ? { lesson: !rounds, worked: example } : {}),
    };
    const w = await d
      .write(ask, (raw) => {
        try {
          go();
          take(raw);
        } catch (e) {
          broke ??= e;
        }
      })
      .catch((): ApiErr => ({ ok: false, text: FAILED }));
    if (w.ok && broke === undefined) {
      go();
      if (w.data?.short) lose("short");
      take(w.data);
    }
    await Promise.all(checks);
    if (broke !== undefined) throw broke;
    go();
    if (!w.ok && !rounds && !kept.length) return w;
    rounds++;
    if (!w.ok) break;
  }
  go();
  d.log("class_set", { asked: q.count, made: kept.length, rounds, pages: material.length, receipts: kept.filter((x) => x.src).length, unchecked: kept.filter((x) => x.checked === "none").length, ...lost });
  if (!kept.length) return { ok: false, text: NOT_SURE };
  if (learn && !shown) exampleFirst(kept); // (none: it starts with practice)
  return { ok: true, data: set(false) };
}

/** A study set for a class: written from its own pages, every item checked a second time, what fails left out and asked for
 *  once more. Never throws. */
export async function makeClassSet(q: SetAsk, d: ItemDeps): Promise<ApiOk<ClassSet> | ApiErr> {
  try {
    return await make(q, d);
  } catch (e) {
    if (e === STOP) return { ok: false, text: FILES_OFF };
    try {
      d.log("class_set_failed", { error: String((e as Error)?.message ?? e).slice(0, 80) });
    } catch {
      /* a log line never costs the student an answer */
    }
    return { ok: false, text: FAILED };
  }
}
