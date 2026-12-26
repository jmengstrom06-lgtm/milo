import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { classBrief, joinClass, knowsAnything, type Sources } from "../src/main/classMemory";
import { classMemo, setClassMemo } from "../src/main/studentContext";

const st = (name: string, o = {}) => ({ name, right: 0, missed: false, mastery: 0, ...o }) as unknown as Sources["states"][number];
const wk = (title: string, course: string, classId: string | null = null, lines: unknown[] = []) => ({ id: title, title, course, classId, updated: 5, lines }) as unknown as Sources["work"][number];
const src = (o: Partial<Sources> = {}): Sources => ({ klass: { id: "a", name: "English" }, others: ["English Comp 2", "Stats"], states: [], weak: [], due: [], work: [], notes: [], sets: [], files: [], ...o });

describe("the heart: one class", () => {
  it("never mixes up two classes with alike names", () => {
    const m = joinClass(src({ work: [wk("mine", "English"), wk("sec", "English 101"), wk("not mine", "English Comp 2"), wk("filed", "English", "b"), wk("filed here", "whatever", "a")], notes: [{ title: "n1", course: "English", updated: 1 }, { title: "n2", course: "English Comp 2", updated: 2 }, { title: "none", course: "", updated: 2 }] }));
    expect(m.homework.map((h) => h.title)).toEqual(["mine", "sec", "filed here"]);
    expect(m.notes.map((n) => n.title)).toEqual(["n1"]);
  });
  it("Stats 2 is not Stats, and a broken line in a file never stops a tool", () => {
    const m = joinClass(src({ klass: { id: "s", name: "Stats" }, others: [], work: [wk("no", "Stats 2 Honors"), wk("yes", "Stats 101"), null as never, { ...wk("nolines", "Stats"), lines: undefined } as never], notes: [{ title: "x", updated: 1 } as never, null as never] }));
    expect(m.homework.map((h) => h.title)).toEqual(["yes", "nolines"]);
    expect(m.notes).toEqual([]);
  });
  it("strong means proven, and never also weak", () => {
    const m = joinClass(src({ weak: [{ name: "B" }], states: [st("A", { right: 4, mastery: 0.9 }), st("B", { right: 5, mastery: 0.95 }), st("C", { right: 1, mastery: 1 }), st("D", { right: 9, mastery: 0.9, missed: true })] }));
    expect(m.strong).toEqual(["A"]);
    expect(m.weak).toEqual(["B"]);
  });
  it("nothing known says nothing", () => {
    expect(knowsAnything(joinClass(src()))).toBe(false);
    expect(classBrief(joinClass(src()))).toBe("");
    expect(classBrief(null)).toBe("");
  });
  it("the AI gets names only: no answers, and no file names", () => {
    const b = classBrief(joinClass(src({ weak: [{ name: "Thesis" }], work: [wk("Essay 1", "English", "a", [{ label: "1", answer: "SECRET ANSWER" }])], files: ["my file.pdf"] })));
    expect(b).toContain("Thesis");
    expect(b).toContain("Essay 1");
    expect(b).not.toMatch(/SECRET|my file/);
  });
});
describe("where it is used", () => {
  afterEach(() => setClassMemo(() => ""));
  it("a chat about no class, or a broken file, adds nothing", () => {
    expect(classMemo("hi")).toBe("");
    setClassMemo(() => {
      throw new Error("x");
    });
    expect(classMemo("hi")).toBe("");
  });
  it("only with the new Home base, where the student can see it too", () => {
    const m = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(m).toContain('withEnv(prefs()).newHome ? classBrief(classAbout(id)) : ""');
  });
});
