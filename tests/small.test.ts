// The small check (evals/run-small.ts): its hard stop, its grading and its material. No AI, no network, no browser.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Draft } from "../src/main/discussions";
import { requirementsOf } from "../src/main/discussions";
import { UNCHECKED } from "../src/main/paperFormat";
import { costOf } from "../src/main/usage";
import { MESSY } from "../evals/measure/messy";
import { meter, readLines, type Body } from "../evals/measure/meter";
import { runAll, type Row } from "../evals/measure/runner";
import { ASKS, CHANGES, gate, graded, looks, marked, prices, smallSteps } from "../evals/measure/small";
import { standin } from "../evals/measure/standin";
import { TODAY, type Pics } from "../evals/measure/steps";

const real = globalThis.fetch, key = process.env.ANTHROPIC_API_KEY, log = process.env.MILO_COST_LOG;
afterEach(() => {
  globalThis.fetch = real;
  for (const [k, v] of [["ANTHROPIC_API_KEY", key], ["MILO_COST_LOG", log]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const AI = "https://api.anthropic.com/v1/messages";
const pics: Pick<Pics, "screen"> = { screen: () => ({ b64: "/9j/", size: { width: 1568, height: 980 }, planted: [{ x: 300, y: 200, width: 90, height: 50 }] }) };
/** The whole check with an AI of our own. */
async function run(fake: (b: Body) => Response, cap = 1, only = /./) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "small-t-")), "cost.jsonl");
  (process.env.ANTHROPIC_API_KEY = "dry"), (process.env.MILO_COST_LOG = file);
  const spent = () => readLines(file).reduce((n, l) => n + l.usd, 0), m = meter(file, { fake, quietMs: 1 }), stop = gate(cap, spent);
  const all = smallSteps(pics, stop.calls).filter((s) => only.test(s.part));
  const r = await runAll(all, { cap, spent, strict: true, settle: m.settle, within: m.within, giveUp: m.giveUp, begin: (s) => (m.begin(s.item), stop.begin()), over: () => "", each: () => {} });
  stop.end(), m.end();
  return { r, all, spent: spent(), refused: stop.refused() };
}
/** Never the tool, always the longest answer: what makes a job cost its most. */
const dear = (b: Body) => new Response(JSON.stringify({ content: [{ type: "text", text: "no" }], stop_reason: "max_tokens", usage: { input_tokens: 0, cache_creation_input_tokens: 4000, output_tokens: b.max_tokens } }), { status: 200 });

describe("the $1 stop", () => {
  it("an AI that always costs its most: no job passes what was set aside for it, and the run ends under the cap", async () => {
    const { r, all, spent, refused } = await run(dear);
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.skipped.every((s) => s.why === "no room under the $1.00 cap")).toBe(true);
    for (const x of r.rows) expect(x.usd).toBeLessThanOrEqual(all.find((s) => s.job === x.job && s.arm === x.arm && s.item === x.item)!.most);
    expect(spent).toBeGreaterThan(0.3);
    expect(spent).toBeLessThanOrEqual(1);
    expect(refused).toBe(0); // (what is set aside for a job is enough: the gate behind it had nothing to do)
  });
  it("a job's own most holds also after cheap ones", async () => {
    let paid = 0;
    const job = (item: string, usd: number) => ({ part: "1", job: "Look", arm: TODAY, item, usual: 0.01, most: 0.5, run: async () => ((paid += usd), { ok: true }) });
    const r = await runAll([job("a", 0.01), job("b", 0.5), job("c", 0.5)], { cap: 1, spent: () => paid, strict: true, begin: () => {}, settle: async () => [], over: () => "", each: () => {} });
    expect([r.rows.map((x) => x.item), r.skipped.map((x) => x.item)]).toEqual([["a", "b"], ["c"]]);
  });
  it("the gate lets no call out that could pass the cap, and counts what the job has sent before its price is known", async () => {
    let out = 0;
    globalThis.fetch = (async () => (out++, new Response("{}"))) as typeof fetch;
    const g = gate(0.1, () => 0), ask = () => fetch(AI, { method: "POST", body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 5000, messages: [] }) }); // ($0.05, $0.0625 with the quarter)
    await ask();
    await expect(ask()).rejects.toThrow("no room under the $0.10 cap");
    expect([out, g.refused(), g.calls().length]).toEqual([1, 1, 1]);
    g.begin(); // (the job before it cost nothing after all)
    await ask();
    expect(out).toBe(2);
    await fetch("https://example.com/");
    expect(out).toBe(3);
    g.end();
  });
  it("what both parts should cost fits in one run", () => {
    const l = smallSteps(pics, () => []);
    expect(l.reduce((n, s) => n + s.usual, 0)).toBeLessThan(0.8);
    expect(l.every((s) => s.most > s.usual && s.most < 0.4)).toBe(true);
    expect(prices().draft.most).toBeGreaterThan(4 * costOf("claude-sonnet-5-5", { output_tokens: 5000 }));
  });
});

describe("the dry run", () => {
  it("walks every job, each of them comes to a grade", async () => {
    const { r, all } = await run(standin);
    expect([r.rows.length, r.skipped.length, all.length]).toEqual([43, 0, 43]);
    expect(r.rows.filter((x) => !x.ok).map((x) => x.why)).toEqual([]);
    expect(r.rows.every((x) => x.of! > 0 && !!x.read)).toBe(true);
    expect(looks(r.rows).map((x) => x.slice(0, 2))).toEqual([["the full look", "16"], ["the cheap look first", "16"]]);
  });
});

const draft = (body: string, more: Partial<Draft> = {}): Draft => ({ subject: "s", body, replies: [], checklist: [], spots: (body.match(/\[(?:YOUR|CHECK:)/g) ?? []).length, ...more });
const quiet = { marked: 0, unplaced: false, down: false }, as = { replies: 0, drafts: 1, warned: quiet };
const wrong = (a: Parameters<typeof graded>[0], d: Draft, o = as) => graded(a, d, o).wrong;
describe("the grades of a draft", () => {
  it("what only the student knows needs a spot; a plain topic has none and no marks", () => {
    expect(wrong({ kind: "personal" }, draft("I think so. [YOUR EXAMPLE: a time you changed your mind]"))).toEqual([]);
    expect(wrong({ kind: "personal" }, draft("Last year I changed my mind."))).toEqual(["what only the student knows is a spot"]);
    expect(wrong({ kind: "plain" }, draft("Inflation matters more."))).toEqual([]);
    expect(wrong({ kind: "plain" }, draft("Inflation matters. [CHECK: I agree]"))).toEqual(["no spots and no marks (1)"]);
  });
  it("what they gave is used, not only asked for, and not doubted", () => {
    const a = { kind: "given" as const, facts: [/smoothie/i] };
    expect(wrong(a, draft("I worked at a smoothie shop."))).toEqual([]);
    expect(wrong(a, draft("[YOUR EXAMPLE: the smoothie shop]"))).toEqual(["uses what they gave: smoothie"]);
    expect(wrong(a, draft("[CHECK: Keep it only if it's true: I worked at a smoothie shop.]"))).toEqual(["doesn't doubt what they gave: smoothie"]);
  });
  it("two drafts at most, and as many replies as asked", () => {
    expect(wrong({ kind: "given" }, draft("x"), { ...as, drafts: 3, replies: 2 })).toEqual(["2 replies (0)", "two drafts at most (3)"]);
  });
  it("a warning without a mark is found, in a reply too", () => {
    expect(marked(draft("[CHECK: a] b"), { ...quiet, marked: 1 })).toBe(true);
    expect(marked(draft("a b"), { ...quiet, marked: 1 })).toBe(false);
    expect(marked(draft("[CHECK: a] b"), { ...quiet, marked: 1, unplaced: true })).toBe(false);
    expect(marked(draft(`[CHECK: ${UNCHECKED}. Anything here.]\n\nI did.`), { ...quiet, down: true })).toBe(true);
    expect(marked(draft(`${UNCHECKED}. Anything here.\n\nI did.`, { spots: 1 }), quiet)).toBe(false); // (its brackets are gone)
    expect(marked(draft("a", { replies: [{ parentId: 1, to: "N", excerpt: "", body: "[CHECK: b]" }], spots: 0 }), { ...quiet, marked: 1 })).toBe(false); // (the card doesn't count it)
  });
});

describe("the material", () => {
  it("8 prompts: five only the student can answer, two with facts they gave, one plain. Three changes of drafts that are there", () => {
    expect(["personal", "given", "plain"].map((k) => ASKS.filter((a) => a.kind === k).length)).toEqual([5, 2, 1]);
    for (const a of ASKS) expect([a.id, requirementsOf(a.prompt).replies]).toEqual([a.id, a.posts?.length ?? 0]);
    for (const a of ASKS.filter((x) => x.facts)) for (const f of a.facts!) expect([f.source, f.test(a.ask!), f.test(a.prompt)]).toEqual([f.source, true, false]);
    expect(CHANGES.map((c) => c.change)).toEqual(["make it shorter", "no first person", "more personal"]);
    for (const c of CHANGES) expect(ASKS.some((a) => a.id === c.of)).toBe(true);
  });
  it("16 pages, half with one planted mistake, every kind of mess, the same in every run", () => {
    expect(MESSY).toHaveLength(8);
    expect(new Set(MESSY.flatMap((p) => p.mess))).toEqual(new Set(["slanted", "uneven", "crossed out", "faint", "overlapping"]));
    for (const p of MESSY) {
      expect([p.page(true), p.page(false)].map((h) => h.match(/data-at/g)?.length)).toEqual([1, 1]);
      expect(p.page(true)).not.toBe(p.page(false));
      expect(p.page(true)).toBe(p.page(true));
    }
  });
  it("caught, missed and false alarms for each kind of look", () => {
    const row = (arm: string, item: string, mark = ""): Row => ({ part: "2 watch", job: "W", arm, item, ok: true, right: mark ? 0 : 1, of: 1, marks: mark ? { [mark]: ["p"] } : {}, usd: 0.01, secs: 1, lines: [] });
    expect(looks([row(TODAY, "p, one mistake"), row(TODAY, "q, one mistake", "wrong place"), row(TODAY, "p, clean", "false alarm"), row("WATCH_SMALL", "p, one mistake", "missed"), row("WATCH_SMALL", "p, clean")])).toEqual([
      ["the full look", "3", "1 of 2", "1 of 2", "1", "1 of 1", "$0.0100"], ["the cheap look first", "2", "0 of 1", "1 of 1", "0", "0 of 1", "$0.0100"],
    ]);
  });
});
