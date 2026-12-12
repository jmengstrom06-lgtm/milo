import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hash32, keepCount, pickCases, PR_FRACTION, PR_SEED, runsAsBench, sliceFromEnv, type Slice } from "../evals/slice";
import { catalog, slicesDoc } from "../evals/sliceCatalog";

const PR: Slice = { mode: "pr", fraction: PR_FRACTION, seed: PR_SEED };
const sample = (seed: string): Slice => ({ mode: "sample", fraction: 0.2, seed });
const items = Array.from({ length: 40 }, (_, i) => ({ id: `case ${i}`, cat: ["a", "b", "c", "d"][i % 4] }));
const pick = (s: Slice, xs = items) => pickCases("t", xs, (x) => x.id, (x) => x.cat, s);

describe("eval slices (evals/slice.ts)", () => {
  it("reads the mode from the environment; full by default", () => {
    expect(sliceFromEnv({}).mode).toBe("full");
    expect(sliceFromEnv({ EVAL_SLICE: "pr" })).toEqual(PR);
    expect(sliceFromEnv({ EVAL_SLICE: "sample", EVAL_SEED: "2026-12-01" })).toEqual(sample("2026-12-01"));
    expect(sliceFromEnv({ EVAL_SLICE: "sample", EVAL_SAMPLE: "0.5" }).fraction).toBe(0.5);
    expect(sliceFromEnv({ EVAL_SLICE: "sample", EVAL_SAMPLE: "7" }).fraction).toBe(0.2);
  });
  it("full runs every case, in order", () => {
    const p = pick({ mode: "full", fraction: 1, seed: "" });
    expect(p.picked).toEqual(items);
    expect(p.line).toBe("SLICE full 40/40");
  });
  it("keeps at least one case per category, and never more than it has", () => {
    expect(keepCount(1, 1 / 3)).toBe(1);
    expect(keepCount(3, 1 / 3)).toBe(1);
    expect(keepCount(4, 1 / 3)).toBe(2);
    expect(keepCount(5, 0.2)).toBe(1);
    expect(keepCount(6, 0.2)).toBe(2);
    expect(keepCount(0, 0.2)).toBe(0);
  });
  it("the PR slice is fixed: the same cases every time, in their original order", () => {
    const a = pick(PR).picked;
    expect(pick(PR).picked).toEqual(a);
    expect(a.map((x) => items.indexOf(x))).toEqual([...a.map((x) => items.indexOf(x))].sort((x, y) => x - y));
  });
  it("the PR slice covers every category with at least a third of it", () => {
    const p = pick(PR);
    for (const c of new Set(items.map((x) => x.cat))) {
      const of = items.filter((x) => x.cat === c).length;
      expect(p.picked.filter((x) => x.cat === c).length).toBeGreaterThanOrEqual(Math.ceil(of / 3));
    }
  });
  it("adding a case never reshuffles the others", () => {
    const more = [...items, { id: "new one", cat: "a" }];
    const before = new Set(pick(PR).picked.map((x) => x.id));
    const after = new Set(pick(PR, more).picked.map((x) => x.id));
    const moved = [...before].filter((x) => !after.has(x)).length + [...after].filter((x) => !before.has(x) && x !== "new one").length;
    expect(moved).toBeLessThanOrEqual(1); // the category grew by one: at most one case swaps in or out
  });
  it("the nightly sample is seeded by the date: same night = same cases, other nights differ", () => {
    const d1 = pick(sample("2026-12-01")).picked.map((x) => x.id);
    expect(pick(sample("2026-12-01")).picked.map((x) => x.id)).toEqual(d1);
    const others = ["2026-12-02", "2026-12-03", "2026-12-04"].map((d) => pick(sample(d)).picked.map((x) => x.id).join());
    expect(others.some((o) => o !== d1.join())).toBe(true);
    // about 20%, at least one per category
    expect(d1.length).toBeGreaterThanOrEqual(8);
    expect(d1.length).toBeLessThanOrEqual(12);
    for (const c of new Set(items.map((x) => x.cat))) expect(pick(sample("2026-12-01")).picked.some((x) => x.cat === c)).toBe(true);
  });
  it("prints a SLICE line the nightly status can read", () => {
    expect(pick(PR).line).toMatch(/^SLICE pr \d+\/40 \(fixed PR slice; a \d+\/\d+, b \d+\/\d+, c \d+\/\d+, d \d+\/\d+\)$/);
    expect(pick(sample("x")).line).toMatch(/^SLICE sample \d+\/40 \(seed x;/);
  });
  it("hash32 is stable (the PR slice must not move between Node versions)", () => {
    expect(hash32("")).toBe(0x811c9dc5);
    expect(hash32("pr-slice-v1|classes|what's my grade in stats")).toBe(hash32("pr-slice-v1|classes|what's my grade in stats"));
    expect(hash32("a")).not.toBe(hash32("b"));
  });
  it("bench files only run as scripts, never when imported by tests or the slice doc", () => {
    expect(runsAsBench({})).toBe(true);
    expect(runsAsBench({ VITEST: "true" })).toBe(false);
    expect(runsAsBench({ EVAL_CATALOG_ONLY: "1" })).toBe(false);
  });
});

describe("every real bench's PR slice and nightly sample", () => {
  const all = catalog();
  it("knows every sliced bench", () => {
    expect(Object.keys(all).sort()).toEqual(["assignments", "classes", "crowd", "doc", "guide", "preflight", "router", "student", "sweep", "writing"]);
  });
  for (const [suite, entries] of Object.entries(all)) {
    it(`${suite}: every case has a category (a case listed twice is picked or skipped together)`, () => {
      expect(new Set(entries.map((e) => e.key)).size).toBeGreaterThanOrEqual(entries.length - 1);
      expect(entries.every((e) => e.cat && e.cat !== "other")).toBe(true);
    });
    it(`${suite}: the PR slice covers every category and at least 30% of the cases`, () => {
      const p = pickCases(suite, entries, (e) => e.key, (e) => e.cat, PR);
      const cats = new Set(entries.map((e) => e.cat));
      for (const c of cats) expect(p.picked.some((e) => e.cat === c)).toBe(true);
      expect(p.picked.length / entries.length).toBeGreaterThanOrEqual(0.3);
    });
    it(`${suite}: tonight's sample covers every category`, () => {
      for (const d of ["2026-12-01", "2026-12-02"]) {
        const p = pickCases(suite, entries, (e) => e.key, (e) => e.cat, sample(d));
        for (const c of new Set(entries.map((e) => e.cat))) expect(p.picked.some((e) => e.cat === c)).toBe(true);
      }
    });
  }
  it("the categories match what the benches are about", () => {
    expect(new Set(all.classes.map((e) => e.cat))).toEqual(new Set(["grades", "feedback", "quizzes", "discussions", "turn-ins", "actions", "one-class-read"]));
    expect(new Set(all.assignments.map((e) => e.cat))).toEqual(new Set(["sort-writing", "sort-problems", "sort-other", "spec", "single-part", "source-fit", "end-to-end", "stop-and-finish", "research-down", "self-check", "problem-set"]));
    expect(new Set(all.sweep.map((e) => e.cat))).toEqual(new Set(["column", "grid", "cards", "plain", "hard"]));
    expect(all.classes).toHaveLength(40);
    expect(all.sweep).toHaveLength(14);
    expect(all.assignments).toHaveLength(28); // (+1 Dec 11: problem set with a question about the student)
  });
  it("docs/engineering/EVAL_SLICES.md is up to date (run `npm run eval:slices`)", () => {
    const file = fs.readFileSync(path.join(__dirname, "..", "docs", "engineering", "EVAL_SLICES.md"), "utf8");
    expect(file).toBe(slicesDoc());
  });
});
