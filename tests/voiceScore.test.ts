// The voice test runner's own logic (tools/voice/score.ts): reading clips, how a line is asked about, and what
// counts as Milo doing the right thing with it.
import { describe, expect, it } from "vitest";
import { ctxFor, encodeWav16k, judge, wavTo16k, wer, type Clip } from "../tools/voice/score";

const clip = (text: string, expect: string, lesson = false): Clip => ({ id: "x", setup: "near", text, kind: expect.split(":")[0], expect, lesson, file: "x.wav", seconds: 1, rate: 48000 });

describe("voice scorer", () => {
  it("reads any rate and gives 16 kHz; writes a WAV it can read back", () => {
    const x = new Float32Array(16000).map((_, i) => Math.sin(i / 10) * 0.5);
    const back = wavTo16k(encodeWav16k(x));
    expect(back.length).toBe(16000);
    expect(Math.abs(back[100] - x[100])).toBeLessThan(0.001);
    // a 48 kHz file becomes a third as many samples
    const b48 = encodeWav16k(new Float32Array(48000));
    b48.writeUInt32LE(48000, 24);
    expect(wavTo16k(b48).length).toBe(16000);
  });

  it("a named line passes only when the name is heard; side talk passes only when nothing happens", () => {
    expect(judge(clip("Milo, what's due this week?", "job:deadlines"), "woke").pass).toBe(true);
    expect(judge(clip("Milo, what's due this week?", "job:deadlines"), "no").pass).toBe(false);
    expect(judge(clip("Milo.", "wake"), "woke_alone").pass).toBe(true);
    expect(judge(clip("What do you want for dinner?", "ignore"), "no").pass).toBe(true);
    expect(judge(clip("Miles is coming over later.", "ignore"), "woke_fuzzy").pass).toBe(false);
    expect(judge(clip("Did you see the game?", "ignore"), "said:did you see the game").pass).toBe(false);
  });

  it("lesson lines: the right control, or a lesson line the lesson decides; never dropped, never the wrong control", () => {
    expect(judge(clip("Next.", "lesson:next", true), "cmd:next").pass).toBe(true);
    expect(judge(clip("Next.", "lesson:next", true), "cmd:back").pass).toBe(false);
    expect(judge(clip("Next.", "lesson:next", true), "no").pass).toBe(false);
    expect(judge(clip("Part C.", "lesson:part:C", true), "cmd:part:C").pass).toBe(true);
    expect(judge(clip("Part C.", "lesson:part:C", true), "cmd:part:B").pass).toBe(false);
    expect(judge(clip("Why do we subtract the salvage value?", "lesson:question", true), "said:why do we subtract the salvage value").pass).toBe(true);
    expect(judge(clip("Why do we subtract the salvage value?", "lesson:question", true), "no").pass).toBe(false);
    // (Dec 10 review: a question taken as "stop" is wrong, he'd stop instead of answering)
    expect(judge(clip("Why do we subtract the salvage value?", "lesson:question", true), "cmd:stop").pass).toBe(false);
  });

  it("questions and replies are asked about as lines said over him, with the lesson's words; controls as controls", () => {
    expect(ctxFor(clip("Next.", "lesson:next", true))).toEqual({ lesson: true, waiting: false });
    expect(ctxFor(clip("Why?", "lesson:question", true))).toMatchObject({ lesson: true, barged: true });
    expect(ctxFor(clip("Yeah.", "reply:yes", true))).toMatchObject({ lesson: true, waiting: true, barged: true });
    expect(ctxFor(clip("Milo.", "wake"))).toBeNull();
    expect(ctxFor(clip("Why?", "lesson:question", true))!.about).toMatch(/salvage value/);
  });

  it("word error rate", () => {
    expect(wer("go to part C", "go to part C")).toBe(0);
    expect(wer("go to part C", "go to part see")).toBe(0.25);
    expect(wer("next", "")).toBe(1);
  });
});
