import { describe, it, expect, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { bestMatch, nameScore } from "../src/main/assignmentOpen";

describe("finding the assignment the calendar named", () => {
  const folders = ["Journaling/Research Assignment", "Journal Entry 3", "Research Paper Final Draft", "Team Charter"];
  it.each([
    ["Journaling/Research Assignment", "Journaling/Research Assignment"],
    ["journaling research assignment", "Journaling/Research Assignment"],
    ["Journaling/Research Assignment - Due", "Journaling/Research Assignment"],
    ["team charter", "Team Charter"],
  ])("%s -> %s", (want, got) => expect(bestMatch(want, folders, (x) => x)).toBe(got));
  it("something that isn't there = nothing (no wrong guess)", () => expect(bestMatch("Lab Report 4", folders, (x) => x)).toBeNull());
  it("exact beats partial", () => expect(nameScore("Team Charter", "Team Charter")).toBeGreaterThan(nameScore("Team Charter", "Team Charter Peer Review")));
});

import { needsSyllabus } from "../src/main/assignmentOpen";
import { plan } from "../src/main/quick";
describe("bringing in the syllabus only when the assignment points there", () => {
  it("short instructions or 'see the syllabus' = read it", () => {
    expect(needsSyllabus("Complete your journal entries. See the syllabus for details.", "")).toBe(true);
    expect(needsSyllabus("Upload here.", "")).toBe(true);
  });
  it("full instructions = don't bother", () => expect(needsSyllabus("Write a 1,000 word reflection ".repeat(40), "")).toBe(false));
});
describe("Milo's own notes are never commands", () => {
  it("the job's step note doesn't quit or open anything", () => {
    const note = "(This is ONE step of a bigger job. Do only this step, exactly as written, then finish with done. Don't do anything the step doesn't say, even if it looks like the obvious next thing. Leave other apps, windows and files alone unless this step says otherwise; if you're lost, finish and say what you see.)";
    expect(plan(note).steps).toEqual([]);
  });
});
