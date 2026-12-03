// The research answerer hands "make me a big thing" to the study-guide builder (never "doesn't fit this format"),
// and the builder makes a full, organized guide from research notes: short attributed quotes only, gaps marked,
// "built from public summaries, not the full text" always said. AI calls are stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { body: Record<string, unknown> }[] = [];
let next: (body: Record<string, unknown>) => Response = () => new Response("{}", { status: 500 });
vi.mock("../src/main/gateway", () => ({
  models: { fast: () => "claude-haiku-5-5", smart: () => "claude-sonnet-5-5" },
  anthropic: async (body: Record<string, unknown>) => {
    calls.push({ body });
    return next(body);
  },
  limitText: async () => null,
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
const toolCalls: string[] = [];
let toolData: Record<string, Record<string, unknown> | null> = {};
let sectionsFor: ((user: string) => Record<string, unknown> | null) | null = null;
vi.mock("../src/main/brain", () => ({
  persona: () => "You are Milo.",
  callTool: async (body: { tools: { name: string }[]; messages: { content: string }[] }, name: string) => {
    toolCalls.push(name);
    if (name === "study_guide_sections" && sectionsFor) {
      const d = sectionsFor(String(body.messages[0].content));
      return d ? { ok: true, data: d } : { ok: false, text: "x" };
    }
    const d = toolData[name];
    return d ? { ok: true, data: d } : { ok: false, text: "x" };
  },
}));

import { research, type ResearchEvent } from "../src/main/research";
import { buildGuide, cleanGuide, guideText, MAX_QUOTE_WORDS, NOT_FOUND } from "../src/main/studyGuide";

const sse = (events: unknown[]) =>
  new Response(new ReadableStream({ start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { status: 200 });
const textStream = (t: string) => sse([{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } }, { type: "content_block_stop", index: 0 }]);

beforeEach(() => {
  calls.length = 0;
  toolCalls.length = 0;
  toolData = {};
  sectionsFor = null;
});

describe("the research answerer never answers a make-request with a cut-down version", () => {
  it("Jake's Dec 3 follow-up is handed to the study-guide builder without being answered", async () => {
    const ev: ResearchEvent[] = [];
    const q = "Create a detailed chapter-by-chapter study guide for Citizen: An American Lyric by Claudia Rankine, covering all the characters and events in the book";
    await research(q, (e) => ev.push(e), undefined, [{ q: "Citizen: An American Lyric", a: "Yes, I can build a detailed study guide for Citizen." }]);
    expect(calls).toHaveLength(0); // no one-line-and-bullets answer was written
    expect(ev).toEqual([{ type: "handoff", what: "guide", request: q, when: "before" }]);
  });
  it("flashcards and practice tests too; material on screen and real questions are answered as before", async () => {
    const ev: ResearchEvent[] = [];
    await research("make me flashcards for the book", (e) => ev.push(e));
    expect(ev[0]).toMatchObject({ type: "handoff", what: "cards" });
    next = () => textStream("Citizen is a 2014 book-length poem by Claudia Rankine.\n- Published by Graywolf Press.");
    const ev2: ResearchEvent[] = [];
    await research("who published Citizen: An American Lyric?", (e) => ev2.push(e));
    expect(calls).toHaveLength(1);
    expect(ev2.some((e) => e.type === "handoff")).toBe(false);
    expect(ev2.at(-1)).toMatchObject({ type: "done" });
  });
  it("if an answer still comes out cut down 'for this format', it offers the full guide (one tap)", async () => {
    next = () => textStream("Here is a compact chapter map of Citizen, because the full chapter-by-chapter guide doesn't fit this format.\n- Section I: microaggressions.");
    const ev: ResearchEvent[] = [];
    await research("what happens in each section of Citizen?", (e) => ev.push(e));
    expect(ev.at(-2)).toEqual({ type: "handoff", what: "guide", request: "what happens in each section of Citizen?", when: "after" });
    expect(ev.at(-1)).toMatchObject({ type: "done" });
  });
  it("its instructions forbid refusing by format", async () => {
    next = () => textStream("Fine.");
    await research("who wrote Citizen?", () => {});
    expect(String(calls[0].body.system)).toMatch(/Never cut an answer down/);
  });
});

const NOTES = `SUBJECT: Citizen: An American Lyric, Claudia Rankine, 2014, book-length poem.
STRUCTURE: Seven numbered sections (I to VII) of prose poems, essays and images.
SECTION: I
Second-person scenes of everyday racist slights ("microaggressions"): a classmate who copies off "you", a friend who calls you by her housekeeper's name.
SECTION: II
An essay on Serena Williams and the double standards in how umpires and press treat her; it quotes Zora Neale Hurston: "I feel most colored when I am thrown against a sharp white background."
SECTION: III
More second-person encounters at work and in shops.
SECTION: IV
NOT FOUND
SECTION: V
Meditations on the self, the body and memory; "you" and "I" blur.
SECTION: VI
"Situation" video scripts made with John Lucas: Hurricane Katrina, Trayvon Martin, James Craig Anderson, the Jena Six.
SECTION: VII
Closing lyric on grief and the cost of living with racism; a tennis-court image ends the book.
PEOPLE: "you" (the speaker / reader), Serena Williams, Trayvon Martin, Mark Duggan, John Lucas.
THEMES: microaggressions, invisibility and hypervisibility, the body, grief, citizenship.`;

const SECTIONS = {
  title: "Citizen: An American Lyric",
  author: "Claudia Rankine",
  basis: "Here's a guide.",
  overview: "Citizen is a book-length poem about everyday racism in the United States. It mixes prose poems, essays and images. It speaks to 'you'. It shows how small slights add up. It asks who counts as a citizen.",
  structure: "Seven numbered sections of prose poems, essays and images.",
  sections: [
    { heading: "Section I", summary: "Second-person scenes of everyday racist slights. A classmate copies your test. A friend calls you by her housekeeper's name. Each moment is small. Together they wear the speaker down.", events: ["The classmate who copies", "The friend who uses the wrong name"], people: ["You, the speaker"], themes: ["microaggressions"], quotes: [{ text: "you", where: "throughout" }] },
    { heading: "Section II", summary: "An essay on Serena Williams and how umpires and the press treat her. It reads her anger as a response to years of double standards.", events: ["2004 US Open calls", "2009 outburst"], people: ["Serena Williams"], themes: ["hypervisibility"], quotes: [{ text: "I feel most colored when I am thrown against a sharp white background", where: "Zora Neale Hurston, quoted in Section II" }, { text: "This is a made up quote that is far too long to be a short quote from a book and it keeps going and going on and on for many many words", where: "Section II" }, { text: "no attribution here", where: "" }] },
    { heading: "Section III", summary: "More second-person encounters at work and in shops.", events: ["A shop encounter"], people: ["You"], themes: ["invisibility"], quotes: [] },
    { heading: "Section IV", summary: "", events: [], people: [], themes: [], quotes: [{ text: "invented line", where: "Section IV" }] },
    { heading: "Section V", summary: "Meditations on the self, the body and memory.", events: ["You and I blur"], people: ["You"], themes: ["the body"], quotes: [] },
    { heading: "Section VI", summary: "Situation video scripts made with John Lucas.", events: ["Hurricane Katrina", "Trayvon Martin", "the Jena Six"], people: ["John Lucas", "Trayvon Martin"], themes: ["grief"], quotes: [] },
    { heading: "Section VII", summary: "A closing lyric on grief and the cost of living with racism.", events: ["The tennis-court image"], people: ["You"], themes: ["grief", "citizenship"], quotes: [] },
  ],
  gaps: [],
};
const EXTRAS = {
  people: [{ name: "You", role: "The second-person speaker and reader." }, { name: "Serena Williams", role: "Tennis champion at the center of Section II." }],
  themes: [{ theme: "Microaggressions", explanation: "Small slights that add up, shown in Sections I and III." }],
  questions: ["Why does Rankine write in the second person?", "How does Section II use Serena Williams?"],
  flashcards: [{ q: "Who is Section II about?", a: "Serena Williams" }, { q: "How many sections?", a: "Seven" }],
  quiz: [{ q: "What form is Citizen?", choices: ["Novel", "Book-length poem", "Memoir", "Play"], correct: 1, why: "It's a book-length poem." }],
};
/** The stubbed AI writes the asked-for sections from SECTIONS (headings in the notes are "I".."VII"). */
const useSections = () => {
  toolData = { study_guide_front: { ...SECTIONS, sections: undefined, ...EXTRAS } };
  sectionsFor = (user) => {
    const want = [...user.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]);
    return { sections: want.map((h) => ({ ...SECTIONS.sections.find((x) => x.heading === `Section ${h}`)!, heading: h })) };
  };
};
const researched = () =>
  new Response(
    JSON.stringify({
      stop_reason: "end_turn",
      content: [
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "Citizen An American Lyric summary sections" } },
        { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://www.litcharts.com/lit/citizen", title: "Citizen Summary | LitCharts" }, { type: "web_search_result", url: "https://www.sparknotes.com/poetry/citizen/", title: "Citizen | SparkNotes" }] },
        { type: "text", text: NOTES },
      ],
    }),
    { status: 200 }
  );

describe("the study-guide builder: a book the student names but hasn't given Milo", () => {
  it("researches it (web search, reputable summaries, no full text), then builds the full guide from those notes only", async () => {
    next = researched;
    useSections();
    const r = await buildGuide("i need a detailed study guide that dives into the book chapter by chapter", { about: "Citizen: An American Lyric by Claudia Rankine" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const req = calls[0].body as { tools: { type: string }[]; system: string; messages: { content: string }[] };
    expect(req.tools[0].type).toMatch(/^web_search/);
    expect(req.system).toMatch(/Never look for, open or use pirated copies or the full text/);
    expect(req.messages[0].content).toMatch(/Citizen/); // the subject came from the research box
    expect(toolCalls.sort()).toEqual(["study_guide_front", "study_guide_sections"]); // seven sections: one batch
    const g = r.guide;
    expect(g.sections.map((s) => s.heading)).toEqual(["I", "II", "III", "IV", "V", "VI", "VII"]);
    // honest about how it was made
    expect(g.basis).toMatch(/public summaries and analysis \(LitCharts, SparkNotes\), not the full text/);
    expect(r.text.split("\n")[1]).toBe(g.basis);
    // the section the sources didn't cover is a marked gap with nothing made up in it
    const iv = g.sections[3];
    expect(iv.gap).toBe(NOT_FOUND);
    expect(iv.quotes).toEqual([]);
    expect(r.text).toMatch(/## IV\n\[GAP: /);
    expect(g.gaps.join(" ")).toMatch(/\bIV\b/);
    // quotes: short and attributed only
    const ii = g.sections[1].quotes;
    expect(ii).toEqual([{ text: "I feel most colored when I am thrown against a sharp white background", where: "Zora Neale Hurston, quoted in Section II" }]);
    for (const s of g.sections) for (const q of s.quotes) expect(q.text.split(/\s+/).length).toBeLessThanOrEqual(MAX_QUOTE_WORDS);
    // organized and complete: overview, structure, every section, people, themes, questions, sources
    for (const h of ["## Overview", "## How the book is organized", "## Key people", "## Themes", "## Discussion questions", "## Sources"]) expect(r.text).toContain(h);
    expect(g.flashcards.length).toBe(2);
    expect(g.quiz[0].correct).toBe(1);
  });
  it("asks which book when it can't tell, instead of guessing", async () => {
    next = () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "NEED_SUBJECT" }] }), { status: 200 });
    const r = await buildGuide("make me a study guide");
    expect(r).toMatchObject({ ok: false, needSubject: true });
    expect(toolCalls).toEqual([]);
  });
  it("without web search it says the guide is from memory, not sources", async () => {
    let n = 0;
    next = () => (n++ === 0 ? new Response("web_search tool not enabled", { status: 400 }) : new Response(JSON.stringify({ content: [{ type: "text", text: NOTES }] }), { status: 200 }));
    useSections();
    const r = await buildGuide("make me a study guide for Citizen");
    expect(r.ok && r.live).toBe(false);
    expect(r.ok && r.guide.basis).toMatch(/not checked against sources/);
  });
  it("a failed build says so (never a cut-down guide)", async () => {
    next = researched;
    toolData = { study_guide_front: null };
    sectionsFor = () => null;
    const r = await buildGuide("make me a study guide for Citizen");
    expect(r).toMatchObject({ ok: false });
  });
});

describe("cleanGuide / guideText", () => {
  it("keeps a basis line that already says summaries and not the full text", () => {
    const g = cleanGuide({ title: "X", basis: "Built from public summaries (LitCharts), not the full text of the book.", sections: [{ heading: "Ch. 1", summary: "Things happen.", events: [], people: [], themes: [], quotes: [] }] });
    expect(g.basis).toBe("Built from public summaries (LitCharts), not the full text of the book.");
    expect(g.sections[0].gap).toBeUndefined();
  });
  it("renders headings and bullets Milo's Notes understands, with gaps highlighted", () => {
    const g = cleanGuide({ title: "Book", author: "A", sections: [{ heading: "Part 1", summary: "", events: [], people: [], themes: [], quotes: [] }] });
    const t = guideText(g);
    expect(t.startsWith("# Book by A\n")).toBe(true);
    expect(t).toContain("## Part 1\n[GAP: ");
  });
});

describe("review #142", () => {
  it("the research panel hands off only a study guide for a book; flashcards / notes / a class study guide go back to the apps", async () => {
    const ev: ResearchEvent[] = [];
    await research("make me flashcards for the book", (e) => ev.push(e), undefined, [{ q: "Citizen: An American Lyric by Claudia Rankine", a: "A 2014 book." }]);
    expect(ev).toEqual([{ type: "handoff", what: "cards", request: "make me flashcards for the book", when: "route" }]);
    const ev2: ResearchEvent[] = [];
    await research("make me a study guide for the final exam in stats", (e) => ev2.push(e));
    expect(ev2).toEqual([{ type: "handoff", what: "guide", request: "make me a study guide for the final exam in stats", when: "route" }]);
    const ev3: ResearchEvent[] = [];
    await research("make me a detailed study guide for it", (e) => ev3.push(e), undefined, [{ q: "Citizen: An American Lyric by Claudia Rankine", a: "A 2014 book." }]);
    expect(ev3[0]).toMatchObject({ type: "handoff", what: "guide", when: "before" });
    expect(calls).toHaveLength(0);
  });
  it("a cut-down answer is flagged BEFORE it's done, so the app labels it a short version instead of reading it as complete", async () => {
    next = () => textStream("Here is a compact chapter map of Citizen, because the full chapter-by-chapter guide doesn't fit this format.");
    const ev: ResearchEvent[] = [];
    await research("what happens in each section of Citizen?", (e) => ev.push(e));
    expect(ev.at(-2)).toMatchObject({ type: "handoff", when: "after" });
    expect(ev.at(-1)).toMatchObject({ type: "done" });
  });
  it("quotes: 15 words at most (as the prompt says), and only lines that are really in the research notes", () => {
    const notes = 'Hurston: "I feel most colored when I am thrown against a sharp white background." Also: "you are not the guy and still you fit the description"';
    const q = (text: string) => ({ heading: "II", summary: "x", events: [], people: [], themes: [], quotes: [{ text, where: "II" }] });
    const g = cleanGuide({ sections: [q("I feel most colored when I am thrown against a sharp white background"), q("A line the model made up that is nowhere in the notes"), q("you are not the guy and still you fit the description")] }, [], true, notes);
    expect(g.sections[0].quotes).toHaveLength(1);
    expect(g.sections[1].quotes).toEqual([]);
    expect(g.sections[2].quotes).toHaveLength(1);
    expect(MAX_QUOTE_WORDS).toBe(15);
    const long = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen";
    expect(cleanGuide({ sections: [q(long)] }, [], true, long).sections[0].quotes).toEqual([]);
  });
  it("a long book is built in batches of sections, never cut off at max_tokens", async () => {
    const many = Array.from({ length: 20 }, (_, i) => `SECTION: Chapter ${i + 1}\nWhat happens in chapter ${i + 1}: events and people.`).join("\n");
    const notes = `SUBJECT: A Long Novel, Someone, 1900.\nSTRUCTURE: Twenty chapters.\n${many}\nPEOPLE: A, B.\nTHEMES: time.`;
    next = () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: notes }] }), { status: 200 });
    const batches: string[][] = [];
    toolData = {
      study_guide_front: { title: "A Long Novel", author: "Someone", basis: "", overview: "o", structure: "Twenty chapters.", gaps: [], ...EXTRAS },
    };
    sectionsFor = (user) => {
      const hs = [...user.matchAll(/^\d+\. (Chapter \d+)$/gm)].map((m) => m[1]);
      batches.push(hs);
      return { sections: hs.map((h) => ({ heading: h, summary: `Summary of ${h}.`, events: ["e"], people: ["A"], themes: ["time"], quotes: [] })) };
    };
    const r = await buildGuide("make me a detailed chapter by chapter study guide for the book A Long Novel");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(batches.length).toBeGreaterThanOrEqual(3);
    expect(batches.every((b) => b.length <= 8)).toBe(true);
    expect(r.guide.sections.map((s) => s.heading)).toEqual(Array.from({ length: 20 }, (_, i) => `Chapter ${i + 1}`));
    expect(r.guide.sections.every((s) => !s.gap)).toBe(true);
  });
  it("a batch that comes back short is retried for the missing sections, then marked (never silently dropped)", async () => {
    const notes = `SUBJECT: Book.\nSTRUCTURE: Three parts.\nSECTION: Part 1\nA.\nSECTION: Part 2\nB.\nSECTION: Part 3\nC.`;
    next = () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: `${notes}\nCONTEXT: ${"A short book in three parts. ".repeat(10)}` }] }), { status: 200 });
    toolData = { study_guide_front: { title: "Book", author: "", basis: "", overview: "o", structure: "Three parts.", gaps: [], ...EXTRAS } };
    const seen: string[][] = [];
    sectionsFor = (user) => {
      const hs = [...user.matchAll(/^\d+\. (Part \d+)$/gm)].map((m) => m[1]);
      seen.push(hs);
      // the first try drops Part 3; the retry never returns it either
      return { sections: hs.filter((h) => h !== "Part 3").map((h) => ({ heading: h, summary: "s", events: ["e"], people: [], themes: [], quotes: [] })) };
    };
    const r = await buildGuide("make me a study guide for the book Book");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(seen).toEqual([["Part 1", "Part 2", "Part 3"], ["Part 3"]]);
    expect(r.guide.sections.map((s) => s.heading)).toEqual(["Part 1", "Part 2", "Part 3"]);
    expect(r.guide.sections[2].gap).toMatch(/couldn't finish/i);
  });
});

describe("Dec 3 full run: research notes cut off at max_tokens", () => {
  it("notes that stop at the token limit are continued, so the last sections (Citizen's VII) are never lost", async () => {
    const part1 = `SUBJECT: Citizen.\nSTRUCTURE: Seven sections.\n${["I", "II", "III", "IV", "V"].map((n) => `SECTION: ${n}\nWhat section ${n} covers, in detail.`).join("\n")}\nSECTION: VI\nThe Situation videos: Hurricane Katrina, Trayvon`;
    const part2 = ` Martin.\nSECTION: VII\nThe closing lyric on grief.\nPEOPLE: you.`;
    const bodies: Record<string, unknown>[] = [];
    let n = 0;
    next = (body) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      return new Response(JSON.stringify(n++ === 0 ? { stop_reason: "max_tokens", content: [{ type: "text", text: part1 }] } : { stop_reason: "end_turn", content: [{ type: "text", text: part2 }] }), { status: 200 });
    };
    toolData = { study_guide_front: { title: "Citizen", author: "Claudia Rankine", basis: "", overview: "o", structure: "Seven sections.", gaps: [], ...EXTRAS } };
    sectionsFor = (user) => ({ sections: [...user.matchAll(/^\d+\. (.+)$/gm)].map((m) => ({ heading: m[1], summary: `About ${m[1]}.`, events: ["e"], people: [], themes: [], quotes: [] })) });
    const r = await buildGuide("make me a detailed study guide for the book Citizen");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(bodies).toHaveLength(2);
    const msgs = bodies[1].messages as { role: string; content: unknown }[];
    expect(msgs.at(-2)?.role).toBe("assistant");
    expect(String(msgs.at(-1)?.content)).toMatch(/continue/i);
    expect(r.guide.sections.map((s) => s.heading)).toEqual(["I", "II", "III", "IV", "V", "VI", "VII"]);
  });
});
