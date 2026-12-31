// The card has every question of the list, and "Done" is counted. And the way over the pages: top first, then down.
import { describe, expect, it } from "vitest";
import { answerList, firstOnly, WAITING, walkPages, type Answer } from "../src/main/homeworkRun";
import { sweepSummary } from "../src/main/sweepCore";

const lines = ["37a", "37b", "38", "17", "8.A1"].map((label, i) => ({ id: i + 1, label }));
const list = { ok: true as const, lines, groups: [[1, 2], [3], [4, 5]] };
const ok = (id: number): Answer => ({ id, answer: `A${id}`, work: "" });
type Read = (g: number) => Promise<{ ok: true; answers: Answer[] } | { ok: false; text: string }>;
const go = async (read: Read, o: { atOnce?: number } = {}, stopped = () => false) => {
  const shown: string[][] = [];
  const out = await answerList({ read, show: (l) => shown.push(l.map((x) => `${x.label}=${x.answer}`)), stopped }, list, o);
  return { out, shown, said: sweepSummary(out, false) };
};
const all: Read = async (g) => ({ ok: true, answers: list.groups[g].map(ok) });

describe("the card", () => {
  it("every question from the start on, in the order of the page, and all answered", async () => {
    const { out, shown, said } = await go(async (g) => (await new Promise((r) => setTimeout(r, 30 - 10 * g)), all(g)));
    expect(shown[0]).toEqual(lines.map((l) => `${l.label}=${WAITING}`));
    for (const s of shown) expect(s.map((x) => x.split("=")[0])).toEqual(lines.map((l) => l.label));
    expect(out.results.map((r) => r.answer)).toEqual(["A1", "A2", "A3", "A4", "A5"]);
    expect(said).toBe("Done. All 5 questions are answered on the card.");
  });
  it("many pages the AI hasn't in its memory: the first group alone, then the rest at once. Else all at once, as ever", async () => {
    for (const cold of [true, undefined]) {
      let now = 0, most = 0;
      const at: number[] = [];
      const read: Read = async (g) => ((most = Math.max(most, ++now)), at.push(now), await new Promise((r) => setTimeout(r, 10)), now--, all(g));
      const out = await answerList({ read, show: () => {}, stopped: () => false }, { ...list, ...(cold ? { cold } : {}) });
      expect(out.results.map((r) => r.answer)).toEqual(["A1", "A2", "A3", "A4", "A5"]);
      expect(at).toEqual(cold ? [1, 1, 2] : [1, 2, 3]);
    }
  });
  it("never Done when one is missing: a file, a question the AI left out, a group that failed", async () => {
    const a = await go(async (g) => ({ ok: true, answers: list.groups[g].map((id) => (id === 3 ? { id, answer: null, work: "", file: "Miami" } : ok(id))).filter((x) => x.id !== 5) }));
    expect(a.said).toBe("I found 5 questions, and 3 are answered on the card. 38 needs a file I couldn't get. I couldn't work out 8.A1.");
    expect(a.out.results[2].answer).toBe("Needs Miami, which I couldn't get.");
    expect(a.out.results[4].answer).toMatch(/couldn't/);
    const b = await go(async (g) => (g === 1 ? { ok: false, text: "busy" } : all(g)));
    expect(b.said).not.toMatch(/Done/);
    expect(b.out.results).toHaveLength(5);
    const c = await go(async () => ({ ok: false, text: "The brain is out." }));
    expect(c.out).toMatchObject({ error: "The brain is out.", results: [] });
    expect((await go(async () => { throw new Error("gone"); })).out.error).toBe("gone");
  });
  it("only some were asked for: the card has those, and he says which, and what he left out", async () => {
    const some = async (l: string[], o: { left: number; told: string }, read = all) => {
      const pick = lines.filter((x) => l.includes(x.label)), one = { ok: true as const, lines: pick, groups: [pick.map((x) => x.id)], some: o };
      const out = await answerList({ read: async () => ({ ok: true, answers: pick.map((x) => (read === all ? ok(x.id) : { id: x.id, answer: null, work: "" })) }), show: () => {}, stopped: () => false }, one);
      return [out.results.map((r) => r.label).join(" "), sweepSummary(out, false)];
    };
    expect(await some(["37a", "37b"], { left: 3, told: "problem 37" })).toEqual(["37a 37b", "Done. Problem 37 is answered on the card. I left out the rest, as you asked."]);
    expect(await some(["37b"], { left: 1, told: "37b" })).toEqual(["37b", "Done. 37b is answered on the card. I left out the rest, as you asked."]);
    expect(await some(["38", "17"], { left: 3, told: "problems 38 and 17" })).toEqual(["38 17", "Done. Problems 38 and 17 are answered on the card. I left out the rest, as you asked."]);
    expect((await some(["37a", "38"], { left: 3, told: "" }))[1]).toBe("Done. All 2 questions are answered on the card. I left out the rest, as you asked.");
    expect((await some(["38"], { left: 4, told: "problem 38" }, (async () => null) as never))[1]).toBe("You asked for 1 question, and 0 are answered on the card. I couldn't work out 38. I left out the rest, as you asked.");
  });
  it("Stop: nothing is said to be done", async () => {
    let stop = false;
    const { out } = await go(async (g) => ((stop = true), all(g)), {}, () => stop);
    expect(out.stopped).toBe(true);
  });
  it("a page he could not go through is said", () => {
    expect(sweepSummary({ results: [{ label: "1", answer: "x", filled: false }], missed: [], onCard: true, stuck: true, whole: { need: [], failed: [] } }, false)).toMatch(/may not have seen the whole page/);
  });
});

describe("the way over the pages", () => {
  const page = (screens: number, start: number, o: { stop?: () => boolean; fail?: number } = {}) => {
    let at = start, look = 1, n = 0;
    const where = new Map([[1, start]]), dropped: number[] = [], steps: string[] = [];
    const d = {
      step: async (to: "up" | "down" | "back") => {
        steps.push(to);
        if (++n === o.fail) return { ok: false as const, text: "I lost the homework window." };
        const next = to === "back" ? start : Math.min(screens - 1, Math.max(0, at + (to === "up" ? -1 : 1))), ended = to !== "back" && next === at;
        at = next;
        if (!ended) where.set(++look, at);
        return { ok: true as const, look: ended ? -1 : look, ended };
      },
      drop: (l: number) => void dropped.push(l),
      stopped: o.stop ?? (() => false),
    };
    return { d, where, dropped, steps, at: () => at };
  };
  it.each([0, 1, 4, 7])("from screen %i: every screen once, top to bottom, and back to the student", async (start) => {
    const p = page(8, start), r = await walkPages(p.d, 1);
    expect(r).toMatchObject({ ok: true, moved: true, cut: false });
    expect(r.ok && r.looks.map((l) => p.where.get(l))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(p.at()).toBe(start);
    expect(r.ok && r.looks.some((l) => p.dropped.includes(l))).toBe(false);
  });
  it("one screen, a page without end, a window that is gone, Stop", async () => {
    expect(await walkPages(page(1, 0).d, 1)).toEqual({ ok: true, looks: [1], moved: false, cut: false });
    expect(await walkPages(page(500, 3).d, 1, 10)).toMatchObject({ cut: true });
    expect(await walkPages(page(5, 2, { fail: 2 }).d, 1)).toEqual({ ok: false, text: "I lost the homework window." });
    expect(await walkPages(page(5, 2, { stop: () => true }).d, 1)).toMatchObject({ ok: false });
  });
});

it("the whole homework has no room: the first screen's answers are shown, and what fits is offered only when it is more than that", () => {
  const items = ["1", "2", "3"].map((label) => ({ label, answer: `A${label}`, kind: "none" as const })), no = { text: "Not all. There is enough for the first 9 problems.", rest: "Not the rest.", fits: 9 };
  const a = firstOnly(items, null, no)!;
  expect([a.offer, a.out.short, a.out.results.map((r) => r.answer)]).toEqual([true, no.text, ["A1", "A2", "A3"]]);
  expect(sweepSummary(a.out, false)).toBe(`3 answers on the card for you to type in. ${no.text}`);
  expect(firstOnly(items, { from: 2, to: 9 }, { ...no, fits: 2 })).toMatchObject({ offer: false, out: { short: "Not the rest.", results: [{ label: "2" }, { label: "3" }] } });
  expect([firstOnly([], null, no), firstOnly(items, null, { text: "Stopped." })]).toEqual([null, null]);
});
