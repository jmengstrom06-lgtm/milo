// The nightly's "full or sample" decision (tools/suite-plan.cjs) and what the report shows about it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
type S = { suite: string; ok: boolean; mode?: string; hash?: string; cost_usd?: number; cases?: string };
type Card = { date: string; suites: S[]; policy?: string };
const plan = require("../tools/suite-plan.cjs") as {
  decide: (a: { suite: string; hash: string; history: Card[]; force?: boolean; now?: number }) => { mode: "full" | "sample" | "off"; kind?: string; why: string };
  night: (a: { history: Card[]; force?: boolean; now?: number }) => Record<string, { mode: string; kind?: string; lastFull: string; why: string }>;
  lastFull: (history: Card[], suite: string) => string;
  parseHistory: (t: string) => Card[];
  suiteHash: (suite: string, env?: Record<string, string>) => { hash: string; files: string[] };
  ENTRY: Record<string, string>;
  POLICY: string;
  weekday: (t: number) => string;
};
const rep = require("../tools/nightly-report.cjs") as {
  scorecard: (rows: unknown[], meta?: object) => { suites: S[] };
  build: (dir: string, prev: Card | null, expected: string[], history: Card[]) => string;
  costLines: (rows: unknown[], history: Card[]) => string[];
};
const st = require("../tools/nightly-status.cjs") as { status: (suite: string, code: number, secs: number, log: string, cost: string, env?: Record<string, string>) => Record<string, unknown> };

const night = (d: number, s: Partial<S> & { suite?: string } = {}): Card => ({ date: `2026-12-${String(d).padStart(2, "0")}T08:30:00Z`, suites: [{ suite: "classes", ok: true, mode: "full", hash: "H", cost_usd: 0.27, ...s }] });

describe("full, sample or off tonight (tools/suite-plan.cjs)", () => {
  // the nightly runs at 2:13am Chicago time; Dec 6 2026 is a Sunday
  const at = (day: number) => Date.parse(`2026-12-${String(day).padStart(2, "0")}T08:13:00Z`);
  const SUN = at(6), MON = at(7), TUE = at(8), WED = at(9), THU = at(10), FRI = at(11), SAT = at(12);
  const v2 = (d: number, s: Partial<S> = {}): Card => ({ ...night(d, s), policy: plan.POLICY } as Card);
  const plain = (history: Card[], now: number, hash = "H", force = false) => plan.decide({ suite: "classes", hash, history, force, now });
  it("the schedule: Sunday asks for a full run (the budget picks which), a 20% sample Mon/Wed/Fri, nothing paid Tue/Thu/Sat", () => {
    const h = [v2(5)];
    expect(plain(h, SUN)).toMatchObject({ mode: "full", kind: "weekly", why: expect.stringMatching(/a full run if it fits the budget \(oldest full run first\)/) });
    for (const t of [MON, WED, FRI]) expect(plain(h, t).mode).toBe("sample");
    for (const t of [TUE, THU, SAT]) expect(plain(h, t)).toMatchObject({ mode: "off", why: expect.stringMatching(/off night, nothing paid/) });
  });
  it("the first night on this schedule follows the plain schedule, even for suites that failed or have no history", () => {
    // the Dec 2 nightly (before this schedule): assignments and student failed, crowd had no result
    const before = [night(1, { ok: false }), night(2, { ok: false })];
    expect(plain(before, FRI)).toMatchObject({ mode: "sample", why: expect.stringMatching(/first night on the budget schedule/) });
    expect(plan.decide({ suite: "crowd", hash: "H", history: before, now: FRI }).mode).toBe("sample");
    expect(plain([], MON).mode).toBe("sample");
    expect(plain([], SUN).mode).toBe("full");
    expect(plain([], TUE).mode).toBe("off");
  });
  it("after a failure (or a missing result) the next paid night is full; off nights stay off", () => {
    expect(plain([v2(7, { ok: false, mode: "sample" })], WED)).toMatchObject({ mode: "full", kind: "failure", why: expect.stringMatching(/failed on its last run/) });
    expect(plain([v2(7, { ok: false, mode: "sample" })], TUE).mode).toBe("off");
    // an off night in between doesn't hide the failure
    expect(plain([v2(7, { ok: false, mode: "sample" }), v2(8, { mode: "off" })], WED).mode).toBe("full");
    // a budget-blocked night isn't a result either
    expect(plain([v2(7, { ok: false, mode: "sample" }), v2(8, { mode: "blocked", ok: false })], WED).mode).toBe("full");
    // fixed: back to the schedule
    expect(plain([v2(7, { ok: false, mode: "sample" }), v2(9, { mode: "full" })], FRI).mode).toBe("sample");
    const missing = { date: "2026-12-07", policy: plan.POLICY, suites: [{ suite: "unit", ok: true }] } as Card;
    expect(plain([missing], WED)).toMatchObject({ mode: "full", why: expect.stringMatching(/no result on the last night/) });
  });
  it("changed inputs never force a full night (each change passed in full on its PR); the why says so", () => {
    const d = plain([v2(7, { mode: "sample", hash: "OLD" })], WED, "NEW");
    expect(d.mode).toBe("sample");
    expect(d.why).toMatch(/inputs changed, and each change passed in full on its PR/);
  });
  it("the whole night: every real-AI suite's plan and the date of its last green full run (any schedule)", () => {
    const h = [night(1), v2(7, { mode: "sample" }), v2(8, { mode: "off" })];
    const n = plan.night({ history: h, now: SUN });
    expect(Object.keys(n).sort()).toEqual(Object.keys(plan.ENTRY).sort());
    expect(n.classes).toMatchObject({ mode: "full", kind: "weekly", lastFull: "2026-12-01T08:30:00Z" });
    expect(n.router.lastFull).toBe("");
    expect(plan.lastFull([night(1), night(2, { ok: false }), night(3, { mode: "sample" })], "classes")).toBe("2026-12-01T08:30:00Z");
    expect(Object.values(plan.night({ history: h, now: TUE })).every((x) => x.mode === "off")).toBe(true);
    expect(Object.values(plan.night({ history: h, now: TUE, force: true })).every((x) => x.mode === "full" && x.kind === "forced")).toBe(true);
  });
  it("a forced run is full on any day; suites without a bench always full", () => {
    expect(plain([v2(5)], TUE, "H", true)).toMatchObject({ mode: "full", kind: "forced", why: "full run asked for" });
    expect(plan.decide({ suite: "unit", hash: "H", history: [], now: TUE }).mode).toBe("full");
    expect(plan.decide({ suite: "mac-smoke", hash: "H", history: [], now: TUE }).mode).toBe("full");
  });
  it("reads scorecard.jsonl, skipping bad lines", () => {
    const text = `${JSON.stringify(night(1))}\nnot json\n{"no":"suites"}\n${JSON.stringify(night(2))}\n`;
    expect(plan.parseHistory(text)).toHaveLength(2);
  });
  it("the input hash covers the bench, what it imports, the fixtures and the model ids", () => {
    const a = plan.suiteHash("classes", {});
    expect(a.files).toEqual(expect.arrayContaining(["evals/run-classes.ts", "src/main/classesAsk.ts", "src/main/brain.ts", "src/main/gateway.ts", "package-lock.json", "evals/fixtures/geology-study-guide.html"]));
    expect(plan.suiteHash("classes", {}).hash).toBe(a.hash);
    expect(plan.suiteHash("classes", { MILO_MODEL: "claude-other" }).hash).not.toBe(a.hash);
    expect(plan.suiteHash("router", {}).hash).not.toBe(a.hash);
    expect(plan.suiteHash("student", {}).files).toContain("evals/student/judge.ts");
  });
  it("every real-AI nightly suite has a bench to hash", () => {
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const matrix = yml.match(/suite:\s*\[([^\]]+)\]/)![1].split(",").map((x) => x.trim());
    expect([...matrix.filter((s) => s !== "unit")].sort()).toEqual(Object.keys(plan.ENTRY).sort());
    for (const f of Object.values(plan.ENTRY)) expect(fs.existsSync(path.join(__dirname, "..", f))).toBe(true);
  });
  it("the CLI follows the schedule on unreadable history, and prints full when planning itself fails", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
    const hist = path.join(dir, "h.jsonl");
    fs.writeFileSync(hist, "garbage\n");
    const run = (h: string) => require("node:child_process").execFileSync("node", [path.join(__dirname, "../tools/suite-plan.cjs"), "classes", h], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }) as string;
    const out = run(hist);
    expect(out).toMatch(/^mode=(full|sample|off)$/m);
    expect(out).toMatch(/^hash=[0-9a-f]{16}$/m);
    // a history path that can't be read as a file: planning fails, so full (the budget guard still applies)
    expect(run(dir)).toMatch(/^mode=full$/m);
  });
});

describe("the report shows what ran and what it cost", () => {
  const rows = [
    st.status("classes", 0, 60, "SLICE sample 8/40 (seed 2026-12-02; grades 4/17)\nClasses bench: 8/8 (100%)", '{"usd":0.04,"in":100,"read":900,"write":0}\n', { SUITE_MODE: "sample", SUITE_HASH: "H", SUITE_WHY: "unchanged since its green full run on 2026-12-01" }),
    st.status("doc", 0, 60, "SLICE full 35/35\nDoc agent: 100/105", '{"usd":0.5,"in":1000,"read":0,"write":500}\n{"usd":0.1,"stream":true}\n', { SUITE_MODE: "full", SUITE_HASH: "D" }),
  ];
  it("status files carry the run mode, cases, hash, streamed cost and cache tokens; the SLICE line is never the score", () => {
    expect(rows[0]).toMatchObject({ mode: "sample", cases: "8/40", hash: "H", cost_usd: 0.04, score: "Classes bench: 8/8 (100%)" });
    expect(rows[1]).toMatchObject({ mode: "full", cost_usd: 0.5, ai_calls: 1, stream_usd: 0.1, stream_calls: 1 });
    expect(st.status("x", 1, 1, "SLICE pr 5/14 (fixed PR slice; a 1/1)\ncrashed", "").score).toBe("");
  });
  it("the scorecard line stores mode, hash and cache share (what the next night's plan reads)", () => {
    const card = rep.scorecard(rows);
    expect(card.suites.find((x) => x.suite === "classes")).toMatchObject({ mode: "sample", hash: "H", cases: "8/40", cache: 0.9 });
    expect(card.suites.find((x) => x.suite === "doc")).toMatchObject({ mode: "full", hash: "D", stream_usd: 0.1 });
    // the line says which schedule it ran under, and the plan reads it back: a sample night that passed keeps
    // the schedule going (a Wednesday after it: a sample)
    expect((card as unknown as { policy: string }).policy).toBe(plan.POLICY);
    expect(plan.decide({ suite: "classes", hash: "H", history: [night(1), { date: "2026-12-07", ...card } as Card], now: Date.parse("2026-12-09T08:13:00Z") }).mode).toBe("sample");
  });
  it("lists sampled suites with what sampling saved vs their last full run", () => {
    const md = rep.costLines(rows, [night(1, { cost_usd: 0.27 })]).join("\n");
    expect(md).toMatch(/classes: 8\/40 cases, \$0\.04 \(full run \$0\.27\)/);
    expect(md).toMatch(/Saved by sampling tonight: about \$0\.23/);
    expect(md).toMatch(/\| classes \| sample 8\/40 \| \$0\.04 \| \$0\.27 \|  \| 90% \|/);
    expect(md).toMatch(/plus \$0\.10 of streamed calls/);
  });
  it("says so when every suite ran in full", () => {
    expect(rep.costLines([rows[1]], []).join("\n")).toContain("Every suite ran in full tonight.");
  });
  it("the full report has the run column and the cost section", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rep-"));
    fs.mkdirSync(path.join(dir, "status"));
    for (const r of rows) fs.writeFileSync(path.join(dir, "status", `${r.suite}.json`), JSON.stringify(r));
    const md = rep.build(dir, night(1), ["classes", "doc"], [night(1)]);
    expect(md).toContain("| classes | pass | Classes bench: 8/8 (100%) | sample 8/40 |");
    expect(md).toContain("## AI cost");
    expect(md).not.toContain("undefined");
  });
});
