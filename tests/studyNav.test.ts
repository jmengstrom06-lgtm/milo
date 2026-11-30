import { describe, expect, it } from "vitest";
import { aboutSection, onScreen, parseStudyNav, sayHeading, sectionAsk, sectionRef } from "../src/renderer/studyNav";

describe("studying section by section: what they mean", () => {
  it("Jake's exact words, Nov 30", () => {
    expect(parseStudyNav("Milo, now move on to lab two, which is minerals. Teach me everything and then stop at lab three.")).toEqual({ kind: "go", name: "lab 2" });
    expect(parseStudyNav("Milo, move on to lab three.")).toEqual({ kind: "go", name: "lab 3" });
    expect(parseStudyNav("Milo Open Lab three.")).toEqual({ kind: "go", name: "lab 3" });
    expect(sectionAsk("Hey, Milo. Look at my lab study guide right now. I want you to go through lab one plate tectonics and teach me everything that's on the screen so I understand it.")).toBe("lab 1");
    expect(onScreen("look at my lab too, which is minerals. On my study guide, that's open, and teach me everything on the screen.")).toBe(true);
  });
  it("next and back", () => {
    for (const t of ["move on", "Okay Milo, move on.", "next", "next lab", "go to the next section", "on to the next one", "let's keep going", "continue", "next chapter please"]) expect(parseStudyNav(t), t).toEqual({ kind: "next" });
    for (const t of ["go back", "previous lab", "go back a section", "go to the last chapter"]) expect(parseStudyNav(t)?.kind, t).toBe(t === "go back a section" ? undefined : "prev");
  });
  it("named sections in words and numbers", () => {
    expect(sectionRef("chapter four")).toBe("chapter 4");
    expect(sectionRef("Unit 12 review")).toBe("unit 12");
    expect(parseStudyNav("skip to chapter 5")).toEqual({ kind: "go", name: "chapter 5" });
    expect(parseStudyNav("lab 6")).toEqual({ kind: "go", name: "lab 6" });
  });
  it("follow-ups and other talk are not moving", () => {
    for (const t of ["quiz me on lab 2", "sketch it from memory", "make flashcards for chapter 3", "what's the next exam", "I'm in lab 3 of my class this semester and it's hard", "next time explain it slower"]) expect(parseStudyNav(t), t).toBeNull();
    expect(sectionAsk("teach me photosynthesis")).toBeNull();
  });
  it("a follow-up about the section just taught", () => {
    const th = { section: "Lab 1   Plate tectonics", next: null, prev: null, headings: [], notes: "", at: 0 };
    expect(aboutSection("I'd like you to sketch it from memory. Open up your sketch and sketch what it asks for.", th)).toBe(true);
    expect(aboutSection("quiz me on lab 1", th)).toBe(true);
    expect(aboutSection("quiz me on lab 4", th)).toBe(false);
    expect(aboutSection("graph y equals x squared", th)).toBe(false);
  });
  it("how Milo says a heading", () => {
    expect(sayHeading("Lab 3   Igneous rocks")).toBe("Lab 3, Igneous rocks");
    expect(sayHeading("Chapter 4: Cells")).toBe("Chapter 4: Cells");
  });
});
