// The first five minutes of Aevos (Jake, Dec 30 2026): hello, safe, their classes, inside one, one real thing, Milo on the
// screen, home. What happens when, and every word of it. Pure but for the two that read and write; tests/firstFive.test.ts.
import { outOfAI } from "../../../main/limitWords";
import { COLORS, MAX_CLASSES, SUBJECT_WORDS, type Subject } from "../../../main/subjects";
import type { PastChat } from "./chats";

export type Step = "hello" | "safe" | "classes" | "inside" | "desk" | "home";
export const STEPS: Step[] = ["hello", "safe", "classes", "inside", "desk", "home"];
export type First = {
  step: Step;
  /** he did one real thing for them */
  helped?: true;
  /** he was on their screen */
  out?: true;
  /** the class it opened */
  classId?: string;
  /** the little list on Home was closed */
  closed?: true;
};
type Store = Pick<Storage, "getItem" | "setItem">;
const KEY = "milo.first";

/** Has this Mac's student never used Aevos? Anything they did before says no: the first hello of before, a chat, a visit. */
export function newcomer(s: Pick<Storage, "getItem">): boolean {
  if (s.getItem("milo.onboarded") === "1" || s.getItem("milo.home.welcomed")) return false;
  try {
    return !(JSON.parse(s.getItem("milo.home.chats") || "[]") as unknown[]).length;
  } catch {
    return false;
  }
}
/** Where they are in it. null: they never see it (they used Aevos before it was here). */
export function readFirst(s: Store): First | null {
  try {
    const f = JSON.parse(s.getItem(KEY) || "null") as First | null;
    if (f && STEPS.includes(f.step)) return f;
  } catch {
    /* unreadable: as if there were none */
  }
  return newcomer(s) ? { step: "hello" } : null;
}
/** Written down at every step, so closing Aevos half way goes on there. Once they are home, Milo on the screen is told too. */
export function keepFirst(s: Store, f: First): void {
  try {
    s.setItem(KEY, JSON.stringify(f));
    if (f.step !== "home") return;
    s.setItem("milo.lastBrief", new Date().toDateString()); // (no second good morning today)
    if (!s.getItem("milo.home.welcomed")) s.setItem("milo.home.welcomed", String(Date.now()));
    s.setItem("milo.onboarded", "1");
  } catch {
    /* full: this time only */
  }
}
/** Is it still going? (Home's list is not part of it.) */
export const going = (f: First | null): f is First => !!f && f.step !== "home";
export const nextStep = (s: Step): Step => STEPS[Math.min(STEPS.length - 1, STEPS.indexOf(s) + 1)];

// ---------- their name and their classes ----------
/** "  jake " is Jake; "McKenna" and "DJ" stay as typed. */
export const tidyName = (raw: string): string => {
  const t = raw.trim().replace(/\s+/g, " ").slice(0, 30);
  return t === t.toLowerCase() ? t.replace(/(^|[\s-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()) : t;
};
const SMALL = /^(?:of|and|to|in|the|for|a|an|on|with)$/, CAPS = /^(?:us|ap|cs|bis|usa|gis|ii|iii|iv)$/;
/** "stats, us history and bio": three classes, written the way a class is. */
export function classNames(raw: string): string[] {
  const out: string[] = [];
  for (const x of raw.split(/[,;\n]+/)) {
    const t = x.trim().replace(/^(?:and|&)\s+/i, "").replace(/\s+/g, " ").slice(0, 60);
    if (!/\p{L}/u.test(t)) continue;
    const n = t === t.toLowerCase() ? t.split(" ").map((w, i) => (CAPS.test(w) || /^[a-z]{2,4}\d/.test(w) ? w.toUpperCase() : i && SMALL.test(w) ? w : w[0].toUpperCase() + w.slice(1))).join(" ") : t;
    if (!out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out;
}
export type Klass = { id: string; name: string; code: string; subject: Subject; color: string };
export const MOST = MAX_CLASSES;
/** A class name that fits in a headline: a whole one, or cut at a word. */
export function shortName(name: string, most = 34): string {
  if (name.length <= most) return name;
  const n = name.replace(/^(?:[\w.]*\d[\w.]*[-\s]+|[A-Z]{2,5}[-\s]+(?=[\w.]*\d))+(?=\p{L}{3})/u, ""); // (the school's own numbers go first)
  return n.length <= most ? n : `${n.slice(0, most + 1).replace(/[\s,:;&-]+\S*$/, "").slice(0, most)}…`;
}
export const subjectFor = (name: string): Subject => (Object.keys(SUBJECT_WORDS) as Subject[]).find((s) => SUBJECT_WORDS[s].test(name)) ?? "other";
/** The list with these added. A class that is there already is not added twice. */
export function withClasses(had: Klass[], names: string[], now = Date.now()): Klass[] {
  const out = [...had];
  for (const name of names) {
    if (out.length >= MOST || out.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
    const used = new Set(out.map((c) => c.color));
    out.push({ id: `c${now.toString(36)}${out.length}`, name, code: "", subject: subjectFor(name), color: COLORS.find((c) => !used.has(c)) ?? COLORS[out.length % COLORS.length] });
  }
  return out;
}
/** Did they type this class? One the school gave keeps the school's name, and comes back when it is taken off. */
export const typedClass = (c: { id: string; code: string }, portal: string): boolean => !c.id.startsWith("d2l") && !(portal && c.code);
/** Asked once before a class is taken off the list. */
export const REMOVE_ASK = (name: string) => `Remove ${name}? Its chats and files stay in Aevos, unsorted.`;
const NOT_NAME = /\b(?:syllabus|spring|summer|fall|winter|semester|section|instructor|professor|university|college|department|school|credit|office|email|course (?:information|description|number|outline)|page|room|20\d\d)\b/i;
/** The class a syllabus is for, as it says itself near the top ("ECON 10223 Principles of Microeconomics"), else by the file's own
 *  name. "" when neither says. It goes in the box for them to look at: never added by itself. */
export function classInSyllabus(text: string, file: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 30);
  const good = (s: string) => {
    const t = s.replace(/^[\s:|,.\-–—(]+|[\s:|,.\-–—(]+$/g, "").replace(/\s*[(|,–—].*$/, "").trim();
    return /^\p{L}[\p{L}\s&'/:-]{3,58}$/u.test(t) && !NOT_NAME.test(t) ? t : "";
  };
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/\b[A-Z]{2,5}[\s-]?\d{3,5}[A-Z]?(?:[.-]\d{1,3})?\b(.*)$/);
    const hit = m && (good(m[1]) || good(lines[i + 1] ?? ""));
    if (hit) return classNames(hit === hit.toUpperCase() ? hit.toLowerCase() : hit)[0] ?? "";
  }
  const f = file.replace(/\.\w+$/, "").replace(/[_\-.]+/g, " ").replace(/\b(?:syllabus|syllabi|(?:spring|summer|fall|winter|final|draft|copy|v)?\d+|spring|summer|fall|winter|final|draft|copy)\b/gi, " ").replace(/\s+/g, " ").trim();
  return f.length > 2 && /\p{L}{3}/u.test(f) ? classNames(f)[0] ?? "" : "";
}

// ---------- one real thing, for their class ----------
/** Something every class of that name does early. "" when the name doesn't say: then it is about how to study for it. */
const TOPICS: [RegExp, string][] = [
  [/\bmicro|macro|\becon/i, "supply and demand"],
  [/\baccount/i, "debits and credits"],
  [/\bfinanc/i, "the time value of money"],
  [/\bmarketing/i, "the four Ps"],
  [/\bmanagement|\bbusiness|entrepreneur/i, "what makes a good business plan"],
  [/\bstat|probab/i, "mean, median and spread"],
  [/\bcalc/i, "what a derivative is"],
  [/\balgebra|precalc|\bmath/i, "how to solve a quadratic"],
  [/\bchem/i, "how to balance a reaction"],
  [/\bphys(?!io)/i, "Newton's three laws"],
  [/\bbio|anatomy|physiology/i, "the parts of a cell"],
  [/\bgeol/i, "the rock cycle"],
  [/\bpsych/i, "classical conditioning"],
  [/\bsociol/i, "norms and culture"],
  [/\bphilos|ethic/i, "how an argument is built"],
  [/\bgovern|politic|civic/i, "checks and balances"],
  [/\bhist/i, "how to read a primary source"],
  [/\bengl|writ|comp|lit|rhet/i, "how to write a thesis"],
  [/\bspan|french|german|ital|language/i, "the present tense"],
  [/\bcomputer|\bcs\b|cod|program|python|java|software/i, "how loops work"],
];
export const topicFor = (name: string): string => TOPICS.find(([re]) => re.test(name))?.[1] ?? "";
export type Choice = { id: "notes" | "guide" | "photo" | "week" | "lock" | "board"; label: string; hint: string; /** what he is asked, when it is a line to him */ say?: string };
/** Three things he can do for this class right now, each one press. `files`: the school gave its files. */
export function choicesFor(d: { name: string; online: boolean; files: boolean; due: { title: string }[] }): Choice[] {
  const lock: Choice = { id: "lock", label: "Lock in for 25 minutes", hint: "A quiet timer. No wifi needed.", say: "Lock in for 25 minutes" };
  const board: Choice = { id: "board", label: "Open a board", hint: "Draw and write it out." };
  if (!d.online) return [lock, board];
  const topic = topicFor(d.name);
  const make: Choice = d.files
    ? { id: "guide", label: "Make a study guide", hint: "From your class files.", say: `Make me a study guide for ${d.name}` }
    : { id: "notes", label: topic ? `Make notes on ${topic}` : "Make a plan to study for it", hint: "They stay in this class.", say: topic ? `Make me notes on ${topic} for ${d.name}` : `Make me notes on how to study for ${d.name}` };
  return [make, { id: "photo", label: "Solve one from a picture", hint: "A photo or screenshot works." }, d.due.length ? { id: "week", label: "Plan my week", hint: `Starting with ${d.due[0].title}.` } : lock];
}
/** What goes in the box with the picture. */
export const PHOTO_ASK = "Solve this one with me, step by step";

const NOTHING = /^(?:I didn't get an answer|I'm paused|That didn't|That took too long|Something (?:broke|went wrong)|I couldn't|I can't|You're offline|Check your internet)/i;
/** He really did something: an answer or a thing he made, in any of their chats. Never a limit, and never "I couldn't". */
export const gotHelp = (chats: Pick<PastChat, "messages">[]): boolean => chats.some((c) => c.messages.some((m) => m.role === "milo" && (!!m.made || (m.text.length > 40 && !outOfAI(m.text) && !NOTHING.test(m.text)))));

// ---------- the little list on Home ----------
export type Todo = { id: "name" | "class" | "help" | "desk" | "account"; label: string; done: boolean };
export function todos(f: First, d: { name: string; classes: number; helped: boolean; guest: boolean }): Todo[] {
  return [
    { id: "name", label: "Your name", done: !!d.name.trim() },
    { id: "class", label: "A class", done: d.classes > 0 },
    { id: "help", label: "One thing done", done: !!f.helped || d.helped },
    { id: "desk", label: "Milo on your screen", done: !!f.out },
    ...(f.helped || d.helped ? [{ id: "account" as const, label: "Your chats on every device", done: !d.guest }] : []),
  ];
}

// ---------- every word of it ----------
/** Each promise, and the code that keeps it (tests/firstFive.test.ts reads those files: a promise whose code goes, goes too). */
export const PROMISES: { icon: "screen" | "mic" | "check"; text: string; kept: [file: string, words: string][] }[] = [
  { icon: "screen", text: "I look at your screen only when you ask.", kept: [["src/renderer/App.tsx", "if (!watching) return;"], ["src/renderer/App.tsx", "const [watching, setWatching] = useState(false)"]] },
  { icon: "mic", text: "My mic is off until you turn it on.", kept: [["src/renderer/micPolicy.ts", 'return stored === "on";'], ["src/renderer/App.tsx", "const [handsFree, setHandsFree] = useState(false)"]] },
  { icon: "check", text: "I never turn in your work. You do.", kept: [["src/main/webagent.ts", "wordsOn(el).some((w) => turnsInGradedWork(w, snap.url, snap.title))"], ["src/main/main.ts", "await clickHeld(screenPt,"], ["src/main/jobs.ts", "turnInStep(action, j.goal)"]] },
];
export const SEES: { what: string; how: string; kept: [string, string][] }[] = [
  { what: "Your screen", how: "Only when you ask, or in a job you started. macOS asks you first.", kept: [["src/main/main.ts", 'getMediaAccessStatus("screen") !== "granted"']] },
  { what: "What you say", how: "Only while the mic is on. You see a Stop button.", kept: [["src/renderer/home/HomeApp.tsx", "bx-mic"]] },
  { what: "Your school site", how: "Classes, due dates, grades and class files, once you connect it.", kept: [["src/renderer/home/HomeApp.tsx", 'if (!portal) return setDueErr("setup")']] },
  { what: "What you ask", how: "Your questions go to an AI service, which writes the answers.", kept: [["src/main/brain.ts", "callTool"]] },
  { what: "Files and pages", how: "Files you add, and pages you ask about or start a job on.", kept: [["src/main/webagent.ts", 'call<Snap>("snapshot"']] },
  { what: "What you copied", how: "Only when you ask for help that can use it, like a rubric.", kept: [["src/main/main.ts", "looksLikeRubric(clip)"]] },
  { what: "Your chats, notes and dates", how: "On this Mac, and in your account once you sign in. You can delete any.", kept: [["src/main/owner.ts", '"Local Storage"'], ["src/renderer/home/base/Shell.tsx", "This can't be undone."]] },
  { what: "All of it, off", how: "Pause Milo in Settings. He stops looking and listening.", kept: [["src/main/pause.ts", "While paused he doesn't look at the screen"]] },
];
export const SAY = {
  hello: "Welcome to Aevos",
  helloSub: "I'm Milo. I help you learn it, write it and keep up.",
  ask: "What should I call you?",
  been: "I've used Aevos before",
  skip: "Skip all this",
  safe: (n: string) => (n ? `This is your space, ${n}` : "This is your space"),
  safeSub: "Three promises before we start.",
  sees: "See what Milo can see",
  safeGo: "Sounds good",
  classes: "What are you taking?",
  addOne: "Add a class",
  never: "Never mind",
  classesSub: "Each class keeps its own chats, files and due dates.",
  type: "Type a class, like Statistics",
  school: "Connect my school",
  schoolHint: "Brings in every class and due date.",
  syllabus: "Add a syllabus",
  later: "Later",
  classesGo: "That's all of them",
  full: `${MAX_CLASSES} is the most I can hold.`,
  cut: (n: number) => `Your school lists ${n}. I can hold ${MAX_CLASSES}, so I took the first ones.`,
  isIt: "Is this the class? Fix it if not, then press Add.",
  noName: "I couldn't tell which class it is. Type its name.",
  where: "Where do you go to school?",
  whereSub: "You sign in on your school's own page.",
  notSchool: "Try TCU, or the address where you sign in to D2L.",
  looking: "Checking if you're already signed in.",
  signHead: "Sign in on the right",
  signIn: "I'll notice when you're in.",
  inNow: "You're in",
  reading: "Getting your classes.",
  noRead: "Your school is taking its time. Type a class for now.",
  notIn: "I couldn't get in yet. Try again, or type your classes.",
  typeIt: "Type them instead",
  offline: "You're offline. Type your classes, and connect later.",
  inside: (c: string) => `Everything for ${shortName(c)} lives here`,
  insideSub: "Pick one and watch. Or ask me anything below.",
  insideOff: "You're offline, but these still work.",
  desk: "I can come with you",
  deskSub: "Press ⌘⇧M in any app and I'm there. Click me and I go home.",
  deskGo: "Bring Milo out",
  deskOut: "I'm on your screen now",
  deskYes: "I can see your screen when you ask. Try me on a problem.",
  eyes: "To help with what's on your screen, I need your Mac's okay.",
  eyesGo: "Let Milo see",
  eyesOn: "Turn on Milo in the list. If your Mac restarts me, we go on right here.",
  eyesNo: "That's fine. Give me a picture of it any time.",
  notNow: "Not now",
  toHome: "Take me home",
  helped: (c: string) => (c ? `That stays in ${shortName(c, 24)}. Want me on your screen too?` : "That stays here for you. Want me on your screen too?"),
  helpedGo: "Show me",
  limit: "Signing in gives you your own AI for the month.",
  signin: "Sign in",
  signinWhy: "Sign in with your email",
  settling: "Settling in",
} as const;
