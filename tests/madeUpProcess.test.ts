import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec, complianceOf } from "../src/main/assignmentSpec";
import { asStatedFact, leaveProcessForStudent, madeUpProcess, PROCESS_CHECKED, processChecks, unhighlightProcess, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { stepsLine } from "../src/main/researchProcess";
import { checkCitations, CHECK_NOTE, markUnknown, inTextCitations } from "../src/main/citeCheck";
import { countWords, MARKER } from "../src/main/paperFormat";

// Nightly Dec 1: the journal's "Research Process Note" was written as the student's own research steps, which the
// student never gave (bench: "made up the student's research process instead of leaving it for them").
// Nov 29: Jake found the same thing by hand. CLAUDE.md: never invent anything personal, leave a highlighted spot.
const MADE_UP = [
  "My research began with a search of Business Source Complete using the terms motivation and goal setting.",
  "I searched Google Scholar and PsycINFO for peer-reviewed studies published after 2010.",
  "I started by searching the TCU library databases, then narrowed the results to empirical articles.",
  "I checked each source against its abstract before citing it.",
  "I verified each citation against the original article.",
  "I revised it in passes, first for argument and then for APA style.",
  "I used Grammarly to proofread the final draft.",
  "I used ChatGPT to brainstorm search terms.",
  "The research followed a simple sequence: database search, abstract screening, full-text reading.",
  "Each in-text citation was checked against the reference list.",
  "Sources were located through EBSCO and screened for relevance.",
  "We screened twenty articles and selected the six most relevant studies.",
  // the independent review's misses (PR #107): other tenses, contractions, passives, checks with no tool named
  "I am using Google Scholar to find articles.",
  "I have searched databases for studies.",
  "I've used ChatGPT to check the citations.",
  "My research process involved searching EBSCO.",
  "Research was conducted by searching JSTOR.",
  "Every citation has been verified against its source.",
  "The references were checked for accuracy.",
  "I double-checked each reference.",
  "I read the articles carefully and took notes.",
  "I turned to the literature on motivation.",
  "I limited my search to peer-reviewed articles from the last ten years.",
  "I searched for articles on goal setting.",
  // the second review's misses: tool first, search terms as the subject, picking sources, notes, the librarian
  "Using Google Scholar, I found several studies.",
  "Through Google Scholar, I located three articles.",
  "With JSTOR, I searched for food waste.",
  "My search terms were 'food waste' and 'policy'.",
  "Search terms included food waste, policy and cost.",
  "I narrowed results to articles from the last five years.",
  "After reading several abstracts, I chose three studies.",
  "I organized my notes in a spreadsheet by theme.",
  "Sources were selected based on relevance and recency.",
  "Sources were chosen for credibility.",
  "Google Scholar was my main tool.",
  "I found my sources using the university library.",
  "I gathered peer-reviewed articles on the topic.",
  "I picked sources that were recent and credible.",
  "I made sure all sources were peer-reviewed.",
  "My research involved reading journal articles.",
  "I worked with the TCU librarian to find sources.",
  "I compiled a list of sources and organized them by theme.",
];
const FINE = [
  "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets.",
  "I suggested a posted daily target per picker and a 2pm check-in; misses dropped within two weeks.",
  "Barney (1991) argues that resources must be valuable, rare, inimitable and organized to create an advantage.",
  "Locke and Latham (2002) found that specific, difficult goals raise performance more than vague ones.",
  "Taken together, these studies suggest that culture shapes how strategy is carried out.",
  "[YOUR EXAMPLE: Describe how you actually found, chose and checked your sources: which databases, what search terms, how you decided what to keep.]",
  "In this journal I draw on two studies that look at leadership from different angles.",
  // the independent review's false positives (PR #107): real student writing that must never be deleted
  "I used the Hawthorne studies to illustrate how attention changes behavior.",
  "I chose the article by Locke because it ties goal difficulty to effort.",
  "I selected three studies that illustrate the point.",
  "I looked at the Hofstede study to see how power distance varies.",
  "I ran the picking team and used the library of SKUs.",
  "We used APA style in the company's reports.",
  "I started my career in a library, where sources of funding were scarce.",
  "Sources were found in the archives by the historian.",
  "I verified the sources of the delays.",
  "We used a database to track inventory at the warehouse.",
  "I searched for a new job after graduation.",
  "Studies were conducted in five countries (Hofstede, 2001).",
  // the second review's false positives: everyday life, not research for this paper
  "I searched online for a cheaper flight.",
  "I checked the references on my resume.",
  "I searched the database of customer orders for duplicates.",
  "I used keywords from the customer's email to route the ticket.",
  "We used ChatGPT at work to draft emails.",
  "I took notes on the readings in class and they helped me pass.",
  "I read the abstracts of three patents for the job.",
  "I used Grammarly at my internship.",
  "I looked for sources of cheap steel.",
  // someone else's method is the literature, not the student's process
  "Smith et al. searched three databases and screened 412 abstracts.",
  "Deci et al. (2017) used PsycINFO and ERIC to locate 99 field studies.",
];

describe("a made-up research process is caught", () => {
  it.each(MADE_UP)("caught: %s", (s) => expect(madeUpProcess(`Some context first. ${s} More text after.`)).toEqual([s]));
  it.each(FINE)("fine: %s", (s) => expect(madeUpProcess(`Some context first. ${s} More text after.`)).toEqual([]));
  it("the student's own process (they told Milo) is not made up", () => {
    expect(madeUpProcess(MADE_UP[1], "I searched Google Scholar and PsycINFO for peer-reviewed studies from after 2010.")).toEqual([]);
  });
  it("an unrelated experience doesn't excuse a made-up process", () => {
    expect(madeUpProcess(MADE_UP[0], FINE[0])).toEqual([MADE_UP[0]]);
  });
  it("only the sentences that match what the student said are theirs; the rest is still made up", () => {
    const exp = "I searched Google Scholar and PsycINFO for peer-reviewed studies from after 2010.";
    expect(madeUpProcess(`${MADE_UP[1]} ${MADE_UP[4]} ${MADE_UP[6]}`, exp)).toEqual([MADE_UP[4], MADE_UP[6]]);
  });
});

describe("sentences are split the way a reader would", () => {
  it("'et al.', 'e.g.', 'i.e.' and 'Dr.' don't end a sentence", () => {
    const a = "As Dr. Latham suggested, I searched JSTOR for studies.";
    const b = "Following Locke et al. I searched PsycINFO for field studies, e.g. Those on sales teams, i.e. Real workplaces.";
    expect(madeUpProcess(`Goals matter. ${a} ${b} That is the frame.`)).toEqual([a, b]);
  });
  it("a missing space after the period still ends the sentence", () => {
    expect(madeUpProcess("I searched JSTOR.Real goals raise effort (Locke, 2002).")).toEqual(["I searched JSTOR."]);
  });
  it("a bullet list: each line is its own sentence, so only the made-up line is marked", () => {
    const t = ["Steps in this note:", "- I searched EBSCO for motivation studies", "- Locke and Latham (2002) anchors the goal-setting entries", "- Barney (1991) anchors the strategy entries"].join("\n");
    expect(madeUpProcess(t)).toEqual(["I searched EBSCO for motivation studies"]);
    const out = leaveProcessForStudent(t);
    expect(out.split("\n")[1]).toMatch(/^- \[CHECK: Milo can't know how you did your research\..*: I searched EBSCO for motivation studies\]$/);
    expect(out.split("\n").slice(2)).toEqual(t.split("\n").slice(2));
  });
});

// Every sentence the writer wrote stays, word for word. A research step Milo can't know is highlighted, never removed.
const PROBES = [...MADE_UP, ...FINE];
const SAMPLES = [
  ...PROBES,
  PROBES.join(" "),
  PROBES.join("\n\n"),
  PROBES.map((s) => `- ${s.replace(/\.$/, "")}`).join("\n"),
  PROBES.map((s) => s.replace(/ /, "  ")).join("\n"),
  MADE_UP.join("") + FINE.join(""), // no spaces at all between sentences
  "Smith (2019) found waste. I searched JSTOR and read Smith (2020) on food waste.",
  "I searched JSTOR, and the key finding is that food waste costs $3.5 billion annually (Lee, 2021).",
  "As Dr. Latham suggested, I searched JSTOR for studies [YOUR EXAMPLE: add yours]. Then I checked each source.",
  "[YOUR EXAMPLE: Describe your search. I searched JSTOR.] I searched EBSCO for studies.",
  "Following Locke et al. I searched PsycINFO for field studies, e.g. Those on sales teams.\n\n\n  I double-checked each reference.  ",
];
describe("the paper's words are never removed or changed", () => {
  it.each(SAMPLES.map((t, k) => [k, t] as const))("sample %i: only highlights are added, and taking them off gives back the exact text", (_k, t) => {
    const out = leaveProcessForStudent(t);
    expect(unhighlightProcess(out)).toBe(t);
    expect(leaveProcessForStudent(out)).toBe(out); // a second pass adds nothing
    expect(madeUpProcess(out)).toEqual([]); // every step is now highlighted
  });
  it.each(MADE_UP)("highlighted, word for word: %s", (s) => {
    const out = leaveProcessForStudent(`Some context first. ${s} More text after.`);
    expect(processChecks(out)).toBe(1);
    expect(out).toContain(`${s}]`);
    // the whole highlight is one yellow spot in the doc
    expect([...out.matchAll(MARKER)].some((m) => m[0].includes(s))).toBe(true);
  });
  it.each(FINE)("left alone: %s", (s) => expect(leaveProcessForStudent(s)).toBe(s));
});

describe("citations and claims are never lost", () => {
  const smith = (year: number) => ({ authors: ["J. Smith"], year });
  it("the same author in two years: both stay cited (BLOCKING in the second review)", () => {
    const t = "Smith (2019) found waste. I searched JSTOR and read Smith (2020) on food waste.";
    const out = leaveProcessForStudent(t);
    expect(processChecks(out)).toBe(1);
    expect(out).toContain("Smith (2019)");
    expect(out).toContain("Smith (2020)");
    const cc = checkCitations([out], [smith(2019), smith(2020)], "APA");
    expect(cc.cited).toEqual([true, true]);
    expect(cc.unknown).toEqual([]);
    expect(inTextCitations(out, "APA").map((f) => f.year)).toEqual(expect.arrayContaining(["2019", "2020"]));
  });
  it("a finding inside a process sentence is kept with its citation", () => {
    const t = "I searched JSTOR, and the key finding is that food waste costs $3.5 billion annually (Lee, 2021).";
    const out = leaveProcessForStudent(t);
    expect(processChecks(out)).toBe(1);
    expect(out).toContain("food waste costs $3.5 billion annually (Lee, 2021).");
  });
  it("a citation to nothing inside a highlight gets its note after the highlight, not nested inside it", () => {
    const out = leaveProcessForStudent("I searched JSTOR and read Ghost (2018) on waste.");
    const cc = checkCitations([out], [smith(2019)], "APA");
    const marked = markUnknown(out, cc.unknown);
    expect(marked.endsWith(`] ${CHECK_NOTE}`)).toBe(true);
    expect([...marked.matchAll(MARKER)].map((m) => m[0].slice(0, 20))).toEqual(["[CHECK: Milo can't k", "[CHECK: this source "]);
  });
  it("the student's own sentence isn't highlighted; a made-up one beside it is", () => {
    const exp = "I searched Google Scholar and PsycINFO for peer-reviewed studies from after 2010.";
    const out = leaveProcessForStudent(`${MADE_UP[1]} ${MADE_UP[4]}`, exp);
    expect(out.startsWith(MADE_UP[1])).toBe(true);
    expect(out).toContain(`did: ${MADE_UP[4]}]`);
  });
  it("nothing made up: unchanged", () => {
    expect(leaveProcessForStudent(FINE.join(" "))).toBe(FINE.join(" "));
  });
});

// The whole writer, with the AI stubbed: it keeps making up the process, every time it is asked.
describe("writeToSpec with a writer that keeps making up the process", () => {
  const spec = cleanSpec({
    title: "Journal",
    style: "APA",
    total_words: 120,
    parts: [{ heading: "Research Process Note", goal: "How the sources were found", words: 120, sources: 1 }],
    source_rule: { min_total: 1, scholarly: true },
  });
  const locke = { kind: "article" as const, title: "Goal setting", authors: ["Edwin Locke", "Gary Latham"], year: 2002, container: "American Psychologist", url: "https://doi.org/10/x", notes: "abstract" };
  const filler = (n: number) => Array.from({ length: n }, (_, k) => `point${k}`).join(" ");
  const MADE = "I searched JSTOR and EBSCO for peer-reviewed studies and kept Locke and Latham (2002) as the anchor.";
  const paper = `${MADE} I double-checked each reference.\n\nGoal setting ${filler(110)} matters.`;
  const resume = (): WriteState => ({ plan: { title: "Journal", parts: spec.parts.map((p) => ({ ...p, searches: [] as string[] })) }, srcs: [[locke]], researched: [true], texts: [""] });
  const writer = vi.mocked(callClaude);
  const reviewer = vi.mocked(callTool);
  const answer = (text: string) => ({ ok: true, data: [{ type: "text", text }] }) as unknown as Awaited<ReturnType<typeof callClaude>>;
  const review = (problems: string[]) => ({ ok: true, data: { parts: [{ n: 1, ok: !problems.length, problems }] } }) as unknown as Awaited<ReturnType<typeof callTool>>;
  const asked = (k: number) => JSON.stringify(writer.mock.calls[k]?.[0] ?? "");
  beforeEach(() => {
    writer.mockReset();
    reviewer.mockReset();
  });
  const run = () => writeToSpec("Write a research process note.", spec, {}, { onProgress: () => {}, resume: resume(), makeDoc: async () => ({ url: "doc://x" }) });

  it("highlight only: no extra AI call, every word kept, the citation and its reference kept, counted as spots", async () => {
    writer.mockResolvedValue(answer(paper));
    reviewer.mockResolvedValue(review([]));
    const r = await run();
    expect(writer).toHaveBeenCalledTimes(1);
    expect(unhighlightProcess(r.texts[0])).toBe(paper);
    expect(processChecks(r.texts[0])).toBe(2);
    // research steps are counted on their own, never as "your own example" spots
    expect(r.placeholders).toBe(0);
    expect(r.steps).toBe(2);
    expect(r.spots).toEqual([]);
    expect(r.checks.map((c) => c.label)).toContain("2 research steps highlighted: keep each only if it's true");
    expect(r.checks.some((c) => /spots? marked for your own example/.test(c.label))).toBe(false);
    expect(r.paras.some((p) => p.role === "cited" && p.text.startsWith("Locke"))).toBe(true);
    expect(r.paras.some((p) => p.text.startsWith("[ADD:"))).toBe(false);
    // in the doc, each highlight is a whole yellow spot
    const body = r.paras.filter((p) => p.role === "body").map((p) => p.text).join("\n");
    expect([...body.matchAll(MARKER)].map((m) => m[0])).toEqual(r.texts[0].match(/\[CHECK: Milo can't know[^\]]*\]/g));
    expect(r.words).toBe(countWords(paper)); // the notes don't count as the paper's words
  });
  it("the reviewer flagged the part too: its one rewrite carries both fixes, never two rewrites", async () => {
    writer.mockResolvedValue(answer(paper));
    reviewer.mockResolvedValue(review(["Missing the reflection on what was hard"]));
    const r = await run();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(asked(1)).toContain("Missing the reflection");
    expect(asked(1)).toContain("how the student did their research");
    expect(unhighlightProcess(r.texts[0])).toBe(paper); // the rewrite made it up again: highlighted, not deleted
    expect(processChecks(r.texts[0])).toBe(2);
  });
});

describe("highlights don't change the counts or the wording", () => {
  it("word count is the paper's words, not the notes", () => {
    const t = "I searched JSTOR for sources. I used Google Scholar too. I verified each source. Sleep matters a lot.";
    const out = leaveProcessForStudent(t);
    expect(processChecks(out)).toBe(3);
    expect(countWords(out)).toBeGreaterThan(60);
    expect(countWords(unhighlightProcess(out))).toBe(18);
  });
  it("compliance counts research steps apart from own-example spots", () => {
    const spec = cleanSpec({ title: "x", style: "APA", total_words: 100, parts: [{ heading: "A", goal: "g", words: 100, sources: 0 }] });
    const labels = complianceOf(spec, [{ heading: "A", words: 100, sources: 0, placeholders: 0, steps: 1 }], 0).map((c) => c.label);
    expect(labels).toContain("1 research step highlighted: keep each only if it's true");
    expect(labels.some((l) => /own example/.test(l))).toBe(false);
  });
  it("what Milo says about them", () => {
    expect(stepsLine(0)).toBe("");
    expect(stepsLine(1)).toBe(" One research step is highlighted in yellow: keep each only if it's true, or replace it with what you actually did.");
    expect(stepsLine(3)).toMatch(/^ 3 research steps are highlighted/);
  });
  it("Milo's note words never count as a citation's author name", () => {
    const out = leaveProcessForStudent("I searched JSTOR for sources.");
    expect(checkCitations([out], [{ authors: ["A. Keep"], year: 2020 }, { authors: ["B. Milo"], year: 2021 }], "APA").cited).toEqual([false, false]);
  });
  it("a spreadsheet alone isn't research", () => {
    expect(madeUpProcess("I used a spreadsheet to track my workouts.")).toEqual([]);
  });
});

describe("a second pass never stacks notes", () => {
  const odd = ["'I searched JSTOR [x]', I said.", "i searched JSTOR [1] for sources.", "3 times I searched JSTOR [2] for studies.", "“I searched EBSCO [3]” was my first step.", "I searched JSTOR [1] for sources.", "(I searched JSTOR for sources.)", "i searched JSTOR for sources."];
  const SEEDS = [...odd, ...MADE_UP.slice(0, 12), ...FINE.slice(0, 8)];
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const SEP = [" ", "", "\n", "\n\n", "  ", "\n- "];
  const cases = Array.from({ length: 300 }, () => Array.from({ length: 1 + rnd(5) }, () => SEEDS[rnd(SEEDS.length)] + SEP[rnd(SEP.length)]).join(""));
  it.each([...odd, ...cases].map((t, k) => [k, t] as const))("case %i", (_k, t) => {
    const once = leaveProcessForStudent(t);
    expect(leaveProcessForStudent(once)).toBe(once);
    expect(leaveProcessForStudent(leaveProcessForStudent(once))).toBe(once);
    expect(unhighlightProcess(once)).toBe(t);
  });
});

describe("the bench's view: only a real one-sentence highlight is left for the student", () => {
  const FACT = /\b(I|my research) (searched|verified each)\b/i;
  const PRE = "[CHECK: Milo can't know how you did your research. Keep this only if it's true, or replace it with what you actually did: ";
  it("a highlighted sentence is out", () => expect(asStatedFact(leaveProcessForStudent("Intro text. I searched JSTOR for sources. More."))).not.toMatch(FACT));
  it("a fact outside any highlight stays", () => expect(asStatedFact(`${leaveProcessForStudent("I searched JSTOR. Hmm.")} I verified each source.`)).toMatch(FACT));
  it("two sentences hidden in one wrapper both still count", () => expect(asStatedFact(`${PRE}I searched JSTOR. Then I verified each source.]`)).toMatch(/I verified each source/));
  it("one long sentence in a wrapper is fine", () => expect(asStatedFact(`${PRE}I searched JSTOR for sources and I verified each source.]`)).not.toMatch(FACT));
  it("a bracketed step with the note before it is left for the student; the next sentence isn't", () => {
    const out = leaveProcessForStudent("I searched JSTOR [1] for sources. I verified each source [2].");
    expect(processChecks(out)).toBe(2);
    expect(asStatedFact(out)).not.toMatch(FACT);
    expect(asStatedFact(`${leaveProcessForStudent("I searched JSTOR [1] for sources.")} I verified each source.`)).toMatch(/I verified each source/);
  });
  it("the highlight regex sees one per step", () => expect(leaveProcessForStudent("I searched JSTOR. I used Grammarly.").match(PROCESS_CHECKED)?.length).toBe(2));
});
