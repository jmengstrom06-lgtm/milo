// The card has every question of the list, and "Done" is counted. And the way over the pages: top first, then down.
import { describe, expect, it } from "vitest";
import { answerList, WAITING, walkPages, type Answer } from "../src/main/homeworkRun";
import { sweepSummary } from "../src/main/sweepCore";

const lines = ["37a", "37b", "38", "17", "8.A1"].map((label, i) => ({ id: i + 1, label }));
const list = { ok: true as const, lines, groups: [[1, 2], [3], [4, 5]] };
const ok = (id: number): Answer => ({ id, answer: `A${id}`, work: "" });
type Read = (g: number) => Promise<{ ok: true; answers: Answer[] } | { ok: false; text: string }>;
const go = async (read: Read, o = {}, stopped = () => false) => {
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
  it("only the numbers he asked for; one that is not there is said", async () => {
    const asked: number[] = [];
    const { out, said } = await go(async (g) => (asked.push(g), all(g)), { range: { from: 37, to: 39 } });
    expect(out.results.map((r) => r.label)).toEqual(["37a", "37b", "38"]);
    expect(asked.sort()).toEqual([0, 1]);
    expect(said).toBe("Done. All 3 questions are answered on the card. I couldn't find number 39 on the page.");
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
