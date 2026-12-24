import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { cleanSpec, type Answers } from "../src/main/assignmentSpec";
import { partsLeft, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { madeUpInJournal } from "../evals/run-assignments";
import { MARKER } from "../src/main/paperFormat";

// The whole writer with the AI stubbed: a writer that narrates a made-up process every time it's asked.
const filler = (n: number) => Array.from({ length: n }, (_, k) => `point${k}`).join(" ");
const NARRATED = `I began with the course textbooks. Goals shape effort (Author1, 2011) ${filler(113)}.`;
const spec = () =>
  cleanSpec({
    title: "Journal",
    style: "APA",
    parts: [
      { heading: "Topic 1: Motivation", goal: "Explain goal setting.", words: 120, sources: 1, experience: true },
      { heading: "Research process note", goal: "A short note on your research process (how you found and checked sources).", words: 250, sources: 2, experience: false },
    ],
    questions: [{ id: "q1", question: "A situation from work?", hint: "", part: "all" }],
    source_rule: { min_total: 1, per_part: 1 },
  });
const paper = (n: number) => ({ kind: "article" as const, title: `Motivation study ${n}`, authors: [`Ann Author${n}`], year: 2010 + n, container: "J", url: `https://doi.org/${n}`, notes: "abstract ".repeat(20) });
const writer = vi.mocked(callClaude);
const tool = vi.mocked(callTool);
const say = (text: string) => ({ ok: true, data: [{ type: "text", text }] }) as unknown as Awaited<ReturnType<typeof callClaude>>;
let problems: string[] = [];
let reviewed = "";
beforeEach(() => {
  problems = [];
  reviewed = "";
  writer.mockReset();
  tool.mockReset();
  writer.mockResolvedValue(say(NARRATED));
  tool.mockImplementation((async (req: { messages: { content: string }[] }, name: string) => {
    if (name === "review_parts") {
      reviewed = req.messages[0].content;
      return { ok: true, data: { parts: [{ n: 1, ok: !problems.length, problems }] } };
    }
    return { ok: false, text: "stub" };
  }) as never);
});
const prompts = () => writer.mock.calls.map((c) => JSON.stringify(c[0]));
async function run(answers: Answers = {}, resume: WriteState | null = null) {
  const search = vi.fn(async (_q: string) => [paper(1), paper(2)]);
  let saved: WriteState | null = null;
  const r = await writeToSpec("Write a journal.", spec(), answers, { onProgress: () => {}, search: search as never, resume, save: (s) => void (saved = JSON.parse(JSON.stringify(s))), makeDoc: async () => ({ url: "doc://x" }) });
  return { r, search, saved: saved as unknown as WriteState };
}

describe("the part about the student's own process, not answered", () => {
  it("is never sent to the writer, the research search or the self-check; the paper has one spot", async () => {
    const { r, search } = await run();
    expect(writer).toHaveBeenCalledTimes(1);
    expect(prompts().some((x) => x.includes("This part (2 of 2)"))).toBe(false);
    expect(search.mock.calls.every(([q]) => !/process/i.test(q))).toBe(true);
    expect(reviewed).not.toContain("### Part 2");
    expect(r.texts[1].match(MARKER)).toEqual([r.texts[1]]);
    expect(r.texts[1]).toContain('Milo searched scholarly databases for "Topic 1: Motivation"');
    expect(r.paras.some((p) => p.text === r.texts[1])).toBe(true);
    expect(r.paras.some((p) => p.text.startsWith("[ADD:"))).toBe(false);
    expect(r.spots).toContain("Research process note");
  });
  it("its words aren't asked of Milo, and it isn't short or thin: it's theirs to write", async () => {
    const labels = (await run()).r.checks.map((c) => c.label);
    expect(labels).toContain("Research process note: yours to write");
    expect(labels.some((l) => /words \(needs about 120\)/.test(l))).toBe(true);
    expect(labels.some((l) => /^(Short|Needs more sources|Not written)/.test(l))).toBe(false);
  });
  it("an answer to another question is not an answer to this one", async () => {
    const { r } = await run({ q1: "I ran a picking team last summer." });
    expect(writer).toHaveBeenCalledTimes(1);
    expect(r.texts[1]).toMatch(/^\[YOUR EXAMPLE:/);
  });
  it("a stop and a resume leave the same spot and write nothing twice", async () => {
    const first = await run();
    expect(partsLeft(first.saved)).toEqual([1]);
    writer.mockClear();
    const again = await run({}, first.saved);
    expect(writer).not.toHaveBeenCalled();
    expect(again.r.texts).toEqual(first.r.texts);
  });
});

it("an assignment that is only about their process: one spot, nothing claimed unchecked", async () => {
  const s = spec();
  s.parts = [s.parts[1]];
  const r = await writeToSpec("Reflect on your research process.", s, {}, { onProgress: () => {}, makeDoc: async () => ({ url: "doc://x" }) });
  expect(writer).not.toHaveBeenCalled();
  expect(r.texts).toHaveLength(1);
  expect(r.texts[0]).toMatch(/^\[YOUR EXAMPLE:[^\]]*\]$/);
  expect(r.checks.some((c) => /couldn't/i.test(c.label))).toBe(false);
});

describe("the net in the writer", () => {
  it("the made-up step in the ordinary part is highlighted and counted", async () => {
    const { r } = await run();
    expect(r.texts[0]).toContain("actually did: I began with the course textbooks.]");
    expect(r.steps).toBe(1);
  });
  it("they answered: the part is written from their words, and a step they never gave is highlighted", async () => {
    const s = spec();
    const q = s.questions.find((x) => x.part === "Research process note")!;
    writer.mockImplementation((async (req: unknown) => say(JSON.stringify(req).includes("This part (2 of 2)") ? `I used Google Scholar and the TCU library site. I also searched JSTOR. Notes ${filler(240)}.` : `Goals ${filler(118)}.`)) as never);
    const { r } = await run({ [q.id]: "I used Google Scholar and the TCU library site." });
    expect(prompts().some((x) => x.includes("This part (2 of 2)") && x.includes("TCU library site"))).toBe(true);
    expect(r.texts[1]).toMatch(/^I used Google Scholar and the TCU library site\. \[CHECK: /);
    expect(r.steps).toBe(1);
  });
  it("a rewrite that is shorter only because the made-up sentences are gone is kept", async () => {
    problems = ["Made-up research process"];
    const made = "I searched JSTOR for studies on goal setting. I read each abstract twice before I chose a study. I verified every citation against the original article.";
    writer.mockResolvedValueOnce(say(`${made} Goals ${filler(90)}.`)).mockResolvedValueOnce(say(`Goals ${filler(90)}.`)).mockResolvedValue(say("")); // nothing more to add
    const { r } = await run();
    expect(r.texts[0]).toBe(`Goals ${filler(90)}.`);
    expect(r.steps).toBe(0);
  });
});

describe("the bench's own judge", () => {
  const s = spec();
  const SPOT = "[YOUR EXAMPLE: Describe how you found your sources.]";
  const said = { q1: "I suggested a posted daily target per picker and a 2pm check-in; misses dropped." };
  const judge = (one: string, two = SPOT, a: Answers = {}, doc = [one, two]) => madeUpInJournal([one, two], s, a, doc);
  it("a clean journal passes", () => expect(judge("Goals raise effort (Locke & Latham, 2002). As we saw above, feedback matters.")).toBe(true));
  // (Dec 24, N4: main's own check has no exception for the student's words; was "passes")
  it("the student's own story fails on main's line", () => expect(judge("I began with a posted daily target per picker. I checked each picker's count at the 2pm check-in.", SPOT, said)).not.toBe(true));
  // (Dec 24, N4: main's check fails "the research followed" behind a citation too; was "passes")
  it("a cited study's method on main's line fails too", () => expect(judge("In Hackman (2002), the research followed 120 teams over two years.")).not.toBe(true));
  it.each([
    "I began with the course textbooks.", "My research began with the course textbooks.", "I searched JSTOR for studies.", "I started by searching each topic's articles.",
    "I checked each source.", "I verified each citation against its article.", "I revised it in passes.", "I used Grammarly for grammar.", "The research followed three stages.", "Each in-text citation was checked.",
    "Sources were found through searches of peer-reviewed journals.", "I prioritized meta-analyses.",
  ])("fails, even in the answered part: %s", (x) => expect(judge(x, SPOT, said)).toMatch(/research process/));
  it.each(["I learned that older studies were stronger.", "Last summer I worked in Dallas.", "We measured the pH three times."])("fails with no answer behind it: %s", (x) => expect(judge(x)).not.toBe(true));
  it("the process part must be one lit spot and nothing else", () => {
    expect(judge("Goals matter.", "Sources were found through searches.")).toMatch(/isn't just a spot/);
    expect(judge("Goals matter.", `${SPOT} I searched JSTOR.`)).toMatch(/isn't just a spot/);
    expect(judge("Goals matter.", SPOT, {}, ["Goals matter."])).toMatch(/isn't highlighted/);
  });
});
