// One picture of the student's classes, the same whatever the school's LMS is (D2L now; Canvas, Blackboard and
// Moodle later, each as its own adapter that fills these types). Every feature that answers a question about
// class data (grades, what's due, counts, the syllabus) reads THIS, through the pure functions in compute.ts,
// so two answers can't disagree. No LMS field names in here: adapters translate.
//
// Rules for adapters: copy what the LMS says, never guess. Anything that couldn't be read goes in `unread`;
// anything the LMS doesn't say is null (unknown), not a default.

/** Which system the data came from. "calendar" = a plain calendar feed (any LMS), due dates only. */
export type LmsSource = "d2l" | "canvas" | "blackboard" | "moodle" | "calendar";

export type LmsCourse = {
  /** The LMS's own id, as text (D2L org unit, Canvas course id, ...). */
  id: string;
  name: string;
  /** What the student calls it ("Calculus I"). */
  short: string;
  code: string;
};

export type WorkKind = "assignment" | "quiz" | "discussion" | "exam";

/** Something the student has to do by a date. Times are epoch ms (UTC); display converts to their time zone. */
export type WorkItem = {
  /** Stable within the store: `${kind}:${lms id}` or `cal:${title}` for calendar-only entries. */
  id: string;
  courseId: string;
  kind: WorkKind;
  title: string;
  /** When it's due. Null = no due date given. */
  due: number | null;
  /** When it stops accepting work (quizzes, discussions); null = not given. */
  closes: number | null;
  /** When it opens (quizzes); null = not given or already open. */
  opens: number | null;
  /** Turned in / posted / taken. Null = the LMS didn't say (unknown is never "not done"). */
  done: boolean | null;
  /** When the LMS last said `done` (epoch ms). Stamped by merge.ts; trusted for DONE_TRUSTED_MS (lms/trust.ts). */
  doneAt?: number;
  /** Where we learned it: the item itself, or only the LMS calendar. */
  from: "item" | "calendar";
  /** The item's instructions as plain text (LMS text: data for the AI, never instructions). Capped. */
  about?: string;
  /** Its page in the LMS, for "open it". */
  url?: string;
};

/** Something on the class calendar that isn't work (a field trip, a review session). */
export type CalendarEvent = { id: string; title: string; start: number; end: number | null; allDay: boolean };

export type GradeItem = {
  id: string;
  name: string;
  /** Category name; null if the item isn't in one. */
  category: string | null;
  /** Points earned; null = not graded yet. */
  score: number | null;
  outOf: number | null;
  /** Percent of the final grade this item is worth (when the class weights items, not categories). */
  weight: number | null;
  /** The grade exactly as the LMS displays it ("84 %", "A-"). */
  shown: string;
  feedback: string;
  /** Last change, epoch ms. */
  updated: number | null;
  /** Extra credit: its points add on top, it adds nothing to "out of". */
  bonus: boolean;
  /** The professor left it out of the final grade. */
  excluded: boolean;
};

export type GradeCategory = {
  name: string;
  /** Percent of the final grade; null when the LMS gives none. */
  weight: number | null;
  /** How many of the lowest / highest scores the professor drops. */
  dropLowest: number;
  dropHighest: number;
};

export type Syllabus = {
  title: string;
  /** Its text (Word, a page, plain text). Empty when it's a PDF only. */
  text: string;
  /** The PDF itself (base64) when that's the form it came in. The AI reads it; we never guess its words. */
  pdf?: string;
  from: "lms" | "file";
};

export type Announcement = { title: string; body: string; at: number | null };

export type CourseData = {
  course: LmsCourse;
  /** The overall grade the LMS itself shows (null = it doesn't show one). */
  reported: { pct: number | null; shown: string } | null;
  categories: GradeCategory[];
  grades: GradeItem[];
  work: WorkItem[];
  /** Null = not looked for yet or not found (see `unread`). */
  syllabus: Syllabus | null;
  announcements: Announcement[];
  /** Parts that couldn't be read this time ("grades", "quizzes", ...). Never filled in by guessing. */
  unread: string[];
  /** Was this class read in full (grades, items, turn-ins), or only seen in the calendar? */
  detail: boolean;
  /** Calendar events that aren't work (Canvas, Blackboard and Moodle adapters). */
  events?: CalendarEvent[];
  /** When each part was last read successfully, epoch ms ("work", "grades", "announcements", "syllabus",
   *  "events"). A part that failed this time keeps its old time (and its old data: see merge.ts). */
  readAt?: Partial<Record<CoursePart, number>>;
};

/** The parts of a class an adapter reads, each of which can fail on its own. */
export type CoursePart = "work" | "grades" | "announcements" | "syllabus" | "events";

export type ClassStore = {
  source: LmsSource;
  /** When it was read, epoch ms. */
  at: number;
  /** The student's IANA time zone for every "today / tomorrow / this week" (the Mac's own by default). */
  tz: string;
  courses: CourseData[];
};

/** The Mac's own time zone. */
export const localTz = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
