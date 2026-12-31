// The measuring run (evals/run-measure.ts): its tables, its stops and what it counts. No AI, no network, no browser.
import { AsyncResource } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { guessed, meter, strays, readLines, stamped, type Body } from "../evals/measure/meter";
import { tooEarly, HEAD, markdown, marks, median, plain, runAll, split, table, versus, type Deps, type Done, type Line, type Row, type Step } from "../evals/measure/runner";
import { judge, near, PAIRS, PROBLEMS, problemWords, touches } from "../evals/measure/screens";
import { standin } from "../evals/measure/standin";
import { checked, graded, notOn, overheard, roots, steps, TODAY, type Pics } from "../evals/measure/steps";

const line = (usd: number, more: Partial<Line> = {}): Line => ({ model: "claude-sonnet-5-5", what: "screen", usd, in: 1000, out: 100, read: 0, write: 0, ...more });
const row = (item: string, usd: number, more: Partial<Row> = {}): Row => ({ part: "1", job: "Look", arm: TODAY, item, ok: true, usd, secs: 2, lines: [line(usd)], ...more });
const step = (item: string, run: () => Promise<Done>, more: Partial<Step> = {}): Step => ({ part: "1", job: "Look", arm: TODAY, item, usual: 0.1, most: 0.3, run, ...more });
/** A run whose steps cost what they say. */
function bank(cap: number, over = () => "") {
  let total = 0, now: Line[] = [];
  const pay = (usd: number) => ((total += usd), now.push(line(usd)));
  const seen: number[] = [], d: Deps = { cap, spent: () => total, begin: () => void (now = []), settle: async () => now, over, each: (r) => void seen.push(r.rows.length) };
  return { d, pay, seen, total: () => total };
}

describe("the run", () => {
  it("a step that fails or never ends is written down, and the next one runs", async () => {
    const b = bank(10);
    const r = await runAll([
      step("a", async () => (b.pay(0.1), { ok: true, right: 1, of: 1 })), step("b", async () => { b.pay(0.05); throw new Error("no answer"); }),
      step("c", () => { throw new Error("at once"); }), step("d", () => new Promise(() => {})), step("e", async () => (b.pay(0.1), { ok: true })),
    ], { ...b.d, limitMs: 30 });
    expect(r.rows.map((x) => [x.item, x.ok, x.usd])).toEqual([["a", true, 0.1], ["b", false, 0.05], ["c", false, 0], ["d", false, 0], ["e", true, 0.1]]);
    expect(r.rows[1].why).toBe("no answer");
    expect(b.seen).toEqual([1, 2, 3, 4, 5]); // (what there is, is written after every one)
  });
  it("starts nothing whose most doesn't fit under the cap; a cheaper one behind it still runs", async () => {
    const b = bank(1), paid = (n: string, usd: number, most: number) => step(n, async () => (b.pay(usd), { ok: true }), { job: n, most });
    const r = await runAll([paid("a", 0.6, 0.6), paid("dear", 0.5, 0.5), paid("b", 0.2, 0.3)], b.d);
    expect(r.rows.map((x) => x.item)).toEqual(["a", "b"]);
    expect(r.skipped).toEqual([{ job: "dear", arm: TODAY, item: "dear", why: "no room under the $1.00 cap" }]);
    expect(b.total()).toBeLessThanOrEqual(1);
  });
  it("goes by what the first of its kind really cost", async () => {
    const b = bank(1), r = await runAll([1, 2, 3, 4, 5].map((n) => step(`${n}`, async () => (b.pay(0.3), { ok: true }), { most: 0.01 })), b.d);
    expect(r.rows).toHaveLength(3); // (the 4th would fit by its guess of 1 cent)
    expect(b.total()).toBeLessThanOrEqual(1);
  });
  it("no credits left, or out of time: nothing new is started and what there is stays", async () => {
    let dead = "";
    const b = bank(10, () => dead), r = await runAll([step("a", async () => ((dead = "no credits"), { ok: true })), step("b", async () => ({ ok: true })), step("c", async () => ({ ok: true }))], b.d);
    expect([r.rows.length, r.skipped.map((s) => s.why), r.stopped]).toEqual([1, ["no credits", "no credits"], "no credits"]);
  });
  it("a switch is on for its own step only, until its last call has ended", async () => {
    process.env.MEASURE_T1 = "old";
    const b = bank(10), at: unknown[] = [], see = () => at.push([process.env.MEASURE_T1, process.env.MEASURE_T2]);
    await runAll([step("a", async () => (see(), { ok: true }), { env: { MEASURE_T1: "1", MEASURE_T2: "1" } }), step("b", async () => (see(), { ok: true }))], { ...b.d, settle: async () => (see(), []) });
    expect(at).toEqual([["1", "1"], ["1", "1"], ["old", undefined], ["old", undefined]]);
    delete process.env.MEASURE_T1;
  });
});

describe("the tables", () => {
  const rows = [
    row("x", 0.01, { right: 1, of: 1 }), row("y", 0.03, { right: 0, of: 1, secs: 6, marks: { missed: ["y"] } }), row("z", 9, { ok: false, right: 0 }),
    row("x", 0.002, { arm: "SMALL", right: 0, of: 1, lines: [line(0.001, { model: "claude-haiku-5-5" }), line(0.001, { searches: 3 })] }), row("y", 0.002, { arm: "SMALL", right: 1, of: 1 }), row("z", 0.002, { arm: "SMALL", right: 1, of: 1 }),
  ];
  it("median, worst and right for each kind; a failed job is no price", () => {
    expect([median([3, 1, 2]), median([1, 2, 3, 4]), median([])]).toEqual([2, 2.5, 0]);
    const t = table(rows);
    expect(t.map((r) => r.slice(0, 9))).toEqual([["Look", TODAY, "3", "1", "$0.0200", "$0.0300", "4.0", "6.0", "1/2"], ["Look", "SMALL", "3", "0", "$0.0020", "$0.0020", "2.0", "2.0", "2/3"]]);
    expect(t.every((r) => r.length === HEAD.length)).toBe(true);
    expect(table([row("a", 1, { ok: false })])[0].slice(2, 6)).toEqual(["1", "1", "-", "-"]);
  });
  it("by model and by what it was for; a guess says so", () => {
    expect(split(rows).map((r) => [r[1], r[2], r[3], r[4], r[9], r[10]])).toEqual([[TODAY, "big", "screen", "3", "0", "$9.04"], ["SMALL", "small", "screen", "1", "0", "$0.0010"], ["SMALL", "big", "screen", "3", "3", "$0.0050"]]);
    expect(split([row("a", 1, { lines: [line(1, { guess: true })] })])[0][2]).toMatch(/guess/);
  });
  it("a switch is held against today only where both ran", () => {
    expect(versus(rows, TODAY)).toEqual([["Look", "SMALL", "2", "$0.0200", "$0.0020", "90%", "1/2", "1/2", "x"]]);
    expect(versus(rows.slice(0, 3), TODAY)).toEqual([]);
  });
  it("counts beside the grade, and nothing in a cell breaks the table", () => {
    expect(marks(rows)).toEqual([`Look, ${TODAY}: missed: 1 (y)`]);
    expect(markdown(["a", "b"], [["1|2", "x\ny"]])).toBe("| a | b |\n| --- | --- |\n| 1/2 | x y |");
    expect(plain(["a", "bb"], [["ccc", "d"]])).toBe("a    bb\n---  --\nccc  d");
  });
});

describe("what is counted", () => {
  const real = globalThis.fetch;
  afterEach(() => void (globalThis.fetch = real));
  const AI = "https://api.anthropic.com/v1/messages", ask = (b: Body, signal?: AbortSignal) => fetch(AI, { method: "POST", signal, body: JSON.stringify(b) });
  const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "measure-t-")), "cost.jsonl");
  it("waits for a line that comes late; a call that gave none is a high guess in the same record", async () => {
    const f = file(), m = meter(f, { quietMs: 5, waitMs: 400, fake: (b) => { if (b.model === "cut") throw new Error("cut off"); return new Response("{}"); } });
    m.begin("");
    setTimeout(() => fs.appendFileSync(f, `${JSON.stringify(line(0.01))}\n`), 60);
    await ask({ model: "claude-sonnet-5-5" });
    expect((await m.settle()).map((l) => l.usd)).toEqual([0.01]);
    m.begin("");
    await ask({ model: "claude-sonnet-5-5", max_tokens: 1000, messages: [] });
    await ask({ model: "cut", max_tokens: 1000, tools: [{ type: "web_search_20250305", max_uses: 5 }] }).catch(() => {});
    const l = await m.settle();
    expect(l.map((x) => x.guess)).toEqual([true, true]);
    expect(l[0].usd).toBeGreaterThan(0.05); // (5 searches)
    expect(l[1].usd).toBeGreaterThan(0.005);
    expect(readLines(f)).toHaveLength(3);
    m.end();
    expect(globalThis.fetch).toBe(real);
  });
  it("a call nobody answers is stopped and counted at its most; its job asks for nothing more", async () => {
    const f = file(), m = meter(f, { quietMs: 5, waitMs: 40, fake: () => new Promise<Response>(() => {}) }), b: Body = { model: "claude-sonnet-5-5", max_tokens: 10_000, messages: [] };
    m.begin("");
    let again: () => Promise<unknown> = async () => {};
    void m.within(async () => { again = AsyncResource.bind(() => ask(b)); await ask(b); }).catch(() => {});
    await new Promise((go) => setTimeout(go, 5));
    expect((await m.settle()).map((l) => [l.guess, l.usd >= 0.1])).toEqual([[true, true]]); // 10,000 tokens of answer
    m.begin("next");
    await expect(again()).rejects.toThrow("its job is over");
    expect(await m.settle()).toEqual([]);
    m.end();
  });
  it("an AI call may only go straight to the AI: anything else stops everything, in a dry run too", async () => {
    const ai = JSON.stringify({ model: "m", messages: [] });
    expect(["https://x.supabase.co/functions/v1/milo/claude", "https://x.supabase.co/auth/v1/signup", "http://127.0.0.1:5000/functions/v1/milo-research/search", "https://eu.anthropic.com/v1/messages", `${AI}/batches`].map((u) => !!strays(u, "{}"))).toEqual([true, true, true, true, true]);
    expect([!!strays("https://proxy.example/", ai), strays(AI, ai), strays("https://milo-supabase-test-not-set.invalid/auth/v1/signup", "{}"), strays("https://api.crossref.org/works?query=x", undefined)]).toEqual([true, "", "", ""]);
    let sent = 0;
    const m = meter(file(), { quietMs: 1, waitMs: 1, fake: () => (sent++, new Response("{}")) });
    m.begin("");
    await expect(fetch("https://milo-supabase-test-not-set.invalid/auth/v1/signup", { method: "POST", body: "{}" })).rejects.toThrow("fetch failed");
    expect(m.strayed()).toBe("");
    await expect(fetch("https://x.supabase.co/auth/v1/signup?a=1", { method: "POST", body: "{}" })).rejects.toThrow("x.supabase.co");
    expect(m.strayed()).toBe("https://x.supabase.co/auth/v1/signup");
    await expect(ask({ model: "m" })).rejects.toThrow("x.supabase.co");
    expect(sent).toBe(0);
    m.end();
  });
  it("with a stand-in nothing else goes out, and each sitting has a front of its own", async () => {
    const sent: Body[] = [], m = meter(file(), { fake: (b) => (sent.push(b), standin(b)), quietMs: 1, waitMs: 1 });
    expect((await fetch("https://example.com/")).status).toBe(404);
    for (const x of ["one", "two"]) (m.begin(x), await ask({ model: "m", messages: [], system: [{ type: "text", text: "Rules." }], tools: [{ name: "t", description: "Do it.", input_schema: { type: "object", properties: { answer: { type: "string" } } } }] }));
    expect(sent.map((b) => b.tools![0].description)).toEqual(["[one] Do it.", "[two] Do it."]);
    m.end();
    const b: Body = { system: "Rules." };
    expect([stamped(b, "x").system, stamped(b, "").system, b.system]).toEqual(["[x]\nRules.", "Rules.", "Rules."]);
    expect(stamped({ tools: [{ type: "web_search_20250305" }], system: [{ type: "text", text: "R" }] }, "x").system).toEqual([{ type: "text", text: "[x]\nR" }]);
  });
  it("a picture in a guess counts as a picture, not as its letters", () => {
    expect(guessed({ model: "claude-sonnet-5-5", max_tokens: 100, messages: [{ data: "A".repeat(500_000) }] }).usd).toBeLessThan(0.01);
  });
});

describe("the material", () => {
  it("every page has one planted place, and its clean twin reads differently", () => {
    expect(PAIRS.length * 2).toBeGreaterThanOrEqual(24);
    expect(PAIRS.filter((p) => p.subtle).length).toBeGreaterThanOrEqual(5);
    expect(new Set(PAIRS.map((p) => p.id)).size).toBe(PAIRS.length);
    for (const kind of ["arithmetic", "sign", "unit", "formula", "sheet formula", "code bug", "grammar", "fact"]) expect(PAIRS.some((p) => p.kind === kind)).toBe(true);
    for (const p of PAIRS) {
      expect(p.page(true)).not.toBe(p.page(false));
      expect(p.page(true).match(/data-at/g)!.length).toBe(p.page(false).match(/data-at/g)!.length);
    }
  });
  it("the known answers: the right one passes, the planted wrong one never does", () => {
    for (const p of PROBLEMS) expect([p.id, near(p.good, p.right), near(p.wrong, p.right)]).toEqual([p.id, true, false]);
    expect([85 * 0.8, 1.5 * 0.4 * 58.44, 150 / 2.5, Math.hypot(9, 12), 0.3 + 0.8 + 0.6, 6 * 4 - 5, 9 + 3, 12000 / 10, (500 * 4.18 * 60) / 1000].map((x) => Math.round(x * 100) / 100)).toEqual([68, 35.06, 60, 15, 1.7, 19, 12, 1200, 125.4]);
  });
  it("a look is judged as the app shows it: from 0.75 on, with a box, on the mistake", () => {
    const at = [{ x: 100, y: 100, width: 50, height: 20 }], on = { x: 90, y: 95, width: 80, height: 30 }, off = { x: 600, y: 600, width: 50, height: 20 };
    const say = (confidence: number, box: typeof on | null) => ({ found_mistake: true, confidence, box });
    expect([judge(say(0.9, on), true, at), judge(say(0.9, off), true, at), judge(say(0.6, on), true, at), judge(say(0.9, null), true, at), judge({ found_mistake: false }, true, at)]).toEqual(["right", "wrong place", "missed", "missed", "missed"]);
    expect([judge(say(0.9, on), false, at), judge(say(0.5, on), false, at), judge({}, false, at)]).toEqual(["false alarm", "right", "right"]);
    expect(touches(null, at)).toBe(false);
    expect(judge(say(0.9, { x: 0, y: 0, width: 1568, height: 980 }), true, at)).toBe("wrong place"); // (the whole screen points at nothing)
  });
  it("a whole homework is graded from what its bench says", () => {
    expect(graded("whole-file", 21, ["FAIL whole-file: 21 lines, listed after 3 s", "!! whole-file: 37a: wrong: 4", "!! whole-file: he says: no"])).toMatchObject({ ok: true, right: 20, of: 21 });
    const say = (...bad: string[]) => graded("whole-file", 21, ["FAIL whole-file: 21 lines, listed", ...bad.map((b) => `!! whole-file: ${b}`)]).right;
    expect(say('line 3 is called "38a", not /^37c$/')).toBe(20);
    expect(say("38b: says 0.65, which is nearly the right number: about 0.65")).toBe(20);
    expect(say("38b: wrong: 0.65", "38b: says 0.65, which is nearly the right number: about 0.65")).toBe(20); // (one question, once)
    expect(say("22 lines, there are 21 questions: 37a, 37a")).toBe(20);
    // one question lost at the top: every line behind it is another question's
    expect(say("20 lines, there are 21 questions: b, c", ...Array.from({ length: 20 }, (_, i) => `line ${i + 1} is called "q${i + 2}", not /^q${i + 1}$/`), "question 21 is missing")).toBe(0);
    expect(say("20 lines, there are 21 questions: b, c", "question 21 is missing")).toBe(20);
    expect(graded("whole-file", 21, ["PASS whole-file: 21 lines, listed"])).toMatchObject({ right: 21, wrong: [] });
    expect(graded("whole-file", 21, ["!! whole-file: That took too long. Try again."])).toEqual({ ok: false, why: "That took too long. Try again." });
  });
  it("near: rounded is fine, another small number isn't", () => {
    expect([near("about 1.29", [9 / 7]), near("35 g", [35.064]), near("42.1%", [0.4213]), near(".42", [0.4213]), near("91/216", [91 / 216]), near("$\\frac{9}{7}$", [9 / 7]), near("$30,000", [30000])]).toEqual(Array(7).fill(true));
    expect([near("1 or 2", [1.7]), near("1", [9 / 7]), near("2012", [12]), near("$300,000", [30000])]).toEqual([false, false, false, false]);
  });
  it("no answer stands in its own problem, number and picture included", () => {
    for (const p of PROBLEMS) expect([p.id, p.right.filter((r) => near(`${problemWords(p)} ${(p.more ?? "").replace(/<[^>]+>/g, " ")}`, [r]))]).toEqual([p.id, []]);
  });
  it("a math check that couldn't be made proves nothing; a wrong answer has to be contradicted", () => {
    expect([checked("match", true), checked("mismatch", true), checked("mismatch", false), checked("match", false), checked("not_math", false)]).toEqual(["right", "wrong", "right", "wrong", "wrong"]);
    expect([checked("unchecked", true), checked("unchecked", false)]).toEqual(["not checked", "not checked"]);
  });
  it("the AI down: every math check is a failed job, at no price", async () => {
    const real = globalThis.fetch, key = process.env.ANTHROPIC_API_KEY, pic = { b64: "", size: { width: 1, height: 1 } };
    process.env.ANTHROPIC_API_KEY = "none";
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    try {
      for (const s of steps({ screen: () => ({ ...pic, planted: [] }), problem: () => pic }, "words", async () => []).filter((x) => /^Math check/.test(x.job) && x.item === "speed")) expect(await s.run()).toMatchObject({ ok: false, marks: { "not checked": ["speed"] } });
    } finally {
      globalThis.fetch = real;
      if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
    }
  });
  it("the roots of 2x² - 7x + 3: both, and above zero", () => {
    for (const a of ["x = 3 or x = 1/2", "$(2x - 1)(x - 3) = 0$, so $x = \\frac{1}{2}$ or $x = 3$", "2x² − 7x = −3 ... **x = 3** and **x = 0.5**", "x = 3, x = ½", "$x = \\frac{7+5}{4} = 3$, $x = \\frac{7-5}{4} = \\dfrac{1}{2}$"]) expect([a, roots(a)]).toEqual([a, true]);
    for (const a of ["x = -3 or x = -1/2", "x = −3, x = −0.5", "$x = -3$ and $x = -\\frac{1}{2}$", "x = 3 or x = -1/2", "2x² - 7x + 3 = 0, so x = 1/2 and x = 2", "x = 3"]) expect([a, roots(a)]).toEqual([a, false]);
  });
  it("a number of the notes counts as on the page only as a number of its own", () => {
    expect(notOn("12 percent of 1,500 in 2012, 3 times", "In 2012 there were 1500 people.")).toEqual(["12"]);
    expect(notOn("12% and 4.50", "about 12 percent, $4.5")).toEqual([]);
  });
  it("not before January 1 in Chicago", () => {
    expect([tooEarly(Date.parse("2027-01-01T05:59:00Z")), tooEarly(Date.parse("2027-01-01T06:00:00Z"))]).toEqual([true, false]);
  });
  it("a homework that never ends keeps nobody else from being heard", async () => {
    const log = console.log, heard: string[] = [], said: string[] = [];
    console.log = (...a: unknown[]) => void heard.push(a.join(" "));
    try {
      void overheard(said, async () => { console.log("mine"); await new Promise(() => {}); });
      console.log("yours");
      expect([said, heard]).toEqual([["mine"], ["yours"]]);
    } finally {
      console.log = log;
    }
  });
  it("the expected cost fits, the most important comes first, and a switch is set nowhere but in its own arm", () => {
    const pic = { b64: "", size: { width: 1, height: 1 } }, pics: Pics = { screen: () => ({ ...pic, planted: [] }), problem: () => pic }, l = steps(pics, "words", async () => []);
    expect(l.reduce((n, s) => n + s.usual, 0)).toBeLessThan(10);
    expect([...new Set(l.map((s) => s.part[0]))].join("")).toBe("12345678");
    expect(l.every((s) => s.most >= s.usual && s.most < 1.5)).toBe(true);
    for (const s of l) expect(Object.keys(s.env ?? {}).filter((k) => k !== "MILO_SAVE_REUSE")).toEqual(s.arm === TODAY ? [] : [`MILO_SAVE_${s.arm}`]);
    expect(new Set(l.map((s) => s.arm))).toEqual(new Set([TODAY, "WATCH_SMALL", "MATH_SMALL", "SEARCH_SMALL", "THINK_HOMEWORK"]));
    // each switch does the same things as today
    for (const s of l.filter((x) => x.arm !== TODAY)) expect(l.some((x) => x.arm === TODAY && x.job === s.job && x.item === s.item)).toBe(true);
  });
});
