// L1/L2 round 2 (PR #178 review of eec150e, "Do not merge"). Four holes, each a test here that runs the code:
//   B1. A reply begun under 1.5 s after he stopped that is only a PIECE of one of his own recent lines (his own voice
//       coming back), with or without a filler in front ("um", "uh") or a lead word that is itself part of his line
//       ("so", "and", "the", "is", "right", "no", "but"), now goes on to the router (on main it was dropped as
//       ignored_own_echo). lessonLineEcho keeps it when his LAST line ends in "?" (whatever line the piece came
//       from) or when its first word is in OWN_LEAD.
//   B2. The L1-c "kept" tests call lessonLineEcho directly: they prove nothing about the app. Here every echo case
//       goes the whole way: the real on-Mac gate (checkWake with a fake whisper), then the app's lesson-line rule in
//       App.tsx lessonLineIn's exact order (lessonLineEcho, then decideOnMac on the line or on "yes" when
//       affirmsHisQuestion, then the router), and the real Ears in front for the reviewer's inputs.
//   S1. affirmsHisQuestion turns "okay so what's the next step" after his "What's the next step?" into "yes" while
//       he waits. It must apply only to his ready line ("Ready for part C?").
//   S2. The live-words road with no name (App.tsx ~6093: isStop, then lessonParts.controlLine(text, waiting))
//       ignores the L2 side-talk rule: "back up" / "again" / "what was that" said to a roommate move the lesson.
// Guards (must keep passing): a real question that shares a few of his words is the student's and goes on; "stop"
// always stops; lesson controls still move; a fast answer to his question is still kept.
// None of it reads source text.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears } from "../src/renderer/ears";
import { affirmsHisQuestion, lessonLineEcho } from "../src/renderer/echo";
import { checkWake, type CommandCtx } from "../src/main/wakeGate";
import { decideOnMac, isStop, type LessonState } from "../src/main/lessonDecider";
import { controlLine, type LessonPlan } from "../src/main/lessonParts";
import type { LocalEars } from "../src/main/whisper";

type Heard = { over: boolean; sinceHim: number; hisVoice?: boolean } | undefined;
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const ST = (waiting: boolean): LessonState => ({ plan, cur: 1, waiting, canResume: false });
/** A reply begun 0.6 s after he stopped, said in the gap (not over him, none of his voice in the line). */
const FAST: Heard = { over: false, sinceHim: 600, hisVoice: false };

// ---- the app's side, in App.tsx lessonLineIn's exact order (how === "barge": every no-name line from the Mac) ----
type Outcome = "echo" | "route" | `mac:${string}`;
/** What lessonLineIn does with a no-name lesson line: "echo" = thrown away as his own voice (ignored_own_echo);
 *  "mac:..." = decided on this Mac (decideOnMac, on "yes" when affirmsHisQuestion); "route" = sent to the router. */
function appLessonLine(text: string, his: string[], heard: Heard, st: LessonState): Outcome {
  if (lessonLineEcho(text, his, heard, st)) return "echo";
  const d = decideOnMac(affirmsHisQuestion(text, his, st) ? "yes" : text, st);
  return d ? `mac:${JSON.stringify(d)}` : "route";
}

// ---- the whole on-Mac gate: checkWake with a fake whisper that writes the given words ----------------------------
const tmp = mkdtempSync(path.join(os.tmpdir(), "milo-l1r2-"));
const whisperWrites = (text: string): LocalEars => ({ ready: () => true, prepare: () => {}, run: async () => text });
const WAV = Buffer.alloc(44 + 32000);
/** The lesson's own words as the app hands them to the gate (its topic and the problem's printed text). */
const ABOUT = "Confidence intervals for a proportion. 38. In a survey of 142 students, 81 said they study at night. a) Find the sample proportion. b) Determine the margin of error and provide a 95 percent confidence interval. c) Interpret the interval.";
type Whole = "gate:no" | `gate:${string}` | Outcome;
/** A line begun right after his line, the whole way: gate -> (said:) app rule. A line the gate does not hand on
 *  as `said:` never reaches lessonLineIn (gate:no is dropped there; gate:cmd:* is a control). */
async function wholePath(text: string, his: string[], waiting: boolean, heard: Heard = FAST): Promise<Whole> {
  const ctx: CommandCtx = { lesson: true, waiting, barged: true, about: ABOUT };
  const r = await checkWake(WAV, { local: whisperWrites(text), tmpDir: tmp }, ctx);
  if (typeof r === "string" && r.startsWith("said:")) return appLessonLine(r.slice(5), his, heard, ST(waiting));
  return r === "no" ? "gate:no" : `gate:${r}`;
}
/** Dropped: never sent to the router and never moved the lesson. */
const DROPPED = new Set<string>(["gate:no", "echo"]);

// ---- B1: the reviewer's inputs --------------------------------------------------------------------------------
const B1: { text: string; his: string[]; from: string }[] = [
  { text: "part c next", his: ["Part a is done.", "Do you want to do part b or part c next?"], from: "the tail of his last line" },
  { text: "how did we get", his: ["How did we get that number? We divided 81 by 142.", "What's the next step?"], from: "the start of an earlier line" },
  { text: "um what's the next step", his: ["So what's the next step after the standard error?", "Does that make sense so far?"], from: "an earlier line, whisper filler in front" },
  { text: "what's the next step", his: ["So what's the next step after the standard error?", "Does that make sense so far?"], from: "an earlier line" },
  { text: "part a for", his: ["Let's go back to part A for a second.", "Okay so what's the next step?"], from: "an earlier line" },
  { text: "part a for a", his: ["Let's go back to part A for a second.", "Okay so what's the next step?"], from: "an earlier line" },
];

describe("B1 + B2: the reviewer's echo fragments, the whole way (gate -> lessonLineIn rule): never reach the router", () => {
  for (const waiting of [false, true])
    for (const { text, his, from } of B1)
      it(`"${text}" 0.6 s after "${his.at(-1)}" (${from}) is dropped as his echo${waiting ? " [he is waiting]" : ""}`, async () => {
        // today: "route" (the fragment goes to the router / cloud as the student's line)
        expect(await wholePath(text, his, waiting)).toSatisfy((o: string) => DROPPED.has(o));
      });
});

// ---- the real Ears in front: the same inputs, heard by the mic, then the gate, then the app ------------------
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
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
/** Real Ears with the real gate behind it; each no-name lesson line goes through the app's rule as App.tsx does. */
function micToApp(heardText: string, his: string[], waiting: boolean) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { how: [] as Heard[], outcomes: [] as Outcome[], cmds: [] as string[], utts: 0 };
  e.onUtterance = () => void got.utts++;
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.onLessonLine = (t, how) => {
    got.how.push(how);
    const o = appLessonLine(t, his, how, ST(waiting));
    got.outcomes.push(o);
    if (o === "echo") e.echoed(); // (as App.tsx does in the same tick)
  };
  e.commands = () => ({ lesson: true, waiting });
  e.lessonAbout = () => ABOUT;
  (e as unknown as { userLevel: number }).userLevel = 0.14;
  e.wakeCheck = (w, ctx) => checkWake(Buffer.from(w), { local: whisperWrites(heardText), tmpDir: tmp }, ctx);
  return { e, got };
}

describe("B1 + B2, with the real mic in front (Ears -> checkWake -> lessonLineIn rule)", () => {
  for (const { text, his } of B1)
    it(`"${text}" heard half a second after "${his.at(-1)}" ends: thrown away as his echo, nothing to the router`, async () => {
      const { e, got } = micToApp(text, his, false);
      e.mute(true);
      e.started();
      feed(e, 14, quiet);
      e.mute(false); // his line ends
      feed(e, 6, quiet); // under half a second
      feed(e, 8, voice); // the piece of his line comes back
      feed(e, 40, quiet);
      await flush();
      await new Promise((r) => setTimeout(r, 20));
      await flush();
      expect(got.how.length).toBe(1); // (it reached the app as a no-name reply, as the reviewer saw)
      expect(got.how[0]).toMatchObject({ over: false, hisVoice: false });
      expect(got.how[0]!.sinceHim).toBeLessThan(1500);
      expect(got.outcomes).toEqual(["echo"]); // today: ["route"]
      expect(got.cmds).toEqual([]);
      expect(got.utts).toBe(0);
      expect(cloud.audio).not.toHaveBeenCalled();
    });
});

// ---- B1: more pieces of his own recent lines (fragments he really says, as whisper writes them back) -----------
// His last five lines in three typical part-b stretches. In QUESTION_LAST and ASKS_LAST his last line is a question
// (most of his turns end in one); in STATEMENT_LAST it is not. Every piece is words of ONE of his lines, in order
// and unbroken; a lead word ("so", "and", "no", "but", "i", "it's", "the") is his own word, part of that run; "um" /
// "uh" are whisper's filler in front. (Pieces the gate already drops are still checked against the app's rule below.)
const QUESTION_LAST = [
  "So how do we get the standard error? We take the square root of p-bar times one minus p-bar over n.",
  "Why do we divide 81 by 142? That gives us p-bar.",
  "What does p-bar stand for? It's the sample proportion.",
  "And where did 142 come from? It's the sample size.",
  "Is that the final answer?",
];
const STATEMENT_LAST = [
  "So how did we get that number? We divided 81 by 142.",
  "Why did we do that? Because we need the proportion.",
  "Is that the final answer? Not yet.",
  "But how do we get the interval? We add and subtract the margin.",
  "I will write the margin of error next to the interval.",
];
const ASKS_LAST = [
  "And how did we get 0.57? We divided.",
  "Right, what is the next step? We find the standard error.",
  "No, part c next. Part b first.",
  "Okay, let us go back to part a for a moment.",
  "Does that make sense?",
];
const FRAGMENTS: [string, string[], string][] = [
  ["how do we get", QUESTION_LAST, "the middle of an earlier line"],
  ["uh how do we get", QUESTION_LAST, "filler in front"],
  ["so how do we get", QUESTION_LAST, "'so' is his own first word"],
  ["um so how do we get", QUESTION_LAST, "filler, then his own 'so'"],
  ["So, how do we get?", QUESTION_LAST, "his own 'so', whisper's punctuation"],
  ["what does p-bar", QUESTION_LAST, "the start of an earlier line"],
  ["um what does p-bar", QUESTION_LAST, "filler in front"],
  ["What does p-bar?", QUESTION_LAST, "as whisper writes it"],
  ["and where did 142", QUESTION_LAST, "'and' is his own first word"],
  ["where did 142", QUESTION_LAST, "three words of an earlier line"],
  ["where did 142 come", QUESTION_LAST, "the middle of an earlier line"],
  ["uh where did 142 come", QUESTION_LAST, "filler in front"],
  ["where did 142 come from", QUESTION_LAST, "a whole question of his, cut from its line"],
  ["Is that the final answer?", QUESTION_LAST, "his whole last line"],
  ["it's the sample proportion", QUESTION_LAST, "'it's' is his own first word"],
  ["the standard error we take", QUESTION_LAST, "'the' is his own word"],
  ["um how did we get", STATEMENT_LAST, "filler in front"],
  ["Um, how did we get?", STATEMENT_LAST, "filler in front, whisper's punctuation"],
  ["how did we get", STATEMENT_LAST, "the middle of an earlier line"],
  ["why did we do that", STATEMENT_LAST, "a whole question of his"],
  ["um why did we do", STATEMENT_LAST, "filler in front"],
  ["so how did we get that", STATEMENT_LAST, "'so' is his own first word"],
  ["but how do we get", STATEMENT_LAST, "'but' is his own first word"],
  ["is that the final answer", STATEMENT_LAST, "a whole question of his"],
  ["i will write the margin", STATEMENT_LAST, "'i' is his own first word (his last line)"],
  ["the margin of error next", STATEMENT_LAST, "his last line (not a question)"],
  ["how did we get", ASKS_LAST, "the middle of an earlier line"],
  ["uh how did we get", ASKS_LAST, "filler in front"],
  ["um, how did we get?", ASKS_LAST, "filler in front, whisper's punctuation"],
  ["and how did we get", ASKS_LAST, "'and' is his own first word"],
  ["part c next", ASKS_LAST, "a piece of an earlier line"],
  ["no part c next", ASKS_LAST, "'no' is his own first word"],
  ["what is the next step", ASKS_LAST, "a whole question of his, cut from its line"],
  ["um what is the next step", ASKS_LAST, "filler in front"],
  ["back to part a for", ASKS_LAST, "a piece of an earlier line"],
];
const lastKind = (his: string[]) => (his === STATEMENT_LAST ? "not a question" : "a question");

describe("B1: pieces of his own recent lines, said back 0.6 s after he stops, never reach the router (whole way)", () => {
  for (const [text, his, why] of FRAGMENTS)
    it(`"${text}" (${why}; his last line ${lastKind(his)})`, async () => {
      expect(await wholePath(text, his, false)).toSatisfy((o: string) => DROPPED.has(o));
    });
  it("the same pieces, judged by the app's rule alone (as lessonLineIn calls it): his echo", () => {
    // (for a piece the gate already drops, the app's own rule must agree: it is his voice, whatever the gate does)
    const kept = FRAGMENTS.filter(([text, his]) => !lessonLineEcho(text, his, FAST, ST(false))).map(([text]) => text);
    expect(kept).toEqual([]);
  });
});

// ---- guards: must stay passing --------------------------------------------------------------------------------
describe("guards: the student's own fast lines still go where they went", () => {
  it("a real question sharing a few of his words goes on to the router (the student's)", async () => {
    const cases: [string, string[]][] = [
      ["why do we divide 81 by 142", ["How did we get that number? We divided 81 by 142.", "What's the next step?"]],
      ["wait where did 81 come from", QUESTION_LAST],
      ["how did you get 142", QUESTION_LAST],
      ["why 142", QUESTION_LAST],
      ["how did you get that number", STATEMENT_LAST],
      ["why did you divide 81 by 142", STATEMENT_LAST],
      ["how did you get that", ASKS_LAST],
    ];
    for (const waiting of [false, true]) for (const [text, his] of cases) expect(await wholePath(text, his, waiting), text).toBe("route");
  });
  it("'stop' always stops (with or without waiting, even when it is a word of his line)", async () => {
    for (const waiting of [false, true]) for (const t of ["stop", "Stop.", "hold on"]) expect(await wholePath(t, ["Stop and look at the sample size.", "Is that the final answer?"], waiting), t).toBe("gate:cmd:stop");
    expect(appLessonLine("stop", ["Stop and look at the sample size."], FAST, ST(false))).toBe(`mac:${JSON.stringify({ do: "stop" })}`);
  });
  it("lesson controls still move the lesson", async () => {
    for (const waiting of [false, true]) {
      expect(await wholePath("go to part c", QUESTION_LAST, waiting)).toBe("gate:cmd:part:C");
      expect(await wholePath("next part", QUESTION_LAST, waiting)).toBe("gate:cmd:next");
    }
  });
  it("a fast answer to his question is still kept (the answer window, not his echo)", () => {
    expect(appLessonLine("yes, the margin of error", ["Okay, part b.", "Should we find the margin of error first?"], FAST, ST(false))).not.toBe("echo");
    expect(appLessonLine("the margin of error first", ["Part b has two pieces.", "Which do we find first, the margin of error or the interval?"], FAST, ST(false))).not.toBe("echo");
    expect(appLessonLine("95 percent", ["Part b asks for an interval.", "What confidence level does it ask for, 90 or 95 percent?"], FAST, ST(false))).not.toBe("echo");
    expect(appLessonLine("wait cost minus salvage", ["Part b. Depreciation is cost minus salvage, divided by the useful life.", "Ready for part C?"], FAST, ST(false))).not.toBe("echo");
  });
});

// ---- S1: a yes said back with his words is only for his ready line ---------------------------------------------
describe("S1: affirmsHisQuestion applies only to his ready line ('Ready for part C?')", () => {
  const YES = decideOnMac("yes", ST(true));
  it("while he waits, 'okay so what's the next step' after his 'What's the next step?' is not a yes", () => {
    for (const t of ["okay so what's the next step", "ok what's the next step", "Okay, so what's the next step?"]) {
      expect(affirmsHisQuestion(t, ["Part b is done.", "What's the next step?"], ST(true)), t).toBe(false); // today: true
      expect(appLessonLine(t, ["Part b is done.", "What's the next step?"], FAST, ST(true)), t).not.toBe(`mac:${JSON.stringify(YES)}`);
    }
  });
  it("...nor 'okay does that make sense so far' after 'Does that make sense so far?'", () => {
    expect(affirmsHisQuestion("okay does that make sense so far", ["Does that make sense so far?"], ST(true))).toBe(false);
  });
  it("guard: 'ok ready for part c' / 'yeah ready for part c' after 'Ready for part C?' while he waits is a yes", () => {
    for (const t of ["ok ready for part c", "yeah ready for part c", "Okay, ready for part C."]) {
      expect(affirmsHisQuestion(t, ["Part b is done.", "Ready for part C?"], ST(true)), t).toBe(true);
      expect(appLessonLine(t, ["Part b is done.", "Ready for part C?"], FAST, ST(true)), t).toBe(`mac:${JSON.stringify(YES)}`);
    }
  });
  it("guard: not waiting, it is never a yes", () => {
    expect(affirmsHisQuestion("ok ready for part c", ["Ready for part C?"], ST(false))).toBe(false);
  });
});

// ---- S2: the live-words road with no name (App.tsx ~6093) -----------------------------------------------------
// App.tsx, a line the live words gave back with no "Milo" while a lesson with parts is up: a "stop" of 4 words or
// fewer pauses him (isStop); otherwise lessonParts.controlLine(text, waiting) is the move, or the line is ignored.
// CONTRACT: controlLine(text, waiting) itself must follow the L2 side-talk rule (everyday words with no name move
// nothing while he is NOT waiting), since it is the pure function this road uses.
type Live = "stop" | "ignored" | string;
function liveNoName(text: string, waiting: boolean): Live {
  if (text.trim().split(/\s+/).length <= 4 && isStop(text)) return "stop";
  const n = controlLine(text, waiting);
  return n ? (n.kind === "part" ? `part:${n.label}` : n.kind) : "ignored";
}
describe("S2: the live-words road with no name follows the side-talk rule", () => {
  const SIDE = ["back up", "Back up.", "again", "Again.", "start over", "Start over.", "what was that", "What was that?", "okay back up", "go on", "yeah"];
  it("not waiting: 'back up' / 'again' / 'start over' / 'what was that' said to someone else move nothing", () => {
    for (const t of SIDE) expect(liveNoName(t, false), t).toBe("ignored"); // today: back up -> back, again / what was that -> repeat
  });
  it("waiting: the L2 meanings hold (yes-words go on, what-words and 'again' repeat, 'back up' goes back)", () => {
    for (const t of ["yeah", "Yes.", "sounds good"]) expect(liveNoName(t, true), t).toBe("next");
    for (const t of ["what was that", "What was that?", "again"]) expect(liveNoName(t, true), t).toBe("repeat");
    expect(liveNoName("back up", true)).toBe("back");
  });
  it("waiting: 'huh' / 'what' ask him again here too (as on the Mac road, L2)", () => {
    for (const t of ["huh", "Huh?", "what", "What?"]) expect(liveNoName(t, true), t).toBe("repeat"); // today: ignored
  });
  it("stop always works; commands that name the lesson still move it, waiting or not", () => {
    for (const w of [false, true]) {
      for (const t of ["stop", "Stop.", "hold on", "wait"]) expect(liveNoName(t, w), t).toBe("stop");
      expect(liveNoName("next part", w)).toBe("next");
      expect(liveNoName("go to part c", w)).toBe("part:C");
      expect(liveNoName("go back", w)).toBe("back");
      expect(liveNoName("repeat that", w)).toBe("repeat");
      expect(liveNoName("Next.", w)).toBe("next");
    }
  });
});
