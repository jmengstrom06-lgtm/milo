// The listening side of hold-to-talk: a push-to-talk that is given up sends nothing at all.
import { describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

import { Ears } from "../src/renderer/ears";

const FRAME = 1024;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};

describe("cancelOnce", () => {
  it("a push-to-talk line given up mid-word is never sent, and the next one still works", async () => {
    const e = new Ears();
    const utts: unknown[] = [];
    e.onUtterance = (w) => void utts.push(w);
    e.mode = "once";
    feed(e, 12, tone(0.2)); // talking
    e.cancelOnce();
    expect(e.mode).not.toBe("once");
    feed(e, 40, () => new Float32Array(FRAME));
    await new Promise((r) => setTimeout(r, 0));
    expect(utts).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
    // pressed again: a normal push-to-talk line goes through
    e.mode = "once";
    feed(e, 18, tone(0.2));
    e.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(utts.length).toBe(1);
  });
  it("does nothing when not in push-to-talk", () => {
    const e = new Ears();
    e.mode = "always";
    e.cancelOnce();
    expect(e.mode).toBe("always");
  });
});

describe("review, Dec 9: the mic turned off while it is still opening", () => {
  it("is let go of when the open finishes (a quick tap never leaves the Mac's mic captured)", async () => {
    let stopped = 0, opened = 0;
    let finish: () => void = () => {};
    const node = () => ({ connect: () => node(), disconnect: () => {}, type: "", frequency: { value: 0 }, onaudioprocess: null });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { mediaDevices: { getUserMedia: () => new Promise((res) => (finish = () => (opened++, res({ getTracks: () => [{ stop: () => void stopped++ }] })))) } },
    });
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
      destination = {};
      createMediaStreamSource = node;
      createBiquadFilter = node;
      createChannelMerger = node;
      createScriptProcessor = node;
      close = async () => {};
    };
    const e = new Ears();
    const states: string[] = [];
    e.onState = (s) => void states.push(s);
    const opening = e.setMode("once"); // the talk key went down: the mic starts opening (slow)
    await e.setMode("off"); // let go at once: turned off before the open finished
    finish(); // now the mic answers
    await opening;
    expect(opened).toBe(1);
    expect(stopped).toBe(1); // let go of again
    expect(e.mode).toBe("off");
    expect(states).not.toContain("waiting"); // it never says it is listening
  });
});
