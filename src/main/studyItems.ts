// Study sets made from a class's own files, where every question carries its receipt (the page it is from) and has been
// checked a second time before a student sees it. The rules that never bend: "from your class" only when the words stand
// on that page; nothing judged wrong is in the set; what could not be checked says so; and with the class's files off no
// word of them goes to the AI. Pure but for the calls handed in (classSet.ts wires the real ones).
import type { ApiErr, ApiOk } from "./brain";
import { coverage, UNIT } from "./classGuide";
import type { StudyItem, StudyMode, StudySet, StudyStep } from "./kit";
import { findPieces, terms, whereLabel, type ClassIndex, type Piece } from "./materialIndex";
import { isQuantitative, numbersIn, type MathVerdict } from "./mathcheck";
import { placeOf, tidy, wordCount } from "./quoteMatch";
import { topicKey } from "./topicKey";

export type Mode = StudyMode;
/** `quote`: the page's own words. `label`: where they are, as a student reads it. Both stay in a saved set. */
export type Receipt = { piece: string; quote: string; label: string };
/** math: the calculator got the same. source: a second reading of the page did. second: a second answer, with no page.
 *  none: the check could not run. */
export type Checked = "math" | "source" | "second" | "none";
export type ClassItem = StudyItem & { src: Receipt | null; checked: Checked };
export type Material = { tag: string; piece: Piece; label: string };
export type SetTopic = { name: string; detail: string; pieces: string[] };
/** What the writer sends back. It is the AI's: any of it can be missing or of the wrong kind. */
export type RawItem = Partial<Omit<StudyItem, "id">> & { source?: string | null; quote?: string | null };
export type RawSet = { title: string; subject: string; say: string; lesson?: StudySet["lesson"]; items: RawItem[] };
export type Verdict = "same" | "different" | "unclear";
export type ItemDeps = {
  write: (q: { request: string; mode: Mode; count: number; topics: string[]; weak: string[]; material: Material[]; avoid: string[] }) => Promise<ApiOk<RawSet> | ApiErr>;
  /** Answers the questions WITHOUT being shown our answers. */
  read: (q: { items: { n: number; prompt: string; passage: string | null }[] }) => Promise<ApiOk<{ n: number; answer: string; unclear?: boolean }[]> | ApiErr>;
  same: (q: { items: { n: number; prompt: string; ours: string; theirs: string; passage: string | null }[] }) => Promise<ApiOk<{ n: number; verdict: Verdict }[]> | ApiErr>;
  math: (problem: string, answer: string, steps: StudyStep[]) => Promise<MathVerdict>;
  /** The class's switch, asked again right before every call that carries class words. */
  allowed: () => boolean;
  log: (ev: string, data: Record<string, unknown>) => void;
};
export type SetAsk = { ix: ClassIndex | null; request: string; mode: Mode; count: number; topics: SetTopic[]; weak: string[]; avoid?: string[] };
export type ClassSet = StudySet & { items: ClassItem[]; note: string; fromClass: boolean; topics: string[] };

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

/** The class's own pages for a set: each topic's pieces turn by turn, or what the request is about. [] when the files
 *  have nothing on it. (pure) */
export function pickMaterial(ix: ClassIndex, q: { request: string; topics: SetTopic[]; count: number }): Material[] {
  return tagged(ix, choose(ix, q));
}

// ---------- the receipt ----------
/** The page these words stand on, among the pages the writer was given: the one it named, else the one that really holds
 *  them. Null: nowhere, and then nothing may say "from your class". (pure) */
export function receiptFor(ix: ClassIndex, material: Material[], said: { source?: string | null; quote?: string | null }): Receipt | null {
  const quote = typeof said.quote === "string" ? said.quote.trim().replace(/^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/g, "") : "";
  const t = tidy(quote);
  if (t.length < 12 || t.length > 300 || wordCount(t) < 3 || t.includes("\ufffd")) return null;
  const named = material.filter((m) => m.tag === said.source);
  for (const m of [...named, ...material.filter((x) => x.tag !== said.source)]) {
    const at = placeOf(m.piece.text, quote);
    if (at) return { piece: m.piece.id, quote: m.piece.text.slice(at.from, at.to), label: whereLabel(ix, m.piece.id) ?? m.label };
  }
  return null;
}

// ---------- the worked steps ----------
const ROUNDED = /\b(?:about|approx\w*|around|roughly|nearly|thousand|million|billion|trillion)\b|[≈~]|\\approx/i;
const DOWN = /\b(?:loss|lost|decreas\w*|declin\w*|down|below|under|deficit|short\w*|less|lower\w*|drop\w*|fell|falls?|credit\w*|owed?|outflow|unfavorable|reduc\w*)\b/i;
const HUNDREDTHS = /%|\bpercent|\bcents?\b|¢/i;
/** Half of the last digit written: 2.5 stands for 2.45 to 2.55. `loose`: "about 12 million" is any 11.5 to 12.5. */
function half(v: number, loose: boolean): number {
  const s = String(Math.abs(v));
  if (s.includes("e")) return Math.abs(v) * 1e-6;
  if (s.includes(".")) return 0.5 * 10 ** -(s.length - s.indexOf(".") - 1);
  return loose ? 0.5 * 10 ** (/0*$/.exec(s)?.[0].length ?? 0) : 0.5;
}
/** Do the worked steps end on the answer they are shown with? Only a last step that gives a number can disagree. (pure) */
export function stepsAgree(steps: StudyStep[], answer: string): boolean {
  const last = steps[steps.length - 1];
  const said = last ? last.write || last.say : "";
  // what the step comes to: what stands after its last "=", else every number in it
  const result = said.split(/=|≈|\\approx|→/).filter((x) => numbersIn(x).length).pop() ?? "";
  const got = numbersIn(result);
  const want = numbersIn(answer);
  if (!got.length || !want.length) return true;
  const both = `${said} ${answer}`;
  const loose = ROUNDED.test(both);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(half(a, loose), half(b, loose)) * (1 + 1e-9);
  const agree = (a: number, b: number) => near(a, b) || (DOWN.test(both) && near(Math.abs(a), Math.abs(b)));
  return got.some((a) => want.some((b) => agree(a, b) || (HUNDREDTHS.test(both) && (agree(a * 100, b) || agree(a, b * 100)))));
}

// ---------- the set ----------
/** The switch went off while the set was being made. */
const STOP = Symbol("files off");
const text = (x: unknown): string => (typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "");
const stepsOf = (x: unknown): StudyStep[] =>
  (Array.isArray(x) ? x : []).map((s) => ({ say: text((s as StudyStep | null)?.say), write: text((s as StudyStep | null)?.write) })).filter((s) => s.say || s.write);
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

/** The items that hold, each marked with how it was checked. Everything else is gone. */
async function check(drafts: Draft[], passage: (d: Draft) => string | null, d: ItemDeps, go: () => void, drop: (why: Why) => void): Promise<ClassItem[]> {
  const found = new Map<Draft, Checked | null>(); // null: dropped
  const out = (x: Draft, why: Why) => (found.set(x, null), drop(why));

  const sums = drafts.filter((x) => isQuantitative(x.prompt, x.answer));
  for (const x of sums) if (!stepsAgree(x.steps, x.answer)) out(x, "steps");
  await sideBySide(sums.filter((x) => !found.has(x)), MATHS, async (x) => {
    go();
    const v = await (async () => d.math(x.prompt, x.answer, x.steps))().catch(() => null);
    if (v?.status === "match") found.set(x, "math");
    else if (v?.status === "mismatch") out(x, "math");
  });

  const rest = drafts.filter((x) => !found.has(x));
  const item = (n: number) => rest[n - 1];
  const said = await lines<{ answer: string; unclear: boolean }>(
    rest.map((_, i) => i + 1),
    async (ns) => (go(), d.read({ items: ns.map((n) => ({ n, prompt: item(n).prompt, passage: passage(item(n)) })) })),
    (row) => (row.unclear === true || text(row.answer) ? { answer: text(row.answer), unclear: row.unclear === true } : undefined),
  );
  for (const [n, a] of said) if (a.unclear) out(item(n), "unclear");
  const judged = await lines<Verdict>(
    [...said].filter(([, a]) => !a.unclear).map(([n]) => n),
    async (ns) => (go(), d.same({ items: ns.map((n) => ({ n, prompt: item(n).prompt, ours: item(n).answer, theirs: said.get(n)!.answer, passage: passage(item(n)) })) })),
    // two lines about one item that don't agree: the one against it counts
    (row, before) => (before && before !== "same" ? before : (["same", "different", "unclear"] as const).find((v) => v === text(row.verdict).toLowerCase())),
  );
  for (const [n, v] of judged) {
    if (v === "same") found.set(item(n), item(n).src ? "source" : "second");
    else out(item(n), v);
  }
  return drafts.filter((x) => found.get(x) !== null).map((x) => ({ ...x, checked: found.get(x) ?? "none" }));
}

async function make(q: SetAsk, d: ItemDeps): Promise<ApiOk<ClassSet> | ApiErr> {
  const on = d.allowed();
  const chosen = q.ix && on ? choose(q.ix, q) : [];
  const material = q.ix ? tagged(q.ix, chosen) : [];
  const topics = on ? q.topics : []; // (a topic can be named after a file)
  const names = topics.map((t) => t.name);
  const byKey = new Map(names.map((n) => [topicKey(n), n]));
  const pages = new Map(material.map((m) => [m.piece.id, m.piece.text]));
  /** Before every call, and after the last: class words go no further once the switch is off. */
  const go = () => {
    if (material.length && !d.allowed()) throw STOP;
  };
  /** The exam topic an item counts under: the writer's pick, else the one its page was taken for. */
  const skill = (said: string, src: Receipt | null): string => {
    const own = src && (topics.find((t) => t.pieces.includes(src.piece)) ?? topics[chosen.find((c) => c.piece.id === src.piece)?.topic ?? -1]);
    return byKey.get(topicKey(said)) ?? own?.name ?? (names.length === 1 ? names[0] : said);
  };

  const kept: ClassItem[] = [];
  const asked = [...(q.avoid ?? [])];
  const seen = new Set(asked.map(tidy));
  const lost: Partial<Record<Why, number>> = {};
  let head: RawSet | null = null;
  let rounds = 0;
  const id = Date.now().toString(36);
  // a second time only for what did not pass, and never a third
  while (rounds < 2 && kept.length < q.count && (!rounds || Object.keys(lost).length)) {
    go();
    const w = await d.write({ request: q.request, mode: q.mode, count: q.count - kept.length, topics: names, weak: q.weak, material, avoid: [...asked] }).catch((): ApiErr => ({ ok: false, text: FAILED }));
    go();
    if (!w.ok && !rounds) return w;
    rounds++;
    if (!w.ok) break;
    head ??= w.data;
    const drafts: Draft[] = [];
    for (const raw of Array.isArray(w.data?.items) ? w.data.items : []) {
      if (drafts.length === q.count - kept.length) break;
      const [prompt, answer] = [text(raw?.prompt), text(raw?.answer)];
      const why = !prompt || !answer ? "empty" : seen.has(tidy(prompt)) ? "repeat" : null;
      if (why) {
        lost[why] = (lost[why] ?? 0) + 1;
        continue;
      }
      seen.add(tidy(prompt));
      asked.push(prompt);
      const src = q.ix ? receiptFor(q.ix, material, raw) : null;
      const graph = raw.graph && typeof raw.graph === "object" ? raw.graph : null;
      drafts.push({ id: `${id}-${asked.length}`, kind: q.mode === "cards" ? "card" : "problem", skill: skill(text(raw.skill), src), prompt, answer, hint: text(raw.hint), steps: stepsOf(raw.steps), graph, src });
    }
    kept.push(...(await check(drafts, (x) => (x.src && pages.get(x.src.piece)) || null, d, go, (why) => (lost[why] = (lost[why] ?? 0) + 1))));
  }
  go();
  d.log("class_set", { asked: q.count, made: kept.length, rounds, pages: material.length, receipts: kept.filter((x) => x.src).length, unchecked: kept.filter((x) => x.checked === "none").length, ...lost });
  if (!kept.length) return { ok: false, text: NOT_SURE };
  const points = q.mode === "learn" ? stepsOf(head?.lesson?.points) : [];
  return {
    ok: true,
    data: {
      title: text(head?.title) || names[0] || "Practice",
      subject: text(head?.subject),
      say: text(head?.say),
      lesson: points.length ? { points } : null,
      items: kept,
      note: kept.length < q.count && Object.keys(lost).length ? `I made ${kept.length} good ones. The rest didn't pass my check.` : "",
      fromClass: kept.some((x) => x.src),
      topics: names,
    },
  };
}

/** A study set for a class: written once from its own pages, every item checked a second time, what fails left out and
 *  asked for once more. Never throws. */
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
