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
export type RawSet = { title: string; subject: string; say?: string; lesson?: { points: (StudyStep & Said)[] } | null; items: RawItem[]; /** part of it never came */ short?: boolean; /** from the writer the lesson and its example were asked of (one of several) */ lead?: boolean };
export type Verdict = "same" | "different" | "unclear";
/** `topics`: as the writer reads them ("name: detail"); `skills`: their names. `lesson`, `worked`: in a learn set, is the
 *  mini-lesson, is the worked example still to be written? */
export type WriteAsk = { request: string; mode: Mode; count: number; topics: string[]; skills?: string[]; exam?: string; weak: string[]; material: Material[]; avoid: string[]; lesson?: boolean; worked?: boolean; /** the lesson and its example are wanted before the questions */ early?: boolean };
export type ReadRow = { n: number; answer: string; unclear?: boolean; /** does the quoted sentence itself settle it? */ quoted?: boolean };
export type ItemDeps = {
  /** `part`: may be given what is written so far, so its check can begin before the rest is there. */
  write: (q: WriteAsk, part?: (raw: RawSet) => void) => Promise<ApiOk<RawSet> | ApiErr>;
  /** Answers the questions WITHOUT being shown our answers. A lesson's points come as statements to judge. */
  read: (q: { items: { n: number; prompt: string; passage: string | null; quote?: string; /** what the question is */ kind?: "card" | "problem" | "statement" }[] }) => Promise<ApiOk<ReadRow[]> | ApiErr>;
  same: (q: { items: { n: number; prompt: string; ours: string; theirs: string; passage: string | null }[] }) => Promise<ApiOk<{ n: number; verdict: Verdict }[]> | ApiErr>;
  math: (problem: string, answer: string, steps: StudyStep[]) => Promise<MathVerdict>;
  /** The class's switch, asked again right before every call that carries class words. */
  allowed: () => boolean;
  /** The student went on to something else: no further call is started. */
  left?: () => boolean;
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
  /\b(quiz(zes)?|drill|teach|help|show|give|make|create|write|build|want|need|try|let|start|practi[cs]e|study(ing)?|review|prep(are)?|learn|understand|go over|walk|step by step|flash ?cards?|cards?|problems?|questions?|examples?|worked|exams?|midterms?|finals?|mock|set|mix|more|another|some|few|easy|easier|simpler|hard|harder|tougher|like|class(es)?|course|slides?|lectures?|notes?|reading|pdf|file|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\b/gi;

/** "Test" asks for one ("test me", "a practice test on FIFO") unless it stands in a name: the t test, a ratio test, a test
 *  cross, test the theorem. */
const ASK_TEST =
  /(?<=(?:^|[.,!?;:]|\b(?:an?|the|my|our|this|that|next|upcoming|last|practice|mock|sample|short|quick|long|hard|harder|easy|easier|timed|full|real|big|another|more|some|me|make|give|write|build|create|want|need|please|and|to|for|\d+))\s*)\btests?\b(?=\s*(?:$|[.,!?;:\d#]|(?:me|us|my|our|for|on|about|from|with|covering|that|of|in|is|and|or|prep|review|questions?|problems?|tomorrow|tonight|today|next|this|please|out)\b))/gi;
const askedAbout = (s: string) => s.replace(ASK_TEST, " ").replace(ASKING, " ");

/** Does the request name nothing it is about ("make me a practice test", "quiz me on this week")? (pure) */
export const asksOnly = (request: string): boolean => !coverage(request) && !terms(askedAbout(request).replace(/\b(?:this|past|last|next) (?:week|month|semester|term|year)(?:['’]?s)?\b/gi, " ")).some((w) => !/^\d+$/.test(w));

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
    : [{ topic: -1, row: about(ix, askedAbout(q.request), keys) }];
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
export const saysSomething = (name: string): boolean => terms(askedAbout(name.replace(UNIT, " "))).some((w) => !/^\d+$/.test(w));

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
/** Units, by what they measure and how much of its base unit they are. Only what can't be another word is here ("in" can). */
const UNITS: [RegExp, string, number][] = [
  [/^\s*(?:cents?\b|¢)/i, "money", 0.01], [/^\s*(?:[a-z]+\s+)?dollars?\b/i, "money", 1], [/^\s*(?:\\?%|percent\b)/i, "share", 0.01],
  [/^\s*(?:mm|millimet\w+)\b/, "length", 0.001], [/^\s*(?:cm|centimet\w+)\b/, "length", 0.01], [/^\s*(?:km|kilomet\w+)\b/, "length", 1000], [/^\s*(?:m|met(?:er|re)s?)\b/, "length", 1],
  [/^\s*inch(?:es)?\b/, "length", 0.0254], [/^\s*(?:ft|feet|foot)\b/, "length", 0.3048], [/^\s*(?:mi|miles?)\b/, "length", 1609.344],
  [/^\s*(?:mg|milligrams?)\b/, "mass", 0.001], [/^\s*(?:kg|kilograms?|kilos?)\b/, "mass", 1000], [/^\s*(?:g|grams?)\b/, "mass", 1], [/^\s*(?:lbs?|pounds?)\b/, "mass", 453.592],
  [/^\s*(?:m[lL]|millilit\w+)\b/, "volume", 0.001], [/^\s*(?:L|lit(?:er|re)s?)\b/, "volume", 1],
  [/^\s*(?:ms|milliseconds?)\b/, "time", 0.001], [/^(?:\s+s|\s*(?:sec|seconds?))\b/, "time", 1], [/^\s*(?:min|minutes?)\b/, "time", 60], [/^\s*(?:h|hrs?|hours?)\b/, "time", 3600],
  [/^\s*days?\b/, "time", 86400], [/^\s*weeks?\b/, "time", 604800], [/^\s*months?\b/, "time", 2629800], [/^\s*(?:years?|yrs?)\b/, "time", 31557600],
];
/** One number of an answer: as written, and in the base unit of what it measures ("" when it doesn't say). */
type Num = { v: number; half: number; of: string; by: number };
type Side = { nums: Num[]; loose: boolean; down: boolean; brackets: boolean; text: string };
const FRACTIONS: Record<string, string> = { "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅕": "1/5", "⅛": "1/8" };
const decimal = (n: number) => String(Math.round(n * 1e9) / 1e9);
/** The ways to write a number that the number reader takes for something else: "1½", "5 x 10^3", "(500)" for a loss, and the
 *  dollar signs around math, which are no money. */
function written(s: string): string {
  return s
    .replace(/(?<![\\\d])\$((?:\\.|[^$\\\s]){1,60}|[^$]{0,80}[\\^_=+*/][^$]{0,80})\$(?!\d)/g, " $1 ")
    .replace(/(\d*)\s?([½⅓⅔¼¾⅕⅛])/g, (_m, w: string, f: string) => `${w ? `${w} ` : ""}${FRACTIONS[f]}`)
    .replace(/(?<![\d./])(\d{1,4}) (\d{1,2})\/(\d{1,3})(?![\d/])/g, (m, w: string, a: string, b: string) => (+a < +b ? decimal(+w + +a / +b) : m))
    .replace(/(\d+(?:\.\d+)?)\s*(?:x|×|\*|\\times|\\cdot)\s*10\s*\^\s*\{?\s*(-?\d{1,2})\s*\}?/gi, "$1e$2")
    .replace(/(^|[\s=:])\(\s*(\$?)\s*([\d][\d.,]*)\s*\)(?=$|[\s.,;])/g, "$1-$2$3");
}
function sideOf(raw: string): Side {
  const text = written(raw);
  const nums = numbersWritten(text).map(({ v, half, pct, money, after }): Num => {
    if (pct) return { v, half, of: "share", by: 0.01 };
    if (money) return { v, half, of: "money", by: 1 };
    const u = UNITS.find(([re]) => re.test(after));
    return { v, half, of: u?.[1] ?? "", by: u?.[2] ?? 1 };
  });
  // "3 hours 30 minutes" is one amount
  if (nums.length > 1 && nums[0].of && nums.every((n, i) => n.of === nums[0].of && (!i || n.by < nums[i - 1].by))) nums.push({ v: nums.reduce((s, n) => s + n.v * n.by, 0), half: nums[nums.length - 1].half * nums[nums.length - 1].by, of: nums[0].of, by: 1 });
  return { nums, loose: ROUNDED.test(raw), down: DOWN.test(raw), brackets: /\(\s*\$?\s*\d[\d.,]*\s*\)/.test(raw), text: raw };
}
/** The one written shorter is the other one rounded: 3 is 2.5 and 7.5 is not 7. */
function near(p: number, ph: number, q: number, qh: number): boolean {
  const [short, long, h] = ph > qh ? [p, q, ph] : [q, p, qh];
  const off = Math.abs(p - q);
  const slack = h * 1e-6 + Math.abs(p) * 1e-9;
  return off < h - slack || (off <= h + slack && Math.abs(short) >= Math.abs(long) - slack);
}
/** The same number, as far as it is written out, whatever unit it is given in? */
function equal(a: Num, x: Side, b: Num, y: Side): boolean {
  if (a.of && b.of && a.of !== b.of) return false;
  // "about 12 million" is any 11.5 to 12.5
  const half = (n: Num) => (x.loose || y.loose) && Number.isInteger(n.v) ? Math.max(n.half, 0.5 * 10 ** (/0*$/.exec(String(Math.abs(n.v)))?.[0].length ?? 0)) : n.half;
  const agree = (p: number, ph: number, q: number, qh: number) =>
    near(p, ph, q, qh) ||
    // "-500" is "a loss of 500", never "a profit of 500"; "(500)" can be either
    (p < 0 !== q < 0 && (x.brackets || y.brackets || (p < 0 ? y : x).down) && near(Math.abs(p), ph, Math.abs(q), qh));
  if (a.of === b.of || a.of === "share" || b.of === "share") if (agree(a.v * a.by, half(a) * a.by, b.v * b.by, half(b) * b.by)) return true;
  // one of them doesn't say what it is in: as written
  return (!a.of || !b.of) && agree(a.v, half(a), b.v, half(b));
}
/** More than this is a table, not an answer. */
const TOO_MANY = 40;
const TOO_LONG = 2000;
/** No answer is a number this long: nothing is said about it. */
const NO_NUMBER = /\d{40}/;
/** Two answers that can't both be right, whatever a judge says: both give numbers, and none of one is any of the other. When
 *  that can't be told, no: the judge decides. (pure) */
export function numbersClash(ours: string, theirs: string): boolean {
  if (ours.length > TOO_LONG || theirs.length > TOO_LONG || NO_NUMBER.test(ours) || NO_NUMBER.test(theirs)) return false;
  const [x, y] = [sideOf(ours), sideOf(theirs)];
  if (!x.nums.length || !y.nums.length || x.nums.length > TOO_MANY || y.nums.length > TOO_MANY) return false;
  // "5 m" can be five million
  if ([[ours, theirs], [theirs, ours]].some(([p, q]) => /\d\s?m\b/i.test(p) && /million/i.test(q))) return false;
  return !x.nums.some((a) => y.nums.some((b) => equal(a, x, b, y)));
}

/** Numbers that only point somewhere ("see step 3") and asides with words ("(from 3 x 4)") are no result. */
const bare = (s: string) => s.replace(/\b(?:step|part|problem|question|line|page|chapter|equation|eq\.?|table|figure)s?\s*#?\d+/gi, " ").replace(/\([^()]*[a-z]{2,}[^()]*\)/gi, " ");
const COMES_TO = /=|≈|\\approx|→|:|\b(?:is|are|equals?|gives?|get|totals?|comes to)\b/gi;
/** What a line comes to: the number after its last "=" (or "is"), else its last number. */
function resultOf(line: string): Side | null {
  const said = bare(line).split(COMES_TO);
  for (let i = said.length - 1; i >= 0; i--) {
    const s = sideOf(said[i]);
    if (s.nums.length) return { ...s, nums: [s.nums[i ? 0 : s.nums.length - 1]], down: DOWN.test(line), loose: ROUNDED.test(line) };
  }
  return null;
}
/** A look back at the result, not the result ("Check: 2 + 2 = 4"). */
const CHECKING = /^\W*(?:(?:double[- ]?)?check|verify|proof)\b/i;
/** Do the worked steps end on the answer they are shown with? The last step that comes to a number is the one that states
 *  it; steps that come to none can't disagree. (pure) */
export function stepsAgree(steps: StudyStep[], answer: string): boolean {
  let got: Side | null = null;
  for (let i = steps.length - 1; i >= 0 && !got; i--) {
    const line = (steps[i].write || steps[i].say).slice(0, TOO_LONG);
    if (NO_NUMBER.test(line)) return true;
    if (!CHECKING.test(line) && !CHECKING.test(steps[i].say)) got = resultOf(line);
  }
  if (!got || NO_NUMBER.test(answer.slice(0, TOO_LONG))) return true;
  // "x = 2 or x = -3" has two results; "$7.50 per unit" has one number and no "="
  const down = DOWN.test(answer);
  const want = bare(answer.slice(0, TOO_LONG))
    .split(/\bor\b|\band\b|;|,\s/i)
    .map((p) => ({ ...((p.search(COMES_TO) >= 0 ? resultOf(p) : null) ?? sideOf(p)), down }))
    .filter((s) => s.nums.length);
  return !want.length || want.some((w) => w.nums.some((n) => equal(got.nums[0], got, n, w)));
}

// ---------- the set ----------
/** The switch went off while the set was being made. */
const STOP = Symbol("files off");
/** The student left the request. */
const LEFT = Symbol("left");
const text = (x: unknown): string => (typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "");
const stepsOf = (x: unknown): StudyStep[] =>
  (Array.isArray(x) ? x : []).map((s) => ({ say: text((s as StudyStep | null)?.say), write: text((s as StudyStep | null)?.write) })).filter((s) => s.say || s.write);
const pointsOf = (x: unknown) => (Array.isArray(x) ? x : []).map((p) => ({ say: text(p?.say), write: text(p?.write), said: { source: p?.source, quote: p?.quote } as Said })).filter((p) => p.say || p.write);
/** Calculator checks at the same time. (Each one starts a sandbox of its own.) */
const MATHS = 6;
/** At most `n` at the same time, whoever asks. */
function gate(n: number) {
  let free = n;
  const waiting: (() => void)[] = [];
  return async <T>(f: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((r) => waiting.push(r));
    try {
      return await f();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

// ---------- the same question again ----------
/** What makes a question another one: its content words, those of what it asks in the end (one long case can carry several
 *  questions), its numbers, and every "not". */
type Gist = { words: Set<string>; asks: Set<string>; hard: string; said: string; answer: Set<string> };
const NOT = /^(?:not|no|never|without|except|non|isnt|arent|doesnt|dont|cannot|cant)$/;
const contentWords = (s: string) => s.normalize("NFKC").toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}+#]+/u).filter(Boolean).flatMap((w) => (NOT.test(w) ? [w] : terms(w).length ? terms(w) : w.length === 1 && w !== "a" ? [w] : []));
function gistOf(prompt: string, answer = ""): Gist {
  const words = contentWords(prompt.slice(0, TOO_LONG));
  const last = prompt.slice(-600).split(/\n+|(?<=[.?!])\s+/).map(contentWords).filter((w) => w.length > 1).pop();
  return { words: new Set(words), asks: new Set(last ?? words), said: answer, hard: words.filter((w) => /\d/.test(w) || NOT.test(w)).sort().join(" "), answer: new Set(contentWords(answer.slice(0, 300))) };
}
const shared = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n || 1);
};
/** The same question in other words: the same content words in any order, or 85 percent of them. Other numbers, a "not" more
 *  or less, or (when a word differs) quite another answer make it another question. */
function reworded(a: Gist, b: Gist): boolean {
  if (!a.words.size || !b.words.size || a.hard !== b.hard) return false;
  const s = Math.min(shared(a.words, b.words), shared(a.asks, b.asks));
  return s === 1 || (s >= 0.85 && !numbersClash(a.said, b.said) && (!a.answer.size || !b.answer.size || shared(a.answer, b.answer) >= 0.5));
}

/** Ask about these numbers; those with no usable line are asked once more. No answer after that: not in the map. */
async function lines<T>(ns: number[], ask: (ns: number[]) => Promise<ApiOk<unknown> | ApiErr>, read: (row: Record<string, unknown>, before: T | undefined) => T | undefined): Promise<Map<number, T>> {
  const got = new Map<number, T>();
  for (let i = 0; i < 2; i++) {
    const left = ns.filter((n) => !got.has(n));
    if (!left.length) break;
    const r = await ask(left).catch((e) => {
      if (e === STOP || e === LEFT) throw e;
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
  h: { go: () => void; drop: (why: Why) => void; early: boolean; math: ReturnType<typeof gate>; out: (items: ClassItem[]) => void },
): Promise<ClassPoint[]> {
  const found = new Map<Draft, Checked | null>(); // null: dropped
  const drop = (x: Draft, why: Why) => (found.set(x, null), h.drop(why));
  const give = (xs: Draft[]) => h.out(xs.filter((x) => found.get(x) !== null).map((x) => ({ ...x, checked: found.get(x) ?? "none" })));

  const sums = drafts.filter((x) => isQuantitative(x.prompt, x.answer));
  for (const x of sums) if (!stepsAgree(x.steps, x.answer)) drop(x, "steps");
  await Promise.all(
    sums.filter((x) => !found.has(x)).map((x) =>
      h.math(async () => {
        h.go();
        const v = await (async () => d.math(x.prompt, x.answer, x.steps))().catch(() => null);
        if (v?.status === "match") found.set(x, "math");
        else if (v?.status === "mismatch") drop(x, "math");
      }),
    ),
  );

  const rest = drafts.filter((x) => !found.has(x));
  const settled = drafts.filter((x) => found.get(x));
  const split = h.early && settled.length > 0 && rest.length > 0;
  if (split) give(settled);
  const item = (n: number) => rest[n - 1];
  const point = (n: number) => points[n - 1 - rest.length];
  const ask = (n: number) =>
    n <= rest.length
      ? { n, kind: item(n).kind, prompt: item(n).prompt, passage: passage(item(n).src), ...(item(n).src ? { quote: item(n).src!.quote } : {}) }
      : { n, kind: "statement" as const, prompt: `${POINT}\n${pointText(point(n))}`, passage: passage(point(n).src) };
  const said = await lines<{ answer: string; unclear: boolean; quoted: boolean }>(
    [...rest, ...points].map((_, i) => i + 1),
    async (ns) => (h.go(), d.read({ items: ns.map(ask) })),
    (row, before) => {
      const answer = text(row.answer);
      if (row.unclear !== true && !answer) return undefined;
      // two answers to one question that are not the same one: he doesn't know
      const unclear = row.unclear === true || !!before?.unclear || (!!before && tidy(before.answer) !== tidy(answer));
      return { answer, unclear, quoted: row.quoted === true && before?.quoted !== false };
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
    const word = tidy(a.answer).replace(/[^\p{L}\p{N} ]+/gu, "").trim();
    if (a.unclear || word === "unclear") return [{ ...p, src: null, checked: "none" }];
    // one word keeps it, and nothing but that word ("supported in part, but the formula is wrong" does not)
    return word === "supported" ? [{ ...p, checked: p.src ? "source" : "second" }] : [];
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
    if (d.left?.()) throw LEFT;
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
  const seen: Gist[] = asked.map((x) => gistOf(x));
  const tidied = new Set(asked.map(tidy));
  const maths = gate(MATHS);
  const lost: Lost = {};
  const lose = (why: Why | "short") => (lost[why] = (lost[why] ?? 0) + 1);
  const failed = () => Object.entries(lost).some(([why, n]) => why !== "short" && why !== "repeat" && n);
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
    let parts = 0;
    const example = learn && !kept.some((x) => x.worked);
    /** What was written goes to be checked at once. */
    let led = false; // the worked example is found
    const take = (raw: RawSet | null | undefined, last = false) => {
      head ??= raw ?? null;
      const items = (Array.isArray(raw?.items) ? raw.items : []).filter((x) => !taken.has(x));
      const drafts: Draft[] = [];
      // the worked example is the first item of the writer who was asked for it, and no other, whatever an item says of itself
      const lead = raw?.lead ?? (items[0]?.worked === true || pointsOf(raw?.lesson?.points).length > 0 || ((last || rounds > 0) && !parts));
      const first = example && !led && lead ? items[0] : undefined;
      led ||= !!first;
      for (const x of items) {
        if (kept.length + open + drafts.length >= q.count) break;
        if (x && typeof x === "object") taken.add(x);
        const [prompt, answer] = [text(x?.prompt), text(x?.answer)];
        const gist = gistOf(prompt, answer);
        if (!prompt || !answer || tidied.has(tidy(prompt)) || seen.some((s) => reworded(s, gist))) {
          lose(!prompt || !answer ? "empty" : "repeat");
          continue;
        }
        seen.push(gist);
        tidied.add(tidy(prompt));
        asked.push(prompt);
        const src = q.ix ? receiptFor(q.ix, material, x) : null;
        const graph = x.graph && typeof x.graph === "object" ? x.graph : null;
        const steps = stepsOf(x.steps);
        const worked = learn ? { worked: steps.length > 0 && x === first } : {};
        drafts.push({ id: `${id}-${asked.length}`, kind: q.mode === "cards" ? "card" : "problem", skill: skill(text(x.skill), src), prompt, answer, hint: text(x.hint), steps, graph, src, ...worked });
      }
      parts++;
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
        check(drafts, lesson, passage, d, { go, drop: lose, early, math: maths, out })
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
      ...(learn ? { lesson: !rounds, worked: example, ...(d.taught && !rounds ? { early: true } : {}) } : {}),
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
      take(w.data, true);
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
    if (e === LEFT) return { ok: false, text: "You went on to something else." };
    try {
      d.log("class_set_failed", { error: String((e as Error)?.message ?? e).slice(0, 80) });
    } catch {
      /* a log line never costs the student an answer */
    }
    return { ok: false, text: FAILED };
  }
}
