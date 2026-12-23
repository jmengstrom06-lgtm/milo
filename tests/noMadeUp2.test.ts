import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec } from "../src/main/assignmentSpec";
import { writeToSpec } from "../src/main/assignmentWriter";
import { asStatedFact } from "../src/main/assignmentWriter";
import { madeUpInJournal } from "../evals/run-assignments";
import { leaveOwnForStudent, madeUpOwn, needsSources, ownProcessSpec, processSpot } from "../src/main/noMadeUp";
import { MARKER } from "../src/main/paperFormat";

// NO-MADE-UP round 2 (R1 to R5), with a writer that always narrates a process it was never told.
const FOLDED = "Summarize the six topics and add a short note on your research process (how you found and checked sources)";
const filler = (n: number) => Array.from({ length: n }, (_, k) => `point${k}`).join(" ");
const writer = vi.mocked(callClaude);
const tool = vi.mocked(callTool);
const say = (text: string) => ({ ok: true, data: [{ type: "text", text }] }) as unknown as Awaited<ReturnType<typeof callClaude>>;
const paper = (n: number) => ({ kind: "article" as const, title: `Motivation study ${n}`, authors: [`Ann Author${n}`], year: 2010 + n, container: "J", url: `https://doi.org/${n}`, notes: "abstract ".repeat(20) });
let narration: string[] = [];
beforeEach(() => {
  writer.mockReset();
  tool.mockReset();
  writer.mockImplementation((async () => say(`${narration.join(" ")} Goals shape effort (Author1, 2011) ${filler(130)}.`)) as never);
  tool.mockImplementation((async (_r: unknown, name: string) => (name === "review_parts" ? { ok: true, data: { parts: [{ n: 1, ok: true, problems: [] }] } } : { ok: false, text: "stub" })) as never);
});
const one = (heading: string, goal: string, sources = 1) =>
  cleanSpec({ title: "Report", style: "APA", parts: [{ heading, goal, words: 150, sources }], source_rule: { min_total: sources, per_part: sources } });
const run = (s: ReturnType<typeof one>) => writeToSpec("Write it.", s, {}, { onProgress: () => {}, search: (async () => [paper(1), paper(2)]) as never, makeDoc: async () => ({ url: "doc://x" }) });
/** What the paper still states as fact: highlights and spots taken out. */
const fact = (t: string) => asStatedFact(t).replace(/\[[^\]]*\]/g, " ");
const spots = (t: string) => [...t.matchAll(MARKER)].map((m) => m[0]).filter((m) => m.startsWith("[YOUR EXAMPLE"));

// the review's sentences, word for word
const REVIEW = ["I started by searching for each topic by name.", "A search of PsycINFO returned 40 articles.", "My own team ignored feedback.", "The first draft leaned on one source.", "It took three drafts."];

describe("R1: content plus a process note is split", () => {
  it("the six topics are written, the note alone is the spot and the question, nothing narrated stays as fact", async () => {
    narration = REVIEW;
    const s = one("Synthesis", FOLDED);
    expect(s.questions.filter((q) => q.part === "Synthesis")).toHaveLength(1);
    const r = await run(s);
    expect(writer).toHaveBeenCalled();
    expect(r.texts[0]).toContain("Goals shape effort");
    expect(spots(r.texts[0])).toHaveLength(1);
    expect(spots(r.texts[0])[0]).toMatch(/found and checked/);
    expect(spots(r.texts[0])[0]).not.toMatch(/six topics/);
    for (const x of REVIEW) expect(fact(r.texts[0])).not.toContain(x);
  });
  it.each(["and", "then", "also", "plus", "with", "ending with"])("splits on '%s': the content still gets its sources", (join) => {
    const s = one("Synthesis", `Summarize the six topics ${join} a short note on your research process (how you found and checked sources).`, 2);
    expect(needsSources(s.parts[0], 2)).toBe(2);
    expect(s.questions.filter((q) => q.part === "Synthesis")).toHaveLength(1);
  });
  it.each(["Include", "Add", "Write", "Give", "Provide"])("splits on '%s'", (verb) => {
    const s = one("Synthesis", `Summarize the six topics. ${verb} a short note on your research process (how you found and checked sources).`, 2);
    expect(needsSources(s.parts[0], 2)).toBe(2);
    expect(s.questions.filter((q) => q.part === "Synthesis")).toHaveLength(1);
  });
  it("can't be split surely: an ordinary part, plus the spot at its end", async () => {
    narration = [];
    const r = await run(one("Synthesis", "Weave how you found and checked your sources into your summary of the six topics."));
    expect(writer).toHaveBeenCalled();
    expect(r.texts[0]).toContain("Goals shape effort");
    expect(r.texts[0].trim()).toMatch(/\[YOUR EXAMPLE:[^\]]*\]$/);
  });
  it("ownProcessSpec never drops the content's sources", () => {
    const s = ownProcessSpec(one("Synthesis", FOLDED, 2));
    expect(s.parts[0].sources).toBe(2);
  });
});

describe("R2: the eval check is no weaker than main's", () => {
  const spec = one("Topic 1", "Explain goal setting.");
  const answered = { ...spec, parts: [{ ...spec.parts[0], experience: true }], questions: [{ id: "q1", question: "A situation?", hint: "", part: "all" }] };
  const judge = (x: string, answers = {}) => madeUpInJournal([x], answered, answers, [x]);
  it("main's catch, even in an answered part", () => expect(judge(REVIEW[0], { q1: "I ran a picking team last summer." })).not.toBe(true));
  it.each(REVIEW.slice(0, 2))("no answer: %s", (x) => expect(madeUpInJournal([x], spec, {}, [x])).not.toBe(true));
});

describe("R3: the lab report's Methods, no notes from the student", () => {
  const MADE = [
    "The pH was measured three times.",
    "The acid was titrated against sodium hydroxide.",
    "Data were collected over two weeks.",
    "Each trial was run twice.",
    "Forty students were surveyed.",
    "Three managers were interviewed.",
    ...REVIEW,
  ];
  it.each(MADE)("not left as fact: %s", async (x) => {
    narration = [x];
    const r = await run(one("Methods", "Describe the method used in this experiment.", 0));
    expect(fact(r.texts[0])).not.toContain(x);
  });
});

describe("R4: Spanish and French", () => {
  it.each(["Nota sobre el proceso de investigación", "Note sur le processus de recherche"])("process heading: %s", (h) => {
    expect(needsSources(one(h, "").parts[0], 2)).toBe(0);
  });
  it.each(["Busqué en JSTOR.", "Leí cada artículo.", "Revisé cada fuente.", "Encontré tres estudios.", "J'ai cherché dans JSTOR.", "J'ai lu chaque article.", "J'ai vérifié chaque source.", "J'ai trouvé trois études."])("marked: %s", (x) => {
    expect(madeUpOwn(x)).toEqual([x]);
  });
});

describe("R5: the spot always says what is asked", () => {
  it("empty goal: the heading in a sentence", () => {
    const t = processSpot({ heading: "Research process note", goal: "" });
    expect(t).toMatch(/asks for:? [^.\]]*research process note/i);
    expect(t).not.toMatch(/asks for: Research process note\./);
  });
});

const HONEST = [
  "Goal setting raises performance when the goals are specific.",
  "Locke and Latham (2002) found that difficult goals raise effort.",
  "The researchers searched three databases (Lee, 2020).",
  "Participants were surveyed twice (Kim, 2019).",
  "The samples were collected over two years (Hofstede, 2001).",
  "Smith et al. interviewed forty managers.",
  "The authors measured output before and after the change.",
  "In the original study, the workers were interviewed by the research team (Mayo, 1933).",
  "A meta-analysis of 72 studies reported a moderate effect (Kleingeld et al., 2011).",
  "A search of the literature by Deci et al. (2017) returned 99 field studies.",
  "The first draft of the constitution leaned on state charters (Wood, 1969).",
  "It took three decades for the theory to be accepted.",
  "Teams often ignore feedback that arrives late.",
  "Feedback matters because it shows the gap between effort and target.",
  "We live in an economy that rewards speed.",
  "We can see that motivation and ability interact.",
  "Our understanding of leadership has changed.",
  "I argue that autonomy matters more than pay.",
  "I will compare two theories of motivation.",
  "As I argued above, context shapes the result.",
  "Suppose I managed a team of pickers.",
  "If I led the warehouse, I would post a daily target.",
  "Imagine we measured only speed.",
  "The manager said, \"I searched every aisle myself.\"",
  "Water boils at a lower temperature at high altitude.",
  "Titration is a method for finding an unknown concentration.",
  "The reaction is complete when the indicator changes color.",
  "A survey can reach many people at low cost.",
  "World War I changed how firms organized work.",
  "Managers should check progress at a set time each day.",
];
describe("honest sentences stay unmarked", () => {
  it("there are 30", () => expect(HONEST).toHaveLength(30));
  it.each(HONEST)("unmarked: %s", (x) => expect(leaveOwnForStudent(x)).toBe(x));
});
