// Two more rules for a paper change's spot (the first seven are in blankLineSpot.test.ts):
// R8: a move that can't be done changes nothing (the paragraph is never lost, never put at the top).
// R9: a spot is known by its neighbours, not its number, so it holds when the student types or deletes elsewhere.
// Every expected paper is written out by hand ("" = a blank line). Everything runs the real code.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ ops: [] as unknown[] }));
vi.mock("electron", () => ({
  clipboard: { writeText: async () => {} },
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
import { applyToDoc, propose } from "../src/main/paperFlow";

const plan = (ops: Op[]): Plan => ({ understood: "", answer: "", ops, summary: "", cant: "", notes: [] });
const texts = (d: SimDoc) => d.full().map((p) => p.text);
const add = (after: number, text: string): Op => ({ op: "insert", after, paragraphs: [{ text }] });
const cut = (para: number): Op => ({ op: "delete", para });
const move = (para: number, after: number): Op => ({ op: "move", para, after });
/** What was written goes to the panel and back before an Undo, as plain data. */
const wire = (c: Change[]): Change[] => JSON.parse(JSON.stringify(c)) as Change[];

/** The first preview: the plan worked out on a copy of the paper. */
async function planned(paper: string[], ops: Op[], shows?: string[]): Promise<Change[]> {
  const copy = new SimDoc(paper);
  const p = await applyPlan(copy.io(), plan(ops));
  expect(p.skipped).toEqual([]);
  if (shows) expect(texts(copy)).toEqual(shows);
  return p.changes;
}
/** What Accept wrote on the unchanged paper (kept for Undo). Where it landed is R1's job, not checked here. */
async function written(paper: string[], ops: Op[], shows: string[]): Promise<Change[]> {
  const w = await redoChanges(new SimDoc(paper).io(), await planned(paper, ops, shows));
  expect(w.missed).toEqual([]);
  return w.done;
}

beforeEach(() => {
  fake.ops = [];
});

//              P1      P2  P3        P4  P5       P6  P7
const SPACED = ["Name", "", "Intro.", "", "Body.", "", "End."];
//             P1      P2        P3       P4
const PLAIN = ["Name", "Intro.", "Body.", "End."];

// A move is written as two changes (take out, put in). Whether a missed one counts as 1 or 2 is not part of the rule:
// at least 1 missed, and nothing of it counted as done.
describe("R8: Accept, a move whose destination is gone changes nothing", () => {
  const cases: { name: string; paper: string[]; ops: Op[]; now: string[] }[] = [
    { name: "blank lines: moving down, no blank line left", paper: SPACED, ops: [move(1, 4)], now: ["Something else.", "Name", "Another line."] },
    { name: "blank lines: moving up, no blank line left", paper: SPACED, ops: [move(7, 2)], now: ["Something else.", "Body.", "End."] },
    { name: "blank lines: moving up, only a different blank line left", paper: SPACED, ops: [move(7, 2)], now: ["Something else.", "Body.", "", "End."] },
    { name: "no blank lines: the paper got shorter", paper: PLAIN, ops: [move(1, 4)], now: ["Name", "Something else."] },
    { name: "no blank lines: only the paragraph itself is left", paper: PLAIN, ops: [move(1, 4)], now: ["Name"] },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const doc = new SimDoc(c.now);
      const w = await redoChanges(doc.io(), await planned(c.paper, c.ops));
      expect({ paper: texts(doc), done: w.done.length, missed: w.missed.length > 0 }).toEqual({ paper: c.now, done: 0, missed: true });
      expect(doc.full()).toEqual(new SimDoc(c.now).full()); // looks untouched too
    });
  }
  it("blank lines: another change in the same Accept is still written", async () => {
    const doc = new SimDoc(["Something else.", "Body.", "End."]);
    const w = await redoChanges(doc.io(), await planned(SPACED, [add(5, "NEW"), move(7, 2)]));
    expect({ paper: texts(doc), done: w.done.map((c) => c.replace), missed: w.missed.length > 0 }).toEqual({ paper: ["Something else.", "Body.", "NEW", "End."], done: ["NEW"], missed: true });
  });
  for (const c of [cases[0], cases[3]]) {
    it(`from the panel, ${c.name}`, async () => {
      fake.ops = c.ops.map((o) => ({ ...o, why: "move it" }));
      const r = await propose(async () => ({ title: "Paper", content: new SimDoc(c.paper).content() }), "edit my paper", { type: "gdoc", docId: "D" });
      if (!r.ok || !r.view) throw new Error("the panel showed no changes");
      const doc = new SimDoc(c.now);
      const w = await applyToDoc(r.view.id, [], () => doc.io());
      expect({ paper: texts(doc), ok: w!.ok, done: w!.done.length, missed: w!.missed > 0 }).toEqual({ paper: c.now, ok: false, done: 0, missed: true });
    });
  }
});

describe("R8: Undo, a move whose original spot is gone leaves the paragraph where Accept put it", () => {
  // `after`: the paper right after Accept (checked on the first preview); `now`: after the student's own edits, before Undo
  const cases: { name: string; paper: string[]; ops: Op[]; after: string[]; now: string[] }[] = [
    { name: "blank lines: moved up, no blank line left", paper: SPACED, ops: [move(5, 1)], after: ["Name", "Body.", "", "Intro.", "", "", "End."], now: ["Name", "Body.", "Something else."] },
    { name: "blank lines: moved down, only a different blank line left", paper: SPACED, ops: [move(3, 6)], after: ["Name", "", "", "Body.", "", "Intro.", "End."], now: ["Something else.", "", "Intro.", "End."] },
    { name: "no blank lines: moved up", paper: PLAIN, ops: [move(3, 1)], after: ["Name", "Body.", "Intro.", "End."], now: ["Name", "Body.", "Something else."] },
    { name: "no blank lines: moved down", paper: PLAIN, ops: [move(2, 3)], after: ["Name", "Body.", "Intro.", "End."], now: ["Something else.", "Intro.", "End."] },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const done = await written(c.paper, c.ops, c.after);
      const doc = new SimDoc(c.now);
      const u = await undoChanges(doc.io(), wire(done));
      expect({ paper: texts(doc), undone: u.undone, missed: u.missed > 0 }).toEqual({ paper: c.now, undone: 0, missed: true });
      expect(doc.full()).toEqual(new SimDoc(c.now).full());
    });
  }
  it("blank lines: another change in the same Undo is still taken back", async () => {
    const done = await written(SPACED, [move(5, 1), add(6, "NEW")], ["Name", "Body.", "", "Intro.", "", "", "NEW", "End."]);
    const doc = new SimDoc(["Name", "Body.", "Something else.", "NEW"]);
    const u = await undoChanges(doc.io(), wire(done));
    expect({ paper: texts(doc), undone: u.undone, missed: u.missed > 0 }).toEqual({ paper: ["Name", "Body.", "Something else."], undone: 1, missed: true });
  });
});

//            P1       P2      P3  P4        P5  P6       P7  P8
const LONG = ["Title", "Name", "", "Intro.", "", "Body.", "", "End."];
//             P1       P2      P3  P4        P5       P6
const TIGHT = ["Title", "Name", "", "Intro.", "Body.", "End."];

// What the student does in the doc on their own (it moves every number, or none, but no neighbour of the spot).
type Shift = "top" | "cut" | "end";
const SHIFTS: { key: Shift; name: string; edit: (d: SimDoc) => void }[] = [
  { key: "top", name: "a new line typed at the very top", edit: (d) => d.apply([{ insertText: { location: { index: 1 }, text: "My line.\n" } }]) },
  { key: "cut", name: "an unrelated paragraph above deleted", edit: (d) => d.apply([{ deleteContentRange: { range: { startIndex: 1, endIndex: 1 + "Title\n".length } } }]) },
  { key: "end", name: "a paragraph added at the end", edit: (d) => d.apply([{ insertText: { location: { index: d.chars.length }, text: "\nMy line." } }]) },
];
const LONG_SHIFTED: Record<Shift, string[]> = {
  top: ["My line.", "Title", "Name", "", "Intro.", "", "Body.", "", "End."],
  cut: ["Name", "", "Intro.", "", "Body.", "", "End."],
  end: ["Title", "Name", "", "Intro.", "", "Body.", "", "End.", "My line."],
};
const TIGHT_SHIFTED: Record<Shift, string[]> = {
  top: ["My line.", "Title", "Name", "", "Intro.", "Body.", "End."],
  cut: ["Name", "", "Intro.", "Body.", "End."],
  end: ["Title", "Name", "", "Intro.", "Body.", "End.", "My line."],
};

describe("R9: Accept lands between the same neighbours after the paper shifted", () => {
  const cases: { name: string; ops: Op[]; want: Record<Shift, string[]> }[] = [
    {
      name: "insert after a blank line",
      ops: [add(5, "NEW")],
      want: {
        top: ["My line.", "Title", "Name", "", "Intro.", "", "NEW", "Body.", "", "End."],
        cut: ["Name", "", "Intro.", "", "NEW", "Body.", "", "End."],
        end: ["Title", "Name", "", "Intro.", "", "NEW", "Body.", "", "End.", "My line."],
      },
    },
    {
      name: "move up to after a blank line",
      ops: [move(8, 5)],
      want: {
        top: ["My line.", "Title", "Name", "", "Intro.", "", "End.", "Body.", ""],
        cut: ["Name", "", "Intro.", "", "End.", "Body.", ""],
        end: ["Title", "Name", "", "Intro.", "", "End.", "Body.", "", "My line."],
      },
    },
    {
      name: "move down to after a blank line",
      ops: [move(4, 7)],
      want: {
        top: ["My line.", "Title", "Name", "", "", "Body.", "", "Intro.", "End."],
        cut: ["Name", "", "", "Body.", "", "Intro.", "End."],
        end: ["Title", "Name", "", "", "Body.", "", "Intro.", "End.", "My line."],
      },
    },
  ];
  for (const c of cases) {
    for (const s of SHIFTS) {
      it(`${c.name}: ${s.name}`, async () => {
        const changes = await planned(LONG, c.ops);
        const doc = new SimDoc(LONG);
        s.edit(doc);
        expect(texts(doc)).toEqual(LONG_SHIFTED[s.key]);
        const w = await redoChanges(doc.io(), changes);
        expect({ paper: texts(doc), missed: w.missed.length }).toEqual({ paper: c.want[s.key], missed: 0 });
      });
    }
  }
});

describe("R9: Undo puts it back between the same neighbours after the paper shifted", () => {
  const cases: { name: string; paper: string[]; ops: Op[]; after: string[]; want: Record<Shift, string[]> }[] = [
    { name: "a delete below a blank line, text after it", paper: TIGHT, ops: [cut(4)], after: ["Title", "Name", "", "Body.", "End."], want: TIGHT_SHIFTED },
    { name: "a delete between two blank lines", paper: LONG, ops: [cut(6)], after: ["Title", "Name", "", "Intro.", "", "", "End."], want: LONG_SHIFTED },
    { name: "a move to after a blank line", paper: LONG, ops: [move(8, 5)], after: ["Title", "Name", "", "Intro.", "", "End.", "Body.", ""], want: LONG_SHIFTED },
    { name: "a move from below a blank line to after a text line", paper: LONG, ops: [move(6, 2)], after: ["Title", "Name", "Body.", "", "Intro.", "", "", "End."], want: LONG_SHIFTED },
  ];
  for (const c of cases) {
    for (const s of SHIFTS) {
      it(`${c.name}: ${s.name}`, async () => {
        const done = await written(c.paper, c.ops, c.after);
        const doc = new SimDoc(c.after);
        s.edit(doc);
        const u = await undoChanges(doc.io(), wire(done));
        expect({ paper: texts(doc), ...u }).toEqual({ paper: c.want[s.key], undone: done.length, missed: 0 });
      });
    }
  }
});
