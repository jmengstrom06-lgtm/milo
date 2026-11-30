import { describe, expect, it } from "vitest";
import { findPara, liveDoc, placeholderText, removePara, revealParas, skeletonOf, type LiveIO } from "../src/main/liveDoc";
import type { DocEl } from "../src/main/docEdit";
import { fakeDocs } from "../evals/fakeDocs";

describe("watch it write: the live doc", () => {
  const heads = ["Introduction", "Analysis", "Conclusion"];
  it("starts with the title, every heading and a placeholder per part", async () => {
    const f = fakeDocs();
    const d = liveDoc(f.io);
    const r = await d.start("My Paper", skeletonOf([], "My Paper", heads), "APA");
    expect(r.url).toContain("d1");
    expect(f.text()).toBe(`My Paper\nIntroduction\n${placeholderText(0, 3)}\nAnalysis\n${placeholderText(1, 3)}\nConclusion\n${placeholderText(2, 3)}\n\n`);
  });
  it("reveals parts in place, in any order", async () => {
    const f = fakeDocs();
    const d = liveDoc(f.io);
    await d.start("T", skeletonOf([], "T", heads), "MLA");
    d.show(2, 3, "End one.\n\nEnd two.");
    d.show(0, 3, "Intro one.\n\nIntro two.");
    for (let i = 0; i < 30; i++) await new Promise((ok) => setTimeout(ok, 0));
    expect(f.text()).toBe(`T\nIntroduction\nIntro one.\nIntro two.\nAnalysis\n${placeholderText(1, 3)}\nConclusion\nEnd one.\nEnd two.\n\n`);
    await d.finish([], "MLA");
    expect(f.text()).toBe("\n");
  });
  it("the reveal leaves exactly the text, with no placeholder behind", async () => {
    const f = fakeDocs();
    const d = liveDoc(f.io);
    await d.start("T", skeletonOf([], "T", heads), "APA");
    d.show(1, 3, "A one.\n\nA two.");
    d.show(2, 3, "C one.");
    // wait for the queue by reading the doc until it settles
    for (let i = 0; i < 20; i++) await new Promise((ok) => setTimeout(ok, 0));
    expect(f.text()).toBe(`T\nIntroduction\n${placeholderText(0, 3)}\nAnalysis\nA one.\nA two.\nConclusion\nC one.\n\n`);
  });
  it("finish replaces everything with the finished paper", async () => {
    const f = fakeDocs();
    const d = liveDoc(f.io);
    await d.start("T", skeletonOf([], "T", heads), "APA");
    d.show(0, 3, "Hi.");
    await d.finish([{ text: "Final Title", role: "title" }, { text: "Body.", role: "body" }, { text: "References", role: "cited_title" }, { text: "Ref A.", role: "cited" }], "APA");
    expect(f.text()).toBe("Final Title\nBody.\nReferences\nRef A.\n\n");
  });
  it("a failed reveal never throws, and finish still writes the whole paper", async () => {
    const f = fakeDocs();
    let fail = true;
    const io: LiveIO = { ...f.io, read: async (id) => (fail ? Promise.reject(new Error("network")) : f.io.read(id)) };
    const d = liveDoc(io);
    await d.start("T", skeletonOf([], "T", heads), "APA");
    expect(() => d.show(0, 3, "Hi.")).not.toThrow();
    for (let i = 0; i < 5; i++) await new Promise((ok) => setTimeout(ok, 0));
    fail = false;
    await d.finish([{ text: "Done", role: "title" }], "APA");
    expect(f.text()).toBe("Done\n\n");
  });
});

describe("watch it write: helpers", () => {
  it("splits a part into paragraphs", () => {
    expect(revealParas("One\nline.\n\n\nTwo.\n")).toEqual(["One line.", "Two."]);
  });
  it("finds a placeholder and removes it safely, even at the end of the doc", () => {
    const c: DocEl[] = [
      { startIndex: 1, endIndex: 5, paragraph: { elements: [{ textRun: { content: "abc\n" } }] } },
      { startIndex: 5, endIndex: 9, paragraph: { elements: [{ textRun: { content: "xyz\n" } }] } },
    ];
    const p = findPara(c, "xyz")!;
    expect(p).toEqual({ start: 5, end: 9, bodyEnd: 9 });
    expect(removePara(p)).toEqual([{ deleteContentRange: { range: { startIndex: 4, endIndex: 8 } } }]);
    expect(removePara(findPara(c, "abc")!)).toEqual([{ deleteContentRange: { range: { startIndex: 1, endIndex: 5 } } }]);
    expect(findPara(c, "nope")).toBeNull();
  });
});

import { shortHeading } from "../src/main/assignmentWriter";
describe("what Milo says about a part", () => {
  it("short headings he can say", () => {
    expect(shortHeading("Part 1: Introduction (300 words)")).toBe("Introduction");
    expect(shortHeading("Section 2 - Analysis of the Current Policy Landscape in Texas")).toBe("Analysis of the Current Policy");
    expect(shortHeading("")).toBe("The first part");
  });
});
