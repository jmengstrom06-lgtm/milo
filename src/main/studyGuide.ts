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
    n: { type: "number", description: "Its number in the list you were given." },
    heading: { type: "string", description: "Its real name or number, as the book has it (as listed)." },
    summary: { type: "string", description: "4 to 8 sentences on what it covers / what happens. Empty if not found." },
    events: { type: "array", items: { type: "string" }, description: "The key events, episodes or scenes, one line each, in order." },
    people: { type: "array", items: { type: "string" }, description: "Who appears or speaks, with a few words on their part here." },
    themes: { type: "array", items: { type: "string" }, description: "Themes this section develops, a few words each." },
    quotes: { type: "array", items: { type: "object", properties: { text: { type: "string", description: "A line copied exactly from the notes, at most 15 words." }, where: { type: "string", description: "Where it appears / who says it." } }, required: ["text", "where"] }, description: "At most 2, only ones in the notes." },
    gap: { type: "string", description: "Only if the notes had nothing reliable on this section: say so." },
  },
  required: ["n", "heading", "summary", "events", "people", "themes", "quotes"],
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

/** At most this many sections in one guide; past it the guide says so (visibly). */
export const MAX_SECTIONS = 60;
/** At most this many section batches run at once (rate limits, cost). */
export const MAX_PARALLEL = 4;
/** Notes per batch, by section: a batch closes before this many characters, but a section is never cut. */
export const BATCH_CHARS = 24000;

const stripMd = (l: string) => l.replace(/^\s*#{1,6}\s*/, "").replace(/^\s*(?:\*\*|__)\s*/, "").replace(/\s*(?:\*\*|__)\s*$/, "").replace(/\*\*|__/g, "").trim();
/** The end of the sections: the notes' next top-level block ("PEOPLE:", "**THEMES:**", "## CONTEXT"). */
const AFTER_SECTIONS = /^(?:PEOPLE|THEMES|CONTEXT)\b\s*:?/i;
const KEYED = /^(?:SECTION\b\s*[:.\-]?|Section\s*:)\s*(.*)$/;
const NUMBERED = /^(?:Section|Part|Chapter|Book|Act|Canto|Letter|Story|Essay|Poem)\s+(?:[IVXLC]+|\d{1,3}|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Eleven|Twelve)\b/i;

/** The sections of the research notes, in order: the book's own divisions. Read tolerantly: "SECTION: I",
 *  "**SECTION: II**", "## SECTION: III", "### Section IV: The Body", "Section V:", "**Chapter 6 - Situations**",
 *  "Part 7. Grief". A numbered heading must be its own short line (a sentence that starts "Chapter 3 shows" isn't). (pure) */
export function noteSections(notes: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string[] }[] = [];
  let done = false;
  for (const raw of String(notes ?? "").split("\n")) {
    const line = stripMd(raw);
    if (done) break;
    if (out.length && AFTER_SECTIONS.test(line)) {
      done = true;
      continue;
    }
    const keyed = line.match(KEYED);
    const marked = /^\s*(?:#{1,6}\s|\*\*|__)/.test(raw);
    const numbered = NUMBERED.test(line) && line.length <= 80 && (marked || /:$/.test(line) || !/[.!?]$/.test(line) || /^\S+\s+\S+\.\s/.test(line)) && line.split(/\s+/).length <= 10;
    if (keyed && keyed[1] !== undefined && (keyed[1].trim() || marked)) {
      out.push({ heading: keyed[1].replace(/[:\s]+$/, "").trim() || `Section ${out.length + 1}`, body: [] });
      continue;
    }
    if (numbered) {
      out.push({ heading: line.replace(/[:\s]+$/, "").slice(0, 120), body: [] });
      continue;
    }
    if (out.length) out[out.length - 1].body.push(raw);
  }
  return out.map((x) => ({ heading: x.heading.slice(0, 120), body: x.body.join("\n").trim() }));
}

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
/** How many sections the notes' own STRUCTURE line says the work has ("Seven numbered sections", "27 chapters"),
 *  or null if it doesn't say. (pure) */
export function structureCount(notes: string): number | null {
  const line = String(notes ?? "").split("\n").map(stripMd).find((l) => /^STRUCTURE\b/i.test(l));
  if (!line) return null;
  const m = line.toLowerCase().match(/\b(\d{1,3}|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\s+(?:[a-z-]+\s+){0,2}?(?:sections?|chapters?|parts?|acts?|books?|cantos?|letters?|stories|essays|poems)\b/);
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  return m[1].split(/[- ]/).reduce((n, w) => n + (NUM_WORDS[w] ?? 0), 0) || null;
}

/** Sections into batches: at most SECTIONS_PER_CALL each and about BATCH_CHARS of notes, never splitting a section
 *  (a section bigger than that is a batch of its own, whole). (pure) */
export function planBatches<T extends { body: string }>(sections: T[], maxChars = BATCH_CHARS, maxPer = SECTIONS_PER_CALL): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const x of sections) {
    if (cur.length && (cur.length >= maxPer || size + x.body.length > maxChars)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(x);
    size += x.body.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Run at most `n` at once, results in order. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

/** The longest run of words from the notes a field may copy. Longer runs are cut to this and marked. */
export const MAX_VERBATIM_WORDS = 15;
/** Trim any run of more than 15 words copied word for word from the notes, and mark it "[trimmed]". (pure) */
export function trimVerbatim(text: string, notes: string): string {
  const src = String(text ?? "");
  const nw = flat(notes).split(" ").filter(Boolean);
  if (nw.length <= MAX_VERBATIM_WORDS || !src.trim()) return src;
  const n = MAX_VERBATIM_WORDS + 1;
  const grams = new Set<string>();
  for (let i = 0; i + n <= nw.length; i++) grams.add(nw.slice(i, i + n).join(" "));
  const toks = src.split(/(\s+)/); // words and the spaces between them
  const words: { tok: number; w: string }[] = [];
  toks.forEach((t, k) => {
    const w = flat(t);
    if (w && !/^\s+$/.test(t)) for (const part of w.split(" ")) words.push({ tok: k, w: part });
  });
  const drop = new Set<number>();
  const mark = new Set<number>();
  let i = 0;
  while (i + n <= words.length) {
    if (!grams.has(words.slice(i, i + n).map((x) => x.w).join(" "))) {
      i++;
      continue;
    }
    let j = i + n; // the run is words[i .. j-1]
    while (j < words.length && grams.has(words.slice(j - n + 1, j + 1).map((x) => x.w).join(" "))) j++;
    const keepTo = words[i + MAX_VERBATIM_WORDS - 1].tok;
    mark.add(keepTo);
    for (let k = keepTo + 1; k <= words[j - 1].tok; k++) drop.add(k);
    i = j;
  }
  if (!mark.size) return src;
  return toks
    .map((t, k) => (drop.has(k) ? "" : mark.has(k) ? `${t}… [trimmed]` : t))
    .join("")
    .replace(/\s{2,}/g, " ")
    .trim();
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
  const inNotes = ` ${flat(notes)} `;
  const trim = (x: string) => (notes ? trimVerbatim(x, notes) : x);
  const sections: GuideSection[] = (Array.isArray(raw.sections) ? raw.sections : [])
    .map((x) => {
      const s = (x ?? {}) as Partial<GuideSection>;
      const quotes = (Array.isArray(s.quotes) ? s.quotes : [])
        .map((q) => ({ text: str(q?.text).replace(/^["“”']+|["“”']+$/g, ""), where: str(q?.where) }))
        .filter((q) => q.text && q.where && words(q.text) <= MAX_QUOTE_WORDS && !!flat(q.text) && inNotes.includes(` ${flat(q.text)} `))
        .slice(0, MAX_QUOTES_PER_SECTION);
      const sec: GuideSection = { heading: str(s.heading), summary: trim(str(s.summary)), events: strs(s.events).map(trim), people: strs(s.people), themes: strs(s.themes), quotes };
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
    overview: trim(str(raw.overview)),
    structure: str(raw.structure),
    sections,
    people: (Array.isArray(raw.people) ? raw.people : []).map((p) => ({ name: str(p?.name), role: str(p?.role) })).filter((p) => p.name).slice(0, 40),
    themes: (Array.isArray(raw.themes) ? raw.themes : []).map((t) => ({ theme: str(t?.theme), explanation: str(t?.explanation) })).filter((t) => t.theme).slice(0, 15),
    questions: strs(raw.questions, 15),
    gaps: [...strs(raw.gaps, 10), ...(sections.some((s) => s.gap) ? [`Sections the sources didn't cover: ${sections.filter((s) => s.gap).map((s) => s.heading).join(", ")}.`] : [])],
    flashcards: (Array.isArray(raw.flashcards) ? raw.flashcards : []).map((c) => ({ q: trim(str(c?.q)), a: trim(str(c?.a)) })).filter((c) => c.q && c.a).slice(0, 40),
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
type Notes = { ok: true; notes: string; sources: { title: string; url: string }[]; live: boolean; truncated: boolean; thread: { role: string; content: unknown }[] };
async function researchNotes(input: string): Promise<Notes | { ok: false; text: string; needSubject?: boolean }> {
  const messages: { role: string; content: unknown }[] = [{ role: "user", content: input }];
  const sources: { title: string; url: string }[] = [];
  let notes = "";
  let truncated = false;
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
    truncated = data.stop_reason === "max_tokens";
    if (data.stop_reason === "pause_turn") messages.push({ role: "assistant", content: blocks });
    else if (truncated) messages.push({ role: "assistant", content: blocks }, { role: "user", content: "Continue the notes from exactly where you stopped, mid-sentence if needed. Don't repeat anything or search again unless you must." });
    else {
      messages.push({ role: "assistant", content: blocks });
      break;
    }
  }
  notes = notes.trim();
  if (/^NEED_SUBJECT\b/.test(notes) || /\bNEED_SUBJECT\s*$/.test(notes)) return { ok: false, text: "Which book or topic should I build the study guide for?", needSubject: true };
  if (notes.length < 200) return { ok: false, text: "I couldn't find enough on that to build a real guide. What's the exact title and author?" };
  return { ok: true, notes, sources, live: true, truncated, thread: messages };
}

/** One more research turn in the same thread (the sections the notes left out). Its text, or "" if it failed. */
async function moreNotes(r: Notes, ask: string): Promise<string> {
  const thread = [...r.thread, { role: "user", content: ask }];
  const res = await anthropic({ model: models.smart(), max_tokens: 12000, system: RESEARCH_SYSTEM, ...(r.live ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }] } : {}), messages: thread }).catch(() => null);
  if (!res?.ok) return "";
  const data = (await res.json().catch(() => ({}))) as { content?: Block[] };
  return (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
}

async function fromMemory(input: string): Promise<Notes | { ok: false; text: string; needSubject?: boolean }> {
  const res = await anthropic({ model: models.smart(), max_tokens: 6000, system: `${RESEARCH_SYSTEM}\nYou can't search right now: write the notes only from what you reliably know, and write NOT FOUND wherever you are not sure.`, messages: [{ role: "user", content: input }] });
  if (!res.ok) return { ok: false, text: `I couldn't research that just now (${res.status}).` };
  const data = (await res.json()) as { content?: Block[] };
  const notes = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
  if (/NEED_SUBJECT/.test(notes)) return { ok: false, text: "Which book or topic should I build the study guide for?", needSubject: true };
  if (notes.length < 200) return { ok: false, text: "I couldn't find enough on that to build a real guide." };
  return { ok: true, notes, sources: [], live: false, truncated: false, thread: [{ role: "user", content: input }, { role: "assistant", content: notes }] };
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
  // the book's own sections, read from the notes; fewer than the notes' STRUCTURE says (or none): ask once more
  let notes = r.notes;
  let listed = noteSections(notes);
  const expected = structureCount(notes);
  if (!listed.length || (expected && listed.length < expected)) {
    progress("Finding the sections my notes left out…");
    const have = listed.map((x) => x.heading).join(", ");
    const more = await moreNotes(
      r,
      listed.length
        ? `Your STRUCTURE says ${expected} sections but the notes have SECTION blocks for only ${listed.length} (${have.slice(0, 600)}). Write the SECTION blocks that are missing, in the book's order, in the same format ("SECTION: <its real name>" then the notes). Write NOT FOUND under any you can't find.`
        : `Your notes have no SECTION blocks. Write one "SECTION: <its real name>" block for every part / section / chapter of the work, in order, with the notes for each (NOT FOUND if you can't find it).`
    );
    if (more) {
      notes = `${notes}\n${more}`;
      const again = noteSections(more);
      // the retry's blocks go where they belong: after what we had (the prompt asks for the missing ones in order)
      listed = listed.length ? [...listed, ...again.filter((x) => !listed.some((y) => flat(y.heading) === flat(x.heading)))] : again;
    }
  }
  if (!listed.length) {
    bb("guide", "no_sections", { chars: notes.length });
    return { ok: false, text: "I couldn't work out how that book is divided, so I didn't guess. What's the exact title and author?" };
  }
  const notesList: string[] = [];
  // still fewer than the book has: visible gaps, never a silent drop
  if (expected && listed.length < expected) {
    for (let k = listed.length + 1; k <= Math.min(expected, MAX_SECTIONS); k++) listed.push({ heading: `Section ${k} (not in my notes)`, body: "NOT FOUND" });
    notesList.push(`My notes had ${listed.length - (expected - Math.min(expected, MAX_SECTIONS))} of the book's ${expected} sections; the ones marked "not in my notes" are missing.`);
  }
  if (listed.length > MAX_SECTIONS) {
    notesList.push(`This book has ${listed.length} sections. This guide covers the first ${MAX_SECTIONS}; ask Milo for the rest.`);
    listed = listed.slice(0, MAX_SECTIONS);
  }
  if (r.truncated) notesList.push("Milo's research notes were cut off at the end, so the last part of the book may be missing.");

  progress(`Building your guide from ${r.sources.length ? `${new Set(r.sources.map((x) => hostName(x.url))).size} sources` : "what I found"}…`);
  const system = `${persona()}\n${BUILD_RULES}${opts.course ? ` The class is ${opts.course}.` : ""}`;
  const head = notes.split(/^\s*(?:#{1,6}\s*)?(?:\*\*)?SECTION\b/im)[0].slice(0, 6000);
  const numbered = listed.map((x, i) => ({ ...x, n: i + 1 }));
  const sectionsCall = (want: typeof numbered) =>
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
            content: `The student's request: "${ask.slice(0, 600)}"\n\nWrite exactly these sections, in this order, each with its number as n:\n${want.map((w) => `${w.n}. ${w.heading}`).join("\n")}\n\nResearch notes (your ONLY source):\n${head}\n\n${want.map((w) => `SECTION ${w.n}: ${w.heading}\n${w.body}`).join("\n\n")}`,
          },
        ],
      },
      SECTIONS_TOOL.name
    );
  const asSections = (d: { sections?: unknown[] } | null) => (Array.isArray(d?.sections) ? (d!.sections as (Partial<GuideSection> & { n?: number })[]) : []);
  /** One batch: matched by number (two "Chapter 1"s never collide), else by heading in order; one retry for anything
   *  it dropped; then a marked gap (never silently lost). */
  const batch = async (want: typeof numbered): Promise<Partial<GuideSection>[]> => {
    const got = new Map<number, Partial<GuideSection>>();
    const take = (list: (Partial<GuideSection> & { n?: number })[], from: typeof numbered) => {
      const free = from.filter((w) => !got.has(w.n));
      for (const x of list) {
        if (!x) continue;
        const byN = typeof x.n === "number" ? free.find((w) => w.n === x.n) : undefined;
        const w = byN ?? free.find((y) => !got.has(y.n) && flat(y.heading) === flat(String(x.heading ?? "")));
        if (w && !got.has(w.n)) got.set(w.n, x);
      }
    };
    const first = await sectionsCall(want);
    take(first.ok ? asSections(first.data) : [], want);
    const missing = want.filter((w) => !got.has(w.n));
    if (missing.length) {
      const again = await sectionsCall(missing);
      take(again.ok ? asSections(again.data) : [], missing);
    }
    return want.map((w) => {
      const x = got.get(w.n);
      if (w.body.trim() === "NOT FOUND") return { heading: w.heading, summary: "", events: [], people: [], themes: [], quotes: [], gap: NOT_FOUND };
      return x ? { ...x, heading: w.heading } : { heading: w.heading, summary: "", events: [], people: [], themes: [], quotes: [], gap: UNFINISHED };
    });
  };
  const batches = planBatches(numbered);
  const [front, parts] = await Promise.all([
    callTool<Record<string, unknown>>({ model: models.smart(), max_tokens: 9000, system, tools: [FRONT_TOOL], tool_choice: { type: "auto" }, messages: [{ role: "user", content: `The student's request: "${ask.slice(0, 600)}"\n\nResearch notes (your ONLY source):\n${notes.slice(0, 40000)}` }] }, FRONT_TOOL.name),
    pool(batches, MAX_PARALLEL, batch),
  ]);
  const sections = parts.flat();
  if (!sections.some((x) => str(x.summary) || (Array.isArray(x.events) && x.events.length))) {
    bb("guide", "build_failed", { why: front.ok ? "no section content" : front.text.slice(0, 120) });
    return { ok: false, text: "I couldn't finish building the guide. Try again in a minute." };
  }
  const guide = cleanGuide({ ...(front.ok ? front.data : {}), sections } as Partial<Guide> & Record<string, unknown>, r.sources, r.live, notes);
  guide.gaps = [...notesList, ...guide.gaps];
  const text = guideText(guide);
  bb("guide", "built", { ms: Date.now() - t0, sections: guide.sections.length, batches: batches.length, expected, gaps: guide.sections.filter((s) => s.gap).length, chars: text.length, cards: guide.flashcards.length, quiz: guide.quiz.length, sources: guide.sources.length, live: r.live, front: front.ok });
  return { ok: true, guide, text, live: r.live };
}
