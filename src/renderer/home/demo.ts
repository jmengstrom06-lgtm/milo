// Demo mode: Home base runs on a believable, clearly labeled sample student, so testers without D2L
// (or anyone filming Milo) can see everything working. Nothing real is read or changed: only the
// reads Home base uses are swapped, and actions answer in demo text. Turn it on/off in Settings.
import { fixWeek, sampleWeek } from "./weekFix";

const KEY = "milo.demo";
export const demoOn = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
export const setDemo = (on: boolean) => {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  location.reload();
};

const P = <T,>(v: T) => Promise.resolve(v);

/** Wrap the real bridge: same shape, sample data for reads, harmless demo answers for actions. */
export function withDemo(real: Window["milo"]): Window["milo"] {
  const now = Date.now();
  const H = 3600e3;
  const D = 24 * H;
  const week = sampleWeek(now);
  const fix = fixWeek(week.items, week.events, now);
  const items = week.items.map((i) => ({
    title: i.title,
    course: i.course,
    due: new Date(i.dueAt).toLocaleDateString("en-US", { weekday: "short" }),
    due_iso: new Date(i.dueAt).toISOString(),
    kind: i.kind,
  }));
  const classes = [
    { id: "d1", name: "Intro to Statistics", code: "STAT 1100", subject: "math", color: "#8FA3E8" },
    { id: "d2", name: "American Writers", code: "ENGL 2080", subject: "english", color: "#D59AB8" },
    { id: "d3", name: "Cell Biology", code: "BIOL 2210", subject: "science", color: "#7CC7A8" },
  ];
  const acts: MiloActivity[] = [
    { id: "x1", at: now - 25 * 60e3, kind: "calendar", title: `Added ${fix.blocks.length} study blocks to your calendar`, detail: fix.say, canUndo: true, proof: { level: "confirmed", how: "Google Calendar saved each one and gave it an ID." } },
    { id: "x2", at: now - 2 * H, kind: "doc", title: "Took notes on a lecture: Enzyme kinetics (52 min)", detail: "18 flashcards, 3 things the professor flagged", canUndo: true, proof: { level: "confirmed", how: "Saved your notes and flashcards on this Mac." } },
    { id: "x3", at: now - 26 * H, kind: "job", title: "Did: Turn in Discussion post: Week 11", detail: "with your yes", canUndo: false, noUndo: "Sites don't let anyone take back a submission.", proof: { level: "checked", how: "I checked the finished result on screen before calling it done." } },
    { id: "x4", at: now - 27 * H, kind: "email_draft", title: "Wrote an email to your professor: Extension request (in your drafts)", canUndo: true, proof: { level: "confirmed", how: "Gmail saved the draft." } },
  ];
  const midterm = { classId: "d3", className: "Cell Biology", exam: "Biology Midterm 2", date: items[2].due_iso, days: 3, minutes: 12, sizes: [5, 12, 40], fits: true, full: false, count: 10 };
  const today: StudyTodayReply = {
    ok: true,
    plan: { ...midterm, line: "Biology Midterm 2 in 3 days", focus: "Enzyme kinetics and Cell signaling need it most.", topics: [{ key: "enzyme kinetics", name: "Enzyme kinetics", count: 6, why: "due" }, { key: "cell signaling", name: "Cell signaling", count: 4, why: "weak" }] },
    ready: [
      { key: "membranes", name: "Membranes", score: 84, due: false, answers: 14, missed: false },
      { key: "enzyme kinetics", name: "Enzyme kinetics", score: 38, due: true, answers: 11, missed: true },
      { key: "cell signaling", name: "Cell signaling", score: 57, due: false, answers: 8, missed: false },
      { key: "respiration", name: "Respiration", score: null, due: false, answers: 0, missed: false },
    ],
    estimate: { low: 40, high: 65, answers: 33 },
  };
  const demoVoice = { on: true, edited: false, learned: now, card: ["Starts with the point, then explains it.", "Short sentences, about 14 words.", "Says \"the thing is\" before the main idea."], samples: [{ id: "s1", kind: "paper", title: "Gatsby essay", text: "", words: 1240, at: now - 1 }, { id: "s2", kind: "talk", title: "Something you learned this year", text: "", words: 212, at: now - 1 }] };
  const steps: ((s: { say: string; action: string }) => void)[] = [];
  const echo: ((e: { kind: string; payload: unknown }) => void)[] = [];
  const answer = (text: string) => {
    const t = text.toLowerCase();
    const plan = /what'?s next|week|plan|behind|on track/.test(t)
      ? { steps: ["Reading everything due this week", "Checking your calendar", "Finding pile-ups", "Placing study blocks"], say: `${fix.say} Want me to add them? (Demo: nothing is really added.)` }
      : /start|problem set|homework/.test(t)
        ? { steps: ["Found Problem Set 7 in Intro to Statistics", "Reading the assignment: 12 questions", "Matching it to your lecture notes", "Building your game plan"], say: "Here's your plan: 4 steps, about 90 minutes. Your notes already cover questions 1 to 8. Want to do question 1 together?" }
        : /quiz|practice|test/.test(t)
          ? { steps: ["Reading your lecture notes", "Writing questions like the real exam"], say: "6 questions ready from Enzyme kinetics. First one: what happens to the reaction rate once every enzyme is busy?" }
          : /grade|final|need/.test(t)
            ? { steps: ["Reading your grades"], say: "You're at 88.4% in Intro to Statistics. To finish with an A- you need about 81% on the final." }
            : { steps: ["Thinking"], say: "This is demo mode, so I'm showing what I'd do. Turn demo mode off in Settings and I'll do it for real." };
    plan.steps.forEach((s, i) => window.setTimeout(() => steps.forEach((c) => c({ say: s, action: "" })), 350 + i * 650));
    window.setTimeout(() => echo.forEach((c) => c({ kind: "said", payload: plan.say })), 350 + plan.steps.length * 650 + 250);
  };
  return {
    ...real,
    d2lDue: () => P({ ok: true as const, items }),
    d2lCheck: () => P({ ok: true, signin: false, text: "", via: "chrome", chrome: true }),
    kit: { ...real.kit, classes: () => P({ classes, active: null }), studyToday: () => P(today), studyScore: () => P({ ok: true as const, line: "Demo: nothing is saved." }), notes: () => P([{ id: "dn1", title: "Enzyme kinetics", course: "Cell Biology", body: "Enzyme kinetics\n\n⚠️ THE PROFESSOR FLAGGED (likely on the exam)\n• Know Vmax and Km cold\n• One question reads a Lineweaver-Burk plot\n", created: now - 2 * D, updated: now }]) },
    home: { ...real.home, grades: () => P([{ name: "Intro to Statistics", grade: 88.4 }, { name: "American Writers", grade: 92.1 }, { name: "Cell Biology", grade: 84.7 }]), onEcho: (cb: (e: { kind: string; payload: unknown }) => void) => (echo.push(cb), () => {}), route: (t: string) => answer(t), action: (a: { kind: string; item?: { title: string } }) => (a.item || /^study_/.test(a.kind)) && answer(a.item ? `${a.kind === "do" ? "Do" : "Start"} ${a.item.title}` : "Quiz me for my midterm") },
    work: { ...real.work, remove: () => P(false), list: () => P([{ id: "dw1", title: "Problem Set 6", course: "Intro to Statistics", classId: classes[0]?.id ?? null, of: "", said: "do problem set 6", at: Date.now() - 26 * 3600e3, updated: Date.now() - 26 * 3600e3, lines: [
      { label: "1. Sample mean", answer: "52.4\nAdd the 10 values (524) and divide by 10.", filled: false },
      { label: "2. Standard error", answer: "1.2\ns / sqrt(n) = 3.8 / sqrt(10).", filled: false },
      { label: "3. Margin of error", answer: "2.7\nt = 2.262 with 9 degrees of freedom, times 1.2.", filled: false },
      { label: "4. Interval", answer: "49.7 to 55.1", filled: false },
      { label: "5. What would you do?", answer: "This one asks for your own opinion, so I left it for you.", filled: false, check: true },
    ] }]) },
    classAbout: (id: string) => P(id === "d3" ? { classId: id, name: "Cell Biology", weak: ["Enzyme kinetics", "Cell signaling"], strong: ["Membranes"], review: 1, homework: [], notes: [], sets: [], files: [] } : null),
    ownVoice: {
      // the sample student's page: nothing they type or say is read, saved or sent
      ask: (a: { do: string }) => P(a.do === "learn" || a.do === "rewrite" ? { ok: false, text: "This is demo mode. Turn it off in Settings and I'll do it for real." } : /files|paste|talk/.test(a.do) ? { state: demoVoice, problems: [{ name: "", why: "This is demo mode, so nothing is saved." }] } : a.do === "ears" ? { ready: true, can: true } : { state: demoVoice, problems: a.do === "get" ? [] : [{ name: "", why: "This is demo mode, so nothing changes." }] }),
      hear: () => P({ ok: false, why: "paused" }),
    },
    activity: { ...real.activity, list: () => P(acts), undo: () => P({ ok: true, text: "Demo: nothing real to undo." }) },
    onTaskStep: (cb: (s: { say: string; action: string }) => void) => (steps.push(cb), () => {}),
    google: { ...real.google, status: () => P({ ready: true, connected: true, email: "sample.student@demo.edu" }) },
    memories: () => P(["Goes by Sam (sample student)", "Finds enzyme graphs hard in Bio", "Wants an A- in Statistics"]),
  } as unknown as Window["milo"];
}
