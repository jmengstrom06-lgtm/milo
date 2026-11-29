import { describe, it, expect, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
import { cleanSpec, complianceOf } from "../src/main/assignmentSpec";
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
