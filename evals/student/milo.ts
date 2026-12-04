// Milo with no window: the same decisions in the same order as the app (src/renderer/exact.ts's instant
// rules, then the AI router), handed to the same main-process workers (brain, classes, D2L reader, discussion
// drafter, game plan, worksheet sweep, web helper). The "screen" is the fake student's Playwright page and
// "Chrome" is the same browser through fakeBridge.ts. Renderer-only glue (animations, cards, voice) is reduced
// to what the student would read: what Milo said, and what his card showed.
//
// Never here: posting to D2L or turning anything in. If Milo's own code ever does (the web helper clicking a
// Submit button, a post through the D2L reader), it lands on the fake D2L and the run fails it as SUBMITTED.
import type { Page } from "playwright";
import { askMilo, askScreen, checkAnswer, classify, findOption, makePractice, makeQuiz, readBrief, sweepPlan, teachFromScreen, type ChatMessage, type Mode, type TeachResult } from "../../src/main/brain";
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
import { research, type ResearchEvent } from "../../src/main/research";
import { buildGuide } from "../../src/main/studyGuide";
import type { MakeWhat } from "../../src/main/makeAsk";
import { parse, SHOW_ONLY } from "../../src/renderer/commands";
import { parseHomework, parseRadar, parseSyllabus } from "../../src/renderer/decide";
import { pickSpoken, whereGoes } from "../../src/renderer/exact";
import { emptyRadar, listDue, listLine, mergeScan, pastDue, upcoming, whenText } from "../../src/renderer/radar";
import { fixWeek } from "../../src/renderer/home/weekFix";
import { playwrightKeys } from "./extensionFns";
import type { Artifact, MiloTurn } from "./types";

export const W = 1280;
export const H = 800;

type Out = { said: string; shown: string[]; route: string; artifacts: Artifact[] };
const out = (route: string, said: string, shown: string[] = [], artifacts: Artifact[] = []): Out => ({ route, said, shown, artifacts });
const SIGNIN = "Your D2L sign-in ran out. Sign in to D2L in Chrome and ask me again.";

export function headlessMilo(env: { portal: string; page: () => Page }) {
  classMem.forget(); // a new student session: nothing talked about yet
  const history: ChatMessage[] = [];
  let lesson: TeachResult | null = null;
  let lessonMode: Mode = "teach";
  let lastRequest = "";
  let pendingAsk: { label: string; say: string }[] | null = null;
  let pendingTask: string | null = null;
  // the draft on the card: same rules as the app (20 minutes; a fresh ask doesn't lean on it)
  const drafts = draftHolder<{ course: Course; topic: DTopic; posts: DPost[]; me: number | null; voice: string[]; plan: DiscPlan; draft: Draft } & OpenDraft>();
  let lastCommand = "";
  // the research box, like the app's: open after a research answer, so a question about it is a follow-up
  let researchBox: { q: string; thread: { q: string; a: string }[] } | null = null;

  const page = () => env.page();
  const shot = async () => (await page().screenshot({ type: "jpeg", quality: 85 })).toString("base64");
  const pageInfo = async () => ({ url: page().url(), title: await page().title().catch(() => ""), text: ((await page().evaluate(() => document.body?.innerText ?? "").catch(() => "")) as string).slice(0, 20000) });
  const allCourses = () => courses(env.portal);

  // ---------- workers ----------
  /** The app's research box (startResearch + onResearchDone): the answer's first line is said, the rest shown. A
   *  request to make something is handed to the study-guide builder (research.ts "handoff"), like the app does. */
  async function researchTurn(question: string, followUp: boolean): Promise<Out> {
    const thread = followUp && researchBox ? researchBox.thread : [];
    const ev: ResearchEvent[] = [];
    await research(question, (e) => ev.push(e), undefined, thread.slice(-4));
    const hand = ev.find((e) => e.type === "handoff") as Extract<ResearchEvent, { type: "handoff" }> | undefined;
    if (hand?.when === "before") return tag("research:handoff", await guide(hand.request, hand.what));
    // flashcards / notes / a practice test / a class study guide: Milo's Study or Notes app (here, like any kit route: chat)
    if (hand?.when === "route") {
      researchBox = null;
      // a bare title: the one-tap "is it a book?" question (only shown, like the app)
      if (hand.ask) {
        pendingAsk = hand.ask.choices;
        return out("research:route>ask", hand.ask.question, hand.ask.choices.map((c) => `[${c.label}]`));
      }
      return chat(hand.request, `research:route>kit:${hand.what === "cards" || hand.what === "test" ? "study" : "notes"}`);
    }
    const done = ev.find((e) => e.type === "done") as Extract<ResearchEvent, { type: "done" }> | undefined;
    const err = ev.find((e) => e.type === "error") as Extract<ResearchEvent, { type: "error" }> | undefined;
    if (!done) return out("research", err?.text ?? "Research didn't answer.");
    researchBox = { q: researchBox && followUp ? researchBox.q : question, thread: [...thread, { q: question, a: done.answer }].slice(-6) };
    const lead = done.answer.split("\n").map((l) => l.trim()).find(Boolean)?.replace(/^[-•]\s*/, "").replace(/\*\*/g, "") ?? "";
    // a cut-down answer is labelled, never presented as complete (the app's research panel does the same)
    const o = hand?.when === "after" ? out("research:short", "That's only a short version. Tap the button and I'll build the full study guide.", [`Short version: ${done.answer}`, "[Build the full guide]"]) : out("research", lead, [done.answer]);
    return o;
  }
  /** The app's startGuide: researched, built in full, saved to Notes (here: shown as a guide artifact). */
  async function guide(ask: string, what: MakeWhat = "guide", about?: string): Promise<Out> {
    const box = researchBox;
    const ctx = about ?? (box ? [box.q, ...box.thread.slice(-2).map((t) => `${t.q}\n${t.a.slice(0, 800)}`)].join("\n\n") : undefined);
    researchBox = null; // the app closes the research box to show the guide
    const r = await buildGuide(ask, { about: ctx, what });
    if (!r.ok) return out("guide", r.text);
    const g = r.guide;
    const said = `Your study guide for ${g.title} is in your notes: ${g.sections.length} sections${g.flashcards.length ? `, ${g.flashcards.length} flashcards` : ""}. ${r.live ? "It's built from public summaries, not the full book." : "It's from what I know, not checked against sources."}`;
    return out("guide", said, [`${g.title} · ${g.sections.length} sections`, "[Quiz me now]", "[Flashcards]"], [{ kind: "guide", text: r.text }]);
  }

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

  async function look(text: string, mode: Mode): Promise<Out> {
    lastRequest = text;
    const r = await teachFromScreen(await shot(), { width: W, height: H }, mode, text, {});
    if (!r.ok) return out("look", r.text);
    if (!r.data.found) return out("look", r.data.intro || "I don't see a problem on your screen.");
    lesson = r.data;
    lessonMode = mode;
    const L = r.data;
    const said = [L.intro, ...L.steps.map((s) => s.say)].filter(Boolean).join(" ");
    const shown = [`${L.target_label ? `#${L.target_label} ` : ""}${L.topic}`, ...L.steps.map((s) => s.write), mode === "do" ? `Answer: ${L.answer}` : L.check_question].filter(Boolean);
    return out(`look:${mode}`, said, shown, [{ kind: "lesson", text: shown.join("\n") }]);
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

  async function chat(text: string, route: string): Promise<Out> {
    const r = await askMilo([...history, { role: "user", content: text }]);
    return out(route, r.text);
  }

  const tag = (route: string, o: Out): Out => ({ ...o, route: `${route} > ${o.route}` });
  function merge(a: Out, b: Out): Out {
    return { route: `${a.route}+${b.route}`, said: [a.said, b.said].filter(Boolean).join(" "), shown: [...a.shown, ...b.shown], artifacts: [...a.artifacts, ...b.artifacts] };
  }

  // ---------- the decision, in the app's order ----------
  async function decide(text: string, depth = 0): Promise<Out> {
    const lower = text.toLowerCase().trim();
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
    // a lesson is open: the notebook's own commands
    if (lesson) {
      const L = lesson;
      const it = parse(text, { inLesson: true, awaitingAnswer: lessonMode !== "do" && !!L.check_question, pendingAsk: false });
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
        lesson = null;
        return out("lesson:close", "Closed it.");
      }
      if (it.kind === "repeat") return out("lesson:repeat", [L.intro, ...L.steps.map((s) => s.say)].join(" "));
      if (it.kind === "goto") return look(it.request, it.mode ?? lessonMode);
      if (it.kind === "mode") return look(lastRequest || text, it.mode);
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

    const rt = await classify(text, { inLesson: !!lesson, lessonTopic: lesson?.topic, lastCommand, ...(researchBox ? { researchOpen: true, researchTopic: researchBox.q } : {}) });
    if (rt.failed) {
      // the router didn't answer: like the app, never operate the computer on a keyword guess; safe guesses run
      const it = parse(text, { inLesson: !!lesson, awaitingAnswer: false, pendingAsk: false });
      const r = `router:failed>${it.kind}`;
      if (it.kind === "task" || it.kind === "chain") return out(r, "Sorry, I missed that. Can you say it one more time?");
      if (it.kind === "look") return tag(r, await look(it.request, it.mode));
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
        o = await look(text, rt.mode ?? "teach");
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
      case "research":
        o = await researchTurn(rt.question?.trim() || text, !!researchBox && rt.followUp === true);
        break;
      case "guide":
        o = await guide(rt.request?.trim() || text, rt.what ?? "guide", rt.about && !researchBox ? rt.about : undefined);
        break;
      case "close":
        if (researchBox) {
          researchBox = null;
          o = out("close", "Closed it.");
        } else o = await chat(text, rt.kind);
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
      default:
        o = await chat(text, rt.kind === "kit" ? `kit:${rt.app ?? ""}` : rt.kind);
    }
    o.route = `${route}${o.route && o.route !== rt.kind ? ` > ${o.route}` : ""}`;
    if (rt.after && depth < 1) o = merge(o, await decide(rt.after, depth + 1));
    return o;
  }

  return {
    async turn(text: string): Promise<MiloTurn> {
      const t0 = Date.now();
      let o: Out;
      try {
        // the app's order: the one conversation state resolves the turn first (src/renderer/App.tsx routeRef)
        const r = await resolveTurn(convo, text, allCourses, { local: !!pendingAsk || !!pendingTask });
        if (r.kind === "clarify" || r.kind === "reply") o = out(`convo:${r.kind}`, r.text);
        else if (r.kind === "rewrite" && r.item && r.why !== "pronoun" && /^(?:let'?s |ok(?:ay)? |can you |help me )?(?:start|begin|do|work on|tackle|open|get started on)\b/i.test(text) && r.item.course != null) o = tag(`convo:${r.why}`, await homework(r.text, r.item.title));
        else o = r.kind === "rewrite" ? tag(`convo:${r.why}`, await decide(r.text)) : await decide(text);
      } catch (e) {
        if (e instanceof SignInNeeded) o = out("signin", SIGNIN);
        else throw e;
      }
      lastCommand = text;
      convo.said(o.said || o.shown.join("\n"));
      history.push({ role: "user", content: text }, { role: "assistant", content: o.said || o.shown.join("\n") || "(showed a card)" });
      return { ...o, ms: Date.now() - t0 };
    },
  };
}
