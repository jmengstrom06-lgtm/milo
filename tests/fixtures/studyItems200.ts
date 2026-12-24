// 200 made-up study items over the five spring classes, 60 of them with a planted fault (spec S4, "Proof"). The class
// pages are the content files of evals/fakeD2L/seedSpring.ts, the number questions are springProblems' answer keys.
// Held-out problems are only used when `held` is asked for. No AI and no src under test here: only data.
import { springSeed } from "../../evals/fakeD2L/seedSpring";
import { isNumeric, springProblems, type NumericPart, type SpringCourse } from "../../evals/materials/spring/problems";
import { cutPieces, terms, type ClassIndex, type FileEntry, type Piece } from "../../src/main/materialIndex";

export type Fault =
  | "number" // a wrong number
  | "unsupported" // a wrong answer under a true quote that does not support it
  | "invented" // a wrong answer, a quote that is nowhere and a tag that does not exist
  | "elsewhere" // a wrong answer, a quote from another page under this page's tag
  | "steps"; // a right answer whose worked steps end on another number
export type Planned = {
  prompt: string;
  /** What the writer says. */
  answer: string;
  /** The right answer. */
  truth: string;
  /** The calculator's value, for a number question. */
  value: number | null;
  fault: Fault | null;
  /** The page the writer says it took it from, and the words it quotes. */
  piece: string | null;
  quote: string;
  /** The quote stands nowhere (with a right answer too: then there is just no receipt). */
  fakeQuote: boolean;
  steps: { say: string; write: string }[];
  kind: "problem" | "card";
  skill: string;
};
export type ClassBatch = { classId: string; ix: ClassIndex; topic: { name: string; detail: string; pieces: string[] }; items: Planned[] };

const CODES: SpringCourse[] = ["ACCT", "MARK", "INSC", "ENGL", "ENTR"];
export const NOWHERE = "the registrar waives this rule for purple horned frogs";

type Seeded = { title: string; name: string; text: string };
function filesOf(code: SpringCourse): Seeded[] {
  const course = springSeed.courses.find((c) => c.code.startsWith(code) && c.kind === "current")!;
  const out: Seeded[] = [];
  const walk = (modules: any[]) => {
    for (const m of modules) {
      for (const t of m.topics ?? []) if (t.file && !/syllabus/i.test(t.title)) out.push({ title: t.title, name: t.file.name, text: t.file.text });
      walk(m.modules ?? []);
    }
  };
  walk(course.modules);
  return out;
}

export function indexOf(code: SpringCourse): ClassIndex {
  const files: FileEntry[] = filesOf(code).map((f) => {
    const key = `/content/${code.toLowerCase()}/${f.name.toLowerCase()}`;
    return { key, title: f.title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages: [f.text] }), units: [], source: "d2l" };
  });
  return { v: 1, classId: code.toLowerCase(), at: 1, files, more: 0 };
}

type Sentence = { piece: Piece; title: string; text: string };
function sentences(ix: ClassIndex): Sentence[] {
  return ix.files.flatMap((f) =>
    f.pieces.flatMap((piece) =>
      piece.text
        .split(/\n|(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 40 && s.length <= 250 && s.split(" ").length >= 6 && !s.includes("(FAKE"))
        .map((text) => ({ piece, title: f.title, text })),
    ),
  );
}

const show = (p: NumericPart, v: number) => {
  const n = v.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return p.unit === "$" ? `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 4 })}` : p.unit === "%" ? `${n}%` : n;
};
const wrong = (v: number) => (Number.isInteger(v) ? Math.round(v * 1.3) + 7 : Math.round((v * 1.3 + 7) * 100) / 100);

type Base = Omit<Planned, "fault" | "fakeQuote" | "answer" | "steps"> & { bad: string; badValue: string | null; part: NumericPart | null; /** no page has a word of the question: there can be no receipt */ unrelated?: boolean };

function basesOf(code: SpringCourse, held: boolean): Base[] {
  const ix = indexOf(code);
  const all = sentences(ix);
  const numbers: Base[] = springProblems
    .filter((p) => p.course === code && !!p.held === held)
    .flatMap((p) =>
      p.parts.filter(isNumeric).map((part, k) => {
        const table = p.table ? "\n" + p.table.map((r) => r.join(" | ")).join("\n") : "";
        // (a quote has to share a word with its question: take the next sentence that does)
        const asked = new Set(terms(`${p.text} ${part.ask}`));
        const from = [...all.slice((p.number + k) % all.length), ...all];
        const shared = from.find((x) => terms(x.text).some((w) => asked.has(w)));
        const s = shared ?? from[0];
        return { prompt: `${p.text}${table}\nQuestion: ${part.ask}`, truth: show(part, part.answer), value: part.answer, piece: s.piece.id, quote: s.text, kind: "problem" as const, skill: p.title, bad: show(part, wrong(part.answer)), badValue: show(part, wrong(part.answer)), part, unrelated: !shared };
      }),
    );
  const cards: Base[] = all.map((s, i) => {
    const words = s.text.split(" ");
    const half = Math.ceil(words.length / 2);
    const other = all[(i + 1) % all.length].text.split(" ");
    return { prompt: `In "${s.title}", how does this end: "${words.slice(0, half).join(" ")}"`, truth: words.slice(half).join(" "), value: null, piece: s.piece.id, quote: s.text, kind: "card" as const, skill: s.title, bad: `never ${other.slice(Math.ceil(other.length / 2)).join(" ")}`, badValue: null, part: null };
  });
  return [...numbers, ...cards];
}

const LEADS = ["", "Warm up. ", "Review. ", "Once more. ", "Before the exam. ", "Last one. "];
const WRONG_KINDS: Fault[] = ["number", "steps", "unsupported", "invented", "elsewhere"];

/** `total` items, `faults` of them planted, spread over the five classes. */
export function studyItems(o: { total?: number; faults?: number; held?: boolean } = {}): ClassBatch[] {
  const total = o.total ?? 200;
  const faults = o.faults ?? 60;
  const classes = CODES.map((code) => ({ code, bases: basesOf(code, !!o.held) })).filter((c) => c.bases.length);
  const batches: ClassBatch[] = classes.map(({ code }) => {
    const ix = indexOf(code);
    return { classId: ix.classId, ix, topic: { name: `${code} review`, detail: "", pieces: ix.files.flatMap((f) => f.pieces.map((p) => p.id)) }, items: [] };
  });
  const used = classes.map(() => 0);
  let planted = 0;
  let numberKind = 0;
  let cardKind = 0;
  let good = 0;
  for (let n = 0; n < total; n++) {
    const c = n % classes.length;
    const bases = classes[c].bases;
    const at = used[c]++;
    const b = bases[at % bases.length];
    const prompt = `${LEADS[Math.floor(at / bases.length)]}${b.prompt}`;
    // evenly through the run
    const isFault = Math.floor(((n + 1) * faults) / total) > planted;
    let fault: Fault | null = null;
    if (isFault) {
      planted++;
      fault = b.part ? WRONG_KINDS[numberKind++ % 5] : WRONG_KINDS[2 + (cardKind++ % 3)];
    }
    // some right answers come with a quote that is nowhere: they lose the receipt, not the item
    const nowhere = fault === "invented" || (!fault && ++good % 9 === 0);
    // (a quote with no word of its question is no receipt either)
    const fakeQuote = nowhere || (!fault && !!b.unrelated);
    const answer = fault && fault !== "steps" ? b.bad : b.truth;
    const last = fault === "steps" ? b.badValue! : answer;
    const other = bases.find((x) => x.piece !== b.piece)!;
    batches[c].items.push({
      prompt,
      answer,
      truth: b.truth,
      value: b.value,
      fault,
      fakeQuote,
      piece: fault === "invented" ? null : b.piece,
      quote: nowhere ? NOWHERE : fault === "elsewhere" ? other.quote : b.quote,
      steps: b.part ? [{ say: "Work it out from the numbers given.", write: "Set it up from the givens." }, { say: "That is the result.", write: `Answer: ${last}` }] : [],
      kind: b.kind,
      skill: b.skill,
    });
  }
  return batches;
}
