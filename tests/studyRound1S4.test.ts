// S4.md "Fixes after review round 1": what makeClassSet, stepsAgree, the early showing and MathText must do. The AI is a
// fake; every answer and verdict here is worked by hand.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makeClassSet, stepsAgree, type ClassSet, type ItemDeps } from "../src/main/studyItems";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import MathText from "../src/renderer/MathText";

const entry = (key: string, title: string, pages: string[]): FileEntry => ({ key, title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages }), units: [], source: "d2l" });
const PAGE = "Inventory cost flow: FIFO sends the oldest costs out first. LIFO sends the newest costs out first. Bring your calculator to every class.";
const IX: ClassIndex = { v: 1, classId: "acct1", at: 1, more: 0, files: [entry("/ch6.pdf", "Ch 6 Slides", [PAGE])] };
const OLDEST = "FIFO sends the oldest costs out first.";

type Raw = Record<string, unknown> & { prompt: string; answer: string };
const q = (prompt: string, answer: string, o: Record<string, unknown> = {}): Raw => ({ kind: "card", skill: "Basics", prompt, answer, hint: "", steps: [], graph: null, source: "S1", quote: OLDEST, ...o });
const A = q("Under FIFO, which costs leave first?", "the oldest costs");
const B = q("Under LIFO, which costs leave first?", "the newest costs");
const C = q("Which method sends the oldest costs out first?", "FIFO");

type Row = { n: number; answer: string; unclear?: boolean; quoted?: boolean };
type Asked = Parameters<ItemDeps["read"]>[0]["items"][number];
/** A writer that answers from a list per call; a reader that knows the right answers; a judge that says "same" unless told. */
function fakes(writes: (Raw[] | Record<string, unknown>)[], o: { read?: (i: Asked) => Row[]; math?: ItemDeps["math"] } = {}) {
  const truth = new Map(writes.flatMap((w) => (Array.isArray(w) ? w : (w.items as Raw[]))).map((r) => [r.prompt, r.answer]));
  const asked: Asked[] = [];
  let n = 0;
  const d: ItemDeps = {
    write: async () => {
      const w = writes[n++] ?? [];
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "Here are 10 from your professor's slides!", ...(Array.isArray(w) ? { items: w } : w) } as any };
    },
    read: async (x) => {
      asked.push(...x.items);
      return { ok: true, data: x.items.flatMap((i) => o.read?.(i) ?? [{ n: i.n, answer: truth.get(i.prompt) ?? "supported" }]) };
    },
    same: async (x) => ({ ok: true, data: x.items.map((i) => ({ n: i.n, verdict: "same" as const })) }),
    math: o.math ?? (async () => ({ status: "unchecked" })),
    allowed: () => true,
    log: () => {},
  };
  return { d, asked };
}
type Ask = Parameters<typeof makeClassSet>[0];
const ask = (o: Partial<Ask> = {}): Ask => ({ ix: IX, request: "practice on inventory cost flow", mode: "practice", count: 3, topics: [], weak: [], ...o });
async function set(d: ItemDeps, o: Partial<Ask> = {}): Promise<ClassSet> {
  const r = await makeClassSet(ask(o), d);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as Extract<typeof r, { ok: true }>).data;
}
const prompts = (s: ClassSet) => s.items.map((i) => i.prompt);

describe("3. numbers and units a judge can't wave through", () => {
  const shown = async (ours: string, theirs: string) => {
    const item = q("What is the value asked about in the inventory cost flow?", ours);
    const r = await makeClassSet(ask({ count: 1 }), fakes([[item], []], { read: (i) => [{ n: i.n, answer: theirs }] }).d);
    return r.ok && r.data.items.length === 1;
  };
  it("no number in common, or units that clearly differ: different, though the judge says same", async () => {
    for (const [ours, theirs] of [["$7.00", "$7.50"], ["12 cm", "12 m"], ["40%", "$40"], ["4,000 units", "3,200 units"], ["2.5 years", "4 years"]]) expect(await shown(ours, theirs), `${ours} / ${theirs}`).toBe(false);
  });
  it("the same number written another way, and answers without numbers, are left to the judge", async () => {
    for (const [ours, theirs] of [["$1,250", "$1,250.00"], ["$2,250", "2,250 dollars"], ["25%", "0.25"], ["3.14", "3.14159"], ["12 units", "12"], ["first in, first out", "FIFO"]]) expect(await shown(ours, theirs), `${ours} / ${theirs}`).toBe(true);
  });
});

describe("4. two reader rows for one question", () => {
  const run = async (rows: (n: number) => Row[]) => {
    const r = await makeClassSet(ask({ count: 1 }), fakes([[A], []], { read: (i) => rows(i.n) }).d);
    return r.ok && r.data.items.length === 1;
  };
  const yes = (n: number) => ({ n, answer: A.answer });
  it("unclear if any is unclear, in either order", async () => {
    const no = (n: number) => ({ n, answer: "", unclear: true });
    expect(await run((n) => [yes(n), no(n)])).toBe(false);
    expect(await run((n) => [no(n), yes(n)])).toBe(false);
  });
  it("two different answers: unclear; the same one twice: one answer", async () => {
    expect(await run((n) => [yes(n), { n, answer: "the newest costs" }])).toBe(false);
    expect(await run((n) => [{ n, answer: "the newest costs" }, yes(n)])).toBe(false);
    expect(await run((n) => [yes(n), yes(n)])).toBe(true);
  });
});

describe("5. learn mode: the lesson is checked, the worked example is never a practice problem in disguise", () => {
  const point = (say: string) => ({ say, write: say, source: "S1", quote: OLDEST });
  const RIGHT = point("FIFO sends the oldest costs out first.");
  const WRONG = point("FIFO sends the newest costs out first.");
  const UNSURE = point("Most firms pick FIFO for its oldest costs.");
  const verdicts = (i: Asked) => (i.prompt.includes(WRONG.say) ? [{ n: i.n, answer: "wrong" }] : i.prompt.includes(UNSURE.say) ? [{ n: i.n, answer: "unclear" }] : i.prompt.includes(RIGHT.say) ? [{ n: i.n, answer: "supported" }] : undefined) as Row[];
  const worked = (r: Raw) => ({ ...r, worked: true, steps: [{ say: "Think it through.", write: "Oldest goes first." }] });
  const learn = (points: unknown[], items: Raw[]) => ({ lesson: { points }, items });

  it("wrong points are left out, unclear ones are marked General", async () => {
    const { d, asked } = fakes([learn([RIGHT, WRONG, UNSURE], [worked(A), B, C])], { read: verdicts });
    const s = await set(d, { mode: "learn" });
    expect(asked.filter((i) => i.prompt.includes(WRONG.say)).length).toBe(1);
    expect(s.lesson!.points.map((p) => p.say)).toEqual([RIGHT.say, UNSURE.say]);
    expect(s.lesson!.points[0].src).not.toBeNull();
    expect(s.lesson!.points[1].src).toBeNull();
  });
  it("no point left: no lesson, straight to the example", async () => {
    const s = await set(fakes([learn([WRONG], [worked(A), B, C])], { read: verdicts }).d, { mode: "learn" });
    expect(s.lesson).toBeNull();
    expect(s.items[0].worked).toBe(true);
  });
  const drop = (i: Asked) => (i.prompt === A.prompt ? [{ n: i.n, answer: "", unclear: true }] : undefined) as Row[];
  it("a dropped worked example: the replacement is one written as a worked example, and it stands first", async () => {
    const D = q("What goes to cost of goods sold first under FIFO?", "the oldest costs");
    const s = await set(fakes([learn([], [worked(A), B, C]), [worked(D)]], { read: drop }).d, { mode: "learn" });
    expect(s.items.filter((i) => i.worked).map((i) => i.prompt)).toEqual([D.prompt]);
    expect(s.items[0].prompt).toBe(D.prompt);
  });
  it("none left: the set starts with practice, no problem is turned into the example", async () => {
    const s = await set(fakes([learn([], [worked(A), B, C]), []], { read: drop }).d, { mode: "learn" });
    expect(prompts(s)).toEqual([B.prompt, C.prompt]);
    expect(s.items.map((i) => i.worked)).toEqual([false, false]);
  });
});

describe("6. stepsAgree: the last result of the last step", () => {
  const agree = (last: string, answer: string) => stepsAgree([{ say: "First.", write: "Set it up." }, { say: "Then.", write: last }], answer);
  it("a result that is not the answer's, in value, sign or unit", () => {
    for (const [last, answer] of [
      ["x = 4, see step 3", "x = 3"],
      ["So the answer is 12 units (from 3 x 4)", "4 units"],
      ["= 65", "5 units at $13 = $60"],
      ["Total = 1,200", "$1,250"],
      ["COGS = 300 units x $7.50 = $2,250", "$7.50 per unit"],
      ["so 0.05", "50%"],
      ["Net loss = -200", "$200 profit"],
      ["= 12 m", "12 cm"],
      ["3 x 4 = 12, see step 3", "3"],
    ])
      expect(agree(last, answer), `${last} | ${answer}`).toBe(false);
  });
  it("the same result, however it is written, and lines that come to no number", () => {
    for (const [last, answer] of [
      ["3 x 4 = 12, see step 3", "12"],
      ["x = 3, see step 4", "x = 3"],
      ["300 x $7.50 = $2,250", "$2,250"],
      ["25 / 100 = 0.25", "25%"],
      ["Net loss = -$200", "a loss of $200"],
      ["So FIFO gives the higher income.", "FIFO"],
    ])
      expect(agree(last, answer), `${last} | ${answer}`).toBe(true);
  });
});

describe("7. a receipt belongs to its question", () => {
  it("a true sentence with no word of the question or the answer is no receipt", async () => {
    const off = q("Under LIFO, which costs leave first?", "the newest", { quote: "Bring your calculator to every class." });
    const s = await set(fakes([[off]]).d, { count: 1 });
    expect([s.items[0].src, s.items[0].checked, s.fromClass]).toEqual([null, "second", false]);
  });
  it("the reader says the sentence does not settle it: the page stays, no sentence is marked", async () => {
    const s = await set(fakes([[A, B]], { read: (i) => [{ n: i.n, answer: i.prompt === A.prompt ? A.answer : B.answer, quoted: i.prompt === A.prompt }] }).d, { count: 2 });
    expect(s.items.map((i) => [i.checked, i.src?.label, i.src?.quote === ""])).toEqual([["source", "Ch 6 Slides, page 1", false], ["source", "Ch 6 Slides, page 1", true]]);
  });
});

describe("9 and 13. what he says about the set comes from the set", () => {
  const topic = { name: "Inventory cost flow", detail: "", pieces: [IX.files[0].pieces[0].id] };
  it("every item with a receipt from one file: that file is named; never the writer's claim", async () => {
    expect((await set(fakes([[A, B]]).d, { count: 2 })).say).toBe("Here are 2 from your Ch 6 Slides.");
  });
  it("one item without a receipt: no file is named", async () => {
    const general = q("What does the average cost method use for each unit?", "one average cost", { source: "none", quote: "" });
    expect((await set(fakes([[A, general]]).d, { count: 2, topics: [topic] })).say).toBe("Here are 2 on Inventory cost flow.");
  });
  it("'1 good one'", async () => {
    const s = await set(fakes([[A, B], []], { read: (i) => [{ n: i.n, answer: A.answer, unclear: i.prompt === B.prompt }] }).d, { count: 2 });
    expect(s.note).toBe("I made 1 good one. The rest didn't pass my check.");
  });
});

describe("12. MathText", () => {
  const draw = (text: string) => renderToStaticMarkup(createElement(MathText, { text }));
  it("math with spaces inside the dollars, and math with a digit right after, is drawn as math", () => {
    for (const t of ["$ x = 5 $", "so $x$2 is left"]) expect(draw(t), t).toContain('class="katex');
  });
  it("money stays text", () => {
    for (const t of ["$5 and $6", "costs $5,000 now and $8,000 later", "between $1 and 2$ dollars"]) {
      expect(draw(t), t).not.toContain("katex");
      expect(draw(t).replace(/<[^>]+>/g, "")).toBe(t);
    }
  });
});
