// "Do it for me": read the assignment (assignmentOpen.ts), decide what kind of work it is, and use the tool
// made for that kind, never clicking around a website:
//   writing (essay, paper, journal, reflection, report, memo) -> written into a Google Doc from the brief
//   problems (problem set, worksheet, questions to answer)    -> answers with work shown, in a Google Doc
//   discussion -> the discussion panel     quiz -> worked through on screen (never submitted)
//   other (a presentation, a site outside D2L) -> the step-by-step plan, honestly labeled
// Turning it in is always the student's click. The routing is pure (tested).

import { log as bb } from "./blackbox";
import { callClaude, callTool, persona } from "./brain";
import { fileBase64 } from "./d2l";
import { models } from "./gateway";
import { docsBatch, docsCreate } from "./google";
import type { What } from "./costPlan";
import { noJob, type AsBig } from "./monthWords";
import { pdfPages } from "./officeText";
import { MARKER, UNCHECKED, UNKNOWN, UNPLACED, WHOLE_SPOT } from "./paperFormat";
import type { OpenedAssignment } from "./assignmentOpen";
import type { Style } from "./paperFormat";

export type WorkType = "writing" | "problems" | "discussion" | "quiz" | "other";
/** The kinds the student can be asked to pick between. */
export type Choice = "writing" | "problems" | "other";
/** `ask` set = Milo isn't sure what kind of work this is, so the student is asked (never a guess). `type` is then only a
 *  placeholder (the first choice) and must not be acted on. */
export type Sorted = { type: WorkType; topic: string; words: number; style: Style; kind: "paper" | "essay" | "report"; sources: boolean; why: string; ask?: [Choice, Choice] };

const SORT_TOOL = {
  name: "assignment_type",
  description: "What kind of work this assignment is.",
  input_schema: {
    type: "object",
    properties: {
      type: {
        type: "string",
        enum: ["writing", "problems", "other"],
        description:
          "writing = the deliverable is written prose (essay, paper, research paper, journal entries, reflection, report, memo, response, summary, analysis). problems = answering given questions or problems (problem set, worksheet, homework questions, calculations, short answers). other = anything else (slides/presentation, video, group project, a lab done in person, work on an outside website/app).",
      },
      topic: { type: "string", description: "What it's about, in a few words." },
      words: { type: "number", description: "Target length in words if stated or implied (pages x 275). 0 if unknown." },
      style: { type: "string", enum: ["MLA", "APA", "Chicago", "none"] },
      kind: { type: "string", enum: ["paper", "essay", "report"] },
      sources: { type: "boolean", description: "Does it ask for research or citations?" },
      why: { type: "string", description: "One short sentence." },
    },
    required: ["type", "topic", "words", "style", "kind", "sources", "why"],
  },
};

/** D2L already says what quizzes and discussions are; assignments get read. (pure part) */
export function sortedFrom(a: Pick<OpenedAssignment, "kind" | "name">, raw: Partial<Record<keyof Sorted, unknown>> | null): Sorted {
  if (a.kind === "quiz" || a.kind === "discussion") return { type: a.kind, topic: a.name, words: 0, style: "MLA", kind: "paper", sources: false, why: `D2L lists it as a ${a.kind}` };
  const type = (["writing", "problems", "other"] as const).includes(raw?.type as never) ? (raw!.type as WorkType) : "other";
  const words = Math.max(0, Math.min(6000, Math.round(Number(raw?.words) || 0)));
  const style = (["MLA", "APA", "Chicago"] as const).includes(raw?.style as never) ? (raw!.style as Style) : "MLA";
  const kind = (["paper", "essay", "report"] as const).includes(raw?.kind as never) ? (raw!.kind as Sorted["kind"]) : "paper";
  return { type, topic: String(raw?.topic || a.name).slice(0, 160), words: words || 800, style, kind, sources: !!raw?.sources, why: String(raw?.why || "").slice(0, 200) };
}

/** Homework that lives on a publisher's site is done there, not in a doc. (pure) */
// Platforms only, never a publisher's name alone: a syllabus listing a Cengage or Pearson textbook is not homework on their
// site (Nov 29 bench: "Cengage" in the required texts sent a writing journal to "can't do this one").
export const OUTSIDE_SITE = /\b(mylab|mastering (physics|chemistry|biology|a&p|engineering|biology|astronomy|geology)|connect(ed)? (homework|assignment)|mcgraw[- ]?hill connect|webassign|aleks|macmillan achieve|achieve (homework|assignment)|sapling|mindtap|cengage (unlimited|mindtap|owl)|wileyplus|pearson (mylab|mastering|revel)|revel|knewton|zybooks|top ?hat|perusall|packback|labster|smartbook)\b/i;

const WRITING = /\b(journal(ing)?|essay|paper|reflection|reflective|report|memo|summary|response paper|analysis paper|proposal|policy brief|literature review|annotated bibliography|narrative|letter|blog post|op-?ed|case (study|analysis)|research assignment|write[- ]?up|position paper|critique|book review|article review)\b/i;
const PROBLEMS = /\b(problem set|problems? \d|worksheet|exercises?\s+[a-z]?\d|homework \d+|questions? \d+(\s*-\s*\d+)?|calculat(e|ions)|solve|show (all )?(your )?work|journal entries and the trial balance)\b/i;
const NOT_WRITTEN = /\b(slides?|presentation|powerpoint|video|record(ing)?|podcast|poster|in[- ]class|in person|lab (practical|session)|spreadsheet|excel)\b/i;
// A short-answer question set, only when it is beyond doubt (Dec 11, Jake chose "sure cases only" + "ask twice"):
// the NAME says short answer AND items 1 and 2 are printed on the page as questions, with no page or word count
// (a word count is a written piece). Anything less sure goes to the AI, asked twice. No word lists about the topic:
// three rounds of review showed those keep leaking (Dec 11 agent team). Whatever lands here is safe either way:
// solveText never makes up the student's own life (personal questions get a highlighted spot) and says what's
// missing when a question needs a reading, figure or data it doesn't have.
// (Two review rounds, Dec 11: a word list can't tell "describe a time you led a team" from "describe a time you would
// use a t-test". So nothing here decides what's personal; the rule only steps aside, and the check after writing is AI.)
const SHORT_ANSWER_NAME = /\bshort[- ]answers?\b/i;
const LENGTH = /\b\d{1,4}\+?\s*(?:-|–|to)?\s*(?:\d{1,4}\+?\s*)?(?:words?|pages?)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)[- ]pages?\b|\bdouble[- ]spaced\b|\b(?:word|page) (?:count|limit)\b/i;
// Never "beyond doubt" (left to the AI, asked twice): graded or timed exams, and work about other people. Leaving a case
// to the AI only costs a call, so this list errs wide. (Dec 11 review)
const NOT_SURE = /\b(exams?|midterms?|finals?|quiz(zes)?|tests?|closed[- ]book|open[- ]book|proctor(ed|ing)?|timed|time limit|peers?|partners?|classmates?|group members?|your group|your team|discussion board|post (?:your|it|them)|reply to|handwrit(e|ten)|bring (?:it|them|your)|interview|in connect)\b/i;
// Anything said to the student ("you", "your") other than how to answer: maybe about them, so not beyond doubt.
const HOW_TO_ANSWER = /\b(?:in your own words|your (?:answers?|responses?|work|(?:text)?books?|notes|readings?|sources?)|you (?:may|can|should|must) (?:use|cite|consult|refer to|show))\b/gi;
const TO_STUDENT = /\b(?:you|your|yours|yourself|you've|you're)\b/i;
const NUMBER_MARK = /(?:^|\n|\s)(\d{1,2})[.)]\s+/g;
// A printed question: it has a "?", or it opens with an asking verb ("Define...", "Explain..."). "Do not use notes" is a rule.
const ASKING_VERB = /^(?:define|explain|describe|identify|compare|contrast|summarize|distinguish|outline|calculate|determine|discuss|list|name|give)\b/i;
/** Items 1 and 2 printed in the text, each one a question. One pass over the number marks. (pure) */
export function printedQuestions(body: string): boolean {
  const marks = [...body.matchAll(NUMBER_MARK)].map((m) => ({ n: Number(m[1]), at: m.index! + m[0].length }));
  const i = marks.findIndex((m, k) => m.n === 1 && marks[k + 1]?.n === 2);
  if (i < 0) return false;
  const item = (k: number) => body.slice(marks[k].at, Math.min(marks[k + 1] ? marks[k + 1].at : body.length, marks[k].at + 400)).trim();
  const isQuestion = (t: string) => ASKING_VERB.test(t) || /\?/.test(t.split("\n")[0]);
  return isQuestion(item(i)) && isQuestion(item(i + 1));
}
/** Sure cases decided by rules, so one flaky AI answer can't send Milo down the wrong path. Null = needs a look. (pure) */
export function ruleSort(name: string, text: string): WorkType | null {
  const head = `${name} ${text.slice(0, 4000)}`;
  if (OUTSIDE_SITE.test(name) || NOT_WRITTEN.test(name)) return "other";
  if (WRITING.test(name)) return "writing"; // "Journaling/Research Assignment" is writing whatever the syllabus mentions
  if (OUTSIDE_SITE.test(head)) return "other";
  if (PROBLEMS.test(name)) return "problems";
  if (WRITING.test(head) && !PROBLEMS.test(head) && !NOT_WRITTEN.test(head)) return "writing";
  if (PROBLEMS.test(head) && !WRITING.test(head)) return "problems";
  const body = text.slice(0, 8000);
  if (SHORT_ANSWER_NAME.test(name) && printedQuestions(body) && !LENGTH.test(`${name} ${body}`) && !NOT_SURE.test(`${name} ${body}`) && !NOT_WRITTEN.test(body) && !TO_STUDENT.test(body.replace(HOW_TO_ANSWER, ""))) return "problems";
  return null;
}

/** What the app may remember as "the assignment we're working on": nothing while the student is being asked what kind of
 *  work it is (the sort then holds only a placeholder kind, and write / solve must never run on it). Their tap sends the
 *  route again with the kind, and that is remembered. (pure) */
export const keepIfSure = <T>(s: Sorted, opened: T): T | null => (s.ask ? null : opened);

export async function sortAssignment(a: OpenedAssignment): Promise<Sorted> {
  if (a.kind !== "assignment") return sortedFrom(a, null);
  const sure = ruleSort(a.name, a.text);
  if (sure === "other" && OUTSIDE_SITE.test(`${a.name} ${a.text.slice(0, 4000)}`)) return sortedFrom(a, { type: "other", topic: a.name, why: "done on an outside homework site" });
  if (sure) {
    bb("assignment", "sorted", { type: sure, by: "rules" });
    return sortedFrom(a, { type: sure, topic: a.name, why: "rules" });
  }
  return aiSort(a);
}

type Raw = Partial<Record<keyof Sorted, unknown>>;
/** One sorter answer, or null if it didn't answer. */
async function askSorter(a: OpenedAssignment, model: string): Promise<Raw | null> {
  const r = await callTool<Record<string, unknown>>(
    {
      what: "homework",
      model,
      max_tokens: 500,
      system: "You sort a college assignment by the kind of work it needs. Read what it asks for, not just its title.",
      tools: [SORT_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: a.text.slice(0, 10000) }],
    },
    SORT_TOOL.name
  ).catch(() => null);
  const d = r?.ok ? (r.data as Raw) : null;
  return d && (["writing", "problems", "other"] as const).includes(d.type as never) ? d : null;
}
/** The most likely other kind, when only one answer came back. (pure) */
const LIKELY_OTHER: Record<Choice, Choice> = { writing: "problems", problems: "writing", other: "writing" };
/** The AI decides only when two answers agree (Dec 11: one flaky answer sent a short-answer set to "other" in 2 of 10
 *  runs). Two fast answers at once (no extra wait). Jake's rule (Dec 19): when they differ, or one or both are missing,
 *  there is no third call and no silent default: the student is asked, with the two likeliest kinds. (exported for tests) */
export async function aiSort(a: OpenedAssignment): Promise<Sorted> {
  const [x, y] = await Promise.all([askSorter(a, models.fast()), askSorter(a, models.fast())]);
  if (x && y && x.type === y.type) {
    const s = sortedFrom(a, x);
    bb("assignment", "sorted", { type: s.type, by: "ai-agree", why: s.why.slice(0, 80) });
    return s;
  }
  const heard = [x, y].filter((v): v is Raw => !!v).map((v) => v.type as Choice);
  const ask: [Choice, Choice] = heard.length === 2 ? [heard[0], heard[1]] : heard.length === 1 ? [heard[0], LIKELY_OTHER[heard[0]]] : ["writing", "problems"];
  bb("assignment", "sorted", { by: "ask-student", votes: [x, y].map((v) => (v ? String(v.type) : "none")).join(","), ask: ask.join(",") });
  return { ...sortedFrom(a, { type: ask[0], topic: a.name, why: "not sure" }), ask };
}

/** Problem sets and worksheets: every answer with the work shown, in a Google Doc. Spots only the student can
 *  fill ([YOUR EXAMPLE: ...], [CHECK: ...]) are bright yellow and bold, like in papers. */
export async function solveToDoc(portal: string, a: OpenedAssignment, big: AsBig = noJob): Promise<{ ok: true; url: string; title: string; answered: number; spots: number; highlighted: boolean } | { ok: false; text: string }> {
  const docs: unknown[] = [], b64s: string[] = [];
  for (const u of a.pdfs ?? []) {
    const b64 = await fileBase64(portal, u, 8e6).catch(() => null);
    if (b64) b64s.push(b64), docs.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } });
  }
  return big(await pdfPages(b64s), async () => {
    const s = await solveText(a, docs);
    if (!s.ok) return s;
    const body = s.body;
    const title = `${a.name} (answers)`;
    const text = `${a.name}\n${a.course.name}\n\n${body}\n`;
    const d = await docsCreate(title, text);
    const marks = markerRequests(text, 1);
    // (the bracketed words are there either way; only the color can be lost)
    const highlighted = marks.length ? await docsBatch(d.id, marks).then(() => true, () => false) : false;
    const answered = answeredCount(body);
    bb("assignment", "solved", { chars: body.length, answered, pdfs: docs.length, spots: s.spots });
    return { ok: true, url: d.url, title, answered, spots: s.spots, highlighted };
  });
}
/** Yellow, bold highlights for every spot the student must look at, for text inserted at `start`. (pure) */
export function markerRequests(text: string, start: number): unknown[] {
  return [...text.matchAll(MARKER)].map((m) => ({
    updateTextStyle: { range: { startIndex: start + (m.index ?? 0), endIndex: start + (m.index ?? 0) + m[0].length }, textStyle: { bold: true, backgroundColor: { color: { rgbColor: { red: 1, green: 0.9, blue: 0.2 } } } }, fields: "bold,backgroundColor" },
  }));
}
/** How many numbered answers the work has. (pure) */
export const answeredCount = (body: string) => (body.match(/^\s*(?:\*\*)?\s*(?:\d+[.)]|[a-z][.)]|Q\d+)/gim) ?? []).length;
/** How many spots the student has to fill or check. (pure) */
export const spotCount = (body: string) => (body.match(MARKER) ?? []).length;

// Never a made-up personal answer (CLAUDE.md: never invent anything personal). Word lists failed two reviews (Dec 11),
// so after writing, an AI reads the answers and copies out, word for word, any sentence that states something about
// the student's own life. Each one stays where it is, inside a yellow [CHECK: ...]. Made-up personal facts are almost
// always first person ("I", "my", "we"), so the check only runs when the answers say that outside a [...] spot.
// (capitals too: "My team fell apart", "We fell behind". Lowercase "us" only: "US" is the country.)
const FIRST_PERSON = /\b(?:I|I'm|I've|I'd|I'll|[Mm]e|[Mm]y|[Mm]ine|[Mm]yself|[Ww]e|[Ww]e're|[Ww]e've|[Oo]ur|[Oo]urs|us)\b/;
/** The answers outside any [...] spot. (pure) */
const outsideSpots = (t: string) => t.replace(/\[[^\]]*\]/g, " ");
/** Does the work say anything in first person outside a spot? (pure) */
export const speaksAsStudent = (body: string) => FIRST_PERSON.test(outsideSpots(body));
/** Run the after-writing check? When the answers speak as the student, or the questions talk to the student (a made-up
 *  answer can be written with no "I": "As a finance major at TCU, ..."). (pure) */
export const needsPersonalCheck = (questions: string, body: string) => speaksAsStudent(body) || TO_STUDENT.test(questions.replace(HOW_TO_ANSWER, ""));
export const MADE_UP_CHECK = `[CHECK: ${UNKNOWN}. Keep it only if it's true, or replace it with your own: `;
// What a quote and the answers are compared on: curly quotes straight, every run of spaces or line breaks one space,
// no leading "2." or "**2.**", no trailing "..." (a model quoting text rarely copies those exactly: Dec 11 review).
const SPACE = /[\s\u00a0]/;
const straight = (c: string) => (c === "\u2018" || c === "\u2019" ? "'" : c === "\u201c" || c === "\u201d" ? '"' : c);
/** The text compared, and for each of its characters the index in the original. (pure) */
function normalized(t: string): { s: string; at: number[] } {
  let s = "";
  const at: number[] = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (SPACE.test(c)) {
      if (at.length && !SPACE.test(t[i - 1])) (s += " "), at.push(i); // (looking at t, not at the growing s: that was slow on long text)
      continue;
    }
    s += straight(c);
    at.push(i);
  }
  return { s, at };
}
const quoteText = (q: string) => normalized(q.replace(/^\s*(?:\*\*)?\s*(?:Q\s?)?\(?\d{1,2}[.):]\)?\s*(?:\*\*)?\s*/i, "").replace(/(?:\.\.\.|\u2026)\s*$/, "")).s.trim();
// A sentence that holds a spot: do the words around the spot only lead into it ("For me it was [YOUR EXAMPLE: ...]")? Word lists
// can't find every made-up fact, so they only ever say what may stay unmarked, and anything in doubt is marked.
const LINKS = /^(?:was|is|were|are|am|be|been|at|with|in|on|of|from|by|about|to|for)$/i;
const A_LIFE = /\b(?:dad|father|mom|mum|mother|parents?|brothers?|sisters?|siblings?|grand(?:ma|pa|mother|father|parents?)|aunt|uncle|cousins?|sons?|daughters?|kids?|child|children|baby|wife|husband|boyfriend|girlfriend|family|friends?|roommates?|neighbors?|coach|boss|teacher|professor|dog|cat|team|club|job|work(?:ed|ing)?|internship|played|volunteered|joined|hired|fired|quit|moved|died|death|funeral|born|married|wedding|divorced?|pregnant|graduated|won|lost|accident|crash(?:ed)?|injur(?:y|ed)|sick|cancer|surgery|hospital|arrested|bullied)\b/i;
// "I kept bees", "we once worked nights": something they did. (Not what they felt, noticed or learned: that only leads in)
const I_DID = /\b(?:I|[Ww]e)\s+(?:(?:once|also|always|never|just|then|often|[a-z]+ly)\s+)?(?!(?:noticed|realized|learned|wanted|needed|liked|loved|believed|agreed|changed|remembered|experienced|observed|witnessed|used|mentioned|described)\b)(?:[a-z]+ed|kept|went|took|made|ran|gave|built|sold|bought|drove|taught|wrote|left|spent|swam|fought|broke|stole|grew|began|met|sang|rode|flew|ate|drank|slept|caught|threw|hit|held|paid|led|stood)\b/;
const NUMBER = /\p{N}|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|hundreds?|thousands?|dozens?)\b/iu;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'\u2019-]*/gu;
/** `parts` is what stands before the first spot, between two, and after the last. (pure) */
function onlyLeadsIn(parts: string[]): boolean {
  return parts.every((p, i) => {
    const words = [...p.matchAll(WORD)], last = words.at(-1);
    if (!last) return true;
    if (A_LIFE.test(p) || I_DID.test(p) || NUMBER.test(p)) return false;
    // a capital inside the sentence is a name. (The sentence's own first letter is not)
    if (words.some(([w], k) => !/^I(?:['\u2019](?:m|ve|d|ll))?$/.test(w) && /\p{Lu}/u.test(i || k ? w : w.slice(1)))) return false;
    if (words.length > (i ? 4 : 8)) return false;
    if (i === parts.length - 1) return true;
    const end = p.slice((last.index ?? 0) + last[0].length);
    return !/[,;\u2014]/.test(p) && (words.length <= 4 || end.includes(":") || (LINKS.test(last[0]) && !/[.!?]/.test(end)));
  });
}
/** Wrap every place each copied sentence appears in the answers (outside an existing spot) in a yellow CHECK. A spot inside
 *  the sentence stays as it is: only the words around it are wrapped, and not when they only lead into it. Returns how many
 *  were placed and which quotes could not be found. (pure) */
export function markMadeUp(body: string, sentences: string[]): { body: string; marked: number; missed: string[] } {
  let out = body;
  let marked = 0;
  const missed: string[] = [];
  for (const raw of [...new Set(sentences.map((x) => String(x).trim()))].sort((a, b) => b.length - a.length)) {
    const q = quoteText(raw);
    if (q.length < 6) continue;
    const n = normalized(out);
    const spots = [...out.matchAll(WHOLE_SPOT)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length] as const);
    const wrap: [number, number][] = [];
    let found = false;
    for (let k = n.s.indexOf(q); k >= 0; k = n.s.indexOf(q, k + q.length)) {
      found = true;
      const from = n.at[k], to = n.at[k + q.length - 1] + 1;
      const inside = spots.filter(([a, b]) => a < to && b > from);
      if (!inside.length) {
        wrap.push([from, to]);
        continue;
      }
      const edges = [from, ...inside.flatMap(([a, b]) => [Math.max(a, from), Math.min(b, to)]), to];
      const parts = edges.flatMap((e, i) => (i % 2 ? [] : [[e, edges[i + 1]] as [number, number]]));
      if (onlyLeadsIn(parts.map(([a, b]) => out.slice(a, b)))) continue;
      for (const [a, b] of parts) {
        const t = out.slice(a, b), skip = a === from ? 0 : (t.match(/^[\s,.;:!?)]+/)?.[0].length ?? 0);
        if (t.search(WORD) >= 0) wrap.push([a + skip, a + t.trimEnd().length]);
      }
    }
    if (!found) missed.push(raw); // (found inside a spot: fine)
    for (const [from, to] of wrap.reverse()) {
      const said = out.slice(from, to).replace(/[[\]]/g, (c) => (c === "[" ? "(" : ")")); // (its own brackets would end the spot)
      out = `${out.slice(0, from)}${MADE_UP_CHECK}${said}]${out.slice(to)}`;
      marked++;
    }
  }
  return { body: out, marked, missed };
}
/** What the check reads: the kind of work its cost belongs to, who it is told it is, what counts as made up, and what the two
 *  parts of its request are called. */
export type PersonalCheck = { what: What; log: string; system: string; find: string; asked: string; written: string; /** run it even where nothing speaks as the student */ always?: boolean };
const WORKSHEET: PersonalCheck = {
  what: "homework",
  log: "assignment",
  system: "You check a finished college worksheet that an AI wrote for a student. The AI knows nothing about the student, so anything it states about the student's own life is made up.",
  asked: "QUESTIONS",
  written: "ANSWERS",
  find:
    "Each sentence copied EXACTLY, word for word, from the ANSWERS, that states something about the student who will hand this in, as fact: their own experiences or past events, family, job, school, major, classes, plans, goals, feelings or views about themselves. NOT: textbook or hypothetical examples ('a manager might', 'suppose you'), general facts, worked math, or anything inside [square brackets]. Empty list if none.",
};
const madeUpTool = (k: PersonalCheck) => ({
  name: "made_up_about_student",
  description: `Sentences in the ${k.written.toLowerCase()} that state things about the student as fact.`,
  input_schema: { type: "object", properties: { sentences: { type: "array", items: { type: "string" }, description: k.find } }, required: ["sentences"] },
});
/** The sentences an AI finds stating the student's own life as fact, or null if the check couldn't run. Long work is
 *  checked in pieces (at line breaks) so nothing at the end is skipped. */
async function madeUpAboutStudent(questions: string, body: string, k: PersonalCheck): Promise<string[] | null> {
  const tool = madeUpTool(k), { what } = k;
  const pieces: string[] = [];
  let rest = body;
  while (rest.length > 12000) {
    const cut = Math.max(rest.lastIndexOf("\n", 12000), 6000);
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  pieces.push(rest);
  const one = async (piece: string): Promise<string[] | null> => {
    const r = await callTool<{ sentences?: unknown }>(
      {
        what,
        model: models.fast(),
        max_tokens: 1500,
        system: k.system,
        tools: [tool],
        tool_choice: { type: "tool", name: tool.name },
        messages: [{ role: "user", content: `${k.asked}:\n${questions.slice(0, 12000)}\n\n${k.written}${pieces.length > 1 ? " (one part)" : ""}:\n${piece}` }],
      },
      tool.name
    ).catch(() => null);
    const list = r?.ok ? (r.data as { sentences?: unknown }).sentences : undefined;
    return Array.isArray(list) ? list.map(String) : null; // (no list = the check didn't really answer)
  };
  const all = await Promise.all(pieces.map(one));
  return all.some((x) => x === null) ? null : all.flat() as string[];
}
/** The after-writing check on a finished work, in one piece or several that are read in one call (a post and its replies):
 *  what it finds about the student's own life goes into a [CHECK: ...] where it stands. Nothing is handed over unmarked
 *  when something found has no place, or when the check could not run (tried twice). */
export async function checkPersonal(asked: string, pieces: string[], k: PersonalCheck = WORKSHEET): Promise<string[]> {
  const all = pieces.join("\n\nREPLY:\n");
  const needed = (t: string) => !!k.always || needsPersonalCheck(asked, t);
  if (!needed(all)) return pieces;
  const found = (await madeUpAboutStudent(asked, all, k)) ?? (await madeUpAboutStudent(asked, all, k));
  if (!found) {
    // the check couldn't run: never hand over first-person answers unmarked
    bb(k.log, "personal_check_down", {});
    return pieces.map((p) => (p && needed(p) ? `[CHECK: ${UNCHECKED}. Anything here about you (your life, experiences, plans) is not from you: keep it only if it's true.]\n\n${p}` : p));
  }
  const marks = pieces.map((p) => markMadeUp(p, found)), marked = marks.reduce((n, m) => n + m.marked, 0);
  const missed = marks[0].missed.filter((q) => marks.every((m) => m.missed.includes(q))); // (in none of the pieces)
  if (marked || missed.length) bb(k.log, "personal_flagged", { sentences: marked, unplaced: missed.length });
  const out = marks.map((m) => m.body), at = Math.max(0, out.findIndex(Boolean));
  // found but not placed (quoted differently): never unmarked
  if (missed.length) out[at] = `[CHECK: ${UNPLACED} that isn't from you (${missed.length === 1 ? "one sentence" : `${missed.length} sentences`}, starting "${missed[0].slice(0, 60).replace(/[[\]]/g, "")}"). Keep it only if it's true.]\n\n${out[at]}`;
  return out;
}
const SOLVE_RULES = `You complete a college student's problem set / worksheet. Answer EVERY question in order, numbered exactly like the assignment. For each: the answer first, then the work or reasoning a professor expects (formulas, steps, units). Plain text, no markdown symbols; math written out plainly (x^2, sqrt(…)).
If a question needs something you don't have (a reading, article, case, video, figure, dataset, lab measurement), never make it up: write "[ADD: ...]" saying exactly what's needed, and answer as much as you can around it.
NEVER invent anything about the student: their life, experiences, family, job, school, plans, goals or feelings. For a question about them, write a placeholder starting with "[YOUR EXAMPLE:" and ending with "]" that tells them exactly what to write, and answer everything else.`;
/** The worked answers, as plain text. (exported for the bench) */
export async function solveText(a: Pick<OpenedAssignment, "text">, docs: unknown[] = []): Promise<{ ok: true; body: string; spots: number } | { ok: false; text: string }> {
  const text = a.text.slice(0, 12000);
  const r = await callClaude({
    what: "homework",
    model: models.smart(),
    max_tokens: 12000,
    system: `${persona()}\n${SOLVE_RULES}`,
    messages: [{ role: "user", content: [...docs, { type: "text", text: `${text}\n\nComplete it.` }] }],
  });
  if (!r.ok) return { ok: false, text: r.text };
  const written = r.data.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim().replace(/\r\n?/g, "\n");
  if (!written) return { ok: false, text: "I couldn't work that one out." };
  const [body] = await checkPersonal(text, [written]);
  return { ok: true, body, spots: spotCount(body) };
}
