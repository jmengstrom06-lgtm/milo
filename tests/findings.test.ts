import { describe, expect, it } from "vitest";
import { findingOf } from "../src/main/findings";
import { GROUPS, TOOLS, toolWords } from "../src/renderer/home/base/data";

const JAKE = "i need you to conduct research- develop a plan and use chrome browser to find out whether or not ai should be used in the court room and descisions with cases- report back with what you find (for Introduction to Criminal Justice)";
describe("wanting to know something is research, whatever window they name", () => {
  it("Jake's exact request: a report, for his class, with Chrome", () => {
    const f = findingOf(JAKE)!;
    expect(f).toMatchObject({ report: true, chrome: true, course: "Introduction to Criminal Justice" });
    expect(f.question).toMatch(/whether or not ai should be used in the court room/);
    expect(f.question).not.toMatch(/chrome|\(for/i);
  });
  it("a quick look-up stays quick", () => {
    expect(findingOf("open a chrome tab and look up quinn hughes")).toEqual({ question: "quinn hughes", report: false, chrome: true, course: "" });
    expect(findingOf("look up the capital of Peru")).toMatchObject({ report: false, chrome: false });
  });
  it("sources on a topic are research; sources for their paper are the paper tool's", () => {
    for (const t of ["I need 5 scholarly sources on supply and demand", "find me articles about bail reform", "Use chrome to find me 3 sources on bonds", "get me some studies on sleep and memory"]) expect(findingOf(t)?.report, t).toBe(true);
    for (const t of ["find sources for my essay", "I need 5 sources for my paper on bonds", "add citations", "make my works cited page", "cite this page"]) expect(findingOf(t), t).toBeNull();
  });
  it("doing things, their own accounts, and other tools are left alone", () => {
    for (const t of ["open chrome", "go to amazon and find me a desk", "look up my grades", "look up my professor's email", "find out when my stats exam is on d2l", "write a paper about bail reform", "research flights and book the cheapest one", "look up a recipe and email it to mom", "read this article and summarize it", "summarize this page", "stop", "", "quiz me on bonds", "find info on the syllabus about late work", "look up that video and play it", "make me flashcards from my research notes"]) expect(findingOf(t), t).toBeNull();
  });
  it("what the review caught: the word research alone is not a request", () => {
    for (const t of ["stop the research", "cancel the research", "teach me research methods chapter 3", "help me with my marketing research homework", "open my research folder", "show my research", "delete the research note", "what is market research", "look up problem 37", "look into number 5 for me", "find out what I got on exam 2", "find out when my next exam is", "give me more data points", "check blackboard and report back", "research laptops and put the best three in my cart", "the research shows that sleep matters", "my research paper is due friday"]) expect(findingOf(t), t).toBeNull();
    for (const t of ["research bail reform", "Milo, research the causes of world war 1", "do some deep research on coral reefs", "can you research how banks set rates", "I need to research juries", "Research supply and demand", "find out whether juries are fair and report back"]) expect(findingOf(t)?.report, t).toBe(true);
  });
  it("of all the buttons, only Find sources and Look it up go this way", () => {
    const hits = GROUPS.flatMap((g) => TOOLS[g]).filter((t) => {
      const w = toolWords(t, "Stats");
      return w.text && findingOf(w.send ? w.text : `${w.text}supply and demand (for Stats)`);
    });
    expect(hits.map((t) => t.name)).toEqual(["Find sources", "Look it up"]);
  });
});
