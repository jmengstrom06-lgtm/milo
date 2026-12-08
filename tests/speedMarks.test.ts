import { readFileSync } from "node:fs";
import { join } from "node:path";
// Dec 7 spec, add-on D: the log marks the moments that matter (name_heard, name_confirmed, stream_open, first_word,
// scroll_stop, box_redrawn, box_missing), and `npm run presence` turns a session's log into PASS or FAIL.
// This runs on every change and every night, free: a fake engine, a fake whisper, a fake cloud. No AI, no network.
// It fails if the name takes over 0.6 s to confirm, if any box is missing, or if anything is sent before the name
// is confirmed on this Mac.
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { EARLY_OPEN_MAX_MIN, EARLY_OPEN_MS, Ears, type EngineReply } from "../src/renderer/ears";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { speedChecks, verdict, TARGETS } = require("../tools/presence-report.cjs") as {
  speedChecks: (evs: Record<string, unknown>[]) => { name: string; ok: boolean | null; n: number; worst: number | null }[];
  verdict: (c: { name: string; ok: boolean | null }[]) => string;
  TARGETS: Record<string, number>;
};

type Wake = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy";
const FRAME = 1024;
const voice = () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, k: number, mk: () => Float32Array) => {
  for (let i = 0; i < k; i++) {
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const flux = (e: Ears, ev: Record<string, unknown>) => (e as unknown as { handleFlux: (x: unknown) => void }).handleFlux(ev);
/** Ears with an engine that hears a probable "Milo" in frame 15, and a whisper check the test answers. */
function ears(check: () => Promise<Wake>, kind: "strict" | "unsure" = "unsure") {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  // everything in the order it happened: the log marks, and every time the cloud was touched
  const order: string[] = [];
  let addressed = false;
  e.isAddressed = () => addressed;
  e.onDebug = (ev) => void order.push(ev);
  e.onWake = (_alone, fuzzy) => void (!fuzzy && (addressed = true));
  e.onWakeRefused = () => void (addressed = false);
  cloud.open.mockImplementation(async () => (order.push("CLOUD_OPEN"), true));
  cloud.audio.mockImplementation(() => void order.push("CLOUD_AUDIO"));
  cloud.close.mockImplementation(() => void order.push("CLOUD_CLOSE"));
  e.wakeCheck = vi.fn(check) as Ears["wakeCheck"];
  const at = 14 * FRAME + 10;
  e.wakeEngine = vi.fn((pcm: ArrayBuffer, from: number): Promise<EngineReply> => Promise.resolve({ ok: true, hit: at >= from && at < from + pcm.byteLength / 4 ? { kind, score: 0.9, at } : null }));
  e.wakeEngineReset = () => {};
  return { e, order };
}
beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockReset();
  cloud.open.mockImplementation(async () => true);
  store.clear();
});

describe("the marks, in order, and nothing sent before the name is confirmed", () => {
  for (const kind of ["unsure", "strict"] as const) {
    it(`${kind} hit: name_heard, then (only after whisper on this Mac says yes) name_confirmed, the connection, stream_open, first_word`, async () => {
      let answer!: (r: Wake) => void;
      const { e, order } = ears(() => new Promise<Wake>((r) => (answer = r)), kind);
      feed(e, 4, quiet);
      await flush();
      feed(e, 11, voice); // the hit is in frame 15
      await flush();
      feed(e, 6, voice); // still talking while whisper checks
      await flush();
      expect(order).toContain("name_heard");
      // whisper has not answered: the connection was got ready (Dec 7, Jake's decision), and NOTHING has left the Mac
      expect(order.filter((x) => /^(CLOUD_OPEN|CLOUD_AUDIO|stream_early|stream_open|audio_out|first_word|name_confirmed)$/.test(x))).toEqual(["stream_early", "CLOUD_OPEN"]);
      answer("woke");
      await flush();
      feed(e, 2, voice);
      await flush();
      flux(e, { type: "update", turn: 0, text: "what", confidence: 1 });
      flux(e, { type: "update", turn: 0, text: "what is", confidence: 1 });
      const marks = order.filter((x) => /^(name_heard|stream_early|name_confirmed|stream_open|audio_out|first_word)$/.test(x));
      expect(marks).toEqual(["name_heard", "stream_early", "name_confirmed", "audio_out", "stream_open", "first_word"]); // (first_word once)
      // the first sound leaves only after the confirm, and the connection that was got ready was not closed in between
      expect(order.indexOf("CLOUD_AUDIO")).toBeGreaterThan(order.indexOf("name_confirmed"));
      expect(order.slice(0, order.indexOf("CLOUD_AUDIO"))).not.toContain("CLOUD_CLOSE");
    });
  }
  it("whisper says no: no name_confirmed, no connection, no audio, no words", async () => {
    const { e, order } = ears(async () => "no");
    feed(e, 4, quiet);
    await flush();
    feed(e, 20, voice);
    await flush();
    feed(e, 40, quiet);
    await flush();
    expect(order).toContain("name_heard");
    // got ready, never used, and closed the moment whisper said no
    expect(order.filter((x) => /^(CLOUD_OPEN|CLOUD_CLOSE|CLOUD_AUDIO|stream_open|audio_out|first_word|name_confirmed)$/.test(x))).toEqual(["CLOUD_OPEN", "CLOUD_CLOSE"]);
    expect(order).toContain("stream_early_closed");
  });
  it("whisper never answers: the connection that was got ready is closed by itself after 5 s, and nothing was sent", async () => {
    vi.useFakeTimers();
    try {
      const { e, order } = ears(() => new Promise<Wake>(() => {}));
      feed(e, 4, quiet);
      await vi.advanceTimersByTimeAsync(1);
      feed(e, 11, voice);
      await vi.advanceTimersByTimeAsync(1);
      expect(order).toContain("CLOUD_OPEN");
      await vi.advanceTimersByTimeAsync(EARLY_OPEN_MS + 50);
      expect(order).toContain("CLOUD_CLOSE");
      expect(order).not.toContain("CLOUD_AUDIO");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a room of sound-alikes can't keep a connection open: at most 6 are got ready in a minute", () => {
    const src = require("node:fs").readFileSync("src/renderer/ears.ts", "utf8") as string;
    const early = src.slice(src.indexOf("private openEarly()"), src.indexOf("private earlyTimeUp()"));
    expect(EARLY_OPEN_MAX_MIN).toBe(6);
    expect(early).toMatch(/if \(this\.earlyTimes\.length >= EARLY_OPEN_MAX_MIN\) return;/);
    expect(early).not.toMatch(/fluxAudio|this\.send\(/); // opening sends nothing
    // audio leaves through send() only, and send() needs a confirmed stream
    expect(src).toMatch(/private send\(frames: Float32Array\[\]\) \{\s+if \(!this\.streaming\) return;/);
    expect(src.match(/this\.streaming = true;/g)?.length).toBe(1); // only startStream
    // muting him or turning hands-free off closes a connection that was got ready
    expect(src).toMatch(/if \(on\) this\.closeEarly\("muted"\);/);
    expect(src).toMatch(/if \(mode !== "always"\) this\.closeEarly\("mode"\);/);
    // ...and one closed while its pass was still being fetched never opens afterwards
    const flux = require("node:fs").readFileSync("src/main/flux.ts", "utf8") as string;
    expect(flux).toMatch(/if \(!auth \|\| shutDown \|\| gen !== closeGen\) \{/);
  });
  it("Dec 7, Jake's run: the name confirmed INSIDE a sentence is marked too, before any sound leaves (it was counted as 'sent early' 6 times)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "renderer", "ears.ts"), "utf8");
    const body = src.slice(src.indexOf("private wokeMidLine("), src.indexOf("/** Turn smart ears"));
    // both ways the line becomes his (only "Milo" then more words; "Milo" with a request) mark the confirm first
    expect(body.match(/this\.mark\("name_confirmed"\)/g)?.length).toBe(2);
    for (const m of body.matchAll(/this\.uttAddressed = true/g)) expect(body.lastIndexOf('this.mark("name_confirmed")', m.index)).toBeGreaterThan(-1);
    expect(body.lastIndexOf('this.mark("name_confirmed")')).toBeLessThan(body.indexOf("this.startStream()"));
  });
  it("the marks carry milliseconds only (never words)", () => {
    const src = require("node:fs").readFileSync("src/renderer/ears.ts", "utf8") as string;
    const mark = src.slice(src.indexOf("private mark(ev:"), src.indexOf("private startStream()"));
    expect(mark).toMatch(/this\.onDebug\(ev, this\.nameAt && now - this\.nameAt < 15_000 \? \{ ms: Math\.round\(now - this\.nameAt\) \} : \{\}\);/);
    expect(mark).not.toMatch(/text|lastPartial|speech/);
  });
});

// A session log as the app writes it (src, ev, at in ms). Only labels and times.
const ev = (at: number, src: string, e: string, d: Record<string, unknown> = {}) => ({ at, src, ev: e, ...d });
const good = [
  ev(0, "ears", "start"),
  ev(400, "ears", "name_heard"),
  ev(850, "ears", "name_confirmed"),
  ev(1000, "ears", "stream_open"),
  ev(1300, "ears", "first_word"),
  ev(4000, "ears", "end"),
  ev(9000, "ears", "start"), // a follow-up with no name
  ev(9700, "ears", "first_word"),
  ev(12000, "app", "scroll_stop"),
  ev(12000, "app", "box_redrawn", { after: "scroll", ms: 190 }),
  ev(20000, "app", "box_watch", { checks: 300, cpu_pct: 1.8 }),
];
const result = (evs: Record<string, unknown>[]) => Object.fromEntries(speedChecks(evs).map((c) => [c.name, c.ok]));

describe("npm run presence: PASS or FAIL from the log", () => {
  it("the targets", () => {
    expect(TARGETS).toEqual({ name_confirmed: 600, first_word: 1200, words_ready: 1000, follow_word: 1000, box_redrawn: 300, box_watch: 3 });
  });
  it("a good session passes every check", () => {
    expect(result(good)).toEqual({ name_confirmed: true, first_word: true, words_ready: true, follow_word: true, box_redrawn: true, box_missing: true, sent_early: true, box_watch: true });
  });
  it("Dec 8: 'Milo' said alone, a breath, then the request: the student's pause is not timed as his delay; the connection being ready is", () => {
    const alone = (open: number) => [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(880, "ears", "wake_check", { result: "woke_alone" }), ev(900, "ears", "name_confirmed"), ev(open, "ears", "stream_open"), ev(3400, "ears", "first_word"), ev(5000, "ears", "end")];
    expect(result(alone(950))).toMatchObject({ name_confirmed: true, first_word: null, words_ready: true }); // (first word 3 s later: they took a breath)
    expect(verdict(speedChecks(alone(950)))).toBe("PASS");
    expect(result(alone(1900))).toMatchObject({ words_ready: false }); // (the connection itself was slow: still a fail)
    expect(verdict(speedChecks(alone(1900)))).toBe("FAIL");
    // the name and the request together are still timed to the first word
    const together = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(880, "ears", "wake_check", { result: "woke" }), ev(900, "ears", "name_confirmed"), ev(950, "ears", "stream_open"), ev(2400, "ears", "first_word")];
    expect(result(together)).toMatchObject({ first_word: false, words_ready: true });
    expect(verdict(speedChecks(good))).toBe("PASS");
  });
  it("FAIL: the name took more than 0.6 s to confirm (Jake's Dec 7 run: about 2.3 s)", () => {
    const slow = good.map((e) => (e.ev === "name_confirmed" ? { ...e, at: 2700 } : e.ev === "stream_open" ? { ...e, at: 2900 } : e.ev === "first_word" && e.at === 1300 ? { ...e, at: 3400 } : e));
    expect(result(slow)).toMatchObject({ name_confirmed: false, first_word: false });
    expect(verdict(speedChecks(slow))).toBe("FAIL");
  });
  it("FAIL: any box_missing", () => {
    const evs = [...good, ev(15000, "app", "box_missing", { part: "B" })];
    expect(result(evs).box_missing).toBe(false);
    expect(verdict(speedChecks(evs))).toBe("FAIL");
  });
  it("FAIL: the connection opened, or a word showed, before the name was confirmed", () => {
    const early = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(500, "ears", "stream_open"), ev(850, "ears", "name_confirmed"), ev(1300, "ears", "first_word")];
    expect(result(early).sent_early).toBe(false);
    expect(verdict(speedChecks(early))).toBe("FAIL");
    const unconfirmed = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(900, "ears", "first_word")];
    expect(result(unconfirmed).sent_early).toBe(false);
    // sound left before the confirm (the connection may be got ready early; sound on it may not)
    const audio = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(420, "ears", "stream_early"), ev(500, "ears", "audio_out"), ev(850, "ears", "name_confirmed")];
    expect(result(audio).sent_early).toBe(false);
    const ready = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(420, "ears", "stream_early"), ev(850, "ears", "name_confirmed"), ev(860, "ears", "audio_out"), ev(870, "ears", "stream_open"), ev(1150, "ears", "first_word")];
    expect(result(ready)).toMatchObject({ sent_early: true, first_word: true });
  });
  it("FAIL: the box took over 300 ms to come back, a follow-up's words took over 1 s, or watching used 3% or more", () => {
    expect(result(good.map((e) => (e.ev === "box_redrawn" ? { ...e, ms: 420 } : e))).box_redrawn).toBe(false);
    expect(result(good.map((e) => (e.at === 9700 ? { ...e, at: 10400 } : e))).follow_word).toBe(false);
    expect(result(good.map((e) => (e.ev === "box_watch" ? { ...e, cpu_pct: 4.2 } : e))).box_watch).toBe(false);
  });
  it("an old log with none of the marks is NOT MEASURED, never a pass by default", () => {
    const old = [ev(0, "ears", "start"), ev(2000, "ears", "end")];
    expect(verdict(speedChecks(old))).toBe("NOT MEASURED");
  });
  it("a dropped name (whisper said no) doesn't make the next line's words look early", () => {
    const evs = [ev(0, "ears", "start"), ev(400, "ears", "name_heard"), ev(900, "ears", "dropped"), ev(5000, "ears", "start"), ev(5600, "ears", "first_word")];
    expect(result(evs).sent_early).toBe(true);
  });
});

// Dec 7: a first version kept the pass for live words fresh on a clock while hands-free was on. The real-app smoke
// test (smoke flow "listening") rightly failed it: with hands-free on and nobody saying "Milo", NOTHING about
// listening may go to the cloud, not even a request for a pass. The pass is fetched when the connection is got
// ready, at a probable "Milo" (Jake's decision), and never before.
describe("hands-free on, nobody says Milo: nothing about listening goes to the cloud", () => {
  const fs = require("node:fs") as typeof import("node:fs");
  const flux = fs.readFileSync("src/main/flux.ts", "utf8");
  const main = fs.readFileSync("src/main/main.ts", "utf8");
  it("no clock, no warm-up: the pass is asked for only inside openFlux", () => {
    expect(flux).not.toMatch(/setInterval|keepFluxReady/);
    expect(flux.match(/fluxAuth\(\)/g)?.length).toBe(2); // its definition, and the one call in openFlux
    expect(main).toMatch(/ipcMain\.handle\("milo:wake-prepare", \(\) => void localEars\.prepare\(\)\);/);
  });
  it("openFlux is reached only from the renderer's flux-open (a confirmed wake, or the early connection at a probable name)", () => {
    expect(main.match(/openFlux\(\)/g)?.length).toBe(1);
    const ears = fs.readFileSync("src/renderer/ears.ts", "utf8");
    expect(ears.match(/window\.milo\.fluxOpen\(\)/g)?.length).toBe(2); // startStream and openEarly
  });
});
