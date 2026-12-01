import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec } from "../src/main/assignmentSpec";
import { leaveProcessForStudent, madeUpProcess, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { countWords } from "../src/main/paperFormat";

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
  it("a bullet list: each line is its own sentence, so only the made-up line goes", () => {
    const t = ["Steps in this note:", "- I searched EBSCO for motivation studies", "- Locke and Latham (2002) anchors the goal-setting entries", "- Barney (1991) anchors the strategy entries"].join("\n");
    expect(madeUpProcess(t)).toEqual(["I searched EBSCO for motivation studies"]);
    const out = leaveProcessForStudent(t);
    expect(out).toContain("- Locke and Latham (2002) anchors the goal-setting entries");
    expect(out).toContain("- Barney (1991) anchors the strategy entries");
    expect(out).not.toContain("I searched EBSCO");
    expect(out.match(/\[YOUR EXAMPLE:/g)?.length).toBe(1);
  });
});

describe("a made-up process becomes a spot for the student", () => {
  const BENCH = /\b(I|my research) (began with|searched|started by searching|checked each|verified each|revised (it )?in passes|used (Grammarly|AI|ChatGPT|Claude|Milo))|\b(the research followed|each in-text citation was checked)\b/i;
  const note = [
    "This note describes how the sources in this journal were found and used.",
    `${MADE_UP[0]} ${MADE_UP[1]} ${MADE_UP[3]}`,
    `${MADE_UP[5]} ${MADE_UP[6]} Barney (1991) remained the anchor for the strategy entries.`,
  ].join("\n\n");
  it("every invented step is gone, one yellow spot per paragraph, the rest kept", () => {
    const out = leaveProcessForStudent(note);
    expect(madeUpProcess(out)).toEqual([]);
    expect(out).not.toMatch(BENCH);
    expect(out.match(/\[YOUR EXAMPLE:/g)?.length).toBe(2);
    expect(out).toContain("This note describes how the sources");
    expect(out).toContain("Barney (1991) remained the anchor");
    expect(out.split(/\n\s*\n/).length).toBe(3);
  });
  it("nothing made up: unchanged", () => {
    expect(leaveProcessForStudent(FINE.join(" "))).toBe(FINE.join(" "));
  });
  it("a citation only in a removed sentence stays in the part (so its reference isn't dropped)", () => {
    const t = "I searched PsycINFO and found Locke and Latham (2002) on goal difficulty. Goals work best when they are specific (Deci et al., 2017).";
    const out = leaveProcessForStudent(t);
    expect(out).not.toContain("I searched PsycINFO");
    expect(out).toContain("Locke and Latham (2002)");
    expect(out.match(/\(Deci et al\., 2017\)/g)?.length).toBe(1);
  });
  it("a citation still used elsewhere isn't repeated in the spot", () => {
    const t = "I searched PsycINFO for Locke and Latham (2002). Locke and Latham (2002) tie goal difficulty to effort.";
    expect(leaveProcessForStudent(t).match(/Locke and Latham \(2002\)/g)?.length).toBe(1);
  });
  it("the student's own sentence stays even when a made-up one beside it goes", () => {
    const exp = "I searched Google Scholar and PsycINFO for peer-reviewed studies from after 2010.";
    const out = leaveProcessForStudent(`${MADE_UP[1]} ${MADE_UP[4]}`, exp);
    expect(out).toContain(MADE_UP[1]);
    expect(out).not.toContain(MADE_UP[4]);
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
  const short = `${MADE} Goal setting ${filler(110)} matters.`; // removing the made-up sentence still leaves it long enough
  const long = `${MADE} I double-checked each reference. I used Grammarly to proofread the final draft.\n\nGoal setting ${filler(85)} matters.`; // cutting the made-up steps leaves it short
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

  it("a short hit goes straight to the spot: no second full rewrite, citation and reference kept", async () => {
    writer.mockResolvedValue(answer(short));
    reviewer.mockResolvedValue(review([]));
    const r = await run();
    expect(writer).toHaveBeenCalledTimes(1);
    expect(r.texts[0]).not.toContain("I searched JSTOR");
    expect(r.texts[0]).toContain("[YOUR EXAMPLE:");
    expect(r.paras.some((p) => p.role === "cited" && p.text.startsWith("Locke"))).toBe(true);
    expect(r.paras.some((p) => p.text.startsWith("[ADD:"))).toBe(false);
  });
  it("the reviewer flagged the part too: one rewrite carries both fixes, never two", async () => {
    writer.mockResolvedValue(answer(short));
    reviewer.mockResolvedValue(review(["Missing the reflection on what was hard"]));
    const r = await run();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(asked(1)).toContain("Missing the reflection");
    expect(asked(1)).toContain("how the student did their research");
    expect(r.texts[0]).not.toContain("I searched JSTOR");
  });
  it("a big made-up chunk: one rewrite told what's wrong; still made up, so it becomes the spot and the counts are rechecked", async () => {
    writer.mockResolvedValue(answer(long));
    reviewer.mockResolvedValue(review([]));
    const r = await run();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(asked(1)).toContain("how the student did their research");
    expect(madeUpProcess(r.texts[0])).toEqual([]);
    expect(r.texts[0]).toContain("Locke and Latham (2002)");
    expect(r.words).toBe(countWords(r.texts[0]));
    const isShort = countWords(r.texts[0]) < 120 * 0.85;
    expect(r.checks.some((c) => c.label.startsWith("Short:"))).toBe(isShort);
    expect(r.paras.some((p) => p.role === "cited" && p.text.startsWith("Locke"))).toBe(true);
  });
});
