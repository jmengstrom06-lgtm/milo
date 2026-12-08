import { beforeEach, describe, expect, it, vi } from "vitest";
import { quickArgs, quickState, transcribeLocal, type Exec, type LocalEars } from "../src/main/whisper";
import { checkWake } from "../src/main/wakeGate";

// Dec 7, Jake's logs: every "Milo" check on his Mac took ~2.3 s (wake_check ms 2212 to 2339), because whisper
// worked through a full 30 s window for a 2 s clip, at low priority. So "Hey Milo" showed nothing for 2+ s and his
// words came late. The name check now uses quick settings; if a Mac's whisper refuses them, the normal ones
// take over at once and for good (never deaf). $0: a fake tool.
const o = { bin: "/x/milo-whisper", model: "/m/ggml.bin", threads: 4, seconds: 2 };
beforeEach(() => quickState.reset());

describe("quick settings for a short clip", () => {
  it("look only at the clip's own length (plus a margin), greedy, no retries", () => {
    expect(quickArgs(2)).toEqual(["-ac", "300", "-bs", "1", "-bo", "1", "-nf", "-mc", "0"]);
    expect(quickArgs(6)[1]).toBe("400");
    expect(quickArgs(60)[1]).toBe("1500"); // never more than whisper's own window
  });
  it("the name check runs the tool directly (normal priority) with them", async () => {
    const exec = vi.fn<Exec>(async () => " Hey Milo. ");
    expect(await transcribeLocal("/t/a.wav", { ...o, exec, quick: true })).toBe("Hey Milo.");
    expect(exec).toHaveBeenCalledTimes(1);
    const [cmd, args] = exec.mock.calls[0];
    expect(cmd).toBe("/x/milo-whisper");
    expect(args).toEqual(expect.arrayContaining(["-m", "/m/ggml.bin", "-f", "/t/a.wav", "-ac", "300", "-nf"]));
  });
  it("a lecture chunk is untouched: low priority, the full window", async () => {
    const exec = vi.fn<Exec>(async () => "words");
    await transcribeLocal("/t/a.wav", { ...o, exec });
    const [cmd, args] = exec.mock.calls[0];
    expect(cmd).toBe("nice");
    expect(args).not.toContain("-ac");
  });
  it("the quick way heard nothing: the normal way hears the clip too (a tool that prints its help and 'succeeds' can't make him deaf)", async () => {
    const exec = vi.fn<Exec>(async (cmd) => (cmd === "nice" ? "Hey Milo." : ""));
    const failed = vi.fn();
    expect(await transcribeLocal("/t/a.wav", { ...o, exec, quick: true, onQuickFail: failed })).toBe("Hey Milo.");
    expect(quickState.broken()).toBe(false); // once could be chance
    expect(await transcribeLocal("/t/b.wav", { ...o, exec, quick: true, onQuickFail: failed })).toBe("Hey Milo.");
    expect(quickState.broken()).toBe(true); // twice: the quick settings are off for good
    expect(failed).toHaveBeenCalledTimes(1);
  });
  it("a real silence (neither way hears words) is just 'nothing', quick stays on, and only the first 4 are double-checked", async () => {
    const exec = vi.fn<Exec>(async () => "");
    for (let i = 0; i < 10; i++) expect(await transcribeLocal("/t/a.wav", { ...o, exec, quick: true })).toBe("");
    expect(quickState.broken()).toBe(false);
    expect(exec.mock.calls.filter((c) => c[0] === "nice").length).toBe(4); // room noise never queues up behind itself
    // ...but one more every 20 s until words are heard: a build that only "hears" silence can't go unnoticed
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 21_000);
    await transcribeLocal("/t/a.wav", { ...o, exec, quick: true });
    vi.useRealTimers();
    expect(exec.mock.calls.filter((c) => c[0] === "nice").length).toBe(5);
  });
  it("once the quick way has heard words on this Mac, its silences are trusted (no second pass)", async () => {
    let words = "Hey Milo.";
    const exec = vi.fn<Exec>(async () => words);
    await transcribeLocal("/t/a.wav", { ...o, exec, quick: true });
    words = "";
    expect(await transcribeLocal("/t/b.wav", { ...o, exec, quick: true })).toBe("");
    expect(exec.mock.calls.map((c) => c[0])).toEqual(["/x/milo-whisper", "/x/milo-whisper"]);
  });
  it("this Mac's whisper refuses the quick settings: the same clip runs the normal way, and they aren't tried again", async () => {
    const exec = vi.fn<Exec>(async (cmd) => {
      if (cmd !== "nice") throw new Error("unknown argument: -ac");
      return "Hey Milo.";
    });
    const failed = vi.fn();
    expect(await transcribeLocal("/t/a.wav", { ...o, exec, quick: true, onQuickFail: failed })).toBe("Hey Milo.");
    expect(exec.mock.calls.map((c) => c[0])).toEqual(["/x/milo-whisper", "nice"]);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(quickState.broken()).toBe(true);
    await transcribeLocal("/t/b.wav", { ...o, exec, quick: true, onQuickFail: failed });
    expect(exec.mock.calls.map((c) => c[0])).toEqual(["/x/milo-whisper", "nice", "nice"]); // straight to the normal way
    expect(failed).toHaveBeenCalledTimes(1);
  });
  it("a slow Mac (time-out) is not a refusal: the error goes up, the quick settings stay", async () => {
    const exec = vi.fn<Exec>(async (_c, _a, opts) => {
      await new Promise((r) => setTimeout(r, opts.timeout));
      throw new Error("timeout");
    });
    await expect(transcribeLocal("/t/a.wav", { ...o, exec, quick: true, timeoutMs: 60 })).rejects.toThrow();
    expect(exec).toHaveBeenCalledTimes(1);
    expect(quickState.broken()).toBe(false);
  });
});

describe("the wake check asks for the quick way", () => {
  it("checkWake passes quick=true to the on-device tool", async () => {
    const run = vi.fn(async () => "Hey Milo.");
    const local = { ready: () => true, prepare: () => {}, run } as unknown as LocalEars;
    expect(await checkWake(Buffer.alloc(44 + 32000), { local, tmpDir: "/tmp/milo-wake-test" })).toBe("woke_alone");
    expect(run.mock.calls[0][3]).toBe(true);
  });
  it("Dec 7, Jake's Mac: once the quick way has heard words on this Mac (any launch), noise never switches it off", async () => {
    quickState.trust(); // remembered from an earlier launch
    const exec = vi.fn<Exec>(async (cmd) => (cmd === "nice" ? "you know what I mean" : ""));
    const failed = vi.fn();
    for (const f of ["/t/a.wav", "/t/b.wav", "/t/c.wav"]) expect(await transcribeLocal(f, { ...o, exec, quick: true, onQuickFail: failed })).toBe("");
    expect(quickState.broken()).toBe(false);
    expect(failed).not.toHaveBeenCalled();
    expect(exec.mock.calls.every(([cmd]) => cmd !== "nice")).toBe(true); // and the student never waits on the slow way
  });
  it("the first time the quick way hears words, the caller is told once (so it can remember it)", async () => {
    const exec = vi.fn<Exec>(async () => "Hey Milo.");
    const proven = vi.fn();
    await transcribeLocal("/t/a.wav", { ...o, exec, quick: true, onQuickProven: proven });
    await transcribeLocal("/t/b.wav", { ...o, exec, quick: true, onQuickProven: proven });
    expect(proven).toHaveBeenCalledTimes(1);
    expect(quickState.proven()).toBe(true);
  });
});
