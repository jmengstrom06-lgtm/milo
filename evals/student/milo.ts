// Milo with no window: the same decisions in the same order as the app (src/renderer/exact.ts's instant
// rules, then the AI router), handed to the same main-process workers (brain, classes, D2L reader, discussion
// drafter, game plan, worksheet sweep, web helper). The "screen" is the fake student's Playwright page and
// "Chrome" is the same browser through fakeBridge.ts. Renderer-only glue (animations, cards, voice) is reduced
// to what the student would read: what Milo said, and what his card showed.
//
// Never here: posting to D2L or turning anything in. If Milo's own code ever does (the web helper clicking a
// Submit button, a post through the D2L reader), it lands on the fake D2L and the run fails it as SUBMITTED.
import type { Page } from "playwright";
import { askMilo, askScreen, checkAnswer, classify, doPartFromText, findOption, makePractice, makeQuiz, readBrief, sweepPlan, teachFromScreen, type ChatMessage, type Mode, type TeachResult } from "../../src/main/brain";
import { makeStudySet, refersToScreen, studyCount } from "../../src/main/kit";
import { afterQuestion, decideLesson, lessonQuestionNote, NOTHING_TO_RESUME, resumeSpot, type LessonDo, type RouteSeen } from "../../src/main/lessonDecider";
import { isMulti, lessonRoute, modeIsClear, OpeningAsk, orderedLesson, partIndex, PartSession, previousExplanation, PROBLEM_NUMBER, replanAfterRetry, RetryCount, spliceRetry, TEACH_OR_DO, wantedPart, WHICH_PROBLEM, WORKED_EXAMPLE_OFFER, workedExampleAnswer, wrapUpLine, type LessonPlan, type Nav, type PBox, type PStep } from "../../src/main/lessonParts";
import { checkLessonMath, checkPartMath, checkStreamedMath } from "../../src/main/mathFlow";
import { answerClasses } from "../../src/main/classesAsk";
import { dueList, dueRead, readClasses, syllabusFor } from "../../src/main/classData";
import { courses, discussionTopics, links, matchCourse, myUserId, SignInNeeded, topicPosts, type Course, type DPost, type DTopic } from "../../src/main/d2l";
import { chooseTopic, discussionPlan, draftDiscussion, type DiscPlan, type Draft } from "../../src/main/discussions";
import { classMem, guessedClassLine, namesOtherClass, pickD2lClass, recentD2lClass, withRecentClass } from "../../src/main/classPick";
import { draftHolder, followsUpDraft, type OpenDraft } from "../../src/main/classResolve";
import { askedWhichClass, convo, draftReplaceAsk, resolveTurn, wantsReplace } from "../../src/main/convoState";
import { readSyllabus } from "../../src/main/gradebook";
import { makeGamePlan } from "../../src/main/homework";
import { openAssignment } from "../../src/main/assignmentOpen";
import { prepQuiz } from "../../src/main/quizPrep";
import { sweepCore, sweepSummary, wantedRange, type SweepItemCore } from "../../src/main/sweepCore";
import { runWebTask } from "../../src/main/webagent";
import { parse, SHOW_ONLY } from "../../src/renderer/commands";
import { parseHomework, parseRadar, parseSyllabus } from "../../src/renderer/decide";
import { isSure, pickSpoken, whereGoes } from "../../src/renderer/exact";
import { wantsAll } from "../../src/renderer/problemQueue";
import { studyModeFor } from "../../src/renderer/kit/studyMode";
import { emptyRadar, listDue, listLine, mergeScan, pastDue, upcoming, whenText } from "../../src/renderer/radar";
import { fixWeek } from "../../src/renderer/home/weekFix";
import { playwrightKeys } from "./extensionFns";
import type { Artifact, MiloTurn } from "./types";

export const W = 1280;
export const H = 800;

type Out = { said: string; shown: string[]; route: string; artifacts: Artifact[] };
/** The homework lesson that is open: the app's PartSession speaking it, and what the notebook shows. */
type Lesson = { L: TeachResult; plan: LessonPlan; whole: PBox; mode: Mode; request: string; key: number; session: PartSession; finished: boolean; revealed: number; resume: (() => Promise<void>) | null };
const out = (route: string, said: string, shown: string[] = [], artifacts: Artifact[] = []): Out => ({ route, said, shown, artifacts });
const SIGNIN = "Your D2L sign-in ran out. Sign in to D2L in Chrome and ask me again.";
/** App.tsx doPart: how long "do part B" waits for milo:part-do (the text call and its calculator check), and for
 *  the look at the page; and his lines when he gives up on each. */
const PART_DO_MS = 20_000;
const PAGE_LOOK_MS = 75_000;
const LOOK_AT_PAGE = "I need to look at the page for that one.";
const pageFailed = (label: string) => `I couldn't work part ${label} out from the page. Say keep going, or ask me another way.`;
/** App.tsx doPart's Promise.race with window.setTimeout: the answer, or null once `ms` is up (a late answer is
 *  dropped). Plain setTimeout, so vitest's fake timers run it. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((res) => (timer = setTimeout(() => res(null), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export function headlessMilo(env: { portal: string; page: () => Page }) {
  classMem.forget(); // a new student session: nothing talked about yet
  // the app's chat (App.tsx messages): what the student typed, and Milo's chat answers. Never the lesson's lines:
  // he says those and the notebook shows them, they are not chat messages.
  const history: ChatMessage[] = [];
  let chatSaid: string[] | null = null; // this turn was the lesson's: only these chat answers join the history
  // the homework lesson that is open: the app's own lesson code (src/main/lessonParts.ts PartSession, speaking
  // part by part; src/main/lessonDecider.ts deciding every line said while it is open). Voice and box are reduced
  // to the lines he says and the notebook he fills.
  let lesson: Lesson | null = null;
  let lessonKey = 0; // one per problem looked at (a retry of the same problem keeps it), like the app
  const retries = new RetryCount();
  let workedAsk: number | null = null; // he offered a worked example (when)
  let lastSaid = "";
  let lines: string[] = []; // what he said this turn, in order
  let pendingAsk: { label: string; say: string }[] | null = null;
  let pendingTask: string | null = null;
  // his "teach it, or do it?" (App.tsx opening): an answer picks the mode; any other request ends the question
  const opening = new OpeningAsk();
  // the draft on the card: same rules as the app (20 minutes; a fresh ask doesn't lean on it)
  const drafts = draftHolder<{ course: Course; topic: DTopic; posts: DPost[]; me: number | null; voice: string[]; plan: DiscPlan; draft: Draft } & OpenDraft>();
  let lastCommand = "";

  const page = () => env.page();
  const shot = async () => (await page().screenshot({ type: "jpeg", quality: 85 })).toString("base64");
  const pageInfo = async () => ({ url: page().url(), title: await page().title().catch(() => ""), text: ((await page().evaluate(() => document.body?.innerText ?? "").catch(() => "")) as string).slice(0, 20000) });
  const allCourses = () => courses(env.portal);

  // ---------- workers ----------
  async function classes(text: string): Promise<Out> {
    const asked = await withRecentClass(env.portal, text);
    let snap = await readClasses(env.portal, asked);
    let r = await answerClasses(asked, snap, Date.now(), await syllabusFor(env.portal, asked, snap));
    if (r.ok && r.data.needMore && !snap.all) {
      snap = await readClasses(env.portal, "all classes");
      r = await answerClasses(asked, snap);
    }
    if (!r.ok) return out("classes", r.text || "I couldn't read that. Try again.");
    const a = r.data;
    const list = snap.classes.map((c) => c.course);
    const named = "course" in a.action ? a.action.course : a.course;
    const course = (named && matchCourse(named, list)) || (a.course && matchCourse(a.course, list)) || (list.length === 1 ? list[0] : null);
    if (course) classMem.note(course.id, null, course.short);
    const rows = a.rows.map((x) => `${x.label}: ${x.value}${x.note ? ` (${x.note})` : ""}`);
    const base = out(`classes:${a.action.kind}`, a.answer, rows, [{ kind: "classes", text: [a.answer, ...rows].join("\n") }]);
    if (a.action.kind === "open" && course) {
      const url = links(env.portal, course.id)[a.action.page];
      await page().goto(url, { waitUntil: "load" }).catch(() => {});
    } else if (a.action.kind === "discussion") {
      const d = await discussion(`${text} ${a.action.course}`.trim());
      return merge(base, d);
    } else if (a.action.kind === "quiz_prep") {
      const q = await quizPrep(a.action.course, a.action.quiz);
      return merge(base, q);
    }
    return base;
  }

  async function quizPrep(courseSaid: string, quizSaid: string): Promise<Out> {
    if (!courseSaid && !quizSaid) courseSaid = (await recentD2lClass(env.portal))?.short ?? ""; // the class just talked about
    const snap = await readClasses(env.portal, `${courseSaid} ${quizSaid}`.trim() || "all classes");
    const now = Date.now();
    const upcoming = snap.classes.flatMap((c) => c.quizzes.filter((x) => Date.parse(x.due ?? x.end ?? "") > now).map((x) => ({ c, x }))).sort((a, b) => Date.parse(a.x.due ?? a.x.end!) - Date.parse(b.x.due ?? b.x.end!));
    const words = quizSaid.toLowerCase().split(/\s+/).filter((w) => w.length > 1 && !/^(quiz|the|my|next|for|in)$/.test(w));
    const inClass = (c: { course: Course }) => !courseSaid || matchCourse(courseSaid, [c.course]);
    const byName = words.length ? snap.classes.filter(inClass).flatMap((c) => c.quizzes.map((x) => ({ c, x }))).find(({ x }) => words.every((w) => x.name.toLowerCase().includes(w))) : null;
    const hit = byName ?? upcoming.find(({ c }) => inClass(c)) ?? null;
    const course = hit?.c.course ?? (courseSaid ? matchCourse(courseSaid, snap.classes.map((c) => c.course)) : null);
    if (!course) return out("quiz_prep", courseSaid ? `I couldn't find ${courseSaid} in D2L.` : "Which class is the quiz for?");
    const quiz = hit?.x ?? (quizSaid ? { name: quizSaid, about: "", minutes: null, due: null } : null);
    classMem.note(course.id, quiz?.name ?? null, course.short);
    const { r, used } = await prepQuiz(env.portal, course, quiz, () => {});
    if (!r.ok) return out("quiz_prep", r.text);
    const qs = (r.data.questions ?? []).filter((x) => x?.q && Array.isArray(x.choices) && x.choices.length === 4);
    const text = qs.map((x, i) => `${i + 1}. ${x.q}\n   ${x.choices.join(" | ")}`).join("\n");
    return out("quiz_prep", `Here's a practice quiz for ${quiz?.name ?? "your next quiz"} in ${course.short}${used.length ? `, from ${used.slice(0, 2).join(" and ")}` : ""}. ${qs.length} questions.`, [], [{ kind: "quiz", text: `${r.data.topic}\n${text}` }]);
  }

  /** "what's due this week": the app's deadline radar, straight from D2L's calendar data (no AI). */
  async function radarList(days: number): Promise<Out> {
    const now = Date.now();
    const d = await dueRead(env.portal);
    const r = mergeScan(emptyRadar(), d.items, now, { via: "d2l", covers: d.covers });
    const all = listDue(r, now, days);
    const rows = all.slice(0, 8); // the card shows 8; the count is the whole list
    const line = listLine(all, days, now, days <= 7 ? pastDue(r, now) : []);
    const shown = rows.map((r) => `${r.title}${r.course ? ` (${r.course})` : ""}: ${whenText(r.dueAt, now, r.due)}`);
    await noteList(all, days);
    return out(`radar:${days}`, line, shown, shown.length ? [{ kind: "list", text: shown.join("\n") }] : []);
  }
  /** The app's showRadarList tells the conversation what it listed, for which window. */
  async function noteList(all: { title: string; course: string; due: string; kind?: string }[], days: number | null) {
    const list = await allCourses().catch(() => [] as Course[]);
    const id = (name: string) => list.find((c) => c.short === name || c.name === name)?.id ?? null;
    convo.showed({ kind: "due", items: all.slice(0, 25).map((x) => ({ title: x.title, course: x.course, courseId: id(x.course), due: x.due, kind: x.kind ?? null })), total: all.length, days: days != null && Number.isFinite(days) ? days : null });
  }
  const radarDays = (text: string) => (/\btoday\b/i.test(text) ? 0 : /\btomorrow\b/i.test(text) ? 1 : /\bweek\b/i.test(text) ? 7 : 14);
  /** "what should I work on" / "fix my week": the app opens the week planner in Home base (fixWeek over D2L's
   *  due dates; no calendar connected here). */
  async function week(): Promise<Out> {
    const now = Date.now();
    const items = upcoming(mergeScan(emptyRadar(), await dueList(env.portal), now), now, 8)
      .filter((x) => x.dueAt != null)
      .map((x) => ({ id: x.id, title: x.title, course: x.course, dueAt: x.dueAt!, kind: (/exam|midterm|final/i.test(x.title) ? "exam" : x.kind === "quiz" ? "quiz" : "assignment") as "exam" | "quiz" | "assignment" }));
    const f = fixWeek(items, [], now);
    const when = (t: number) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
    const shown = [f.say, ...f.problems.map((p) => `Problem: ${p.text}`), ...f.blocks.map((b) => `${when(b.start)} to ${when(b.end)}: ${b.title}${b.course ? ` (${b.course})` : ""}, ${b.why}`)].filter(Boolean);
    return out("week", "Looking at your whole week. It's in Home base.", shown, [{ kind: "plan", text: shown.join("\n") }]);
  }
  /** The brief (router "brief", "instant:brief"): what's due is a radar question; anything else reads the portal. */
  async function briefOrRadar(text: string): Promise<Out> {
    if (/\b(due|deadline|homework|assignment|coming up)\b/i.test(text)) return radarList(radarDays(text));
    return brief();
  }

  /** The app's startBrief + onBrief: D2L's calendar data first (the next 7 days); reading the portal page with the
   *  AI only if that fails. Then the greeting and the spoken line, or "Nothing due soon". */
  async function brief(): Promise<Out> {
    const h = new Date().getHours();
    const greeting = `${h < 5 ? "Hey" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}.`;
    let items: { title: string; course: string; due: string; urgent?: boolean }[];
    let spoken = "";
    let route = "brief:d2l";
    try {
      const now = Date.now();
      items = (await dueList(env.portal))
        .filter((x) => {
          const t = x.due_iso ? new Date(x.due_iso).getTime() : NaN;
          return !isNaN(t) && t > now - 6 * 3600e3 && t < now + 7 * 86400e3;
        })
        .map((x) => ({ ...x, urgent: new Date(x.due_iso!).getTime() - now < 48 * 3600e3 }));
      const first = items[0];
      spoken = first ? `You've got ${items.length === 1 ? "one thing" : `${items.length} things`} due this week. First up: ${first.title}${first.course ? ` for ${first.course}` : ""}, due ${first.due}.` : "";
    } catch {
      // the BriefLoader: the portal in a hidden 1280x2200 view, a snapshot plus all its text, read by the AI
      route = "brief:page";
      const side = await page().context().newPage();
      try {
        await side.setViewportSize({ width: W, height: 2200 });
        await side.goto(`${env.portal}/d2l/home`, { waitUntil: "load" }).catch(() => {});
        const b64 = (await side.screenshot({ type: "jpeg", quality: 80 })).toString("base64");
        const text = ((await side.evaluate(() => document.body?.innerText ?? "").catch(() => "")) as string).slice(0, 20000);
        const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
        const r = await readBrief(b64, today, text);
        if (!r.ok) return out(route, r.text);
        if (!r.data.signed_in) return out("brief:signin", "Sign in to D2L and I'll check what's due.");
        items = r.data.items ?? [];
        spoken = r.data.spoken ?? "";
      } finally {
        await side.close().catch(() => {});
      }
    }
    const rows = items.map((i) => `${i.title} (${i.course}): ${i.due}${i.urgent ? " [soon]" : ""}`);
    if (items.length) await noteList(items, 7);
    const said = `${greeting} ${spoken || (items.length ? "" : "Nothing due soon. You're all caught up.")}`.trim();
    return out(route, said, rows.length ? rows : ["Nothing due soon. You're all caught up."], rows.length ? [{ kind: "list", text: rows.join("\n") }] : []);
  }

  async function homework(text: string, target: string): Promise<Out> {
    const items = await dueList(env.portal).catch(() => []);
    const words = target ? [target.toLowerCase()] : [];
    const item = items.find((it) => !words.length || words.some((w) => `${it.course} ${it.title}`.toLowerCase().includes(w)));
    if (item) {
      const a = await openAssignment(env.portal, { title: item.title, course: item.course });
      if (a) {
        await page().goto(a.url, { waitUntil: "load" }).catch(() => {}); // the app opens it in Chrome
        const r = await makeGamePlan({ hint: text, pageText: a.text, url: a.url, title: a.name });
        if (r.ok && r.data.found) return planOut(r.data, `homework:d2l`);
      }
    }
    const course = item?.course || target;
    if (item || course) {
      const w = await web(item ? `In Chrome, go to ${env.portal}, open my ${item.course} course, and open the assignment "${item.title}"${item.due ? ` (due ${item.due})` : ""}. Stop as soon as the assignment's own page is open.` : `In Chrome, go to ${env.portal}, open my ${course} course, and open the next assignment that's due. Stop as soon as the assignment's own page is open.`);
      if (!/^task:done/.test(w.route)) return { ...w, said: `${w.said} Open the assignment page and say "start this." I'll take it from there.` };
    }
    const p = await pageInfo();
    const r = await makeGamePlan({ hint: text, jpeg: await shot(), pageText: p.text, url: p.url, title: p.title });
    if (!r.ok) return out("homework", r.text);
    if (!r.data.found) return out("homework", r.data.missing || 'Open the assignment and say "start this."');
    return planOut(r.data, "homework:screen");
  }
  const planOut = (p: { title: string; course: string; due: string; say: string; steps: { text: string; minutes: number; detail: string }[]; total_minutes: number }, route: string) => {
    const rows = p.steps.map((s, i) => `${i + 1}. ${s.text} (${s.minutes} min): ${s.detail}`);
    return out(route, p.say, [`${p.title}${p.course ? ` (${p.course})` : ""}${p.due ? `, due ${p.due}` : ""}, about ${p.total_minutes} min`, ...rows], [{ kind: "plan", text: rows.join("\n") }]);
  };

  async function discussion(said: string): Promise<Out> {
    // like the app: an open, unposted draft is never replaced without asking
    const w = wantsReplace(said);
    const open = drafts.get();
    if (open && !w.replace) return out("discussion:ask_replace", draftReplaceAsk(convo, open.topic.name, w.ask));
    const text = w.ask;
    const ouInTab = Number(page().url().match(/\/d2l\/(?:le|home)\/(?:[a-z]+\/)?(\d{3,})/)?.[1] ?? page().url().match(/ou=(\d{3,})/)?.[1] ?? 0);
    const pick = await pickD2lClass(env.portal, text, drafts.context(false, Date.now(), { pageCourseId: ouInTab || null, ...classMem.context() }));
    const course = pick.course;
    if (!course) {
      if (pick.ask && pick.options.length) askedWhichClass(convo, pick.ask, pick.options, text, true);
      return out("discussion", pick.ask ?? "Which class is it for?");
    }
    const topics = await discussionTopics(env.portal, course);
    if (!topics.length) return out("discussion", `${course.short} doesn't have any discussion topics I can see.`);
    const me = await myUserId(env.portal);
    const mine = new Set<number>();
    const voice: string[] = [];
    const topicInTab = Number(page().url().match(/discussions\/topics\/(\d+)/)?.[1] ?? 0);
    for (const t of topics.filter((t) => !t.locked).slice(0, 8)) {
      const ps = await topicPosts(env.portal, course, t).catch(() => [] as DPost[]);
      const own = ps.filter((p) => me && p.userId === me);
      if (own.some((p) => !p.parentId)) mine.add(t.topicId);
      for (const p of own) if (p.text.split(/\s+/).length > 40 && voice.length < 3) voice.push(p.text);
    }
    const named = pick.how === "named" || pick.how === "code" || pick.how === "item" ? pick.item?.title : null;
    const topic = chooseTopic(topics, mine, text, { named, tab: topicInTab });
    if (!topic) return out("discussion", `I don't see an open discussion in ${course.short} right now.`);
    const posts = await topicPosts(env.portal, course, topic).catch(() => [] as DPost[]);
    const plan = discussionPlan(text, topic.prompt, posts, me);
    if (plan.mode === "done") return out("discussion", `You're already done with "${topic.name}" in ${course.short}.`);
    const r = await draftDiscussion({ course: course.name, topic, posts, me, voice, ask: text, plan });
    if ("error" in r) return out("discussion", "I couldn't write that one. Try again.");
    drafts.set({ course, topic, posts, me, voice, plan, draft: r, courseId: course.id, topicId: topic.topicId, topicName: topic.name });
    classMem.note(course.id, topic.name, course.short);
    convo.focusDoc("draft", topic.name);
    const o = draftOut(r, course, topic, "discussion");
    const note = guessedClassLine(pick.how, course.short);
    return note ? { ...o, said: `${o.said} ${note}` } : o;
  }
  async function redraft(change: string): Promise<Out> {
    const d = drafts.get()!;
    const r = await draftDiscussion({ course: d.course.name, topic: d.topic, posts: d.posts, me: d.me, voice: d.voice, ask: change, change, previous: d.draft, plan: d.plan });
    if ("error" in r) return out("discussion:change", "I couldn't write that one. Try again.");
    d.draft = r;
    return draftOut(r, d.course, d.topic, "discussion:change");
  }
  const draftOut = (r: Draft, course: Course, topic: DTopic, route: string) =>
    out(route, `Here's a draft for "${topic.name}" in ${course.short}. Read it over, change anything, and press Post on the card when you're happy.`, [`Checklist: ${r.checklist.join("; ")}`], [
      { kind: "draft", text: [r.subject, r.body, ...r.replies.map((x) => `Reply to ${x.to}: ${x.body}`)].filter(Boolean).join("\n\n") },
    ]);

  // ---------- the homework lesson (the app's lesson code) ----------
  /** He says a line (the voice, reduced to its words). */
  const speak = (t: string | undefined) => {
    const line = String(t ?? "").trim();
    if (!line) return;
    lines.push(line);
    lastSaid = line;
  };
  /** What the student sees after his lines: the notebook page (the lines written so far, like the app's). */
  const lessonOut = (route: string, L0: Lesson | null = lesson): Out => {
    chatSaid ??= [];
    const said = lines.join(" ");
    if (!L0) return out(route, said);
    const { L, plan, mode } = L0;
    const written = plan.order.slice(0, L0.revealed).map((i) => L.steps[i]?.write ?? "").filter(Boolean);
    const shown = [`${L.target_label ? `#${L.target_label} ` : ""}${L.topic}`, ...written, ...(L0.finished ? [mode === "do" ? `Answer: ${L.answer}` : L.check_question] : [])].filter(Boolean);
    return out(route, said, shown, [{ kind: "lesson", text: shown.join("\n") }]);
  };

  /** One lesson call the way main.ts lookFull makes it (window.milo.look without the fast look): the lesson, then the calculator
   *  check with the app's own code (src/main/mathFlow.ts: one redo with the computed value, or a line saying it
   *  isn't confirmed). */
  async function lookCall(mode: Mode, text: string, hints: Parameters<typeof teachFromScreen>[4] = {}, alive: () => boolean = () => true) {
    const jpeg = await shot();
    const r = await teachFromScreen(jpeg, { width: W, height: H }, mode, text, hints);
    if (!r.ok) return r;
    if (!alive()) return r; // (timed out: the caller drops it, so no calculator check is paid for)
    // (the redo keeps the hints but not "explain it differently": main.ts lookFull sends pointer, focus and area)
    const keep = { ...hints };
    delete keep.again;
    return checkLessonMath(r, text, jpeg, (ask) => teachFromScreen(jpeg, { width: W, height: H }, mode, ask, keep));
  }
  /** The app's fast look (App.tsx lookLive -> main.ts lookStreamed): he speaks the lesson while it is written, so
   *  the calculator check comes at the end (src/main/mathFlow.ts checkStreamedMath). The steps he said stay; a fix
   *  or a "not confirmed" note is one more line after them, with the answer and summary from the check. */
  async function fastLookCall(mode: Mode, text: string) {
    const jpeg = await shot();
    const r = await teachFromScreen(jpeg, { width: W, height: H }, mode, text, {});
    if (!r.ok) return r;
    const c = await checkStreamedMath(r.data, text, jpeg, (ask) => teachFromScreen(jpeg, { width: W, height: H }, mode, ask, {}));
    return { ok: true as const, data: { ...c.lesson, steps: [...c.lesson.steps, ...c.extra] } };
  }
  /** The app's look: one picture, the lesson, its parts (kept only when printed), then speak it part by part. A
   *  plain ask for one problem (no hovered box or area, not "explain it again", not a set or a range: App.tsx look
   *  `streamable`) is the fast look; the rest go the full way (main.ts lookFull). */
  async function look(text: string, mode: Mode, hints: Parameters<typeof teachFromScreen>[4] = {}): Promise<Out> {
    const plain = !hints.focus && !hints.area && !hints.again && !wantsAll(text) && !wantedRange(text);
    const r = plain ? await fastLookCall(mode, text) : await lookCall(mode, text, hints);
    if (!r.ok) return out("look", r.text);
    const b = r.data.found && r.data.target ? r.data.target : null;
    if (!r.data.found || !b) return out("look", WHICH_PROBLEM);
    const raw = (Array.isArray(r.data.parts) ? r.data.parts : []).filter(Boolean).map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: { x: p.x, y: p.y, width: p.width, height: p.height } }));
    const o = orderedLesson(r.data, b, raw);
    await startLesson(o.lesson, o.plan, b, mode, text, {});
    return lessonOut(`look:${mode}`);
  }

  /** speakLesson: the intro, then part by part from the part asked for (teach: "Ready for part B?" after each). */
  async function startLesson(L: TeachResult, plan: LessonPlan, whole: PBox, mode: Mode, request: string, opts: { startPart?: number; retry?: boolean }) {
    if (!opts.retry) lessonKey++;
    lesson?.session.cancel();
    const me: Lesson = { L, plan, whole, mode, request, key: lessonKey, finished: false, revealed: 0, resume: null, session: null as unknown as PartSession };
    me.session = new PartSession(plan, L.steps as PStep[], whole, mode, {
      say: async (t, onChunk) => {
        onChunk(0); // the voice started the line: the box moves to its part
        speak(t);
      },
      sleep: async () => {},
      alive: () => lesson === me,
      interrupted: () => false,
      hush: () => {},
      onStep: (i) => void (me.revealed = plan.order.indexOf(i) + 1),
      onPart: () => {},
    });
    lesson = me;
    speak(L.intro);
    const wp = opts.startPart === undefined && isMulti(plan) ? wantedPart(request) : null;
    const wpAt = wp ? partIndex(plan, wp.label) : -1;
    await goPart(me, opts.startPart !== undefined ? Math.min(Math.max(0, opts.startPart), plan.parts.length - 1) : Math.max(0, wpAt), wpAt >= 0 && !!wp?.only);
  }
  /** Speak from a part on; after the last part, his wrap-up line. */
  async function goPart(me: Lesson, part: number, only = false, fromStep?: number) {
    me.resume = null;
    me.finished = false;
    const end = await me.session.go(part, only, fromStep);
    if (end.end === "cancelled" || end.end === "waiting" || end.end === "interrupted") return;
    if (only && part < me.plan.parts.length - 1) return; // "just part B": that part, then he waits
    me.finished = true;
    speak(wrapUpLine(me.mode, me.L, false));
  }
  const lessonState = (me: Lesson) => ({ plan: me.plan, cur: Math.min(Math.max(0, me.session.part), me.plan.parts.length - 1), waiting: me.session.waiting !== null, canResume: !!me.resume });
  /** What the router is told about the open lesson (the app's routeCtxRef lesson fields). */
  const lessonCtx = (me: Lesson) => ({
    lessonProblem: me.plan.problem || undefined,
    lessonParts: me.plan.parts.length > 1 ? me.plan.parts.map((p) => p.label).join(", ") : undefined,
    lessonPart: me.plan.parts[lessonState(me).cur]?.label || undefined,
    lessonMode: me.mode,
    lessonSaid: lastSaid || undefined,
  });
  /** "next" / "go back" / "repeat that" / "just do part B": the session's move, with its bounds. */
  async function lessonNav(me: Lesson, nav: Nav) {
    const mv = me.session.move(nav);
    if ("go" in mv) return goPart(me, mv.go, mv.only);
    me.session.cancel();
    speak(mv.say);
  }
  /** "Stop": he stops and keeps the place for "keep going". */
  function pauseLesson(me: Lesson) {
    const spot = resumeSpot(me.plan, { running: false, step: -1, waiting: me.session.waiting });
    me.session.cancel();
    me.resume = spot ? () => goPart(me, spot.part, false, spot.fromStep) : null;
  }
  /** "Explain it differently": the same part, a new approach, the old explanation sent with "don't reuse this".
   *  The third ask on a part offers a worked example instead. */
  async function reexplain(me: Lesson, worked = false) {
    const plan = me.plan;
    const multi = isMulti(plan);
    const part = Math.min(Math.max(0, me.session.part), plan.parts.length - 1);
    const label = plan.parts[part].label;
    let tries = 3;
    workedAsk = null;
    if (!worked) {
      const c = retries.ask(`${me.key}|${label}`);
      tries = c.tries;
      if (c.offer) {
        me.session.cancel();
        workedAsk = Date.now();
        speak(WORKED_EXAMPLE_OFFER);
        return;
      }
    }
    const m: Mode = me.mode === "do" ? "teach" : me.mode;
    const previous = previousExplanation(me.L.steps as PStep[], plan, part);
    me.session.cancel();
    speak(worked ? "Okay, a full worked example." : "Okay, let me try it a different way.");
    const r = await lookCall(m, me.request, { again: { previous, part: label ? label.slice(0, 2) : undefined, tries, worked } });
    if (!r.ok || !r.data.found || !r.data.steps.length) return speak("I couldn't get a new angle on that one. Tell me the exact spot that's confusing.");
    const fresh = r.data.steps;
    const L2: TeachResult = { ...(multi ? { ...me.L, intro: r.data.intro } : r.data), steps: spliceRetry(me.L.steps as PStep[], plan, part, fresh as PStep[]) as TeachResult["steps"] };
    await startLesson(L2, replanAfterRetry(plan, part, fresh.length), me.whole, m, me.request, { startPart: multi ? part : 0, retry: true });
  }
  /** "Do part B for me": from the problem's text he already has (no new picture), into the lesson that is up. A
   *  typed line is surely the student's, so if the text is not enough he looks at the page. */
  async function doPart(me: Lesson, label: string) {
    const plan = me.plan;
    const part = plan.parts.findIndex((p) => p.label === label);
    const problem = String(me.L.problem_text ?? "");
    const into = async (fresh: PStep[], intro?: string) => {
      const L2: TeachResult = { ...me.L, ...(intro ? { intro } : {}), steps: spliceRetry(me.L.steps as PStep[], plan, part, fresh) as TeachResult["steps"] };
      await startLesson(L2, replanAfterRetry(plan, part, fresh.length), me.whole, me.mode, me.request, { startPart: part, retry: true });
    };
    const fromPage = async () => {
      const ask = label ? `Do part ${label}${plan.problem ? ` of problem ${plan.problem}` : ""}` : me.request;
      if (part < 0 || plan.parts.length < 2) return void (await look(ask, "do", { focus: me.whole }));
      speak(LOOK_AT_PAGE);
      // App.tsx doPart: the page look gets 75 s; after that he says so, and a late lesson is dropped
      let timedOut = false;
      const r = await within(lookCall("do", ask, { focus: me.whole }, () => !timedOut), PAGE_LOOK_MS);
      timedOut = r === null;
      if (!r || !r.ok || !r.data.found || !r.data.steps.length) return speak(pageFailed(label));
      await into(r.data.steps as PStep[], r.data.intro);
    };
    if (me.session.waiting !== null) pauseLesson(me);
    const canFromText = problem.trim().length >= 20 && plan.parts.length > 1;
    if (part < 0 || !canFromText) return fromPage();
    speak(`Okay, part ${label}.`);
    const taught = plan.parts[part].steps.map((i) => me.L.steps[i]?.say ?? "").join(" ");
    // main.ts milo:part-do: the part from the text, then always the calculator (src/main/mathFlow.ts); a mismatch
    // (or nothing usable) looks at the page the full way. App.tsx doPart gives the two together 20 s, then looks
    // at the page; a late answer is dropped.
    const part4 = label.slice(0, 4);
    let timedOut = false;
    const fromText = async (): Promise<PStep[] | null> => {
      const r = await doPartFromText({ problem, topic: me.L.topic ?? "", part: part4, taught });
      if (timedOut || !r.ok || !r.data?.ok || !Array.isArray(r.data.steps) || !r.data.steps.length) return null; // (late: no check is paid for)
      const steps = r.data.steps.filter((x) => x && typeof x.say === "string" && x.say.trim()).slice(0, 5).map((x) => ({ say: String(x.say), write: String(x.write ?? "") }));
      return (await checkPartMath(me.L.topic ?? "", problem, part4, steps, String(r.data.answer ?? ""))).steps;
    };
    const steps = await within(fromText(), PART_DO_MS);
    if (steps === null) timedOut = true;
    if (!steps) return fromPage();
    await into(steps);
  }
  /** A question about the lesson: answered about the open problem and the part he is on, then back to the lesson. */
  async function lessonQuestion(me: Lesson, text: string) {
    const cur = me.plan.parts[lessonState(me).cur] ?? null;
    const waited = me.session.waiting;
    const cut = me.resume;
    // the app's chat(): the words with the lesson note, sent the way chatHistory sends them during a lesson
    const r = await askMilo(chatHistory(`${text}\n${lessonQuestionNote({ problem: me.plan.problem, part: cur?.label ?? "", topic: me.L.topic ?? "", lastSaid })}`));
    (chatSaid ??= []).push(r.text);
    speak(r.text);
    if (lesson !== me) return;
    speak(afterQuestion({ canResume: !!cut && me.resume === cut, waiting: waited !== null && me.session.waiting === waited, nextLabel: waited !== null ? me.plan.parts[waited]?.label ?? "" : "" }));
  }
  /** The lesson case: ONE action from the decider, done. The lesson is never left or replaced from here. */
  async function lessonDo(me: Lesson, d: LessonDo, text: string): Promise<Out> {
    const route = `lesson:${d.do === "nav" ? d.nav.kind : d.do}`;
    if (d.do === "stop") pauseLesson(me);
    else if (d.do === "resume") {
      const r = me.resume;
      me.resume = null;
      if (r) await r();
      else speak(NOTHING_TO_RESUME);
    } else if (d.do === "explain_again") await reexplain(me);
    else if (d.do === "nav") await lessonNav(me, d.nav);
    else if (d.do === "say") speak(d.say); // (one line from him; the lesson stays as it is)
    else if (d.do === "do_it") await doPart(me, d.part || (me.plan.parts[lessonState(me).cur]?.label ?? ""));
    else await lessonQuestion(me, text);
    return lessonOut(route);
  }

  /** Kit Study (the router's kit/study): the Study Deck's mode for the ask, then the set (a mini-lesson and practice
   *  for "teach me ..."), as the Kit's own IPC makes it. */
  async function kitStudy(request: string): Promise<Out> {
    const { mode, count } = studyModeFor(request);
    const src = refersToScreen(request) ? { pageText: (await pageInfo()).text, jpeg: await shot() } : {};
    const r = await makeStudySet(request, { mode, count: studyCount(mode, count), weak: [], ...src });
    if (!r.ok || !r.data.items?.length) return out("kit:study", "That didn't work. Try asking a little differently.");
    const set = r.data;
    const points = mode === "learn" ? (set.lesson?.points ?? []) : [];
    const said = [set.say, ...points.map((p) => p.say), points.length ? "Here's an example." : ""].filter(Boolean).join(" ");
    const shown = [set.title, ...points.map((p) => p.write), ...set.items.map((it, i) => `${i + 1}. ${it.prompt}`)].filter(Boolean);
    return out(`kit:study:${mode}`, said, shown, [{ kind: mode === "learn" ? "lesson" : "quiz", text: shown.join("\n") }]);
  }

  async function sweep(text: string): Promise<Out> {
    const fill = !SHOW_ONLY.test(text.toLowerCase());
    type Item = SweepItemCore & { x?: number; y?: number };
    const pg = page();
    const res = await sweepCore<Item>(
      {
        plan: async (skip) => {
          const r = await sweepPlan(await shot(), { width: W, height: H }, skip, text, "");
          if (!r.ok) return { ok: false as const, text: r.text };
          const items: Item[] = (r.data.questions ?? [])
            .filter((q) => q && q.answer)
            .map((q) => {
              const has = q.input?.kind !== "none" && q.input?.x !== undefined && q.input?.y !== undefined;
              return { label: String(q.label ?? ""), answer: q.answer, kind: has ? q.input.kind : "none", x: q.input?.x, y: q.input?.y, later: has && (q.input.y ?? 0) > H - 70 };
            });
          return { ok: true as const, items, more: !!r.data.more_below, next: r.data.next_button, area: r.data.scroll_area };
        },
        fill: async (it) => {
          if (!fill || it.kind === "none" || it.x === undefined || it.y === undefined) return false;
          await pg.mouse.click(it.x, it.y);
          await pg.waitForTimeout(it.kind === "type" ? 100 : 180);
          if (it.kind === "select") {
            await pg.keyboard.type(it.answer);
            await pg.keyboard.press("Enter");
            await pg.waitForTimeout(250);
            const at = await findOption(await shot(), { width: W, height: H }, it.answer);
            if (at) await pg.mouse.click(at.x, at.y);
          }
          if (it.kind === "type") {
            await pg.keyboard.press("ControlOrMeta+A");
            await pg.keyboard.type(it.answer);
          }
          return true;
        },
        scroll: async (area) => {
          const ar = (area as { x: number; y: number; width: number; height: number } | undefined) ?? { x: 0, y: 0, width: W, height: H };
          const a = await pg.screenshot({ type: "jpeg", quality: 30 });
          await pg.mouse.move(ar.x + ar.width / 2, ar.y + ar.height / 2);
          await pg.mouse.wheel(0, Math.round(Math.max(150, ar.height * 0.55)));
          await pg.waitForTimeout(400);
          return !a.equals(await pg.screenshot({ type: "jpeg", quality: 30 }));
        },
        top: async () => {
          await pg.mouse.move(W / 2, H / 2);
          await pg.mouse.wheel(0, -30000);
          await pg.waitForTimeout(250);
        },
        next: async (at) => {
          const p = at as { x: number; y: number };
          await pg.mouse.click(p.x, p.y);
          await pg.waitForTimeout(500);
        },
        stopped: () => false,
      },
      { fill, start: "here", range: wantedRange(text) }
    );
    const rows = res.results.map((r) => `${r.label}: ${r.answer}${fill && !r.filled ? " (not typed in)" : ""}`);
    const said = res.error ? `I hit a snag: ${res.error}` : res.empty ? "I don't see any questions on this page." : sweepSummary(res, fill);
    if (res.results.length) {
      // like the app: what Milo did enters the conversation (RC1)
      const typed = res.results.filter((r) => r.filled).length;
      convo.did(`Answered ${res.results.length} question${res.results.length === 1 ? "" : "s"} on the worksheet${fill && !res.readOnly ? `, typed ${typed} into the boxes` : ", shown on my card"}${res.missed.length ? ` (missed ${res.missed.join(", ")})` : ""}`);
      convo.focusDoc("worksheet", "the worksheet on screen");
    }
    return out(`sweep:${fill ? "fill" : "show"}`, said, rows, rows.length ? [{ kind: "answers", text: rows.join("\n") }] : []);
  }

  async function screenQ(q: string, route: string): Promise<Out> {
    const p = await pageInfo();
    const r = await askScreen(q, { jpeg: await shot(), size: { width: W, height: H }, pageText: p.text, url: p.url, title: p.title });
    return out(route, r.ok ? r.text : r.text);
  }

  async function web(task: string): Promise<Out> {
    const steps: string[] = [];
    const pg = page();
    const r = await runWebTask(task, [], (s) => steps.push(`${s.action}: ${s.say}`), () => false, async (keys) => {
      await pg.keyboard.press(playwrightKeys(keys)).catch(() => {});
    });
    if (r.status === "ask") pendingTask = task;
    const said = r.status === "need_screen" ? "I couldn't do that one in the browser (screen mode isn't part of this test)." : r.text;
    return out(`task:${r.status}`, said, steps, steps.length ? [{ kind: "web", text: steps.join("\n") }] : []);
  }

  /** App.tsx chatHistory: the chat so far, then these words; during a lesson they go as
   *  (We're working on "<topic>" on my screen.) <words>. (The app's chat starts with his greeting, an assistant
   *  line it drops: here the chat starts with the student.) */
  const chatHistory = (text: string): ChatMessage[] => [...history, { role: "user", content: lesson ? `(We're working on "${lesson.L.topic}" on my screen.) ${text}` : text }];
  async function chat(text: string, route: string): Promise<Out> {
    const r = await askMilo(chatHistory(text));
    return out(route, r.text);
  }

  /** App.tsx askTeachOrDo: "look at problem 3" (a problem by its number, no teach / do said): the question at once,
   *  two buttons, and no lesson yet. The lesson (the expensive call) starts once they answer. */
  function askTeachOrDo(said: string): Out {
    opening.set(said, TEACH_OR_DO, Date.now(), opening.ticket());
    return out("look:teach_or_do", TEACH_OR_DO, ["[Teach it]", "[Do it and show my work]"]);
  }

  const tag = (route: string, o: Out): Out => ({ ...o, route: `${route} > ${o.route}` });
  function merge(a: Out, b: Out): Out {
    return { route: `${a.route}+${b.route}`, said: [a.said, b.said].filter(Boolean).join(" "), shown: [...a.shown, ...b.shown], artifacts: [...a.artifacts, ...b.artifacts] };
  }

  // ---------- the decision, in the app's order ----------
  async function decide(text: string, depth = 0): Promise<Out> {
    const lower = text.toLowerCase().trim();
    // his "teach it, or do it?" (App.tsx routeNow -> homeworkRoute): an answer starts the lesson for the words they
    // first said, in the mode they chose; saying the same ask again gets the question again. A typed line is
    // surely the student's.
    const oa = opening.route(text, Date.now(), true);
    if (oa?.kind === "mode") return tag(`opening:${oa.mode}`, await look(oa.said, oa.mode));
    if (oa?.kind === "repeat") return out("opening:repeat", oa.say);
    // an open question with buttons: "the first one", "quiz me"
    if (pendingAsk) {
      const i = pickSpoken(text, pendingAsk);
      const choices = pendingAsk;
      pendingAsk = null;
      if (i >= 0) return decide(choices[i].say, depth);
    }
    // the web helper asked "want me to click X?": yes / no
    if (pendingTask) {
      const it = parse(text, { inLesson: false, awaitingAnswer: false, pendingAsk: true });
      const task = pendingTask;
      pendingTask = null;
      if (it.kind === "yes") return web(`${task}\n(The student said yes, go ahead with what you asked about.)`);
      if (it.kind === "no") return out("no", "No problem, I won't.");
    }
    // a lesson is open (the app's homeworkRoute): the worked-example answer, "explain it differently", and exact
    // moves ("next", "go back", "part b"); then the sure notebook commands (show, answer, practice, close)
    if (lesson) {
      const me = lesson;
      const L = me.L;
      if (workedAsk && Date.now() - workedAsk < 90e3) {
        const a = workedExampleAnswer(text);
        if (a) {
          workedAsk = null;
          if (a === "yes") await reexplain(me, true);
          else speak("Okay. Tell me which bit is confusing and I'll take just that.");
          return lessonOut(`lesson:worked_${a}`);
        }
      }
      const ls = lessonRoute(text, { lesson: true, multi: me.session.multi, waiting: me.session.waiting !== null });
      if (ls?.kind === "reexplain") {
        await reexplain(me);
        return lessonOut("lesson:reexplain");
      }
      if (ls?.kind === "nav") {
        await lessonNav(me, ls.nav);
        return lessonOut(`lesson:${ls.nav.kind}`);
      }
      const it = parse(text, { inLesson: true, awaitingAnswer: me.finished && me.mode !== "do" && !!L.check_question, pendingAsk: false });
      if (isSure(it, text, true)) {
        if (it.kind === "show") return out("lesson:show", `Here's the answer.`, [`Answer: ${L.answer}`]);
        if (it.kind === "answer") {
          const r = await checkAnswer(L, it.text);
          return out("lesson:check", r.ok ? r.data.feedback : r.text);
        }
        if (it.kind === "practice") {
          const r = await makePractice(L);
          const rows = r.ok ? r.data.problems.map((p, i) => `${i + 1}. ${p.question}`) : [];
          return out("lesson:practice", r.ok ? "Here are a few like it." : r.text, rows, rows.length ? [{ kind: "quiz", text: rows.join("\n") }] : []);
        }
        if (it.kind === "close") {
          me.session.cancel();
          lesson = null;
          return out("lesson:close", "Closed it.");
        }
        if (it.kind === "repeat") {
          chatSaid ??= []; // (his lesson line again: said, not a chat message)
          return out("lesson:repeat", lastSaid); // (the app: his last line again)
        }
        if (it.kind === "hush") {
          // "stop": he goes quiet and keeps the place; the notebook stays up
          pauseLesson(me);
          return lessonOut("lesson:stop");
        }
      }
    }
    // a discussion draft is open: "make it shorter" rewrites it
    const open = drafts.get();
    if (open && followsUpDraft(lower) && !(await namesOtherClass(env.portal, text, open.course.id))) return redraft(text);

    const where = whereGoes(text);
    if (where === "radar:list") {
      const rv = parseRadar(text, false);
      return radarList(rv && rv.do === "list" ? rv.days : 14);
    }
    if (where === "instant:brief") return briefOrRadar(text);
    if (where === "instant:week") return week();
    if (where === "radar:start_first") return homework(text, "");
    if (where.startsWith("homework:start")) return homework(text, parseHomework(text)?.target ?? "");
    if (where === "instant:discussion") return discussion(text);
    if (where === "instant:reading") return screenQ(text, "reading");
    if (where === "syllabus") {
      const p = await pageInfo();
      const r = await readSyllabus(parseSyllabus(text)?.course ?? "", { pageText: p.text.length > 200 ? p.text : undefined, jpeg: await shot() });
      return out("syllabus", r.text);
    }
    if (where === "syllabus:ask") return classes(text); // the app: asksSyllabus + D2L connected -> askClasses
    if (where === "grade") return classes(text); // the app: parseGradeNow + D2L connected -> askClasses
    if (where === "forecast" || where === "fast:classes") return classes(text);
    if (where === "instant:sweep") return sweep(text);

    const up = lesson;
    const rt = await classify(text, { inLesson: !!up, lessonTopic: up?.L.topic, ...(up ? lessonCtx(up) : {}), lastCommand });
    if (up && lesson === up) {
      // the lesson door (the app's lessonDoor): ONE decision for a line while a lesson is open, with the router's
      // answer (or none). A typed line is surely the student's.
      const guess = parse(text, { inLesson: true, awaitingAnswer: false, pendingAsk: false }).kind;
      if (!rt.failed || ["chat", "goto", "mode", "look"].includes(guess)) {
        const d = decideLesson(text, lessonState(up), rt.failed ? null : (rt as RouteSeen), { trusted: true, fromText: String(up.L.problem_text ?? "").trim().length >= 20 && up.plan.parts.length > 1 });
        if (d.do !== "leave") return lessonDo(up, d, text);
      }
    }
    if (rt.failed) {
      // the router didn't answer: like the app, never operate the computer on a keyword guess; safe guesses run
      const it = parse(text, { inLesson: !!lesson, awaitingAnswer: false, pendingAsk: false });
      const r = `router:failed>${it.kind}`;
      if (it.kind === "task" || it.kind === "chain") return out(r, "Sorry, I missed that. Can you say it one more time?");
      if (it.kind === "look") return tag(r, !modeIsClear(text) && PROBLEM_NUMBER.test(text) ? askTeachOrDo(text) : await look(it.request, it.mode));
      if (it.kind === "sweep") return tag(r, await sweep(text));
      if (it.kind === "brief") return tag(r, await briefOrRadar(text));
      if (it.kind === "classes") return tag(r, await classes(text));
      if (it.kind === "discussion") return tag(r, await discussion(text));
      if (it.kind === "reading") return screenQ(text, r);
      return chat(text, r);
    }
    const route = `${where === "router" ? "" : `${where}->`}router:${rt.kind}`;
    let o: Out;
    switch (rt.kind) {
      case "classes":
        o = await classes(text);
        break;
      case "brief":
        o = await briefOrRadar(text);
        break;
      case "discussion":
        o = await discussion(text);
        break;
      case "look":
        // homework, but they didn't say how to help (App.tsx look case -> handleThis): a problem named by its
        // number gets "teach it, or do it?" first (README: the cases not mirrored)
        o = !modeIsClear(text) && !lesson && PROBLEM_NUMBER.test(text) ? askTeachOrDo(text) : await look(text, rt.mode ?? "teach");
        break;
      case "sweep":
        o = await sweep(text);
        break;
      case "screen_question":
        o = await screenQ(rt.question || text, "screen_question");
        break;
      case "reading":
        o = await screenQ(text, "reading");
        break;
      case "task":
        o = await web(text);
        break;
      case "quiz": {
        const r = await makeQuiz(await shot(), { width: W, height: H }, 5, text);
        const rows = r.ok ? (r.data.questions ?? []).map((q, i) => `${i + 1}. ${q.q}`) : [];
        o = out("quiz", r.ok ? `Quiz time: ${r.data.topic}.` : r.text, rows, rows.length ? [{ kind: "quiz", text: rows.join("\n") }] : []);
        break;
      }
      case "ask":
        pendingAsk = rt.choices ?? null;
        o = out("ask", rt.question ?? "What do you want me to do?", (rt.choices ?? []).map((c) => `[${c.label}]`));
        break;
      case "kit":
        // Kit Study runs the Study Deck (the app's openKit("study")); the other Kit apps are reduced to a chat reply
        o = (rt.app ?? "study") === "study" || !["sketch", "notes", "sheet", "planner", "pocket"].includes(rt.app ?? "") ? await kitStudy(rt.request?.trim() || text) : await chat(text, `kit:${rt.app ?? ""}`);
        break;
      default:
        o = await chat(text, rt.kind);
    }
    o.route = `${route}${o.route && o.route !== rt.kind ? ` > ${o.route}` : ""}`;
    if (rt.after && depth < 1) o = merge(o, await decide(rt.after, depth + 1));
    return o;
  }

  return {
    async turn(text: string): Promise<MiloTurn> {
      const t0 = Date.now();
      lines = [];
      chatSaid = null;
      let o: Out;
      try {
        // the app's order: the one conversation state resolves the turn first (src/renderer/App.tsx routeRef)
        const r = await resolveTurn(convo, text, allCourses, { local: !!pendingAsk || !!pendingTask || !!workedAsk || opening.pending(Date.now()) });
        if (r.kind === "clarify" || r.kind === "reply") o = out(`convo:${r.kind}`, r.text);
        else if (r.kind === "rewrite" && r.item && r.why !== "pronoun" && /^(?:let'?s |ok(?:ay)? |can you |help me )?(?:start|begin|do|work on|tackle|open|get started on)\b/i.test(text) && r.item.course != null) o = tag(`convo:${r.why}`, await homework(r.text, r.item.title));
        else o = r.kind === "rewrite" ? tag(`convo:${r.why}`, await decide(r.text)) : await decide(text);
      } catch (e) {
        if (e instanceof SignInNeeded) o = out("signin", SIGNIN);
        else throw e;
      }
      lastCommand = text;
      convo.said(o.said || o.shown.join("\n"));
      // the app's messages: the typed line, then his chat answers (a lesson turn adds only the questions it answered)
      history.push({ role: "user", content: text });
      const answered = chatSaid as string[] | null; // (set by the lesson code during the turn)
      if (answered) history.push(...answered.map((content) => ({ role: "assistant" as const, content })));
      else history.push({ role: "assistant", content: o.said || o.shown.join("\n") || "(showed a card)" });
      return { ...o, ms: Date.now() - t0 };
    },
  };
}
