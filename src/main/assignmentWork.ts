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
import { docsCreate } from "./google";
import type { OpenedAssignment } from "./assignmentOpen";
import type { Style } from "./paperFormat";

export type WorkType = "writing" | "problems" | "discussion" | "quiz" | "other";
export type Sorted = { type: WorkType; topic: string; words: number; style: Style; kind: "paper" | "essay" | "report"; sources: boolean; why: string };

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
// Short-answer question sets. "problems" is final (answers go straight into a doc), so it needs positive proof that the
// questions are on the page and Milo can do them from it: either the text prints numbered questions (items 1 and 2, each
// with a "?" or starting with a question word like what/how/define/explain) and the name says "short answer" or the text
// says to answer ("answer each question", "answer the following questions", "answer in 2-3 sentences"); or the name says
// "short answer" and the text says to answer the questions below or following. "Answer the question" alone proves nothing
// (a dashboard, a study, a lab handout, the end of a chapter). Then it is never: a quiz, test, exam, assessment or
// discussion, or timed, proctored or graded-as-a-share work; anything personal or about other people (survey, interview,
// feedback, family, "a time", experience, my/we, "you"/"your" except how to answer); work done elsewhere or by doing (lab,
// measure, visit, team, program, dashboard, log in, handout, end of chapter); a page or word count. In doubt: null.
const SHORT_ANSWER_NAME = /\bshort[- ]answers?\b/i;
const ANSWER_INSTRUCTION = /\bshort[- ]answer questions?\b|\banswer\s+(?:(?:each|every|all|both|the\s+following|these|the)\s+)?(?:questions?\b|in\s|each\b)/i;
const ANSWER_BELOW = /\banswer\s+(?:each|every|all|both|these|the)\s+questions?\s+(?:below|listed)\b|\banswer\s+the\s+following\s+questions?\b/i;
const NUMBER_MARK = /(?:^|\s)(\d{1,2})[.)]\s/g;
const QUESTION_START = /^(?:what|why|how|when|where|who|whom|which|is|are|does|do|can|should|define|explain|describe|name|list|give|identify|compare|contrast|state|summarize|distinguish|outline|provide)\b/i;
// Items 1 and 2 printed in the text, each one a question. Linear: one pass over the number marks.
function printedQuestions(body: string): boolean {
  const marks = [...body.matchAll(NUMBER_MARK)].map((m) => ({ n: Number(m[1]), at: m.index! + m[0].length }));
  const i = marks.findIndex((m, k) => m.n === 1 && marks[k + 1]?.n === 2);
  if (i < 0) return false;
  const item = (k: number) => body.slice(marks[k].at, Math.min(marks[k + 1] ? marks[k + 1].at : body.length, marks[k].at + 300)).trim();
  const isQuestion = (s: string) => QUESTION_START.test(s) || /\?/.test(s.split("\n")[0]);
  return isQuestion(item(i)) && isQuestion(item(i + 1));
}
const GRADED_OR_TALK = /\b(quiz(zes)?|tests?|exams?|midterms?|finals?|discussions?|assessments?|timed|closed[- ]book|time limit|attempts?|proctor(ed|ing)?|respondus|lockdown|without notes|outside help)\b|%\s*of\s+(?:the\s+|your\s+)?(?:course\s+|final\s+)?grade\b|\bworth\s+\d+\s*(?:%|percent)/i;
// Personal: other people, the student's life, or "you"/"your" anywhere except how to answer ("in your own words", "your
// answers", "your textbook"). The strong words are checked on the whole text, so stripping how-to-answer can't hide them.
const PERSONAL_WORDS = /\b(personal(ly)?|experiences?|family|parents?|friends?|a time|my|me|mine|myself|we|our|us|own (life|experiences?|opinions?|views?|beliefs?|values?|goals?|career)|opinions?|feel|believe|surveys?|interview(s|ed|ing)?|feedback|peer review|classmates?|peers?|introduce|self[- ]?(evaluation|assessment|reflection)|tell us)\b/i;
const YOU = /\b(you|your|yours|yourself)\b/i;
const HOW_TO_ANSWER = /\b(in your own words|your (answers?|responses?|(text)?books?|notes|readings?|sources?)|you (may|can|should|must) (use|cite|consult|refer to))\b/gi;
// Done elsewhere or by doing, or with no printed questions to work from.
const ELSEWHERE = /\b(labs?|measure(ment)?s?|visit|interview|meet(ing)?|teams?|groups?|together|program(ming)?|code|coding|python|java|dashboard|tableau|log ?in|sign ?in|website|online|handout|end of (?:the\s+)?chapter|data ?set|csv|observe|observation|experiment)\b/i;
const LENGTH = /\b(?:\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s*(?:-|to)?\s*(?:\d{1,4}\s*)?(?:pages?|words?)\b|\bdouble[- ]spaced\b|\b(?:word|page) (?:count|limit)\b/i;
/** Sure cases decided by rules, so one flaky AI answer can't send Milo down the wrong path. Null = needs a look. (pure) */
export function ruleSort(name: string, text: string): WorkType | null {
  const head = `${name} ${text.slice(0, 4000)}`;
  if (OUTSIDE_SITE.test(name) || NOT_WRITTEN.test(name)) return "other";
  if (WRITING.test(name)) return "writing"; // "Journaling/Research Assignment" is writing whatever the syllabus mentions
  if (OUTSIDE_SITE.test(head)) return "other";
  if (PROBLEMS.test(name)) return "problems";
  if (WRITING.test(head) && !PROBLEMS.test(head) && !NOT_WRITTEN.test(head)) return "writing";
  if (PROBLEMS.test(head) && !WRITING.test(head)) return "problems";
  // Dec 10 bench: a short-answer question set came back "other" in 2 of 10 runs when one AI answer decided it. Last, so no earlier result changes.
  const body = text.slice(0, 4000);
  const shortName = SHORT_ANSWER_NAME.test(name);
  const questionSet = (printedQuestions(body) && (shortName || ANSWER_INSTRUCTION.test(body))) || (shortName && ANSWER_BELOW.test(body));
  const personal = PERSONAL_WORDS.test(head) || YOU.test(head.replace(HOW_TO_ANSWER, ""));
  if (questionSet && !GRADED_OR_TALK.test(head) && !WRITING.test(head) && !NOT_WRITTEN.test(head) && !personal && !ELSEWHERE.test(head) && !LENGTH.test(head)) return "problems";
  return null;
}

export async function sortAssignment(a: OpenedAssignment): Promise<Sorted> {
  if (a.kind !== "assignment") return sortedFrom(a, null);
  const sure = ruleSort(a.name, a.text);
  if (sure === "other" && OUTSIDE_SITE.test(`${a.name} ${a.text.slice(0, 4000)}`)) return sortedFrom(a, { type: "other", topic: a.name, why: "done on an outside homework site" });
  if (sure) {
    bb("assignment", "sorted", { type: sure, by: "rules" });
    return sortedFrom(a, { type: sure, topic: a.name, why: "rules" });
  }
  const r = await callTool<Record<string, unknown>>(
    {
      model: models.fast(),
      max_tokens: 500,
      system: "You sort a college assignment by the kind of work it needs. Read what it asks for, not just its title.",
      tools: [SORT_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: a.text.slice(0, 10000) }],
    },
    SORT_TOOL.name
  ).catch(() => null);
  // the AI couldn't answer: a D2L assignment with no sign of being anything else is written work (the spec decides the rest)
  const s = sortedFrom(a, r?.ok ? (r.data as Partial<Record<keyof Sorted, unknown>>) : { type: "writing", topic: a.name, why: "default (sorter didn't answer)" });
  bb("assignment", "sorted", { type: s.type, by: r?.ok ? "ai" : "default", why: s.why.slice(0, 80) });
  return s;
}

/** Problem sets and worksheets: every answer with the work shown, in a Google Doc. */
export async function solveToDoc(portal: string, a: OpenedAssignment): Promise<{ ok: true; url: string; title: string; answered: number } | { ok: false; text: string }> {
  const docs: unknown[] = [];
  for (const u of a.pdfs ?? []) {
    const b64 = await fileBase64(portal, u, 8e6).catch(() => null);
    if (b64) docs.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } });
  }
  const s = await solveText(a, docs);
  if (!s.ok) return s;
  const body = s.body;
  const title = `${a.name} (answers)`;
  const d = await docsCreate(title, `${a.name}\n${a.course.name}\n\n${body}\n`);
  const answered = answeredCount(body);
  bb("assignment", "solved", { chars: body.length, answered, pdfs: docs.length });
  return { ok: true, url: d.url, title, answered };
}
/** How many numbered answers the work has. (pure) */
export const answeredCount = (body: string) => (body.match(/^\s*(?:\d+[.)]|[a-z][.)]|Q\d+)/gim) ?? []).length;
/** The worked answers, as plain text. (exported for the bench) */
export async function solveText(a: Pick<OpenedAssignment, "text">, docs: unknown[] = []): Promise<{ ok: true; body: string } | { ok: false; text: string }> {
  const r = await callClaude({
    model: models.smart(),
    max_tokens: 12000,
    system: `${persona()}\nYou complete a college student's problem set / worksheet. Answer EVERY question in order, numbered exactly like the assignment. For each: the answer first, then the work or reasoning a professor expects (formulas, steps, units). Plain text, no markdown symbols; math written out plainly (x^2, sqrt(…)). If a question needs something you don't have (a dataset, a figure, a lab measurement), say exactly what's needed instead of making it up.`,
    messages: [{ role: "user", content: [...docs, { type: "text", text: `${a.text.slice(0, 12000)}\n\nComplete it.` }] }],
  });
  if (!r.ok) return { ok: false, text: r.text };
  const body = r.data.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
  if (!body) return { ok: false, text: "I couldn't work that one out." };
  return { ok: true, body };
}
