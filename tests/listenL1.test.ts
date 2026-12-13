// L1 (Dec 12, Jake: "I want Milo to be accurate and more private"): Milo must catch the student's no-name reply
// that comes right after he talks. Day 1 (job 1a, F2) proved four ways that reply is dropped in silence:
//   a) ears.ts mute() restamps "he just finished" while the student's reply line is still open, so the line no
//      longer counts as "began after him" and is dropped as no_wake_word;
//   b) lines of his own voice (that the app throws away as echo) use up the two no-name replies, so the student's
//      real reply after them is dropped;
//   c) App.tsx drops a real reply begun under 1.5 s after he stopped when it repeats a few of his words;
//   d) tests/lessonListen.test.ts:192 hides (b) behind an `if` that never runs.
// Real Ears, fake sound, a fake clock; the on-Mac check is a stand-in that answers what whisper would.
// Every test here runs the code; none reads source text. Negative cases keep the protections: his own voice is
// still dropped, two real no-name replies is still the most, and a line from outside the window still needs "Milo".
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears, type WakeResult } from "../src/renderer/ears";
import * as echo from "../src/renderer/echo";
import { isEchoOfAny } from "../src/renderer/echo";
import { decideOnMac, isStop, type LessonState } from "../src/main/lessonDecider";
import type { LessonPlan } from "../src/main/lessonParts";

// ---- the mic, frame by frame, on a clock that moves with the audio (a frame is 64 ms) ----------------------------
const FRAME = 1024;
const FRAME_MS = (FRAME / 16000) * 1000;
let clock = 1_800_000_000_000;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    clock += FRAME_MS;
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
type Ctx = { lesson: boolean; waiting: boolean; barged?: boolean; about?: string } | null | undefined;
type How = { over: boolean; sinceHim: number; hisVoice?: boolean } | undefined;

function setup(o: { check: (ctx: Ctx) => Promise<WakeResult> | WakeResult; onLine?: (e: Ears, text: string, how: How) => void }) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { barge: 0, utts: 0, how: [] as How[], lines: [] as string[], cmds: [] as string[], dropped: [] as string[], debug: [] as string[], asked: [] as Ctx[] };
  e.onBargeIn = () => void got.barge++;
  e.onUtterance = () => void got.utts++;
  e.onLessonLine = (t, how) => {
    got.lines.push(t);
    got.how.push(how);
    o.onLine?.(e, t, how);
  };
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.onDropped = (d) => void got.dropped.push(d.why);
  e.onDebug = (ev) => void got.debug.push(ev);
  e.commands = () => ({ lesson: true, waiting: false });
  e.lessonAbout = () => "proportion confidence interval sample margin of error";
  (e as unknown as { userLevel: number }).userLevel = 0.14; // (this Mac knows how loud the student usually is)
  e.wakeCheck = async (_w, ctx) => {
    got.asked.push(ctx);
    return o.check(ctx);
  };
  return { e, got };
}
/** Milo starts a line (his own loudness is measured over the first frames). */
const miloTalks = (e: Ears) => {
  e.mute(true);
  e.started();
  feed(e, 14, quiet);
};
/** He finished a line: "right after he spoke" starts now. */
const afterHisLine = (e: Ears) => {
  miloTalks(e);
  e.mute(false);
};
/** A line said and finished: `n` frames of voice, then quiet until the mic ends the line. */
const say = async (e: Ears, n = 18) => {
  feed(e, n, voice);
  feed(e, 40, quiet);
  await flush();
};
/** What whisper reads of the whole line when the Mac asks "is this for him and about the lesson?". */
const said = (text: string) => (ctx: Ctx): WakeResult => (ctx?.barged ? `said:${text}` : "no");
/** The same, a different line each time it is asked. */
const saidInTurn = (...texts: string[]) => {
  let i = 0;
  return (ctx: Ctx): WakeResult => (ctx?.barged ? `said:${texts[Math.min(i++, texts.length - 1)]}` : "no");
};
/** The app's side, as App.tsx does it: a no-name lesson line that it throws away as Milo's own echo is reported
 *  back to the mic in the same tick (L1-b contract: `Ears.echoed()`), so that line never uses up a reply.
 *  (A fix must give Ears this method and App.tsx must call it where it drops the line as `ignored_own_echo`.) */
const appDropsEcho = (his: string[]) => (e: Ears, text: string, how: How) => {
  const over = how ? how.over || !!how.hisVoice : true;
  const echoPossible = over || (how?.sinceHim ?? 0) < 1500;
  if (echoPossible && isEchoOfAny(text, his)) (e as unknown as { echoed?: () => void }).echoed?.();
};

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});

describe("L1-a: his next line starting and ending while the student's reply is still open (ears.ts mute() restamp)", () => {
  it("the student's reply, begun in the gap after his line, is still caught when he says a short line over it", async () => {
    const { e, got } = setup({ check: said("do part b for me") });
    afterHisLine(e); // "Ready for part B?" ends
    feed(e, 15, quiet); // about a second passes
    feed(e, 6, voice); // the student begins "do part b for me"
    e.mute(true); // his next short line starts while that reply line is open (mute returns early)
    feed(e, 6, voice);
    e.mute(false); // his short line ends before the student does: today this restamps "he just finished"
    feed(e, 6, voice);
    feed(e, 40, quiet);
    await flush();
    // today: [] and dropped no_wake_word (the line now "began before he finished")
    expect(got.dropped).not.toContain("no_wake_word");
    expect(got.lines).toEqual(["do part b for me"]);
    // it is a reply (not said over him), it began after his earlier line, and the app is told his voice may be in
    // it, so the app still checks it for his own words
    expect(got.how[0]).toMatchObject({ over: false, hisVoice: true });
    expect(got.how[0]!.sinceHim).toBeGreaterThanOrEqual(0);
    expect(got.how[0]!.sinceHim).toBeLessThan(20_000);
    // nothing of it went anywhere but this Mac's lesson
    expect(got.utts).toBe(0);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("the same, when his line in the middle is a long one (the reply began inside the window; it still counts)", async () => {
    const { e, got } = setup({ check: said("why do we divide by n") });
    afterHisLine(e);
    feed(e, 30, quiet); // two seconds
    feed(e, 6, voice); // the student begins a question
    e.mute(true);
    feed(e, 20, voice);
    e.mute(false);
    feed(e, 4, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.lines).toEqual(["why do we divide by n"]);
    expect(got.how[0]).toMatchObject({ over: false, hisVoice: true });
  });
  it("negative: a line that began outside the reply window is not let in just because he spoke during it", async () => {
    const { e, got } = setup({ check: said("do part b for me") });
    afterHisLine(e);
    clock += 25_000; // 25 s of quiet: the window after his line is over
    feed(e, 5, quiet);
    feed(e, 6, voice); // room talk begins
    e.mute(true); // he says a short line while it is open
    feed(e, 6, voice);
    e.mute(false);
    feed(e, 6, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.lines).toEqual([]);
    expect(got.asked.every((c) => !c?.barged)).toBe(true); // (never even read as a reply)
    expect(cloud.audio).not.toHaveBeenCalled();
  });
});

describe("L1-b: lines the app judged his own echo never use up the two no-name replies", () => {
  const HIS = ["Part b. Plug in p-bar, one minus p-bar, and one forty-two.", "Ready for part B?"];
  it("two lines of his own voice (thrown away as echo), then the student's real reply two seconds after he stops: caught", async () => {
    const { e, got } = setup({ check: saidInTurn("plug in p-bar one minus p-bar", "ready for part b", "do part b for me"), onLine: appDropsEcho(HIS) });
    afterHisLine(e);
    feed(e, 30, quiet);
    // a mumble opens a line, and he starts talking while it is open: that line, and the next, are only his voice
    feed(e, 10, voice);
    e.mute(true);
    feed(e, 10, voice);
    feed(e, 40, quiet);
    await flush();
    await say(e);
    expect(got.lines).toEqual(["plug in p-bar one minus p-bar", "ready for part b"]);
    for (const h of got.how) expect(h?.hisVoice).toBe(true);
    e.mute(false); // he finishes "Ready for part B?"
    feed(e, 30, quiet); // two seconds
    await say(e); // the student: "do part b for me"
    // today: dropped (the two echo lines used up the allowance)
    expect(got.lines).toEqual(["plug in p-bar one minus p-bar", "ready for part b", "do part b for me"]);
    expect(got.how[2]).toMatchObject({ over: false, hisVoice: false });
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("negative: two REAL no-name replies are still the most; a third with no name is dropped (nothing more leaves the Mac)", async () => {
    const { e, got } = setup({ check: saidInTurn("why do we divide", "do part b for me", "what is p-bar"), onLine: appDropsEcho(HIS) });
    afterHisLine(e);
    feed(e, 30, quiet);
    await say(e);
    feed(e, 15, quiet);
    await say(e);
    feed(e, 15, quiet);
    await say(e);
    expect(got.lines).toEqual(["why do we divide", "do part b for me"]);
  });
  it("negative: a real reply that had his voice in it (not echo) still counts as one of the two", async () => {
    // (the student's reply with his next line over it is the student's: it went on to the lesson, so it counts)
    const { e, got } = setup({ check: saidInTurn("do part b for me", "why do we divide", "what is p-bar"), onLine: appDropsEcho(HIS) });
    afterHisLine(e);
    feed(e, 30, quiet);
    feed(e, 10, voice); // the student starts a reply two seconds after he stopped
    e.mute(true); // he starts his next line while it is open
    feed(e, 10, voice);
    feed(e, 40, quiet); // the reply ends while he is still talking
    await flush();
    e.mute(false); // he finishes
    feed(e, 15, quiet);
    await say(e);
    feed(e, 15, quiet);
    await say(e);
    // first reply: has his voice in it but is not his words, so it went on and counts; second: counts; third: over
    expect(got.how[0]?.hisVoice).toBe(true);
    expect(got.lines).toEqual(["do part b for me", "why do we divide"]);
  });
});

describe("L1-d: the unconditional version of lessonListen.test.ts 'third review: he keeps talking after that line ends'", () => {
  it("after the lines that were only his voice, the student's real reply ARRIVES, and is not marked as his voice", async () => {
    const HIS = ["So we divide 81 by 142.", "That gives p-bar, about 0.57."];
    const { e, got } = setup({ check: said("so we divide 81 by 142"), onLine: appDropsEcho(HIS) });
    afterHisLine(e);
    feed(e, 30, quiet);
    feed(e, 10, voice); // a mumble opens a line
    e.mute(true); // he starts a long line: muting does nothing while a line is open
    feed(e, 10, voice);
    feed(e, 40, quiet); // his first pause ends that line
    await flush();
    await say(e); // he is still talking: this line is only his voice
    expect(got.how.length).toBeGreaterThanOrEqual(1);
    for (const h of got.how) expect(h?.hisVoice).toBe(true);
    const n = got.how.length;
    e.mute(false); // he finishes
    feed(e, 30, quiet);
    await say(e); // the student's real reply
    // (the original asserts this only `if (got.how.length > n)`, which is never true today)
    expect(got.how.length).toBe(n + 1);
    expect(got.how[n]?.hisVoice).toBe(false);
  });
});

// ---- L1-c: the app's echo rule for a no-name lesson line ------------------------------------------------------
// The decision lives inside App.tsx's lessonLineIn today. The fix must move it into a pure function exported from
// src/renderer/echo.ts, `lessonLineEcho(text, his, heard, st)` (true = throw the line away as his own echo), and
// App.tsx must call it there. Until that export exists these tests run TODAY's rule (the App's own two lines,
// built from the same real pieces) so they fail for the real reason: a short real reply that repeats a phrase of
// his is dropped.
type LessonLineEcho = (text: string, his: string[], heard: How, st: LessonState) => boolean;
const todaysAppRule: LessonLineEcho = (text, his, heard, st) => {
  const over = heard ? heard.over || !!heard.hisVoice : true;
  const stopWord = isStop(text);
  const echoPossible = over ? !stopWord : (heard?.sinceHim ?? 0) < 1500 && !stopWord && !decideOnMac(text, st);
  return echoPossible && isEchoOfAny(text, his);
};
const exported = (echo as unknown as { lessonLineEcho?: LessonLineEcho }).lessonLineEcho;
const lessonLineEcho: LessonLineEcho = exported ?? todaysAppRule;

const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const ST = (waiting: boolean): LessonState => ({ plan, cur: 1, waiting, canResume: false });
/** A reply that began 0.6 s after he stopped, said in the gap (not over him, none of his voice in the line). */
const FAST: How = { over: false, sinceHim: 600, hisVoice: false };
// his last lines (the app keeps his last five)
const HIS = {
  choosePart: ["Part a is done.", "Do you want to do part b or part c next?"],
  yesNo: ["Okay, part b.", "Should we find the margin of error first?"],
  either: ["Part b has two pieces.", "Which do we find first, the margin of error or the interval?"],
  levelDigits: ["Part b asks for an interval.", "What confidence level does it ask for, 90 or 95 percent?"],
  levelWords: ["Part b asks for an interval.", "What confidence level does it ask for, ninety or ninety five percent?"],
  depreciation: ["Part b. Depreciation is cost minus salvage, divided by the useful life.", "Ready for part C?"],
  margin: ["Part b. Determine the margin of error and provide a 95 percent confidence interval.", "Ready for part C?"],
};

describe("L1-c: a fast real reply that repeats a phrase of his is the student's (App.tsx ~5369)", () => {
  it("the rule is a pure function in echo.ts that App.tsx uses (lessonLineEcho)", () => {
    expect(typeof exported, "export lessonLineEcho(text, his, heard, st) from src/renderer/echo.ts and call it in lessonLineIn").toBe("function");
  });
  const accepted: [string, keyof typeof HIS, string][] = [
    ["yes, the margin of error", "yesNo", "answers his yes/no question"],
    ["yeah the margin of error", "yesNo", "answers his yes/no question"],
    ["the margin of error", "either", "picks one of the two he offered"],
    ["the margin of error first", "either", "picks one of the two he offered"],
    ["95 percent", "levelDigits", "answers his question"],
    ["ninety five percent", "levelWords", "answers his question"],
    ["part b", "choosePart", "a control and an answer (accepted today too)"],
  ];
  for (const w of [false, true])
    for (const [text, his, why] of accepted)
      it(`"${text}" 0.6 s after "${HIS[his].at(-1)}" is kept (${why})${w ? " [he is waiting]" : ""}`, () => {
        expect(lessonLineEcho(text, HIS[his], FAST, ST(w))).toBe(false);
      });
  it("Day-1 replies that react to his words with a word of their own in front are kept", () => {
    for (const text of ["wait cost minus salvage", "so it's cost minus salvage"]) expect(lessonLineEcho(text, HIS.depreciation, FAST, ST(false)), text).toBe(false);
  });

  // ---- negative: his own voice coming back is still thrown away (it must never move the lesson) ----
  const echoes: [string, keyof typeof HIS, string][] = [
    ["Ready for part C?", "depreciation", "his whole last sentence"],
    ["ready for part c", "margin", "his whole last sentence"],
    ["do you want to do part b or part c next", "choosePart", "his whole question"],
    ["should we find the margin of error first", "yesNo", "his whole question"],
    ["what confidence level does it ask for", "levelDigits", "a long verbatim stretch of his question"],
    ["determine the margin of error and provide a 95 percent", "margin", "a long verbatim stretch"],
    ["the margin of error and provide a 95", "margin", "a long verbatim stretch"],
    ["cost minus salvage divided by the useful life", "depreciation", "a long verbatim tail"],
    ["depreciation is cost minus salvage divided by the useful life", "depreciation", "nearly all of his line"],
    ["divided by the useful life", "depreciation", "a five-word verbatim tail of his line"],
  ];
  for (const w of [false, true])
    for (const [text, his, why] of echoes)
      it(`still dropped: "${text}" (${why})${w ? " [he is waiting]" : ""}`, () => {
        expect(lessonLineEcho(text, HIS[his], FAST, ST(w))).toBe(true);
      });
  it("still dropped: his own words in a line said over him, or in a line he spoke during", () => {
    expect(lessonLineEcho("determine the margin of error", HIS.margin, { over: true, sinceHim: 0 }, ST(false))).toBe(true);
    expect(lessonLineEcho("Ready for part C?", HIS.margin, { over: false, sinceHim: 600, hisVoice: true }, ST(true))).toBe(true);
    expect(lessonLineEcho("the margin of error and provide a 95", HIS.margin, { over: false, sinceHim: 400, hisVoice: true }, ST(false))).toBe(true);
    expect(lessonLineEcho("plug in p-bar one minus p-bar", ["Plug in p-bar, one minus p-bar, and one forty-two."], undefined, ST(false))).toBe(true);
  });
  it("unchanged: a plain 'stop' is always theirs, and a reply 3 s after he stopped is the student's", () => {
    expect(lessonLineEcho("stop", ["Stop and look at the sample size."], { over: true, sinceHim: 0 }, ST(false))).toBe(false);
    expect(lessonLineEcho("ready for part c", HIS.margin, { over: false, sinceHim: 3000, hisVoice: false }, ST(true))).toBe(false);
  });
});
