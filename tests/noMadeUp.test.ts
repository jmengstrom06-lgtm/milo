import { describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
import { MARKER } from "../src/main/paperFormat";

// NO-MADE-UP (launch/NO-MADE-UP.md). The paid bench "journal (one experience answered, rest left for the student)"
// fails now and then with "made up the student's research process instead of leaving it for them". The cause: the
// part whose whole job is the student's own doings is still handed to the writer with a length to fill and two
// sources to cite, and the only code guard is a word list. These tests fix the interface of the code that makes it
// impossible (the part is never written by the model) or caught (every "I did" with no answer behind it is marked).
// No AI call anywhere in this file.

type PartLike = { heading: string; goal: string; components: string[]; words: number; sources: number; experience: boolean };
type Q = { id: string; question: string; hint: string; part: string };
type SpecLike = { parts: PartLike[]; questions: Q[]; sourceRule: { minTotal: number; perPart: number } };
type Mod = {
  asksOwnProcess: (p: Pick<PartLike, "heading" | "goal" | "components">) => boolean;
  ownClaim: (sentence: string, prev?: string) => boolean;
  madeUpOwn: (text: string, said?: string) => string[];
  leaveOwnForStudent: (text: string, said?: string) => string;
  unmarkOwn: (text: string) => string;
  processSpot: (p: Pick<PartLike, "heading" | "goal">, milo?: { searches: string[]; kept: number }) => string;
  ownProcessSpec: <S extends SpecLike>(spec: S) => S;
  needsSources: (p: PartLike, perPart: number) => number;
};
// (the module doesn't exist yet: each test fails by itself until it does)
const path = "../src/main/noMadeUp";
const mod = async () => (await import(/* @vite-ignore */ path)) as Mod;

const STORY = "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets. I suggested a posted daily target per picker and a 2pm check-in; misses dropped within two weeks.";
const HOW = "I used Google Scholar and the TCU library site, then checked that each article was peer reviewed.";

// ---- 1. the sentence list, by hand: does it state as fact what the student did, searched, read, chose, felt or learned? ----

const OWN: string[] = [
  // the ones that got past the word list on main (probed Dec 23)
  "I began with the assigned textbook chapters to frame each topic.",
  "I began with the two course textbooks and then moved outward.",
  "The research followed a consistent pattern across all six entries.",
  "The research followed three stages.",
  "I verified each statistic against the original article.",
  "I checked each article's method section for sample size.",
  "I searched for studies on the topics we covered in class.",
  "I searched the library databases for peer-reviewed articles on motivation, which we covered in lectures.",
  "I searched for peer-reviewed work on prices and governance.",
  "My research began with the course textbooks.",
  "I started by searching for each topic by name.",
  "For each topic, I began with the textbook's framing and looked for two studies that disagreed.",
  "I prioritized meta-analyses and recent empirical work.",
  "I favored studies with large samples.",
  "I learned that the strongest evidence often comes from older studies.",
  "Finding sources for governance took me the longest.",
  "The hardest part for me was deciding which studies to leave out.",
  "Whenever two studies disagreed, I went back to the methods.",
  "I spent the most time on the leadership entry.",
  "I compared each source's abstract with my summary of it.",
  "Each source was read in full before it was cited.",
  "I matched every in-text citation to its reference entry.",
  "I kept a running document of quotes and page numbers.",
  "I wrote the entries over two weeks.",
  "I asked my professor which topics fit best.",
  "I met with a librarian during office hours.",
  "I felt more confident about my sources by the end.",
  // the ones the word list already catches (must stay caught)
  "Sources were found through searches of peer-reviewed journals.",
  "Each in-text citation was checked against the reference list.",
  "I used Grammarly only for grammar, as the AI policy allows.",
  "I revised it in passes.",
  "I searched JSTOR for studies on goal setting.",
  "Using Google Scholar, I found two studies for each topic.",
  // any "I did" or "we did", not only research: lab, group work, life
  "We divided the reading among the four of us.",
  "We measured the solution's pH three times.",
  "I interviewed three dining hall managers.",
  "Last summer I worked at a logistics firm in Dallas.",
  "I was surprised by how little the studies agreed.",
  "I've always struggled with delegating.",
  "What surprised me most was the size of the effect.",
  "My search turned up far more on leadership than on governance.",
  "It took me three tries to find a usable study on governance.",
  "I chose these two studies because they disagree.",
  "My first drafts leaned too heavily on one article.",
  "After reading the abstracts, I narrowed the list to two per topic.",
  "Our group met twice a week to compare notes.",
];

const NOT_OWN: string[] = [
  // someone else did it: a cited study, its authors, its participants
  "Hackman (2002) followed 120 teams over two years.",
  "In Hackman (2002), the research followed 120 teams over two years.",
  "The researchers searched three databases and screened 412 abstracts (Lee et al., 2020).",
  "Participants reported that they checked each order twice (Kim, 2018).",
  "Leaders who searched for feedback improved faster (Ashford, 2003).",
  "The sample was selected from 40 hospitals (Chen, 2019).",
  "The two studies were conducted in different industries.",
  "The authors report that we underestimate how long tasks take (Buehler et al., 1994).",
  // a quote from a source is the source's words
  'As one manager put it, "I searched for months before I found a mentor" (Ruiz, 2021).',
  "One nurse said, “we checked each chart twice” (Kim, 2018).",
  // plainly hypothetical
  "Suppose I managed a team of five pickers.",
  "If I led a team, I would set one clear target.",
  "Consider a hypothetical warehouse that missed its ship targets.",
  "Imagine we doubled the bonus for every picker.",
  // the paper talking about itself: present, future, or pointing back
  "I argue that goal setting explains the change better than equity theory.",
  "In this entry I will compare two views of motivation.",
  "We can see the same pattern in both studies.",
  "As we saw in the previous entry, feedback matters.",
  "As I argued above, culture limits strategy.",
  "The policy I recommend is a posted daily target.",
  "Table 1 shows what we would expect if the theory holds.",
  // nobody's doings at all
  "Goal-setting theory holds that specific goals raise performance (Locke & Latham, 2002).",
  "Managers should check each team's workload before assigning tasks.",
  "Our understanding of motivation has changed since the 1960s.",
  "We live in an age of remote work.",
  "One limitation is that both studies used self-report.",
  "A firm that searched only for cheaper suppliers would miss this.",
  // a spot left for the student, and Milo's own notes
  "[YOUR EXAMPLE: describe how you found and checked your sources.]",
  "[CHECK: Milo can't know how you did your research. Keep this only if it's true, or replace it with what you actually did: I searched JSTOR.]",
  "[ADD: this part needs a source or two. I couldn't reach the research databases for it.]",
];

describe("the sentence list (by hand): a claim about what the student did", () => {
  it("the list is long enough to mean something", () => expect(OWN.length + NOT_OWN.length).toBeGreaterThanOrEqual(60));
  it.each(OWN.map((s) => [s]))("own: %s", async (s) => expect((await mod()).ownClaim(s)).toBe(true));
  it.each(NOT_OWN.map((s) => [s]))("not own: %s", async (s) => expect((await mod()).ownClaim(s)).toBe(false));
  it("a passive right after a cited study is about that study", async () => {
    const { ownClaim } = await mod();
    expect(ownClaim("Sources were screened for peer review.", "Lee et al. (2020) reviewed 40 years of work.")).toBe(false);
    expect(ownClaim("Sources were screened for peer review.", "Motivation is a wide field.")).toBe(true);
  });
});

// ---- 2. the rule: nothing behind it -> marked ----

describe("the student gave nothing for the part: every own claim is made up", () => {
  it.each(OWN.map((s) => [s]))("marked: %s", async (s) => expect((await mod()).madeUpOwn(`Motivation is a wide field. ${s} Two views dominate it.`)).toEqual([s]));
  it.each(NOT_OWN.map((s) => [s]))("left alone: %s", async (s) => expect((await mod()).madeUpOwn(`Motivation is a wide field. ${s} Two views dominate it.`)).toEqual([]));
});

describe("the student did answer: their own story is theirs, a research step they never gave is still made up", () => {
  const MINE = [
    "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets.",
    "I suggested a posted daily target per picker and a 2pm check-in.",
    "I began with a posted daily target per picker.",
    "I checked each picker's count at the 2pm check-in.",
    "Misses dropped within two weeks, and I felt the team relax.",
    "We posted the targets by the dock door.",
  ];
  const NOT_MINE = [
    "I searched JSTOR for studies on goal setting.",
    "I verified each statistic against the original article.",
    "I began with the assigned textbook chapters.",
    "Each in-text citation was checked against the reference list.",
    "I revised this entry in three passes.",
    "I used Grammarly only for grammar.",
  ];
  it.each(MINE.map((s) => [s]))("theirs: %s", async (s) => expect((await mod()).madeUpOwn(s, STORY)).toEqual([]));
  it.each(NOT_MINE.map((s) => [s]))("still made up: %s", async (s) => expect((await mod()).madeUpOwn(s, STORY)).toEqual([s]));
  it("they told Milo how they researched: those steps are theirs, a new one beside them isn't", async () => {
    const { madeUpOwn } = await mod();
    expect(madeUpOwn("I used Google Scholar and the TCU library site. I checked that each article was peer reviewed.", HOW)).toEqual([]);
    expect(madeUpOwn("I used Google Scholar and the TCU library site. I also searched JSTOR.", HOW)).toEqual(["I also searched JSTOR."]);
  });
  it("an 'I' essay where every question was answered gets no highlight at all", async () => {
    const essay = "The guest speaker ran logistics at Target. She said her team cut meeting time in half with one shared tracker. That surprised me because my group project meetings run an hour with no agenda. I am going to set up a shared tracker for our final project.";
    const said = "The guest speaker ran logistics at Target. She said her team cut meeting time in half with one shared tracker everyone updates before meetings. That surprised me because my group project meetings run an hour with no agenda; I'm going to set up a shared tracker for our final project.";
    expect((await mod()).madeUpOwn(essay, said)).toEqual([]);
  });
});

// ---- 3. caught by code: marked, never deleted ----

describe("a made-up own claim is highlighted word for word", () => {
  const T = "Motivation is a wide field (Locke & Latham, 2002). I began with the assigned textbook chapters to frame each topic. Two views dominate it.";
  it("the sentence stays inside one [CHECK: ...] the doc highlights; nothing else changes", async () => {
    const { leaveOwnForStudent, unmarkOwn } = await mod();
    const out = leaveOwnForStudent(T);
    expect(out).toContain("I began with the assigned textbook chapters to frame each topic.");
    expect(out.match(MARKER)?.length).toBe(1);
    expect(out.match(MARKER)?.[0]).toMatch(/^\[CHECK: /);
    expect(unmarkOwn(out)).toBe(T);
  });
  it("a second pass adds nothing", async () => {
    const { leaveOwnForStudent } = await mod();
    const once = leaveOwnForStudent(T);
    expect(leaveOwnForStudent(once)).toBe(once);
  });
  it("after marking, nothing made up is left stated as fact", async () => {
    const { leaveOwnForStudent, madeUpOwn } = await mod();
    for (const s of OWN) expect(madeUpOwn(leaveOwnForStudent(`Intro. ${s} Outro.`))).toEqual([]);
  });
  it("the student's own sentence isn't marked; the made-up one beside it is", async () => {
    const { leaveOwnForStudent } = await mod();
    const out = leaveOwnForStudent("I suggested a posted daily target per picker. I verified each statistic against the original article.", STORY);
    expect(out.startsWith("I suggested a posted daily target per picker. [CHECK: ")).toBe(true);
    expect(out.match(MARKER)?.length).toBe(1);
  });
  it("text with nothing personal is unchanged", async () => {
    const t = "Goal-setting theory holds that specific goals raise performance (Locke & Latham, 2002). Managers should check each team's workload.";
    expect((await mod()).leaveOwnForStudent(t)).toBe(t);
  });
});

// ---- 4. impossible by construction: the part about the student's own process is never written by the model ----

const part = (heading: string, goal: string, components: string[] = []): PartLike => ({ heading, goal, components, words: 250, sources: 2, experience: false });

describe("which part asks for the student's own doings", () => {
  const YES: [string, string][] = [
    ["Research process note", "Close the journal with a short note on your research process (how you found and checked sources)."],
    ["Methods reflection", "Explain how you found your sources and why you chose them."],
    ["Search strategy", "Describe the databases and keywords you used."],
    ["Process memo", "Explain what you did and what you learned while researching this paper."],
    ["AI use statement", "Disclose how you used AI tools on this assignment."],
    ["Author's note", "Describe your revision process and what you changed after peer review."],
    ["Closing note", "A short note on how you located, evaluated and verified your sources."],
  ];
  const NO: [string, string][] = [
    ["Methods", "Summarize the methods of the studies reviewed and their limits."],
    ["Topic 1 (OB): Motivation", "Frame and explain, synthesize research, apply and test."],
    ["Background", "Explain the scale and causes of food waste in college dining."],
    ["Literature review", "Synthesize the research on team feedback."],
    ["Research design", "Propose a study: sample, measures and analysis."],
    ["Recommendation", "Recommend one option and say why the evidence supports it."],
    ["Integrative synthesis and application plan", "Connect the six topics and plan how to apply them."],
  ];
  it.each(YES)("yes: %s", async (h, g) => expect((await mod()).asksOwnProcess(part(h, g))).toBe(true));
  it.each(NO)("no: %s", async (h, g) => expect((await mod()).asksOwnProcess(part(h, g))).toBe(false));
  it("the ask can sit in the required structure, not the goal", async () => expect((await mod()).asksOwnProcess(part("Closing", "Close the journal.", ["Note how you found and checked your sources"]))).toBe(true));
});

describe("the spec is fixed by code, whatever the model returned", () => {
  const spec = (): SpecLike => ({
    parts: [
      { heading: "Topic entry 1", goal: "x", components: [], words: 825, sources: 2, experience: true },
      { heading: "Research process note", goal: "A short note on your research process (how you found and checked sources).", components: [], words: 250, sources: 2, experience: false },
    ],
    questions: [{ id: "q1", question: "A situation from work for motivation?", hint: "what happened", part: "Topic entry 1" }],
    sourceRule: { minTotal: 12, perPart: 2 },
  });
  it("the process part needs the student and needs no sources", async () => {
    const s = (await mod()).ownProcessSpec(spec());
    expect(s.parts[1].experience).toBe(true);
    expect(s.parts[1].sources).toBe(0);
    expect(s.parts[0]).toEqual(spec().parts[0]);
  });
  it("the student is asked about it (one question, pointed at that part)", async () => {
    const s = (await mod()).ownProcessSpec(spec());
    const mine = s.questions.filter((q) => q.part === "Research process note");
    expect(mine.length).toBe(1);
    expect(mine[0].question).toMatch(/how did you find/i);
    expect(s.questions.length).toBe(2);
  });
  it("a question the model already made for that part isn't doubled", async () => {
    const sp = spec();
    sp.questions.push({ id: "q2", question: "How did you find your sources?", hint: "", part: "Research process note" });
    expect((await mod()).ownProcessSpec(sp).questions.length).toBe(2);
  });
  it("no source search for it, even when the assignment says two sources per part", async () => {
    const { needsSources, ownProcessSpec } = await mod();
    const s = ownProcessSpec(spec());
    expect(needsSources(s.parts[1], 2)).toBe(0);
    expect(needsSources(s.parts[0], 2)).toBe(2);
  });
  it("a spec with no such part is returned as it was", async () => {
    const sp = spec();
    sp.parts.pop();
    expect((await mod()).ownProcessSpec(sp)).toEqual(sp);
  });
});

describe("the spot Milo leaves instead of writing the part", () => {
  const P = { heading: "Research process note", goal: "A short note on your research process (how you found and checked sources)." };
  it("is one highlighted [YOUR EXAMPLE: ...] and nothing else", async () => {
    const t = (await mod()).processSpot(P);
    expect(t.startsWith("[YOUR EXAMPLE: ")).toBe(true);
    expect(t.endsWith("]")).toBe(true);
    expect(t.match(MARKER)?.[0]).toBe(t);
  });
  it("offers what MILO searched, labeled as Milo's, inside the same spot", async () => {
    const t = (await mod()).processSpot(P, { searches: ["goal setting performance", "team feedback meta-analysis"], kept: 14 });
    expect(t).toMatch(/Milo (searched|looked)/);
    expect(t).toContain("goal setting performance");
    expect(t).toMatch(/14/);
    expect(t).toMatch(/not (yours|what you did)|only if/i);
    expect(t.match(MARKER)?.[0]).toBe(t);
  });
  it("a search with a bracket in it can't break the highlight", async () => {
    const t = (await mod()).processSpot(P, { searches: ["leadership [review]"], kept: 2 });
    expect(t.match(MARKER)?.[0]).toBe(t);
  });
  it("states nothing about the student as fact", async () => {
    const { processSpot, madeUpOwn } = await mod();
    expect(madeUpOwn(processSpot(P, { searches: ["a b c"], kept: 3 }))).toEqual([]);
  });
});
