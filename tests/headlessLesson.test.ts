// W5: the headless Milo the fake student talks to (evals/student/milo.ts) must teach with the app's own lesson
// code (src/main/lessonParts.ts runParts/PartSession, src/main/lessonDecider.ts decideLesson), not plain chat.
// Day 1 (2026-12-12): with a lesson open, the router's "lesson" answer (next / part / explain_again / do_it) fell
// to the default branch and went to askMilo, and the whole lesson came back as one reply, so the paid fake
// student tested a different tutor than the app. The AI is stubbed here (no network, no paid calls); the
// browser page is a stand-in.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({
  route: (_text: string): Record<string, unknown> => ({ kind: "chat" }),
  teach: [] as { mode: string; request: string; hints: Record<string, unknown> }[],
  chat: [] as string[],
  doPart: [] as { part: string; problem: string }[],
  study: [] as { request: string; mode: string }[],
}));

vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return {
    ...real,
    classify: async (text: string) => ai.route(text),
    askMilo: async (h: { content: string }[]) => (ai.chat.push(h[h.length - 1]?.content ?? ""), { ok: true, text: "CHAT ANSWER" }),
    teachFromScreen: async (_b64: string, _size: unknown, mode: string, request: string, hints: Record<string, unknown> = {}) => {
      ai.teach.push({ mode, request, hints });
      return { ok: true, data: hints.again ? AGAIN : LESSON };
    },
    doPartFromText: async (a: { part: string; problem: string }) => (ai.doPart.push(a), { ok: true, data: { ok: true, steps: [{ say: "Part B done: v squared over 2 g is 20.4 meters.", write: "h = 20.4 m" }], answer: "20.4 m" } }),
    checkAnswer: async () => ({ ok: true, data: { correct: true, feedback: "Right." } }),
    // the calculator check's AI step (src/main/mathcheck.ts checkMath -> callTool "compute"), stubbed the way
    // tests/harnessFidelity.test.ts does: the code it writes AGREES with each stubbed lesson (the real sandbox runs
    // it), so every check here is a match and the assertions below mean what they meant. Without this the lesson and
    // do-part calls reached the real gateway (paid calls whenever ANTHROPIC_API_KEY is set; tests/noNetworkInUnit).
    callTool: async (body: { messages?: { content?: unknown }[] }, name: string) => {
      if (name !== "compute") return { ok: false, text: "no network in tests" };
      const c = body.messages?.[0]?.content;
      const asked = Array.isArray(c) ? c.map((x: { text?: string }) => x?.text ?? "").join("\n") : String(c ?? "");
      const part = /\nPart [A-Z]{1,2}:\n/.test(asked); // a part's check (milo:part-do): part B's 20.4 m
      return { ok: true, data: { code: part ? "return 20.4;" : "return [2.04, 20.4, 4.08];", checkable: true } };
    },
  };
});
vi.mock("../src/main/kit", async (orig) => ({
  ...(await orig<typeof import("../src/main/kit")>()),
  makeStudySet: async (request: string, opts: { mode: string }) => (ai.study.push({ request, mode: opts.mode }), { ok: true, data: STUDY }),
}));
vi.mock("../src/main/d2l", async (orig) => ({ ...(await orig<typeof import("../src/main/d2l")>()), courses: async () => [] }));

import { headlessMilo } from "../evals/student/milo";
import { planLesson, readyLine } from "../src/main/lessonParts";

// ---------- a recorded three-part problem (what teachFromScreen hands back) ----------
const PROBLEM = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const A1 = "Part A: at the very top the ball's speed is zero.";
const A2 = "So the time is 20 over 9.8, about 2.04 seconds.";
const B1 = "Part B: use v squared over 2 g for the height.";
const B2 = "That comes out to about 20.4 meters.";
const C1 = "Part C: it lands after twice the rise time, 4.08 seconds.";
const LESSON = {
  found: true,
  target: { x: 100, y: 100, width: 600, height: 300 },
  target_label: "3",
  topic: "Projectile motion",
  intro: "Let's do problem 3.",
  problem_text: PROBLEM,
  steps: [
    { say: A1, write: "v = 0 at the top", part: "a" },
    { say: A2, write: "t = 20/9.8 = 2.04 s", part: "a" },
    { say: B1, write: "h = v²/2g", part: "b" },
    { say: B2, write: "h = 20.4 m", part: "b" },
    { say: C1, write: "t = 4.08 s", part: "c" },
  ],
  parts: [
    { label: "a", starts: "How long until it stops rising?", answer: "2.04 s", x: 100, y: 150, width: 600, height: 60 },
    { label: "b", starts: "How high does it go?", answer: "20.4 m", x: 100, y: 230, width: 600, height: 60 },
    { label: "c", starts: "When does it land?", answer: "4.08 s", x: 100, y: 310, width: 600, height: 60 },
  ],
  answer: "2.04 s; 20.4 m; 4.08 s",
  check_question: "How long would it rise if thrown at 10 m/s?",
  summary: "",
};
const AGAIN_LINE = "Think of a ball slowing like a car braking to a stop at a red light.";
const AGAIN = { ...LESSON, intro: "Okay, another way.", steps: [{ say: AGAIN_LINE, write: "speed drops 9.8 m/s each second", part: "a" }, { say: "It takes 20 over 9.8 seconds to reach zero.", write: "t = 2.04 s", part: "a" }] };

const POINT = "A z-score is how many standard deviations a value is from the mean.";
const STUDY = { title: "Z-scores", subject: "Statistics", say: "Let's learn z-scores.", lesson: { points: [{ say: POINT, write: "z = (x - mean) / sd" }] }, items: [{ id: "1", kind: "problem", skill: "z", prompt: "x = 80, mean 70, sd 5: z?", answer: "2", hint: "", steps: [], graph: null }] };

const page = {
  screenshot: async () => Buffer.from("jpeg"),
  url: () => "http://127.0.0.1:1/worksheet",
  title: async () => "Worksheet",
  evaluate: async () => PROBLEM,
  context: () => ({ newPage: async () => page }),
  goto: async () => null,
  mouse: { click: async () => {}, move: async () => {}, wheel: async () => {} },
  keyboard: { press: async () => {}, type: async () => {} },
  waitForTimeout: async () => {},
};
const fresh = () => headlessMilo({ portal: "http://127.0.0.1:1", page: () => page as never });
/** The router as the app's would answer for a lesson that is open (brain.ts classify, kind "lesson"). */
const router = (map: Record<string, Record<string, unknown>>) => (text: string) => map[text] ?? { kind: "chat" };
const text = (t: { said: string; shown: string[]; artifacts: { text: string }[] }) => [t.said, ...t.shown, ...t.artifacts.map((a) => a.text)].join("\n");

beforeEach(() => {
  ai.teach.length = 0;
  ai.chat.length = 0;
  ai.doPart.length = 0;
  ai.study.length = 0;
  ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" } });
});

describe("W5 headless Milo: the fixture is a real three-part lesson for the app's own planner", () => {
  it("planLesson keeps parts A, B, C (so any failure below is the harness, not the fixture)", () => {
    const plan = planLesson(LESSON, LESSON.target, LESSON.parts.map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: { x: p.x, y: p.y, width: p.width, height: p.height } })));
    expect(plan.parts.map((p) => p.label)).toEqual(["A", "B", "C"]);
  });
});

describe("W5 headless Milo teaches with the app's lesson code, not chat", () => {
  it("'teach me problem 3': part A only, then 'Ready for part B?' (runParts teach mode), never the whole lesson in one reply", async () => {
    const t = await fresh().turn("teach me problem 3");
    const said = text(t);
    expect(said).toContain(A1);
    expect(said).toContain(readyLine("B"));
    expect(said).not.toContain(B1);
    expect(said).not.toContain(C1);
  });

  it("'ok next' mid-lesson (router: lesson/next) moves to part B: part B's lines, not chat", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "ok next": { kind: "lesson", lesson_action: "next" } });
    const m = fresh();
    await m.turn("teach me problem 3");
    const t = await m.turn("ok next");
    const said = text(t);
    expect(ai.chat).toEqual([]);
    expect(said).toContain(B1);
    expect(said).not.toContain(A1);
  });

  it("'do part b for me' mid-lesson (router: lesson/do_it, part b) does part B from the problem's text: no chat, no new look", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "do part b for me": { kind: "lesson", lesson_action: "do_it", part: "b" } });
    const m = fresh();
    await m.turn("teach me problem 3");
    const looks = ai.teach.length;
    const t = await m.turn("do part b for me");
    expect(ai.chat).toEqual([]);
    expect(ai.teach.length).toBe(looks); // (the app: a part is done from the text he already has, no new picture)
    expect(ai.doPart.map((d) => d.part.toUpperCase())).toEqual(["B"]);
    expect(text(t)).toMatch(/20\.4 m/);
  });

  it("'explain that again' mid-lesson (router: lesson/explain_again) re-teaches the part a new way, sending the old explanation", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "explain that again": { kind: "lesson", lesson_action: "explain_again" } });
    const m = fresh();
    await m.turn("teach me problem 3");
    const t = await m.turn("explain that again");
    expect(ai.chat).toEqual([]);
    const again = ai.teach.at(-1)?.hints.again as { previous?: string; part?: string; tries?: number } | undefined;
    expect(again, "the re-teach must tell the AI what was already said (lessonParts reexplain: don't reuse it)").toBeTruthy();
    expect(again!.previous).toContain(A1);
    expect(text(t)).toContain(AGAIN_LINE);
  });

  it("'I still don't get it' (router: lesson/question) is a re-explain, not a chat answer (isReexplain / decideOnMac)", async () => {
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "i dont get it": { kind: "lesson", lesson_action: "question" } });
    const m = fresh();
    await m.turn("teach me problem 3");
    const t = await m.turn("i dont get it");
    expect(ai.chat).toEqual([]);
    expect(text(t)).toContain(AGAIN_LINE);
  });

  it("a question about the step (router: lesson/question) is answered about the open problem and part, and the lesson stays open", async () => {
    ai.route = router({
      "teach me problem 3": { kind: "look", mode: "teach" },
      "why is the speed zero at the top?": { kind: "lesson", lesson_action: "question" },
      "ok next": { kind: "lesson", lesson_action: "next" },
    });
    const m = fresh();
    await m.turn("teach me problem 3");
    await m.turn("why is the speed zero at the top?");
    // the app's chat for a lesson question carries the problem and the part he is on (App.tsx lesson case)
    expect(ai.chat.at(-1)).toMatch(/problem 3/i);
    expect(ai.chat.at(-1)).toMatch(/part A/);
    const t = await m.turn("ok next");
    expect(text(t)).toContain(B1); // the lesson was not thrown away by the question
  });

  it("'teach me z-scores' (router: kit/study) runs Kit Study (makeStudySet: a mini-lesson and practice), not a chat reply", async () => {
    ai.route = router({ "teach me z-scores": { kind: "kit", app: "study", request: "teach me z-scores" } });
    const t = await fresh().turn("teach me z-scores");
    expect(ai.chat).toEqual([]);
    expect(ai.study.length).toBe(1);
    expect(text(t)).toContain(POINT);
  });
});
