// Friends, wired to the app: one channel for all of it. Nothing personal goes in by itself: a room gets only the class name,
// the topic and the name the student typed, what they write, and what they put on the table with their own click.
import { ipcMain } from "electron";
import { log as bb } from "./blackbox";
import { callClaude, callTool } from "./brain";
import { makeFriends } from "./friends";
import { friendAct, no, sharedSet, type ActDeps, type FriendAsk, type Made } from "./friendsAct";
import { realRooms } from "./friendsNet";
import { models } from "./gateway";
import { addNote, allNotes } from "./kitipc";
import { listItems } from "./library";
import { isPaused } from "./pause";
import { makePracticeRoom } from "./practiceRoom";
import { work } from "./work";
import { roomPrompt } from "./roomMilo";

const MAKE = {
  name: "make",
  description: "Something for the two of them to work on together.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Up to 8 words." },
      questions: { type: "array", description: "For a quiz: 5 questions that make them think, each with 4 options and one right one. Never mark or hint which.", items: { type: "object", properties: { q: { type: "string" }, options: { type: "array", items: { type: "string" } } }, required: ["q", "options"] } },
      text: { type: "string", description: "For a guide: the key ideas in short lines, each on its own line, with one worked example. Under 350 words." },
      cards: { type: "array", description: "For cards: 8 to 12.", items: { type: "object", properties: { front: { type: "string" }, back: { type: "string" } }, required: ["front", "back"] } },
    },
    required: ["title"],
  },
};

const deps: Omit<ActDeps, "about"> = {
  paused: isPaused,
  make: (kind, className, about) =>
    callTool<Made>(
      {
        model: models.smart(),
        pace: "quick",
        max_tokens: 5000,
        system: `You are Milo, making a ${kind === "quiz" ? "short quiz" : kind === "cards" ? "set of flashcards" : "one page study guide"} for two college students who study together. College level, accurate, only what you are sure of. Math in $...$. Fill only the fields this kind needs.`,
        tools: [MAKE],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: `Class: ${className}\nOn: ${about}` }],
      },
      MAKE.name,
      undefined,
      AbortSignal.timeout(60_000)
    ),
  mine: () => [
    ...work.list().filter((w) => w.solved).slice(0, 20) /* only what they saved themselves, never homework he filled in */.map((w) => ({ id: `w:${w.id}`, title: w.title, what: ["Worked out", w.course].filter(Boolean).join(", ") })),
    ...listItems({ app: "study" }).filter((i) => sharedSet(i.data)).slice(0, 30).map((i) => ({ id: `s:${i.id}`, title: i.title, what: "Flashcards" })),
    ...allNotes().filter((n) => n.body.trim()).slice(0, 30).map((n) => ({ id: `n:${n.id}`, title: n.title, what: n.course })),
  ],
  pick: (id) => {
    const at = id.slice(2);
    const set = id.startsWith("s:") ? listItems({ app: "study" }).find((i) => i.id === at) : undefined, cards = set && sharedSet(set.data);
    if (set && cards) return { kind: "cards", title: set.title, data: cards };
    const done = id.startsWith("w:") ? work.list().find((w) => w.id === at && w.solved) : undefined;
    if (done) return { kind: "guide", title: done.title, data: { text: done.lines.map((l) => `${l.label}\n${l.answer}`).join("\n\n") } };
    const note = id.startsWith("n:") ? allNotes().find((n) => n.id === at) : undefined;
    return note?.body.trim() ? { kind: "guide", title: note.title, data: { text: note.body } } : null;
  },
  keep: (n) => void addNote(n),
};

export function registerFriends(on: () => boolean, about: ActDeps["about"]) {
  const all: ActDeps = { ...deps, about };
  const practice = makePracticeRoom({
    milo: async (seen, how, item) => {
      const r = await callClaude({ model: models.smart(), pace: "quick", ...roomPrompt(seen, how, item) }, AbortSignal.timeout(60_000));
      return r.ok ? r.data : null;
    },
  });
  let pretend = false;
  const real = makeFriends(() => realRooms), sams = makeFriends(() => practice);
  ipcMain.handle("milo:friends", async (_e, a: FriendAsk) => {
    if (!on() || !a || typeof a.do !== "string") return no("off");
    if (a.do === "practice") return (pretend = a.on === true), { ok: true };
    const f = pretend ? sams : real;
    const r = (await friendAct(all, f, a).catch(() => no("failed"))) as { ok?: boolean; code?: string };
    if (a.do !== "room" && a.do !== "list" && a.do !== "board") bb("friends", a.do, { ok: r?.ok !== false, ...(r?.code ? { code: r.code } : {}), practice: pretend }); // (never a word of what was written)
    return a.do === "list" ? { ...r, practice: pretend } : r;
  });
}
