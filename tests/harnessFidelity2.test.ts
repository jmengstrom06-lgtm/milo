// W5 round 3 (PR #179 review, should-fix): two more places where the headless Milo the fake student talks to
// (evals/student/milo.ts) must end a turn the way the app does:
//   a. the fast look. The app's plain first look at a problem (no hovered box, not "explain it again", not a retry,
//      not a set: App.tsx look, `streamable` -> lookLive -> main.ts lookStreamed) is spoken WHILE it is written, so
//      its calculator check runs at the end (src/main/mathFlow.ts checkStreamedMath): on a mismatch the steps he
//      already said stay, and one more line is said ("Quick fix: ...") with "Corrected answer: X" in the notebook.
//      The headless Milo used checkLessonMath (main.ts lookFull) for every look, so the student got a clean,
//      silently redone lesson the app never gives on that road.
//   b. the time limits. "Do part B for me" waits 20 s for milo:part-do and 75 s for the look at the page
//      (App.tsx doPart: Promise.race with window.setTimeout 20_000 / 75_000). After 20 s the app looks at the page
//      (fromPage); after 75 s it says "I couldn't work part B out from the page. Say keep going, or ask me another
//      way." The headless Milo waited forever and said the late answer.
// The AI is stubbed (no network, no paid calls). (a) uses the real calculator sandbox; (b) uses fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ToolReply = { ok: true; data: { code: string; checkable: boolean } } | { ok: false; text: string };
const ai = vi.hoisted(() => ({
  route: (_text: string): Record<string, unknown> => ({ kind: "chat" }),
  teach: [] as { mode: string; request: string; hints: Record<string, unknown> }[],
  lessonFor: null as null | ((mode: string, request: string, hints: Record<string, unknown>) => unknown),
  /** ms the lesson call takes (fake timers), by its request */
  lookMs: (_request: string): number => 0,
  chats: [] as string[],
  doPart: [] as { part: string; problem: string }[],
  /** ms milo:part-do's AI call takes (fake timers) */
  partMs: 0,
  partReply: null as null | Record<string, unknown>,
  compute: (_text: string): ToolReply => ({ ok: false, text: "unset" }),
  computeAsks: [] as string[],
}));
const wait = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return {
    ...real,
    classify: async (text: string) => ai.route(text),
    askMilo: async (h: { content: string }[]) => (ai.chats.push(String(h.at(-1)?.content ?? "")), { ok: true, text: "CHAT ANSWER" }),
    teachFromScreen: async (_b64: string, _size: unknown, mode: string, request: string, hints: Record<string, unknown> = {}) => {
      ai.teach.push({ mode, request, hints });
      await wait(ai.lookMs(request));
      return { ok: true, data: ai.lessonFor ? ai.lessonFor(mode, request, hints) : LESSON };
    },
    doPartFromText: async (a: { part: string; problem: string }) => {
      ai.doPart.push(a);
      await wait(ai.partMs);
      return { ok: true, data: ai.partReply ?? { ok: true, steps: [{ say: PART_B_LINE, write: "h = 20.4 m" }], answer: "20.4 m" } };
    },
    checkAnswer: async () => ({ ok: true, data: { correct: true, feedback: "Right." } }),
    // the calculator check's AI step (src/main/mathcheck.ts checkMath -> callTool "compute")
    callTool: async (body: { messages?: { content?: unknown }[] }, name: string) => {
      if (name !== "compute") return { ok: false, text: "no network in tests" };
      const c = body.messages?.[0]?.content;
      const text = Array.isArray(c) ? c.map((x: { text?: string }) => x?.text ?? "").join("\n") : String(c ?? "");
      ai.computeAsks.push(text);
      return ai.compute(text);
    },
  };
});
vi.mock("../src/main/d2l", async (orig) => ({ ...(await orig<typeof import("../src/main/d2l")>()), courses: async () => [] }));

import { headlessMilo } from "../evals/student/milo";

// ---------- a recorded three-part problem (what teachFromScreen hands back) ----------
const PROBLEM = "3. A ball is thrown straight up at 20 m/s.\n(a) How long until it stops rising?\n(b) How high does it go?\n(c) When does it land?";
const A1 = "Part A: at the very top the ball's speed is zero.";
const A2 = "So the time is 20 over 9.8, about 2.04 seconds.";
const B1 = "Part B: use v squared over 2 g for the height.";
const B2 = "That comes out to about 20.4 meters.";
const C1 = "Part C: it lands after twice the rise time, 4.08 seconds.";
const PART_B_LINE = "Part B done: v squared over 2 g is 20.4 meters.";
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
/** The same lesson with a slip in part C (the calculator gets 4.08, the lesson says 4.5). */
const SLIP = "Part C: it lands after 4.5 seconds.";
const LESSON_SLIP = { ...LESSON, steps: [...LESSON.steps.slice(0, 4), { say: SLIP, write: "t = 4.5 s", part: "c" }], answer: "2.04 s; 20.4 m; 4.5 s" };
/** checkStreamedMath's line when the redo fixes it (src/main/mathFlow.ts, #180's fixNote: the slip's part named),
 *  and its notebook line ("Part c corrected: <value> Corrected answer: ..."). Built with the app's own code on the
 *  same slip and redo, so these pins follow the app's wording. */
async function appFix(): Promise<{ QUICK_FIX: string; CORRECTED: string }> {
  const { checkStreamedMath } = await import("../src/main/mathFlow");
  const c = await checkStreamedMath(LESSON_SLIP as never, "do problem 3 for me", undefined, async () => ({ ok: true as const, data: LESSON as never }));
  expect(c.extra, "the app adds exactly one line: the fix").toHaveLength(1);
  const { say, write } = c.extra[0];
  expect(say).toBe("Quick fix: my calculator check caught a slip in part c. The corrected work is in your notebook.");
  expect(write.startsWith("Part c corrected: "), write).toBe(true);
  expect(write.endsWith(` Corrected answer: ${LESSON.answer}`), write).toBe(true);
  return { QUICK_FIX: say, CORRECTED: write };
}
/** "Explain it again" on part A: a new angle with a slip, and the calculator-fixed redo of it. */
const AGAIN_SLIP_LINE = "Think of it like a car braking: it takes 20 over 9.8, about 2.5 seconds, to stop.";
const AGAIN_RIGHT_LINE = "Think of it like a car braking: it takes 20 over 9.8, about 2.04 seconds, to stop.";
const AGAIN_SLIP = { ...LESSON, intro: "Okay, another way.", steps: [{ say: AGAIN_SLIP_LINE, write: "t = 20/9.8 = 2.5 s", part: "a" }], answer: "2.5 s; 20.4 m; 4.08 s" };
const AGAIN_RIGHT = { ...LESSON, intro: "Okay, another way.", steps: [{ say: AGAIN_RIGHT_LINE, write: "t = 20/9.8 = 2.04 s", part: "a" }] };
/** Part B, worked from a look at the page (App.tsx doPart fromPage). */
const PAGE_B_LINE = "From the page: part B's height is v squared over 2 g, 20.4 meters.";
const PAGE_B = { ...LESSON, intro: "Part B, from the page.", steps: [{ say: PAGE_B_LINE, write: "h = 20.4 m", part: "b" }], answer: "20.4 m" };
/** The app's lines (App.tsx doPart). */
const LOOKING = "I need to look at the page for that one.";
const PAGE_FAILED = "I couldn't work part B out from the page. Say keep going, or ask me another way.";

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
const router = (map: Record<string, Record<string, unknown>>) => (text: string) => map[text] ?? { kind: "chat" };
const text = (t: { said: string; shown: string[]; artifacts: { text: string }[] }) => [t.said, ...t.shown, ...t.artifacts.map((a) => a.text)].join("\n");

const isPartCheck = (t: string) => /\nPart [A-Z]{1,2}:\n/.test(t);
const code = (c: string): ToolReply => ({ ok: true, data: { code: c, checkable: true } });
const RIGHT = (t: string) => (isPartCheck(t) ? code("return 20.4;") : code("return [2.04, 20.4, 4.08];"));

beforeEach(() => {
  ai.teach.length = 0;
  ai.chats.length = 0;
  ai.doPart.length = 0;
  ai.computeAsks.length = 0;
  ai.lessonFor = null;
  ai.lookMs = () => 0;
  ai.partMs = 0;
  ai.partReply = null;
  ai.compute = RIGHT;
  ai.route = router({
    "teach me problem 3": { kind: "look", mode: "teach" },
    "do problem 3 for me": { kind: "look", mode: "do" },
    "explain that again": { kind: "lesson", lesson_action: "explain_again" },
    "do part b for me": { kind: "lesson", lesson_action: "do_it", part: "b" },
  });
});

// ===================================================================================================
// a. the fast look's calculator check (checkStreamedMath), as the student hears it
// ===================================================================================================
describe("W5 round 3: the plain first look is the app's fast look: a calculator fix is one more line, the said steps stay (main.ts lookStreamed -> checkStreamedMath)", () => {
  it("'do problem 3 for me' with a slip in part C: he says the slip, then 'Quick fix: ...'; the notebook adds 'Corrected answer: ...'; the redo is never taught as a clean lesson", async () => {
    ai.lessonFor = (_m, request) => (/calculator check/i.test(request) ? LESSON : LESSON_SLIP);
    const t = await fresh().turn("do problem 3 for me");
    expect(ai.computeAsks.length, "the lesson's answer was never checked").toBeGreaterThan(0);
    expect(ai.teach.length, "one look, then one redo with the computed value").toBe(2);
    const { QUICK_FIX, CORRECTED } = await appFix();
    expect(ai.teach[1].request).toMatch(/calculator check/i);
    // he was already talking when the check came back: what he said stays said
    expect(t.said, "the steps he already said (the slip) must stay: the fast look speaks while it writes").toContain(SLIP);
    expect(t.said, "the redo's lines are never spoken as a fresh lesson on the fast look").not.toContain(C1);
    // the fix is said as one more line, after the slip, and written in the notebook
    expect(t.said).toContain(QUICK_FIX);
    expect(t.said.indexOf(QUICK_FIX)).toBeGreaterThan(t.said.indexOf(SLIP));
    expect(t.shown).toContain(CORRECTED);
    expect(text(t)).not.toMatch(/calculator check got/i); // (fixed: no "Heads up" on top of the fix)
  }, 30_000);

  it("'teach me problem 3' with a slip in part C: part A as it came (the slip stays in the lesson), and the redo is still only a check", async () => {
    ai.lessonFor = (_m, request) => (/calculator check/i.test(request) ? LESSON : LESSON_SLIP);
    ai.route = router({ "teach me problem 3": { kind: "look", mode: "teach" }, "ok next": { kind: "lesson", lesson_action: "next" } });
    const m = fresh();
    const t1 = await m.turn("teach me problem 3");
    expect(text(t1)).toContain(A1);
    expect(ai.teach.length).toBe(2);
    await m.turn("ok next");
    const t3 = await m.turn("ok next");
    const { QUICK_FIX, CORRECTED } = await appFix();
    expect(t3.said, "part C as the fast look spoke it: the slip, then the fix").toContain(SLIP);
    expect(t3.said).not.toContain(C1);
    expect(t3.said).toContain(QUICK_FIX);
    expect(text(t3)).toContain(CORRECTED);
  }, 30_000);

  it("guard (passes today): 'explain that again' is not the fast look (main.ts lookFull): a mismatch is redone cleanly, no 'Quick fix' line", async () => {
    ai.lessonFor = (_m, request, hints) => (hints.again ? AGAIN_SLIP : /calculator check/i.test(request) ? AGAIN_RIGHT : LESSON);
    const m = fresh();
    await m.turn("teach me problem 3");
    const t = await m.turn("explain that again");
    expect(ai.teach.at(-1)!.request).toMatch(/calculator check/i);
    expect(t.said).toContain(AGAIN_RIGHT_LINE);
    expect(t.said).not.toContain(AGAIN_SLIP_LINE);
    expect(t.said).not.toContain("Quick fix");
  }, 30_000);
});

// ===================================================================================================
// b. the time limits on "do part B for me"
// ===================================================================================================
describe("W5 round 3: 'do part B' ends on the app's time limits (App.tsx doPart: 20 s for milo:part-do, 75 s for the page look)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // no calculator worker under fake timers: the check says "no number to check" (not_math), so nothing is added
    ai.compute = () => ({ ok: true, data: { code: "", checkable: false } });
    ai.lessonFor = (_m, request) => (/^Do part B/i.test(request) ? PAGE_B : LESSON);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** "teach me problem 3", then "do part b for me" with the clock run on by `ms`. */
  async function partB(ms: number) {
    const m = fresh();
    await m.turn("teach me problem 3");
    const looks = ai.teach.length;
    const p = m.turn("do part b for me");
    await vi.advanceTimersByTimeAsync(ms);
    return { t: await p, looks };
  }

  it("milo:part-do takes 25 s: at 20 s he looks at the page instead (the app's !r.ok -> fromPage); the late answer from the text is never said", async () => {
    ai.partMs = 25_000;
    const { t, looks } = await partB(30_000);
    expect(ai.doPart.length).toBe(1);
    expect(t.said, "after 20 s the app gives up on the text and looks at the page").toContain(LOOKING);
    expect(ai.teach.length).toBe(looks + 1);
    expect(ai.teach.at(-1)!.request).toMatch(/^Do part B of problem 3/);
    expect(t.said).toContain(PAGE_B_LINE);
    expect(t.said, "the answer that came after 20 s is thrown away, as in the app").not.toContain(PART_B_LINE);
  });

  it("the look at the page takes 80 s: at 75 s he says the app's line ('I couldn't work part B out from the page ...'), never the late lesson", async () => {
    ai.partReply = { ok: false, steps: [] }; // (the text is not enough: straight to the page, like milo:part-do's not_enough_text)
    ai.lookMs = (request) => (/^Do part B/i.test(request) ? 80_000 : 0);
    const { t } = await partB(90_000);
    expect(t.said).toContain(LOOKING);
    expect(t.said, "the app's page look gives up at 75 s and says so").toContain(PAGE_FAILED);
    expect(t.said).not.toContain(PAGE_B_LINE);
  });

  it("both slow (25 s, then 80 s): the app's 75 s line, neither late answer", async () => {
    ai.partMs = 25_000;
    ai.lookMs = (request) => (/^Do part B/i.test(request) ? 80_000 : 0);
    const { t } = await partB(120_000);
    expect(t.said).toContain(PAGE_FAILED);
    expect(t.said).not.toContain(PART_B_LINE);
    expect(t.said).not.toContain(PAGE_B_LINE);
  });

  it("guard (passes today): milo:part-do at 19 s is still in time: part B from the text, no page look", async () => {
    ai.partMs = 19_000;
    const { t, looks } = await partB(19_500);
    expect(t.said).toContain(PART_B_LINE);
    expect(t.said).not.toContain(LOOKING);
    expect(ai.teach.length).toBe(looks);
  });

  it("guard (passes today): a page look at 74 s is still in time: part B from the page", async () => {
    ai.partReply = { ok: false, steps: [] };
    ai.lookMs = (request) => (/^Do part B/i.test(request) ? 74_000 : 0);
    const { t } = await partB(74_500);
    expect(t.said).toContain(PAGE_B_LINE);
    expect(t.said).not.toContain(PAGE_FAILED);
  });
});
