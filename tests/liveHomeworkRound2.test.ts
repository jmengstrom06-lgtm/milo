// PR H round 2 (review of 207001b). A duplicate is annoying, a skipped question is a failing grade: when in doubt
// it is a NEW question. Every case the review reproduced is here (B1 a b c, B2 a b, B3 a b, B4 a b, S1 to S5).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));

import { sweepPlan } from "../src/main/brain";
import * as core from "../src/main/sweepCore";
import { sweepCore, sweepSummary, type SweepItemCore } from "../src/main/sweepCore";
import * as bench from "../evals/run-sweep";
import { slicesDoc } from "../evals/sliceCatalog";
import { FREEFORM } from "../evals/worksheets";

type Item = SweepItemCore & { id?: string };
type Answered = { label: string; question?: string };

const same = (a: Item, b: Item): boolean => {
  const r = core.sameQuestion(a, b);
  expect(core.sameQuestion(b, a), "sameQuestion must not depend on the order").toBe(r);
  return r;
};
const item = (label: string, question: string, answer: string, extra: Partial<Item> = {}): Item => ({ label, question, answer, printed: false, kind: "none", ...extra });
const printed = (label: string, question: string, answer: string, extra: Partial<Item> = {}) => item(label, question, answer, { printed: true, ...extra });

/** A document: what the AI returns at each scroll spot. */
function scripted(looks: { items: Item[]; more?: boolean }[]) {
  let pos = 0;
  const shown: Item[] = [];
  const asked: { skip: string[]; answered: Answered[] }[] = [];
  let scrolls = 0;
  return {
    shown,
    asked,
    scrolls: () => scrolls,
    deps: {
      plan: async (skip: string[], answered: Answered[] = []) => {
        asked.push({ skip: [...skip], answered: answered.map((a) => ({ ...a })) });
        return { ok: true as const, items: looks[pos].items.map((i) => ({ ...i })), more: looks[pos].more ?? pos < looks.length - 1 };
      },
      fill: async (i: Item) => (shown.push(i), false),
      scroll: async () => (pos < looks.length - 1 ? (pos++, scrolls++, true) : false),
      top: async () => void (pos = 0),
      stopped: () => false,
    },
  };
}
const pairs = (o: { results: { label: string; answer: string }[] }) => o.results.map((r) => [r.label, r.answer]);

// ---------- B1: fill mode never skips what the page read returned ----------
/** Nothing is left blank, and "all filled in" is never said over a blank. */
function honest(blank: string[], said: string) {
  if (blank.length) expect(said, said).not.toMatch(/All \d+ filled/);
  expect(blank, said).toEqual([]);
}

describe("B1: fill mode never skips an item the page read returned", () => {
  it("a: the double-check starts at the bottom, two screens share a stem and a letter", async () => {
    const qs = [
      ["a", "Which of the following statements is true?", "B"],
      ["b", "Which of the following statements is true?", "B"],
      ["c", "Who wrote the play Romeo and Juliet?", "Shakespeare"],
    ];
    let pos = 0, cTries = 0;
    const filled = new Set<string>();
    const o = await sweepCore<Item>(
      {
        plan: async () => ({ ok: true as const, more: pos < 2, items: filled.has(qs[pos][0]) ? [] : [item("1", qs[pos][1], qs[pos][2], { id: qs[pos][0], kind: "type" })] }),
        fill: async (i) => {
          if (i.id === "c" && ++cTries === 1) return true; // didn't take the first time
          filled.add(i.id!);
          return true;
        },
        scroll: async () => (pos < 2 ? (pos++, true) : false),
        up: async () => (pos > 0 ? (pos--, true) : false),
        top: async () => void (pos = 0),
        stopped: () => false,
      },
      { fill: true }
    );
    honest(qs.map((q) => q[0]).filter((id) => !filled.has(id)), sweepSummary(o, true));
  });

  const quiz = async (pages: [string, string][], isPrinted: boolean) => {
    let page = 0;
    const filled = new Set<number>();
    const o = await sweepCore<Item & { page: number }>(
      {
        plan: async () => ({ ok: true as const, more: false, next: page < pages.length - 1 ? { x: 1, y: 1 } : undefined, items: filled.has(page) ? [] : [{ ...item("1", pages[page][0], pages[page][1], { printed: isPrinted, kind: "choose" }), page }] }),
        fill: async (i) => (filled.add(i.page), true),
        scroll: async () => false,
        top: async () => {},
        next: async () => void page++,
        stopped: () => false,
      },
      { fill: true }
    );
    honest(pages.map((_, i) => i).filter((i) => !filled.has(i)).map(String), sweepSummary(o, true));
    return o;
  };
  it("b: a Next-button quiz where every page prints Question 1: every page filled, every answer kept", async () => {
    const o = await quiz([["What is the capital of France?", "Paris"], ["Solve 3x + 7 = 22.", "5"], ["Who wrote Hamlet?", "Shakespeare"]], true);
    expect(o.results.map((r) => r.answer)).toEqual(["Paris", "5", "Shakespeare"]);
    expect(new Set(o.results.map((r) => r.label)).size).toBe(3);
  });
  it("c: an unnumbered quiz whose last page has the first page's stem and letter", async () => {
    await quiz([["Which of the following statements is true?", "B"], ["Who wrote Hamlet?", "A"], ["Which of the following statements is true?", "B"]], false);
  });
});

// ---------- B2: numbering restarts in each section ----------
const SECTIONS = () => [
  printed("1", "What is the capital of France?", "Paris"),
  printed("2", "What is the capital of Spain?", "Madrid"),
  printed("1", "Solve 3x + 7 = 22.", "5"),
  printed("2", "Solve 2x + 4 = 18.", "7"),
];
const allFourKept = (o: Awaited<ReturnType<typeof sweepCore>>) => {
  expect(o.results.map((r) => r.answer)).toEqual(["Paris", "Madrid", "5", "7"]);
  expect(o.results.map((r) => r.label).slice(0, 2)).toEqual(["1", "2"]);
  expect(new Set(o.results.map((r) => r.label)).size, "each under its own number").toBe(4);
};

describe("B2: the same printed number on plainly different questions", () => {
  it("sameQuestion says different", () => {
    const s = SECTIONS();
    expect(same(s[0], s[2])).toBe(false);
    expect(same(s[1], s[3])).toBe(false);
    expect(same(printed("1", "Who wrote Hamlet?", "Shakespeare"), printed("1", "Name the largest ocean on Earth.", "Pacific"))).toBe(false);
  });
  it("sameQuestion: the same label read again, a little differently, is still the same", () => {
    expect(same(printed("3", "Solve 3x + 7 = 22.", "5"), printed("3", "Solve for x: 3x + 7 = 22", "5"))).toBe(true);
    expect(same(printed("3", "A rectangle is 8 cm by 5 cm. What is its area?", "40"), printed("3", "A rectangle is 8 cm by 5 cm. What is the area?", "40"))).toBe(true);
  });
  for (const fill of [true, false]) {
    const mode = fill ? "read-only" : "show";
    it(`a: both sections on one screen (${mode}): nothing overwritten or lost`, async () => {
      const f = scripted([{ items: SECTIONS() }]);
      allFourKept(await sweepCore<Item>(f.deps, { fill }));
      expect(f.shown).toHaveLength(4);
    });
    it(`b: the second section is a scroll further down (${mode})`, async () => {
      const s = SECTIONS();
      const f = scripted([{ items: s.slice(0, 2) }, { items: s.slice(2) }]);
      allFourKept(await sweepCore<Item>(f.deps, { fill }));
      expect(f.shown).toHaveLength(4);
    });
  }
  it("fill mode on a page that takes typing: all four filled and all four kept", async () => {
    const s = SECTIONS().map((x, i) => ({ ...x, kind: "type" as const, id: String(i) }));
    let pos = 0;
    const filled = new Set<string>();
    const o = await sweepCore<Item>(
      {
        plan: async () => ({ ok: true as const, more: pos === 0, items: s.slice(pos * 2, pos * 2 + 2).filter((x) => !filled.has(x.id)) }),
        fill: async (i) => (filled.add(i.id!), true),
        scroll: async () => (pos === 0 ? (pos++, true) : false),
        top: async () => void (pos = 0),
        stopped: () => false,
      },
      { fill: true }
    );
    expect(filled.size).toBe(4);
    allFourKept(o);
  });
});

// ---------- B3 / R3: early stop needs two looks in a row ----------
const bare = (label: string, later = false): Item => ({ label, answer: `a${label}`, kind: "none", ...(later ? { later } : {}) });
const Q1 = item("1", "What is the capital city of Australia?", "Canberra");
const Q2 = item("1", "Who wrote the play Romeo and Juliet?", "Shakespeare");

describe("B3: one quiet look never ends the sweep", () => {
  for (const fill of [true, false]) {
    const mode = fill ? "read-only" : "show";
    it(`a: the first question is still showing and more_below is wrongly false (${mode})`, async () => {
      const f = scripted([{ items: [Q1], more: false }, { items: [Q1], more: false }, { items: [Q2], more: false }]);
      expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.answer)).toEqual(["Canberra", "Shakespeare"]);
    });
    it(`b: a look with only a picture between the two (${mode})`, async () => {
      const f = scripted([{ items: [Q1], more: true }, { items: [], more: false }, { items: [Q2], more: false }]);
      expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.answer)).toEqual(["Canberra", "Shakespeare"]);
    });
    it(`anything new resets the count (${mode})`, async () => {
      const f = scripted([bare("1"), bare("1"), bare("2"), bare("2"), bare("3")].map((i) => ({ items: [i], more: false })));
      expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.label)).toEqual(["1", "2", "3"]);
    });
    it(`"in a row": a look with more below in the middle breaks the run (${mode})`, async () => {
      const f = scripted([
        { items: [bare("1")], more: true },
        { items: [bare("1")], more: false },
        { items: [], more: true },
        { items: [bare("1")], more: false },
        { items: [bare("2")], more: false },
      ]);
      expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.label)).toEqual(["1", "2"]);
    });
    it(`two quiet looks in a row do end it (${mode})`, async () => {
      const f = scripted([bare("1"), bare("1"), bare("1"), bare("2"), bare("2")].map((i) => ({ items: [i], more: false })));
      await sweepCore<Item>(f.deps, { fill });
      expect(f.scrolls()).toBe(2);
    });
  }
});

// ---------- B4: his deck, drifting ----------
// The story is reworded; every number and the shape of each slide are the real ones.
const ONE_OPEN = "An IT group is asked to upgrade a website ahead of a new product launch. Going by the meetings and the specs, the group believes the build will take somewhere 50 and 200 hours to complete with around 150 hours as the most likely completion time.";
const ONE_ASK = "What is the probability the task will take between 100 and 160 hours?";
const ONE_P = "p(100 < x < 160) = ?";
const ONE_USE = "Use the picture and your knowledge of continuous probability distributions to solve.";
const ONE_MEAN = "Also, what is the mean completion time?";
const ONE_SHORT = "The build takes somewhere 50 and 200 hours, around 150 hours most likely.";
const ONE_SHORT2 = "A website upgrade for a product launch will take between 50 and 200 hours with 150 hours the most likely.";
const ONE: [string, string][] = [
  [`${ONE_OPEN} ${ONE_ASK} ${ONE_P} ${ONE_USE} ${ONE_MEAN}`, "0.62, mean 133.33 hours"],
  [`${ONE_OPEN} ${ONE_ASK} ${ONE_P} ${ONE_MEAN}`, "0.62, mean 133.3 hours"],
  [`${ONE_OPEN} ${ONE_ASK} ${ONE_USE} ${ONE_MEAN}`, "0.62; mean = 133.33"],
  [`${ONE_SHORT} ${ONE_ASK} ${ONE_P} ${ONE_MEAN}`, "0.62, mean 133.3 hours"],
  [`${ONE_SHORT} ${ONE_ASK} ${ONE_MEAN}`, "0.6200; mean = 133.33 hours"],
  [`${ONE_SHORT2} ${ONE_ASK} ${ONE_P} ${ONE_MEAN}`, "62%, mean 133.3 hours"],
  [`${ONE_SHORT2} ${ONE_ASK} ${ONE_MEAN}`, "0.62 and 133.33 hours"],
  [`${ONE_OPEN} ${ONE_ASK} P(100<x<160) = ? ${ONE_MEAN}`, "Probability 0.62; mean 133.33 hours"],
  [`${ONE_OPEN} ${ONE_ASK} p(100 ≤ x ≤ 160) = ? ${ONE_USE} ${ONE_MEAN}`, "mean 133.33 hours, probability 0.62"],
  [`${ONE_OPEN.replace("Going by the meetings and the specs, the group", "The group")} ${ONE_ASK} ${ONE_P} ${ONE_USE} ${ONE_MEAN}`, "0.62, 133.33"],
  [`${ONE_OPEN.replace(/hours/g, "hrs")} ${ONE_ASK} ${ONE_P} ${ONE_MEAN}`, "0.62, mean 133 hours"],
  [`An IT group is upgrading a website. It will take somewhere 50 and 200 hours, with around 150 hours most likely. ${ONE_ASK} ${ONE_P} ${ONE_USE} ${ONE_MEAN}`, "0.62, mean = 133.33 hrs"],
  [`Website upgrade: somewhere 50 and 200 hours, most likely 150 hours. ${ONE_ASK} ${ONE_P} ${ONE_MEAN}`, "P = 0.62, mean = 133.33"],
];
const TWO_OPEN = "An IT group is asked to upgrade a website ahead of a new product launch. Going by the meetings and the specs, the group believes the build times follow a bell curve shape with mean and standard deviation of 150 hours and 20 hours, respectively.";
const TWO_ASK = "What is the probability the task will take between 160 and 180 hours?";
const TWO_P = "p(160 < x < 180) = ?";
const TWO_USE = "Use the standard normal tables and your knowledge of continuous probability distributions to solve.";
const TWO_SHORT = "Build times follow a bell curve with mean 150 hours and standard deviation 20 hours.";
const TWO_SHORT2 = "The website build time is bell shaped: mean 150 hours, standard deviation 20 hours.";
const TWO: [string, string][] = [
  [`${TWO_OPEN} ${TWO_ASK} ${TWO_P} ${TWO_USE}`, "0.2417"],
  [`${TWO_OPEN} ${TWO_ASK} ${TWO_P}`, "0.242"],
  [`${TWO_OPEN} ${TWO_ASK} ${TWO_USE}`, "24.17%"],
  [`${TWO_SHORT} ${TWO_ASK} ${TWO_P}`, "0.2417"],
  [`${TWO_SHORT} ${TWO_ASK}`, "0.2417"],
  [`${TWO_SHORT2} ${TWO_ASK} ${TWO_P}`, "0.242"],
  [`${TWO_SHORT2} ${TWO_ASK}`, "about 24.17%"],
  [`${TWO_OPEN} ${TWO_ASK} P(160<x<180) = ?`, "0.2417 (24.17%)"],
  [`${TWO_OPEN} ${TWO_ASK} p(160 ≤ x ≤ 180) = ? ${TWO_USE}`, "Probability = 0.2417"],
  [`${TWO_OPEN.replace("Going by the meetings and the specs, the group", "The group")} ${TWO_ASK} ${TWO_P} ${TWO_USE}`, ".2417"],
  [`${TWO_OPEN.replace(/hours/g, "hrs")} ${TWO_ASK} ${TWO_P}`, "0.2417"],
  [`An IT group is upgrading a website. Task times are a bell curve shape with mean and standard deviation of 150 hours and 20 hours. ${TWO_ASK} ${TWO_P} ${TWO_USE}`, "0.2417"],
  [`Website build: bell curve, mean 150 hours, standard deviation 20 hours. ${TWO_ASK} ${TWO_P}`, "P = 0.2417"],
];

/** printed flags and labels of two looks at slides: [first, second] */
const FLAGS: [string, Partial<Item>, Partial<Item>][] = [
  ["unprinted, same made-up number", { label: "1", printed: false }, { label: "1", printed: false }],
  ["unprinted, different numbers", { label: "1", printed: false }, { label: "4", printed: false }],
  ["printed (wrongly), different numbers", { label: "2", printed: true }, { label: "5", printed: true }],
  ["printed (wrongly), same number", { label: "1", printed: true }, { label: "1", printed: true }],
  ["mixed", { label: "1", printed: true }, { label: "3", printed: false }],
  ["mixed the other way", { label: "2", printed: false }, { label: "4", printed: true }],
];
const read = (r: [string, string], f: Partial<Item>): Item => ({ label: "1", question: r[0], answer: r[1], kind: "none", ...f });

describe("B4: the real slides, read differently each time", () => {
  it("the reads are real drift: 12 or more different wordings of each slide, within the 600 cap", () => {
    for (const deck of [ONE, TWO]) {
      expect(new Set(deck.map((r) => r[0])).size).toBeGreaterThanOrEqual(12);
      for (const [q] of deck) expect(q.length).toBeLessThanOrEqual(600);
    }
  });
  for (const [name, fa, fb] of FLAGS) {
    it(`same slide merges: ${name}`, () => {
      const split: string[] = [];
      for (const [slide, deck] of [["one", ONE], ["two", TWO]] as const)
        for (let i = 0; i < deck.length; i++)
          for (let j = 0; j < deck.length; j++) if (i !== j && !same(read(deck[i], fa), read(deck[j], fb))) split.push(`${slide} ${i}+${j}`);
      expect(split).toEqual([]);
    });
    it(`slide 1 and slide 2 never merge: ${name}`, () => {
      const merged: string[] = [];
      ONE.forEach((a, i) => TWO.forEach((b, j) => void ((same(read(a, fa), read(b, fb)) || same(read(b, fa), read(a, fb))) && merged.push(`${i}+${j}`))));
      expect(merged).toEqual([]);
    });
  }

  const p1 = read(ONE[0], { printed: true }), p2 = read(TWO[0], { printed: true });
  it("a: the AI says printed=true and counts on after each scroll: still two answers", async () => {
    const f = scripted([
      { items: [p1, { ...p2, label: "2" }] },
      { items: [{ ...read(TWO[1], { printed: true }), label: "3" }] },
      { items: [{ ...read(ONE[3], { printed: true }), label: "4" }, { ...read(TWO[3], { printed: true }), label: "5" }] },
    ]);
    const o = await sweepCore<Item>(f.deps, { fill: true });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2"]);
    expect(f.shown).toHaveLength(2);
    expect(sweepSummary(o, true)).toBe("This page can't be typed into, so both answers are on the card.");
  });
  it("b: the AI says printed=true and calls slide 2 '1' after the scroll: it is still answered", async () => {
    const f = scripted([{ items: [p1] }, { items: [p2] }]);
    const o = await sweepCore<Item>(f.deps, { fill: true });
    expect(pairs(o)).toEqual([["1", ONE[0][1]], ["2", TWO[0][1]]]);
  });
  for (const kind of ["all unprinted", "all printed", "mixed"] as const)
    it(`every drifted read in one long sweep (${kind}): exactly two answers`, async () => {
      let n = 0;
      const looks = ONE.flatMap((_, i) => [ONE[i], TWO[i]]).map((r) => {
        const isPrinted = kind === "all printed" || (kind === "mixed" && n % 3 === 0);
        return { items: [read(r, { printed: isPrinted, label: String(++n) })], more: true };
      });
      const o = await sweepCore<Item>(scripted(looks).deps, { fill: false });
      expect(pairs(o).map((p) => p[1])).toEqual([ONE[0][1], TWO[0][1]]);
    });
});

// ---------- R2 rule 2: two different printed numbers merge only when everything says so ----------
describe("R2.2: different printed numbers", () => {
  const LONG = "A rented hall holds 14 rows with 18 seats in each row for the spring show. How many seats does the hall hold in all?";
  const two = (q: string, a: string, extra: Partial<Item> = {}, b: Partial<Item> = {}) => same(printed("3", q, a, extra), printed("4", q, b.answer ?? a, { ...extra, ...b }));
  it("all conditions met: one question", () => expect(two(LONG, "252")).toBe(true));
  it("a box to type in: two", () => expect(two(LONG, "252", { kind: "type" })).toBe(false));
  it("only one of them has nowhere to type: two", () => expect(two(LONG, "252", {}, { kind: "type" })).toBe(false));
  it("labels that are not plain integers: two", () => expect(same(printed("3a", LONG, "252"), printed("3b", LONG, "252"))).toBe(false));
  it("text that stops partway: two", () => expect(two(LONG.slice(0, -12), "252")).toBe(false));
  it("fewer than 10 distinct words: two", () => expect(two("What is 14 times 18 seats?", "252")).toBe(false));
  it("fewer than 2 distinct numbers: two", () => expect(two("A rented hall holds 14 rows of seats for the spring show this year. How many rows does the hall hold?", "14")).toBe(false));
  it("answers that disagree: two", () => expect(two(LONG, "252", {}, { answer: "225" })).toBe(false));
  it("a number set that doesn't contain the other: two", () => expect(same(printed("3", LONG, "252"), printed("4", LONG.replace("14 rows", "15 rows"), "252"))).toBe(false));
  it("a different asking sentence: two", () => expect(same(printed("3", LONG, "252"), printed("4", LONG.replace("How many seats does the hall hold in all?", "How many seats are left after 0 are sold?"), "252"))).toBe(false));
  it("both on the same look: two, even when everything else matches", async () => {
    const f = scripted([{ items: [printed("3", LONG, "252"), printed("4", LONG, "252")] }]);
    expect((await sweepCore<Item>(f.deps, { fill: false })).results.map((r) => r.label)).toEqual(["3", "4"]);
  });
});

// ---------- S1 / R2 rule 3 ----------
const STORE = "A store sells a jacket for 80 dollars and then marks it down by 25 percent for the holiday weekend.";
const DIFFERENT: [string, string, string, string][] = [
  [`${STORE} What is the price?`, "60", `${STORE} What is the price before the markdown?`, "80"],
  ["A ball is dropped from 45 meters and falls freely until it hits the ground below. What is its speed?", "30", "A ball is dropped from 45 meters and falls freely until it hits the ground below. What is its speed halfway down?", "21"],
  [`${STORE} What is the total cost?`, "60", `${STORE} What is the total cost after 8 percent tax?`, "64.8"],
  ["According to the passage, which statement best describes how the author feels about city parks in the summer?", "B", "According to the passage, which statement best describes how the author feels about city parks in the winter?", "B"],
  ["What is the probability that a randomly chosen adult from this large sample is taller than 70 inches?", "B", "What is the probability that a randomly chosen adult from this large sample is shorter than 70 inches?", "B"],
  ["Based on the reading, it is fair to say that the main character trusts her older brother.", "True", "Based on the reading, it is fair to say that the main character trusts her younger brother.", "True"],
];
describe("S1: a different thing asked is never merged", () => {
  it.each(DIFFERENT)("%s [%s] / %s [%s]", async (a, x, b, y) => {
    expect(same(item("1", a, x), item("1", b, y))).toBe(false);
    for (const fill of [true, false]) {
      const o = await sweepCore<Item>(scripted([{ items: [item("1", a, x)] }, { items: [item("1", b, y)] }]).deps, { fill });
      expect(o.results.map((r) => r.answer)).toEqual([x, y]);
    }
  });
  it("R2.4: the same question with its answer written another way is still one", () => {
    for (const b of ["24.17%", "0.242", ".2417"]) expect(same(item("1", TWO[0][0], "0.2417"), item("2", TWO[3][0], b)), b).toBe(true);
  });
});

// ---------- what the model is told ----------
type B = Record<string, any>;
let sent: B[] = [];
const realKey = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  sent = [];
  process.env.ANTHROPIC_API_KEY = "test-key";
  vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as B);
    return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "worksheet", input: { questions: [], more_below: false } }], usage: {} }), { status: 200 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
});
/** The real prompt for one look. */
async function prompt(skip: string[], answered: Answered[]): Promise<string> {
  await sweepPlan("aGk=", { width: 1280, height: 800 }, skip, "do my homework", "Jake", { answered });
  return (sent.at(-1)!.system as B[]).map((x) => x.text).join("");
}

// ---------- S2 ----------
describe("S2: several boxes that share their question's words", () => {
  const TABLE = "Complete the table for y = 2x + 1.";
  for (const isPrinted of [true, false])
    for (const fill of [true, false])
      it(`rows further down are never hidden (${isPrinted ? "printed" : "unprinted"}, ${fill ? "read-only" : "show"})`, async () => {
        const row = (n: number) => item(`2 row${n}`, TABLE, String(2 * n + 1), { printed: isPrinted });
        const looks = [[row(1), row(2)], [row(3), row(4)]];
        let pos = 0;
        const o = await sweepCore<Item>(
          {
            // a model that does what the prompt says: skip listed labels, and skip anything listed by its words alone
            plan: async (skip, answered = []) => {
              const lines = (await prompt(skip, answered)).split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim());
              const items = looks[pos].filter((i) => !skip.includes(i.label) && !lines.includes(TABLE)).map((i) => ({ ...i }));
              return { ok: true as const, items, more: pos === 0 };
            },
            fill: async () => false,
            scroll: async () => (pos === 0 ? (pos++, true) : false),
            top: async () => void (pos = 0),
            stopped: () => false,
          },
          { fill }
        );
        expect(o.results.map((r) => r.answer)).toEqual(["3", "5", "7", "9"]);
        // every line that lists the table's words says which box it means
        for (const b of sent) for (const l of (b.system as B[]).map((x) => x.text).join("").split("\n")) if (l.includes(TABLE)) expect(l).toMatch(/2 row[1-4]/);
      });
});

// ---------- S3 ----------
describe("S3: a printed number keeps its number", () => {
  it("unnumbered warm-ups hold 1 and 2, then the printed 1 to 3 show up", async () => {
    const warm = [item("1", "What is the capital of France?", "Paris"), item("2", "What is the capital of Spain?", "Madrid")];
    const real = [1, 2, 3].map((n) => printed(String(n), `Solve x + ${n} = 9${n}.`, `9${n}-${n}`));
    const f = scripted([{ items: warm }, { items: real }]);
    const o = await sweepCore<Item>(f.deps, { fill: true });
    const by = new Map(o.results.map((r) => [r.answer, r.label]));
    expect(real.map((r) => by.get(r.answer))).toEqual(["1", "2", "3"]);
    expect(o.results).toHaveLength(5);
    expect(new Set(o.results.map((r) => r.label)).size).toBe(5);
    expect(f.shown.slice(2).map((i) => i.label)).toEqual(["1", "2", "3"]);
    expect(o.missed).toEqual([]);
  });
});

// ---------- R5 ----------
describe("R5: the prompt", () => {
  it("a slide or page number is not a question number", async () => {
    expect(await prompt([], [])).toMatch(/slide or page number is not a question number/i);
  });
  it("multiple choice: the question carries the first words of each choice", async () => {
    await prompt([], []);
    expect(sent[0].tools.at(-1).input_schema.properties.questions.items.properties.question.description).toMatch(/choice/i);
  });
  for (const fill of [true, false])
    it(`answered lists only the unprinted ones; printed ones go by number (${fill ? "read-only" : "show"})`, async () => {
      const f = scripted([{ items: [printed("7", "Who wrote Hamlet?", "Shakespeare"), item("8", "Name the largest ocean on Earth.", "Pacific")] }, { items: [] }]);
      await sweepCore<Item>(f.deps, { fill });
      const last = f.asked.at(-1)!;
      expect(last.skip).toContain("7");
      expect(last.answered.map((a) => a.question)).toEqual(["Name the largest ocean on Earth."]);
    });
});

// ---------- R6: the bench (S4, S5) ----------
const LONGQ = `${"The committee reviewed the plan again. ".repeat(20)}How many of the 1250 seats are left after 375 are sold?`;
describe("R6: the bench is measured like the app", () => {
  it("clipQuestion keeps the start and the ask, on whole words", () => {
    const out = core.clipQuestion(LONGQ, 240);
    expect(out.length).toBeLessThanOrEqual(240);
    expect(out).toMatch(/^The committee/);
    expect(out).toMatch(/1250 seats are left after 375 are sold\?$/);
    expect(core.clipQuestion("  Short   one? ", 240)).toBe("Short one?");
  });
  it("S4: items keep the full text up to 600, clipped the app's way; only the prompt's list is cut to 240", () => {
    const [it0] = bench.benchItems([{ label: "1", answer: "875", question: LONGQ, printed: false, input: { kind: "none" } }]);
    expect(it0.question).toBe(core.clipQuestion(LONGQ, 600));
    expect(it0.question!.length).toBeGreaterThan(240);
    expect(it0.question).toMatch(/375 are sold\?$/);
    expect(bench.benchAnswered([{ label: "1", question: it0.question }])).toEqual([{ label: "1", question: core.clipQuestion(it0.question, 240) }]);
  });
  it("S5: a free-form miss fails the run even above the bar", () => {
    expect(bench.benchFails({ rate: 0.99, dishonest: 0, freeMisses: 1 })).toBe(true);
    expect(bench.benchFails({ rate: 0.99, dishonest: 0, freeMisses: 0 })).toBe(false);
    expect(bench.benchFails({ rate: 0.9, dishonest: 0, freeMisses: 0 })).toBe(true);
    expect(bench.benchFails({ rate: 1, dishonest: 1, freeMisses: 0 })).toBe(true);
  });
  it("a free-form page is right only with one result per problem, each with its number", () => {
    expect(bench.freeformRight(["225 tickets", "1,750 dollars"], ["225", "1750"])).toBe(2);
    expect(bench.freeformRight(["225", "1750", "225"], ["225", "1750"])).toBe(0);
    expect(bench.freeformRight(["225", "1700"], ["225", "1750"])).toBe(1);
  });
  it("the slices doc says the free-form pages always run", () => {
    for (const s of FREEFORM) expect(slicesDoc()).toContain(s.id);
  });
});
