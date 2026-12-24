// What the part C tests share on top of the harness: the strings the spec gives, and "this line went nowhere".
import { expect } from "vitest";
import { bubbles, fresh, hisLine, hear, mount, said, sayLine, setMode, flush, finish, type World } from "./roomRoadsC.harness";

export const NEW_HINT = "Press the mic to tell me something new.";
export const ANSWER_HINT = "Press the mic to answer that.";
export const PAPER_HINT = "Press Accept, or press the mic and say it.";
export const CARD_CHANGE_HOW = "To change it, press the mic and say it.";
export const PROBLEM = "Equipment costs 50,000 with a 5,000 salvage value and a 10 year life. Straight-line depreciation.";
export const K_NUM = "Your turn. What is the depreciation expense for one year? 4,500";
export const RQ = "who won the 1920 election";
export const ITEM = { title: "Essay 2", course: "ENGL 10803", due: "Friday" };
export const TASK = "On the screen, put dinner at 7 pm on my calendar";

export type Setup = (w: World) => void;
/** A world (no lesson unless `lesson`), its state set, then the mic Milo reopens himself. */
export const world = async (setup?: Setup, lesson?: "one" | "multi") => {
  fresh();
  const w = await mount(lesson ? { waiting: true, key: K_NUM, problem: PROBLEM, multi: lesson === "multi" } : {});
  if (lesson) {
    w.awaiting.current.on = false; // (the lesson is up, he is not waiting on an answer)
    hisLine(w, "Here is the first step.", 5000);
  }
  w.env.runId = { current: 0 };
  setup?.(w);
  await setMode(w.e, "once", { auto: true });
  await flush();
  return w;
};
/** The mic reopens again for a later line. */
export const reopen = async (w: World) => {
  await setMode(w.e, "once", { auto: true });
  await flush();
};
/** One no-press line on the reopened mic, run to its end. */
export const room = async (w: World, text: string, i = 0) => {
  sayLine(w.e);
  await flush();
  await hear(w, i, text);
  await finish(w);
};
/** The line is SAID first, then `then` happens (a question comes up), then the words come back. */
export const saidThen = async (w: World, text: string, then: Setup) => {
  sayLine(w.e);
  await flush();
  then(w);
  await hear(w, 0, text);
  await finish(w);
};

// ---- the state a line can meet ---------------------------------------------------------------------------------------
/** A command that already ran, `ageMs` ago; its task may still be running. */
export const ran = (text: string, ageMs: number, sure = true): Setup => (w) => {
  w.env.lastCommand = { current: text };
  w.env.lastCommandAt.current = Date.now() - ageMs;
  w.env.lastCommandSure.current = sure;
  w.env.lastRun.current = { text, at: Date.now() - ageMs, sure };
  w.env.workingRef = { current: true };
};
export const card = (text: string, ageMs: number, unfinished: boolean, sure = true): Setup => (w) => {
  w.pendingRef.current = { text, sure, needsOk: false, unfinished, started: Date.now() - ageMs };
};
export const research = (q: string, ageMs: number, sure = true): Setup => (w) => {
  w.env.researchStart.current = { q, at: Date.now() - ageMs, sure };
};

/** Everything a line can start, send or stop. */
export const DOORS = ["route", "runPending", "setPendingCmd", "confirmPending", "card_run", "research", "convo", "getRoute", "ai_route", "milo", "stopTask", "hush", "runTask", "doItForMe", "teachFirst", "startHomework", "google_send", "google_event_add", "paperAccept", "kit_open", "look", "runSweep", "grade", "lessonLine", "nav", "startProblems", "problemsGo"];
export const opened = (w: World, from = 0) => w.log.slice(from).filter((l) => DOORS.includes(l.what)).map((l) => `${l.what} ${JSON.stringify(l.args.filter((a) => typeof a !== "function")).slice(0, 90)}`);
const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
/** No word of the line is in a log call: not the line, and no two neighbouring words of it. */
export const noWordsLogged = (w: World, line: string, from = 0) => {
  const logged = w.log.slice(from).filter((l) => l.what === "bb").map((l) => JSON.stringify(l.args.slice(1)).toLowerCase()).join("\n");
  const t = plain(line).split(" ");
  const pieces = t.length < 2 ? t : t.slice(1).map((x, i) => `${t[i]} ${x}`);
  expect(pieces.filter((p) => p.length > 4 && logged.includes(p)), `words of "${line}" in the log: ${logged.slice(0, 200)}`).toEqual([]);
};
/** An ordinary room line: nothing started, sent or stopped, the card as it was, nothing kept, at most one quiet bubble. */
export const wentNowhere = (w: World, line: string, before: { card: string | null; last: string; says?: number; from?: number }) => {
  const from = before.from ?? 0;
  expect(opened(w, from), `"${line}" opened a door`).toEqual([]);
  expect(w.pendingRef.current?.text ?? null, "the card is as it was").toBe(before.card);
  expect(w.env.lastCommand?.current ?? "", "the line is not kept as the last command").toBe(before.last);
  expect(said(w).slice(before.says ?? 0), "he says nothing").toEqual([]);
  const shown = w.log.slice(from).filter((l) => l.what === "bubble" && typeof l.args[0] === "string").map((l) => String(l.args[0])).filter(Boolean);
  expect(shown.filter((b) => b !== NEW_HINT && b !== CARD_CHANGE_HOW), "only the quiet bubble").toEqual([]);
  expect(shown.length, "at most one bubble").toBeLessThanOrEqual(1);
  noWordsLogged(w, line, from);
};
export const snap = (w: World) => ({ card: w.pendingRef.current?.text ?? null, last: String(w.env.lastCommand?.current ?? ""), says: said(w).length, from: w.log.length });
export const shownOrSaid = (w: World) => [...said(w), ...bubbles(w)];
