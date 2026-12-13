// Follow-ups to #180 (W1 part-by-part math checks), found while porting it into src/main/mathFlow.ts for the W5
// harness (PR #179). Both are in the app, not only the harness: the app and the headless Milo run the same
// mathFlow/mathcheck code.
//   1. Rounding. The value Milo says for a wrong part is written with the decimal places of the lesson's WRONG
//      number (writeValue(computed, unit, stated.dec)): the calculator gets 4.08, the lesson said 4.5, and he says
//      "my calculator check got 4.1 for part c" and writes "Part c corrected: 4.1". The checked value is rounded
//      away. Contract: a computed value is never shown with fewer decimals than it has, up to CAP (4) places.
//      Money stays to the cent ("$1.71", never "$1.7103"); a whole number stays whole ("12", never "12.0"); a
//      count the student wrote whole stays whole (tests/mathcheckTruth3.test.ts: writeValue(421218.3, "units", 0)).
//   2. False alarm. A lesson whose steps cover only some parts (an "explain it again" on part a) but whose answer
//      restates every part ("2.04 s; 20.4 m; 4.08 s") is judged as if the WHOLE answer were part a's: part a is
//      "stated 4.08, computed 2.04", a mismatch, so a redo is asked for and the re-explain is dropped
//      (tests/headlessLesson.test.ts 'explain that again' and 'I still don't get it'). Contract: no part whose
//      stated value equals that part's computed value is a mismatch, and no redo happens. A real mismatch in the
//      covered part (or in a restated one) is still caught.
// The AI is stubbed (no network, no paid calls); the calculator is the real sandbox worker.
import { beforeEach, describe, expect, it, vi } from "vitest";

type ToolReply = { ok: true; data: { code: string; checkable: boolean; parts?: string[]; units?: string[] } } | { ok: false; text: string };
const ai = vi.hoisted(() => ({
  /** The calculator check's AI step (src/main/mathcheck.ts checkMath -> callTool "compute"): the code it writes. */
  compute: (_text: string): ToolReply => ({ ok: false, text: "unset" }),
  computeAsks: [] as string[],
}));

vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return {
    ...real,
    callTool: async (body: { messages?: { content?: unknown }[] }, name: string) => {
      if (name !== "compute") return { ok: false, text: "no network in tests" };
      const c = body.messages?.[0]?.content;
      const text = Array.isArray(c) ? c.map((x: { text?: string }) => x?.text ?? "").join("\n") : String(c ?? "");
      ai.computeAsks.push(text);
      return ai.compute(text);
    },
  };
});

import { checkMath, fixNote, mathNote, type MathVerdict, type PartCheck } from "../src/main/mathcheck";
import { checkLessonMath, checkStreamedMath } from "../src/main/mathFlow";

// ---------- the recorded three-part problem the W5 tests use ----------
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
/** A slip in part C: the calculator gets 4.08, the lesson says 4.5 (one decimal place). */
const SLIP = "Part C: it lands after 4.5 seconds.";
const LESSON_SLIP = { ...LESSON, steps: [...LESSON.steps.slice(0, 4), { say: SLIP, write: "t = 4.5 s", part: "c" }], answer: "2.04 s; 20.4 m; 4.5 s" };
/** tests/headlessLesson.test.ts's AGAIN: "explain it again" on part a. Its steps cover only part a; its answer
 *  (kept from the lesson) restates every part, all right. */
const AGAIN_LINE = "Think of a ball slowing like a car braking to a stop at a red light.";
const AGAIN = { ...LESSON, intro: "Okay, another way.", steps: [{ say: AGAIN_LINE, write: "speed drops 9.8 m/s each second", part: "a" }, { say: "It takes 20 over 9.8 seconds to reach zero.", write: "t = 2.04 s", part: "a" }] };

const code = (c: string, extra: { parts?: string[]; units?: string[] } = {}): ToolReply => ({ ok: true, data: { code: c, checkable: true, ...extra } });
const RIGHT = () => code("return [2.04, 20.4, 4.08];");

/** What src/main/mathFlow.ts gives the calculator for a lesson (lessonText there; not exported). */
const lessonText = (L: { topic: string; steps: { say: string; write: string }[] }) => `${L.topic}. ${L.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
const verdictFor = (L: typeof LESSON) => checkMath(lessonText(L), L.answer, undefined, undefined, L.problem_text, { steps: L.steps });

/** A redo that must not happen, counting its calls. */
const noRedo = () => {
  const calls: string[] = [];
  const fn = async (request: string) => (calls.push(request), { ok: true as const, data: LESSON as never });
  return { calls, fn };
};

/** The number written right after `before` in `line` ("got 4.08 for part c" -> "4.08"). */
const numberAfter = (line: string, before: string) => new RegExp(`${before.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(-?\\$?[\\d,]+(?:\\.\\d+)?%?)`).exec(line)?.[1] ?? null;
const placesOf = (s: string) => /\.(\d+)/.exec(s)?.[1].length ?? 0;
/** How many decimals a value really has, up to `cap` (4.08 -> 2; 20/9.8 -> cap). */
const CAP = 4;
const realPlaces = (x: number, cap = CAP) => {
  for (let d = 0; d < cap; d++) if (Math.abs(x - Math.round(x * 10 ** d) / 10 ** d) < 1e-9 * Math.max(1, Math.abs(x))) return d;
  return cap;
};
/** A hand-made verdict: one wrong part, as checkMath reports it (dec: the places of the lesson's stated number). */
const oneWrong = (p: PartCheck): MathVerdict => ({ status: "mismatch", computed: [p.computed!], given: "", parts: [p], labels: [p.label] });

beforeEach(() => {
  ai.computeAsks.length = 0;
  ai.compute = RIGHT;
});

// ===================================================================================================
// 1. rounding: the checked value is said and written with its own places, not the wrong number's
// ===================================================================================================
describe("#180 follow-up: the calculator's value for a wrong part keeps its own decimals (writeValue took the stated value's places)", () => {
  it("guard: the slip is caught on part c with the calculator's 4.08 (the stated 4.5 has one place)", async () => {
    const v = await verdictFor(LESSON_SLIP);
    expect(v.status).toBe("mismatch");
    const c = v.parts?.find((p) => p.label === "c");
    expect(c).toMatchObject({ ok: false, computed: 4.08, stated: 4.5 });
  }, 30_000);

  it("the Heads up line (mathNote) says 4.08 for part c, not 4.1", async () => {
    const v = await verdictFor(LESSON_SLIP);
    const note = mathNote(v, LESSON_SLIP.answer, lessonText(LESSON_SLIP), LESSON_SLIP.steps)!;
    expect(note.say).toContain("got 4.08 for part c");
    expect(note.say).not.toMatch(/\b4\.1\b/);
    expect(note.write).toContain("got 4.08 for part c");
  }, 30_000);

  it("the fast look's Heads up line (main.ts lookStreamed -> checkStreamedMath, redo still wrong) says 4.08", async () => {
    const c = await checkStreamedMath(LESSON_SLIP as never, "do problem 3 for me", undefined, async () => ({ ok: true as const, data: LESSON_SLIP as never }));
    const note = c.extra.at(-1)!;
    expect(note.say).toMatch(/^Heads up: my calculator check got 4\.08 for part c, which doesn't match\./);
  }, 30_000);

  it("the full look's Heads up step (main.ts lookFull -> checkLessonMath, redo still wrong) says 4.08", async () => {
    const r = await checkLessonMath({ ok: true, data: LESSON_SLIP as never }, "do problem 3 for me", undefined, async () => ({ ok: true as const, data: LESSON_SLIP as never }));
    const note = r.data.steps.at(-1)!;
    expect(note.say).toMatch(/^Heads up: my calculator check got 4\.08 for part c, which doesn't match\./);
  }, 30_000);

  it("the Quick fix notebook line (fixNote) writes 'Part c corrected: 4.08', not 4.1", async () => {
    const v = await verdictFor(LESSON_SLIP);
    const fix = fixNote(v, LESSON.answer);
    expect(fix.write).toBe(`Part c corrected: 4.08 Corrected answer: ${LESSON.answer}`);
  }, 30_000);

  it("the fast look's fix (checkStreamedMath, the redo fixed it) writes 'Part c corrected: 4.08'", async () => {
    const c = await checkStreamedMath(LESSON_SLIP as never, "do problem 3 for me", undefined, async () => ({ ok: true as const, data: LESSON as never }));
    expect(c.extra).toHaveLength(1);
    expect(c.extra[0].write).toBe(`Part c corrected: 4.08 Corrected answer: ${LESSON.answer}`);
  }, 30_000);

  // the contract on the lines themselves, with hand-made verdicts (no AI): stated places never cut the computed value
  const cases: { why: string; computed: number; stated: number; dec: number; unit?: string; want: string }[] = [
    { why: "4.08 against a stated 4.5", computed: 4.08, stated: 4.5, dec: 1, want: "4.08" },
    { why: "20/9.8 (2.0408...) against a stated 2.5: four places, the cap", computed: 20 / 9.8, stated: 2.5, dec: 1, want: "2.0408" },
    { why: "40/9.8 (4.0816...) against a stated 4.5: four places, the cap", computed: 40 / 9.8, stated: 4.5, dec: 1, want: "4.0816" },
    { why: "0.0814 against a stated 0.1", computed: 0.0814, stated: 0.1, dec: 1, want: "0.0814" },
    { why: "123.456 against a stated 130.5", computed: 123.456, stated: 130.5, dec: 1, want: "123.456" },
  ];
  for (const k of cases)
    it(`computed ${k.why}: said and written as ${k.want}`, () => {
      const v = oneWrong({ label: "c", stated: k.stated, computed: k.computed, ok: false, dec: k.dec, ...(k.unit ? { unit: k.unit } : {}) });
      const note = mathNote(v, String(k.stated))!;
      const fix = fixNote(v, "X");
      const said = numberAfter(note.say, "got");
      const written = numberAfter(fix.write, "Part c corrected:");
      expect(said, note.say).toBe(k.want);
      expect(written, fix.write).toBe(k.want);
      // the general rule: never fewer places than the value has (up to CAP), and rounded right
      for (const s of [said!, written!]) {
        expect(placesOf(s)).toBeGreaterThanOrEqual(realPlaces(k.computed));
        expect(Math.abs(Number(s.replace(/[,$%]/g, "")) - k.computed)).toBeLessThanOrEqual(0.5 * 10 ** -Math.min(CAP, placesOf(s)) + 1e-12);
      }
    });

  it("guard: a stated value with MORE places than the computed one adds no padding (4.500 -> 4.08)", () => {
    const v = oneWrong({ label: "c", stated: 4.5, computed: 4.08, ok: false, dec: 3 });
    expect(numberAfter(mathNote(v, "4.500")!.say, "got")).toBe("4.08");
    expect(numberAfter(fixNote(v, "X").write, "Part c corrected:")).toBe("4.08");
  });

  it("guard: money stays to the cent ($1.71, never $1.7103 or $1.7) and whole dollars stay whole ($2,400)", () => {
    const cents = oneWrong({ label: "b", stated: 1.8, computed: 1.7103, ok: false, dec: 1, unit: "$" });
    expect(mathNote(cents, "$1.8")!.say).toContain("got $1.71 for part b");
    expect(fixNote(cents, "X").write).toContain("Part b corrected: $1.71 ");
    const whole = oneWrong({ label: "a", stated: 2450.5, computed: 2400, ok: false, dec: 1, unit: "$" });
    expect(mathNote(whole, "$2,450.5")!.say).toContain("got $2,400 for part a");
    expect(fixNote(whole, "X").write).toContain("Part a corrected: $2,400 ");
  });

  it("guard: a whole number stays whole (12, never 12.0; 421,218 with commas)", () => {
    const twelve = oneWrong({ label: "a", stated: 12.5, computed: 12, ok: false, dec: 1 });
    expect(mathNote(twelve, "12.5")!.say).toContain("got 12 for part a");
    expect(fixNote(twelve, "X").write).toContain("Part a corrected: 12 ");
    const big = oneWrong({ label: "a", stated: 421219.5, computed: 421218, ok: false, dec: 1, unit: "units" });
    expect(fixNote(big, "X").write).toContain("Part a corrected: 421,218 ");
  });
});

// ===================================================================================================
// 2. false alarm: steps for some parts, an answer that restates every part
// ===================================================================================================
describe("#180 follow-up: a lesson whose steps cover only some parts, with an answer restating every part, is not a mismatch where the values agree", () => {
  it("AGAIN's shape (steps for part a only; answer '2.04 s; 20.4 m; 4.08 s', all right): no mismatch on any part", async () => {
    const v = await verdictFor(AGAIN);
    expect(v.status, `parts: ${JSON.stringify(v.parts)}`).not.toBe("mismatch");
    expect((v.parts ?? []).filter((p) => p.ok === false), "a part whose stated value equals its computed value is never wrong").toEqual([]);
    const a = v.parts?.find((p) => p.label === "a");
    if (a) expect(a.stated === null || Math.abs(a.stated - 2.04) < 1e-9, `part a is stated as ${a.stated}, but the lesson and the answer both say 2.04`).toBe(true);
  }, 30_000);

  it("AGAIN's shape: mathNote gives no 'doesn't match' line", async () => {
    const v = await verdictFor(AGAIN);
    const note = mathNote(v, AGAIN.answer, lessonText(AGAIN), AGAIN.steps);
    expect(note?.say ?? "").not.toMatch(/doesn't match|Heads up/i);
  }, 30_000);

  it("AGAIN's shape through the full look (checkLessonMath, the road 'explain it again' takes): no redo, the re-explain stays", async () => {
    const redo = noRedo();
    const r = await checkLessonMath({ ok: true, data: AGAIN as never }, "explain that again", undefined, redo.fn);
    expect(redo.calls, "a right re-explain must not be re-done with a 'calculator check' request").toEqual([]);
    expect(r.data.steps.map((s) => s.say)).toContain(AGAIN_LINE);
    expect(r.data.steps.map((s) => s.say).join(" ")).not.toMatch(/doesn't match|Heads up/i);
  }, 30_000);

  it("AGAIN's shape through the fast look (checkStreamedMath): no redo, no fix or Heads up line", async () => {
    const redo = noRedo();
    const c = await checkStreamedMath(AGAIN as never, "teach me problem 3", undefined, redo.fn);
    expect(redo.calls).toEqual([]);
    expect(c.extra.map((s) => s.say).join(" ")).not.toMatch(/doesn't match|Heads up|Quick fix/i);
  }, 30_000);

  it("guard: a real slip in the covered part (steps and answer say 2.5 for part a) is still caught on part a, and re-done", async () => {
    const slipLine = "It takes 20 over 9.8, about 2.5 seconds, to reach zero.";
    const SLIP_A = { ...AGAIN, steps: [AGAIN.steps[0], { say: slipLine, write: "t = 2.5 s", part: "a" }], answer: "2.5 s; 20.4 m; 4.08 s" };
    const v = await verdictFor(SLIP_A);
    expect(v.status).toBe("mismatch");
    expect(v.parts?.find((p) => p.label === "a")).toMatchObject({ ok: false, computed: 2.04 });
    expect((v.parts ?? []).filter((p) => p.ok === false).map((p) => p.label)).toEqual(["a"]);
    const redo = noRedo();
    await checkLessonMath({ ok: true, data: SLIP_A as never }, "explain that again", undefined, redo.fn);
    expect(redo.calls).toHaveLength(1);
    expect(redo.calls[0]).toMatch(/part a: 2\.04/);
  }, 30_000);

  it("guard: a slip only in the covered part's steps (answer restates the right 2.04) is still caught on part a", async () => {
    const SLIP_STEPS = { ...AGAIN, steps: [AGAIN.steps[0], { say: "It takes 20 over 9.8, about 2.5 seconds, to reach zero.", write: "t = 2.5 s", part: "a" }] };
    const v = await verdictFor(SLIP_STEPS);
    expect(v.status).toBe("mismatch");
    expect(v.parts?.find((p) => p.label === "a")).toMatchObject({ ok: false, computed: 2.04, stated: 2.5 });
  }, 30_000);

  it("a wrong value restated for a part the steps don't cover (part c: 4.5) is caught on part c, and part a is not blamed", async () => {
    const WRONG_C = { ...AGAIN, answer: "2.04 s; 20.4 m; 4.5 s" };
    const v = await verdictFor(WRONG_C);
    expect(v.status).toBe("mismatch");
    const wrong = (v.parts ?? []).filter((p) => p.ok === false);
    expect(wrong.map((p) => p.label), `parts: ${JSON.stringify(v.parts)}`).toEqual(["c"]);
    expect(wrong[0]).toMatchObject({ computed: 4.08, stated: 4.5 });
  }, 30_000);
});
