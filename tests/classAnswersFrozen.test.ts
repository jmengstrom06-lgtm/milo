import { beforeAll, describe, expect, it, vi } from "vitest";
import { type Course, keep, listOf, loadApp, say, wasUsed } from "./classAnswersRoad";
import { LISTS } from "./classAnswersLists";

// Lines that are NO answer (commands, other questions, never mind, longer talk): line by line the same as at 8379d97,
// on the app's road. FROZEN holds, per line, how many syllabus parts the line's OWN question got at 8379d97.

const OF_CLASS = [
  "open my {} grades", "open {}", "{} grades", "what's due in {}", "what is my grade in {}", "email my {} professor",
  "submit my {} homework", "help me study for the {} quiz", "did i turn in the {} homework", "drop {}",
  "when is the {} final", "write my {} discussion post", "what does the {} syllabus say about attendance",
  "never mind {}", "can you remind me about {} tomorrow", "i was going to ask about {} later",
];
const ANY = ["never mind", "stop", "cancel", "open my email", "what's due today", "what time is it", "play some music", "forget it", "what's my grade", "did i turn that in", "open d2l", "help me study", "what's the late policy", "read me the syllabus"];

const LINES: { list: number; line: string }[] = LISTS.flatMap((l, list) => [
  ...l.classes.flatMap((c) => c.forms.slice(0, 2).flatMap((f) => OF_CLASS.map((t) => ({ list, line: t.replace("{}", f).replace(/\bthe the\b/, "the") })))),
  ...ANY.map((line) => ({ list, line })),
]);

const FROZEN = "00000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000000000000000000001000000000000000000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000000000000000000000000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000000000000000000000000000000000010000000000000001000000000000000100000000000000010000000000000000000000000000000000000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000000000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000010000000000000001000000000000000100000000000000000";

let lists: Course[][];
let parts = "";
const answers: string[] = [];
const after: boolean[] = [];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await loadApp();
  lists = LISTS.map((l) => listOf(l.base, l.classes.map((x) => [x.name, x.code])));
  for (const x of LINES) {
    await keep(lists[x.list]);
    const r = await say(x.line, 20_000);
    answers.push(r.answer);
    parts += r.answer.slice(`ANSWER ${x.line} `.length)[0] ?? "?";
    after.push(wasUsed((await say(LISTS[x.list].classes[0].forms[0], 40_000)).answer));
  }
  if (process.env.PRINT_FROZEN) process.stdout.write(`FROZEN=${parts}\n`);
}, 300_000);

const show = (i: number) => `[${LISTS[LINES[i].list].key}] ${JSON.stringify(LINES[i].line)} -> ${answers[i]}`;

describe("lines that are no answer stay as they were at 8379d97", () => {
  it("at least 900 lines", () => {
    expect(new Set(LINES.map((x) => `${x.list}|${x.line}`)).size).toBeGreaterThanOrEqual(900);
  });
  it("each is handled as its own question, with the same syllabus parts, and never gets the kept one", () => {
    expect(LINES.flatMap((x, i) => (answers[i].startsWith(`ANSWER ${x.line} ${FROZEN[i]}`) && !wasUsed(answers[i]) ? [] : [show(i)]))).toEqual([]);
    expect(parts).toBe(FROZEN);
  });
  it("each ends the waiting question (a class said next does not bring it back)", () => {
    // a syllabus question of its own that names no one class is kept itself, as at 8379d97: not counted here
    expect(LINES.flatMap((x, i) => (after[i] && !/syllabus|late policy/.test(x.line) ? [show(i)] : []))).toEqual([]);
  });
});
