// "Answered" means answered (lane A, A3). Seen: four of ten answers were the letter "x" and the card said "All 10
// questions are answered". The AI and the page are fakes.
import { describe, expect, it } from "vitest";
import { answerThem, noAnswer, toQuestions, type Ask } from "../src/main/homeworkAsk";
import { answerList } from "../src/main/homeworkRun";
import { sweepCore, sweepSummary, type SweepItemCore } from "../src/main/sweepCore";

const NOTHING = ["", "   ", "x", "X", "xx", "xxx", "x.", '"x"', "?", "??", ".", "...", "\u2026", "-", "--", "\u2014", "_", "______", "n/a", "N/A", "na", "NA", "tbd", "TBD", "todo", "none given", "answer", "Answer", "answer here", "[answer]", "placeholder", "pending", "null", "undefined"];
const REAL = ["7", "0", "-3", "B", "c", "(b)", "True", "no", "yes", "none", "x = 2", "2x", "\u03c0", "\u2205", "y", "+", "<"];

describe("noAnswer", () => {
  it.each(NOTHING)("%j is no answer", (t) => expect(noAnswer(t)).toBe(true));
  it.each(REAL)("%j is an answer", (t) => expect(noAnswer(t)).toBe(false));
});

const list = toQuestions(Array.from({ length: 10 }, (_, i) => ({ section: "", problem: String(i + 1), part: "", extra: "", asks: `question ${i + 1}`, files: [] })));
const a = (id: number, answer: string, work = "w") => ({ id, answer, work, calc: [], missing: "" });
const fake = (...replies: object[][]) => {
  const asked: string[] = [];
  const ask: Ask = async (_p, what) => (asked.push(what), { ok: true, data: { answers: replies.shift() ?? [] } });
  return { ask, asked };
};
const one = async (...replies: object[][]) => {
  const f = fake(...replies);
  const r = await answerThem([], [list[0]], "", "", f);
  if (!r.ok) throw new Error(r.text);
  return { got: r.data[0].answer, asked: f.asked };
};

describe("answerThem", () => {
  it("no answer on the first try is asked for once more, with a reason", async () => {
    for (const t of ["x", "?", "n/a", "[answer]"]) {
      const { got, asked } = await one([a(1, t, "the key step")], [a(1, "12")]);
      expect([t, got, asked.length]).toEqual([t, "12", 2]);
      expect(asked[1]).toMatch(/did not work[^\n]*id 1\b/);
    }
  });
  it("algebra: x again, with real work behind it, is the answer", async () => {
    const { got, asked } = await one([a(1, "x", "Divide both sides by the derivative of u")], [a(1, "x", "Divide both sides by the derivative of u")]);
    expect([got, asked.length]).toEqual(["x", 2]);
  });
  it("n/a again, with real work behind it, is the answer", async () => {
    const { got, asked } = await one([a(1, "n/a", "a long line of work")], [a(1, "n/a", "a long line of work")], [a(1, "12")]);
    expect([got, asked.length]).toEqual(["n/a", 2]);
  });
  it.each(["", "x", "w", "...", "n/a", "answer here"])("x again with work %j is still no answer", async (work) => {
    expect((await one([a(1, "x", work)], [a(1, "x", work)])).got).toBeNull();
  });
  it.each(["?", "...", "tbd", "answer", "xx", "placeholder"])("%j twice is no answer, whatever the work says; never a third ask", async (t) => {
    const { got, asked } = await one([a(1, t, "a long line of work")], [a(1, t, "a long line of work")], [a(1, "12")]);
    expect([got, asked.length]).toEqual([null, 2]);
  });
  it("letters, true/false and small answers are taken at once", async () => {
    for (const t of ["B", "c", "(b)", "0", "-3", "y", "+", "<", "x = 2", "2x", "none", "no"]) {
      const { got, asked } = await one([a(1, t, "")], [a(1, "other")]);
      expect([t, got, asked.length]).toEqual([t, t, 1]);
    }
  });
  it("the card no longer says all ten are answered when four are the letter x", async () => {
    const replies = () => list.map((q) => a(q.id, q.id <= 4 ? "x" : "B", ""));
    const out = await answerList(
      {
        read: async () => {
          const r = await answerThem([], list, "", "", fake(replies(), replies()));
          return r.ok ? { ok: true, answers: r.data } : r;
        },
        show: () => {},
        stopped: () => false,
      },
      { ok: true, lines: list.map((q) => ({ id: q.id, label: q.label })), groups: [list.map((q) => q.id)] },
    );
    const said = sweepSummary(out, false);
    expect(said).not.toMatch(/All 10/);
    expect(said).toMatch(/6 are answered/);
    expect(said).toMatch(/couldn't work out/);
  });
});

/** One screen of blanks: what the AI read is typed by `fill`; a box it types into is not blank any more. */
function page(answers: string[]) {
  const typed: string[] = [], filled = new Set<string>();
  const qs = answers.map((answer, i) => ({ label: String(i + 1), answer, kind: "type" as const }));
  const deps = {
    plan: async (skip: string[]) => ({ ok: true as const, items: qs.filter((q) => !filled.has(q.label) && !skip.includes(q.label)).map((q) => ({ ...q })), more: false }),
    fill: async (it: SweepItemCore) => (typed.push(it.answer), filled.add(it.label), true),
    scroll: async () => false,
    top: async () => {},
    stopped: () => false,
  };
  return { deps, typed };
}

describe("typing into a page", () => {
  it("no answer is never typed and never counted as filled", async () => {
    const p = page(["7", "x", "?", "B", "n/a", "______"]);
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.typed).toEqual(["7", "B"]);
    expect(o.results.filter((r) => r.filled).map((r) => r.label)).toEqual(["1", "4"]);
    expect(o.missed.sort()).toEqual(["2", "3", "5", "6"]);
    expect(sweepSummary(o, true)).toMatch(/Filled 2 of 6/);
  });
  it("a page where nothing is an answer is never called done", async () => {
    const p = page(["x", "x"]);
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.typed).toEqual([]);
    expect(o.results.some((r) => r.filled)).toBe(false);
    expect(sweepSummary(o, true)).not.toMatch(/Done|All \d/);
  });
  it("real short answers are typed as ever", async () => {
    const p = page(["7", "0", "-3", "B", "(b)", "True", "x = 2", "2x", "y", "+", "<", "\u2205"]);
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.typed).toHaveLength(12);
    expect(o.missed).toEqual([]);
    expect(sweepSummary(o, true)).toMatch(/All 12 filled/);
  });
});
