// The school adapter layer: every LMS (D2L, Canvas, Blackboard, Moodle, Google Classroom) turns into the
// same simple list Milo's features read: assignments with a course, a title, a due date and a kind.
// Pure logic (no Electron, no React): shared by the main process and the renderer, and easy to test.
//
// Sources today:
//   - the LMS's calendar feed (.ics link every LMS gives students): works at ANY school, no AI, instant
//   - D2L's pages read in a hidden signed-in view (the original radar scan)
// More adapters (Canvas API, Blackboard, Moodle) plug in here and output the same Assignment list.

export type LmsKind = "d2l" | "canvas" | "blackboard" | "moodle" | "classroom" | "other";
/** `code`: D2L's own course code ("ACCT20353-030"), when D2L itself listed it. `noTurnIn`: an instructor's calendar
 *  entry that names work ("Exam 2 (in class)"): nothing to turn in, and D2L's due list never lists it. */
export type Assignment = { title: string; course: string; due: string; due_iso?: string; kind?: string; url?: string; source?: "feed" | "page"; done?: boolean; checked?: boolean; code?: string; noTurnIn?: boolean; /** D2L itself says it is a quiz */ quiz?: boolean };

export const LMS: Record<LmsKind, { name: string; feedHelp: string; grades: string }> = {
  d2l: {
    name: "D2L Brightspace",
    feedHelp: "In D2L, open Calendar, click the gear or Subscribe, and copy the calendar link.",
    grades: "Open the course, then Grades (or Progress, then Grades).",
  },
  canvas: {
    name: "Canvas",
    feedHelp: "In Canvas, open Calendar, click Calendar Feed at the bottom right, and copy the link.",
    grades: "Open the course, then Grades in the left menu.",
  },
  blackboard: {
    name: "Blackboard",
    feedHelp: "In Blackboard, open Calendar, click the gear, choose Share calendar, and copy the link.",
    grades: "Open the course, then Gradebook or My Grades.",
  },
  moodle: {
    name: "Moodle",
    feedHelp: "In Moodle, open Calendar, click Export calendar, choose all events, then Get calendar URL and copy it.",
    grades: "Open the course, then Grades.",
  },
  classroom: {
    name: "Google Classroom",
    feedHelp: "In Google Calendar, open your class calendar's settings and copy the Secret address in iCal format.",
    grades: "Open the class, then Your work.",
  },
  other: {
    name: "your school's site",
    feedHelp: "Open your school site's Calendar and look for Subscribe, Export or Calendar feed, then copy that link.",
    grades: "Open the course and find its Grades page.",
  },
};

/** Which LMS is this? (from the portal link the student gave in setup) */
export function detectLms(url: string): LmsKind {
  const u = url.toLowerCase();
  if (/d2l|brightspace|desire2learn/.test(u)) return "d2l";
  if (/instructure\.com|canvas\./.test(u)) return "canvas";
  if (/blackboard|\/ultra\/|webapps\/portal|learn\.[a-z0-9-]+\.edu/.test(u)) return "blackboard";
  if (/moodle/.test(u)) return "moodle";
  if (/classroom\.google/.test(u)) return "classroom";
  return "other";
}

/** Is this a calendar feed link? webcal:// links become https://. */
export function feedUrl(raw: string): string | null {
  const t = raw.trim().replace(/^<|>$/g, "");
  if (!/^(webcals?|https?):\/\//i.test(t)) return null;
  const url = t.replace(/^webcals?:\/\//i, "https://");
  if (/\.ics(\?|$)|\/feeds?\/|calendar.*(export|feed|ical)|ical|\/calendar\/.*\.ics|feeds\/calendars|export_execute|basic\.ics/i.test(url)) return url;
  return null;
}

// ---------- calendar feed (iCalendar) ----------
const pad = (n: number) => String(n).padStart(2, "0");
const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const human = (d: Date, timed: boolean) => {
  const h = d.getHours() % 12 || 12;
  const t = timed ? ` ${h}${d.getMinutes() ? ":" + pad(d.getMinutes()) : ""} ${d.getHours() < 12 ? "AM" : "PM"}` : "";
  return `${DAY[d.getDay()]} ${MONTH[d.getMonth()]} ${d.getDate()}${t}`;
};
const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

/** "20261121T235900Z" / "20261121T235900" / "20261121" -> a Date (Z = UTC, else this Mac's time). */
export function icsDate(v: string): { date: Date; timed: boolean } | null {
  const m = v.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h) return { date: new Date(+y, +mo - 1, +d, 23, 59), timed: false };
  const date = z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0))) : new Date(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
  return isNaN(date.getTime()) ? null : { date, timed: true };
}

const kindOf = (title: string) =>
  /\b(final exam|midterm|exam|test)\b/i.test(title) ? "exam" : /\bquiz\b/i.test(title) ? "quiz" : /\b(discussion|post|reply)\b/i.test(title) ? "discussion" : /\b(project|paper|essay|lab report|presentation)\b/i.test(title) ? "project" : "assignment";

/** Split "Homework 3 [MATH 1234]" / "Homework 3 - MATH 1234" / "MATH 1234: Homework 3" into title + course. */
export function splitCourse(summary: string, fallback = ""): { title: string; course: string } {
  let s = summary.replace(/\s*[-–(]\s*(due|is due|availability ends|ends)\)?\s*$/i, "").trim();
  let course = fallback;
  const br = s.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
  if (br) {
    s = br[1];
    course = br[2];
  } else {
    const pre = s.match(/^([A-Z]{2,5}[- ]?\d{3,5}[A-Z]?(?:[- ]\d{2,3})?)\s*[:\-–]\s*(.+)$/);
    if (pre) {
      course = pre[1];
      s = pre[2];
    }
  }
  return { title: s.trim() || summary.trim(), course: course.trim() };
}

/** D2L's own words for a dated item in its calendar feed: "Homework 6 - Due", "Quiz 5 - Availability Ends",
 *  "Quiz 8 - Availability Starts". */
const D2L_DUE = /\s[-–]\s*due\s*$/i;
const D2L_ENDS = /\s*[-–(]\s*(availability ends|ends)\)?\s*$/i;
const D2L_STARTS = /\s*[-–(]\s*(availability starts|starts)\)?\s*$/i;
/** The work-word rule for a plain calendar event (one with no D2L words) in a D2L feed, in this order: an event word
 *  first ("Midterm review session", "Office hours", "Final Four watch party", "Study session for Exam 2": an event),
 *  then a work word ("Paper 2 Due", "Exam 2 (in class)", "Unit 3 Test", "Ch. 5 reading", "Lab Report 3": work), else
 *  an event. A bare "final", "lab", "project", "draft", "report" or "journal" is no work word ("Draft day", "Annual
 *  report"); "test", "lab", "project" and "speech" are work with a number ("Test 2", "Lab 5", "Project 2", "Speech 1"). */
export const EVENT_WORDS =
  /\b(review sessions?|(?:exam|midterm|final|test|quiz)s?(?:\s+#?\d+)?\s+reviews?|reviews?\s+(?:for|of)\s+(?:the\s+)?(?:exam|midterm|final|test|quiz)|grades?|reading days?|quiz bowls?|help sessions?|conferences?|study (?:sessions?|halls?|groups?)|office hours?|part(?:y|ies)|socials?|orientations?|kick-?offs?|workshops?|fairs?|open houses?|pick-?ups?|report cards?|cancell?ed|no class(?:es)?|break|holidays?|last day to|guests?|speakers?|visits?|fireside|contests?|exam week|finals week)\b/i;
export const WORK_WORDS =
  /\b(due|exams?|midterms?|quiz(?:zes)?|final (?:exams?|papers?|projects?|drafts?)|papers?|essays?|assignments?|homework|problem sets?|problems|lab (?:reports?|practicals?)|presentations?|project (?:proposals?|milestones?)|(?:rough|first|second|final) drafts?|reflections?|discussions?|readings?|responses?|worksheets?|case stud(?:y|ies)|peer reviews?|bibliograph(?:y|ies)|portfolios?|deliverables?|submissions?)\b/i;
/** Work only with a number: "Test 2", "Unit 3 Test" (a number anywhere), "Lab 5", "Project 2", "Speech 2 (in class)". */
const NUMBERED_WORK = /\b(?:labs?|projects?|speech(?:es)?|journals?|reports?|hw|psets?)\s*#?\d|\bread\s+(?:ch\.?|chapters?)\s*\d|\b(?:persuasive|informative|informational|demonstration|impromptu) speech/i;
/** A work word: the title is work, whatever event words it also has ("Exam 2 (no class Friday)", "Discussion Post:
 *  Guest Speaker"). Non-work phrases are cut out first, so their words are no work word: an exam-review phrase ("Exam 2
 *  Review", "Quiz 2 review", "Review for Exam 2"), "Exam Week" / "Finals Week", "Midterm grades posted", "Study session for Exam 2", "Reading Day". */
const WORK_WORD_ALWAYS =
  /\b(papers?|projects?|drafts?|essays?|presentations?|portfolios?|assignments?|homework|hw|problems?|problem sets?|psets?|packets?|worksheets?|quiz(?:zes)?|proposals?|reflections?|reports?|journals?|labs?|responses?|summar(?:y|ies)|outlines?|due|exams?|midterms?|discussions?|readings?|speech(?:es)?|case stud(?:y|ies)|bibliograph(?:y|ies)|submissions?|deliverables?)\b/i;
const EXAM_REVIEW_PHRASE =
  /\b(?:exam|midterm|final|test|quiz)(?:e?s)?(?:\s+#?\d+)?\s+reviews?\b|^\s*reviews?\s+(?:for|of)\s+(?:the\s+)?(?:exam|midterm|final|test|quiz)(?:e?s)?(?:\s+#?\d+)?\b|\b(?:study|help|review|prep)\s+(?:sessions?|halls?|groups?)\s+(?:for|of)\s+(?:the\s+)?(?:exam|midterm|final|test|quiz)(?:e?s)?(?:\s+#?\d+)?\b|\b(?:exam|finals?)\s+week\b|\b(?:exam|midterm|final)s?\s+grades?\b|\bgrades?\s+(?:posted|released)\b|\breading\s+days?\b/gi;
function hasWorkWord(t: string): boolean {
  return WORK_WORD_ALWAYS.test(t.replace(EXAM_REVIEW_PHRASE, " "));
}
/** A plain calendar event's title names work (the rule above). (pure) */
export function isWorkTitle(title: string): boolean {
  if (hasWorkWord(title)) return true; // a work word always wins ("Grades due", "Quiz bowl", "Conference Paper")
  if (EVENT_WORDS.test(title)) return false;
  return WORK_WORDS.test(title) || NUMBERED_WORK.test(title) || /\btests?\b/i.test(title);
}
/** The kind of an item that only says when it closes ("Quiz 9 - Availability Ends", no due event): work, counted and
 *  warned about, worded "closes Wednesday", never "is due" (radar.ts). */
export const CLOSES_KIND = "closes";

/** Turn a calendar feed into assignments (yesterday through the next 4 months). In a D2L feed (one that uses D2L's own
 *  words, "- Due" / "- Availability Ends", anywhere), a plain calendar event ("Guest founder visit", "Office Hours":
 *  no D2L words and no work word by isWorkTitle: event words first, then work words) is not work: kind "event" (kept
 *  for the card, never counted, warned about or nudged as homework); one that names work has nothing to turn in
 *  (noTurnIn). Its class needn't have a "- Due" item of its own (a talk series is all events). A feed
 *  that never uses D2L's words (Canvas, "Homework 5 [STAT 2001]") keeps every item as work. "- Availability Starts"
 *  only says when something opens: never an item. "- Availability Ends" belongs to its own item's due event, however
 *  far after it, while that due date is still in range (never one long past); an item with only a close event is kind CLOSES_KIND, never "due". */
export function parseIcs(text: string, now = Date.now()): Assignment[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n"); // unfold wrapped lines
  const out: Assignment[] = [];
  /** Events that only say when something closes ("Exam 2 - Availability Ends"), not when it is due. */
  const closing = new Set<Assignment>();
  /** Work: events in D2L's own due words ("- Due", "- Availability Ends"), or whose summary has a work word. */
  const work = new Set<Assignment>();
  /** Work by its title alone (no D2L words): an instructor's calendar entry, with nothing to turn in. */
  const noTurnIn = new Set<Assignment>();
  /** The feed uses D2L's words somewhere (read over the whole feed, past and far-off events too). */
  let d2lFeed = false;
  /** Every "- Due" event in the feed (past and far-off ones too), by class + title: its due times. */
  const dueTimes = new Map<string, number[]>();
  /** The class an event belongs to when its LOCATION is empty: D2L's own class id in its URL (".../calendar/220101/
   *  event/..."), so two classes' "Quiz 1" at the same minute never fold into one; else its UID (never folded). */
  const where = new Map<Assignment, string>();
  const ouOf = (url?: string) => (url ? (url.match(/\/d2l\/le\/calendar\/(\d+)\//) ?? [])[1] : undefined);
  const id = (a: { course: string; title: string }, ou?: string) => `${a.course.toLowerCase() || (ou ? `ou:${ou}` : "")}|${a.title.toLowerCase()}`;
  let ev: Record<string, string> | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === "BEGIN:VEVENT") ev = {};
    else if (line === "END:VEVENT") {
      if (ev) {
        const when = icsDate(ev.DUE ?? ev.DTEND ?? ev.DTSTART ?? "");
        const summary = unescape(ev.SUMMARY ?? "");
        const fallback = unescape(ev.LOCATION ?? ev.CATEGORIES ?? "");
        const starts = D2L_STARTS.test(summary);
        const ends = D2L_ENDS.test(summary);
        const due = D2L_DUE.test(summary) || ends;
        if (summary && (due || starts)) d2lFeed = true;
        const ou = ouOf(ev.URL ? unescape(ev.URL) : undefined);
        if (summary && when && D2L_DUE.test(summary)) {
          const k = id(splitCourse(summary, fallback), ou);
          dueTimes.set(k, [...(dueTimes.get(k) ?? []), when.date.getTime()]);
        }
        if (!starts && when && summary && when.date.getTime() > now - 86400e3 && when.date.getTime() < now + 120 * 86400e3) {
          const { title, course } = splitCourse(summary, fallback);
          const a: Assignment = { title, course, due: human(when.date, when.timed), due_iso: localIso(when.date), kind: kindOf(title), url: ev.URL ? unescape(ev.URL) : undefined, source: "feed" };
          out.push(a);
          if (!course) where.set(a, ou ? `ou:${ou}` : `uid:${ev.UID ?? out.length}`);
          if (ends) closing.add(a);
          if (due || isWorkTitle(summary)) work.add(a); // the whole summary: "Case Study 2 Due" is work
          // an instructor's own calendar entry that names work ("Exam 2 (in class)", "Speech 2"): nothing to turn in, and
          // D2L's due list never lists it
          if (!due && work.has(a)) noTurnIn.add(a);
        }
      }
      ev = null;
    } else if (ev) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const name = line.slice(0, i).split(";")[0].toUpperCase();
      if (!(name in ev)) ev[name] = line.slice(i + 1);
    }
  }
  // a plain event in a D2L feed (no D2L words, no work word): a calendar event, not work; one with a work word has no
  // turn-in (noTurnIn)
  for (const a of out) {
    if (d2lFeed && !work.has(a)) a.kind = "event";
    else if (d2lFeed && noTurnIn.has(a)) a.noTurnIn = true;
  }
  // one item per class + title + due date: the same title on two dates ("Weekly Reflection" this week and next) is
  // two items; on one date (start + due) it is one, the later time. An "Availability Ends" event belongs to the due
  // event of the same item before it, at any distance (a quiz due tomorrow that closes 11 days later): the due event
  // always wins ("Exam 2 - Due" 9:30 over "Exam 2 - Availability Ends" 10:50), as D2L's own due list (d2l.ts
  // calendarDue) reads it, so the two sources agree and neither marks it "moved". A close event with no due event of
  // its own only says when it closes: CLOSES_KIND.
  const at = (a: Assignment) => new Date(a.due_iso ?? "").getTime();
  const ouKey = (a: Assignment) => (where.get(a)?.startsWith("ou:") ? where.get(a)!.slice(3) : undefined);
  const seen = new Map<string, Assignment>();
  for (const a of out) {
    if (closing.has(a)) {
      // only a due date still in the feed's range (from yesterday on): a due date long past ("Participation Check - Due"
      // 20 days ago) is another run of the item, and never swallows this close
      if ((dueTimes.get(id(a, ouKey(a))) ?? []).some((t) => t <= at(a) + 60e3 && t > now - 86400e3)) continue;
      a.kind = CLOSES_KIND;
    }
    const k = `${id(a, ouKey(a))}|${(a.due_iso ?? "").slice(0, 10)}${where.has(a) && !ouKey(a) ? `|${where.get(a)}` : ""}`;
    const prev = seen.get(k);
    const better = !prev || (closing.has(prev) && !closing.has(a)) || (closing.has(prev) === closing.has(a) && (a.due_iso ?? "") > (prev.due_iso ?? ""));
    if (better) seen.set(k, a);
  }
  return [...seen.values()].sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? ""));
}
