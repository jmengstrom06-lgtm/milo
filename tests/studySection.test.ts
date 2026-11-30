import { describe, expect, it } from "vitest";
import { directionTo, matchesName, mergeHeadings, normHeading, sectionKey, teachSection, type SectionDeps } from "../src/main/studySection";

// a long document: main headings at y positions (document pixels), seen through a viewport that scrolls
function fakeDoc(heads: { text: string; y: number }[], o: { view?: number; start?: number; end?: number } = {}) {
  const view = o.view ?? 800;
  const end = o.end ?? Math.max(...heads.map((h) => h.y)) + 1500;
  let top = o.start ?? 0;
  const taught: { section: string; shots: string[]; next: string | null }[] = [];
  const deps: SectionDeps = {
    capture: async () => ({ b64: `top:${top}`, size: { width: 1280, height: view } }),
    scroll: async (dy) => {
      const next = Math.max(0, Math.min(end - view, top + Math.round(dy)));
      const moved = next !== top;
      top = next;
      return moved;
    },
    scan: async (s) => {
      const t = Number(s.b64.slice(4));
      return heads.filter((h) => h.y >= t && h.y < t + view).map((h) => ({ text: h.text, y: h.y - t }));
    },
    teach: async (shots, section, _req, next) => {
      taught.push({ section, shots: shots.map((s) => s.b64), next });
      return { topic: section, intro: `${section}.`, steps: [{ say: "x", write: "x" }], summary: "s", notes: `notes for ${section}` };
    },
    stopped: () => false,
  };
  return { deps, taught, top: () => top };
}
const GUIDE = [
  { text: "How to study for Monday", y: 80 },
  { text: "Your specimen tray", y: 600 },
  { text: "Lab 1   Plate tectonics", y: 1400 },
  { text: "Lab 2   Minerals", y: 2600 },
  { text: "Lab 3   Igneous rocks", y: 5200 },
  { text: "Lab 4   Sedimentary rocks", y: 6000 },
  { text: "Practice final   27 questions in 50 minutes", y: 12000 },
];

describe("studying a document section by section", () => {
  it("'move on' after Lab 1: finds Lab 2 below, reads all of it, knows Lab 3 is next, goes back to its top", async () => {
    const f = fakeDoc(GUIDE, { start: 1350 });
    const r = await teachSection(f.deps, { after: "Lab 1   Plate tectonics" }, "move on");
    expect(r.ok && r.section).toBe("Lab 2   Minerals");
    expect(r.ok && r.next).toBe("Lab 3   Igneous rocks");
    expect(r.ok && r.prev).toBe("Lab 1   Plate tectonics");
    // Lab 2 runs 2600 to 5200: more than 3 screens of 800, all read
    expect(f.taught[0].shots.length).toBeGreaterThanOrEqual(3);
    expect(Math.abs(f.top() - (2600 - 64))).toBeLessThan(60); // back at the section's heading
  });
  it("'lab three' by name, from Lab 1", async () => {
    const f = fakeDoc(GUIDE, { start: 1350 });
    const r = await teachSection(f.deps, { name: "lab three" }, "lab three");
    expect(r.ok && r.section).toBe("Lab 3   Igneous rocks");
    expect(r.ok && r.next).toBe("Lab 4   Sedimentary rocks");
    expect(f.taught[0].shots.length).toBe(2); // 5200 to 6000 is one screen and a bit
  });
  it("'go back to lab 1' from Lab 4: scrolls up", async () => {
    const f = fakeDoc(GUIDE, { start: 5950 });
    const r = await teachSection(f.deps, { name: "lab 1" }, "go back to lab 1");
    expect(r.ok && r.section).toBe("Lab 1   Plate tectonics");
  });
  it("by topic name: 'minerals'", async () => {
    const f = fakeDoc(GUIDE, { start: 0 });
    const r = await teachSection(f.deps, { name: "minerals" }, "teach me the minerals lab");
    expect(r.ok && r.section).toBe("Lab 2   Minerals");
  });
  it("a section that isn't there says so (never makes one up)", async () => {
    const f = fakeDoc(GUIDE, { start: 0 });
    const r = await teachSection(f.deps, { name: "lab 12" }, "lab 12");
    expect(r.ok).toBe(false);
    expect(f.taught).toEqual([]);
  });
  it("the previous section, for 'go back'", async () => {
    const f = fakeDoc(GUIDE, { start: 2550 });
    const r = await teachSection(f.deps, { before: "Lab 2   Minerals" }, "go back", ["Lab 1   Plate tectonics", "Lab 2   Minerals"]);
    expect(r.ok && r.section).toBe("Lab 1   Plate tectonics");
  });
});

describe("headings", () => {
  it("numbers and names", () => {
    expect(normHeading("Lab 3   Igneous rocks")).toBe("lab 3 igneous rocks");
    expect(normHeading("lab three")).toBe("lab 3");
    expect(sectionKey("Chapter Four: Cells")).toEqual({ kind: "chapter", n: 4, id: "4" });
    expect(sectionKey("Section 2.3 Enzymes")).toEqual({ kind: "section", n: 2.3, id: "2.3" });
    expect(matchesName("Section 2.3 Enzymes", "section 2.1")).toBe(false);
    expect(matchesName("Lab 3   Igneous rocks", "lab three")).toBe(true);
    expect(matchesName("Lab 3   Igneous rocks", "lab 2")).toBe(false);
    expect(matchesName("Lab 2   Minerals", "minerals")).toBe(true);
    expect(matchesName("Lab 13 Review", "lab 1")).toBe(false);
  });
  it("keeps document order as screens come in", () => {
    expect(mergeHeadings(["Lab 1", "Lab 2"], ["Lab 2", "Lab 3"])).toEqual(["Lab 1", "Lab 2", "Lab 3"]);
    expect(mergeHeadings(["Lab 2", "Lab 3"], ["Lab 1", "Lab 2"])).toEqual(["Lab 1", "Lab 2", "Lab 3"]);
    expect(mergeHeadings(["Lab 1"], ["Lab 2"], "down")).toEqual(["Lab 1", "Lab 2"]);
    expect(mergeHeadings(["Lab 4"], ["Lab 2"], "up")).toEqual(["Lab 2", "Lab 4"]);
  });
  it("which way to scroll", () => {
    expect(directionTo({ name: "lab 5" }, ["Lab 2 Minerals"])).toBe("down");
    expect(directionTo({ name: "lab 1" }, ["Lab 4 Sedimentary"])).toBe("up");
    expect(directionTo({ after: "Lab 1" }, [])).toBe("down");
  });
});

describe("the review's cases", () => {
  it("'next' after Lab 2 when the student already read ahead into Lab 4: finds Lab 3 above", async () => {
    const f = fakeDoc(GUIDE, { start: 5950 });
    const r = await teachSection(f.deps, { after: "Lab 2   Minerals" }, "next", ["Lab 1   Plate tectonics", "Lab 2   Minerals", "Lab 3   Igneous rocks"]);
    expect(r.ok && r.section).toBe("Lab 3   Igneous rocks");
  });
  it("'next' from a lesson topic ('Lab 2 mineral identification') in the middle of Lab 2", async () => {
    const f = fakeDoc(GUIDE, { start: 3500 });
    const r = await teachSection(f.deps, { after: "Lab 2 mineral identification" }, "move on");
    expect(r.ok && r.section).toBe("Lab 3   Igneous rocks");
  });
  it("a sub-heading inside a lab doesn't end it or become 'next'", async () => {
    const f = fakeDoc([...GUIDE, { text: "A reliable order for an unknown", y: 2900 }, { text: "Specimen table", y: 3600 }].sort((a, b) => a.y - b.y), { start: 1350 });
    const r = await teachSection(f.deps, { after: "Lab 1   Plate tectonics" }, "move on");
    expect(r.ok && r.section).toBe("Lab 2   Minerals");
    expect(r.ok && r.next).toBe("Lab 3   Igneous rocks");
    expect(f.taught[0].shots.length).toBeGreaterThanOrEqual(4);
  });
  it("not found: the page goes back where it was", async () => {
    const f = fakeDoc(GUIDE, { start: 2000 });
    const r = await teachSection(f.deps, { name: "lab 12" }, "lab 12");
    expect(r.ok).toBe(false);
    expect(f.top()).toBe(2000);
  });
  it("no sections at all: gives up quickly and puts the page back", async () => {
    const f = fakeDoc([{ text: "Title", y: 10 }], { start: 3000, end: 20000 });
    const r = await teachSection(f.deps, { name: "lab 2" }, "lab 2");
    expect(r.ok).toBe(false);
    expect(f.top()).toBe(3000);
  });
  it("a topic name far below, using the sections already seen", async () => {
    const f = fakeDoc(GUIDE, { start: 11900 });
    const r = await teachSection(f.deps, { name: "minerals" }, "minerals", GUIDE.map((g) => g.text));
    expect(r.ok && r.section).toBe("Lab 2   Minerals");
  });
});

import { unwrapJsonFields } from "../src/main/brain";
describe("AI answers with lists sent back as text", () => {
  const schema = { type: "object", properties: { steps: { type: "array", items: { type: "object", properties: { say: { type: "string" } } } }, source_rule: { type: "object", properties: { min_total: { type: "number" } } }, note: { type: "string" } } };
  it("unwraps lists and objects the schema expects, never real text", () => {
    const out = unwrapJsonFields({ steps: '[{"say":"a"}]', source_rule: '{"min_total": 12}', note: "[YOUR EXAMPLE: your own story]" }, schema);
    expect(out).toEqual({ steps: [{ say: "a" }], source_rule: { min_total: 12 }, note: "[YOUR EXAMPLE: your own story]" });
  });
  it("leaves broken JSON alone", () => {
    expect(unwrapJsonFields({ steps: "[{oops" }, schema)).toEqual({ steps: "[{oops" });
  });
});
