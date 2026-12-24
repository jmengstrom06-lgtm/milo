// S4.md "Fixes after review round 2", points 2 to 9 and the calculator half of 11, with fakes. Every number, verdict and
// count here is worked by hand.
import { describe, expect, it } from "vitest";
import { makeClassSet, numbersClash, stepsAgree, type ClassSet, type ItemDeps } from "../src/main/studyItems";
import { cleanProgress, wholeSet } from "../src/renderer/kit/studyProgress";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";

const entry = (key: string, title: string, pages: string[]): FileEntry => ({ key, title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages }), units: [], source: "d2l" });
const PAGE = "Inventory cost flow: FIFO sends the oldest costs out first. LIFO sends the newest costs out first. Bring your calculator to every class.";
const IX: ClassIndex = { v: 1, classId: "acct1", at: 1, more: 0, files: [entry("/ch6.pdf", "Ch 6 Slides", [PAGE])] };
const OLDEST = "FIFO sends the oldest costs out first.";

type Raw = Record<string, unknown> & { prompt: string; answer: string };
const q = (prompt: string, answer: string, o: Record<string, unknown> = {}): Raw => ({ kind: "card", skill: "Basics", prompt, answer, hint: "", steps: [], graph: null, source: "S1", quote: OLDEST, ...o });
const A = q("Under FIFO, which costs leave first?", "the oldest costs");
const B = q("Under LIFO, which costs leave first?", "the newest costs");

type Row = { n: number; answer: string; unclear?: boolean; quoted?: boolean };
type Asked = Parameters<ItemDeps["read"]>[0]["items"][number];
function fakes(writes: (Raw[] | Record<string, unknown>)[], o: { read?: (i: Asked) => Row[]; math?: ItemDeps["math"] } = {}) {
  const truth = new Map(writes.flatMap((w) => (Array.isArray(w) ? w : (w.items as Raw[]))).map((r) => [r.prompt, r.answer]));
  let n = 0;
  const d: ItemDeps = {
    write: async () => {
      const w = writes[n++] ?? [];
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "Here.", ...(Array.isArray(w) ? { items: w } : w) } as any };
    },
    read: async (x) => ({ ok: true, data: x.items.flatMap((i) => o.read?.(i) ?? [{ n: i.n, answer: truth.get(i.prompt) ?? "supported", quoted: true }]) }),
    same: async (x) => ({ ok: true, data: x.items.map((i) => ({ n: i.n, verdict: "same" as const })) }),
    math: o.math ?? (async () => ({ status: "unchecked" })),
    allowed: () => true,
    log: () => {},
  };
  return { d };
}
type Ask = Parameters<typeof makeClassSet>[0];
const ask = (o: Partial<Ask> = {}): Ask => ({ ix: IX, request: "practice on inventory cost flow", mode: "practice", count: 3, topics: [], weak: [], ...o });
async function set(d: ItemDeps, o: Partial<Ask> = {}): Promise<ClassSet> {
  const r = await makeClassSet(ask(o), d);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as Extract<typeof r, { ok: true }>).data;
}
const prompts = (s: ClassSet) => s.items.map((i) => i.prompt);

describe("3. a set that was left, and a set that got more", () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `q${i}` }));
  it("opened again it is not growing, and its words match what is there", () => {
    const two = wholeSet({ say: "Here are the first 2 from your Ch 6 Slides. More are coming.", items: items(2), growing: true } as any) as any;
    expect([two.say, !!two.growing, two.items.length]).toEqual(["Here are 2.", false, 2]);
    const one = wholeSet({ say: "Here is the first one. More are coming.", items: items(1) } as any) as any;
    expect(one.say).toBe("Here's one.");
    expect((wholeSet({ say: "Here are 5 on FIFO.", items: items(5) } as any) as any).say).toBe("Here are 5 on FIFO.");
  });
  const r = (correct: boolean) => ({ correct, answer: "a", feedback: "" });
  it("finished at 2, now 5: the first unanswered one, the old answers kept for the score", () => {
    const p = cleanProgress({ i: 1, lesson: -1, results: [r(true), r(false)], left: null, finished: true, of: 2, at: 1 }, 5, false)!;
    expect([p.finished, p.i, p.results.filter(Boolean).length, p.results.filter((x) => x?.correct).length]).toEqual([false, 2, 2, 1]);
  });
  it("one was skipped before the end: that one is the first unanswered", () => {
    const p = cleanProgress({ i: 1, lesson: -1, results: [null, r(true)], left: null, finished: true, of: 2, at: 1 }, 4, false)!;
    expect([p.finished, p.i]).toEqual([false, 0]);
  });
  it("then the rest answered: finished, and all five count", () => {
    const p = cleanProgress({ i: 4, lesson: -1, results: [r(true), r(false), r(true), r(true), r(true)], left: null, finished: true, of: 5, at: 1 }, 5, false)!;
    expect([p.finished, p.results.filter((x) => x?.correct).length]).toEqual([true, 4]);
  });
});

describe("4. a lesson point stays as supported only when the whole answer is 'supported'", () => {
  const answers = ["supported", "Supported.", "wrong", "false", "Incorrect", "contradicted", "inaccurate", "No.", "not supported", "Not supported by the passage", "Supported in part, but the formula is wrong", "partly supported", "supported and wrong", "unclear"];
  it("each answer, one point each", async () => {
    const points = answers.map((_, i) => ({ say: `Point ${i}: FIFO sends the oldest costs out first.`, write: "", source: "S1", quote: OLDEST }));
    const read = (i: Asked) => {
      const m = /Point (\d+):/.exec(i.prompt);
      return (m ? [{ n: i.n, answer: answers[+m[1]], quoted: true }] : undefined) as Row[];
    };
    const s = await set(fakes([{ lesson: { points }, items: [A, B] }], { read }).d, { mode: "learn", count: 2 });
    const kept = new Map((s.lesson?.points ?? []).map((p) => [answers[+/Point (\d+)/.exec(p.say)![1]], p]));
    expect([...kept.keys()]).toEqual(["supported", "Supported.", "unclear"]);
    expect([kept.get("supported")!.checked, kept.get("Supported.")!.checked]).toEqual(["source", "source"]);
    expect([kept.get("unclear")!.checked, kept.get("unclear")!.src]).toEqual(["none", null]);
  });
});

/** Is a set's only item still there when the second reader answers `theirs` and the judge says "same"? */
async function shown(ours: string, theirs: string) {
  const item = q("What is the value asked about in the inventory cost flow?", ours);
  const r = await makeClassSet(ask({ count: 1 }), fakes([[item], []], { read: (i) => [{ n: i.n, answer: theirs, quoted: true }] }).d);
  return r.ok && r.data.items.length === 1;
}
describe("5. the guard on numbers", () => {
  const same: [string, string][] = [
    ["$0.5$", "50%"], ["$x = 4$", "4"], ["45%", "0.45"], ["12.5 percent", "0.125"],
    ["1.5 hours", "90 minutes"], ["45 min", "0.75 hours"], ["3 m", "300 cm"], ["3 km", "3000 m"], ["250 cm", "2.5 m"],
    ["2 kg", "2000 g"], ["1.5 L", "1500 mL"], ["$2.50", "250 cents"],
    ["1 1/2", "1.5"], ["1½", "1.5"], ["2½ hours", "150 minutes"],
    ["(500)", "-500"], ["a loss of 500", "-500"], ["(500)", "a loss of 500"],
    ["5 million", "5000000"], ["$5 million", "$5,000,000"],
  ];
  const different: [string, string][] = [
    ["$0.5$", "5%"], ["45%", "0.54"], ["3 hours", "90 minutes"], ["3 m", "30 cm"], ["3 km", "300 m"], ["2 kg", "200 g"],
    ["1.5 L", "150 mL"], ["$2.50", "25 cents"], ["1½", "0.5"], ["(500)", "5000"], ["a loss of $500", "$600"], ["5 million", "500000"],
  ];
  it("the same quantity written another way stays", async () => {
    for (const [a, b] of same) {
      expect(await shown(a, b), `${a} / ${b}`).toBe(true);
      expect(await shown(b, a), `${b} / ${a}`).toBe(true);
    }
  });
  it("another quantity goes, though the judge says same", async () => {
    for (const [a, b] of different) {
      expect(await shown(a, b), `${a} / ${b}`).toBe(false);
      expect(await shown(b, a), `${b} / ${a}`).toBe(false);
    }
  });
});

describe("6. the steps and the answer", () => {
  const w = (...lines: string[]) => lines.map((write) => ({ say: "", write }));
  it("a last step that begins with Check is skipped", () => {
    expect(stepsAgree(w("x = 4", "Check: 2(4) + 1 = 9"), "4")).toBe(true);
    expect(stepsAgree(w("x = 5", "Check: 2(4) + 1 = 9"), "4")).toBe(false);
    expect(stepsAgree([...w("x = 4"), { say: "Check it: 8 + 1 = 9", write: "" }], "4")).toBe(true);
  });
  it("the last step that states the answer is the one looked at", () => {
    const steps = w("100 x 6 = 600", "600 + 400 = 1,000");
    expect(stepsAgree(steps, "1,000")).toBe(true);
    expect(stepsAgree(steps, "600")).toBe(false);
    expect(stepsAgree([...w("x = 4"), { say: "So that is the cost of one unit.", write: "" }], "4")).toBe(true);
    expect(stepsAgree([...w("x = 4"), { say: "So that is the cost of one unit.", write: "" }], "5")).toBe(false);
  });
});

describe("7. the guard is quick on any input, and leaves long lists to the judge", () => {
  /** The fastest of five, so a busy machine doesn't fail it. */
  const ms = (f: () => unknown) => Math.min(...Array.from({ length: 5 }, () => { const t = performance.now(); f(); return performance.now() - t; }));
  const N = 40_000;
  const list = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i).join(", ");
  const inputs: [string, string, string][] = [
    ["one long number", "1".repeat(N), "2".repeat(N)],
    ["many ones", "1 ".repeat(N / 2), "2 ".repeat(N / 2)],
    ["3000 numbers", list(0, 3000), list(5000, 3000)],
    ["units everywhere", "3 h ".repeat(N / 4), "7 min ".repeat(N / 6)],
    ["mixed fractions", "1 1/2 ".repeat(N / 6), "2½ ".repeat(N / 3)],
    ["dollar signs", "$".repeat(N), "5"],
    ["brackets", "(".repeat(N) + "5", "(5".repeat(N / 2)],
    ["just under two thousand", "3 m ".repeat(499), "7 cm ".repeat(399)],
    ["40 a side", list(0, 40), list(500, 40)],
  ];
  it.each(inputs)("%s: under 20 ms", (_n, a, b) => {
    expect(ms(() => numbersClash(a, b))).toBeLessThan(20);
    expect(ms(() => stepsAgree([{ say: "", write: a }], b))).toBeLessThan(20);
  });
  it("40 numbers a side are still compared; 41 are the judge's", async () => {
    expect(numbersClash(list(0, 40), list(500, 40))).toBe(true);
    expect(numbersClash(list(0, 41), list(500, 41))).toBe(false);
    expect(await shown(list(0, 41), list(500, 41))).toBe(true);
  });
});

describe("8. a question in other words is the same question", () => {
  const WORDS = "ledger inventory supplier warehouse shipment invoice discount freight customer retailer quarter markup margin receipt cashier bundle pallet season audit forecast".split(" ");
  const of = (words: string[]) => q(`Explain how ${words.join(" ")} connect?`, "the oldest costs");
  const made = async (first: Raw[], second: Raw[], count = 3) => set(fakes([first, second]).d, { count });
  it("the same words in another order: dropped, asked again, and not counted as failing the check", async () => {
    const one = of(WORDS.slice(0, 8));
    const turned = of([...WORDS.slice(0, 8)].reverse());
    const s = await made([one, turned, A], [B]);
    expect(prompts(s)).toEqual([one.prompt, A.prompt, B.prompt]);
    expect(s.note).toBe("");
  });
  it("only repeats the second time: fewer than asked, and nothing says one failed the check", async () => {
    const one = of(WORDS.slice(0, 8));
    const s = await made([one], [of([...WORDS.slice(0, 8)].reverse())]);
    expect(prompts(s)).toEqual([one.prompt]);
    expect(s.note).not.toContain("didn't pass");
  });
  it("19 of 20 words the same: a repeat", async () => {
    const s = await made([of(WORDS), of([...WORDS.slice(0, 19), "turnover"])], [], 2);
    expect(s.items.length).toBe(1);
  });
  it("12 of 20 words the same: another question", async () => {
    const other = "payroll bond dividend lease patent goodwill accrual deferral".split(" ");
    const s = await made([of(WORDS), of([...WORDS.slice(0, 12), ...other])], [], 2);
    expect(s.items.length).toBe(2);
  });
});

describe("9. a quoted sentence the reader doesn't vouch for", () => {
  it("quoted missing counts as false: the page stays, no sentence is marked", async () => {
    const run = async (row: Partial<Row>) => (await set(fakes([[A]], { read: (i) => [{ n: i.n, answer: A.answer, ...row }] }).d, { count: 1 })).items[0].src;
    expect((await run({ quoted: true }))?.quote).toBe(OLDEST);
    for (const row of [{}, { quoted: false }]) expect(await run(row)).toMatchObject({ piece: "/ch6.pdf#p1", quote: "" });
  });
});

describe("11. the calculator takes at most 6 number items at a time", () => {
  it("20 number items", async () => {
    let now = 0;
    let most = 0;
    let all = 0;
    const math: ItemDeps["math"] = async () => {
      most = Math.max(most, ++now);
      all++;
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return { status: "match" } as any;
    };
    const items = Array.from({ length: 20 }, (_, i) => q(`A shop buys ${i + 11} units at $6 each. What is the total cost?`, `$${6 * (i + 11)}`));
    const s = await set(fakes([items], { math }).d, { count: 20 });
    expect(s.items.length).toBe(20);
    expect([all, most]).toEqual([20, 6]);
  });
});
