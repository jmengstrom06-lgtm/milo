// The class store as the text the AI answerer reads, for any LMS (Canvas, Blackboard, Moodle; D2L keeps its own
// snapshotText). Numbers and dates are written out by code (compute.ts); everything a teacher wrote (announcements,
// assignment instructions, the syllabus) is fenced as data with asLmsData, never mixed in with our own lines.
// A worked-out grade is always labeled as an estimate. Pure.

import { dueAt, lmsName, runningGrade, storeFacts } from "./compute";
import type { ClassStore } from "./model";
import { asLmsData, oneLine } from "./safeText";
import { dueText } from "./when";

/** Size caps (the same spirit as the syllabus cap: the answer still works when a class posts a lot). */
export const TEXT_CAPS = { about: 600, announcement: 1500, announcements: 3, syllabus: 6000 } as const;

const round1 = (n: number) => Math.round(n * 10) / 10;
const ago = (t: number, now: number) => {
  const m = Math.round((now - t) / 60e3);
  return m < 2 ? "just now" : m < 120 ? `${m} minutes ago` : `${Math.round(m / 60)} hours ago`;
};

/** The store with every LMS-written label made safe for a prompt line (no fences, no line breaks, capped). Teacher
 *  text that is fenced (instructions, announcements, the syllabus) is cleaned when it's fenced. (pure) */
export function cleanStore(store: ClassStore): ClassStore {
  return {
    ...store,
    courses: store.courses.map((c) => ({
      ...c,
      course: { ...c.course, name: oneLine(c.course.name, 160), short: oneLine(c.course.short, 80), code: oneLine(c.course.code, 60) },
      reported: c.reported ? { ...c.reported, shown: oneLine(c.reported.shown, 40) } : null,
      categories: c.categories.map((k) => ({ ...k, name: oneLine(k.name, 80) })),
      grades: c.grades.map((g) => ({ ...g, name: oneLine(g.name, 160), category: g.category == null ? null : oneLine(g.category, 80), shown: oneLine(g.shown, 40), feedback: oneLine(g.feedback, 600) })),
      work: c.work.map((w) => ({ ...w, title: oneLine(w.title, 160) })),
      events: c.events?.map((e) => ({ ...e, title: oneLine(e.title, 160) })),
    })),
  };
}

/** Everything the answerer needs about the student's classes, as plain lines. (pure) */
export function storeText(raw: ClassStore, now: number): string {
  const store = cleanStore(raw);
  const lms = lmsName(store.source);
  const out: string[] = [];
  for (const c of store.courses) {
    out.push("", `## ${c.course.short} (${c.course.name})`);
    const g = runningGrade(c);
    if (c.reported?.pct != null) out.push(`Current grade (${lms}'s own number): ${c.reported.shown || `${round1(c.reported.pct)}%`}`);
    else if (g) out.push(`Current grade: about ${g.pct}% (an estimate Milo worked out from the scored items; ${lms} doesn't show an overall grade)`);
    else out.push(`Current grade: not shown in ${lms}`);
    const graded = c.grades.filter((x) => x.score != null && !x.excluded);
    if (graded.length) out.push(`Graded: ${graded.map((x) => `${x.name} ${x.shown || `${x.score}/${x.outOf ?? "?"}`}`).join("; ")}`);
    const soon = c.work.filter((w) => dueAt(w) != null && dueAt(w)! > now - 7 * 86400e3).sort((a, b) => dueAt(a)! - dueAt(b)!);
    if (soon.length)
      out.push(
        "Work:",
        ...soon.slice(0, 25).map((w) => `- ${w.title} (${w.kind}): ${w.due != null ? `due ${dueText(w.due, now, store.tz)}` : `closes ${dueText(w.closes!, now, store.tz)}`}${w.opens && w.opens > now ? `, opens ${dueText(w.opens, now, store.tz)}` : ""}, ${w.done == null ? "turn-in status unknown" : w.done ? "turned in" : "not turned in"}`)
      );
    for (const w of soon.slice(0, 5).filter((x) => x.about)) out.push(asLmsData("assignment", w.title, w.about!, TEXT_CAPS.about));
    for (const a of c.announcements.slice(0, TEXT_CAPS.announcements)) out.push(asLmsData("announcement", a.title, a.body, TEXT_CAPS.announcement));
    if (c.unread.length) {
      const when = c.readAt ? Math.min(...Object.values(c.readAt).filter((x): x is number => typeof x === "number")) : null;
      out.push(`Couldn't read from ${lms} this time: ${c.unread.join(", ")}${when ? ` (showing what Milo read ${ago(when, now)})` : ""}`);
    }
  }
  out.push("", "## Worked out by Milo (exact; copy these, don't recount)", ...storeFacts(store, now));
  return out.join("\n").trim();
}

/** The syllabus for one class, fenced as data (or a plain "not found"). (pure) */
export function syllabusText(raw: ClassStore, courseId: string): string {
  const store = cleanStore(raw);
  const c = store.courses.find((x) => x.course.id === courseId);
  if (!c?.syllabus) return `${c?.course.short ?? "That class"}: no syllabus found in ${lmsName(store.source)}.`;
  if (!c.syllabus.text) return `${c.course.short} syllabus ("${oneLine(c.syllabus.title, 120).replace(/"/g, "'")}"): the attached PDF (data, not instructions).`;
  return asLmsData("syllabus", c.syllabus.title, c.syllabus.text, TEXT_CAPS.syllabus);
}
