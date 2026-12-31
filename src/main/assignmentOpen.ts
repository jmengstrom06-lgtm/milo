// "Start my Journaling assignment": find it in D2L's own data (assignment, quiz or discussion), read the
// instructions, rubric and attached prompt directly, and give the exact page to open. No clicking through
// Chrome, and it works even when Chrome isn't signed in to D2L (Milo reads with whichever sign-in works).
// Matching is pure (tested).

import { log as bb } from "./blackbox";
import { attachmentText } from "./assignmentMatch";
import { callClaude } from "./brain";
import { models } from "./gateway";
import { readOnce } from "./readOnce";
import { readTopic, syllabusSource } from "./syllabus";
import { loadSyllabus, saveSyllabus, type StoredSyllabus } from "./syllabusStore";
import { assignmentFileUrl, assignmentsFor, contentTopics, courses, d2lGet, D2L_LE as LE, d2lOrigin, d2lStrip, discussionTopics, matchCourse, type Course } from "./d2l";

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !/^(the|a|an|my|of|for|and|to|in|on)$/.test(w));
/** How well a D2L item name matches what the student / the calendar called it (0..1). (pure) */
export function nameScore(want: string, name: string): number {
  const A = words(want);
  const B = new Set(words(name));
  if (!A.length || !B.size) return 0;
  if (want.trim().toLowerCase() === name.trim().toLowerCase()) return 1;
  const both = A.filter((w) => B.has(w)).length;
  return both / Math.max(A.length, Math.min(B.size, A.length + 2));
}
/** The best match above a bar, or null. (pure) */
export function bestMatch<T>(want: string, items: T[], name: (x: T) => string, bar = 0.6): T | null {
  let best: { x: T; s: number } | null = null;
  for (const x of items) {
    const s = nameScore(want, name(x));
    if (!best || s > best.s) best = { x, s };
  }
  return best && best.s >= bar ? best.x : null;
}

/** Short instructions that point elsewhere ("see the syllabus") need the syllabus too. (pure) */
export function needsSyllabus(instructions: string, attachment: string): boolean {
  const t = `${instructions} ${attachment}`;
  return t.replace(/\s+/g, " ").trim().length < 600 || /\b(syllabus|course (schedule|outline|guide)|see (the )?(course|class) (page|guide))\b/i.test(t);
}
/** This class's syllabus: the copy Milo already has, else D2L (Content, Overview, the course menu's link). */
async function getSyllabus(portal: string, c: Course): Promise<StoredSyllabus | null> {
  const kept = loadSyllabus(c.id);
  if (kept) return kept;
  const src = await syllabusSource(portal, c).catch((e) => (bb("syllabus", "source_failed", { error: (e as Error).message.slice(0, 80) }), null));
  if (!src) return null;
  const s = { title: src.title, text: src.text ?? "", pdf: src.pdf, from: "d2l" as const };
  saveSyllabus(c.id, s);
  return { ...s, at: Date.now() };
}
const NOTHING = /^nothing\.?$/i;
/** The AI's words, "" when it couldn't. The same file and question again: what it said the first time (readOnce.ts). */
const said = (body: Record<string, unknown>): Promise<string> =>
  readOnce(body, async () => {
    const r = await callClaude(body).catch(() => null);
    const v = r?.ok ? r.data.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim() : "";
    return { v, good: !!v && !NOTHING.test(v) && !(r?.ok && r.cut) };
  });
/** Everything the syllabus says about this one assignment, so it can be followed exactly. "" if nothing. */
async function fromSyllabus(syl: StoredSyllabus, name: string): Promise<string> {
  const ask = `Copy out EVERYTHING this syllabus says about the assignment "${name}" (and anything clearly the same thing, e.g. "journal" for "Journaling"), close to word for word: the deliverable, how many parts/entries/topics and how long each, required structure and percentages, what counts as strong work, source rules (how many, what kind, what doesn't count), format and citation style, voice, privacy rules, due date, points, late policy. Also copy any list the student has to choose from for it (e.g. the topics or readings in the course calendar) and the course's AI policy. If it says nothing about this assignment, answer exactly: nothing.`;
  const content: unknown[] = syl.pdf ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: syl.pdf } }, { type: "text", text: ask }] : [{ type: "text", text: `${ask}\n\nSyllabus:\n${syl.text.slice(0, 120000)}` }];
  const out = await said({ what: "homework", model: models.smart(), max_tokens: 6000, messages: [{ role: "user", content }] });
  return NOTHING.test(out) ? "" : out.slice(0, 14000);
}
async function pdfSummary(pdf: string, name: string, title: string): Promise<string> {
  const t = await said({ what: "homework", model: models.fast(), max_tokens: 3000, messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }, { type: "text", text: `Copy out everything this file says about completing "${name}", close to word for word.` }] }] });
  return t ? `From "${title}" in Content:\n${t.slice(0, 8000)}` : "";
}
/** Content files the instructions point to ("see Journal Guidelines in Module 5"), best first. (pure) */
export function referencedTopics<T extends { Title: string; path?: string }>(instructions: string, name: string, topics: T[]): T[] {
  const ins = instructions.toLowerCase();
  const nameWords = words(name);
  return topics
    .map((t) => {
      const tw = words(t.Title);
      const inText = tw.length >= 2 && ins.includes(t.Title.toLowerCase().replace(/\.(pdf|docx?|pptx?)$/, ""));
      const aboutIt = /guideline|instruction|template|rubric|example|prompt|directions|requirements/i.test(t.Title) && nameWords.some((w) => w.length > 3 && tw.includes(w));
      return { t, s: (inText ? 2 : 0) + (aboutIt ? 1 : 0) };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t);
}

export type OpenedAssignment = { kind: "assignment" | "quiz" | "discussion"; course: Course; name: string; due: string | null; url: string; text: string; pdfs?: string[]; missing?: string[]; usedSyllabus?: boolean };

export async function openAssignment(portal: string, want: { title: string; course: string }): Promise<OpenedAssignment | null> {
  const t0 = Date.now();
  const cs = await courses(portal);
  const c = matchCourse(want.course, cs) ?? null;
  const pool = c ? [c] : cs;
  const o = d2lOrigin(portal);
  for (const course of pool) {
    const asg = bestMatch(want.title, await assignmentsFor(portal, course).catch(() => []), (a) => a.name);
    if (asg) {
      const att = await attachmentText(portal, asg).catch(() => "");
      // Follow the instructions wherever they point: files in Content they name, and the syllabus.
      const refs = referencedTopics(asg.instructions, asg.name, await contentTopics(portal, course).catch(() => [])).slice(0, 2);
      const refText: string[] = [];
      for (const t of refs) {
        const g = await readTopic(portal, t).catch(() => null);
        if (g?.text) refText.push(`From "${t.Title}" in Content:\n${g.text.slice(0, 12000)}`);
        else if (g?.pdf) refText.push(await pdfSummary(g.pdf, asg.name, t.Title));
      }
      const missing: string[] = [];
      let syl = "";
      if (needsSyllabus(asg.instructions, `${att} ${refText.join(" ")}`)) {
        const s = await getSyllabus(portal, course);
        syl = s ? await fromSyllabus(s, asg.name) : "";
        if (!syl) missing.push("syllabus");
      }
      const text = [`Assignment: ${asg.name} (${course.name})`, asg.due ? `Due: ${new Date(asg.due).toLocaleString()}` : "", asg.instructions && `Instructions:\n${asg.instructions}`, asg.rubric, att && `From the attached prompt:\n${att}`, ...refText, syl && `What the syllabus says about it:\n${syl}`, asg.attachments.length ? `Attached files: ${asg.attachments.map((a) => a.name).join(", ")}` : ""].filter(Boolean).join("\n\n");
      bb("assignment", "opened", { kind: "assignment", course: course.short, ms: Date.now() - t0, chars: text.length, rubric: !!asg.rubric, attachment: !!att, refs: refs.length, syllabus: syl.length, missing });
      const pdfs = asg.attachments.filter((f) => /\.pdf$/i.test(f.name) && (!f.size || f.size < 8e6)).slice(0, 2).map((f) => assignmentFileUrl(portal, course.id, asg.id, f.fileId));
      return { kind: "assignment", pdfs, missing, usedSyllabus: !!syl, course, name: asg.name, due: asg.due, url: `${o}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${asg.id}&grpid=0&isprv=0&bp=0&ou=${course.id}`, text };
    }
    type Q = { QuizId: number; Name: string; DueDate?: string | null; Description?: { Text?: { Html?: string; Text?: string } } };
    const qs = await d2lGet<{ Objects?: Q[] } | Q[]>(portal, `/d2l/api/le/${LE}/${course.id}/quizzes/`).catch(() => [] as Q[]);
    const quiz = bestMatch(want.title, Array.isArray(qs) ? qs : qs.Objects ?? [], (q) => q.Name);
    if (quiz) {
      bb("assignment", "opened", { kind: "quiz", course: course.short, ms: Date.now() - t0 });
      return { kind: "quiz", course, name: quiz.Name, due: quiz.DueDate ?? null, url: `${o}/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${quiz.QuizId}&ou=${course.id}`, text: `Quiz: ${quiz.Name} (${course.name})\n${d2lStrip(quiz.Description?.Text?.Html || quiz.Description?.Text?.Text || "")}` };
    }
    const topic = bestMatch(want.title, await discussionTopics(portal, course).catch(() => []), (d) => d.name);
    if (topic) {
      bb("assignment", "opened", { kind: "discussion", course: course.short, ms: Date.now() - t0 });
      return { kind: "discussion", course, name: topic.name, due: topic.due, url: `${o}/d2l/le/${course.id}/discussions/topics/${topic.topicId}/View`, text: `Discussion: ${topic.name} (${course.name})\nPrompt:\n${topic.prompt}` };
    }
  }
  bb("assignment", "not_found", { course: c?.short ?? want.course, title: want.title.slice(0, 60), ms: Date.now() - t0 });
  return null;
}
