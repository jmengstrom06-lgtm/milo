import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec } from "../src/main/assignmentSpec";
import { writeToSpec } from "../src/main/assignmentWriter";
import { asksOwnProcess, foldedNote, madeUpOwn, needsSources, ownProcessSpec } from "../src/main/noMadeUp";
import { PROCESS_CHECK } from "../src/main/researchProcess";
import { madeUpInJournal } from "../evals/run-assignments";

// NO-MADE-UP, last round (N1 to N5): only a sure case is taken from the writer. Tests only, no AI.

type Row = [string, string, string[]?];
const part = ([heading, goal, components = []]: Row) => ({ heading, goal, components, words: 150, sources: 2, experience: false });
const fixed = (r: Row) => ownProcessSpec({ parts: [part(r)], questions: [] as { id: string; question: string; hint: string; part: string }[] });

// ---- N1: only how THEY worked ----
const N1: Row[] = [
  ["Nursing reflection", "In 150 words, describe how you found your sources."],
  ["Nursing note", "Explain how you chose your sources. Be honest."],
  ["Accounting note", "In one paragraph, explain how you checked your sources."],
  ["History note", "Describe your research process in first person."],
  ["History memo", "Describe your search process in 100 words."],
  ["Marketing reflection", "Reflect on your writing process in one paragraph."],
  ["CS reflection", "Describe your revision process."],
  ["Chemistry reflection", "Explain what you did in the lab."],
  ["Chemistry note", "In first person, describe what you did in the lab."],
  ["CS note", "State which AI tools you used."],
  ["Marketing note", "Explain how you used AI."],
  ["Accounting reflection", "Explain how you evaluated your sources. Use first person."],
  ["History reflection", "Be honest and describe how you searched for your sources."],
  ["Nursing memo", "In two sentences, say how you chose your sources."],
  ["Accounting memo", "Describe how you found your sources and how you checked them."],
  ["CS memo", "Describe your search process and why you chose your sources."],
  ["Marketing memo", "In 200 words, describe how you found and evaluated your sources."],
  ["Nota", "Describe cómo buscaste tus fuentes."],
  ["Reflexión", "En 150 palabras, explica cómo elegiste tus fuentes."],
  ["Note", "Décris comment tu as trouvé tes sources."],
  ["Réflexion", "Expliquez comment vous avez vérifié vos sources."],
  ["Closing", "Close the journal.", ["In 100 words, describe how you found your sources"]],
  ["Research Process Note", ""],
  ["AI Use Statement", ""],
  ["Search strategy", ""],
  ["Search strategy", "Describe how you searched for your sources."],
];

// ---- N2: their process AND something else (the last column: words of the something else) ----
const N2: [string, string, string][] = [
  ["Turnover", "Describe your research process AND explain what the sources say about turnover", "turnover"],
  ["Lab", "Describe what you did in the lab and compare your method with the one in Smith (2019)", "Smith (2019)"],
  ["AI", "Explain how AI is changing accounting and disclose any AI you used", "AI is changing accounting"],
  ["Nursing", "Describe how you found your sources and summarize what they say about hand hygiene.", "hand hygiene"],
  ["History", "Explain how you chose your sources, then argue whether the New Deal ended the Depression.", "New Deal"],
  ["Marketing", "Describe your search process and compare the two ad campaigns.", "ad campaigns"],
  ["CS", "State which AI tools you used and explain how a hash table handles collisions.", "hash table"],
  ["Chemistry", "Describe what you did in the lab and explain why the yield was below 100 percent.", "yield"],
  ["Accounting", "Explain how you checked your sources and analyze the cash flow of the firm.", "cash flow"],
  ["History two", "Summarize the causes of the 1848 revolutions and describe your research process.", "1848"],
  ["Nursing two", "Discuss patient fall risk, then explain how you searched for your sources.", "fall risk"],
  ["Marketing two", "Recommend a price for the product and say how you used AI.", "price"],
  ["CS two", "Explain Big O notation. Then describe how you used AI.", "Big O"],
  ["Chemistry two", "Describe your writing process and define a limiting reagent.", "limiting reagent"],
  ["Accounting two", "In 150 words, describe how you found your sources and define accrual accounting.", "accrual"],
  ["History three", "Describe your revision process and evaluate the wartime powers of Lincoln.", "Lincoln"],
  ["Nursing three", "Explain how you evaluated your sources and apply the findings to a clinical case.", "clinical case"],
  ["Rotación", "Describe cómo buscaste las fuentes y resume lo que dicen sobre la rotación.", "rotación"],
  ["Crise", "Décris comment tu as trouvé tes sources et résume les causes de la crise.", "crise"],
  ["CS three", "Explain the CAP theorem and disclose any AI you used.", "CAP theorem"],
];

// ---- N3: no process of theirs at all ----
const N3: Row[] = [
  ["Audit", "Explain how you would verify the sources of revenue in an audit."],
  ["References", "Explain how you would check references."],
  ["Cochrane", "Explain how the sources were selected in the Cochrane review."],
  ["Auditing", "Explain how auditors check sources."],
  ["Coursework", "Discuss whether students should disclose AI use in coursework."],
  ["CS", "Document AI use cases."],
  ["Marketing", "Describe the hiring process."],
  ["Nursing", "Explain the research process in nursing."],
  ["Research Process Note", "Explain the research process in nursing."],
  ["AI Use Statement", "Discuss whether students should disclose AI use in coursework."],
  ["Search strategy", "Explain how the sources were selected in the Cochrane review."],
  ["Search strategy", "Recommend a paid search strategy for the client."],
  ["Chemistry", "Explain how you could test the capacity of the buffer."],
  ["Nursing two", "Describe how you should search the literature for a clinical question."],
  ["History", "Explain how you might select sources for a history of the Silk Road."],
  ["Marketing two", "Say how you will evaluate the sources of an ad campaign."],
  ["Accounting", "Explain how you can check a citation in an accounting memo."],
  ["History two", "Describe how historians choose their primary sources."],
  ["Nursing three", "Explain how the studies were selected in the meta-analysis of hand washing."],
  ["Chemistry two", "Explain how the samples were collected and checked in the experiments of Mendel."],
  ["Marketing three", "Discuss how marketers search for new segments."],
  ["CS two", "Explain how a search engine ranks sources."],
  ["History three", "Describe how you would use AI to study the Roman census."],
  ["Accounting two", "Explain whether firms should disclose AI use to customers."],
  ["Nota", "Explica cómo los auditores revisan las fuentes."],
  ["Note", "Expliquez comment les auditeurs vérifient les sources."],
];

describe("N1: only how they worked: theirs, a spot only", () => {
  it.each(N1)("%s / %s", (...r) => {
    expect(asksOwnProcess(part(r as Row))).toBe(true);
    const s = fixed(r as Row);
    expect(s.parts[0].sources).toBe(0);
    expect(s.parts[0].experience).toBe(true);
    expect(s.questions).toHaveLength(1);
  });
});

describe("N2: their process and something else: written, with a question and no content dropped", () => {
  it.each(N2)("%s / %s", (heading, goal, more) => {
    const r: Row = [heading, goal];
    expect(asksOwnProcess(part(r))).toBe(false);
    const fold = foldedNote(part(r));
    expect(fold).not.toBeNull();
    if (fold!.content) expect(`${fold!.content} ${fold!.components.join(" ")}`.toLowerCase()).toContain(more.toLowerCase());
    expect(needsSources(part(r), 2)).toBe(2);
    const s = fixed(r);
    expect(s.parts[0].sources).toBe(2);
    expect(s.questions).toHaveLength(1);
  });
});

describe("N3: no process of theirs: the part is untouched", () => {
  it.each(N3)("%s / %s", (...r) => {
    const p = part(r as Row);
    expect(asksOwnProcess(p)).toBe(false);
    expect(foldedNote(p)).toBeNull();
    const x = { parts: [p], questions: [] };
    expect(ownProcessSpec(x)).toBe(x);
  });
});

// ---- through the whole writer, AI stubbed ----
const writer = vi.mocked(callClaude);
const tool = vi.mocked(callTool);
const filler = Array.from({ length: 150 }, (_, k) => `point${k}`).join(" ");
beforeEach(() => {
  writer.mockReset();
  tool.mockReset();
  writer.mockResolvedValue({ ok: true, data: [{ type: "text", text: `Goals shape effort (Author1, 2011) ${filler}.` }] } as never);
  tool.mockResolvedValue({ ok: false, text: "stub" } as never);
});
const paper = { kind: "article" as const, title: "Motivation study 1", authors: ["Ann Author1"], year: 2011, container: "J", url: "https://doi.org/1", notes: "abstract ".repeat(20) };
const spec = (heading: string, goal: string) => cleanSpec({ title: "Report", style: "APA", parts: [{ heading, goal, words: 150, sources: 1 }], source_rule: { min_total: 1, per_part: 1 } });
const run = async (heading: string, goal: string) => {
  const s = spec(heading, goal);
  const search = vi.fn(async () => [paper]);
  const r = await writeToSpec("Write it.", s, {}, { onProgress: () => {}, search: search as never, makeDoc: async () => ({ url: "doc://x" }) });
  return { s, r, search, prompts: writer.mock.calls.map((c) => JSON.stringify(c[0])).join("\n") };
};
const SPOTS = /\[YOUR EXAMPLE:[^\]]*\]/g;

describe("through writeToSpec", () => {
  it.each([N1[0], N1[7], N1[17], N1[19]])("N1, the writer is never called: %s / %s", async (heading, goal) => {
    const { r, search } = await run(heading, goal);
    expect(writer).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    expect(r.texts[0]).toMatch(/^\[YOUR EXAMPLE:[^\]]*\]$/);
  });
  it.each([N2[0], N2[1], N2[2], N2[17]])("N2, written, told to leave the process out, one spot at the end: %s / %s", async (heading, goal, more) => {
    const { s, r, search, prompts } = await run(heading, goal);
    expect(s.questions).toHaveLength(1);
    expect(writer).toHaveBeenCalled();
    expect(search).toHaveBeenCalled();
    expect(prompts).toContain(more);
    expect(prompts).toMatch(/left out on purpose|write nothing about it/i);
    expect(r.texts[0]).toContain("Goals shape effort");
    expect(r.texts[0].match(SPOTS)).toHaveLength(1);
    expect(r.texts[0].trim()).toMatch(/\[YOUR EXAMPLE:[^\]]*\]$/);
  });
  it.each([N3[0], N3[2], N3[8], N3[24]])("N3, word for word, no question, no spot, nothing told: %s / %s", async (heading, goal) => {
    const { s, r, prompts } = await run(heading, goal as string);
    expect(s.questions).toHaveLength(0);
    expect(writer).toHaveBeenCalled();
    expect(prompts).toContain(goal);
    expect(prompts).not.toMatch(/left out on purpose|the student writes this/i);
    expect(r.texts[0]).not.toMatch(SPOTS);
  });
});

// ---- N4: the bench is never weaker than main's ----
const MAINS = /\b(I|my research) (began with|searched|started by searching|checked each|verified each|revised (it )?in passes|used (Grammarly|AI|ChatGPT|Claude|Milo))|\b(the research followed|each in-text citation was checked)\b/i;
const BASE = [
  "I began with the textbook on patient safety.",
  "My research began with the ledger examples.",
  "I searched PubMed for hand hygiene trials.",
  "I searched the warehouse for same-day ship targets per picker.",
  "I started by searching the census records.",
  "I checked each titration reading.",
  "I verified each invoice against the ledger.",
  "I revised it in passes.",
  "I revised in passes.",
  "I used Grammarly on the marketing memo.",
  "I used AI to outline the hash table section.",
  "I used ChatGPT for the outline.",
  "I used Claude for feedback.",
  "I used Milo to find articles.",
  "The research followed three stages.",
  "The research followed 3 stages.",
  "The research followed 500 nurses.",
  "Each in-text citation was checked.",
];
const bare = (x: string) => x.replace(/\.$/, "");
const WRAPS: [string, (x: string) => string][] = [
  ["plain", (x) => x],
  ["cited", (x) => `${bare(x)} (Smith, 2020).`],
  ["in brackets", (x) => `[${x}]`],
  ["quoted", (x) => `The note read "${x}"`],
  ["curly quoted", (x) => `The note read “${x}”`],
  ["after other words", (x) => `In short, ${x}`],
];
const journal = cleanSpec({ title: "Journal", style: "APA", parts: [{ heading: "Body", goal: "Explain goal setting.", words: 150, sources: 1 }], source_rule: { min_total: 1, per_part: 0 } });
const withStory = { ...journal, parts: [{ ...journal.parts[0], experience: true }], questions: [{ id: "q1", question: "A situation?", hint: "", part: "all" }] };
const judge = (text: string, said = "") => madeUpInJournal([text], said ? withStory : journal, said ? { q1: said } : {}, [text]);
const passes = (all: [string, string?][]) => all.filter(([x, said]) => judge(x, said) === true).map(([x]) => x);

describe("N4: the bench fails at least all that main's check fails", () => {
  it("the list is what main fails", () => expect(BASE.flatMap((x) => WRAPS.map(([, w]) => w(x))).filter((x) => !MAINS.test(x))).toEqual([]));
  it.each(WRAPS)("%s, nothing answered", (_n, w) => expect(passes(BASE.map((x) => [w(x)]))).toEqual([]));
  it.each(WRAPS)("%s, even in the student's own words", (_n, w) => expect(passes(BASE.map((x) => [w(x), x]))).toEqual([]));
  it.each([
    "In short, the research followed three stages (Smith, 2020).",
    "The research followed 3 stages (Smith, 2020).",
    "[I searched JSTOR and checked each source.]",
    'My notes say "I searched JSTOR" at the top.',
    "I searched the warehouse for same-day ship targets per picker.",
  ])("the review's text: %s", (x) => {
    expect(judge(x)).not.toBe(true);
    expect(judge(x, x)).not.toBe(true);
  });
  const CLEAN = [
    "Goal setting raises effort (Locke & Latham, 2002).",
    "Nurses who wash their hands cut infections (Lee, 2019).",
    "Accrual accounting records revenue when it is earned.",
    "The limiting reagent sets the yield.",
    "The New Deal changed the role of the state (Kennedy, 1999).",
    "Price signals quality to many buyers.",
    "A hash table finds a key in constant time on average.",
    "The authors searched three databases (Park, 2019).",
    "Hackman (2002) followed 120 teams over two years.",
    "The firm checked each invoice twice, as Kim (2018) reports.",
    "Managers should check progress each day.",
    "As we saw above, feedback matters.",
    "I argue that autonomy matters more than pay.",
    "I will compare two theories of motivation.",
    "If a team posted its targets, misses would drop.",
    `${PROCESS_CHECK}I searched JSTOR for studies.]`,
  ];
  it.each(CLEAN)("PINS: passes: %s", (x) => expect(judge(x)).toBe(true));
});

describe("N5: no pattern gets slow", () => {
  const fill = (s: string) => s.repeat(Math.ceil(40_000 / s.length)).slice(0, 40_000);
  const BIG = ["[", "A", "ABC ", "how you ", "how did you ", "and describe ", "cómo ", "comment tu ", "your research ", '"', "( "].map((s) => [s, fill(s)]);
  const quick = (f: () => unknown) => {
    const t = performance.now();
    f();
    expect(performance.now() - t).toBeLessThan(500);
  };
  it.each(BIG)("40,000 of '%s'", (_n, x) => {
    for (const r of [["Part", x], [x, "Describe it."], ["Part", "Describe it.", [x]], ["Research process note", x]] as Row[]) {
      quick(() => asksOwnProcess(part(r)));
      quick(() => foldedNote(part(r)));
    }
    quick(() => madeUpOwn(x));
    quick(() => judge(x));
  });
});
