// A class's own files, cut into pieces that each know their file and their page, slide or part: the ground the Exam
// Map, its receipts and the lessons stand on. Read once, kept, and only what is new or changed is read again.
// Pure: D2L, the disk and the clock are handed in (classFiles.ts wires the real ones). No AI, and the words never
// reach a log.
import { createHash } from "node:crypto";
import { ADMIN, coverage } from "./classGuide";
import { signInPage } from "./officeText";
import { pdfPages } from "./pdfText";

export type Where = { kind: "page" | "slide" | "part"; n: number }; // 1-based
/** id = `${file}#p3`, and `...#p3.2` for the second cut of a long page. */
export type Piece = { id: string; file: string; where: Where; text: string };
export type FileEntry = {
  key: string;
  title: string;
  path: string;
  url: string;
  stamp: string;
  at: number;
  status: "ok" | "unreadable";
  why: "" | "locked" | "scanned" | "broken" | "kind" | "empty" | "big" | "failed";
  pieces: Piece[];
  units: number[];
  source: "d2l" | "syllabus" | "note" | "mine"; // mine: a file the student added (ownFiles.ts)
  /** Not all of it was read: the first `read` of `of` pages. */
  cut?: { read: number; of: number };
  /** How often the reading of the version of this date ran out of time (see TRIES). */
  tries?: { stamp: string; n: number };
};
/** `more`: files left out by the cap. `syllabusAt`: when D2L last had no syllabus to give. */
export type ClassIndex = { v: 1; classId: string; at: number; files: FileEntry[]; more: number; syllabusAt?: number };
type Topic = { Title: string; Url: string; path: string; LastModifiedDate?: string };
/** "big": it is there, and over what Milo downloads. `signIn`: the school's sign-in page came in its place. */
export type FileRead = { kind: "pdf" | "pptx" | "docx" | "text" | "other" | "big"; pdf?: Buffer; text?: string; signIn?: boolean };
export type IndexDeps = {
  now: () => number;
  /** Throws when D2L can't be reached. */
  topics: () => Promise<Topic[]>;
  readFile: (t: { Title: string; Url: string }) => Promise<FileRead | null>;
  syllabus: () => Promise<{ title: string; text: string } | null>;
  notes: () => { id: string; title: string; body: string; updated: number }[];
  load: (classId: string) => ClassIndex | null;
  save: (ix: ClassIndex) => void;
  log: (ev: string, data: Record<string, unknown>) => void;
  progress?: (done: number, total: number) => void;
  stopped?: () => boolean;
};
export type IndexResult = { index: ClassIndex; added: string[]; changed: string[]; removed: string[]; reached: boolean };

const FILES = 80;
const AT_ONCE = 2;
const DAY = 86400e3;
/** A page or slide longer than this is cut; everything else is cut into parts of PART. */
const PAGE = 1800;
const PART = 1200;

// ---------- pieces ----------
/** Words, counted for "is there anything here": Chinese and Japanese are written without spaces, a sign is a word. */
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
/** At least 3 words? Looks no further than it needs to. */
function three(s: string): boolean {
  let n = 0;
  for (const _ of s.matchAll(WORDS)) if (++n === 3) return true;
  return false;
}
const tidy = (s: string) =>
  String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
/** The places a text may be cut, best first: an empty line, a line that ends a sentence, a sentence, a line, a space. */
const CUTS = [/\n\n/g, /[.!?]["'”’)\]]*\n/g, /[.!?]["'”’)\]]*[ \n]/g, /\n/g, / /g];

/** A tidy text in stretches of at most `max`. Every word stays, in order, and no stretch is under 3 words unless the
 *  text itself is. (pure) */
function cut(text: string, max: number): string[] {
  const out: string[] = [];
  let at = 0;
  while (text.length - at > max) {
    const w = text.slice(at, at + max + 1); // one more: a break right after the last letter that fits counts
    const rest = (n: number) => three(text.slice(at + n, at + n + 400));
    // the latest break of the best kind, but not so early that the piece is a crumb
    const find = (from: number) => {
      for (const re of CUTS) {
        const ends = [...w.matchAll(re)].map((m) => m.index + m[0].trimEnd().length).filter((n) => n >= from && n > 0 && n <= max);
        for (const n of ends.reverse().slice(0, 20)) if (three(w.slice(0, n)) && rest(n)) return n;
      }
      return 0;
    };
    let n = find(max * 0.4) || find(1);
    if (!n) n = /[\ud800-\udbff]/.test(w[max - 1]) ? max - 1 : max; // one endless word
    out.push(text.slice(at, at + n).trim());
    at += n;
    while (at < text.length && /\s/.test(text[at])) at++;
  }
  out.push(text.slice(at).trim());
  return out.filter(Boolean);
}

/** pptxText's "Slide 4: ..." blocks. A slide starts after an empty line and its number goes up: a line that only
 *  begins with those words is part of the slide it is on. */
function slidesOf(text: string): { n: number; text: string }[] {
  const out: { n: number; text: string }[] = [];
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n[^\S\n]*\n/)) {
    const m = block.match(/^\s*Slide (\d{1,5}):/);
    const last = out[out.length - 1];
    if (m && Number(m[1]) > (last?.n ?? 0)) out.push({ n: Number(m[1]), text: block.slice(m[0].length) });
    else if (last) last.text += `\n\n${block}`;
    else if (block.trim()) out.push({ n: 1, text: block });
  }
  return out;
}

/** A file's words in pieces: a page or a slide each (never two in one), everything else in parts. (pure) */
export function cutPieces(file: string, got: { kind: string; pages?: string[]; text?: string }): Piece[] {
  const out: Piece[] = [];
  const whole = (kind: "page" | "slide", n: number, text: string) =>
    cut(tidy(text), PAGE).forEach((t, k) => out.push({ id: `${file}#${kind[0]}${n}${k ? `.${k + 1}` : ""}`, file, where: { kind, n }, text: t }));
  if (got.kind === "pdf") (got.pages ?? []).forEach((p, i) => whole("page", i + 1, p));
  else if (got.kind === "pptx") for (const s of slidesOf(got.text ?? "")) whole("slide", s.n, s.text);
  else cut(tidy(got.text ?? ""), PART).forEach((t, i) => out.push({ id: `${file}#p${i + 1}`, file, where: { kind: "part", n: i + 1 }, text: t }));
  return out.filter((p) => three(p.text));
}

// ---------- the index ----------
const keyOf = (url: string) => url.replace(/[?#].*$/s, "").toLowerCase();
/** A file or page of this course: not another site, and not a door to one of D2L's own tools (a quiz, a publisher's
 *  launch link), which is no reading and must not be opened by a reader. */
const ownFile = (url: string) => /^\/(?!\/)/.test(url) && !/^\/d2l\/(?!api\/|le\/content\/)/i.test(url);
const unitsOf = (title: string, path: string) => (coverage(title) ?? coverage(path))?.units ?? [];
const short = (s: string) => s.slice(0, 60);
/** The words of two readings of a file are the same. */
const same = (a: FileEntry, b: FileEntry) => a.why === b.why && a.pieces.length === b.pieces.length && a.pieces.every((p, i) => p.text === b.pieces[i].text);

/** A reading that ran out of time is tried again: this many readings in all, over all builds. Then it is final. */
const TRIES = 3;
/** Read again? Not when D2L says it is the same file; one without a date is trusted for a week. A download that did
 *  not come, a broken file, or one whose reading ran out of time is tried again every time. */
function fresh(e: FileEntry, stamp: string, now: number): boolean {
  const n = e.tries?.stamp === stamp ? e.tries.n : 0;
  if (n) return n >= TRIES && (!!stamp || now - e.at < 7 * DAY);
  if (e.why === "failed" || e.why === "broken" || e.stamp !== stamp) return false;
  return !!stamp || now - e.at < 7 * DAY;
}

/** Talk of signing in, in a file that had other words before. */
const DOOR = /\b(?:log ?in|sign ?in|signed out|session|password|authentication)\b/i;
/** A file that comes back with (nearly) none of its old words and with talk of signing in: that is a door, not the file.
 *  A page is held to the words that say something, a document (its bytes are a document's) to all of its words. */
function otherPage(before: FileEntry, e: FileEntry): boolean {
  const all = (f: FileEntry) => f.pieces.map((p) => p.text).join("\n");
  const text = all(e);
  if (!DOOR.test(text)) return false;
  const words = (t: string) => new Set(OFFICE.test(e.key) ? (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) : terms(t));
  const [old, now] = [words(all(before)), words(text)];
  return [...now].filter((w) => old.has(w)).length < 0.05 * Math.max(1, now.size);
}
/** Is the new reading worse than what is kept? Then the old words stay, with their old date, so it is tried again. */
function worse(before: FileEntry | undefined, e: FileEntry): boolean {
  if (before?.status !== "ok") return false;
  if (e.why === "failed" || e.why === "broken") return true;
  // cut short by a busy Mac: only better than an earlier reading of the same file when it got further
  if (e.tries && (e.status !== "ok" || (before.stamp === e.stamp && (before.cut?.read ?? Infinity) >= (e.cut?.read ?? 0)))) return true;
  return e.status === "ok" && otherPage(before, e);
}

const running = new Map<string, Promise<IndexResult>>();
/** Bring one class's index up to date. Two at the same time are one. */
export function buildIndex(classId: string, d: IndexDeps, o: { files?: number } = {}): Promise<IndexResult> {
  const now = running.get(classId);
  if (now) return now;
  const p = build(classId, d, o.files ?? FILES).finally(() => running.delete(classId));
  running.set(classId, p);
  return p;
}

async function build(classId: string, d: IndexDeps, cap: number): Promise<IndexResult> {
  const had: ClassIndex = d.load(classId) ?? { v: 1, classId, at: 0, files: [], more: 0 };
  const stopped = () => !!d.stopped?.();
  let listed: Topic[];
  try {
    listed = await d.topics();
  } catch (e) {
    // D2L isn't answering: what is kept stays exactly as it is
    d.log("index_unreached", { class: classId, files: had.files.length, error: String((e as Error)?.message ?? e).slice(0, 80) });
    return { index: had, added: [], changed: [], removed: [], reached: false };
  }
  const topics = new Map<string, Topic>();
  for (const t of listed) {
    const url = String(t.Url ?? "").trim();
    if (ownFile(url) && !ADMIN.test(`${t.path} ${t.Title}`) && !topics.has(keyOf(url))) topics.set(keyOf(url), { ...t, Url: url, Title: String(t.Title ?? ""), path: String(t.path ?? "") });
  }
  const list = [...topics].slice(0, cap);
  const old = new Map(had.files.filter((f) => f.source === "d2l").map((f) => [f.key, f]));
  const entries = new Map<string, FileEntry>();
  const todo: [string, Topic][] = [];
  for (const [key, t] of list) {
    const e = old.get(key);
    // (its name or folder may have changed: that needs no reading)
    if (e) entries.set(key, { ...e, title: t.Title, path: t.path, url: t.Url, units: unitsOf(t.Title, t.path) });
    if (!e || !fresh(e, t.LastModifiedDate ?? "", d.now())) todo.push([key, t]);
  }
  let syllabus = had.files.find((f) => f.source === "syllabus") ?? null;
  let syllabusAt = had.syllabusAt;
  let notes = had.files.filter((f) => f.source === "note");
  /** What the student added or took out, as it is on disk right now: never lost to a reading that was going on. */
  const mine = () => (d.load(classId)?.files ?? []).filter((f) => f.source === "mine");
  /** The index as it is now, files in course order. */
  const whole = (): ClassIndex => ({
    v: 1,
    classId,
    at: d.now(),
    files: [...list.map(([key]) => entries.get(key)).filter((e): e is FileEntry => !!e), ...(syllabus ? [syllabus] : []), ...notes, ...mine()],
    more: topics.size - list.length,
    ...(syllabusAt !== undefined ? { syllabusAt } : {}),
  });

  const added = new Set<string>();
  const changed = new Set<string>();
  let done = list.length - todo.length;
  d.progress?.(done, list.length);
  const next = async (): Promise<void> => {
    for (;;) {
      if (stopped()) return;
      const job = todo.shift();
      if (!job) return;
      const [key, t] = job;
      const got = await d.readFile({ Title: t.Title, Url: t.Url }).catch(() => null);
      if (stopped()) return;
      const e = await entryOf(key, t, got, d);
      const before = entries.get(key);
      // (counted per version, whichever words stay)
      if (e.tries) e.tries.n += before?.tries?.stamp === e.stamp ? before.tries.n : 0;
      if (before && worse(before, e)) {
        if (e.tries) entries.set(key, { ...before, tries: e.tries, ...(e.tries.n >= TRIES ? { at: e.at } : {}) });
      } else {
        entries.set(key, e);
        if (!before || before.why === "failed") {
          if (e.why !== "failed") added.add(key);
        } else if (!same(before, e)) changed.add(key);
      }
      d.progress?.(++done, list.length);
      d.save(whole());
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));

  if (!stopped()) {
    // (a day's rest after "there is none", so a class without a syllabus isn't searched for one every time)
    if (syllabusAt === undefined || d.now() - syllabusAt >= DAY) {
      const s = await d.syllabus().catch(() => undefined);
      const text = s?.text?.trim() ? s : null;
      if (text) (syllabus = madeEntry("syllabus", "syllabus", text.title, text.text, stampOf(`${text.title}\n${text.text}`), syllabus, d)), (syllabusAt = undefined);
      else if (s === null || s) syllabusAt = d.now();
    }
    const were = new Map(notes.map((n) => [n.key, n]));
    notes = d.notes().map((n) => madeEntry("note", `note:${n.id}`, n.title, n.body, String(n.updated), were.get(`note:${n.id}`) ?? null, d));
  }
  const removed = [...old.values()].filter((f) => !topics.has(f.key)).map((f) => f.title);
  const index = whole();
  if (!stopped()) d.save(index);
  d.log("index", { class: classId, files: list.length, added: added.size, changed: changed.size, removed: removed.length, more: index.more, unreadable: index.files.filter((f) => f.status !== "ok").length, pieces: index.files.reduce((n, f) => n + f.pieces.length, 0), stopped: stopped() });
  // in course order, whichever download came first
  const inOrder = (keys: Set<string>) => list.filter(([key]) => keys.has(key)).map(([, t]) => t.Title);
  return { index, added: inOrder(added), changed: inOrder(changed), removed, reached: true };
}

/** Something else came in the file's place: a page for a PDF, a Word file or slides, or a sign-in page for a page. Nothing
 *  is learned from it. */
const OFFICE = /\.(?:pdf|docx?|pptx?)$/;
const notTheFile = (key: string, got: FileRead) => got.kind === "text" && (OFFICE.test(key) || !!got.signIn || signInPage(got.text ?? ""));

/** One downloaded file as an entry: its pieces, or the plain reason there are none. */
async function entryOf(key: string, t: Topic, got: FileRead | null, d: IndexDeps): Promise<FileEntry> {
  let why: FileEntry["why"] = "";
  let pieces: Piece[] = [];
  let pages: { read: number; of: number } | null = null;
  let cut: FileEntry["cut"];
  let late = false;
  if (!got || notTheFile(key, got)) why = "failed";
  else if (got.kind === "other") why = "kind";
  else if (got.kind === "big") why = "big";
  else if (got.kind === "pdf") {
    const r = await pdfPages(got.pdf ?? Buffer.alloc(0));
    pages = { read: r.pages.length, of: r.total };
    if (r.cut) {
      cut = { read: r.cut.read, of: r.total };
      // (a file that gave nothing at all but took all it could: counted the same, or it would cost that on every build)
      late = r.cut.by === "time" || r.why === "broken";
    }
    why = r.why;
    if (!why) pieces = cutPieces(key, { kind: "pdf", pages: r.pages });
  } else pieces = cutPieces(key, { kind: got.kind, text: got.text });
  if (!why && !pieces.length) why = "empty";
  d.log("index_file", { title: short(t.Title), kind: got?.kind ?? null, why, pieces: pieces.length, ...(pages ?? {}), ...(cut ? { cut: late ? "time" : "size" } : {}) });
  return { key, title: t.Title, path: t.path, url: t.Url, stamp: t.LastModifiedDate ?? "", at: d.now(), status: why ? "unreadable" : "ok", why, pieces, units: unitsOf(t.Title, t.path), source: "d2l", ...(cut && cut.of ? { cut } : {}), ...(late ? { tries: { stamp: t.LastModifiedDate ?? "", n: 1 } } : {}) };
}

const stampOf = (s: string) => createHash("sha1").update(s).digest("hex");
/** The syllabus or a note: kept as it was while its stamp is the same. */
function madeEntry(source: "syllabus" | "note", key: string, title: string, text: string, stamp: string, before: FileEntry | null, d: IndexDeps): FileEntry {
  if (before && before.stamp === stamp && before.title === title) return before;
  const pieces = cutPieces(key, { kind: source, text });
  return { key, title, path: "", url: "", stamp, at: d.now(), status: pieces.length ? "ok" : "unreadable", why: pieces.length ? "" : "empty", pieces, units: unitsOf(title, ""), source };
}

// ---------- finding ----------
const STOP = new Set(
  ("a an the and or but if then than so of to in on at by for from with without into onto about as is are was were be been being am do does did doing done have has had having it its this that these those there here " +
    "i me my mine we us our you your he him his she her they them their who whom whose what whats which when where why how can could should would will shall may might must not no nor dont doesnt didnt isnt arent cant im ive " +
    "just also very too some any all each both either other such only own same up down out off over again get got tell explain mean means please milo").split(" "),
);
/** A word's stem: plural and -ed, -ing only, the same for a question and a text ("invoices", "invoiced" are "invoic"). */
function stem(w: string): string {
  if (w.length < 3 || /\d/.test(w)) return w;
  let s = w;
  if (/(?:ies?|ied)$/.test(s) && s.length > 4) return s.replace(/i(?:es?|ed)$/, "y");
  if (s.length < 4) s = w;
  else if (/(?:x|z|ch|sh|ss)es$/.test(s)) s = s.slice(0, -2);
  else if (/[^sui]s$/.test(s)) s = s.slice(0, -1);
  const end = s.match(/(?:ing|[^e]ed)$/);
  if (end) {
    const root = s.slice(0, s.endsWith("ing") ? -3 : -2);
    // "string" and "need" are whole words
    if (root.length > 1 && /[aeiouy]/.test(root)) s = root.replace(/(..)([bdfgkmnprt])\2$/, "$1$2"); // "planning" is "plan", "adding" is "add"
  }
  return s.length > 2 && s.endsWith("e") ? s.slice(0, -1) : s;
}
/** The words that count, as stems. (pure) */
export function terms(text: string): string[] {
  const t = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\p{L})['’](?=\p{L})/gu, "$1") // don't, manager's
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1") // 13,250
    .replace(/(\p{L}{1,40})-\n(\p{Ll}{1,40})/gu, "$1$2 $1 $2"); // a word cut at the end of a line, or two that stood there
  return (t.match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !STOP.has(w)).map(stem);
}
const counts = (words: string[]) => {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
};
/** A piece's words, worked out once however many questions are asked of it. */
const known = new WeakMap<Piece, { text: string; tf: Map<string, number>; len: number }>();
function wordsOf(p: Piece) {
  let k = known.get(p);
  if (!k || k.text !== p.text) {
    const w = terms(p.text);
    known.set(p, (k = { text: p.text, tf: counts(w), len: w.length }));
  }
  return k;
}
const K1 = 1.2;
const B = 0.75;
/** What a word of the file's title or folder counts for, against one on the page. */
const TITLE = 0.5;

/** The pieces that answer a question best (BM25 over the pieces). `units`: only files of those units, files that name
 *  no unit, the syllabus and notes. `files`: only those keys. (pure) */
export function findPieces(ix: ClassIndex, query: string, o: { n?: number; units?: number[]; files?: string[] } = {}): { piece: Piece; score: number }[] {
  const ask = [...new Set(terms(String(query ?? "").slice(0, 4000)))];
  if (!ask.length) return [];
  const all: { piece: Piece; tf: Map<string, number>; title: Map<string, number>; len: number }[] = [];
  for (const f of ix.files) {
    if (o.files && !o.files.includes(f.key)) continue;
    if (o.units?.length && f.source === "d2l" && f.units.length && !f.units.some((u) => o.units!.includes(u))) continue;
    const t = terms(`${f.title} ${f.path}`);
    const title = counts(t);
    for (const piece of f.pieces) {
      const w = wordsOf(piece);
      all.push({ piece, tf: w.tf, title, len: w.len + TITLE * t.length });
    }
  }
  const mean = all.reduce((n, p) => n + p.len, 0) / (all.length || 1) || 1;
  const weigh = ask.map((w) => {
    const n = all.reduce((k, p) => k + (p.tf.has(w) || p.title.has(w) ? 1 : 0), 0);
    return Math.log(1 + (all.length - n + 0.5) / (n + 0.5));
  });
  return all
    .map((p, i) => {
      let score = 0;
      ask.forEach((w, k) => {
        const tf = (p.tf.get(w) ?? 0) + TITLE * (p.title.get(w) ?? 0);
        if (tf) score += (weigh[k] * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * p.len) / mean));
      });
      return { piece: p.piece, score, i };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, o.n ?? 8)
    .map(({ piece, score }) => ({ piece, score }));
}

/** The piece with this id and the file it is in, or null. (pure) */
export function pieceById(ix: ClassIndex, pieceId: string): { file: FileEntry; piece: Piece } | null {
  const id = String(pieceId ?? "");
  const file = ix.files.find((f) => f.key === id.slice(0, id.lastIndexOf("#")));
  const piece = file?.pieces.find((p) => p.id === id);
  return file && piece ? { file, piece } : null;
}
/** Is this a piece as cutPieces makes them? (what is on disk could be anything) (pure) */
export function isPiece(p: unknown, key: string): p is Piece {
  const x = p as Piece | null;
  return !!x && typeof x.id === "string" && x.id.startsWith(`${key}#`) && x.file === key && typeof x.text === "string" && !!x.where && ["page", "slide", "part"].includes(x.where.kind) && Number.isInteger(x.where.n) && x.where.n > 0;
}
/** Where a piece is from, as a student reads it: "Ch 6 Slides: Cost Flow Assumptions, page 2". (pure) */
export function whereLabel(ix: ClassIndex, pieceId: string): string | null {
  const got = pieceById(ix, pieceId);
  return got ? `${got.file.title}, ${got.piece.where.kind} ${got.piece.where.n}` : null;
}
