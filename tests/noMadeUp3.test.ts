import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec, type Answers } from "../src/main/assignmentSpec";
import { writeToSpec } from "../src/main/assignmentWriter";
import { asksOwnProcess, foldedNote, madeUpOwn, ownProcessSpec } from "../src/main/noMadeUp";
import { madeUpInJournal } from "../evals/run-assignments";

// NO-MADE-UP round 3: what the review of 658af3f found, by its exact inputs, and the same class of thing.
const p = (heading: string, goal: string, components: string[] = []) => ({ heading, goal, components });

describe("content is never taken for the student's process", () => {
  it.each([
    p("Conclusion", "Conclude the paper and briefly describe how you found your sources."),
    p("Summary of the Locke article", "Write a summary and add a note on your research process."),
    p("SWOT", "Provide an analysis and explain how you found your sources."),
    p("Topic", "Give an overview, then describe your search strategy."),
    p("Intro", "Begin the paper and explain how you selected your sources."),
    p("Intro", "Open the essay, then explain how you selected your sources."),
    p("Reflection", "Write a reflection and explain how you found your sources."),
    p("Ending", "End the paper and describe how you found your sources."),
    p("Sources", "Include a list and explain how you checked your sources."),
    p("AI Disclosure", "Analyze how companies disclose AI use to customers."),
    p("AI Disclosure", "Explain how companies disclose AI use to customers."),
    p("Mi proceso de investigación", "Describe cómo buscaste las fuentes y resume los argumentos principales de cada una."),
    p("Mon processus de recherche", "Décris tes recherches et résume les arguments principaux."),
  ])("the writer still gets it: $heading / $goal", (x) => {
    expect(asksOwnProcess(x)).toBe(false);
    expect(foldedNote(x) ?? "ordinary").toBeTruthy();
  });
  it.each([
    p("Closing", "Close the journal with a short note on your research process."),
    p("Closing", "Close the journal.", ["Note how you found and checked your sources"]),
    p("AI Disclosure", "Disclose any AI tools you used and how."),
    p("AI Disclosure", ""),
    p("Proceso de investigación", ""),
    p("Processus de recherche", ""),
    p("Mi proceso de investigación", "Describe cómo buscaste las fuentes."),
  ])("still theirs: $heading / $goal", (x) => expect(asksOwnProcess(x)).toBe(true));
  it("list and check: the checking is a note", () => expect(foldedNote(p("Sources", "List your sources and explain how you checked them."))?.note).toMatch(/checked them/));
});

const filler = (n: number) => Array.from({ length: n }, (_, k) => `point${k}`).join(" ");
const writer = vi.mocked(callClaude);
const tool = vi.mocked(callTool);
beforeEach(() => {
  writer.mockReset();
  tool.mockReset();
  writer.mockResolvedValue({ ok: true, data: [{ type: "text", text: `Goals shape effort (Author1, 2011) ${filler(150)}.` }] } as never);
  tool.mockResolvedValue({ ok: false, text: "stub" } as never);
});
const paper = { kind: "article" as const, title: "Motivation study 1", authors: ["Ann Author1"], year: 2011, container: "J", url: "https://doi.org/1", notes: "abstract ".repeat(20) };
const spec = (goal = "A short note on your research process.", questions: unknown[] = []) =>
  cleanSpec({ title: "Journal", style: "APA", parts: [{ heading: "Body", goal: "Explain goal setting.", words: 150, sources: 1 }, { heading: "Body two", goal: "Explain feedback.", words: 150, sources: 0 }, { heading: "Research process note", goal, words: 150, sources: 0 }], questions, source_rule: { min_total: 1, per_part: 0 } });
const run = (s = spec(), a: Answers = {}) => writeToSpec("Write it.", s, a, { onProgress: () => {}, search: (async () => [paper]) as never, makeDoc: async () => ({ url: "doc://x" }) });

describe("the finished paper", () => {
  it("a part left for the student doesn't make it unfinished: the target is Milo's words", async () => {
    const s = spec();
    const r = await run(s);
    expect(r.target).toBe(s.totalWords - 150);
    expect(r.words).toBeGreaterThanOrEqual(r.target * 0.9);
  });
  it("a study named in what the part asks for is no citation of the paper", async () => {
    const r = await run(spec("A short note on your research process, as Locke and Latham (2002) and Smith (2019) describe it."));
    expect(r.unknownCites).toBe(0);
    expect(r.texts[2]).toMatch(/^\[YOUR EXAMPLE:[^\]]*\]$/);
  });
  it("the spot names each search once", async () => {
    const t = (await run()).texts[2];
    const names = [...t.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(names.length);
  });
  it("a question the model labeled by the part's number is that part's question", async () => {
    const s = spec(undefined, [{ id: "q1", question: "How did you find your sources?", hint: "", part: "Part 3" }]);
    expect(s.questions).toHaveLength(1);
    await run(s, { q1: "I used Google Scholar." });
    expect(JSON.stringify(writer.mock.calls)).toContain("I used Google Scholar.");
  });
  it("a spec nothing changes stays the same object", () => {
    const x = { parts: [{ ...p("Topic", "Explain it."), words: 1, sources: 0, experience: false }], questions: [] };
    expect(ownProcessSpec(x)).toBe(x);
  });
});

describe("sentences", () => {
  it.each(["Mi búsqueda comenzó en JSTOR.", "Encontramos cinco fuentes.", "Mes recherches ont commencé dans JSTOR.", "This paper was revised twice after peer feedback."])("marked: %s", (x) => expect(madeUpOwn(x)).toEqual([x]));
  it("a study's subjects aren't stages of a process", () => expect(madeUpOwn("The research followed 500 nurses for a decade.")).toEqual([]));
  it("the bench still fails main's line with a citation behind it", () => {
    const s = spec();
    expect(madeUpInJournal(["The research followed three stages (Smith, 2020)."], s, {}, [])).not.toBe(true);
  });
});
