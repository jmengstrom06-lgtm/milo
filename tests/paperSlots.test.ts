// A paper change belongs to one paragraph of the student's paper, known by its place, never by what the text near
// it says. So: any set of changes left on is written exactly where the plan meant (Accept), and Undo gives the
// paper back exactly. If the student edited in between and a place can't be found for sure, nothing is written for
// that change and it is counted as missed.
// Everything runs the real code on a stand-in Google Doc. "" = a blank line. Paragraph numbers start at 1.
import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `rounds`: the plan the "AI" gives each time it's asked (docWork asks again until the check says it's done)
const fake = vi.hoisted(() => ({ rounds: [] as unknown[][], aiCalls: 0, clip: "", html: "" }));
vi.mock("electron", () => ({
  clipboard: { writeText: async (s: string) => { fake.clip = s; } },
  shell: { openExternal: async () => {}, showItemInFolder: () => {} },
  app: { getPath: () => "/tmp" },
}));
// the Mac tool that makes the Word file: keep the page it was given
vi.mock("node:child_process", async (load) => ({
  ...(await load<typeof import("node:child_process")>()),
  execFile: (_cmd: string, args: string[], cb: (e: Error | null) => void) => {
    fake.html = fs.readFileSync(args[args.length - 1], "utf8");
    cb(null);
  },
}));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in tests" }),
  callTool: async (_body: unknown, name: string) => {
    fake.aiCalls++;
    return name === "doc_plan"
      ? { ok: true, data: { understood: "", answer: "", summary: "Done.", cant: "", notes: [], ops: fake.rounds.shift() ?? [] } }
      : { ok: true, data: { done: !fake.rounds.length, missing: fake.rounds.length ? "the rest of it" : "", extra: "" } };
  },
}));
vi.mock("../src/main/gateway", () => ({
  models: { fast: () => "f", smart: () => "s" },
  limitText: async () => null,
  anthropic: async () => new Response("no", { status: 500 }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { applyPlan, redoChanges, undoChanges, type Change, type Op, type Plan } from "../src/main/docAgent";
import { SimDoc } from "../src/main/docSim";
import { applyToDoc, exportText, preview, propose, type PaperView, type Source } from "../src/main/paperFlow";

type Line = string | [string, string]; // text, or text and its style
type Looks = [string, string][];

const plan = (ops: Op[]): Plan => ({ understood: "", answer: "", ops, summary: "", cant: "", notes: [] });
const add = (after: number, ...lines: string[]): Op => ({ op: "insert", after, paragraphs: lines.map((text) => ({ text })) });
const cut = (para: number): Op => ({ op: "delete", para });
const move = (para: number, after: number): Op => ({ op: "move", para, after });
const fix = (para: number, find: string, replace: string): Op => ({ op: "replace_text", para, find, replace });
const rewrite = (para: number, text: string): Op => ({ op: "rewrite_paragraph", para, text });
const heading = (para: number): Op => ({ op: "set_style", para, style: "HEADING_2" });
const texts = (d: SimDoc) => d.full().map((p) => p.text);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Undo gets its changes back from storage, as plain data. */
const stored = (c: Change[]): Change[] => JSON.parse(JSON.stringify(c)) as Change[];
const groupsOf = (c: Change[]) => [...new Set(c.map((x) => x.group ?? 0))].sort((a, b) => a - b);

//              P1      P2  P3        P4  P5       P6  P7
const SPACED = ["Name", "", "Intro.", "", "Body.", "", "End."];
//             P1      P2        P3       P4
const PLAIN = ["Name", "Intro.", "Body.", "End."];
//              P1       P2    P3       P4
const REPEAT = ["Same.", "A.", "Same.", "B."];
const REPEAT_SPACED = ["Same.", "", "Same.", "", "Same.", "End."];
const BLANK = ["", "", "", ""];
const STYLED: Line[] = [["My Title", "TITLE"], "", ["Part", "HEADING_1"], "The cat saw the dog.", "", ["Part", "HEADING_1"], "The dog saw the cat."];

// ---------------------------------------------------------------------------------------------------------------
// The reference: the simplest possible "apply only the changes left on". The paper is a list of paragraphs with an
// id (its number in the original). A paragraph taken out stays in the list, not `here`, so its place is still known.
type Item = { id: number; text: string; style: string; here: boolean };
const items = (paper: Line[]): Item[] => paper.map((l, i) => ({ id: i + 1, text: typeof l === "string" ? l : l[0], style: typeof l === "string" ? "NORMAL_TEXT" : l[1], here: true }));

/** null = a change that's on acts on a paragraph that isn't there. */
function reference(paper: Item[], ops: Op[], on: (group: number) => boolean): Looks | null {
  const list = paper.map((p) => ({ ...p }));
  const last = new Map<number, Item>(); // the last thing put after paragraph n: the next one goes after that
  const put = (after: number, added: Item[]) => {
    const spot = last.get(after) ?? list.find((p) => p.id === after);
    list.splice(after > 0 && spot ? list.indexOf(spot) + 1 : 0, 0, ...added);
    if (after > 0) last.set(after, added[added.length - 1]);
  };
  for (const [group, op] of ops.entries()) {
    if (!on(group)) continue;
    if (op.op === "insert") {
      put(op.after!, op.paragraphs!.map((x) => ({ id: -1, text: x.text, style: x.style ?? "NORMAL_TEXT", here: true })));
      continue;
    }
    const p = list.find((x) => x.id === op.para);
    if (!p?.here) return null;
    if (op.op === "replace_text") p.text = p.text.replace(op.find!, op.replace!);
    else if (op.op === "rewrite_paragraph") p.text = op.text!;
    else if (op.op === "set_style") p.style = op.style!;
    else p.here = false; // delete, or the first half of a move
    if (op.op === "move") put(op.after!, [{ ...p, id: -1, here: true }]);
  }
  return list.filter((p) => p.here).map((p) => [p.text, p.style]);
}
// ---------------------------------------------------------------------------------------------------------------

/** The paper panel: read the paper, do the work on a copy, show it. Each change is named "round.number". */
async function panel(paper: Line[], rounds: Op[][], source: Source = { type: "gdoc", docId: "D" }) {
  const doc = new SimDoc(paper);
  fake.rounds = rounds.map((ops, r) => ops.map((o, i) => ({ ...o, why: `${r}.${i}` })));
  const r = await propose(async () => ({ title: "Paper", content: doc.content() }), "add to and edit my paper", source);
  if (!r.ok || !r.view) throw new Error("the panel showed no changes");
  const view = r.view;
  expect(view.groups.map((g) => g.why)).toEqual(rounds.flatMap((ops, k) => ops.map((_, i) => `${k}.${i}`)));
  /** The panel's own ids for the changes turned off. */
  const ids = (off: string[]) => view.groups.filter((g) => off.includes(g.why)).map((g) => g.id);
  return { doc, view, ids };
}
const shown = (rows: PaperView["rows"]) => rows.filter((r) => r.kind !== "removed").map((r) => r.text);
const named = (off: number[]) => off.map((i) => `0.${i}`);
/** Every on/off choice for n changes, as the list of those turned off. */
const everyChoice = (n: number) => Array.from({ length: 2 ** n }, (_, bits) => Array.from({ length: n }, (_, i) => i).filter((i) => bits & (1 << i)));

/** Plan on a copy, Accept what's on, Undo. Returns what went wrong ("" = nothing). */
async function roundTrip(paper: Line[], ops: Op[], off: number[]): Promise<string> {
  const on = (g: number) => !off.includes(g);
  const copy = new SimDoc(paper);
  const p = await applyPlan(copy.io(), plan(ops));
  const all = reference(items(paper), ops, () => true);
  const want = reference(items(paper), ops, on);
  const at = JSON.stringify({ paper, ops, off });
  if (p.skipped.length) return `planning skipped ${JSON.stringify(p.skipped)} ${at}`;
  if (!same(copy.paras(), all)) return `first preview: got ${JSON.stringify(texts(copy))} want ${JSON.stringify(all)} ${at}`;
  const doc = new SimDoc(paper);
  const w = await redoChanges(doc.io(), p.changes.filter((c) => on(c.group ?? 0)));
  if (!same(doc.paras(), want)) return `Accept: got ${JSON.stringify(doc.paras())} want ${JSON.stringify(want)} ${at}`;
  if (w.missed.length || !same(groupsOf(w.done), ops.map((_, i) => i).filter(on))) return `Accept counts: ${w.done.length} placed, ${w.missed.length} missed ${at}`;
  const u = await undoChanges(doc.io(), stored(w.done));
  if (!same(doc.full(), new SimDoc(paper).full())) return `Undo: got ${JSON.stringify(doc.paras())} ${at}`;
  if (u.missed || u.undone !== w.done.length) return `Undo counts: ${JSON.stringify(u)} for ${w.done.length} ${at}`;
  return "";
}

beforeEach(() => {
  fake.rounds = [];
  fake.aiCalls = 0;
  fake.clip = "";
  fake.html = "";
});

describe("the proven wrong papers", () => {
  const cases: { name: string; paper: string[]; ops: Op[]; off: number[]; want: string[] }[] = [
    { name: "1. a word fix and a delete on, a move off", paper: SPACED, ops: [fix(1, "Name", "Names"), move(5, 1), cut(3)], off: [1], want: ["Names", "", "", "Body.", "", "End."] },
    { name: "2. a move and an insert at the top on, an insert off", paper: ["", "Name", "", "Intro."], ops: [add(1, "N0"), move(4, 1), add(0, "N2")], off: [0], want: ["N2", "", "Intro.", "Name", ""] },
    { name: "3. a move to where an insert was turned off", paper: SPACED, ops: [add(2, "X"), move(5, 2)], off: [0], want: ["Name", "", "Body.", "Intro.", "", "", "End."] },
    { name: "4. only blank lines, the first insert off", paper: ["", ""], ops: [add(1, "A"), add(2, "B")], off: [0], want: ["", "", "B"] },
    { name: "5. no blank lines, two inserts at one spot, the first off", paper: PLAIN, ops: [add(1, "X"), add(1, "Y")], off: [0], want: ["Name", "Y", "Intro.", "Body.", "End."] },
    { name: "6. an insert after a paragraph whose delete is off", paper: ["Name", "Intro.", "Body."], ops: [cut(1), add(1, "Y")], off: [0], want: ["Name", "Y", "Intro.", "Body."] },
    { name: "7. deleting the second of two paragraphs that say the same", paper: REPEAT, ops: [cut(3)], off: [], want: ["Same.", "A.", "B."] },
    { name: "8. deleting the second blank line", paper: ["Name", "", "Intro.", "", "Body."], ops: [cut(4)], off: [], want: ["Name", "", "Intro.", "Body."] },
  ];
  for (const c of cases) {
    it(`the panel shows it right: ${c.name}`, async () => {
      const { view, ids } = await panel(c.paper, [c.ops]);
      expect(shown((await preview(view.id, ids(named(c.off))))!.rows)).toEqual(c.want);
    });
    it(`Accept: ${c.name}`, async () => {
      const { doc, view, ids } = await panel(c.paper, [c.ops]);
      const w = await applyToDoc(view.id, ids(named(c.off)), () => doc.io());
      expect({ paper: texts(doc), ok: w!.ok, missed: w!.missed }).toEqual({ paper: c.want, ok: true, missed: 0 });
    });
    it(`Undo: ${c.name}`, async () => {
      const { doc, view, ids } = await panel(c.paper, [c.ops]);
      const w = await applyToDoc(view.id, ids(named(c.off)), () => doc.io());
      const u = await undoChanges(doc.io(), stored(w!.done));
      expect({ paper: texts(doc), ...u }).toEqual({ paper: c.paper, undone: w!.done.length, missed: 0 });
      expect(doc.full()).toEqual(new SimDoc(c.paper).full());
    });
  }
});

describe("every on/off choice of a plan, through the panel", () => {
  const PLANS: { name: string; paper: Line[]; ops: Op[] }[] = [
    { name: "blank lines: fix, move, delete", paper: SPACED, ops: [fix(1, "Name", "Names"), move(5, 1), cut(3)] },
    { name: "blank lines: insert, move to the same spot, insert there again", paper: SPACED, ops: [add(2, "X"), move(5, 2), add(2, "Y")] },
    { name: "blank lines: insert, delete, move, fix", paper: SPACED, ops: [add(4, "X"), cut(3), move(7, 2), fix(5, "Body", "Bodies")] },
    { name: "blank lines: delete two blank lines, insert at both", paper: SPACED, ops: [cut(2), cut(4), add(2, "X"), add(4, "Y")] },
    { name: "blank lines: fill a blank line, delete, insert at the end", paper: SPACED, ops: [rewrite(4, "Filled."), cut(5), add(7, "X", "Y")] },
    { name: "blank lines: top insert, first paragraph moved, top move, delete", paper: SPACED, ops: [add(0, "X"), move(1, 4), move(7, 0), cut(6)] },
    { name: "no blank lines: two inserts at one spot, delete it", paper: PLAIN, ops: [add(1, "X"), add(1, "Y"), cut(1)] },
    { name: "no blank lines: delete, insert there, move there", paper: PLAIN, ops: [cut(1), add(1, "X"), move(4, 1)] },
    { name: "no blank lines: insert, move, delete, insert", paper: PLAIN, ops: [add(2, "X"), move(1, 3), cut(2), add(3, "Y")] },
    { name: "repeated text: delete one, fix another, insert", paper: REPEAT, ops: [cut(1), fix(3, "Same", "Other"), add(3, "X")] },
    { name: "repeated text: insert the same words again, delete, move", paper: REPEAT, ops: [add(4, "Same."), cut(3), move(1, 4)] },
    { name: "repeated text and blank lines: four changes", paper: REPEAT_SPACED, ops: [cut(3), heading(5), add(4, "X"), move(1, 5)] },
    { name: "only blank lines: three inserts", paper: BLANK, ops: [add(1, "A"), add(2, "B"), add(4, "C")] },
    { name: "only blank lines: insert, delete, insert, fill", paper: BLANK, ops: [add(2, "A"), cut(2), add(3, "B"), rewrite(4, "C")] },
    { name: "styles and shared words: two fixes in one paragraph, a heading moved, a delete", paper: STYLED, ops: [fix(4, "cat", "lion"), fix(4, "dog", "wolf"), move(6, 1), cut(3)] },
    { name: "styles and shared words: a fix, a rewrite, a heading, an insert", paper: STYLED, ops: [fix(7, "The dog", "A dog"), rewrite(4, "The dog saw the cat."), heading(3), add(6, "X")] },
  ];
  for (const c of PLANS) {
    it(c.name, async () => {
      const wrong: string[] = [];
      for (const off of everyChoice(c.ops.length)) {
        const on = (g: number) => !off.includes(g);
        const want = reference(items(c.paper), c.ops, on)!;
        const { doc, view, ids } = await panel(c.paper, [c.ops]);
        const look = shown((await preview(view.id, ids(named(off))))!.rows);
        if (!same(look, want.map((x) => x[0]))) wrong.push(`off ${off}: panel shows ${JSON.stringify(look)} want ${JSON.stringify(want)}`);
        if (off.length === c.ops.length) continue; // nothing on: nothing to accept
        const w = (await applyToDoc(view.id, ids(named(off)), () => doc.io()))!;
        if (!same(doc.paras(), want)) wrong.push(`off ${off}: Accept wrote ${JSON.stringify(doc.paras())} want ${JSON.stringify(want)}`);
        if (w.missed || !same(new Set(w.done.map((x) => x.why)).size, c.ops.length - off.length)) wrong.push(`off ${off}: Accept said ${w.done.length} placed, ${w.missed} missed`);
        const u = await undoChanges(doc.io(), stored(w.done));
        if (!same(doc.full(), new SimDoc(c.paper).full())) wrong.push(`off ${off}: Undo left ${JSON.stringify(doc.paras())}`);
        if (u.missed || u.undone !== w.done.length) wrong.push(`off ${off}: Undo said ${JSON.stringify(u)}`);
      }
      expect(wrong).toEqual([]);
    });
  }
});

/** A fixed list of "random" numbers: the same plans every run. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >> 8) % n;
  };
}
/** A random plan: a paragraph is fixed at most once, and nothing acts on it after it was deleted or moved. */
function randomOps(roll: (n: number) => number, paper: Line[], n: number): Op[] {
  const lines = items(paper);
  const gone = new Set<number>();
  const touched = new Set<number>();
  return Array.from({ length: n }, (_, i): Op => {
    const p = lines[roll(lines.length)];
    const after = roll(lines.length + 1);
    const kind = roll(6);
    const word = p.text.match(/\w+/)?.[0];
    if (!gone.has(p.id)) {
      if (kind === 0 || (kind === 1 && after !== p.id)) {
        gone.add(p.id);
        return kind === 0 ? cut(p.id) : move(p.id, after);
      }
      if (kind <= 3 && word && !touched.has(p.id)) {
        touched.add(p.id);
        return kind === 2 || p.style !== "NORMAL_TEXT" ? fix(p.id, word, `Zed${i}`) : heading(p.id);
      }
    }
    return kind === 4 ? add(after, `N${i}`, `M${i}`) : add(after, `N${i}`);
  });
}

describe("random plans, random changes turned off", () => {
  it("3,000 plans: every Accept is the right paper, every Undo is the original, nothing missed", async () => {
    const PAPERS: Line[][] = [SPACED, [...PLAIN, "More."], [...REPEAT, "C."], REPEAT_SPACED, [...BLANK, ""], STYLED, ["", "Name", "", "", "Intro.", ""]];
    const roll = dice(20261231);
    const wrong: string[] = [];
    for (let k = 0; k < 3000; k++) {
      const paper = PAPERS[roll(PAPERS.length)];
      const ops = randomOps(roll, paper, 1 + roll(4));
      const bad = await roundTrip(paper, ops, ops.map((_, i) => i).filter(() => roll(3) === 0));
      if (bad) wrong.push(bad);
    }
    expect({ wrong: wrong.length, first: wrong.slice(0, 3) }).toEqual({ wrong: 0, first: [] });
  }, 60_000);
});

describe("the right one of several that look the same", () => {
  it("a word that's in other paragraphs too is fixed in its own paragraph", async () => {
    expect(await roundTrip(["The cat sat.", "Then the dog sat.", "So the bird sat."], [fix(2, "the", "a"), fix(3, "sat", "flew")], [])).toBe("");
  });
  it("Undo of a word fix puts it back at its own spot in the sentence", async () => {
    expect(await roundTrip(["Name", "He saw a cat and the dog."], [fix(2, "the", "a")], [])).toBe("");
  });
  it("filling a blank line fills that line, and Undo empties it", async () => {
    expect(await roundTrip(SPACED, [rewrite(4, "Filled.")], [])).toBe("");
  });
  it("centering the second of two same paragraphs, with an earlier delete turned off", async () => {
    const p = await applyPlan(new SimDoc(REPEAT).io(), plan([cut(1), { op: "format", para: 3, format: { align: "CENTER" } }]));
    const doc = new SimDoc(REPEAT);
    const w = await redoChanges(doc.io(), p.changes.filter((c) => c.group !== 0));
    expect({ centered: doc.full().map((x) => x.ps.alignment === "CENTER"), done: w.done.length, missed: w.missed.length }).toEqual({ centered: [false, false, true, false], done: 1, missed: 0 });
    expect(await undoChanges(doc.io(), stored(w.done))).toEqual({ undone: 1, missed: 0 });
    expect(doc.full()).toEqual(new SimDoc(REPEAT).full());
  });
  it("double spacing the whole paper, with an insert turned off", async () => {
    const p = await applyPlan(new SimDoc(SPACED).io(), plan([add(2, "X"), { op: "format", target: "all", format: { lineSpacing: 200 } }]));
    const doc = new SimDoc(SPACED);
    const w = await redoChanges(doc.io(), p.changes.filter((c) => c.group !== 0));
    expect({ paper: texts(doc), spacing: doc.full().map((x) => x.ps.lineSpacing), missed: w.missed.length }).toEqual({ paper: SPACED, spacing: SPACED.map(() => 200), missed: 0 });
    expect(await undoChanges(doc.io(), stored(w.done))).toEqual({ undone: 1, missed: 0 });
    expect(doc.full()).toEqual(new SimDoc(SPACED).full());
  });
});

describe("the student edited between the plan and Accept", () => {
  type Out = { paper: string[]; placed: number[]; missed: number[] };
  // `can`: the results that are allowed (more than one only where the rule leaves it open: placed right, or missed)
  const cases: { name: string; paper: string[]; ops: Op[]; now: string[]; can: Out[] }[] = [
    { name: "the paragraph to fix was retyped", paper: SPACED, ops: [fix(3, "Intro", "Opening")], now: ["Name", "", "My own start.", "", "Body.", "", "End."], can: [{ paper: ["Name", "", "My own start.", "", "Body.", "", "End."], placed: [], missed: [0] }] },
    { name: "the paragraph to delete was retyped", paper: PLAIN, ops: [cut(2)], now: ["Name", "My own start.", "Body.", "End."], can: [{ paper: ["Name", "My own start.", "Body.", "End."], placed: [], missed: [0] }] },
    { name: "the paragraph to delete is gone, one that says the same is left", paper: REPEAT, ops: [cut(3)], now: ["Same.", "A.", "B."], can: [{ paper: ["Same.", "A.", "B."], placed: [], missed: [0] }] },
    { name: "the paragraph to fix is gone, one that says the same is left", paper: REPEAT, ops: [fix(3, "Same", "Other")], now: ["Same.", "A.", "B."], can: [{ paper: ["Same.", "A.", "B."], placed: [], missed: [0] }] },
    { name: "the blank line to delete is gone, other blank lines are left", paper: SPACED, ops: [cut(4)], now: ["Name", "", "Intro.", "Body.", "", "End."], can: [{ paper: ["Name", "", "Intro.", "Body.", "", "End."], placed: [], missed: [0] }] },
    { name: "the paragraph to move was deleted", paper: SPACED, ops: [move(5, 1)], now: ["Name", "", "Intro.", "", "", "End."], can: [{ paper: ["Name", "", "Intro.", "", "", "End."], placed: [], missed: [0] }] },
    { name: "the paragraph to move was retyped", paper: PLAIN, ops: [move(3, 1)], now: ["Name", "Intro.", "My own middle.", "End."], can: [{ paper: ["Name", "Intro.", "My own middle.", "End."], placed: [], missed: [0] }] },
    { name: "the paragraphs on both sides of an insert are gone", paper: PLAIN, ops: [add(2, "NEW")], now: ["Name", "Mine.", "End."], can: [{ paper: ["Name", "Mine.", "End."], placed: [], missed: [0] }] },
    { name: "only blank lines are left", paper: SPACED, ops: [add(4, "NEW")], now: ["", "", ""], can: [{ paper: ["", "", ""], placed: [], missed: [0] }] },
    { name: "a lost change doesn't stop the others", paper: SPACED, ops: [fix(3, "Intro", "Opening"), add(5, "NEW")], now: ["Name", "", "My own start.", "", "Body.", "", "End."], can: [{ paper: ["Name", "", "My own start.", "", "Body.", "NEW", "", "End."], placed: [1], missed: [0] }] },
    { name: "a line typed at the very top: an insert at the top goes above it", paper: SPACED, ops: [add(0, "NEW")], now: ["My line.", ...SPACED], can: [{ paper: ["NEW", "My line.", ...SPACED], placed: [0], missed: [] }] },
    {
      name: "the paragraph an insert goes after was deleted: in the gap it left, or missed", paper: SPACED, ops: [add(3, "NEW")], now: ["Name", "", "", "Body.", "", "End."],
      can: [{ paper: ["Name", "", "NEW", "", "Body.", "", "End."], placed: [0], missed: [] }, { paper: ["Name", "", "", "Body.", "", "End."], placed: [], missed: [0] }],
    },
    {
      name: "the blank line an insert goes after was deleted: in the gap it left, or missed", paper: SPACED, ops: [add(4, "NEW")], now: ["Name", "", "Intro.", "Body.", "", "End."],
      can: [{ paper: ["Name", "", "Intro.", "NEW", "Body.", "", "End."], placed: [0], missed: [] }, { paper: ["Name", "", "Intro.", "Body.", "", "End."], placed: [], missed: [0] }],
    },
    {
      name: "another paragraph that says the same was typed at the top: the right one, or missed", paper: REPEAT, ops: [cut(3)], now: ["Same.", ...REPEAT],
      can: [{ paper: ["Same.", "Same.", "A.", "B."], placed: [0], missed: [] }, { paper: ["Same.", ...REPEAT], placed: [], missed: [0] }],
    },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const p = await applyPlan(new SimDoc(c.paper).io(), plan(c.ops));
      expect(p.skipped).toEqual([]);
      const doc = new SimDoc(c.now);
      const w = await redoChanges(doc.io(), p.changes);
      expect(c.can).toContainEqual({ paper: texts(doc), placed: groupsOf(w.done), missed: groupsOf(w.missed) });
      const u = await undoChanges(doc.io(), stored(w.done));
      expect({ paper: texts(doc), ...u }).toEqual({ paper: c.now, undone: w.done.length, missed: 0 });
    });
  }
  it("the panel's counts are true: one placed, one missed", async () => {
    const { view } = await panel(REPEAT, [[cut(3), add(2, "NEW")]]);
    const doc = new SimDoc(["Same.", "A.", "B."]);
    const w = await applyToDoc(view.id, [], () => doc.io());
    expect({ paper: texts(doc), ok: w!.ok, done: w!.done.map((x) => x.why), missed: w!.missed }).toEqual({ paper: ["Same.", "A.", "NEW", "B."], ok: true, done: ["0.1"], missed: 1 });
  });

  // The reference again, starting from the paper as the student left it: whatever Accept says it placed must be
  // exactly there, and everything else must be untouched.
  type Edit = "top" | "end" | "deleted" | "retyped";
  function edited(paper: string[], edit: Edit, at: number): Item[] {
    const list = items(paper);
    const mine: Item = { id: -2, text: "Mine now.", style: "NORMAL_TEXT", here: true };
    if (edit === "top") return [mine, ...list];
    if (edit === "end") return [...list, mine];
    list[at].here = false;
    if (edit === "retyped") list.splice(at, 0, mine);
    return list;
  }
  for (const edit of ["top", "end", "deleted", "retyped"] as Edit[]) {
    it(`600 random plans, ${edit === "top" || edit === "end" ? `a line typed at the ${edit}: all placed right` : `a paragraph ${edit}: placed right or missed, never wrong`}`, async () => {
      const roll = dice(77);
      const wrong: string[] = [];
      for (let k = 0; k < 600; k++) {
        const paper = roll(2) ? SPACED : PLAIN;
        const ops = randomOps(roll, paper, 1 + roll(3));
        const off = ops.map((_, i) => i).filter(() => roll(4) === 0);
        const full = paper.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
        const now = edited(paper, edit, full[roll(full.length)]);
        const lines = now.filter((x) => x.here).map((x) => x.text);
        const p = await applyPlan(new SimDoc(paper).io(), plan(ops));
        const keep = p.changes.filter((c) => !off.includes(c.group ?? 0));
        const doc = new SimDoc(lines);
        const w = await redoChanges(doc.io(), keep);
        const placed = groupsOf(w.done);
        const lost = groupsOf(w.missed);
        const at = JSON.stringify({ lines, ops, off, placed, lost, got: texts(doc) });
        if (!same(doc.paras(), reference(now, ops, (g) => placed.includes(g)))) wrong.push(`wrong paper ${at}`);
        else if (placed.some((g) => lost.includes(g)) || w.done.length + w.missed.length !== keep.length) wrong.push(`half a change, or a false count ${at}`);
        else if ((edit === "top" || edit === "end") && lost.length) wrong.push(`missed ${at}`);
        else {
          await undoChanges(doc.io(), stored(w.done));
          if (!same(texts(doc), lines)) wrong.push(`Undo left ${JSON.stringify(texts(doc))} ${at}`);
        }
      }
      expect({ wrong: wrong.length, first: wrong.slice(0, 3) }).toEqual({ wrong: 0, first: [] });
    }, 30_000);
  }
});

describe("the student edited between Accept and Undo", () => {
  // `after`: the paper Accept wrote; `now`: what the student made of it; `left`: the paper after Undo
  const cases: { name: string; paper: string[]; ops: Op[]; off?: number[]; after: string[]; now: string[]; left: string[]; undone: number; missed: boolean }[] = [
    { name: "a fixed paragraph was retyped: left alone", paper: SPACED, ops: [fix(3, "Intro", "Opening")], after: ["Name", "", "Opening.", "", "Body.", "", "End."], now: ["Name", "", "My own start.", "", "Body.", "", "End."], left: ["Name", "", "My own start.", "", "Body.", "", "End."], undone: 0, missed: true },
    { name: "an added paragraph was edited: the student's words stay", paper: PLAIN, ops: [add(2, "N1", "N2")], after: ["Name", "Intro.", "N1", "N2", "Body.", "End."], now: ["Name", "Intro.", "N1 and more of mine.", "N2", "Body.", "End."], left: ["Name", "Intro.", "N1 and more of mine.", "N2", "Body.", "End."], undone: 0, missed: true },
    { name: "an added paragraph was deleted: the student's own one that says the same stays", paper: REPEAT, ops: [add(4, "Same.")], after: [...REPEAT, "Same."], now: REPEAT, left: REPEAT, undone: 0, missed: true },
    { name: "a moved paragraph was deleted: it doesn't come back", paper: SPACED, ops: [move(5, 1)], after: ["Name", "Body.", "", "Intro.", "", "", "End."], now: ["Name", "", "Intro.", "", "", "End."], left: ["Name", "", "Intro.", "", "", "End."], undone: 0, missed: true },
    { name: "a moved paragraph was retyped: it stays, and the old one doesn't come back", paper: PLAIN, ops: [move(3, 1)], after: ["Name", "Body.", "Intro.", "End."], now: ["Name", "My own middle.", "Intro.", "End."], left: ["Name", "My own middle.", "Intro.", "End."], undone: 0, missed: true },
    { name: "both neighbours of a deleted paragraph are gone: it isn't put anywhere", paper: PLAIN, ops: [cut(3)], after: ["Name", "Intro.", "End."], now: ["Name", "Mine.", "Also mine."], left: ["Name", "Mine.", "Also mine."], undone: 0, missed: true },
    { name: "a lost change doesn't stop the others", paper: SPACED, ops: [fix(1, "Name", "Names"), add(5, "NEW")], after: ["Names", "", "Intro.", "", "Body.", "NEW", "", "End."], now: ["Me", "", "Intro.", "", "Body.", "NEW", "", "End."], left: ["Me", "", "Intro.", "", "Body.", "", "End."], undone: 1, missed: true },
    { name: "a line typed at the very top stays there", paper: SPACED, ops: [fix(1, "Name", "Names"), move(5, 1), cut(3)], off: [1], after: ["Names", "", "", "Body.", "", "End."], now: ["My line.", "Names", "", "", "Body.", "", "End."], left: ["My line.", ...SPACED], undone: 2, missed: false },
    { name: "a line typed above an insert at the top: only the insert goes", paper: SPACED, ops: [add(0, "NEW")], after: ["NEW", ...SPACED], now: ["My line.", "NEW", ...SPACED], left: ["My line.", ...SPACED], undone: 1, missed: false },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const p = await applyPlan(new SimDoc(c.paper).io(), plan(c.ops));
      const written = new SimDoc(c.paper);
      const w = await redoChanges(written.io(), p.changes.filter((x) => !c.off?.includes(x.group ?? 0)));
      expect(texts(written)).toEqual(c.after);
      const doc = new SimDoc(c.now);
      const u = await undoChanges(doc.io(), stored(w.done));
      expect({ paper: texts(doc), undone: u.undone, missed: u.missed > 0 }).toEqual({ paper: c.left, undone: c.undone, missed: c.missed });
    });
  }
  it("a deleted paragraph next to one that's in the paper twice: back at its own spot, or missed", async () => {
    const paper = [...REPEAT, "C."];
    const p = await applyPlan(new SimDoc(paper).io(), plan([cut(4)]));
    const w = await redoChanges(new SimDoc(paper).io(), p.changes);
    const now = ["My line.", "Same.", "A.", "Same.", "C."];
    const doc = new SimDoc(now);
    const u = await undoChanges(doc.io(), stored(w.done));
    expect([{ paper: ["My line.", ...paper], undone: 1, missed: 0 }, { paper: now, undone: 0, missed: 1 }]).toContainEqual({ paper: texts(doc), ...u });
  });
});

describe("a second and third round of changes (numbered on the paper as the first round left it)", () => {
  // `want`: the paper for each set of changes turned off
  const cases: { name: string; paper: string[]; rounds: Op[][]; want: [off: string[], paper: string[]][] }[] = [
    {
      name: "an insert after a first-round insert", paper: PLAIN, rounds: [[add(1, "X")], [add(2, "Y")]],
      want: [[[], ["Name", "X", "Y", "Intro.", "Body.", "End."]], [["0.0"], ["Name", "Y", "Intro.", "Body.", "End."]], [["1.0"], ["Name", "X", "Intro.", "Body.", "End."]]],
    },
    {
      name: "the same below a blank line", paper: SPACED, rounds: [[add(4, "X")], [add(5, "Y")]],
      want: [[[], ["Name", "", "Intro.", "", "X", "Y", "Body.", "", "End."]], [["0.0"], ["Name", "", "Intro.", "", "Y", "Body.", "", "End."]], [["1.0"], ["Name", "", "Intro.", "", "X", "Body.", "", "End."]]],
    },
    {
      name: "a move to after a first-round insert", paper: SPACED, rounds: [[add(2, "X")], [move(8, 3)]],
      want: [[[], ["Name", "", "X", "End.", "Intro.", "", "Body.", ""]], [["0.0"], ["Name", "", "End.", "Intro.", "", "Body.", ""]], [["1.0"], ["Name", "", "X", "Intro.", "", "Body.", "", "End."]]],
    },
    {
      name: "an insert after the blank line below a first-round delete", paper: SPACED, rounds: [[cut(3)], [add(3, "Y")]],
      want: [[[], ["Name", "", "", "Y", "Body.", "", "End."]], [["0.0"], ["Name", "", "Intro.", "", "Y", "Body.", "", "End."]], [["1.0"], ["Name", "", "", "Body.", "", "End."]]],
    },
    {
      name: "a word fix in a paragraph the first round moved", paper: SPACED, rounds: [[move(5, 1)], [fix(2, "Body", "Bodies")]],
      want: [[[], ["Name", "Bodies.", "", "Intro.", "", "", "End."]], [["0.0"], ["Name", "", "Intro.", "", "Bodies.", "", "End."]], [["1.0"], ["Name", "Body.", "", "Intro.", "", "", "End."]]],
    },
    {
      name: "a delete of the second of two same paragraphs, after a first-round insert", paper: REPEAT, rounds: [[add(1, "Same.")], [cut(4)]],
      want: [[[], ["Same.", "Same.", "A.", "B."]], [["0.0"], ["Same.", "A.", "B."]], [["1.0"], ["Same.", "Same.", "A.", "Same.", "B."]]],
    },
    {
      name: "three rounds, each insert after the one before", paper: SPACED, rounds: [[add(2, "X")], [add(3, "Y")], [add(4, "Z")]],
      want: [
        [[], ["Name", "", "X", "Y", "Z", "Intro.", "", "Body.", "", "End."]],
        [["0.0"], ["Name", "", "Y", "Z", "Intro.", "", "Body.", "", "End."]],
        [["1.0"], ["Name", "", "X", "Z", "Intro.", "", "Body.", "", "End."]],
        [["0.0", "1.0"], ["Name", "", "Z", "Intro.", "", "Body.", "", "End."]],
        [["0.0", "2.0"], ["Name", "", "Y", "Intro.", "", "Body.", "", "End."]],
      ],
    },
  ];
  for (const c of cases) {
    for (const [off, want] of c.want) {
      it(`${c.name}, ${off.length ? `off: ${off.join(" and ")}` : "all on"}`, async () => {
        const { doc, view, ids } = await panel(c.paper, c.rounds);
        expect(shown((await preview(view.id, ids(off)))!.rows)).toEqual(want);
        const w = await applyToDoc(view.id, ids(off), () => doc.io());
        expect({ paper: texts(doc), missed: w!.missed }).toEqual({ paper: want, missed: 0 });
        const u = await undoChanges(doc.io(), stored(w!.done));
        expect({ paper: texts(doc), ...u }).toEqual({ paper: c.paper, undone: w!.done.length, missed: 0 });
      });
    }
  }
  it("deleting a first-round insert that's turned off leaves the paper as it was", async () => {
    const { doc, view, ids } = await panel(SPACED, [[add(2, "X"), fix(5, "Body", "Bodies")], [cut(3)]]);
    await applyToDoc(view.id, ids(["0.0"]), () => doc.io());
    expect(texts(doc)).toEqual(["Name", "", "Intro.", "", "Bodies.", "", "End."]);
  });
});

describe("pasted text and Word files come back out right for any choice", () => {
  const CASES: { name: string; paper: string[]; ops: Op[] }[] = [
    { name: "blank lines", paper: SPACED, ops: [add(2, "X"), move(5, 2), cut(3)] },
    { name: "no blank lines", paper: PLAIN, ops: [add(1, "X"), add(1, "Y"), cut(1)] },
    { name: "repeated text", paper: REPEAT, ops: [cut(3), add(3, "X")] },
    { name: "only blank lines", paper: ["", "", ""], ops: [add(1, "A"), add(2, "B")] },
  ];
  const none = async (): Promise<never> => { throw new Error("no Google here"); };
  const OUT: { to: "google" | "copy" | "word"; get: (id: string, off: number[]) => Promise<string[]> }[] = [
    {
      to: "google",
      get: async (id, off) => {
        const made = new SimDoc([""]);
        expect((await exportText(id, off, "google", { create: async () => ({ id: "G", url: "u" }), io: () => made.io() })).ok).toBe(true);
        return texts(made);
      },
    },
    {
      to: "copy",
      get: async (id, off) => {
        expect((await exportText(id, off, "copy", { create: none, io: () => new SimDoc([""]).io() })).ok).toBe(true);
        return fake.clip.split("\n");
      },
    },
    {
      to: "word",
      get: async (id, off) => {
        expect((await exportText(id, off, "word", { create: none, io: () => new SimDoc([""]).io() })).ok).toBe(true);
        return [...fake.html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace("&nbsp;", ""));
      },
    },
  ];
  for (const c of CASES) {
    for (const out of OUT) {
      it(`${c.name}, to ${out.to}`, async () => {
        const wrong: string[] = [];
        for (const off of everyChoice(c.ops.length)) {
          const want = reference(items(c.paper), c.ops, (g) => !off.includes(g))!.map((x) => x[0]);
          const { view, ids } = await panel(c.paper, [c.ops], { type: "text", file: "/papers/paper.docx" });
          const got = await out.get(view.id, ids(named(off)));
          if (!same(got, want)) wrong.push(`off ${off}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
        }
        expect(wrong).toEqual([]);
      });
    }
  }
});

describe("nothing is written before Accept", () => {
  it("the plan and the previews leave the doc alone, and only the plan asks the AI", async () => {
    const net = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    try {
      const { doc, view, ids } = await panel(SPACED, [[add(2, "X"), move(5, 2)]]);
      const asked = fake.aiCalls;
      await preview(view.id, []);
      await preview(view.id, ids(["0.0"]));
      expect({ writes: doc.revisions, paper: texts(doc) }).toEqual({ writes: 0, paper: SPACED });
      const w = await applyToDoc(view.id, [], () => doc.io());
      expect(doc.revisions).toBeGreaterThan(0);
      await undoChanges(doc.io(), stored(w!.done));
      expect({ asked, askedAfter: fake.aiCalls, net: net.mock.calls.length }).toEqual({ asked: 2, askedAfter: 2, net: 0 });
    } finally {
      net.mockRestore();
    }
  });
});

describe("a long paper: 1,000 paragraphs, 100 inserts", () => {
  const paper = Array.from({ length: 1000 }, (_, i) => (i % 2 ? "" : `Paragraph number ${i} with some words in it.`));
  const ops = Array.from({ length: 100 }, (_, i) => add(10 * (i + 1), `New ${i}`));
  const LIMIT = 6000; // all three together take under 2 seconds today
  it("planning, Accept and Undo are each quick enough", async () => {
    const time = async <T>(f: () => Promise<T>): Promise<[T, number]> => {
      const t = performance.now();
      return [await f(), performance.now() - t];
    };
    const [p, planned] = await time(() => applyPlan(new SimDoc(paper).io(), plan(ops)));
    const doc = new SimDoc(paper);
    const [w, accepted] = await time(() => redoChanges(doc.io(), p.changes));
    const [, undone] = await time(() => undoChanges(doc.io(), stored(w.done)));
    expect(planned).toBeLessThan(LIMIT);
    expect(accepted).toBeLessThan(LIMIT);
    expect(undone).toBeLessThan(LIMIT);
  }, 60_000);
  it("and right, with every other insert turned off", async () => {
    expect(await roundTrip(paper, ops, ops.map((_, i) => i).filter((i) => i % 2)).then((bad) => bad.slice(0, 200))).toBe("");
  }, 60_000);
});

describe("Undo of changes saved before this fix (their text and the text above them, no place)", () => {
  // written out as the old app saved them
  const cases: { name: string; now: string[]; saved: Change[]; left: string[]; undone: number; missed: number | "some" }[] = [
    { name: "a delete below a blank line: missed, not put at the top", now: ["Name", "", "", "Body."], saved: [{ op: "delete", find: "Intro.", replace: "", why: "", kind: "cut", anchor: "", styles: ["NORMAL_TEXT"], group: 0 }], left: ["Name", "", "", "Body."], undone: 0, missed: 1 },
    { name: "a delete of the first paragraph: the same empty note, so missed too", now: ["", "Intro.", "Body."], saved: [{ op: "delete", find: "Name", replace: "", why: "", kind: "cut", anchor: "", styles: ["NORMAL_TEXT"], group: 0 }], left: ["", "Intro.", "Body."], undone: 0, missed: 1 },
    { name: "a delete below text that's in the paper twice: missed", now: ["Same.", "A.", "Same.", "C."], saved: [{ op: "delete", find: "B.", replace: "", why: "", kind: "cut", anchor: "Same.", styles: ["NORMAL_TEXT"], group: 0 }], left: ["Same.", "A.", "Same.", "C."], undone: 0, missed: 1 },
    {
      name: "a move from below a blank line: stays where it is, whole", now: ["Name", "Body.", "", "Intro.", "", "End."],
      saved: [
        { op: "delete", find: "Body.", replace: "", why: "", kind: "move", anchor: "", styles: ["NORMAL_TEXT"], oldRuns: [], oldProps: {}, oldList: null, group: 0 },
        { op: "insert", find: "", replace: "Body.", why: "", kind: "move", anchor: "Name", styles: ["NORMAL_TEXT"], oldRuns: [], oldProps: {}, oldList: null, anchorIndex: 1, group: 0 },
      ],
      left: ["Name", "Body.", "", "Intro.", "", "End."], undone: 0, missed: "some",
    },
    { name: "a lost one doesn't stop the others", now: ["Name", "", "", "Bodies."], saved: [{ op: "delete", find: "Intro.", replace: "", why: "", kind: "cut", anchor: "", styles: ["NORMAL_TEXT"], group: 0 }, { op: "replace", find: "Body", replace: "Bodies", why: "", kind: "edit", oldRuns: [], group: 1 }], left: ["Name", "", "", "Body."], undone: 1, missed: 1 },
    { name: "a delete below text that's there once: back in its place", now: ["Name", "", "Body."], saved: [{ op: "delete", find: "Intro.", replace: "", why: "", kind: "cut", anchor: "Name", styles: ["NORMAL_TEXT"], group: 0 }], left: ["Name", "Intro.", "", "Body."], undone: 1, missed: 0 },
    { name: "an insert below text that's there once: taken out", now: ["Name", "NEW", "", "Body."], saved: [{ op: "insert", find: "", replace: "NEW", why: "", kind: "add", anchor: "Name", styles: ["NORMAL_TEXT"], anchorIndex: 1, group: 0 }], left: ["Name", "", "Body."], undone: 1, missed: 0 },
    {
      name: "a move between lines of text: moved back", now: ["Name", "Body.", "Intro.", "End."],
      saved: [
        { op: "delete", find: "Body.", replace: "", why: "", kind: "move", anchor: "Intro.", styles: ["NORMAL_TEXT"], oldRuns: [], oldProps: {}, oldList: null, group: 0 },
        { op: "insert", find: "", replace: "Body.", why: "", kind: "move", anchor: "Name", styles: ["NORMAL_TEXT"], oldRuns: [], oldProps: {}, oldList: null, anchorIndex: 1, group: 0 },
      ],
      left: PLAIN, undone: 2, missed: 0,
    },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const doc = new SimDoc(c.now);
      const u = await undoChanges(doc.io(), stored(c.saved));
      expect({ paper: texts(doc), undone: u.undone, missed: c.missed === "some" ? (u.missed > 0 ? "some" : 0) : u.missed }).toEqual({ paper: c.left, undone: c.undone, missed: c.missed });
    });
  }
});
