import { describe, it, expect, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
import { cleanSpec, complianceOf, floorSources, statedSourceRule } from "../src/main/assignmentSpec";
import { answersText, citeAs, experienceFor } from "../src/main/assignmentWriter";
import { syllabusLinks } from "../src/main/syllabus";
import { referencedTopics } from "../src/main/assignmentOpen";

const RAW = {
  title: "Journal",
  style: "unspecified",
  voice: "first person",
  total_words: 5500,
  parts: [
    ...[1, 2, 3, 4, 5, 6].map((n) => ({ heading: `Topic entry ${n}`, goal: "x", words: 825, components: ["Frame and explain (about 25%)", "Synthesize research (about 35%)", "Apply and test (about 40%)"], sources: 2, experience: true })),
    { heading: "Integrative synthesis and application plan", goal: "y", words: 550, components: [], sources: 0, experience: true },
  ],
  source_rule: { min_total: 12, per_part: 2, scholarly: true, not_counted: "assigned textbooks" },
  choices: [{ id: "ob", question: "Pick 3 OB topics", options: ["Motivation", "Teams", "Leadership", "Power"], pick: 3 }],
  questions: [{ id: "q1", question: "A team you were on?", hint: "what happened", part: "Topic entry 1" }, { id: "q2", question: "Your career goal?", hint: "", part: "all" }],
  checks: ["6 topics", "12+ sources"],
  ai_policy: "AI only to find articles and Grammarly",
};

describe("the spec keeps the assignment's real size and rules", () => {
  const s = cleanSpec(RAW);
  it("every part, every source rule, the choices and the questions", () => {
    expect(s.parts.length).toBe(7);
    expect(s.totalWords).toBe(5500);
    expect(s.sourceRule).toMatchObject({ minTotal: 12, perPart: 2, scholarly: true });
    expect(s.style).toBe("APA"); // unspecified -> APA
    expect(s.choices[0].pick).toBe(3);
    expect(s.questions.map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(s.aiPolicy).toMatch(/Grammarly/);
  });
  it("the parts' own lengths win over a lower stated total (three pages each is three pages each)", () => {
    expect(cleanSpec({ ...RAW, total_words: 2200 }).totalWords).toBe(5500);
  });
  it("parts shorter than the stated total are stretched to it", () => {
    expect(Math.abs(cleanSpec({ ...RAW, total_words: 8000 }).totalWords - 8000)).toBeLessThan(20);
  });
  it("nonsense in = safe values out", () => {
    const t = cleanSpec({ parts: [{ heading: "", words: -4 }], choices: [{ question: "q", options: [] }] });
    expect(t.parts[0]).toMatchObject({ heading: "Section", words: 300, sources: 0 });
    expect(t.choices).toEqual([]);
  });
});

describe("checking the finished work against every requirement", () => {
  const s = cleanSpec(RAW);
  it("all met", () => {
    const done = s.parts.map((p) => ({ heading: p.heading, words: p.words, sources: p.sources, placeholders: 0 }));
    expect(complianceOf(s, done, 12).every((c) => c.ok)).toBe(true);
  });
  it("short parts, too few sources and blank experiences are all called out", () => {
    const done = s.parts.map((p, i) => ({ heading: p.heading, words: i === 0 ? 300 : p.words, sources: i === 1 ? 0 : p.sources, placeholders: i === 2 ? 1 : 0 }));
    const c = complianceOf(s, done, 10);
    expect(c.filter((x) => !x.ok).map((x) => x.label).join(" | ")).toMatch(/Short: Topic entry 1.*10 peer-reviewed sources.*more sources: Topic entry 2.*1 spot/);
  });
});

describe("the student's own words go where they belong", () => {
  const s = cleanSpec(RAW);
  const a = { ob: ["Motivation", "Teams", "Power"], q1: "My intramural team...", q2: "HR leadership" };
  it("answers summarized for the planner", () => expect(answersText(s, a)).toMatch(/Pick 3 OB topics: Motivation; Teams; Power[\s\S]*My intramural team[\s\S]*HR leadership/));
  it("entry 1 gets its experience plus the 'all' one; entry 2 only the 'all' one", () => {
    expect(experienceFor(s, a, "Topic entry 1", 0)).toMatch(/intramural[\s\S]*HR leadership/);
    expect(experienceFor(s, a, "Topic entry 2", 1)).toBe("HR leadership");
  });
});

describe("in-text citations", () => {
  it.each([
    [["Amy Edmondson"], 1999, "APA", "(Edmondson, 1999)"],
    [["Edwin Locke", "Gary Latham"], 2002, "APA", "(Locke & Latham, 2002)"],
    [["Edward Deci", "Anja Olafsen", "Richard Ryan"], 2017, "APA", "(Deci et al., 2017)"],
    [["Edwin Locke", "Gary Latham"], 2002, "MLA", "(Locke and Latham)"],
  ])("%s", (authors, year, style, want) => expect(citeAs({ authors: authors as string[], year: year as number }, style as "APA" | "MLA")).toBe(want));
});

describe("finding the syllabus behind a course-menu link", () => {
  it("finds links whose text or label says syllabus", () => {
    const html = `<a href="/d2l/home/401148">Course Home</a><d2l-menu-item-link text="Syllabus" href="/d2l/lp/navbars/401148/customlinks/external/5112"></d2l-menu-item-link><a href="/d2l/le/content/401148/Home">Content</a><a href="https://x.edu/s.pdf"><span>Course Syllabus</span></a>`;
    expect(syllabusLinks(html, "https://tcu.brightspace.com")).toEqual(["https://tcu.brightspace.com/d2l/lp/navbars/401148/customlinks/external/5112", "https://x.edu/s.pdf"]);
  });
});

describe("files the instructions point to", () => {
  const topics = [
    { Title: "Journal Guidelines.pdf", path: "Module 5" },
    { Title: "Week 3 slides", path: "Module 3" },
    { Title: "Journaling Assignment Rubric", path: "Assignments" },
  ];
  it("named in the instructions, or a guideline/rubric for this assignment", () => {
    expect(referencedTopics("Follow the Journal Guidelines in Module 5.", "Journaling/Research Assignment", topics).map((t) => t.Title)).toEqual(["Journal Guidelines.pdf", "Journaling Assignment Rubric"]);
  });
  it("nothing related = nothing", () => expect(referencedTopics("Upload here.", "Lab 4", topics)).toEqual([]));
});

describe("lists that come back as text", () => {
  it("parts given as a JSON string still count", () => {
    const s = cleanSpec({ ...RAW, parts: JSON.stringify(RAW.parts), questions: JSON.stringify(RAW.questions), source_rule: JSON.stringify(RAW.source_rule) });
    expect(s.parts.length).toBe(7);
    expect(s.questions.length).toBe(2);
    expect(s.sourceRule.minTotal).toBe(12);
  });
});

import { broaderSearches, relevant } from "../src/main/assignmentWriter";
describe("when research runs thin, search wider", () => {
  it("the topic itself, then in a workplace", () => expect(broaderSearches("Topic 3 (OB): Decision making").slice(0, 3)).toEqual(["Decision making", "Decision making organizations", "Decision making employees management"]));
  it("wide-search results must be on topic", () => {
    expect(relevant("Intuition and deliberation in managerial decisions", "Topic 3 (OB): Decision making")).toBe(true);
    expect(relevant("Soil nitrogen in Iowa", "Topic 3 (OB): Decision making")).toBe(false);
  });
});

import { notAssignmentText, plainText } from "../src/main/assignmentWriter";
import { MARKER, docRequests } from "../src/main/paperFormat";
describe("the model talking to the student never lands in the paper (Nov 28: two parts were refusals)", () => {
  it.each([
    "I won't write this part for you to submit. Your syllabus AI policy for this course isn't in what I can see.",
    "I can't continue this part. I don't have your course's AI policy.",
    "Here's what I can do:\n- **Explain the concepts.** We can go through...",
    "Which would help most right now: the source list, the framework quiz, or working out your example?",
    "I'm treating it as study-only until Professor Hirst confirms otherwise.",
  ])("caught: %s", (t) => expect(notAssignmentText(t)).toBe(true));
  it.each([
    "Motivation concerns the direction, intensity, and persistence of effort. Locke and Latham (2002) found that specific goals raise performance.",
    "I will apply this by posting daily targets for each picker. [YOUR EXAMPLE: describe a team you worked on.]",
    "Employees often ask, \"Why can't I just do my best?\" Goal-setting theory answers that vague goals underperform.",
  ])("real paper text passes: %s", (t) => expect(notAssignmentText(t)).toBe(false));
  it("markdown becomes plain text", () => expect(plainText("**What the articles say**\n- First point")).toBe("What the articles say\nFirst point"));
});
describe("spots the student must look at are highlighted in the doc", () => {
  it("each marker gets a bold yellow highlight at its exact place", () => {
    const text = "Intro sentence. [YOUR EXAMPLE: a team you led] More text.";
    const { requests } = docRequests([{ text, role: "body" }], 1, "APA");
    const hl = (requests as { updateTextStyle?: { range: { startIndex: number; endIndex: number }; textStyle: { backgroundColor?: unknown } } }[]).filter((r) => r.updateTextStyle?.textStyle.backgroundColor);
    expect(hl.length).toBe(1);
    const { startIndex, endIndex } = hl[0].updateTextStyle!.range;
    expect(text.slice(startIndex - 1, endIndex - 1)).toBe("[YOUR EXAMPLE: a team you led]");
  });
  it("other kinds of spots too", () => expect([..."[CHECK: page number] and [MILO DIDN'T WRITE THIS PART: x]".matchAll(MARKER)].length).toBe(2));
});

import { bestFit } from "../src/main/assignmentWriter";
describe("only sources that fit the part are kept", () => {
  const c = ["a", "b", "c", "d", "e"];
  it("keeps 4s and 5s, best first, up to what's needed", () => expect(bestFit(c, [{ n: 1, fit: 4 }, { n: 2, fit: 2 }, { n: 3, fit: 5 }, { n: 4, fit: 4 }, { n: 5, fit: 1 }], 2)).toEqual(["c", "a"]));
  it("unrated candidates are never kept", () => expect(bestFit(c, [{ n: 2, fit: 5 }], 3)).toEqual(["b"]));
  it("nothing fits: nothing kept (better short than off-topic)", () => expect(bestFit(c, c.map((_, i) => ({ n: i + 1, fit: 3 })), 2)).toEqual([]));
});

import { cleanSpec as cleanSpec2 } from "../src/main/assignmentSpec";
describe("the reference list is never a part to write (Nov 29 bench)", () => {
  it("drops References / Works Cited parts", () => {
    const s = cleanSpec2({ title: "x", total_words: 1000, parts: [{ heading: "Topic 1", goal: "g", words: 500 }, { heading: "Topic 2", goal: "g", words: 500 }, { heading: "References", goal: "list", words: 200, sources: 6 }, { heading: "Part 4: Works Cited", goal: "list", words: 100 }] });
    expect(s.parts.map((p) => p.heading)).toEqual(["Topic 1", "Topic 2"]);
  });
});

describe("a source minimum the instructions state is never lost (Dec 5: journal spec came back with 0 sources)", () => {
  const BRIEF = `Research minimum: at least two qualifying peer-reviewed sources per topic and at least 12 distinct qualifying sources across the journal. The assigned textbooks may be cited but don't count toward the minimum.`;

  it("reads the stated total and that sources must be peer-reviewed, never a per-part count", () => {
    expect(statedSourceRule(BRIEF)).toEqual({ minTotal: 12, scholarly: true });
    expect(statedSourceRule("Use at least 3 sources per entry.")).toEqual({ minTotal: 0, scholarly: false });
    expect(statedSourceRule("Cite at least 3 sources for each section.")).toEqual({ minTotal: 0, scholarly: false });
    expect(statedSourceRule("You must use a minimum of five scholarly articles.")).toEqual({ minTotal: 5, scholarly: true });
    expect(statedSourceRule("Write a reflection. No outside sources are needed.")).toEqual({ minTotal: 0, scholarly: false });
  });

  it("a spec whose source rule came back broken still needs 12 peer-reviewed sources", () => {
    const broken = cleanSpec({ ...RAW, source_rule: "{min_total: 12, scholarly: true" });
    expect(broken.sourceRule.minTotal).toBe(0); // what the model's answer alone gives
    const s = floorSources(broken, BRIEF);
    expect(s.sourceRule).toMatchObject({ minTotal: 12, scholarly: true });
  });

  it("only ever raises: a spec that already asks for more, or a brief that states nothing, is unchanged", () => {
    const more = cleanSpec({ ...RAW, source_rule: { min_total: 15, per_part: 2, scholarly: true, not_counted: "" } });
    expect(floorSources(more, BRIEF).sourceRule.minTotal).toBe(15);
    const none = cleanSpec({ ...RAW, source_rule: { min_total: 0, per_part: 0, scholarly: false, not_counted: "" } });
    expect(floorSources(none, "Write a two-page reflection on your internship.").sourceRule).toMatchObject({ minTotal: 0, scholarly: false });
  });
});
