// What the new Home base shows, worked out from the student's real data. Pure: no React, no window.
import type { WorkItem } from "../../../main/work";

export type ToolGroup = "Solve" | "Write" | "Study" | "Research" | "Plan";
/** say = he does it right away. fill = it goes in the message box and the student finishes the sentence. */
export type Tool = { name: string; what: string } & ({ say: string } | { fill: string });

/** Every tool here is something Milo can already do today, said in words he already understands. A tool that isn't built
 *  is not on this list (claude/aevos-tool-map-dec25.md in the project has the whole plan). */
export const TOOLS: Record<ToolGroup, Tool[]> = {
  Solve: [
    { name: "What's on my screen", what: "He looks and helps", say: "Look at my screen and help me with this" },
    { name: "Answer this homework", what: "Every question, with the work", say: "Show me the answers to this homework" },
    { name: "Fill in this worksheet", what: "He types, you check", say: "Fill in this worksheet for me" },
    { name: "Check my work", what: "Before you turn it in", say: "Check my work" },
    { name: "Graph it", what: "Type an equation", fill: "Graph " },
  ],
  Write: [
    { name: "Write a paper", what: "With real sources", fill: "Write a 3 page paper on " },
    { name: "Edit my paper", what: "You approve each change", say: "Edit my paper" },
    { name: "Works cited page", what: "MLA or APA", say: "Make my works cited page" },
    { name: "Cite this page", what: "The page you have open", say: "Cite this page" },
    { name: "Discussion post", what: "A draft in your own style", say: "Help me answer this week's discussion" },
  ],
  Study: [
    { name: "Study guide", what: "From your class files", fill: "Make me a study guide for " },
    { name: "Flashcards", what: "On any topic", fill: "Make me flashcards for " },
    { name: "Practice problems", what: "As many as you want", fill: "Make me five practice problems on " },
    { name: "Quiz me", what: "On your last lecture", say: "Quiz me on my last lecture" },
    { name: "Teach me", what: "Step by step", fill: "Teach me " },
    { name: "Listen to my lecture", what: "Notes after class", say: "Listen to my lecture" },
  ],
  Research: [
    { name: "Look it up", what: "Live, with sources", fill: "Research " },
    { name: "Find sources", what: "Scholarly ones", fill: "I need 5 scholarly sources on " },
    { name: "Summarize this page", what: "The page you have open", say: "Summarize this page" },
  ],
  Plan: [
    { name: "Plan my week", what: "Around what's due", say: "What's next?" },
    { name: "What's due", what: "This week", say: "What's due this week?" },
    { name: "Final exam", what: "The score you need", fill: "What do I need on the final in " },
    { name: "Lock in", what: "50 quiet minutes", say: "Lock in for 50 minutes" },
  ],
};
export const GROUPS = Object.keys(TOOLS) as ToolGroup[];

export function findTools(q: string): [ToolGroup, Tool[]][] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return GROUPS.map((g): [ToolGroup, Tool[]] => [g, TOOLS[g].filter((t) => words.every((w) => `${g} ${t.name} ${t.what}`.toLowerCase().includes(w)))]).filter(([, l]) => l.length);
}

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
  const idOf = (course: string) => d.classes.find((c) => c.name === course || course.startsWith(c.name) || c.name.startsWith(course))?.id ?? "you";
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
export function workLine(w: Pick<WorkItem, "lines">): string {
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
