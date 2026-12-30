// What the new Home base shows, worked out from the student's real data. Pure: no React, no window.
import { onlyHomework } from "../../../main/theirTest";
import { asksWhatHeDoes, guideFor } from "../../../main/aevosGuide";
import { fastDecide } from "../../decide";
import { controlWords } from "../../micPolicy";
import { classOfName } from "./homeLogic";
import type { WorkItem } from "../../../main/work";

export type ToolGroup = "Solve" | "Write" | "Study" | "Research" | "Plan";
/** say = he does it right away. fill = it goes in the message box and the student finishes the sentence.
 *  inClass = the same words when the tool is opened in a class ({c} is the class). */
export type Tool = { name: string; what: string; inClass?: string; /** opens on the screen by itself: no chat is started for it */ quiet?: true } & ({ say: string } | { fill: string } | { /** opens a page of its own */ page: "voice" | "friends" } | { /** picks a file for the message box */ pick: "file" });

/** Every tool here is something Milo can already do today, said in words he already understands. A tool that isn't built
 *  is not on this list (claude/aevos-tool-map-dec25.md in the project has the whole plan). The first one in each room is its
 *  main tool, and the first four are what opens under the message box. Main tools Jake chose Dec 26: Snap and Solve,
 *  Write Like Me, Study guide, Find sources, My week. */
export const TOOLS: Record<ToolGroup, Tool[]> = {
  Solve: [
    { name: "Snap and Solve", what: "Drag a box around it", say: "Let me pick an area", quiet: true },
    { name: "Check my work", what: "Before you turn it in", say: "Check my work" },
    { name: "Answer this homework", what: "Every question, worked", say: "Show me the answers to this homework" },
    { name: "Graph it", what: "Type an equation", fill: "Graph " },
    { name: "What's on my screen", what: "He looks and helps", say: "Look at my screen and help me with this" },
    { name: "Fill in this worksheet", what: "He types, you check", say: "Fill in this worksheet for me" },
  ],
  Write: [
    { name: "Write Like Me", what: "Milo learns how you sound", page: "voice" },
    { name: "Write a paper", what: "With real sources", fill: "Write a 3 page paper on ", inClass: "Write a 3 page paper for {c} on " },
    { name: "Make slides", what: "With what to say on each", fill: "Make slides on ", inClass: "Make slides for {c} on " },
    { name: "Make a document", what: "Resume, letter, lab report", fill: "Make me a " },
    { name: "Edit my paper", what: "Yours, or the one that's open", say: "Edit my paper" },
    { name: "Make a spreadsheet", what: "It does the math", fill: "Make a spreadsheet for " },
    { name: "Discussion post", what: "A draft in your own style", say: "Help me answer this week's discussion", inClass: "Help me answer this week's discussion in {c}" },
    { name: "Works cited page", what: "MLA or APA", say: "Make my works cited page" },
    { name: "Cite this page", what: "The page you have open", say: "Cite this page" },
  ],
  Study: [
    { name: "Study guide", what: "From your class files", fill: "Make me a study guide for ", inClass: "Make me a study guide for {c} on " },
    { name: "Flashcards", what: "On any topic", fill: "Make me flashcards for ", inClass: "Make me flashcards for {c} on " },
    { name: "Practice problems", what: "As many as you want", fill: "Make me five practice problems on ", inClass: "Make me five practice problems for {c} on " },
    { name: "Teach me", what: "Step by step", fill: "Teach me ", inClass: "For {c}, teach me " },
    { name: "Summarize this page", what: "The page you have open", say: "Summarize this page" },
    { name: "Quiz me", what: "On the page you have open", say: "Quiz me on this page" },
    { name: "Study room", what: "Draw and learn with Milo", page: "friends" },
    { name: "Listen to my lecture", what: "Notes after class", say: "Listen to my lecture" },
  ],
  Research: [
    { name: "Find sources", what: "Scholarly ones", fill: "I need 5 scholarly sources on " },
    { name: "Look it up", what: "Live, with sources", fill: "Research " },
    { name: "Ask about a file", what: "PDF, Word, slides, photos", pick: "file" },
  ],
  Plan: [
    { name: "My week", what: "Around what's due", say: "What's next?" },
    { name: "What's due", what: "This week, every class", say: "What's due this week?" },
    { name: "Final exam", what: "The score you need", fill: "What do I need on the final in ", inClass: "What do I need on the final in {c} for an A?" },
    { name: "Lock in", what: "50 quiet minutes", say: "Lock in for 50 minutes" },
    { name: "Make a small tool", what: "Like a GPA calculator", fill: "Build me a " },
  ],
};
/** Every tool, counted. */
export const TOOL_COUNT = Object.values(TOOLS).reduce((n, l) => n + l.length, 0);
/** How many open as cards under the message box. The rest of the room is on one line below them. */
export const IN_ROOM = 4;
/** What a tool does when it's clicked: words sent now, or words to finish. In a class, it already knows the class. */
export function toolWords(t: Tool, course: string | null): { text: string; send: boolean } {
  if ("page" in t || "pick" in t) return { text: "", send: false };
  const plain = "say" in t ? t.say : t.fill;
  const text = course && t.inClass ? t.inClass.replace("{c}", course) : plain;
  return { text, send: !/\s$/.test(text) };
}
export const GROUPS = Object.keys(TOOLS) as ToolGroup[];

export function findTools(q: string): [ToolGroup, Tool[]][] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return GROUPS.map((g): [ToolGroup, Tool[]] => [g, TOOLS[g].filter((t) => words.every((w) => `${g} ${t.name} ${t.what}`.toLowerCase().includes(w)))]).filter(([, l]) => l.length);
}

/** A whole command to him ("mute", "hold this", "flag that"): nothing in it is about the class. */
const toHim = (text: string) => !!controlWords(text) || ["hold", "drop", "flag", "kit_menu"].includes(fastDecide(text, { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: false, hasLastAnswer: false })?.do ?? "");
/** The message box on a class page tells Milo the class, once. */
export const forClass = (text: string, course: string): string =>
  // (whole commands and questions about him are not about the class: with its name on the end he wouldn't know them)
  !text.trim() || asksWhatHeDoes(text) || !!guideFor(text) || toHim(text) || /^\s*(?:let me pick an area|pick an area|what'?s next(?: for me| this week)?|(?:fix|plan) my week|(?:stop|undo that|send feedback|report a bug|class is over))[\s.!?]*$/i.test(text) || text.toLowerCase().includes(course.toLowerCase()) || /\b(class|course)\b/i.test(text) || /^\s*graph\b/i.test(text) ? text : `${text} (for ${course})`;

/** A test the student has to take alone: Milo gets them ready for it, he never does it. A practice one is fair game. */
export function onlyTeach(i: { title: string; kind?: string }): boolean {
  const t = i.title.toLowerCase();
  if (i.kind !== "exam" && onlyHomework(i.title)) return false; // (homework handed out in the school's quiz tool)
  if (i.kind === "exam" || i.kind === "quiz") return true; // (the school says so: whatever it is called)
  if (/\b(practice|sample|mock|review|study guide|corrections?|test reports?)\b/.test(t)) return false;
  if (/\b(exams?|midterms?|quiz(?:zes)?|knowledge checks?)\b/.test(t)) return true;
  // "test" is also a thing in statistics, and part of ordinary homework's name
  if (/\b(tests?|assessments?)\b/.test(t) && !/\b(homework|hw|problem sets?|worksheets?|exercises|reflections?|essays?|papers?|reports?|readings?|hypothesis|significance|self)\b|\b[tzf][- ]tests?\b|chi[- ]square/.test(t)) return true;
  return /\bfinals?\b/.test(t) && !/\b(papers?|projects?|drafts?|essays?|presentations?|reports?|portfolios?|reflections?|versions?)\b/.test(t);
}
/** The same for work on the radar: by its name, or because D2L itself says it is a quiz (not one that is only practice). Its
 *  `kind` is not asked: there it is often a guess ("T-test worksheet"). (pure) */
export const theirTest = (i: { title: string; quiz?: boolean }): boolean => onlyTeach({ title: i.title }) || (!!i.quiz && !onlyHomework(i.title) && !/\b(practice|sample|mock)\b/i.test(i.title));
/** How a job ended, in words a student reads. */
export const endedWords = (status: string): string => ({ needs_you: "He needs you for the next part.", stuck: "He got stuck. Tell him what to try next.", stopped: "Stopped.", failed: "That didn't work. Try again, or say it another way." })[status] ?? "Finished.";

// ---------- the words the water is made of ----------
export type SeaWord = { t: string; k: string };
const COMMON: Record<ToolGroup, string> = {
  Solve: "step by step|graph it|check my answer|the chain rule|check the units|slope is a rate|show the work|read it twice",
  Write: "thesis|topic sentence|so what|counterclaim|say it, then write it|the second draft|read it out loud|evidence, then meaning|works cited",
  Study: "flashcards|practice exam|quiz me|weak spots|teach it back|explain it simply|you know this one|almost there|one more time",
  Research: "find sources|who said it first|check the claim|compare these|read the original|what do they leave out",
  Plan: "plan my week|start here|office hours|one thing first|twelve minutes|before Friday|done by nine",
};
/** Short phrases for the sea: the student's own classes, due work, notes and chats, then a few study words.
 *  `k` is what lights them up: a class id or a tool group. Longer names are cut at a word. */
export function seaWords(d: { classes: { id: string; name: string }[]; due: { title: string; course: string }[]; notes?: { title: string; course: string }[]; chats?: { title: string }[] }): SeaWord[] {
  const cut = (s: string) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length <= 34 ? t : t.slice(0, 34).replace(/\s\S*$/, "");
  };
  const idOf = (course: string) => classOfName(course, d.classes)?.id ?? "you";
  const out: SeaWord[] = [];
  const add = (t: string, k: string) => {
    const s = cut(t);
    if (s.length > 2 && !out.some((w) => w.t === s)) out.push({ t: s, k });
  };
  for (const c of d.classes) add(c.name, c.id);
  for (const x of d.due.slice(0, 30)) add(x.title, idOf(x.course));
  for (const x of (d.notes ?? []).slice(0, 40)) add(x.title, idOf(x.course));
  for (const x of (d.chats ?? []).slice(0, 20)) add(x.title.toLowerCase(), "you");
  for (const g of GROUPS) for (const t of COMMON[g].split("|")) add(t, g);
  return out;
}

// ---------- the piece of work he brought home ----------
/** "6 answered. 2 need your eye." Counted, never hoped. */
export function workLine(w: Pick<WorkItem, "lines" | "solved">): string {
  if (w.solved) return "Worked out step by step.";
  const look = w.lines.filter((l) => l.check).length, good = w.lines.length - look;
  if (!look) return good === 1 ? "1 answered." : `All ${good} answered.`;
  return `${good ? `${good} answered. ` : ""}${look} need${look === 1 ? "s" : ""} your eye.`;
}
/** Everything as plain text, for Copy. */
export const workText = (w: Pick<WorkItem, "title" | "lines">): string => [w.title, ...w.lines.map((l) => `${l.label}\n${l.answer || "(not answered)"}`)].join("\n\n");

/** Under the greeting on the way in: the newest work if he just brought it (last 10 minutes), else null. */
export const freshWork = (all: WorkItem[], now: number, seen: string): WorkItem | null => {
  const w = all[0];
  return w && now - w.updated < 10 * 60_000 && `${w.id}:${w.updated}` !== seen ? w : null;
};
