// A change placed below a blank line lands at its own spot, on Accept and on Undo, never at the top of the paper.
// Every expected paper below is written out by hand ("" = a blank line). Everything runs the real code: the plan is
// applied to a copy (what the student sees first), then replayed on the "real" doc (Accept), then taken back (Undo).
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ ops: [] as unknown[], clip: "" }));
vi.mock("electron", () => ({
  clipboard: { writeText: async (s: string) => { fake.clip = s; } },
  shell: { openExternal: async () => {}, showItemInFolder: () => {} },
  app: { getPath: () => "/tmp" },
}));
// no real AI: the plan is the one the test sets, and the check says it's done
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in tests" }),
  callTool: async (_body: unknown, name: string) =>
    name === "doc_plan"
      ? { ok: true, data: { understood: "", answer: "", summary: "Done.", cant: "", notes: [], ops: fake.ops } }
      : { ok: true, data: { done: true, missing: "", extra: "" } },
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

type Paper = (string | [string, string])[];
type Case = { name: string; paper: Paper; ops: Op[]; want: string[] };

const plan = (ops: Op[]): Plan => ({ understood: "", answer: "", ops, summary: "", cant: "", notes: [] });
const texts = (d: SimDoc) => d.full().map((p) => p.text);
const add = (after: number, ...lines: string[]): Op => ({ op: "insert", after, paragraphs: lines.map((text) => ({ text })) });
const cut = (para: number): Op => ({ op: "delete", para });
const move = (para: number, after: number): Op => ({ op: "move", para, after });
/** What was written goes to the panel and back before an Undo, as plain data. */
const wire = (c: Change[]): Change[] => JSON.parse(JSON.stringify(c)) as Change[];

//              P1      P2  P3        P4  P5       P6  P7
const SPACED = ["Name", "", "Intro.", "", "Body.", "", "End."];
//               P1      P2  P3  P4        P5  P6  P7       P8
const DOUBLED = ["Name", "", "", "Intro.", "", "", "Body.", "End."];
//                 P1  P2      P3  P4        P5
const BLANK_TOP = ["", "Name", "", "Intro.", "Body."];
//             P1      P2        P3       P4
const PLAIN = ["Name", "Intro.", "Body.", "End."];

const INSERTS: Case[] = [
  { name: "insert after the first blank line", paper: SPACED, ops: [add(2, "NEW")], want: ["Name", "", "NEW", "Intro.", "", "Body.", "", "End."] },
  { name: "insert after a later blank line", paper: SPACED, ops: [add(4, "NEW")], want: ["Name", "", "Intro.", "", "NEW", "Body.", "", "End."] },
  { name: "insert two paragraphs after a blank line", paper: SPACED, ops: [add(4, "N1", "N2")], want: ["Name", "", "Intro.", "", "N1", "N2", "Body.", "", "End."] },
  { name: "two inserts after the same blank line stay in order", paper: SPACED, ops: [add(4, "N1"), add(4, "N2")], want: ["Name", "", "Intro.", "", "N1", "N2", "Body.", "", "End."] },
  { name: "insert between two blank lines in a row", paper: DOUBLED, ops: [add(2, "NEW")], want: ["Name", "", "NEW", "", "Intro.", "", "", "Body.", "End."] },
  { name: "insert after the second of two blank lines", paper: DOUBLED, ops: [add(3, "NEW")], want: ["Name", "", "", "NEW", "Intro.", "", "", "Body.", "End."] },
  { name: "insert between a later pair of blank lines", paper: DOUBLED, ops: [add(5, "NEW")], want: ["Name", "", "", "Intro.", "", "NEW", "", "Body.", "End."] },
  { name: "insert after a later pair of blank lines", paper: DOUBLED, ops: [add(6, "NEW")], want: ["Name", "", "", "Intro.", "", "", "NEW", "Body.", "End."] },
  { name: "insert after the blank line a paper starts with", paper: BLANK_TOP, ops: [add(1, "NEW")], want: ["", "NEW", "Name", "", "Intro.", "Body."] },
  { name: "insert after a later blank line when the paper starts with one", paper: BLANK_TOP, ops: [add(3, "NEW")], want: ["", "Name", "", "NEW", "Intro.", "Body."] },
  { name: "insert after a blank line at the very end", paper: ["Name", "", "Intro.", ""], ops: [add(4, "NEW")], want: ["Name", "", "Intro.", "", "NEW"] },
];
const MOVES: Case[] = [
  { name: "move up to after a blank line", paper: SPACED, ops: [move(7, 2)], want: ["Name", "", "End.", "Intro.", "", "Body.", ""] },
  { name: "move down to after a blank line", paper: SPACED, ops: [move(3, 4)], want: ["Name", "", "", "Intro.", "Body.", "", "End."] },
  { name: "move the first paragraph to after a blank line", paper: SPACED, ops: [move(1, 4)], want: ["", "Intro.", "", "Name", "Body.", "", "End."] },
  { name: "move to between two blank lines in a row", paper: DOUBLED, ops: [move(7, 2)], want: ["Name", "", "Body.", "", "Intro.", "", "", "End."] },
  { name: "move to after the blank line a paper starts with", paper: BLANK_TOP, ops: [move(5, 1)], want: ["", "Body.", "Name", "", "Intro."] },
  { name: "move from below a blank line to after a text line", paper: SPACED, ops: [move(5, 1)], want: ["Name", "Body.", "", "Intro.", "", "", "End."] },
  { name: "move from below a blank line to the very top", paper: SPACED, ops: [move(5, 0)], want: ["Body.", "Name", "", "Intro.", "", "", "End."] },
];
const DELETES: Case[] = [
  { name: "delete below the first blank line", paper: SPACED, ops: [cut(3)], want: ["Name", "", "", "Body.", "", "End."] },
  { name: "delete below a later blank line", paper: SPACED, ops: [cut(5)], want: ["Name", "", "Intro.", "", "", "End."] },
  { name: "delete the last paragraph, below a blank line", paper: SPACED, ops: [cut(7)], want: ["Name", "", "Intro.", "", "Body.", ""] },
  { name: "delete below two blank lines in a row", paper: DOUBLED, ops: [cut(4)], want: ["Name", "", "", "", "", "Body.", "End."] },
  { name: "delete below the blank line a paper starts with", paper: BLANK_TOP, ops: [cut(2)], want: ["", "", "Intro.", "Body."] },
];
const SEVERAL: Case[] = [
  { name: "inserts after three different blank lines", paper: SPACED, ops: [add(2, "A"), add(4, "B"), add(6, "C")], want: ["Name", "", "A", "Intro.", "", "B", "Body.", "", "C", "End."] },
  { name: "an insert, a delete and a move, all below blank lines", paper: SPACED, ops: [add(2, "A"), cut(5), move(7, 4)], want: ["Name", "", "A", "Intro.", "", "End.", ""] },
  { name: "two deletes, each below its own blank line", paper: SPACED, ops: [cut(3), cut(5)], want: ["Name", "", "", "", "End."] },
  { name: "a word fix next to the blank line, then an insert after it", paper: SPACED, ops: [{ op: "replace_text", para: 5, find: "Body", replace: "Bodies" }, add(4, "NEW")], want: ["Name", "", "Intro.", "", "NEW", "Bodies.", "", "End."] },
  { name: "deletes and an insert around pairs of blank lines", paper: DOUBLED, ops: [cut(4), add(6, "NEW"), cut(7)], want: ["Name", "", "", "", "", "NEW", "End."] },
];
const LOOKS: Case = {
  name: "a heading below a blank line is moved to after another blank line",
  paper: [["Name", "TITLE"], "", "Intro.", "", ["Section", "HEADING_1"], "Body."],
  ops: [move(5, 2)],
  want: ["Name", "", "Section", "Intro.", "", "Body."],
};
const BLANK_CASES = [...INSERTS, ...MOVES, ...DELETES, ...SEVERAL, LOOKS];

/** The first preview (a copy) and then Accept on the real doc. */
async function accept(c: Case) {
  const copy = new SimDoc(c.paper);
  const real = new SimDoc(c.paper);
  const p = await applyPlan(copy.io(), plan(c.ops));
  expect(p.skipped).toEqual([]);
  expect(texts(copy)).toEqual(c.want); // the first preview shows it at its own spot
  const w = await redoChanges(real.io(), p.changes);
  return { copy, real, w };
}
async function acceptLandsRight(c: Case) {
  const { copy, real, w } = await accept(c);
  expect(w.missed).toEqual([]);
  expect(texts(real)).toEqual(c.want);
  expect(real.full()).toEqual(copy.full()); // looks included
}
async function undoRestores(c: Case) {
  const { real, w } = await accept(c);
  const u = await undoChanges(real.io(), wire(w.done));
  expect(u).toEqual({ undone: w.done.length, missed: 0 });
  expect(texts(real)).toEqual(new SimDoc(c.paper).full().map((p) => p.text));
  expect(real.full()).toEqual(new SimDoc(c.paper).full());
}

/** The same through the paper panel: read the paper, do the work on a copy, show it. */
async function panel(paper: Paper, ops: Op[], source: Source): Promise<{ doc: SimDoc; view: PaperView }> {
  const doc = new SimDoc(paper);
  fake.ops = ops.map((o, i) => ({ ...o, why: `change ${i}` }));
  const r = await propose(async () => ({ title: "Paper", content: doc.content() }), "edit my paper", source);
  if (!r.ok || !r.view) throw new Error("the panel showed no changes");
  return { doc, view: r.view };
}
const shown = (rows: PaperView["rows"]) => rows.filter((r) => r.kind !== "removed").map((r) => r.text);

beforeEach(() => {
  fake.ops = [];
  fake.clip = "";
});

describe("R1: Accept writes what the first preview showed, on a paper with blank lines", () => {
  for (const c of BLANK_CASES) it(c.name, () => acceptLandsRight(c));
});

describe("R2: Undo after Accept gives back the original paper exactly", () => {
  for (const c of BLANK_CASES) it(c.name, () => undoRestores(c));
});

describe("R3: with some changes turned off, the rest still land at their own spots", () => {
  const TWO_ADDS = [add(2, "A"), add(4, "B")];
  const CUT_ADD = [cut(3), add(4, "NEW")];
  const FIX_ADD: Op[] = [{ op: "replace_text", para: 3, find: "Intro", replace: "Opening" }, add(4, "NEW")];
  const ADD_CUT = [add(2, "A"), cut(5)];
  // `off`: the changes turned off, by their place in the plan
  const cases: (Case & { off: number[] })[] = [
    { name: "two inserts after two blank lines, only the second on", paper: SPACED, ops: TWO_ADDS, off: [0], want: ["Name", "", "Intro.", "", "B", "Body.", "", "End."] },
    { name: "two inserts after two blank lines, only the first on", paper: SPACED, ops: TWO_ADDS, off: [1], want: ["Name", "", "A", "Intro.", "", "Body.", "", "End."] },
    { name: "an earlier delete off, the insert after a blank line on", paper: SPACED, ops: CUT_ADD, off: [0], want: ["Name", "", "Intro.", "", "NEW", "Body.", "", "End."] },
    { name: "an earlier delete on, the insert after a blank line on", paper: SPACED, ops: CUT_ADD, off: [], want: ["Name", "", "", "NEW", "Body.", "", "End."] },
    { name: "a word fix next to the blank line off, the insert on", paper: SPACED, ops: FIX_ADD, off: [0], want: ["Name", "", "Intro.", "", "NEW", "Body.", "", "End."] },
    { name: "an earlier insert off, the move to after a blank line on", paper: SPACED, ops: [add(2, "A"), move(7, 4)], off: [0], want: ["Name", "", "Intro.", "", "End.", "Body.", ""] },
    { name: "an earlier insert off, the delete below a blank line on", paper: SPACED, ops: ADD_CUT, off: [0], want: ["Name", "", "Intro.", "", "", "End."] },
    { name: "two inserts around two pairs of blank lines, only the second on", paper: DOUBLED, ops: [add(2, "A"), add(5, "B")], off: [0], want: ["Name", "", "", "Intro.", "", "B", "", "Body.", "End."] },
  ];
  for (const c of cases) {
    it(`preview after the toggle: ${c.name}`, async () => {
      const { view } = await panel(c.paper, c.ops, { type: "gdoc", docId: "D" });
      expect(shown((await preview(view.id, c.off))!.rows)).toEqual(c.want);
    });
    it(`written on Accept: ${c.name}`, async () => {
      const { doc, view } = await panel(c.paper, c.ops, { type: "gdoc", docId: "D" });
      const w = await applyToDoc(view.id, c.off, () => doc.io());
      expect(w).toMatchObject({ ok: true, missed: 0 });
      expect(texts(doc)).toEqual(c.want);
    });
    it(`then Undo: ${c.name}`, async () => {
      const { doc, view } = await panel(c.paper, c.ops, { type: "gdoc", docId: "D" });
      const w = await applyToDoc(view.id, c.off, () => doc.io());
      expect(await undoChanges(doc.io(), wire(w!.done))).toEqual({ undone: w!.done.length, missed: 0 });
      expect(texts(doc)).toEqual(c.paper);
    });
  }
});

describe("R4: the true top is still the top", () => {
  const cases: Case[] = [
    { name: "insert with nothing above it", paper: SPACED, ops: [add(0, "NEW")], want: ["NEW", "Name", "", "Intro.", "", "Body.", "", "End."] },
    { name: "insert above the blank line a paper starts with", paper: BLANK_TOP, ops: [add(0, "NEW")], want: ["NEW", "", "Name", "", "Intro.", "Body."] },
    { name: "delete the first paragraph", paper: SPACED, ops: [cut(1)], want: ["", "Intro.", "", "Body.", "", "End."] },
    { name: "move the first paragraph to after a text line", paper: SPACED, ops: [move(1, 3)], want: ["", "Intro.", "Name", "", "Body.", "", "End."] },
  ];
  for (const c of cases) {
    it(`Accept: ${c.name}`, () => acceptLandsRight(c));
    it(`Undo: ${c.name}`, () => undoRestores(c));
  }
});

describe("R5: a spot that's gone is reported missed, never put at the top", () => {
  const OTHER = ["Completely", "Different", "Words", "Are", "Here", "Now."]; // no blank line, none of the old text
  it("Accept: the blank line and its neighbours are gone", async () => {
    const p = await applyPlan(new SimDoc(SPACED).io(), plan([add(4, "NEW")]));
    const now = new SimDoc(OTHER);
    const w = await redoChanges(now.io(), p.changes);
    expect({ done: w.done.length, missed: w.missed.length, paper: texts(now) }).toEqual({ done: 0, missed: 1, paper: OTHER });
  });
  it("Accept from the panel: nothing written, and it says one was missed", async () => {
    const { view } = await panel(SPACED, [add(4, "NEW")], { type: "gdoc", docId: "D" });
    const now = new SimDoc(OTHER);
    const w = await applyToDoc(view.id, [], () => now.io());
    expect({ ok: w!.ok, missed: w!.missed, paper: texts(now) }).toEqual({ ok: false, missed: 1, paper: OTHER });
  });
  it("Accept: a change whose spot is still there is written, only the lost one is missed", async () => {
    const p = await applyPlan(new SimDoc(SPACED).io(), plan([add(1, "A"), add(4, "B")]));
    const now = new SimDoc(["Name", "Something else."]);
    const w = await redoChanges(now.io(), p.changes);
    expect({ done: w.done.map((c) => c.replace), missed: w.missed.map((c) => c.replace), paper: texts(now) }).toEqual({ done: ["A"], missed: ["B"], paper: ["Name", "A", "Something else."] });
  });
  it("Undo: a deleted paragraph whose blank line and neighbours are gone", async () => {
    const real = new SimDoc(SPACED);
    const p = await applyPlan(new SimDoc(SPACED).io(), plan([cut(5)]));
    const w = await redoChanges(real.io(), p.changes);
    expect(w.missed).toEqual([]);
    const now = new SimDoc(OTHER);
    const u = await undoChanges(now.io(), wire(w.done));
    expect({ ...u, paper: texts(now) }).toEqual({ undone: 0, missed: 1, paper: OTHER });
  });
});

describe("R6: a paper with no blank lines works as before", () => {
  const cases: Case[] = [
    { name: "insert in the middle", paper: PLAIN, ops: [add(2, "NEW")], want: ["Name", "Intro.", "NEW", "Body.", "End."] },
    { name: "insert at the end", paper: PLAIN, ops: [add(4, "NEW")], want: ["Name", "Intro.", "Body.", "End.", "NEW"] },
    { name: "delete", paper: PLAIN, ops: [cut(3)], want: ["Name", "Intro.", "End."] },
    { name: "move", paper: PLAIN, ops: [move(4, 1)], want: ["Name", "End.", "Intro.", "Body."] },
    { name: "several at once", paper: PLAIN, ops: [add(1, "A"), cut(3), move(4, 1)], want: ["Name", "A", "End.", "Intro."] },
  ];
  for (const c of cases) {
    it(`Accept: ${c.name}`, () => acceptLandsRight(c));
    it(`Undo: ${c.name}`, () => undoRestores(c));
  }
  it("two inserts, only the second on", async () => {
    const { doc, view } = await panel(PLAIN, [add(1, "A"), add(3, "B")], { type: "gdoc", docId: "D" });
    const want = ["Name", "Intro.", "Body.", "B", "End."];
    expect(shown((await preview(view.id, [0]))!.rows)).toEqual(want);
    expect(await applyToDoc(view.id, [0], () => doc.io())).toMatchObject({ ok: true, missed: 0 });
    expect(texts(doc)).toEqual(want);
  });
});

describe("R7: pasted text and files come back out the way the panel showed them", () => {
  const cases = [INSERTS[1], INSERTS[5], INSERTS[8], MOVES[0], DELETES[1], SEVERAL[1]];
  const sources: [string, Source][] = [["pasted text", { type: "text" }], ["a file", { type: "text", file: "/papers/paper.docx" }]];
  for (const [from, source] of sources) {
    for (const c of cases) {
      it(`${from}, copied: ${c.name}`, async () => {
        const { view } = await panel(c.paper, c.ops, source);
        expect(shown(view.rows)).toEqual(c.want);
        const none = async () => { throw new Error("no Google here"); };
        const r = await exportText(view.id, [], "copy", { create: none, io: () => new SimDoc([""]).io() });
        expect(r.ok).toBe(true);
        expect(fake.clip.split("\n")).toEqual(c.want);
      });
      it(`${from}, into a new Google Doc: ${c.name}`, async () => {
        const { view } = await panel(c.paper, c.ops, source);
        const made = new SimDoc([""]);
        const r = await exportText(view.id, [], "google", { create: async () => ({ id: "G", url: "u" }), io: () => made.io() });
        expect(r.ok).toBe(true);
        expect(texts(made)).toEqual(c.want);
      });
    }
  }
});
