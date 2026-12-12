// L2 (Dec 12, Jake: "I want Milo to be accurate and more private"): everyday words said to someone else ("yeah",
// "what was that", "start over", ...) must need "Milo", UNLESS Milo just asked the student a question and is
// waiting for the answer (the lesson's existing `waiting` flag: "Ready for part B?").
// Day 1 (job 1a, F4): 38 of 60 everyday phrases moved the lesson with no name; `localCommand("what was that",
// { lesson: true, waiting: false })` returns cmd:repeat.
// What must not change: "stop" / "hold on" / "pause" always work with no name (stopping sends nothing); commands
// that name the lesson ("next part", "go to part C", "repeat that part", "go back a part") still work bare; and
// "Milo" + any command still works.
// Every test runs the code: wakeGate.localCommand, the whole on-Mac gate (checkWake with a fake whisper), and the
// real Ears with the real gate behind it. None reads source text.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears } from "../src/renderer/ears";
import { checkWake, localCommand, type CommandCtx } from "../src/main/wakeGate";
import { decideOnMac, type LessonState } from "../src/main/lessonDecider";
import type { LessonPlan } from "../src/main/lessonParts";
import type { LocalEars } from "../src/main/whisper";

const NOT: CommandCtx = { lesson: true, waiting: false };
const WAIT: CommandCtx = { lesson: true, waiting: true };
const ABOUT = "Part b. Determine the margin of error and provide a 95 percent confidence interval for the proportion. Divide 81 by 142 for the sample proportion.";

// Jake's list (Dec 12): everyday words that must need "Milo" while he is NOT waiting on an answer
const EVERYDAY = ["yeah", "yes", "ok", "okay", "sounds good", "sure", "what was that", "what", "huh", "back up", "again", "nope", "right", "got it", "cool"];
// ...as whisper writes them on a short clip (capitals, punctuation, padding)
const EVERYDAY_WHISPER = ["Yeah.", "Okay.", "What was that?", "What?", "Huh?", "Back up.", "Again.", "Okay, back up.", "Again? Thank you.", "Um, what was that?"];
const YES = ["yeah", "yes", "sure", "sounds good", "ok", "okay", "Yeah.", "Yes.", "Sure.", "Sounds good."];
const WHAT = ["what was that", "huh", "what", "What was that?", "Huh?", "What?"];
const STOPS = ["stop", "Stop.", "hold on", "Hold on.", "pause", "Pause.", "wait", "Wait."];
// commands that name the lesson, allowed bare since Dec 6/9 and kept
const NAMED_LESSON: [string, string][] = [
  ["next part", "cmd:next"],
  ["Next part.", "cmd:next"],
  ["go to part c", "cmd:part:C"],
  ["Go to part C.", "cmd:part:C"],
  ["part b", "cmd:part:B"],
  ["skip to part c", "cmd:part:C"],
  ["just do part c", "cmd:only:C"],
  ["go back a part", "cmd:back"],
  ["repeat that part", "cmd:repeat"],
];

describe("L2, the words (wakeGate.localCommand): while he is NOT waiting, everyday words need 'Milo'", () => {
  it("Jake's list returns no control", () => {
    for (const t of EVERYDAY) expect(localCommand(t, NOT), t).toBeNull(); // today: what was that / back up / again move him
  });
  it("...as whisper writes them", () => {
    for (const t of EVERYDAY_WHISPER) expect(localCommand(t, NOT), t).toBeNull();
  });
  it("'start over' needs 'Milo' when he is not waiting (Jake's list; today cmd:part:A, pinned bare by voicePhrases.test.ts on Dec 9)", () => {
    for (const t of ["start over", "Start over.", "Okay, start over.", "start over start over start"]) expect(localCommand(t, NOT), t).toBeNull();
  });
  it("'go on' needs 'Milo' when he is not waiting (Jake's list; today cmd:resume, pinned bare by lessonLine.test.ts on Dec 8)", () => {
    for (const t of ["go on", "Go on."]) expect(localCommand(t, NOT), t).toBeNull();
  });
  it("the rest of the 'what was that' family (said to a roommate as often as to him) needs 'Milo' too", () => {
    for (const t of ["come again", "Come again?", "what did you say", "What did you say?"]) expect(localCommand(t, NOT), t).toBeNull();
  });
});

describe("L2, the words: while he IS waiting (he just asked a question), the everyday answer counts with no name", () => {
  it("yeah / yes / sure / sounds good / ok are the answer: go on to the next part", () => {
    for (const t of YES) expect(localCommand(t, WAIT), t).toBe("cmd:next");
  });
  it("what was that / huh / what ask him to say it again", () => {
    for (const t of WHAT) expect(localCommand(t, WAIT), t).toBe("cmd:repeat"); // today: huh / what are dropped
  });
  it("negative: 'nope' is not a yes", () => {
    for (const t of ["nope", "Nope."]) expect(localCommand(t, WAIT), t).not.toBe("cmd:next");
  });
});

describe("L2, the words: unchanged, with or without waiting", () => {
  it("stop / hold on / pause / wait always stop him with no name (stopping sends nothing)", () => {
    for (const ctx of [NOT, WAIT]) for (const t of STOPS) expect(localCommand(t, ctx), `${t} waiting=${ctx.waiting}`).toBe("cmd:stop");
  });
  it("commands that name the lesson still work with no name", () => {
    for (const ctx of [NOT, WAIT]) for (const [t, want] of NAMED_LESSON) expect(localCommand(t, ctx), `${t} waiting=${ctx.waiting}`).toBe(want);
  });
  it("no lesson open: none of it is a control", () => {
    for (const t of [...EVERYDAY, ...STOPS, ...NAMED_LESSON.map(([t]) => t)]) expect(localCommand(t, null), t).toBeNull();
  });
  it("'Milo' + any of it is not a bare control: the line wakes him and goes the named way", () => {
    for (const ctx of [NOT, WAIT]) for (const t of [...EVERYDAY, "start over", "go on", ...STOPS]) expect(localCommand(`Milo, ${t}`, ctx), t).toBeNull();
  });
});

describe("L2, 'Milo' + the same words still does what it did (the named road: decideOnMac)", () => {
  const BOX = { x: 0, y: 0, width: 10, height: 10 };
  const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
  const st = (waiting: boolean): LessonState => ({ plan, cur: 1, waiting, canResume: false });
  it("not waiting: Milo, what was that / again repeat; Milo, back up goes back", () => {
    for (const t of ["Milo, what was that", "Milo what was that", "Milo, again"]) expect(decideOnMac(t, st(false)), t).toEqual({ do: "nav", nav: { kind: "repeat" } });
    expect(decideOnMac("Milo, back up", st(false))).toEqual({ do: "nav", nav: { kind: "back" } });
    expect(decideOnMac("Milo, stop", st(false))).toEqual({ do: "stop" });
    expect(decideOnMac("Milo, go to part c", st(false))).toEqual({ do: "nav", nav: { kind: "part", label: "C", only: false } });
  });
  it("waiting: Milo, sounds good / Milo, go on move to the next part", () => {
    // ("Milo, yes" is not read on the Mac today: it goes to the router, as before. Not changed here.)
    for (const t of ["Milo, sounds good", "Milo, go on", "Milo, keep going"]) expect(decideOnMac(t, st(true)), t).toEqual({ do: "nav", nav: { kind: "next" } });
  });
});

// ---- the whole gate on this Mac: checkWake with a fake whisper that writes the given words ------------------------
const tmp = mkdtempSync(path.join(os.tmpdir(), "milo-l2-"));
const whisperWrites = (text: string): LocalEars => ({ ready: () => true, prepare: () => {}, run: async () => text });
const WAV = Buffer.alloc(44 + 32000); // one second of silence: the fake whisper decides what was "heard"
const gate = (text: string, ctx: CommandCtx | null) => checkWake(WAV, { local: whisperWrites(text), tmpDir: tmp }, ctx);
/** A line said over him, or begun in the 20 s after his line: the Mac also reads it as a possible lesson line. */
const reply = (ctx: CommandCtx): CommandCtx => ({ ...ctx, barged: true, about: ABOUT });

describe("L2, the whole on-Mac gate (checkWake): everyday words with no name never reach the lesson unless he is waiting", () => {
  it("not waiting, any line: no control", async () => {
    for (const t of [...EVERYDAY, ...EVERYDAY_WHISPER]) expect(await gate(t, NOT), t).toBe("no");
  });
  it("not waiting, a line right after his line or said over him: no control, and its words are not handed to the lesson either", async () => {
    // (a `said:` line goes to App.tsx lessonLineIn, whose decideOnMac turns "what was that" into a repeat and
    //  "back up" into a move back: the lesson still moves with no name. Today these come back as cmd:repeat / cmd:back.)
    for (const t of [...EVERYDAY, ...EVERYDAY_WHISPER]) expect(await gate(t, reply(NOT)), t).toBe("no");
  });
  it("not waiting: 'start over' and 'go on' (see the two word tests above) never reach the lesson either", async () => {
    for (const ctx of [NOT, reply(NOT)]) for (const t of ["start over", "Start over.", "go on", "Go on."]) expect(await gate(t, ctx), t).toBe("no");
  });
  it("waiting, his question just asked: yes-words are the answer, what-words ask again", async () => {
    for (const t of YES) expect(await gate(t, reply(WAIT)), t).toBe("cmd:next");
    for (const t of WHAT) expect(await gate(t, reply(WAIT)), t).toBe("cmd:repeat");
  });
  it("unchanged: stop always; a command that names the lesson; 'Milo' wakes him", async () => {
    for (const ctx of [NOT, WAIT, reply(NOT), reply(WAIT)]) {
      for (const t of STOPS) expect(await gate(t, ctx), t).toBe("cmd:stop");
      for (const [t, want] of NAMED_LESSON) expect(await gate(t, ctx), t).toBe(want);
      for (const t of ["Milo, what was that?", "Milo, start over.", "Milo, back up."]) expect(await gate(t, ctx), t).toBe("woke");
    }
  });
  it("negative: a real question about the lesson, right after his line, is still read on this Mac as the student's", async () => {
    for (const ctx of [NOT, WAIT]) {
      const r = await gate("why do we divide 81 by 142", reply(ctx));
      expect(r).toBe("said:why do we divide 81 by 142");
    }
  });
});

// ---- the real Ears with the real gate behind it: what reaches the lesson -----------------------------------------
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
function ears(heard: string, waiting: boolean) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { cmds: [] as string[], lines: [] as string[], utts: 0 };
  e.onUtterance = () => void got.utts++;
  e.onLessonLine = (t) => void got.lines.push(t);
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.commands = () => ({ lesson: true, waiting });
  e.lessonAbout = () => ABOUT;
  (e as unknown as { userLevel: number }).userLevel = 0.14;
  e.wakeCheck = (w, ctx) => checkWake(Buffer.from(w), { local: whisperWrites(heard), tmpDir: tmp }, ctx);
  return { e, got };
}
const hisLineEnds = (e: Ears) => {
  e.mute(true);
  e.started();
  feed(e, 14, quiet);
  e.mute(false);
};
const sayShort = async (e: Ears) => {
  feed(e, 8, voice);
  feed(e, 40, quiet);
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  await flush();
};

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});

describe("L2, end to end on the Mac (Ears + checkWake): side talk during a lesson moves nothing", () => {
  it("not waiting, mid-lesson, no reply window: 'what was that' to a roommate does nothing", async () => {
    const { e, got } = ears("What was that?", false);
    feed(e, 30, quiet);
    await sayShort(e);
    expect(got.cmds).toEqual([]); // today: ["repeat"]
    expect(got.lines).toEqual([]);
    expect(got.utts).toBe(0);
  });
  it("not waiting, two seconds after his line: 'back up' to a roommate does nothing", async () => {
    const { e, got } = ears("Back up.", false);
    hisLineEnds(e);
    feed(e, 30, quiet);
    await sayShort(e);
    expect(got.cmds).toEqual([]); // today: ["back"]
    expect(got.lines).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("waiting on 'Ready for part B?': 'yeah' goes on, 'huh' asks again", async () => {
    const a = ears("Yeah.", true);
    hisLineEnds(a.e);
    feed(a.e, 15, quiet);
    await sayShort(a.e);
    expect(a.got.cmds).toEqual(["next"]);
    const b = ears("Huh?", true);
    hisLineEnds(b.e);
    feed(b.e, 15, quiet);
    await sayShort(b.e);
    expect(b.got.cmds).toEqual(["repeat"]); // today: nothing
  });
  it("unchanged: 'stop' and 'go to part C' work any time with no name", async () => {
    for (const [said, want] of [["Stop.", "stop"], ["Go to part C.", "part:C"]]) {
      const { e, got } = ears(said, false);
      feed(e, 30, quiet);
      await sayShort(e);
      expect(got.cmds, said).toEqual([want]);
    }
  });
});
