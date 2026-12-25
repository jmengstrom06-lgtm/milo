// The real D2L, Google and writer behind classGuide.ts (which is pure and tested with fakes).
import { log as bb } from "./blackbox";
import { quizzesOf, syllabusOf } from "./classData";
import { classFilesOn } from "./classFiles";
import { docRequests, type GuideDeps, type Topic } from "./classGuide";
import { assignmentsFor, calendarDue, contentTopics, courses, D2L_LE, d2lGet, d2lOptional, d2lStrip, type Course } from "./d2l";
import { docsCreateIn, googleStatus, GoogleNotConnected } from "./google";
import { writeClassGuide } from "./kit";
import { readTopic } from "./syllabus";
import { courseForClass, type TaskClass } from "./taskClass";

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<never>((_r, no) => setTimeout(() => no(new Error("slow")), ms))]);

type Store = { notes: () => { title: string; body: string }[]; saveNote: GuideDeps["saveNote"]; linkNote: GuideDeps["linkNote"] };
/** Everything the builder reads and writes, for one class. D2L not reachable (no portal, signed out, no matching
 *  course): `d2l` is false and the builder says so instead of guessing. */
export async function guideDeps(portal: string, k: TaskClass, store: Store, progress: (t: string) => void): Promise<GuideDeps & { course: number | null }> {
  let c: Course | null = null;
  if (portal) c = courseForClass(k, await within(courses(portal), 8000).catch(() => [] as Course[]));
  const L = c ? `/d2l/api/le/${D2L_LE}/${c.id}` : "";
  type News = { Title?: string; Body?: { Text?: string; Html?: string } };
  return {
    course: c?.id ?? null,
    now: () => Date.now(),
    d2l: !!c,
    calendar: async () => (await within(calendarDue(portal, 120), 12000)).filter((e) => e.courseId === c!.id).map((e) => ({ title: e.title, end: e.end, kind: e.kind })),
    quizzes: async () => quizzesOf(await within(d2lGet<unknown>(portal, `${L}/quizzes/`), 12000)).map((q) => ({ name: q.name, due: q.due ?? q.end, about: q.about })),
    syllabus: async () => {
      const s = await within(syllabusOf(portal, c!), 20000);
      return s?.text ? { title: s.title || "Syllabus", text: s.text } : null;
    },
    announcements: async () => ((await within(d2lOptional<News[]>(portal, `${L}/news/`), 12000)) ?? []).slice(0, 15).map((n) => ({ title: String(n.Title ?? ""), text: n.Body?.Text || d2lStrip(n.Body?.Html ?? "") })),
    // off for this class: no course files (its syllabus, calendar and quizzes stay). Asked again for every file, so
    // turning it off half way stops the reading there.
    filesOff: () => !classFilesOn(k.id),
    topics: async () => (classFilesOn(k.id) ? ((await within(contentTopics(portal, c!), 15000)) as Topic[]) : []),
    readTopic: async (t) => {
      if (!classFilesOn(k.id)) return null;
      const got = await within(readTopic(portal, t), 25000);
      return got ? { text: got.text, pdf: got.pdf } : null;
    },
    homework: async () => (await within(assignmentsFor(portal, c!), 15000)).map((a) => a.name),
    notes: store.notes,
    write: writeClassGuide,
    saveNote: store.saveNote,
    linkNote: store.linkNote,
    google: {
      connected: () => googleStatus().connected,
      create: async (folders, title, body) => {
        const d = docRequests(title, body);
        try {
          const made = await docsCreateIn(folders, title, d.text, d.requests);
          return { url: made.url, filed: made.filed };
        } catch (e) {
          if (e instanceof GoogleNotConnected) throw new Error("Connect Google first.");
          throw e;
        }
      },
    },
    log: (ev, data) => bb("guide", ev, data),
    progress,
  };
}
