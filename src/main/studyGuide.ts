// Milo's study-guide builder: "make me a detailed study guide for Citizen, chapter by chapter". For a book (or a
// topic) the student names but hasn't given Milo, he researches it from reputable summaries and analysis (the same
// web search the research box uses), then builds a full guide organized the way the work is organized: each
// section or chapter, the people / speakers, the events and episodes, themes, a few short attributed quotes, and
// discussion questions, plus flashcards and a practice quiz. It says plainly it's built from public summaries, not
// the full text, and it never invents what a section contains: a section the sources don't cover is marked as a
// gap. No long quotes from the book (copyright): every quote is short and says where it's from.
//
// The material on the student's own screen (a PDF, a chapter) goes through reading.ts instead. Saving to Notes and
// Study happens in main.ts, so this file stays free of Electron (the fake student and the unit tests use it).

import { callTool, persona } from "./brain";
import { log as bb } from "./blackbox";
import { anthropic, limitText, models } from "./gateway";
import type { MakeWhat } from "./makeAsk";

export type GuideSection = { heading: string; summary: string; events: string[]; people: string[]; themes: string[]; quotes: { text: string; where: string }[]; gap?: string };
export type Guide = {
  title: string;
  author: string;
  /** how it was made, always shown at the top: "Built from public summaries and analysis (...), not the full text." */
  basis: string;
  overview: string;
  /** how the work itself is divided (parts, sections, chapters), in its own terms */
  structure: string;
  sections: GuideSection[];
  people: { name: string; role: string }[];
  themes: { theme: string; explanation: string }[];
  questions: string[];
  /** what the sources didn't cover: said, never filled in */
  gaps: string[];
  flashcards: { q: string; a: string }[];
  quiz: { q: string; choices: string[]; correct: number; why: string }[];
  sources: { title: string; url: string }[];
};
export type GuideResult =
  | { ok: true; guide: Guide; text: string; live: boolean }
  | { ok: false; text: string; needSubject?: boolean };

/** A quote longer than this is not a "short quote": it's dropped (copyright, and a guide isn't the book). */
export const MAX_QUOTE_WORDS = 15;
const MAX_QUOTES_PER_SECTION = 2;
export const NOT_FOUND = "Not covered in the public summaries Milo found. Check the book itself for this part.";

const RESEARCH_SYSTEM = `You research a book (or a topic) so Milo, a study companion, can build a college student a detailed study guide.
Search reputable summary and analysis sources: the publisher, SparkNotes, LitCharts, CliffsNotes, GradeSaver, Shmoop, the Poetry Foundation, Wikipedia, university course pages, major newspaper reviews. Never look for, open or use pirated copies or the full text. 3 to 6 searches.
Then write research notes in plain text (no preamble), in this order:
SUBJECT: title, author, year, genre.
STRUCTURE: how the work itself is divided (parts, sections, chapters, acts), with their real numbers and names.
Then for EACH part / section / chapter, in the book's order, a block starting "SECTION: <its real name>" with what it covers or what happens, the people or speakers in it, the key events or episodes, the themes, and at most two notable short lines (under 15 words each, with where they appear). If you could not find reliable information on a section, write "NOT FOUND" under it. Never guess what a section contains.
PEOPLE: everyone important (characters, speakers, real people the book discusses) and their role.
THEMES: the main themes, one line each on how the book develops them.
CONTEXT: anything a student should know (form, style, reception, historical context).
Only facts your sources support.
If you cannot tell which book or topic the student means, reply with exactly NEED_SUBJECT and nothing else.`;

const SECTION_ITEM = {
  type: "object",
  properties: {
    heading: { type: "string", description: "Its real name or number, as the book has it (as listed)." },
    summary: { type: "string", description: "4 to 8 sentences on what it covers / what happens. Empty if not found." },
    events: { type: "array", items: { type: "string" }, description: "The key events, episodes or scenes, one line each, in order." },
    people: { type: "array", items: { type: "string" }, description: "Who appears or speaks, with a few words on their part here." },
    themes: { type: "array", items: { type: "string" }, description: "Themes this section develops, a few words each." },
    quotes: { type: "array", items: { type: "object", properties: { text: { type: "string", description: "A line copied exactly from the notes, at most 15 words." }, where: { type: "string", description: "Where it appears / who says it." } }, required: ["text", "where"] }, description: "At most 2, only ones in the notes." },
    gap: { type: "string", description: "Only if the notes had nothing reliable on this section: say so." },
  },
  required: ["heading", "summary", "events", "people", "themes", "quotes"],
};

/** The sections, a batch at a time (a long book never runs past one answer's max_tokens). */
const SECTIONS_TOOL = {
  name: "study_guide_sections",
  description: "The listed sections of the study guide, each one detailed, built only from the research notes.",
  input_schema: {
    type: "object",
    properties: {
      sections: { type: "array", description: "EVERY section asked for, in order, each one detailed. A section the notes say NOT FOUND gets gap set and nothing made up.", items: SECTION_ITEM },
    },
    required: ["sections"],
  },
};

/** Everything but the sections: the front of the guide and what follows them. */
const FRONT_TOOL = {
  name: "study_guide_front",
  description: "The front of the study guide and its people, themes, questions, flashcards and quiz, only from the research notes.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "The work's title." },
      author: { type: "string", description: "Its author (empty for a topic)." },
      basis: { type: "string", description: "One sentence on how this was built, e.g. 'Built from public summaries and analysis (LitCharts, SparkNotes), not the full text of the book.'" },
      overview: { type: "string", description: "5 to 8 sentences: what the work is, what it does, why it matters, like a great TA would explain it." },
      structure: { type: "string", description: "How the work is divided, in its own terms (e.g. 'Seven numbered sections of prose poems, essays and images')." },
      gaps: { type: "array", items: { type: "string" }, description: "Anything the student would expect in the guide that the notes didn't cover." },
      people: { type: "array", items: { type: "object", properties: { name: { type: "string" }, role: { type: "string", description: "Who they are and why they matter, 1 to 2 sentences." } }, required: ["name", "role"] } },
      themes: { type: "array", items: { type: "object", properties: { theme: { type: "string" }, explanation: { type: "string", description: "2 to 3 sentences: how the work develops it, with where." } }, required: ["theme", "explanation"] } },
      questions: { type: "array", items: { type: "string" }, description: "8 to 12 discussion questions like a professor would ask in class or on an essay exam." },
      flashcards: { type: "array", items: { type: "object", properties: { q: { type: "string" }, a: { type: "string" } }, required: ["q", "a"] }, description: "15 to 30 flashcards: people, events, themes, terms, what happens where." },
      quiz: {
        type: "array",
        description: "10 multiple choice questions like a real exam (understand and apply, not just recall), 4 choices each.",
        items: { type: "object", properties: { q: { type: "string" }, choices: { type: "array", items: { type: "string" } }, correct: { type: "number" }, why: { type: "string" } }, required: ["q", "choices", "correct", "why"] },
      },
    },
    required: ["title", "author", "basis", "overview", "structure", "gaps", "people", "themes", "questions", "flashcards", "quiz"],
  },
};

/** Sections per AI call: about 1,000 output tokens each, well inside one answer's limit. */
export const SECTIONS_PER_CALL = 8;
export const UNFINISHED = "Milo couldn't finish this section. Ask him to redo it, or check the book itself.";

/** The "SECTION: <name>" blocks of the research notes, in order: the book's own divisions. (pure) */
export function noteSections(notes: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  const parts = notes.split(/^\s*SECTION:\s*/m).slice(1);
  for (const p of parts) {
    const [first, ...rest] = p.split("\n");
    // the next top-level block (PEOPLE:, THEMES:, CONTEXT:) ends the last section
    const body = rest.join("\n").split(/^\s*(?:PEOPLE|THEMES|CONTEXT):/m)[0].trim();
    if (first.trim()) out.push({ heading: first.trim().slice(0, 120), body });
  }
  return out;
}

const BUILD_RULES = `You build a study guide for a college student from research notes.
Use ONLY what the notes say. Never invent a chapter's contents, a character, an event or a quote. When the notes say NOT FOUND (or say nothing) about a section, still list it, leave its content empty and set gap: never fill it from guesswork.
Be detailed and organized, the way the work itself is organized. Plain words a student understands.
Quotes: only lines copied exactly from the notes, each at most 15 words, each with where it appears. Never more than two per section. Never reproduce long passages of the book.`;

const words = (s: string) => String(s ?? "").trim().split(/\s+/).filter(Boolean).length;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown, max = 40) => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, max) : []);

/** Make a model's guide safe to show: short attributed quotes only, every section real or marked as a gap, the
 *  "built from public summaries" line always there, lists capped. (pure) */
/** Letters and digits only, for checking a quote against the notes. */
const flat = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").trim();

/** `notes` = the research notes: a quote is kept only if it's really in them (no quote the model asserted on its own). */
export function cleanGuide(raw: Partial<Guide> & Record<string, unknown>, sources: { title: string; url: string }[] = [], live = true, notes = ""): Guide {
  const inNotes = flat(notes);
  const sections: GuideSection[] = (Array.isArray(raw.sections) ? raw.sections : [])
    .map((x) => {
      const s = (x ?? {}) as Partial<GuideSection>;
      const quotes = (Array.isArray(s.quotes) ? s.quotes : [])
        .map((q) => ({ text: str(q?.text).replace(/^["“”']+|["“”']+$/g, ""), where: str(q?.where) }))
        .filter((q) => q.text && q.where && words(q.text) <= MAX_QUOTE_WORDS && !!flat(q.text) && inNotes.includes(flat(q.text)))
        .slice(0, MAX_QUOTES_PER_SECTION);
      const sec: GuideSection = { heading: str(s.heading), summary: str(s.summary), events: strs(s.events), people: strs(s.people), themes: strs(s.themes), quotes };
      const empty = !sec.summary && !sec.events.length;
      if (empty || str(s.gap)) sec.gap = str(s.gap) || NOT_FOUND;
      // a "not found" section keeps no content the notes didn't have
      if (empty) sec.quotes = [];
      return sec;
    })
    .filter((s) => s.heading);
  const seen = new Set<string>();
  const srcs = sources.filter((s) => s.url && !seen.has(s.url) && seen.add(s.url)).slice(0, 12);
  const names = [...new Set(srcs.map((s) => hostName(s.url)).filter(Boolean))].slice(0, 4);
  const basisSaid = str(raw.basis);
  const basis = live
    ? /summar|analys|not the (?:full|complete|actual) (?:text|book)/i.test(basisSaid) && /not the (?:full|complete|actual|whole)/i.test(basisSaid)
      ? basisSaid
      : `Built from public summaries and analysis${names.length ? ` (${names.join(", ")})` : ""}, not the full text of the book.`
    : "Built from what Milo already knows about this book, not checked against sources and not from the full text. Check it against the book.";
  return {
    title: str(raw.title) || "Study guide",
    author: str(raw.author),
    basis,
    overview: str(raw.overview),
    structure: str(raw.structure),
    sections,
    people: (Array.isArray(raw.people) ? raw.people : []).map((p) => ({ name: str(p?.name), role: str(p?.role) })).filter((p) => p.name).slice(0, 40),
    themes: (Array.isArray(raw.themes) ? raw.themes : []).map((t) => ({ theme: str(t?.theme), explanation: str(t?.explanation) })).filter((t) => t.theme).slice(0, 15),
    questions: strs(raw.questions, 15),
    gaps: [...strs(raw.gaps, 10), ...(sections.some((s) => s.gap) ? [`Sections the sources didn't cover: ${sections.filter((s) => s.gap).map((s) => s.heading).join(", ")}.`] : [])],
    flashcards: (Array.isArray(raw.flashcards) ? raw.flashcards : []).map((c) => ({ q: str(c?.q), a: str(c?.a) })).filter((c) => c.q && c.a).slice(0, 40),
    quiz: (Array.isArray(raw.quiz) ? raw.quiz : [])
      .filter((q) => q && str(q.q) && Array.isArray(q.choices) && q.choices.length >= 2)
      .map((q) => ({ q: str(q.q), choices: q.choices.slice(0, 4).map(str), correct: Math.max(0, Math.min(Math.min(3, q.choices.length - 1), Math.round(Number(q.correct) || 0))), why: str(q.why) }))
      .slice(0, 10),
    sources: srcs,
  };
}

function hostName(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    const known: Record<string, string> = { "litcharts.com": "LitCharts", "sparknotes.com": "SparkNotes", "cliffsnotes.com": "CliffsNotes", "gradesaver.com": "GradeSaver", "shmoop.com": "Shmoop", "poetryfoundation.org": "Poetry Foundation", "en.wikipedia.org": "Wikipedia", "wikipedia.org": "Wikipedia" };
    return known[h] ?? h;
  } catch {
    return "";
  }
}

/** The guide as a note (Milo's Notes renders "# ", "## " and "- "). (pure) */
export function guideText(g: Guide): string {
  const out: string[] = [`# ${g.title}${g.author ? ` by ${g.author}` : ""}`, g.basis];
  if (g.overview) out.push("", "## Overview", g.overview);
  if (g.structure) out.push("", "## How the book is organized", g.structure);
  for (const s of g.sections) {
    out.push("", `## ${s.heading}`);
    if (s.summary) out.push(s.summary);
    if (s.events.length) out.push("Key events:", ...s.events.map((e) => `- ${e}`));
    if (s.people.length) out.push("People:", ...s.people.map((p) => `- ${p}`));
    if (s.themes.length) out.push("Themes:", ...s.themes.map((t) => `- ${t}`));
    if (s.quotes.length) out.push("Lines to know:", ...s.quotes.map((q) => `- "${q.text}" (${q.where})`));
    if (s.gap) out.push(`[GAP: ${s.gap}]`);
  }
  if (g.people.length) out.push("", "## Key people", ...g.people.map((p) => `- ${p.name}: ${p.role}`));
  if (g.themes.length) out.push("", "## Themes", ...g.themes.map((t) => `- ${t.theme}: ${t.explanation}`));
  if (g.questions.length) out.push("", "## Discussion questions", ...g.questions.map((q) => `- ${q}`));
  if (g.gaps.length) out.push("", "## What this guide doesn't cover", ...g.gaps.map((x) => `- ${x}`));
  if (g.sources.length) out.push("", "## Sources", ...g.sources.map((s) => `- ${s.title}: ${s.url}`));
  return out.join("\n");
}

type Block = { type: string; text?: string; content?: unknown; [k: string]: unknown };

/** Research notes for the guide: web search through Milo's own door, like the research box. */
async function researchNotes(input: string): Promise<{ ok: true; notes: string; sources: { title: string; url: string }[]; live: boolean } | { ok: false; text: string; needSubject?: boolean }> {
  const messages: { role: string; content: unknown }[] = [{ role: "user", content: input }];
  const sources: { title: string; url: string }[] = [];
  let notes = "";
  for (let turn = 0; turn < 4; turn++) {
    const res = await anthropic({ model: models.smart(), max_tokens: 12000, system: RESEARCH_SYSTEM, tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }], messages }).catch((e) => e as Error);
    if (res instanceof Error) return { ok: false, text: `I couldn't reach the internet: ${res.message}` };
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      // web search not turned on for this account: from what Milo knows, and the guide says so
      if (res.status === 400 && /web_search|web search|tool/i.test(detail)) return fromMemory(input);
      return { ok: false, text: (await limitText(new Response(detail, { status: res.status }))) ?? `I couldn't research that just now (${res.status}).` };
    }
    const data = (await res.json()) as { content?: Block[]; stop_reason?: string };
    const blocks = data.content ?? [];
    for (const b of blocks) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content))
        for (const r of b.content as { type?: string; url?: string; title?: string }[]) if (r?.type === "web_search_result" && r.url) sources.push({ url: r.url, title: r.title || r.url });
    }
    notes += blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    // a long search turn can pause: hand it back to carry on. Notes that hit the token limit are continued
    // (Dec 3 full run: Citizen's notes stopped partway through section VI, so VII was never in the guide).
    if (data.stop_reason === "pause_turn") messages.push({ role: "assistant", content: blocks });
    else if (data.stop_reason === "max_tokens") messages.push({ role: "assistant", content: blocks }, { role: "user", content: "Continue the notes from exactly where you stopped, mid-sentence if needed. Don't repeat anything or search again unless you must." });
    else break;
  }
  notes = notes.trim();
  if (/^NEED_SUBJECT\b/.test(notes) || /\bNEED_SUBJECT\s*$/.test(notes)) return { ok: false, text: "Which book or topic should I build the study guide for?", needSubject: true };
  if (notes.length < 200) return { ok: false, text: "I couldn't find enough on that to build a real guide. What's the exact title and author?" };
  return { ok: true, notes, sources, live: true };
}

async function fromMemory(input: string): Promise<{ ok: true; notes: string; sources: { title: string; url: string }[]; live: boolean } | { ok: false; text: string; needSubject?: boolean }> {
  const res = await anthropic({ model: models.smart(), max_tokens: 6000, system: `${RESEARCH_SYSTEM}\nYou can't search right now: write the notes only from what you reliably know, and write NOT FOUND wherever you are not sure.`, messages: [{ role: "user", content: input }] });
  if (!res.ok) return { ok: false, text: `I couldn't research that just now (${res.status}).` };
  const data = (await res.json()) as { content?: Block[] };
  const notes = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
  if (/NEED_SUBJECT/.test(notes)) return { ok: false, text: "Which book or topic should I build the study guide for?", needSubject: true };
  if (notes.length < 200) return { ok: false, text: "I couldn't find enough on that to build a real guide." };
  return { ok: true, notes, sources: [], live: false };
}

/**
 * Build the guide. `ask` = what the student said; `about` = what's in play when the words don't name it (the open
 * research topic, and what Milo found there). `progress` narrates (it takes a minute or two).
 */
export async function buildGuide(ask: string, opts: { about?: string; what?: MakeWhat; course?: string } = {}, progress: (t: string) => void = () => {}): Promise<GuideResult> {
  const t0 = Date.now();
  const input = [`The student asked: "${ask.slice(0, 600)}"`, opts.about ? `What they were just looking into with Milo (use it to tell which book or topic they mean):\n${opts.about.slice(0, 3000)}` : "", opts.course ? `Their class: ${opts.course}.` : ""].filter(Boolean).join("\n\n");
  progress("Researching it from summaries and analysis…");
  const r = await researchNotes(input);
  if (!r.ok) {
    bb("guide", "research_failed", { why: r.text.slice(0, 120), needSubject: !!r.needSubject });
    return r;
  }
  progress(`Building your guide from ${r.sources.length ? `${new Set(r.sources.map((s) => hostName(s.url))).size} sources` : "what I found"}…`);
  const system = `${persona()}\n${BUILD_RULES}${opts.course ? ` The class is ${opts.course}.` : ""}`;
  const head = r.notes.split(/^\s*SECTION:/m)[0].slice(0, 6000);
  const listed = noteSections(r.notes);
  const sectionsCall = (want: { heading: string; body: string }[] | null) =>
    callTool<{ sections?: unknown[] }>(
      {
        model: models.smart(),
        max_tokens: 12000,
        system,
        tools: [SECTIONS_TOOL],
        tool_choice: { type: "auto" },
        messages: [
          {
            role: "user",
            content: want
              ? `The student's request: "${ask.slice(0, 600)}"\n\nWrite exactly these sections, in this order:\n${want.map((w) => `- ${w.heading}`).join("\n")}\n\nResearch notes (your ONLY source):\n${head}\n\n${want.map((w) => `SECTION: ${w.heading}\n${w.body}`).join("\n\n").slice(0, 30000)}`
              : `The student's request: "${ask.slice(0, 600)}"\n\nWrite every section of the work, in its order.\n\nResearch notes (your ONLY source):\n${r.notes.slice(0, 40000)}`,
          },
        ],
      },
      SECTIONS_TOOL.name
    );
  const asSections = (d: { sections?: unknown[] } | null) => (Array.isArray(d?.sections) ? (d!.sections as Partial<GuideSection>[]) : []);
  const key = (h: string) => flat(String(h ?? ""));
  /** One batch: what came back, then one retry for anything it dropped, then a marked gap (never silently lost). */
  const batch = async (want: { heading: string; body: string }[]): Promise<Partial<GuideSection>[]> => {
    const got = new Map<string, Partial<GuideSection>>();
    const take = (list: Partial<GuideSection>[]) => list.forEach((x) => x?.heading && !got.has(key(x.heading)) && got.set(key(x.heading), x));
    const first = await sectionsCall(want);
    take(first.ok ? asSections(first.data) : []);
    const missing = want.filter((w) => !got.has(key(w.heading)));
    if (missing.length) {
      const again = await sectionsCall(missing);
      take(again.ok ? asSections(again.data) : []);
    }
    return want.map((w) => {
      const x = got.get(key(w.heading));
      return x ? { ...x, heading: w.heading } : { heading: w.heading, summary: "", events: [], people: [], themes: [], quotes: [], gap: UNFINISHED };
    });
  };
  const batches: { heading: string; body: string }[][] = [];
  for (let i = 0; i < listed.length; i += SECTIONS_PER_CALL) batches.push(listed.slice(i, i + SECTIONS_PER_CALL));
  const [front, ...parts] = await Promise.all([
    callTool<Record<string, unknown>>({ model: models.smart(), max_tokens: 9000, system, tools: [FRONT_TOOL], tool_choice: { type: "auto" }, messages: [{ role: "user", content: `The student's request: "${ask.slice(0, 600)}"\n\nResearch notes (your ONLY source):\n${r.notes.slice(0, 40000)}` }] }, FRONT_TOOL.name),
    ...(batches.length ? batches.map((b) => batch(b)) : [sectionsCall(null).then((x) => (x.ok ? asSections(x.data) : []))]),
  ]);
  const sections = (parts as Partial<GuideSection>[][]).flat();
  if (!front.ok && !sections.some((x) => x.summary)) {
    bb("guide", "build_failed", { why: front.ok ? "no sections" : front.text.slice(0, 120) });
    return { ok: false, text: "I couldn't finish building the guide. Try again in a minute." };
  }
  if (!sections.some((x) => str(x.summary) || (Array.isArray(x.events) && x.events.length))) {
    bb("guide", "build_failed", { why: "no section content" });
    return { ok: false, text: "I couldn't finish building the guide. Try again in a minute." };
  }
  const guide = cleanGuide({ ...(front.ok ? front.data : {}), sections } as Partial<Guide> & Record<string, unknown>, r.sources, r.live, r.notes);
  if (!guide.sections.length) return { ok: false, text: "I couldn't work out how that book is organized. What's the exact title and author?" };
  const text = guideText(guide);
  bb("guide", "built", { ms: Date.now() - t0, sections: guide.sections.length, batches: batches.length, gaps: guide.sections.filter((s) => s.gap).length, chars: text.length, cards: guide.flashcards.length, quiz: guide.quiz.length, sources: guide.sources.length, live: r.live, front: front.ok });
  return { ok: true, guide, text, live: r.live };
}
