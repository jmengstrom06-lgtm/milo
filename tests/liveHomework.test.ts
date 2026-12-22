// Live test Dec 22, PR H "homework": two unnumbered problems that open the same way were answered 7 times,
// because the AI makes up a new number after every scroll and the sweep only compared numbers.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ api: {} as Record<string, any>, calls: [] as unknown[][] }));
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (_k: string, v: Record<string, any>) => void Object.assign(electron.api, v) },
  ipcRenderer: { invoke: async (...a: unknown[]) => (electron.calls.push(a), { ok: true }), send: () => {}, on: () => {}, removeListener: () => {} },
  webUtils: { getPathForFile: () => "" },
}));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));

import { brainTrouble, sweepPlan } from "../src/main/brain";
import * as core from "../src/main/sweepCore";
import { sweepCore, sweepSummary, type SweepItemCore } from "../src/main/sweepCore";

type Item = SweepItemCore & { question?: string; printed?: boolean };
type Answered = { label: string; question?: string };

const same = (a: Partial<Item>, b: Partial<Item>): boolean => {
  const f = (core as Record<string, unknown>).sameQuestion as ((a: unknown, b: unknown) => boolean) | undefined;
  expect(typeof f, "sweepCore.ts must export sameQuestion(a, b)").toBe("function");
  const r = f!(a, b);
  expect(f!(b, a), "sameQuestion must not depend on the order").toBe(r);
  return r;
};

const q = (label: string, question: string, answer: string, extra: Partial<Item> = {}): Item => ({ label, question, printed: false, answer, kind: "none", ...extra });

// ---------- the deck (own numbers and story, same shape as his) ----------
const OPEN = "An IT team is tasked with modernizing the network of a growing regional company over the next quarter while keeping downtime as low as possible.";
const P1 = `${OPEN} Each new switch serves 24 users and there are 180 users. What is the minimum number of switches the team must buy?`;
const P2 = `${OPEN} A full backup of 450 GB takes 6 hours. At the same rate, how many hours will a backup of 1200 GB take?`;
// the AI's small drift between plans
const P1_DRIFT = [
  P1,
  `An IT team is tasked with modernizing the network of a growing regional company over the next quarter while keeping downtime low. Each new switch serves 24 users, there are 180 users. What is the minimum number of switches the team must buy?`,
  `${OPEN} Each switch serves 24 users and there are 180 users. What is the minimum number of switches the team must`,
];
const P2_DRIFT = [
  P2,
  `${OPEN} A full backup of 450 GB takes 6 hours. At the same rate how many hours will a 1,200 GB backup take?`,
  `An IT team is tasked with modernizing the network of a growing regional company over the next quarter while keeping downtime as low as possible. A full backup of 450 GB takes 6 hours. At the same rate, how many hours will a backup of 1200 GB`,
  `An IT team is tasked with modernizing the network of a growing company over the next quarter while keeping downtime as low as possible. A full backup of 450 GB takes 6 hours. At same rate, how many hours will a backup of 1200 GB take?`,
  P2,
];

// ---------- fakes ----------
/** A read-only document: a fixed list of what the AI returns at each scroll spot. */
function scripted(pages: { items: Item[]; more: boolean }[]) {
  let pos = 0;
  const log: string[] = [];
  const fills: { item: Item; items: Item[] }[] = [];
  const asked: { skip: string[]; answered?: Answered[] }[] = [];
  return {
    log,
    fills,
    asked,
    count: (what: string) => log.filter((l) => l.startsWith(what)).length,
    deps: {
      plan: async (skip: string[], answered?: Answered[]) => {
        log.push(`plan@${pos}`);
        asked.push({ skip: [...skip], answered: answered && answered.map((a) => ({ ...a })) });
        return { ok: true as const, items: pages[pos].items.map((i) => ({ ...i })), more: pages[pos].more };
      },
      fill: async (item: Item, items: Item[]) => (fills.push({ item, items }), log.push(`fill ${item.label}`), false),
      scroll: async () => (pos < pages.length - 1 ? (pos++, log.push("scroll"), true) : false),
      top: async () => void ((pos = 0), log.push("top")),
      stopped: () => false,
    },
  };
}

/** A page whose AI numbers whatever is blank and visible 1, 2, 3 in reading order, as it really does. */
function renumbering(qs: { question: string; y: number }[], opt: { view?: number; step?: number; failOnce?: string[]; neverSticks?: string[] } = {}) {
  const view = opt.view ?? 800;
  const step = opt.step ?? 300;
  const end = Math.max(...qs.map((x) => x.y)) + 100;
  let top = 0;
  const filled = new Set<string>();
  const tries = new Map<string, number>();
  const labels: string[] = [];
  return {
    filled,
    tries,
    labels,
    deps: {
      plan: async () => ({
        ok: true as const,
        items: qs
          .filter((x) => x.y >= top && x.y < top + view && !filled.has(x.question))
          .map((x, i) => q(String(i + 1), x.question, "x", { kind: "type" })),
        more: top + view < end,
      }),
      fill: async (it: Item) => {
        const n = (tries.get(it.question!) ?? 0) + 1;
        tries.set(it.question!, n);
        labels.push(it.label);
        if (opt.neverSticks?.includes(it.question!)) return true;
        if (opt.failOnce?.includes(it.question!) && n === 1) return true;
        filled.add(it.question!);
        return true;
      },
      scroll: async () => {
        const next = Math.min(top + step, Math.max(0, end - view));
        const moved = next !== top;
        top = next;
        return moved;
      },
      top: async () => void (top = 0),
      stopped: () => false,
    },
  };
}

const PLAIN = [
  "What is the capital city of Australia?",
  "Name the process plants use to make food from sunlight.",
  "Who wrote the play Romeo and Juliet?",
  "What gas do humans need to breathe in order to live?",
  "Which planet is known as the red planet?",
  "What is the largest ocean on Earth?",
  "In which year did the first moon landing happen, 1969 or 1972?",
  "What is 17 multiplied by 6?",
];
const stack = (n: number, gap = 160) => PLAIN.slice(0, n).map((question, i) => ({ question, y: 60 + i * gap }));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

// ---------- the real run ----------
const realRun = (more: boolean[]) => {
  const groups = [
    [q("1", P1_DRIFT[0], "8"), q("2", P2_DRIFT[0], "16")],
    [q("3", P2_DRIFT[1], "16")],
    [q("4", P1_DRIFT[1], "8"), q("5", P2_DRIFT[2], "16")],
    [q("6", P2_DRIFT[3], "16")],
    [q("7", P2_DRIFT[4], "16")],
  ];
  return scripted(groups.map((items, i) => ({ items, more: more[i] })));
};

describe("H: the real run", () => {
  for (const fill of [true, false]) {
    const mode = fill ? "do my homework (page can't be typed into)" : "show me the answers";
    it(`${mode}: 2 answers, 2 cards, stops early`, async () => {
      const f = realRun([true, false, false, false, false]);
      const o = await sweepCore<Item>(f.deps, { fill });
      expect(o.results.map((r) => [r.label, r.answer])).toEqual([["1", "8"], ["2", "16"]]);
      expect(f.fills.map((x) => x.item.label)).toEqual(["1", "2"]);
      expect(f.count("scroll")).toBe(2); // round 2 (B3): two quiet looks in a row
      expect(f.count("plan")).toBe(3);
      expect(o.missed).toEqual([]);
      expect(o.unseen ?? []).toEqual([]);
    });
  }
  it("do my homework: says his line", async () => {
    const o = await sweepCore<Item>(realRun([true, false, true, false, false]).deps, { fill: true });
    expect(sweepSummary(o, true)).toBe("This page can't be typed into, so both answers are on the card.");
  });
  it("even when every spot says there is more below, the drifting relabels add nothing", async () => {
    const f = realRun([true, true, true, true, false]);
    const o = await sweepCore<Item>(f.deps, { fill: true });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2"]);
    expect(f.fills).toHaveLength(2);
    expect(f.count("scroll")).toBe(4);
  });
  it("the next plan is told which questions are already answered, with their words", async () => {
    const f = realRun([true, false, true, false, false]);
    await sweepCore<Item>(f.deps, { fill: true });
    const later = f.asked.at(-1)!;
    expect(later.answered ?? []).toEqual([expect.objectContaining({ label: "1", question: P1 }), expect.objectContaining({ label: "2", question: P2 })]);
  });
});

// ---------- sameQuestion ----------
describe("H2: sameQuestion", () => {
  it("small drift in the AI's wording is the same question", () => {
    for (const d of P1_DRIFT) expect(same(q("1", P1, "8"), q("4", d, "8")), d).toBe(true);
    for (const d of P2_DRIFT) expect(same(q("2", P2, "16"), q("7", d, "16")), d).toBe(true);
  });
  it("'<=' written as the symbol is the same question", () => {
    expect(same(q("1", "Find every whole number x where 3x + 4 <= 19 and x is greater than 0.", "1-5"), q("2", "Find every whole number x where 3x + 4 ≤ 19 and x is greater than 0.", "1-5"))).toBe(true);
  });
  it("text cut off before the last number is the same question", () => {
    const full = "A store sells a jacket for 80 dollars and then marks it down by 25 percent. A week later the sale price is raised again by 10";
    expect(same(q("1", `${full} percent. What is the final price?`, "66"), q("3", "A store sells a jacket for 80 dollars and then marks it down by 25 percent. A week later the sale price is raised again by", "66"))).toBe(true);
  });
  it("two problems with the same long opening are different", () => {
    for (const a of P1_DRIFT) for (const b of P2_DRIFT) expect(same(q("1", a, "8"), q("1", b, "16")), `${a} / ${b}`).toBe(false);
  });
  it("same words, different numbers: different", () => {
    expect(same(q("1", P1, "8"), q("1", P1.replace("180", "300"), "13"))).toBe(false);
    expect(same(q("1", "What is 17 multiplied by 6?", "102"), q("1", "What is 17 multiplied by 8?", "136"))).toBe(false);
    expect(same(q("1", "Solve for x: 3x + 7 = 22", "5"), q("1", "Solve for x: 3x + 7 = 25", "6"))).toBe(false);
  });
  it("same numbers, a different thing asked: different", () => {
    expect(same(q("1", P1, "8"), q("2", `${OPEN} Each new switch serves 24 users and there are 180 users. How many spare ports are left unused after connecting everyone?`, "12"))).toBe(false);
    expect(same(q("1", "Find the mean of 4, 6, 8, 10, 12.", "8"), q("2", "Find the median of 4, 6, 8, 10, 12.", "8"))).toBe(false);
    expect(same(q("1", "A rectangle is 8 cm by 5 cm. What is its area?", "40"), q("1", "A rectangle is 8 cm by 5 cm. What is its perimeter?", "26"))).toBe(false);
  });
  it("never merged on the answer alone", () => {
    expect(same(q("1", "Which organelle makes most of the cell's ATP?", "B"), q("1", "Which sentence uses the correct form of the verb?", "B"))).toBe(false);
    expect(same(q("1", "You flip a fair coin once. What is the chance of heads?", "0.5"), q("1", "Write one half as a decimal.", "0.5"))).toBe(false);
  });
  it("both numbers printed on the page: the number decides, unless the two are plainly different", () => {
    const p = { printed: true };
    expect(same(q("3", "Explain your answer.", "a", p), q("4", "Explain your answer.", "a", p))).toBe(false);
    expect(same(q("3", "Explain your answer.", "a", p), q("3", "Explain your answer please.", "a", p))).toBe(true);
    // round 2 (B2): sections restart their numbering, so one label can be two questions
    expect(same(q("3", PLAIN[0], "Canberra", p), q("3", PLAIN[2], "Shakespeare", p))).toBe(false);
    // printed missing = printed (old behavior)
    expect(same({ label: "3", question: "Explain your answer.", answer: "a" }, { label: "4", question: "Explain your answer.", answer: "a" })).toBe(false);
  });
  it("no question text on either: only the labels decide, as before", () => {
    expect(same({ label: "1", answer: "B" }, { label: "1", answer: "C" })).toBe(true);
    expect(same({ label: "1", answer: "B" }, { label: "2", answer: "B" })).toBe(false);
    expect(same({ label: "1", answer: "B", printed: false }, { label: "2", answer: "B", printed: false })).toBe(false);
  });
});

// ---------- the loop ----------
describe("H2: the loop", () => {
  it("look-alike problems with different numbers are never merged", async () => {
    const a = q("1", P1, "8"), b = q("1", P1.replace("180", "300"), "13");
    const f = scripted([{ items: [a], more: true }, { items: [b], more: false }]);
    const o = await sweepCore<Item>(f.deps, { fill: false });
    expect(o.results.map((r) => [r.label, r.answer])).toEqual([["1", "8"], ["2", "13"]]);
  });
  it("same answer, different questions: both kept", async () => {
    const f = scripted([
      { items: [q("1", "Which organelle makes most of the cell's ATP?", "B"), q("2", "You flip a fair coin once. What is the chance of heads?", "0.5")], more: true },
      { items: [q("1", "Which sentence uses the correct form of the verb?", "B"), q("2", "Write one half as a decimal.", "0.5")], more: false },
    ]);
    const o = await sweepCore<Item>(f.deps, { fill: false });
    expect(o.results.map((r) => r.answer)).toEqual(["B", "0.5", "B", "0.5"]);
    expect(o.results.map((r) => r.label)).toEqual(upTo(4));
  });

  for (const fill of [true, false])
    it(`one unnumbered question per page, the AI says "1" every time: 4 answers (${fill ? "fill" : "show"})`, async () => {
      let page = 0;
      const filled = new Set<number>();
      const got: { item: Item; items: Item[] }[] = [];
      const o = await sweepCore<Item>(
        {
          plan: async () => ({ ok: true as const, items: filled.has(page) ? [] : [q("1", PLAIN[page], `a${page}`, { kind: "choose" })], more: false, next: page < 3 ? { x: 1, y: 1 } : undefined }),
          fill: async (item, items) => (got.push({ item, items }), fill && (filled.add(page), true)),
          scroll: async () => false,
          top: async () => {},
          next: async () => void page++,
          stopped: () => false,
        },
        { fill }
      );
      expect(o.results.map((r) => [r.label, r.answer])).toEqual([["1", "a0"], ["2", "a1"], ["3", "a2"], ["4", "a3"]]);
      expect(got.map((g) => g.item.label)).toEqual(upTo(4));
      for (const g of got) expect(g.items, "the items handed to fill hold the renumbered copy").toContain(g.item);
      expect(o.missed).toEqual([]);
      expect(o.unseen ?? []).toEqual([]);
    });

  it("a scrolled worksheet with no printed numbers: every question once, in reading order", async () => {
    const p = renumbering(stack(8));
    const o = await sweepCore<Item>(p.deps, { fill: true });
    expect(o.results.map((r) => r.label)).toEqual(upTo(8));
    expect(o.results.every((r) => r.filled)).toBe(true);
    expect(p.labels).toEqual(upTo(8));
    expect(o.missed).toEqual([]);
    expect(sweepSummary(o, true)).toMatch(/^Done\. All 8 filled/);
  });
  it("the double-check refills the right one under its first number", async () => {
    const p = renumbering(stack(6), { failOnce: [PLAIN[3]] });
    const o = await sweepCore<Item>(p.deps, { fill: true });
    expect(p.filled.has(PLAIN[3])).toBe(true);
    expect(o.results.map((r) => r.label)).toEqual(upTo(6));
    expect(p.labels.filter((l) => l === "4")).toHaveLength(2);
    expect(o.missed).toEqual([]);
  });
  it("one that never takes is reported once, by the number he saw", async () => {
    const p = renumbering(stack(6), { neverSticks: [PLAIN[3]] });
    const o = await sweepCore<Item>(p.deps, { fill: true });
    expect(o.missed).toEqual(["4"]);
    expect(o.results.map((r) => r.label)).toEqual(upTo(6));
    expect(sweepSummary(o, true)).toMatch(/Filled 5 of 6\. I couldn't fill number 4\./);
  });
  it("fill mode: a question that didn't fill is tried again under its first label", async () => {
    const A = q("1", PLAIN[0], "a", { kind: "type" }), B = q("2", PLAIN[1], "b", { kind: "type" });
    let pos = 0;
    let done = false;
    const tried: string[] = [];
    const o = await sweepCore<Item>(
      {
        plan: async () => ({ ok: true as const, items: done ? [] : pos === 0 ? [{ ...A }, { ...B }] : [{ ...B, label: "1" }], more: pos === 0 }),
        fill: async (it) => {
          tried.push(`${it.label}:${it.answer}`);
          if (it.answer !== "b") return true;
          if (pos === 0) return false;
          return (done = true);
        },
        scroll: async () => (pos === 0 ? (pos++, true) : false),
        top: async () => {},
        stopped: () => false,
      },
      { fill: true }
    );
    expect(tried).toEqual(["1:a", "2:b", "2:b"]);
    expect(o.results).toEqual([{ label: "1", answer: "a", filled: true }, { label: "2", answer: "b", filled: true }]);
    expect(o.missed).toEqual([]);
  });
  it("numbers the AI made up never become 'I never saw number 3'", async () => {
    let done = false;
    const items = [q("1", PLAIN[0], "a", { kind: "type" }), q("2", PLAIN[1], "b", { kind: "type" }), q("5", PLAIN[2], "c", { kind: "type" })];
    const o = await sweepCore<Item>(
      { plan: async () => ({ ok: true as const, items: done ? [] : items, more: false }), fill: async (it) => (it.label === "5" && (done = true), true), scroll: async () => false, top: async () => {}, stopped: () => false },
      { fill: true }
    );
    expect(o.unseen).toEqual([]);
    expect(sweepSummary(o, true)).toMatch(/^Done\. All 3/);
  });
  it("the caller's items are never changed", async () => {
    const a = Object.freeze(q("1", PLAIN[0], "a")), b = Object.freeze(q("1", PLAIN[1], "b"));
    const second = Object.freeze([b]) as Item[];
    let pos = 0;
    const got: Item[] = [];
    const o = await sweepCore<Item>(
      { plan: async () => ({ ok: true as const, items: pos === 0 ? (Object.freeze([a]) as Item[]) : second, more: pos === 0 }), fill: async (it) => (got.push(it), false), scroll: async () => (pos === 0 ? (pos++, true) : false), top: async () => {}, stopped: () => false },
      { fill: false }
    );
    expect(o.results.map((r) => r.label)).toEqual(["1", "2"]);
    expect(got[1]).toEqual({ ...b, label: "2" });
    expect(b.label).toBe("1");
    expect(second[0]).toBe(b);
  });
  it("printed numbers: same number is one answer, different numbers stay two even with the same words", async () => {
    const p = { printed: true };
    const f = scripted([
      { items: [q("3", "Explain your answer.", "x", p), q("4", "Explain your answer.", "x", p)], more: true },
      { items: [q("4", "Explain your answer please.", "x", p), q("6", PLAIN[0], "y", p)], more: false },
    ]);
    const o = await sweepCore<Item>(f.deps, { fill: false });
    expect(o.results.map((r) => r.label)).toEqual(["3", "4", "6"]);
    expect(f.fills.map((x) => x.item.label)).toEqual(["3", "4", "6"]);
  });
});

// ---------- H3 ----------
const bare = (label: string, kind: Item["kind"] = "none", later = false): Item => ({ label, answer: "x", kind, ...(later ? { later } : {}) });

describe("H3: stop early", () => {
  for (const fill of [true, false])
    it(`${fill ? "read-only" : "show"} mode: nothing new and nothing more below = stop`, async () => {
      const f = scripted([{ items: [bare("1"), bare("2")], more: true }, { items: [bare("2")], more: false }, { items: [], more: false }, { items: [], more: false }]);
      await sweepCore<Item>(f.deps, { fill });
      expect(f.count("scroll")).toBe(2);
    });
  it("keeps going while more is below, or while a page still brings something new", async () => {
    const f = scripted([
      { items: [bare("1")], more: true },
      { items: [bare("1")], more: true },
      { items: [bare("2")], more: false },
      { items: [bare("2"), bare("3", "none", true)], more: false },
      { items: [bare("3")], more: false },
      { items: [bare("3")], more: false },
      { items: [], more: false },
      { items: [], more: false },
    ]);
    const o = await sweepCore<Item>(f.deps, { fill: false });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2", "3"]);
    expect(f.count("scroll")).toBe(6); // stops on the second quiet look in a row, not the first
  });
  it("fill mode keeps today's walk", async () => {
    let pos = 0;
    const done = new Set<string>();
    const spots = [["1"], [], ["2"]];
    const o = await sweepCore<Item>(
      {
        plan: async () => ({ ok: true as const, items: spots[pos].filter((l) => !done.has(l)).map((l) => bare(l, "type")), more: false }),
        fill: async (it) => (done.add(it.label), true),
        scroll: async () => (pos < 2 ? (pos++, true) : false),
        top: async () => void (pos = 0),
        stopped: () => false,
      },
      { fill: true }
    );
    expect([...done]).toEqual(["1", "2"]);
    expect(o.missed).toEqual([]);
  });
});

// ---------- H4 ----------
describe("H4: page 0 is planned once", () => {
  it("the right start where they are: that plan is page 0", async () => {
    const f = scripted([{ items: [bare("1"), bare("2")], more: false }]);
    const o = await sweepCore<Item>(f.deps, { fill: false });
    expect(f.log).toEqual(["plan@0", "fill 1", "fill 2"]);
    expect(o.results).toHaveLength(2);
  });
  it("after going up to the start of the set: the last plan is page 0, never one from before a scroll", async () => {
    let pos = 2;
    const log: string[] = [];
    const spots = [["1", "2"], ["3", "4"], ["5", "6"]];
    const o = await sweepCore<Item>(
      {
        plan: async () => (log.push(`plan@${pos}`), { ok: true as const, items: spots[pos].map((l) => bare(l)), more: pos < 2 }),
        fill: async () => false,
        scroll: async () => (pos < 2 ? (pos++, log.push("scroll"), true) : false),
        up: async () => (pos > 0 ? (pos--, log.push("up"), true) : false),
        top: async () => void (pos = 0),
        stopped: () => false,
      },
      { fill: false }
    );
    expect(log).toEqual(["plan@2", "up", "plan@1", "up", "plan@0", "scroll", "plan@1", "scroll", "plan@2"]);
    expect(o.results.map((r) => r.label)).toEqual(upTo(6));
  });
  it("a reused plan still obeys the range", async () => {
    const f = scripted([{ items: upTo(5).map((l) => bare(l)), more: true }, { items: [bare("6")], more: false }]);
    const o = await sweepCore<Item>(f.deps, { fill: false, range: { from: 1, to: 3 } });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2", "3"]);
    expect(f.log).toEqual(["plan@0", "fill 1", "fill 2", "fill 3"]);
  });
  it("guard: nothing where they are, so it goes to the top and reads again", async () => {
    let pos = 1;
    const log: string[] = [];
    const o = await sweepCore<Item>(
      {
        plan: async () => (log.push(`plan@${pos}`), { ok: true as const, items: pos === 0 ? [bare("1")] : [], more: false }),
        fill: async () => false,
        scroll: async () => false,
        top: async () => void ((pos = 0), log.push("top")),
        stopped: () => false,
      },
      { fill: false }
    );
    expect(log).toEqual(["plan@1", "top", "plan@0"]);
    expect(o.results).toHaveLength(1);
  });
});

// ---------- H5, H6 ----------
describe("H5: the read-only line", () => {
  const out = (n: number, extra = {}) => ({ results: upTo(n).map((label) => ({ label, answer: "x", filled: false })), missed: [], readOnly: true, ...extra });
  it.each([
    [1, "This page can't be typed into, so the answer is on the card."],
    [2, "This page can't be typed into, so both answers are on the card."],
    [3, "This page can't be typed into, so all 3 answers are on the card."],
  ])("%i", (n, line) => expect(sweepSummary(out(n), true)).toBe(line));
  it("still says which number it couldn't find", () => {
    expect(sweepSummary(out(2, { unseen: ["3"] }), false)).toBe("This page can't be typed into, so both answers are on the card. I couldn't find number 3 on the page.");
  });
});

describe("H6: the key stopped working", () => {
  const LINE = "My brain's key stopped working. That's on Jake's side, not yours.";
  it.each([
    [401, '{"error":{"type":"authentication_error","message":"invalid x-api-key"}}'],
    [403, "forbidden"],
    [400, "invalid API key"],
  ])("%i", (status, detail) => expect(brainTrouble(status, detail)).toBe(LINE));
});

// ---------- H1 ----------
type B = Record<string, any>;
let sent: B[] = [];
const realKey = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  sent = [];
  electron.calls.length = 0;
  process.env.ANTHROPIC_API_KEY = "test-key";
  vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: { body: string }) => {
    const b = JSON.parse(init.body) as B;
    sent.push(b);
    return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "worksheet", input: { questions: [], more_below: false } }], usage: {} }), { status: 200 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
});

const SIZE = { width: 1280, height: 800 };
const plan = (answered?: Answered[]) => (sweepPlan as (...a: unknown[]) => Promise<unknown>)("aGk=", SIZE, [], "do my homework", "Jake", { answered });
const system = (b: B): string => (b.system as B[]).map((x) => x.text).join("");

describe("H1: what the AI is asked for", () => {
  it("each question comes back with its own words and whether the number is printed", async () => {
    await plan();
    const props = sent[0].tools.at(-1).input_schema.properties.questions.items.properties;
    expect(props.question?.type).toBe("string");
    expect(props.question.description).toMatch(/200/);
    expect(props.question.description).toMatch(/number/i);
    expect(props.printed?.type).toBe("boolean");
  });
  it("told to number unnumbered questions in reading order with printed=false", async () => {
    await plan();
    expect(system(sent[0])).toMatch(/reading order/i);
    expect(system(sent[0])).toMatch(/printed\s*(=|to|:)?\s*false/i);
  });
  it("lists what is already answered, after the cached part", async () => {
    await plan();
    await plan([{ label: "1", question: P1 }, { label: "2", question: P2 }]);
    expect(system(sent[0])).not.toMatch(/already answered,? skip/i);
    const text = system(sent[1]);
    expect(text).toMatch(/already answered/i);
    expect(text).toContain("180 users");
    expect(text).toContain("1200 GB");
    expect(sent[1].system[0].text).toBe(sent[0].system[0].text);
  });
});

describe("H1: the list gets from the sweep to the AI", () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  it("preload passes it on", async () => {
    await import("../src/main/preload");
    const answered = [{ label: "1", question: P1 }];
    await electron.api.sweepPlan(["1"], "do it", "Jake", answered);
    expect(electron.calls.at(-1)).toEqual(["milo:sweep-plan", ["1"], "do it", "Jake", answered]);
  });
  it("main.ts hands it to sweepPlan and returns question and printed", () => {
    const src = read("src/main/main.ts");
    const h = src.slice(src.indexOf('ipcMain.handle("milo:sweep-plan"'), src.indexOf('"milo:sweep-fill"'));
    expect(h).toMatch(/\banswered\b[\s\S]*sweepPlan\([\s\S]*\banswered\b/);
    expect(h).toMatch(/question: clipQuestion\(q\.question, 600\)/); // round 2: compare on the full text, clip only for the prompt
    expect(h).toMatch(/clipQuestion\(a\.question, 240\)/);
    expect(h).toMatch(/printed:[^\n]*printed\s*(!==?\s*false|\?\?\s*true)/);
  });
  it("App.tsx and global.d.ts pass it on", () => {
    expect(read("src/renderer/App.tsx")).toMatch(/plan:\s*\(skip,\s*answered\)\s*=>\s*window\.milo\.sweepPlan\(skip,\s*ask,\s*name,\s*answered\)/);
    expect(read("src/renderer/global.d.ts")).toMatch(/sweepPlan:\s*\([^)]*answered\?:/);
  });
});
