// RC4: every check fails CLOSED. For each check, force an error, a timeout or an "unknown" and prove the student is
// told it wasn't checked (a highlight, a "couldn't check" line, a job not called done), never a silent pass.
import { afterEach, describe, expect, it, vi } from "vitest";

// One stand-in for every AI call: each test says what each tool answers (or that it fails / never answers).
type Reply = { ok: true; data: unknown } | { ok: false; text: string } | "hang";
const ai = vi.hoisted(() => ({ tools: {} as Record<string, (body?: unknown) => unknown>, calls: [] as string[] }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: unknown, name: string) => {
    ai.calls.push(name);
    const r = (ai.tools[name]?.(body) ?? { ok: false, text: "down" }) as Reply;
    return r === "hang" ? new Promise(() => {}) : r;
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {} }));
vi.mock("../src/main/recipes", () => ({ verifyRecipe: () => {}, failRecipe: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { CHECK_NOTE, checkCitations } from "../src/main/citeCheck";
import { repairCitations, rewrite, sentenceAt, type Checker } from "../src/main/citeRepair";
import { readPicks, supportChecker, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { cleanSpec } from "../src/main/assignmentSpec";
import { checkMath, mathNote } from "../src/main/mathcheck";
import { startJob, type JobDeps } from "../src/main/jobs";
import { docWork } from "../src/main/docWork";
import { SimDoc } from "../src/main/docSim";
import { grounded, ungrounded, type ClassAnswer } from "../src/main/classesAsk";
import { postProof } from "../src/main/activity";
import { COULDNT, settle, within } from "../src/main/verify";

afterEach(() => {
  ai.tools = {};
  ai.calls = [];
  vi.useRealTimers();
});

describe("within: a check that hangs or throws is a fallback, never a pass", () => {
  it("times out", async () => {
    vi.useFakeTimers();
    const p = within(new Promise(() => {}), 1000, "late");
    vi.advanceTimersByTime(1001);
    expect(await p).toBe("late");
  });
  it("throws", async () => expect(await within(Promise.reject(new Error("x")), 1000, "err")).toBe("err"));
  it("answers in time", async () => expect(await within(Promise.resolve(7), 1000, "late")).toBe(7));
});

// ---------- JAK-11: ghost citations ----------
const zhang = { authors: ["Wenjing Zhang", "Junehee Kwon"], year: 2022, title: "Food waste in university dining", notes: "Plate waste in college dining halls fell when trays were removed and portions were smaller; students reported less waste after awareness campaigns." };
const vader = { authors: ["Jordan Vader", "Victoria Hanson", "Leila Ahmadi"], year: 2025, title: "Composting programs", notes: "Campus composting diverted 40% of dining food waste from landfill; building on Soma (2022), it argues measurement comes first." };
const kaur = { authors: ["Puneet Kaur", "Amandeep Dhir"], year: 2021, title: "Food waste and consumers", notes: "A review of consumer food waste: planning, portion size and awareness are the main levers." };
const SOMA = "Waste audits make the problem visible to students (Soma, 2022).";
const pick = (n: number[]): Checker => async () => n;

describe("JAK-11: a citation not in the reference list is never left as a ghost", () => {
  it("the Dec 2 case, Soma (2022), named in a listed abstract: cited as read in that source (APA secondary)", async () => {
    const r = await repairCitations([`Narrative first. Soma (2022) found audits shift habits. ${SOMA}`], [[zhang, vader]], [], "APA", pick([0, 0]));
    expect(r.texts[0]).toContain("Soma (2022, as cited in Vader et al., 2025) found");
    expect(r.texts[0]).toContain("(Soma, 2022, as cited in Vader et al., 2025)");
    expect(r.unknown).toEqual([]);
    expect(checkCitations(r.texts, [zhang, vader], "APA").cited).toEqual([false, true]);
  });
  it("Soma (2022) with no abstract naming it: re-pointed at the listed source the checker says supports the sentence", async () => {
    const r = await repairCitations([SOMA], [[zhang, kaur]], [], "APA", pick([1]));
    // never a silent swap: the student sees what it was and what it now points at
    expect(r.texts[0]).toBe("Waste audits make the problem visible to students (Zhang & Kwon, 2022) [CHECK: was (Soma, 2022); matched to Zhang & Kwon (2022) in your list].");
    expect(r.unknown).toEqual([]);
    expect(r.fixes[0]).toMatchObject({ how: "supported", was: "(Soma, 2022)" });
  });
  it("no listed source supports it: highlighted for the student, word for word", async () => {
    const r = await repairCitations([SOMA], [[zhang, kaur]], [], "APA", pick([0]));
    expect(r.texts[0]).toBe(`Waste audits make the problem visible to students (Soma, 2022) ${CHECK_NOTE}.`);
    expect(r.unknown.map((u) => u.raw)).toEqual(["(Soma, 2022)"]);
    expect(r.checked).toBe(true);
  });
  for (const [why, checker] of [
    ["errors", (async () => { throw new Error("down"); }) as Checker],
    ["can't answer", (async () => null) as Checker],
    ["answers the wrong number of sentences", pick([1, 2])],
    ["is missing", null],
  ] as const)
    it(`the checker ${why}: nothing is guessed, the citation is highlighted and marked not checked`, async () => {
      const r = await repairCitations([SOMA], [[zhang, kaur]], [], "APA", checker);
      expect(r.texts[0]).toContain("(Soma, 2022)");
      expect(r.texts[0]).toContain(CHECK_NOTE);
      expect(r.unknown).toHaveLength(1);
      expect(r.checked).toBe(false);
    });
  it("the checker hangs: supportChecker gives up after its time limit (no repair, so a highlight)", async () => {
    vi.useFakeTimers();
    ai.tools.cite_support = () => "hang";
    const p = supportChecker([{ sentence: SOMA, cite: "(Soma, 2022)" }], [zhang]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await p).toBeNull();
  });
  it("the Nov 30 case, de Wit et al. (2012) from memory: the particle goes with the name", async () => {
    const r = await repairCitations(["Conflict hurts teams when it turns personal, as de Wit et al. (2012) showed."], [[kaur, zhang]], [], "APA", pick([1]));
    expect(r.texts[0]).toBe("Conflict hurts teams when it turns personal, as Kaur and Dhir (2021) [CHECK: was de Wit et al. (2012); matched to Kaur and Dhir (2021) in your list] showed.");
  });
  it("only the ghost's segment of a shared parenthesis changes, and a repeat isn't doubled", async () => {
    expect((await repairCitations(["Waste fell (Kaur & Dhir, 2021; Soma, 2022)."], [[kaur, zhang]], [], "APA", pick([2]))).texts[0]).toBe("Waste fell (Kaur & Dhir, 2021; Zhang & Kwon, 2022) [CHECK: was Soma, 2022; matched to Zhang & Kwon (2022) in your list].");
    expect((await repairCitations(["Waste fell (Kaur & Dhir, 2021; Soma, 2022)."], [[kaur, zhang]], [], "APA", pick([1]))).texts[0]).toBe("Waste fell (Kaur & Dhir, 2021) [CHECK: was Soma, 2022; matched to Kaur & Dhir (2021) in your list].");
  });
  it("a wrong year for a listed author goes through the checker like any ghost", async () => {
    const r = await repairCitations(["Portions matter (Kaur & Dhir, 2019)."], [[kaur]], [], "APA", pick([1]));
    expect(r.texts[0]).toBe("Portions matter (Kaur & Dhir, 2021) [CHECK: was (Kaur & Dhir, 2019); matched to Kaur & Dhir (2021) in your list].");
  });
  it("MLA: the made-up page number goes too", async () => {
    const r = await repairCitations(["Portions matter (Soma et al. 12)."], [[kaur]], [], "MLA", pick([1]));
    expect(r.texts[0]).toBe("Portions matter (Kaur and Dhir) [CHECK: was (Soma et al. 12); matched to Kaur and Dhir in your list].");
  });
  it("a swapped citation is never a ghost again: the marker itself isn't read as a citation", async () => {
    const r = await repairCitations([SOMA], [[zhang, kaur]], [], "APA", pick([1]));
    expect(checkCitations(r.texts, [zhang, kaur], "APA").unknown).toEqual([]);
    expect(r.fixes.filter((f) => f.how === "supported")).toHaveLength(1);
  });
  it("a lowercase particle inside parentheses is found and repaired whole: (de Wit et al., 2012), (van der Berg, 2019)", async () => {
    expect(checkCitations(["Conflict hurts (de Wit et al., 2012). Teams adapt (van der Berg, 2019)."], [kaur], "APA").unknown.map((u) => u.name)).toEqual(["wit", "berg"]);
    const r = await repairCitations(["Conflict hurts teams (de Wit et al., 2012)."], [[kaur]], [], "APA", pick([1]));
    expect(r.texts[0]).toBe("Conflict hurts teams (Kaur & Dhir, 2021) [CHECK: was (de Wit et al., 2012); matched to Kaur & Dhir (2021) in your list].");
  });
  it("the checker only picks from the sentence's own part's sources", async () => {
    const seen: string[][] = [];
    const spy: Checker = async (asks, cands) => (seen.push(cands.map((c) => String(c.year))), asks.map(() => 1));
    const r = await repairCitations(["Trays matter (Soma, 2022).", "Plans matter (Lee, 2010)."], [[zhang], [kaur]], [], "APA", spy);
    expect(seen.sort()).toEqual([["2021"], ["2022"]]);
    expect(r.texts[0]).toContain("(Zhang & Kwon, 2022)");
    expect(r.texts[1]).toContain("(Kaur & Dhir, 2021)");
  });
  it("an abstract only counts as naming the work when the name and year sit together", async () => {
    const far = { ...kaur, notes: `Soma reviewed campus programs. ${"Unrelated words here. ".repeat(4)}Another study in 2022 measured trays.` };
    const r = await repairCitations([SOMA], [[far]], [], "APA", pick([0]));
    expect(r.texts[0]).not.toContain("as cited in");
    expect(r.texts[0]).toContain(CHECK_NOTE);
  });
  it("a possessive narrative keeps its 's", () => {
    const f = { part: 0, raw: "Soma's (2022)", name: "soma", year: "2022", end: 13 };
    expect(rewrite("Soma's (2022)", f, "APA", kaur, false)).toBe("Kaur and Dhir's (2021)");
  });
  it("finds the sentence a citation sits in", () => expect(sentenceAt("One. Two has (Soma, 2022) in it. Three.", 26)).toBe("Two has (Soma, 2022) in it."));
  it("the checker's answer: skipped sentences count as none, junk is null", () => {
    expect(readPicks([{ n: 2, source: 3 }], 2)).toEqual([0, 3]);
    expect(readPicks('[{"n":1,"source":"2"}]', 1)).toEqual([2]);
    expect(readPicks("not json", 1)).toBeNull();
    expect(readPicks({ n: 1 }, 1)).toBeNull();
  });
});

// ---------- the paper writer: citations + self-check end to end (no real AI) ----------
const spec = cleanSpec({ title: "Policy Brief", style: "APA", total_words: 200, parts: [{ heading: "Background", goal: "Why it matters", words: 100, sources: 1 }, { heading: "Options", goal: "What to do", words: 100, sources: 1 }], source_rule: { min_total: 2, scholarly: true } });
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const state = (t0: string): WriteState => ({
  plan: { title: "Food Waste", parts: spec.parts.map((p) => ({ ...p, searches: [] })) },
  srcs: [[{ ...zhang, kind: "article", url: "https://doi.org/z" }], [{ ...kaur, kind: "article", url: "https://doi.org/k" }]],
  researched: [true, true],
  texts: [`${words(100)}. ${t0}`, `${words(100)}. Planning helps (Kaur & Dhir, 2021).`],
});
const write = (st: WriteState, more: Partial<Parameters<typeof writeToSpec>[3]> = {}) => writeToSpec("brief", spec, {}, { onProgress: () => {}, selfCheck: false, resume: st, makeDoc: async () => ({ url: "doc://x" }), ...more });

describe("the paper writer fails closed", () => {
  it("JAK-11: a ghost citation is repaired before the doc is made, and the reference list matches", async () => {
    const r = await write(state("Trays matter (Soma, 2022)."), { citeChecker: pick([1]) });
    expect(r.unknownCites).toBe(0);
    expect(r.texts[0]).toContain("(Zhang & Kwon, 2022) [CHECK: was (Soma, 2022)");
    expect(r.checks).toContainEqual({ ok: false, label: "Re-pointed 1 citation to a source in your list: check the highlighted spot" });
    expect(r.paras.filter((p) => p.role === "cited").map((p) => p.text.slice(0, 5))).toEqual(["Kaur,", "Zhang"]);
  });
  it("the citation checker is down: the ghost is highlighted and the student is told it wasn't checked", async () => {
    const r = await write(state("Trays matter (Soma, 2022)."), { citeChecker: async () => null });
    expect(r.unknownCites).toBe(1);
    expect(r.texts[0]).toContain(CHECK_NOTE);
    expect(r.checks.some((c) => !c.ok && /Couldn't check a citation/.test(c.label))).toBe(true);
  });
  it("the self-check errors twice: never a silent pass", async () => {
    ai.tools.review_parts = () => ({ ok: false, text: "overloaded" });
    const r = await write(state("Trays matter (Zhang & Kwon, 2022)."), { selfCheck: true });
    expect(ai.calls.filter((c) => c === "review_parts")).toHaveLength(2);
    expect(r.checks).toContainEqual({ ok: false, label: COULDNT.selfCheck });
  });
  it("the self-check hangs: it isn't called again while the first call may still be running (no double spend)", async () => {
    vi.useFakeTimers();
    ai.tools.review_parts = () => "hang";
    const p = write(state("Trays matter (Zhang & Kwon, 2022)."), { selfCheck: true });
    await vi.advanceTimersByTimeAsync(200_000);
    const r = await p;
    expect(ai.calls.filter((c) => c === "review_parts")).toHaveLength(1);
    expect(r.checks).toContainEqual({ ok: false, label: COULDNT.selfCheck });
  });
  it("the self-check answers for only one part: the other is named as not checked", async () => {
    ai.tools.review_parts = () => ({ ok: true, data: { parts: [{ n: 1, ok: true, problems: [] }] } });
    const r = await write(state("Trays matter (Zhang & Kwon, 2022)."), { selfCheck: true });
    expect(r.checks).toContainEqual({ ok: false, label: COULDNT.selfCheckParts(["Options"]) });
  });
  it("the self-check reviews every part and finds nothing: no warning", async () => {
    ai.tools.review_parts = () => ({ ok: true, data: { parts: [{ n: 1, ok: true, problems: [] }, { n: 2, ok: true, problems: [] }] } });
    const r = await write(state("Trays matter (Zhang & Kwon, 2022)."), { selfCheck: true });
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});

// Dec 3 regression (after #140): the journal's 8 parts went to the reviewer in ONE call, which takes longer than the
// check's time limit, so every journal failed closed with "couldn't run his last check". A reviewer that answers at a
// realistic speed (here 15 s per part it reads) must finish on a normal journal.
const journal = cleanSpec({ title: "Journal", style: "APA", total_words: 800, parts: Array.from({ length: 8 }, (_, i) => ({ heading: `Topic ${i + 1}`, goal: "Explain it", words: 100, sources: 0 })), source_rule: { min_total: 0 } });
const journalState: WriteState = { plan: { title: "Journal", parts: journal.parts.map((p) => ({ ...p, searches: [] })) }, srcs: journal.parts.map(() => []), researched: journal.parts.map(() => true), texts: journal.parts.map(() => `${words(100)}.`) };
const partsIn = (body: unknown) => (JSON.stringify(body).match(/### Part (\d+)/g) ?? []).map((m) => Number(m.slice(9)));
const slowReviewer = (body: unknown) => {
  const ns = partsIn(body);
  return new Promise((done) => setTimeout(() => done({ ok: true, data: { parts: ns.map((n) => ({ n, ok: true, problems: [] })) } }), ns.length * 15_000));
};
describe("the self-check finishes on a long paper (Dec 3 regression)", () => {
  const run = async (tool: (body: unknown) => unknown) => {
    vi.useFakeTimers();
    ai.tools.review_parts = tool as never;
    const p = writeToSpec("brief", journal, {}, { onProgress: () => {}, selfCheck: true, resume: journalState, makeDoc: async () => ({ url: "doc://x" }) });
    await vi.advanceTimersByTimeAsync(400_000);
    return p;
  };
  it("an 8-part journal is reviewed in full, in small batches, within the time limit", async () => {
    const r = await run(slowReviewer);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(ai.calls.filter((c) => c === "review_parts").length).toBeGreaterThan(1);
  });
  it("one batch errors once: only that batch is asked again, and the paper is fully checked", async () => {
    let failed = false;
    const r = await run((body) => (!failed && partsIn(body).includes(1) ? ((failed = true), { ok: false, text: "overloaded" }) : slowReviewer(body)));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
  it("one batch hangs: not asked again (it may still be running), and only its parts are named as not checked", async () => {
    const r = await run((body) => (partsIn(body).includes(8) ? "hang" : slowReviewer(body)));
    const hung = ["Topic 7", "Topic 8"]; // the batch holding part 8 (batches of 3: 1-3, 4-6, 7-8)
    expect(r.checks.filter((c) => !c.ok)).toEqual([{ ok: false, label: COULDNT.selfCheckParts(hung) }]);
    expect(ai.calls.filter((c) => c === "review_parts")).toHaveLength(3);
  });
});

describe("settle tells an error from a timeout", () => {
  it("error", async () => expect(await settle(Promise.reject(new Error("down")), 1000)).toEqual({ status: "error", error: "down" }));
  it("timeout", async () => {
    vi.useFakeTimers();
    const p = settle(new Promise(() => {}), 1000);
    vi.advanceTimersByTime(1001);
    expect(await p).toEqual({ status: "timeout" });
  });
  it("ok", async () => expect(await settle(Promise.resolve(3), 1000)).toEqual({ status: "ok", value: 3 }));
});

describe("JAK-12: the reference list is never planned as a part to write", () => {
  it("'References (APA)' is dropped like 'References'", () => {
    const s = cleanSpec({ title: "x", parts: [{ heading: "Background", words: 300 }, { heading: "References (APA)", words: 100, sources: 5 }, { heading: "Part 5: Works Cited page", words: 50 }] });
    expect(s.parts.map((p) => p.heading)).toEqual(["Background"]);
  });
});

// ---------- the math checker ----------
const LESSON = "Solve 3x + 5 = 20 for x";
describe("the math check never passes an answer it couldn't check", () => {
  it("the AI call fails: unchecked, and the lesson says so", async () => {
    const v = await checkMath(LESSON, "x = 5");
    expect(v.status).toBe("unchecked");
    expect(mathNote(v, "x = 5")?.say).toMatch(/couldn't double-check/);
  });
  it("the AI call hangs: unchecked after the time limit", async () => {
    vi.useFakeTimers();
    ai.tools.compute = () => "hang";
    const p = checkMath(LESSON, "x = 5");
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await p).status).toBe("unchecked");
  });
  it("the sandbox fails or throws: unchecked", async () => {
    ai.tools.compute = () => ({ ok: true, data: { code: "return 5", checkable: true } });
    expect((await checkMath(LESSON, "x = 5", undefined, async () => ({ ok: false, error: "timed out" }))).status).toBe("unchecked");
    expect((await checkMath(LESSON, "x = 5", undefined, async () => { throw new Error("boom"); })).status).toBe("unchecked");
    expect((await checkMath(LESSON, "x = 5", undefined, async () => ({ ok: true, value: NaN }))).status).toBe("unchecked");
  });
  it("agrees / disagrees / not a number", async () => {
    ai.tools.compute = () => ({ ok: true, data: { code: "return 5", checkable: true } });
    expect((await checkMath(LESSON, "x = 5", undefined, async () => ({ ok: true, value: 5 }))).status).toBe("match");
    const bad = await checkMath(LESSON, "x = 6", undefined, async () => ({ ok: true, value: 5 }));
    expect(bad).toMatchObject({ status: "mismatch", computed: [5] });
    ai.tools.compute = () => ({ ok: true, data: { code: "", checkable: false } });
    expect((await checkMath(LESSON, "x = 5")).status).toBe("not_math");
  });
  it("Dec 7, Jake's Mac: extra calculator numbers (another part, a middle step) never make a right answer wrong", async () => {
    const PROBLEM = "38. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. point estimate b. margin of error and a 95% confidence interval c. sample size for a margin of error of .03";
    const ANSWER = "Margin of error 0.0814, so the 95% interval is 0.489 to 0.652";
    const computed = [0.5704225352112676, 0.04154080520068493, 0.08141997819334246, 0.48900255701792517, 0.6518425134046101];
    const { agrees } = await import("../src/main/mathcheck");
    expect(agrees(computed, ANSWER)).toBe(false); // the old rule: a false alarm, said out loud
    expect(agrees(computed, ANSWER, PROBLEM)).toBe(true);
    // a stated result the calculator did NOT get is still caught (95 is printed in the problem; 0.0914 is not)
    expect(agrees(computed, "Margin of error 0.0914, so the 95% interval is 0.489 to 0.652", PROBLEM)).toBe(false);
    // an answer that only repeats the problem's own numbers proves nothing
    expect(agrees(computed, "Use 142 and 81 at 95%", PROBLEM)).toBe(false);
    ai.tools.compute = () => ({ ok: true, data: { code: "return []", checkable: true } });
    const v = await checkMath(LESSON, ANSWER, undefined, async () => ({ ok: true, value: computed }), PROBLEM);
    expect(v.status).toBe("match");
    expect(mathNote({ status: "mismatch", computed, given: PROBLEM }, ANSWER)).toBeNull();
  });
  it("the note: nothing when it matched or the redo fixed it; a warning when the redo still disagrees", () => {
    expect(mathNote({ status: "match" }, "5")).toBeNull();
    expect(mathNote({ status: "not_math" }, "a proof")).toBeNull();
    expect(mathNote({ status: "mismatch", computed: [5] }, "x = 5")).toBeNull();
    expect(mathNote({ status: "mismatch", computed: [5] }, "x = 6")?.write).toBe("Calculator check got 5. Check this answer.");
  });
});

// ---------- the job engine ----------
const deps = (over: Partial<JobDeps> = {}): JobDeps => ({ doTask: async () => ({ ok: true, status: "done", text: "Typed it." }), look: async () => ({ pageText: "Name: Test Student" }), emit: () => {}, aborted: () => false, resetAbort: () => {}, ...over });
const oneStep = () => ({ ok: true, data: { steps: [{ do: "Type Test Student into the Name box", done_when: "The Name box shows Test Student" }] } });
describe("a job is never called done on a check that didn't run", () => {
  it("the final check errors: not done, the student is told", async () => {
    ai.tools.job_plan = oneStep;
    ai.tools.step_check = () => ({ ok: true, data: { done: true, evidence: "shows it", fix: "" } });
    ai.tools.goal_check = () => ({ ok: false, text: "overloaded" });
    const j = await startJob("fill in my name on the form", deps());
    expect(j.status).toBe("stuck");
    expect(j.question).toBe(COULDNT.jobCheck);
  });
  it("the final check hangs: not done", async () => {
    vi.useFakeTimers();
    ai.tools.job_plan = oneStep;
    ai.tools.step_check = () => ({ ok: true, data: { done: true, evidence: "shows it", fix: "" } });
    ai.tools.goal_check = () => "hang";
    const p = startJob("fill in my name on the form", deps());
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await p).status).toBe("stuck");
  });
  it("the step check errors every time: the step is retried, never marked done", async () => {
    ai.tools.job_plan = oneStep;
    ai.tools.step_check = () => ({ ok: false, text: "overloaded" });
    const j = await startJob("fill in my name on the form", deps());
    expect(j.status).not.toBe("done");
    expect(j.steps[0].status).toBe("failed");
  });
  it("the step check hangs: the step isn't done again while that check may still be running", async () => {
    vi.useFakeTimers();
    let tasks = 0;
    ai.tools.job_plan = oneStep;
    ai.tools.step_check = () => "hang";
    const p = startJob("fill in my name on the form", deps({ doTask: async () => (tasks++, { ok: true, status: "done", text: "Typed it." }) }));
    await vi.advanceTimersByTimeAsync(60_000);
    const j = await p;
    expect(tasks).toBe(1);
    expect(j.status).toBe("stuck");
    expect(j.steps[0].status).not.toBe("done");
  });
  it("only 'verify it' was left: done, but what couldn't be confirmed is said", async () => {
    ai.tools.job_plan = oneStep;
    ai.tools.step_check = () => ({ ok: true, data: { done: true, evidence: "shows it", fix: "" } });
    ai.tools.goal_check = () => ({ ok: true, data: { complete: false, missing: ["Confirm the form was actually saved"], summary: "I typed your name." } });
    const j = await startJob("fill in my name on the form", deps());
    expect(j.status).toBe("done");
    expect(j.summary).toMatch(/couldn't confirm this part.*Confirm the form was actually saved/);
  });
});

// ---------- editing a paper ----------
const edit = () => ({ ok: true, data: { understood: "shorter intro", answer: "", summary: "Made your intro shorter.", cant: "", notes: [], ops: [{ op: "rewrite_paragraph", para: 1, text: "A short intro." }] } });
describe("a paper edit says when its last check couldn't run", () => {
  it("the check errors: the result carries a 'couldn't double-check' line", async () => {
    ai.tools.doc_plan = edit;
    ai.tools.check_result = () => ({ ok: false, text: "overloaded" });
    const r = await docWork(new SimDoc(["A long rambling intro that goes on and on.", "Body."]).io(), "make my intro shorter", { stream: false });
    expect(r.ok && r.unchecked).toBe(COULDNT.docCheck);
  });
  it("the checker can't say what's missing: also not confirmed", async () => {
    ai.tools.doc_plan = edit;
    ai.tools.check_result = () => ({ ok: true, data: { done: false, missing: "", extra: "" } });
    const r = await docWork(new SimDoc(["A long rambling intro that goes on and on.", "Body."]).io(), "make my intro shorter", { stream: false });
    expect(r.ok && r.unchecked).toBe(COULDNT.docCheck);
  });
  it("the check passes: no warning", async () => {
    ai.tools.doc_plan = edit;
    ai.tools.check_result = () => ({ ok: true, data: { done: true, missing: "", extra: "" } });
    const r = await docWork(new SimDoc(["A long rambling intro that goes on and on.", "Body."]).io(), "make my intro shorter", { stream: false });
    expect(r.ok && r.unchecked).toBe("");
  });
});

// ---------- grades and dates in class answers ----------
const DATA = "## STAT\nCurrent grade: 86.67%\nGraded:\n- Exam 2: 42/50 = 84%, worth 20%\nQuizzes:\n- Quiz 4: due Thu, Dec 3, 11:59 PM, 30 min time limit";
const ans = (answer: string, rows: ClassAnswer["rows"] = []): ClassAnswer => ({ answer, course: "STAT", rows, action: { kind: "none" }, needMore: false });
describe("a grade, score or time Milo couldn't find in D2L is never stated as fact", () => {
  it("everything is in the data (rounding allowed): no change", () => {
    const a = ans("You're at about 87% in STAT. You got 42/50 on Exam 2, and Quiz 4 is due Thursday at 11:59 PM.", [{ label: "Exam 2", value: "42/50 (84%)" }]);
    expect(ungrounded(`${a.answer} ${a.rows[0].value}`, DATA)).toEqual([]);
    expect(grounded(a, DATA)).toEqual(a);
  });
  it("a grade that isn't in the data: 'couldn't check', on the answer and the row", () => {
    const g = grounded(ans("You got a 91% on Exam 2.", [{ label: "Exam 2", value: "45/50 (91%)" }]), DATA);
    expect(g.answer).toMatch(/I couldn't check 45\/50, 91% against D2L/);
    expect(g.rows[0].note).toMatch(/^Couldn't check this against D2L/);
  });
  it("a time that isn't in the data", () => expect(ungrounded("Quiz 4 closes at 10:00 PM.", DATA)).toEqual(["10:00 PM"]));
  it("dates aren't scores", () => expect(ungrounded("It's due 12/3, or 12/3/2026.", DATA)).toEqual([]));
  it("an invented grade can't hide behind a date, a weight or points in the data", () => {
    expect(ungrounded("You have a 3% in STAT.", DATA)).toEqual(["3%"]); // "Dec 3" is in the data, not a 3%
    expect(ungrounded("You got 50% on the quiz.", DATA)).toEqual(["50%"]); // "42/50" holds a 50, not a 50%
    expect(ungrounded("You got 30/50 on Exam 2.", DATA)).toEqual(["30/50"]);
  });
  it("Milo's own worked-out numbers and plain fractions aren't flagged", () => {
    const store = `${DATA}\n## Worked out by Milo (exact; copy these, don't recount)\n- STAT running grade: 86.7% from scored work`;
    expect(ungrounded("You're at 86.7% in STAT, about 87%.", store)).toEqual([]);
    expect(ungrounded("About 3/4 of the class turned it in, and you've done 3 of 5 quizzes.", DATA)).toEqual([]);
  });
});

// ---------- posts read back ----------
describe("a discussion post is only 'confirmed' when the read-back finds it", () => {
  it("found", () => expect(postProof(2, 2).level).toBe("confirmed"));
  it("read-back failed", () => expect(postProof(1, -1)).toEqual({ level: "tried", how: "D2L said it saved 1 post, but I couldn't read the topic back to check." }));
  it("partly found", () => expect(postProof(2, 1).level).toBe("tried"));
});
