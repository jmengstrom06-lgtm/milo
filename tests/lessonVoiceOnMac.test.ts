// Dec 6 2026, Jake's real test of the parts lesson in hands-free: after "Ready for part B?" he said "next" and
// "go back" with no "Milo". Every line was dropped (no_wake_word), so the box only moved when he clicked.
// Now, while a lesson's parts are up, the on-device check also hears the lesson's controls. The words and the audio
// never leave the Mac: only the control moves the lesson. Fake mic, fake on-device check, fake cloud: $0.
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force },
};
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const bbLog = vi.fn();
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => bbLog(...a) }));
vi.mock("../src/main/account", () => ({ account: () => ({ signedIn: false }), backend: async () => null }));
vi.mock("../src/main/limiter", () => ({ limited: (_n: number, f: () => unknown) => f() }));

import { Ears, WAKE_HEAD } from "../src/renderer/ears";
import { checkWake, controlShape, localCommand } from "../src/main/wakeGate";
import { commandCtx, commandNav } from "../src/main/lessonParts";
import type { LocalEars } from "../src/main/whisper";

type Wake = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy" | `cmd:${string}`;
const FRAME = 1024;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function makeEars(check: (wav: ArrayBuffer, cmds?: unknown) => Promise<Wake>, o: { smart?: boolean; onWake?: () => void } = {}) {
  const e = new Ears();
  e.setSmart(o.smart ?? true);
  e.mode = "always";
  const got = { fuzzy: [] as boolean[], wavs: [] as number[], utterances: [] as boolean[], transcripts: [] as { text: string; woke: boolean }[], wakes: [] as boolean[], drops: [] as string[], debug: [] as { ev: string; d: Record<string, unknown> }[] };
  let addressed = false;
  e.isAddressed = () => addressed;
  e.onDebug = (ev, d) => void got.debug.push({ ev, d });
  const frames = (w: ArrayBuffer) => (w.byteLength - 44) / (FRAME * 2);
  e.onUtterance = (w, _p, _f, heardWake) => {
    got.wavs.push(frames(w));
    got.utterances.push(!!heardWake);
  };
  e.onTranscript = ((t: string, _p: boolean, _f: boolean, w: ArrayBuffer, heardWake?: boolean) => {
    got.wavs.push(frames(w));
    got.transcripts.push({ text: t, woke: !!heardWake });
  }) as Ears["onTranscript"];
  (e as unknown as { onWake: (alone: boolean, fuzzy?: boolean) => void }).onWake = (alone, fuzzy) => {
    got.wakes.push(alone);
    got.fuzzy.push(!!fuzzy);
    if (o.onWake) o.onWake();
  };
  (e as unknown as { onDropped: (d: { why: string }) => void }).onDropped = (d) => void got.drops.push(d.why);
  e.wakeCheck = check as Ears["wakeCheck"];
  return { e, got, address: (on: boolean) => (addressed = on) };
}
const nothingLeftTheMac = () => {
  expect(cloud.open).not.toHaveBeenCalled();
  expect(cloud.audio).not.toHaveBeenCalled();
};

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  store.clear();
  bbLog.mockClear();
});

const LESSON = { lesson: true, waiting: true };

describe("the words: which short lines are lesson controls (wakeGate.localCommand)", () => {
  const cases: [string, string | null][] = [
    ["Next.", "cmd:next"],
    ["Next part.", "cmd:next"],
    ["Go back.", "cmd:back"],
    ["Repeat that.", "cmd:repeat"],
    ["Just do part C.", "cmd:only:C"],
    ["Part B.", "cmd:part:B"],
    ["Yes.", "cmd:next"], // only because he just asked "Ready for part B?"
    ["I need to go back to my dorm after class today", null], // a sentence, not a control
    ["Milo, next.", null], // has his name: that line wakes him the usual way
    ["Okay, next.", "cmd:next"],
    ["Next, please.", "cmd:next"],
    ["Necks.", "cmd:next"], // whisper on a quiet "next"
    ["Um, go back.", "cmd:back"],
    ["Go backwards.", "cmd:back"],
    ["[BLANK_AUDIO] Next.", "cmd:next"],
    ["[BLANK_AUDIO]", null],
    ["Next time.", null],
    ["So what is next?", null],
    ["Go back to the second slide.", null],
    ["What's for dinner?", null],
  ];
  for (const [said, want] of cases) it(`"${said}" -> ${want}`, () => expect(localCommand(said, LESSON)).toBe(want));
  it("with no lesson up, nothing is a control", () => {
    expect(localCommand("Next.", null)).toBeNull();
    expect(localCommand("Next.", { lesson: false, waiting: false })).toBeNull();
  });
  it('a bare "yes" counts only while he is waiting on "Ready for part B?"', () => {
    expect(localCommand("Yes.", { lesson: true, waiting: false })).toBeNull();
  });
  it("the app only listens for controls when a lesson with parts is up", () => {
    expect(commandCtx({ lesson: true, multi: true, waiting: true })).toEqual(LESSON);
    // (Dec 8: a lesson with one part still hears "stop" / "keep going" / "repeat" and a question; moves need parts)
    expect(commandCtx({ lesson: true, multi: false, waiting: true })).toEqual({ ...LESSON, single: true });
    for (const t of ["next", "go back", "part b"]) expect(localCommand(t, { ...LESSON, single: true }), t).toBeNull();
    expect(commandCtx({ lesson: false, multi: true, waiting: false })).toBeNull();
    expect(commandNav("next")).toEqual({ kind: "next" });
    expect(commandNav("only:C")).toEqual({ kind: "part", label: "C", only: true });
    expect(commandNav("rm -rf")).toBeNull();
  });
});

describe("the on-device check (wakeGate.checkWake) with a fake whisper", () => {
  const local = (text: string): LocalEars => ({ ready: () => true, prepare: () => {}, run: async () => text }) as unknown as LocalEars;
  const wav = Buffer.alloc(44 + 32000);
  it('"Next." during a lesson is a control, not a "no"', async () => {
    expect(await checkWake(wav, { local: local("Next."), tmpDir: "/tmp/milo-wake-test" }, LESSON)).toBe("cmd:next");
  });
  it('"Next." with no lesson is still a plain "no" (Dec 6 behavior outside lessons is unchanged)', async () => {
    expect(await checkWake(wav, { local: local("Next."), tmpDir: "/tmp/milo-wake-test" })).toBe("no");
  });
  it('"Milo, go back" during a lesson still wakes him (the name wins)', async () => {
    expect(await checkWake(wav, { local: local("Milo, go back."), tmpDir: "/tmp/milo-wake-test" }, LESSON)).toBe("woke");
  });
});

describe("the mic (ears.ts): a lesson control moves the lesson and nothing leaves the Mac", () => {
  it('"next" with no "Milo" while a lesson is up: one control, no drop, no cloud', async () => {
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds ? "cmd:next" : "no") as Wake);
    const { e, got } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => LESSON;
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 12, voice); // "next"
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalled();
    expect(check.mock.calls.every((c) => JSON.stringify(c[1]) === JSON.stringify(LESSON))).toBe(true);
    expect(cmds).toEqual(["next"]);
    expect(got.drops).toEqual([]); // not a "missed my name" either
    expect(got.utterances).toHaveLength(0);
    expect(got.transcripts).toHaveLength(0);
    nothingLeftTheMac();
  });
  it("the same line with no lesson up is dropped as before (the Dec 6 behavior)", async () => {
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds ? "cmd:next" : "no") as Wake);
    const { e, got } = makeEars(check);
    const cmds: string[] = [];
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 12, voice);
    feed(e, 40, quiet);
    await flush();
    expect(cmds).toEqual([]);
    expect(got.drops).toEqual(["no_wake_word"]);
    nothingLeftTheMac();
  });
  it("the lesson closed while the line was being checked: the late control does nothing", async () => {
    let up = true;
    let release: (v: Wake) => void = () => {};
    const check = vi.fn((_w: ArrayBuffer, _c?: unknown) => new Promise<Wake>((r) => (release = r)));
    const { e } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => (up ? LESSON : null);
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 12, voice);
    feed(e, 40, quiet);
    up = false;
    release("cmd:next");
    await flush();
    expect(cmds).toEqual([]);
    nothingLeftTheMac();
  });
});

describe("the name check gets ready when hands-free turns on, not at the first 'Milo'", () => {
  it("setMode('always') asks for the on-device check at once; other modes don't", async () => {
    const { e } = makeEars(vi.fn(async () => "no" as Wake));
    (e as unknown as { open: () => Promise<void> }).open = async () => {};
    const prep = vi.fn();
    e.prepareCheck = prep;
    await e.setMode("once");
    expect(prep).not.toHaveBeenCalled();
    await e.setMode("always");
    expect(prep).toHaveBeenCalledTimes(1);
    nothingLeftTheMac();
  });
});

describe("a control counts only when it is the whole short line (review B1)", () => {
  it('"Next... Milo, what time is it?": the request is heard, the lesson does not move', async () => {
    const check = vi.fn<(w: ArrayBuffer, c?: unknown) => Promise<Wake>>().mockResolvedValueOnce("cmd:next").mockResolvedValue("woke");
    const { e, got } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => LESSON;
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 8, voice); // "Next..."
    feed(e, 6, quiet); // a pause: checked so far
    feed(e, 30, voice); // "Milo, what time is it?"
    feed(e, 40, quiet);
    await flush();
    expect(check.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(cmds).toEqual([]);
    expect(got.wakes).toEqual([false]); // woke with a request, the usual way
  });
  it('"Again." then a stretch of room talk: no control, and nothing leaves the Mac', async () => {
    const check = vi.fn<(w: ArrayBuffer, c?: unknown) => Promise<Wake>>().mockResolvedValueOnce("cmd:repeat").mockResolvedValue("no");
    const { e, got } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => LESSON;
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 8, voice);
    feed(e, 6, quiet);
    feed(e, 60, voice); // ~4 s of chatter
    feed(e, 40, quiet);
    await flush();
    expect(cmds).toEqual([]);
    expect(got.drops).toEqual(["no_wake_word"]);
    nothingLeftTheMac();
  });
});

describe("a quiet, short control at night (Dec 6, 11:40pm: 'next' never began a line; 'go back' was over the cap)", () => {
  const soft = (n: number) => new Float32Array(1024).map((_, i) => (i % 2 ? 0.12 : -0.12) * n);
  it("a 3-frame 'next' (about 0.2 s) starts a line while a lesson is up, and is acted on", async () => {
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds ? "cmd:next" : "no") as Wake);
    const { e, got } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => LESSON;
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 3, voice);
    feed(e, 20, quiet);
    await flush();
    expect(cmds).toEqual(["next"]);
    expect(got.utterances).toHaveLength(0);
    nothingLeftTheMac();
    void soft;
  });
  it("the same 3 frames with no lesson up never begin a line (unchanged)", async () => {
    const check = vi.fn(async () => "no" as Wake);
    const { e } = makeEars(check);
    feed(e, 3, voice);
    feed(e, 40, quiet);
    await flush();
    expect(check).not.toHaveBeenCalled();
  });
  it("a short control line ends after about a second of quiet, not two", async () => {
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds ? "cmd:back" : "no") as Wake);
    const { e } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => LESSON;
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 10, voice);
    feed(e, 15, quiet); // ~1 s: over before the usual 1.8 s
    await flush();
    expect(cmds).toEqual(["back"]);
  });
  it("a real-length 'go back' line (0.7 s of voice, lead-in, long quiet) is still a control", async () => {
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds ? "cmd:back" : "no") as Wake);
    const { e } = makeEars(check);
    const cmds: string[] = [];
    e.commands = () => ({ lesson: true, waiting: false });
    e.onLocalCommand = (c) => void cmds.push(c);
    feed(e, 20, quiet); // lead-in
    feed(e, 11, voice);
    feed(e, 40, quiet);
    await flush();
    expect(cmds).toEqual(["back"]);
  });
});

// Dec 7, 11:20am, Jake: "when I said go back, nothing happened", three times. The log: the on-device check heard
// "go back" (cmd:back) each time, about a second into the line, and the line was then dropped as no_wake_word /
// too_short. The check had run before the line's closing quiet began, so the line was a frame or two longer than
// "the check plus the quiet at the end", and the control was thrown away.
describe("a control heard a little before the line's closing quiet still counts (Dec 7)", () => {
  const run = async () => {
    let n = 0;
    const check = vi.fn(async (_w: ArrayBuffer, cmds?: unknown) => (cmds && n++ === 0 ? "cmd:back" : "no") as Wake); // the first clip is "go back"
    const made = makeEars(check);
    const cmds: string[] = [];
    made.e.commands = () => ({ lesson: true, waiting: false });
    made.e.onLocalCommand = (c) => void cmds.push(c);
    feed(made.e, 6, quiet);
    feed(made.e, 10, voice);
    feed(made.e, 6, quiet); // the first pause: the check starts, and answers while the line is still open
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    return { ...made, cmds, finish: async () => (feed(made.e, 40, quiet), await flush()), feedMore: (k: number, mk: () => Float32Array) => feed(made.e, k, mk) };
  };
  it("'go back', then only quiet: he goes back (and nothing leaves the Mac)", async () => {
    const t = await run();
    await t.finish();
    expect(t.cmds).toEqual(["back"]);
    expect(t.got.drops).toEqual([]);
    nothingLeftTheMac();
  });
  it("'go back' and then more talk in the same line: not a control (the whole-line rule holds)", async () => {
    const t = await run();
    t.feedMore(8, voice); // somebody keeps talking after what the check heard
    await t.finish();
    expect(t.cmds).toEqual([]);
    nothingLeftTheMac();
  });
});

// Dec 7, 11:47am, Jake: "go back" twice did nothing, the third time it worked. The log: the same 0.4 s of voice
// came out of the on-device check as 4 words, then 6, then 2. Whisper pads very short clips.
describe("a control with whisper's padding around it is still the control (Dec 7)", () => {
  const L = { lesson: true, waiting: false };
  it("padding after it, before it, or the phrase twice", () => {
    for (const t of ["Go back. Thank you.", "Go back, go back.", "Okay. Go back. Thank you.", "So, go back.", "Go back. Bye.", "Oh, go back, please."]) expect(localCommand(t, L), t).toBe("cmd:back");
    for (const t of ["Next. Thank you.", "Next, next.", "Okay, next. Thanks."]) expect(localCommand(t, L), t).toBe("cmd:next");
    expect(localCommand("Repeat that. Thank you.", L)).toBe("cmd:repeat");
    expect(localCommand("Part B. Thank you.", L)).toBe("cmd:part:B");
  });
  it("any real word besides the control: not a control (room talk stays room talk)", () => {
    for (const t of ["Go back to sleep.", "What's next week?", "Let's go back home now.", "Next time bring it.", "I said go back there.", "Thank you.", "Okay. Thank you."]) expect(localCommand(t, L), t).toBeNull();
  });
  it("a bare yes / ok counts only when he is waiting, and never with padding making it up", () => {
    expect(localCommand("Okay. Thank you.", { lesson: true, waiting: true })).toBeNull();
    expect(localCommand("Yes.", { lesson: true, waiting: true })).toBe("cmd:next");
  });
  it("with no lesson up nothing changes, and the name still wins", () => {
    expect(localCommand("Go back. Thank you.", { lesson: false, waiting: false })).toBeNull();
    expect(localCommand("Milo, go back. Thank you.", L)).toBeNull(); // (that line wakes him as usual)
  });
  it("a line with a control word that was not understood is logged as a shape of classes, never a word; other lines not at all", () => {
    expect(controlShape("I think we should go back to Sarah's place, thank you")).toBe("____ccc__p"); // c control, p padding, _ anything else
    expect(controlShape("Next, the mitochondria")).toBe("cp_");
    expect(controlShape("my password is hunter2")).toBeNull();
    expect(controlShape("hey Alice I like it b 4")).toBe("p___c__"); // (a name, a letter or a number is never shown)
  });
});
