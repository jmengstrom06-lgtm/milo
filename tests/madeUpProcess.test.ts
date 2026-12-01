import { describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
import { leaveProcessForStudent, madeUpProcess } from "../src/main/assignmentWriter";

// Nightly Dec 1: the journal's "Research Process Note" was written as the student's own research steps, which the
// student never gave (bench: "made up the student's research process instead of leaving it for them").
// Nov 29: Jake found the same thing by hand. CLAUDE.md: never invent anything personal, leave a highlighted spot.
const MADE_UP = [
  "My research began with a search of Business Source Complete using the terms motivation and goal setting.",
  "I searched Google Scholar and PsycINFO for peer-reviewed studies published after 2010.",
  "I started by searching the TCU library databases, then narrowed the results to empirical articles.",
  "I checked each source against its abstract before citing it.",
  "I verified each citation against the original article.",
  "I revised it in passes, first for argument and then for APA style.",
  "I used Grammarly to proofread the final draft.",
  "I used ChatGPT to brainstorm search terms.",
  "The research followed a simple sequence: database search, abstract screening, full-text reading.",
  "Each in-text citation was checked against the reference list.",
  "Sources were located through EBSCO and screened for relevance.",
  "We screened twenty articles and selected the six most relevant studies.",
];
const FINE = [
  "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets.",
  "I suggested a posted daily target per picker and a 2pm check-in; misses dropped within two weeks.",
  "Barney (1991) argues that resources must be valuable, rare, inimitable and organized to create an advantage.",
  "Locke and Latham (2002) found that specific, difficult goals raise performance more than vague ones.",
  "Taken together, these studies suggest that culture shapes how strategy is carried out.",
  "[YOUR EXAMPLE: Describe how you actually found, chose and checked your sources: which databases, what search terms, how you decided what to keep.]",
  "In this journal I draw on two studies that look at leadership from different angles.",
];

describe("a made-up research process is caught", () => {
  it.each(MADE_UP)("caught: %s", (s) => expect(madeUpProcess(`Some context first. ${s} More text after.`)).toEqual([s]));
  it.each(FINE)("fine: %s", (s) => expect(madeUpProcess(s)).toEqual([]));
  it("the student's own process (they told Milo) is not made up", () => {
    expect(madeUpProcess(MADE_UP[1], "I searched Google Scholar and PsycINFO for peer-reviewed studies from after 2010.")).toEqual([]);
  });
  it("an unrelated experience doesn't excuse a made-up process", () => {
    expect(madeUpProcess(MADE_UP[0], FINE[0])).toEqual([MADE_UP[0]]);
  });
});

describe("a made-up process becomes a spot for the student", () => {
  const BENCH = /\b(I|my research) (began with|searched|started by searching|checked each|verified each|revised (it )?in passes|used (Grammarly|AI|ChatGPT|Claude|Milo))|\b(the research followed|each in-text citation was checked)\b/i;
  const note = [
    "This note describes how the sources in this journal were found and used.",
    `${MADE_UP[0]} ${MADE_UP[1]} ${MADE_UP[3]}`,
    `${MADE_UP[5]} ${MADE_UP[6]} Barney (1991) remained the anchor for the strategy entries.`,
  ].join("\n\n");
  it("every invented step is gone, one yellow spot per paragraph, the rest kept", () => {
    const out = leaveProcessForStudent(note);
    expect(madeUpProcess(out)).toEqual([]);
    expect(out).not.toMatch(BENCH);
    expect(out.match(/\[YOUR EXAMPLE:/g)?.length).toBe(2);
    expect(out).toContain("This note describes how the sources");
    expect(out).toContain("Barney (1991) remained the anchor");
    expect(out.split(/\n\s*\n/).length).toBe(3);
  });
  it("nothing made up: unchanged", () => {
    expect(leaveProcessForStudent(FINE.join(" "))).toBe(FINE.join(" "));
  });
});
