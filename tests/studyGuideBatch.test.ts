// Re-review of #142 (B3 and nits): the builder never silently drops a section. Headings are read tolerantly, a count
// below the notes' own STRUCTURE is retried once and then shown as [GAP], batches are cut by section (no section's
// notes cut off), at most 4 run at once, at most 60 sections (then a visible note), notes cut off at the token limit
// say so, long verbatim runs from the notes are trimmed and marked, and duplicate headings don't collide.
import { beforeEach, describe, expect, it, vi } from "vitest";

let research: (body: Record<string, unknown>, i: number) => Record<string, unknown> = () => ({ stop_reason: "end_turn", content: [] });
const researchBodies: Record<string, unknown>[] = [];
vi.mock("../src/main/gateway", () => ({
  models: { fast: () => "claude-haiku-5-5", smart: () => "claude-sonnet-5-5" },
  anthropic: async (body: Record<string, unknown>) => {
    researchBodies.push(JSON.parse(JSON.stringify(body)));
    return new Response(JSON.stringify(research(body, researchBodies.length - 1)), { status: 200 });
  },
  limitText: async () => null,
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
let live = 0;
let maxLive = 0;
const sectionUsers: string[] = [];
let sectionsFor: (want: { n: number; heading: string }[], user: string) => Record<string, unknown>[] = (want) => want.map((w) => ({ n: w.n, heading: w.heading, summary: `About ${w.heading}.`, events: ["e"], people: [], themes: [], quotes: [] }));
vi.mock("../src/main/brain", () => ({
  persona: () => "You are Milo.",
  callTool: async (body: { messages: { content: string }[] }, name: string) => {
    if (name === "study_guide_front") return { ok: true, data: { title: "Book", author: "A", basis: "", overview: "An overview.", structure: "", gaps: [], people: [], themes: [], questions: [], flashcards: [], quiz: [] } };
    live++;
    maxLive = Math.max(maxLive, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    const user = String(body.messages[0].content);
    sectionUsers.push(user);
    const want = [...user.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), heading: m[2] }));
    return { ok: true, data: { sections: sectionsFor(want, user) } };
  },
}));

import { buildGuide, cleanGuide, MAX_SECTIONS, noteSections, planBatches, structureCount, trimVerbatim } from "../src/main/studyGuide";

const notesWith = (blocks: string, structure = "") => `SUBJECT: Book, A, 2000.\nSTRUCTURE: ${structure}\n${blocks}\nPEOPLE: A.\nTHEMES: time.\nCONTEXT: ${"Context for the student. ".repeat(10)}`;
const once = (notes: string) => () => ({ stop_reason: "end_turn", content: [{ type: "text", text: notes }] });

beforeEach(() => {
  researchBodies.length = 0;
  sectionUsers.length = 0;
  live = maxLive = 0;
  sectionsFor = (want) => want.map((w) => ({ n: w.n, heading: w.heading, summary: `About ${w.heading}.`, events: ["e"], people: [], themes: [], quotes: [] }));
});

describe("noteSections: headings read tolerantly", () => {
  it("SECTION:, bold, markdown headings, 'Section I:', numbered chapters", () => {
    const notes = [
      "SECTION: I",
      "Slights.",
      "**SECTION: II**",
      "Serena.",
      "## SECTION: III",
      "Shops.",
      "### Section IV: The Body",
      "Body. Chapter 3 is mentioned here but this line is not a heading because it is a long sentence of notes.",
      "Section V:",
      "Memory.",
      "**Chapter 6 - Situations**",
      "Videos.",
      "Part 7. Grief",
      "Grief.",
      "**PEOPLE:** you",
    ].join("\n");
    const got = noteSections(notes);
    expect(got.map((s) => s.heading)).toEqual(["I", "II", "III", "Section IV: The Body", "Section V", "Chapter 6 - Situations", "Part 7. Grief"]);
    expect(got[3].body).toMatch(/Chapter 3 is mentioned/);
    expect(got[6].body).toBe("Grief.");
  });
  it("STRUCTURE's own count", () => {
    expect(structureCount("STRUCTURE: Seven numbered sections of prose poems.")).toBe(7);
    expect(structureCount("**STRUCTURE:** 27 chapters in three parts")).toBe(27);
    expect(structureCount("STRUCTURE: Divided into parts.")).toBeNull();
  });
});

describe("planBatches: cut by section, never inside one", () => {
  it("at most 8 a batch and about 24,000 characters, and a huge section is whole in its own batch", () => {
    const big = { heading: "Big", body: "x".repeat(50000) };
    const small = (i: number) => ({ heading: `S${i}`, body: "y".repeat(5000) });
    const b = planBatches([small(1), small(2), small(3), small(4), small(5), big, ...Array.from({ length: 9 }, (_, i) => ({ heading: `T${i}`, body: "z" }))]);
    expect(b.map((x) => x.length)).toEqual([4, 1, 1, 8, 1]);
    expect(b[2][0].body).toHaveLength(50000);
  });
});

describe("the build: nothing silently dropped", () => {
  it("fewer sections than STRUCTURE says: research is asked once for the missing ones", async () => {
    let i = 0;
    research = () =>
      i++ === 0
        ? { stop_reason: "end_turn", content: [{ type: "text", text: notesWith("SECTION: I\nA.\nSECTION: II\nB.", "Three sections.") }] }
        : { stop_reason: "end_turn", content: [{ type: "text", text: "SECTION: III\nC." }] };
    const r = await buildGuide("make me a study guide for the book Book");
    expect(researchBodies).toHaveLength(2);
    expect(JSON.stringify(researchBodies[1].messages)).toMatch(/3 sections[\s\S]*only 2/);
    expect(r.ok && r.guide.sections.map((s) => s.heading)).toEqual(["I", "II", "III"]);
  });
  it("still fewer after the retry: visible [GAP] entries, never a silent drop", async () => {
    research = (_b, n) => (n === 0 ? { stop_reason: "end_turn", content: [{ type: "text", text: notesWith("SECTION: I\nA.\nSECTION: II\nB.", "Four sections.") }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "Nothing more found." }] });
    const r = await buildGuide("make me a study guide for the book Book");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.guide.sections).toHaveLength(4);
    expect(r.guide.sections.slice(2).every((s) => !!s.gap)).toBe(true);
    expect(r.text.match(/\[GAP: /g)?.length).toBeGreaterThanOrEqual(2);
  });
  it("no sections in the notes at all: retried once, then an honest failure (no single-call guess)", async () => {
    research = () => ({ stop_reason: "end_turn", content: [{ type: "text", text: `SUBJECT: Book.\nSTRUCTURE: Chapters.\n${"Lots of notes with no section blocks. ".repeat(20)}` }] });
    const r = await buildGuide("make me a study guide for the book Book");
    expect(researchBodies).toHaveLength(2);
    expect(sectionUsers).toHaveLength(0);
    expect(r).toMatchObject({ ok: false });
  });
  it("no section's notes are cut off, and at most 4 batches run at once", async () => {
    const blocks = Array.from({ length: 40 }, (_, i) => `SECTION: Chapter ${i + 1}\n${`Notes for chapter ${i + 1}. `.repeat(400)}END${i + 1}`).join("\n");
    research = once(notesWith(blocks, "Forty chapters."));
    const r = await buildGuide("make me a study guide for the book Book");
    expect(r.ok && r.guide.sections).toHaveLength(40);
    for (let i = 1; i <= 40; i++) expect(sectionUsers.some((u) => u.includes(`END${i}`)), `chapter ${i}`).toBe(true);
    expect(maxLive).toBeLessThanOrEqual(4);
    expect(maxLive).toBeGreaterThan(1);
  });
  it("more than 60 sections: the first 60, and a visible note", async () => {
    research = once(notesWith(Array.from({ length: 70 }, (_, i) => `SECTION: Chapter ${i + 1}\nC${i + 1}.`).join("\n"), "Seventy chapters."));
    const r = await buildGuide("make me a study guide for the book Book");
    expect(MAX_SECTIONS).toBe(60);
    expect(r.ok && r.guide.sections).toHaveLength(60);
    expect(r.ok && r.text).toMatch(/70 sections[\s\S]*first 60/);
  });
  it("duplicate headings (two parts each with a Chapter 1) don't collide", async () => {
    research = once(notesWith("SECTION: Chapter 1\nPart one opens.\nSECTION: Chapter 2\nP1C2.\nSECTION: Chapter 1\nPart two opens.", "Three chapters in two parts."));
    sectionsFor = (want) => want.map((w) => ({ n: w.n, heading: w.heading, summary: `Summary ${w.n}.`, events: ["e"], people: [], themes: [], quotes: [] }));
    const r = await buildGuide("make me a study guide for the book Book");
    expect(r.ok && r.guide.sections.map((s) => s.summary)).toEqual(["Summary 1.", "Summary 2.", "Summary 3."]);
  });
  it("notes still cut off at the token limit after 4 turns: the guide says so", async () => {
    research = () => ({ stop_reason: "max_tokens", content: [{ type: "text", text: notesWith("SECTION: I\nA.", "One section.") }] });
    const r = await buildGuide("make me a study guide for the book Book");
    expect(researchBodies).toHaveLength(4);
    expect(r.ok && r.text).toMatch(/research notes were cut off/i);
  });
});

describe("long verbatim runs and quotes", () => {
  const NOTES = "In the opening section the speaker recalls a classmate who copies her answers during a test and then says she smells good like a white person would";
  it("a run of more than 15 words copied from the notes is trimmed and marked", () => {
    const t = trimVerbatim(`Summary: ${NOTES}. Then more.`, NOTES);
    expect(t).toMatch(/\[trimmed\]/);
    expect(t.split(/\s+/).length).toBeLessThan(NOTES.split(/\s+/).length);
    expect(trimVerbatim("A short paraphrase of the opening section.", NOTES)).toBe("A short paraphrase of the opening section.");
  });
  it("cleanGuide trims summary, events, overview and flashcards", () => {
    const g = cleanGuide({ overview: NOTES, sections: [{ heading: "I", summary: NOTES, events: [NOTES], people: [], themes: [], quotes: [] }], flashcards: [{ q: "What happens?", a: NOTES }] }, [], true, NOTES);
    for (const x of [g.overview, g.sections[0].summary, g.sections[0].events[0], g.flashcards[0].a]) expect(x).toMatch(/\[trimmed\]/);
  });
  it("quote matching is word-bounded", () => {
    const q = (text: string) => ({ heading: "I", summary: "s", events: [], people: [], themes: [], quotes: [{ text, where: "I" }] });
    expect(cleanGuide({ sections: [q("he art of war")] }, [], true, "the heart of war").sections[0].quotes).toEqual([]);
    expect(cleanGuide({ sections: [q("heart of war")] }, [], true, "the heart of war").sections[0].quotes).toHaveLength(1);
  });
});
