// The mic itself, played frame by frame: the listening failures from Jake's Dec 8 evening runs (sessions 00-34-30
// and 00-57-48). Real Ears, fake sound; the on-Mac check is a stand-in that answers what whisper answered.
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears, type WakeResult } from "../src/renderer/ears";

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
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
type Ctx = { lesson: boolean; waiting: boolean; barged?: boolean; about?: string } | null | undefined;

function setup(o: { lesson: boolean; check: (ctx: Ctx) => Promise<WakeResult> | WakeResult }) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { barge: 0, utts: 0, how: [] as ({ over: boolean; sinceHim: number; hisVoice?: boolean } | undefined)[], lines: [] as string[], cmds: [] as string[], dropped: [] as string[], debug: [] as string[], asked: [] as Ctx[], wakes: 0 };
  e.onBargeIn = () => void got.barge++;
  e.onUtterance = () => void got.utts++;
  e.onLessonLine = (t, how) => void (got.lines.push(t), got.how.push(how));
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.onDropped = (d) => void got.dropped.push(d.why);
  e.onDebug = (ev) => void got.debug.push(ev);
  e.commands = () => (o.lesson ? { lesson: true, waiting: false } : null);
  e.lessonAbout = () => "proportion confidence interval sample";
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
/** A line said and finished: `n` frames of voice, then quiet until the mic ends the line. */
const say = async (e: Ears, n = 18) => {
  feed(e, n, voice);
  feed(e, 40, quiet);
  await flush();
};
const said = (text: string) => (ctx: Ctx): WakeResult => (ctx?.barged ? `said:${text}` : "no");

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
});

describe("a line said over him during a lesson, with no name", () => {
  it("is read on this Mac and handed on as words; no audio is sent anywhere", async () => {
    const { e, got } = setup({ lesson: true, check: said("why do we divide") });
    miloTalks(e);
    await say(e);
    expect(got.barge).toBe(1); // he stopped at once
    expect(got.lines).toEqual(["why do we divide"]);
    expect(got.asked.some((c) => c?.barged === true && c.about === "proportion confidence interval sample")).toBe(true);
    expect(got.utts).toBe(0);
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(cloud.open).not.toHaveBeenCalled();
    expect(got.debug).toContain("barge_line");
  });
  it("the Mac says it is not about the lesson: dropped, as before", async () => {
    const { e, got } = setup({ lesson: true, check: () => "no" });
    miloTalks(e);
    await say(e);
    expect(got.barge).toBe(1);
    expect(got.lines).toEqual([]);
    expect(got.dropped.length).toBe(1);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("a SHORT interruption is read too (Dec 8: two words over him were thrown away unread)", async () => {
    const { e, got } = setup({ lesson: true, check: said("wait why") });
    miloTalks(e);
    await say(e, 7);
    expect(got.lines).toEqual(["wait why"]);
  });
  it("no lesson open: the Mac is never asked that question, and the line goes nowhere", async () => {
    const { e, got } = setup({ lesson: false, check: said("why do we divide") });
    miloTalks(e);
    await say(e);
    expect(got.lines).toEqual([]);
    expect(got.asked.every((c) => !c?.barged)).toBe(true);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("a control heard that way is still a control", async () => {
    const { e, got } = setup({ lesson: true, check: (ctx) => (ctx?.barged ? "cmd:stop" : "no") });
    miloTalks(e);
    await say(e, 7);
    expect(got.cmds).toEqual(["stop"]);
    expect(got.lines).toEqual([]);
  });
});

describe("he finished a line and they answer with no name (Dec 8: 'Ready for part B?' ... 'do part b for me', dropped 4 times)", () => {
  const afterHisLine = (e: Ears) => {
    miloTalks(e);
    e.mute(false); // he finished the line
  };
  it("a line that begins within 20 s of him finishing is read on the Mac the same way", async () => {
    const { e, got } = setup({ lesson: true, check: said("do part b for me") });
    afterHisLine(e);
    feed(e, 30, quiet); // two seconds pass
    await say(e);
    expect(got.barge).toBe(0);
    expect(got.lines).toEqual(["do part b for me"]);
    expect(cloud.audio).not.toHaveBeenCalled();
    // the app is told this was a reply (not said over him) and how long after he stopped it began, so a real
    // reply is not thrown away as his own echo (second review, Dec 8)
    expect(got.how[0]?.over).toBe(false);
    expect(got.how[0]!.sinceHim).toBeGreaterThanOrEqual(0);
    expect(got.how[0]!.sinceHim).toBeLessThan(20_000);
  });
  it("a minute later it is not his turn any more: a line with no name goes nowhere", async () => {
    const { e, got } = setup({ lesson: true, check: said("do part b for me") });
    afterHisLine(e);
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => t0 + 60_000);
    await say(e);
    expect(got.lines).toEqual([]);
    expect(got.asked.every((c) => !c?.barged)).toBe(true);
  });
  it("review, Dec 8: a line the wake engine opens minutes later does not inherit an old line's start time", async () => {
    let n = 0;
    const { e, got } = setup({ lesson: true, check: (ctx) => (ctx?.barged && n++ > 0 ? "said:do part b for me" : "no") });
    afterHisLine(e);
    feed(e, 30, quiet);
    await say(e); // within 20 s: read on the Mac, judged not about the lesson, dropped
    expect(got.lines).toEqual([]);
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => t0 + 5 * 60_000);
    // a "Milo" sound-alike opens a line through the wake engine's door, five minutes later
    (e as unknown as { openLineAt: (at: number) => void }).openLineAt((e as unknown as { sampleAt: number }).sampleAt);
    await say(e);
    expect(got.lines).toEqual([]);
    expect(got.debug).not.toContain("barge_line");
  });
  it("third pass: he starts his next line while a reply line is open: the app is told his voice may be in it", async () => {
    const { e, got } = setup({ lesson: true, check: said("ready for part b") });
    afterHisLine(e);
    feed(e, 30, quiet);
    feed(e, 10, voice); // a mumble opens a line two seconds after he stopped
    e.mute(true); // he begins "Ready for part B?" on his own: muting does nothing while a line is open
    feed(e, 10, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.lines).toEqual(["ready for part b"]);
    expect(got.how[0]).toMatchObject({ over: false, hisVoice: true });
    // and the mark never carries over to the next line
    e.mute(false);
    feed(e, 30, quiet);
    await say(e);
    expect(got.how.length).toBe(2);
    expect(got.how[1]?.hisVoice).toBe(false);
  });
  it("third review: he keeps talking after that line ends: the NEXT line is marked too, and the mark ends when he does", async () => {
    const { e, got } = setup({ lesson: true, check: said("so we divide 81 by 142") });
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
    if (got.how.length > n) expect(got.how[got.how.length - 1]?.hisVoice).toBe(false);
  });
  it("third review: a line given up another way does not leave its mark on the next one", async () => {
    const { e, got } = setup({ lesson: true, check: said("i'm ready for part b") });
    afterHisLine(e);
    feed(e, 30, quiet);
    feed(e, 10, voice);
    e.mute(true);
    (e as unknown as { resetUtterance: () => void; speaking: boolean }).resetUtterance(); // the line is dropped (as a wake-only "Milo" does)
    (e as unknown as { speaking: boolean }).speaking = false;
    e.mute(false);
    feed(e, 30, quiet);
    await say(e);
    expect(got.lines).toEqual(["i'm ready for part b"]);
    expect(got.how[0]?.hisVoice).toBe(false);
  });
  it("he has not spoken at all: never", async () => {
    const { e, got } = setup({ lesson: true, check: said("do part b for me") });
    await say(e);
    expect(got.lines).toEqual([]);
  });
});

describe("talking over him with the gaps real speech has (Dec 8: over the bar 7 times, never 6 in a row)", () => {
  it("syllables and gaps interrupt him", () => {
    const { e, got } = setup({ lesson: true, check: () => "no" });
    miloTalks(e);
    for (const loud of [1, 1, 0, 0, 1, 0, 1, 0, 0, 1]) feed(e, 1, loud ? tone(0.2) : quiet);
    expect(got.barge).toBe(1);
  });
  it("one loud frame does not", () => {
    const { e, got } = setup({ lesson: true, check: () => "no" });
    miloTalks(e);
    for (const loud of [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]) feed(e, 1, loud ? tone(0.2) : quiet);
    expect(got.barge).toBe(0);
  });
});

describe("'Milo' ... a breath ... the request, begun before the name check answered (Dec 8: dropped 3 times)", () => {
  it("the line in progress when the exact name is confirmed becomes the request", async () => {
    let answer: (r: WakeResult) => void = () => {};
    let n = 0;
    const { e, got } = setup({ lesson: false, check: () => (n++ === 0 ? new Promise<WakeResult>((r) => (answer = r)) : "no") });
    let open = false;
    e.isAddressed = () => open;
    e.onWake = () => {
      got.wakes++;
      open = true; // (the app opens its go-ahead window)
    };
    feed(e, 8, voice); // "Milo"
    feed(e, 40, quiet); // ...the line ends, and the check on this Mac starts
    await flush();
    feed(e, 6, voice); // the request has already begun: a line with no name, so far
    answer("woke_alone"); // now the check answers: that WAS his name
    await flush();
    expect(got.wakes).toBe(1);
    expect(got.debug).toContain("line_promoted");
    feed(e, 10, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.dropped).toEqual([]); // (it was dropped as "no wake word")
    expect(cloud.open).toHaveBeenCalled(); // the request is heard like any line after "Milo"
  });
  it("a mishearing of the name promotes nothing", async () => {
    let answer: (r: WakeResult) => void = () => {};
    let n = 0;
    const { e, got } = setup({ lesson: false, check: () => (n++ === 0 ? new Promise<WakeResult>((r) => (answer = r)) : "no") });
    e.isAddressed = () => true;
    feed(e, 8, voice);
    feed(e, 40, quiet);
    await flush();
    feed(e, 6, voice);
    answer("woke_fuzzy");
    await flush();
    expect(got.debug).not.toContain("line_promoted");
  });
});

describe("Dec 8 review: the limits of the no-name allowance", () => {
  const afterHisLine = (e: Ears) => {
    miloTalks(e);
    e.mute(false);
  };
  it("two lines in a row at most; then the name is needed again, and the name starts it over", async () => {
    const { e, got } = setup({ lesson: true, check: said("why do we divide") });
    for (let i = 0; i < 4; i++) {
      afterHisLine(e); // (he answers each one: that would have opened 20 more seconds every time)
      await say(e);
    }
    expect(got.lines.length).toBe(2);
    (e as unknown as { mark: (ev: string) => void }).mark("name_confirmed");
    afterHisLine(e);
    await say(e);
    expect(got.lines.length).toBe(3);
  });
  it("until this Mac knows how loud the student is, nothing is read this way (\"not much quieter than the student\" would mean nothing)", async () => {
    const { e, got } = setup({ lesson: true, check: said("why do we divide") });
    (e as unknown as { userLevel: number }).userLevel = 0;
    miloTalks(e);
    await say(e);
    expect(got.lines).toEqual([]);
  });
  it("he finished a line with NO lesson open, then a lesson opens: that is not a reply window", async () => {
    let lesson = false;
    const { e, got } = setup({ lesson: true, check: said("why do we divide") });
    e.commands = () => (lesson ? { lesson: true, waiting: false } : null);
    afterHisLine(e);
    lesson = true;
    await say(e);
    expect(got.lines).toEqual([]);
  });
  it("this one read of the whole line hears the name after all: it is handled as a line with the name, not dropped", async () => {
    const { e, got } = setup({ lesson: true, check: (ctx) => (ctx?.barged ? "woke" : "no") });
    miloTalks(e);
    await say(e);
    expect(got.utts).toBe(1);
    expect(got.dropped).toEqual([]);
  });
  it("an interruption that turns out to be his own voice raises the bar above it for the session", () => {
    const { e, got } = setup({ lesson: true, check: () => "no" });
    miloTalks(e);
    feed(e, 6, tone(0.3)); // loud: he stops
    expect(got.barge).toBe(1);
    e.selfInterrupted(); // (the app: those were his own words)
    feed(e, 40, quiet);
    miloTalks(e);
    feed(e, 20, tone(0.3)); // the same loudness again: his speakers, not the student
    expect(got.barge).toBe(1);
    feed(e, 8, tone(0.9)); // someone clearly louder still gets through
    expect(got.barge).toBe(2);
  });
});

