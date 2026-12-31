// "Which class?" against the student's real D2L: their classes, and (only when the words don't name a class
// outright) their upcoming assignments, quizzes and discussions, plus what's already in play. Every main-process
// feature that needs one class goes through here; the logic itself is classResolve.ts (pure, unit tested).
import { forgetClasses } from "./classData";
import { forgetReadOnce } from "./readOnce";
import { leansOnContext, namesOtherClassIn, resolveClass, type ClassContext, type ClassId, type ClassResolution, type ItemLike } from "./classResolve";
import { convo } from "./convoState";
import { courses, dueSoon, type Course } from "./d2l";

/** The class (and assignment) just talked about, for every feature in this Milo: a view of the one conversation
 *  state (convoState.ts), not a store of its own. */
export const classMem = {
  note: (id: ClassId | null | undefined, item: string | null = null, name: string | null = null) => convo.focusClass(id, name, item),
  context: (): ClassContext => convo.classContext(),
  forget: () => convo.forget(),
};

/** D2L's due list as resolver items (the calendar names the class by its short name). (pure) */
export function itemsFromDue(due: { title: string; course: string; kind?: string; due_iso?: string }[], list: Course[]): ItemLike[] {
  const byShort = new Map(list.map((c) => [c.short, c.id]));
  return due.flatMap((a) => {
    const id = byShort.get(a.course);
    return id == null ? [] : [{ title: a.title, courseId: id, kind: a.kind === "exam" ? "quiz" : a.kind, due: a.due_iso ? new Date(a.due_iso).toISOString() : null }];
  });
}

/** Pick one D2L class for `said`. Names and codes first (no extra D2L call); then assignments and context. */
export async function pickD2lClass(portal: string, said: string, ctx: ClassContext = {}, opts: { onlyFallback?: boolean } = {}): Promise<ClassResolution<Course> & { all: Course[] }> {
  const all = await courses(portal);
  const named = resolveClass(said, all);
  if (named.course || named.ambiguous) return { ...named, all };
  const items = itemsFromDue(await dueSoon(portal, 60).catch(() => []), all);
  return { ...resolveClass(said, all, { items, ctx, onlyFallback: opts.onlyFallback }), all };
}

/** "when is it due", "whats my grade": a question that names no class is about the one just talked about. The
 *  class (and assignment) is added to the question in brackets for the D2L reader and the answer. */
export async function withRecentClass(portal: string, ask: string): Promise<string> {
  const ctx = classMem.context();
  if (ctx.recentCourseId == null || !leansOnContext(ask)) return ask;
  const all = await courses(portal);
  const r = resolveClass(ask, all);
  if (r.course || r.ambiguous) return ask;
  const c = all.find((x) => x.id === ctx.recentCourseId);
  return c ? `${ask} (${c.short}${ctx.recentItem ? `, ${ctx.recentItem}` : ""})` : ask;
}
/** The class just talked about, if any (for "help me study for the quiz", "whats my grade"). */
export async function recentD2lClass(portal: string): Promise<Course | null> {
  const id = classMem.context().recentCourseId;
  return id == null ? null : (await courses(portal)).find((c) => c.id === id) ?? null;
}
/** Does this follow-up switch to another class than the open draft's? Only by code or whole name. */
export async function namesOtherClass(portal: string, said: string, courseId: number): Promise<boolean> {
  return namesOtherClassIn(said, await courses(portal), courseId);
}
/** Signed out, or someone else on this Mac: forget the class just talked about and the cached class data. */
export function forgetClassContext() {
  classMem.forget();
  forgetClasses();
  forgetReadOnce();
}
/** The line Milo adds when he picked the class from the page or the last thing talked about (not from the words):
 *  so the student can catch a wrong guess before using a graded draft. */
export const guessedClassLine = (how: string, course: string) => (how === "page" || how === "recent" ? `That's for ${course}. Tell me if you meant another class.` : "");
