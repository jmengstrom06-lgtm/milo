// Review fixes for hands-free privacy (PR #145): a loud classmate while Milo talks can't bypass the wake check
// (barge-in), room talk inside a follow-up window can't keep opening new windows, words of lines that weren't
// surely for Milo stay out of the log, everyone starts with hands-free off once, and old logs can be deleted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { Ears, WAKE_HEAD } from "../src/renderer/ears";
import { expectMsFor, followOpen, followUntilFor, FOLLOW_CHAIN_MS, migrateHandsFree } from "../src/renderer/micPolicy";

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
const flush = () => new Promise((r) => setTimeout(r, 0));
const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function ears(mode: "always" | "once", check?: () => Promise<"woke" | "no">) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = mode;
  const got = { barge: 0, utts: [] as boolean[] };
  e.onBargeIn = () => void got.barge++;
  e.onUtterance = (_w, _p, _f, heardWake) => void got.utts.push(!!heardWake);
  if (check) e.wakeCheck = check;
  return { e, got };
}
/** Milo starts talking; someone loud talks over him. */
const talkOver = (e: Ears) => {
  e.mute(true);
  e.started();
  feed(e, 14, quiet); // Milo's own loudness is measured first
  feed(e, 6, voice); // then a loud voice over him
};

beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
});

describe("B1: barge-in in hands-free goes through the wake check", () => {
  it("a loud classmate while Milo talks: Milo stops (locally), nothing streams, dropped without 'Milo'", async () => {
    const check = vi.fn(async () => "no" as const);
    const { e, got } = ears("always", check);
    talkOver(e);
    expect(got.barge).toBe(1); // he stopped talking
    feed(e, WAKE_HEAD, voice);
    feed(e, 40, quiet);
    await flush();
    expect(check).toHaveBeenCalled();
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(got.utts).toEqual([]);
  });
  it('"Milo, stop" over him: passes the check, handed on as a wake-word line', async () => {
    const { e, got } = ears("always", async () => "woke");
    talkOver(e);
    feed(e, 10, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.utts).toEqual([true]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("push-to-talk barge-in still streams right away (the student pressed the key)", () => {
    const check = vi.fn(async () => "no" as const);
    const { e, got } = ears("once", check);
    talkOver(e);
    expect(got.barge).toBe(1);
    expect(cloud.open).toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
  it("the app doesn't open a follow-up window on a hands-free barge-in", () => {
    expect(src("src/renderer/App.tsx")).toMatch(/e\.onBargeIn = \(\) => \{[\s\S]{0,700}if \(e\.mode !== "always"\) armFollow\(12000\);/);
  });
});

describe("B2: follow-up windows can't chain from room talk", () => {
  const t0 = 1e12;
  it("a window only counts within the chain limit of the last line surely for Milo", () => {
    expect(FOLLOW_CHAIN_MS).toBeLessThanOrEqual(30_000);
    expect(followOpen({ now: t0 + 5000, until: t0 + 15000, lastTrustedAt: t0 })).toBe(true);
    // re-armed again and again by room lines: still ends at the chain limit
    expect(followOpen({ now: t0 + FOLLOW_CHAIN_MS + 1, until: t0 + 10 * 60_000, lastTrustedAt: t0 })).toBe(false);
    expect(followUntilFor({ now: t0 + 25_000, ms: 15_000, lastTrustedAt: t0 })).toBe(t0 + FOLLOW_CHAIN_MS);
    expect(followUntilFor({ now: t0, ms: 8000, lastTrustedAt: t0 })).toBe(t0 + 8000);
  });
  it("every window in the app is opened through armFollow (trusted lines only) or closed", () => {
    const app = src("src/renderer/App.tsx");
    for (const m of app.matchAll(/followUntil\.current = ([^;\n]+)/g)) {
      expect(m[1], m[0]).toMatch(/^(0|Math\.max\(followUntil\.current, (answerUntil\.current|followUntilFor\(.*\)))\)?$/);
    }
    expect(app).toMatch(/const armFollow = \(ms: number\) => \{\s*if \(!turnTrusted\.current\) return;/);
    expect(app).toMatch(/e\.isAddressed = \(\) => inFollow\(\) \|\| \(!!answerUntil\.current && followOpen\(/);
    // the card no longer re-arms 15 s from any line
    expect(app).toMatch(/function setPendingCmd[\s\S]{0,1200}armFollow\(10000\)/);
    expect(app).not.toMatch(/followUntil\.current = Date\.now\(\) \+/);
  });
  it("a Flux 'start' on a stream left open after the window closed: the stream closes, nothing is heard", () => {
    const { e } = ears("always", async () => "no");
    let addressed = true;
    e.isAddressed = () => addressed;
    feed(e, 6, voice); // inside the window: streams
    expect(cloud.open).toHaveBeenCalledTimes(1);
    (e as unknown as { handleFlux: (x: unknown) => void }).handleFlux({ type: "end", turn: 0, text: "x", confidence: 1 });
    addressed = false;
    cloud.audio.mockClear();
    (e as unknown as { handleFlux: (x: unknown) => void }).handleFlux({ type: "start", turn: 1 });
    expect(cloud.close).toHaveBeenCalled();
    feed(e, 6, voice);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
});

describe("an answer window (expect) never outlasts the chain limit in hands-free", () => {
  const t0 = 1e12;
  it("clamped to the last trusted line + the chain limit; none at all once that's past", () => {
    expect(expectMsFor({ now: t0 + 1000, ms: 12_000, lastTrustedAt: t0, mode: "always" })).toBe(12_000);
    expect(expectMsFor({ now: t0 + 25_000, ms: 12_000, lastTrustedAt: t0, mode: "always" })).toBe(FOLLOW_CHAIN_MS - 25_000);
    expect(expectMsFor({ now: t0 + FOLLOW_CHAIN_MS, ms: 12_000, lastTrustedAt: t0, mode: "always" })).toBe(0);
    // push-to-talk / mic off: the student asked, the full window
    expect(expectMsFor({ now: t0 + 60_000, ms: 12_000, lastTrustedAt: t0, mode: "once" })).toBe(12_000);
  });
  it("the app arms expect only through the clamp", () => {
    const app = src("src/renderer/App.tsx");
    expect(app.match(/\.expect\(/g)).toHaveLength(1);
    expect(app).toMatch(/const exp = expectMsFor\(\{ now: Date\.now\(\), ms: ANSWER_MS \+ 4000, lastTrustedAt: lastTrustedAt\.current, mode: ears\.current\?\.mode \?\? "off" \}\);\s*if \(exp > 0\) ears\.current\?\.expect\(exp\);/);
  });
});

describe("debug clips: only lines surely for Milo", () => {
  it("saveClip is asked for only with the trusted flag", () => {
    const app = src("src/renderer/App.tsx");
    expect(app.match(/window\.milo\.saveClip\(/g)).toHaveLength(1);
    expect(app).toMatch(/if \(trusted\) window\.milo\.saveClip\(wav, true\);/);
  });
});

describe("turning the mic off waits for the audio to stop, without undoing a newer 'on'", () => {
  it("mic turned back on while closing: no late 'off' afterwards", async () => {
    const e = new Ears();
    let done: () => void = () => {};
    (e as unknown as { ctx: unknown }).ctx = { close: () => new Promise<void>((r) => (done = r)) };
    const states: string[] = [];
    e.onState = (st) => void states.push(st);
    const off = e.setMode("off");
    e.mode = "always"; // a newer call turned listening back on meanwhile
    done();
    await off;
    expect(states).not.toContain("off");
  });
  it("a close that never finishes is given up on after 500ms", async () => {
    vi.useFakeTimers();
    try {
      const e = new Ears();
      (e as unknown as { ctx: unknown }).ctx = { close: () => new Promise<void>(() => {}) };
      const states: string[] = [];
      e.onState = (st) => void states.push(st);
      const off = e.setMode("off");
      await vi.advanceTimersByTimeAsync(500);
      await off;
      expect(states).toEqual(["off"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("B3: everyone starts with hands-free off once", () => {
  it("clears the old setting once, then keeps the student's new choice", () => {
    const m = new Map<string, string>([["milo.handsFree", "on"]]);
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(migrateHandsFree(s)).toBe(true);
    expect(m.get("milo.handsFree")).toBeUndefined();
    m.set("milo.handsFree", "on"); // they turned it back on
    expect(migrateHandsFree(s)).toBe(false);
    expect(m.get("milo.handsFree")).toBe("on");
    expect(src("src/renderer/App.tsx")).toMatch(/if \(migrateHandsFree\(localStorage\)\)[^\n]*\n\s*wanted = handsFreeWanted\(/);
  });
});

describe("the log keeps no words after a line that wasn't surely for Milo; old logs deletable on a click", () => {
  let dir = "";
  beforeEach(() => {
    vi.resetModules();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-trust-test-"));
    process.env.MILO_SMOKE = "1";
    process.env.MILO_SMOKE_DATA = dir;
  });
  afterEach(() => {
    delete process.env.MILO_SMOKE;
    delete process.env.MILO_SMOKE_DATA;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("quiet window: every text becomes its length (safe labels kept), ipc lines included", async () => {
    const b = await import("../src/main/blackbox");
    b.log("app", "card_shown", { text: "the quiz is on friday everyone", kind: "chat" });
    b.quietWords(60_000);
    b.log("app", "card_shown", { text: "my roommate said something private", kind: "chat", n: 3 });
    b.log("ipc", "route", { args: ["what my roommate said"], out: { text: "a reply about it" } });
    b.log("app", "ignored_own_echo", { heard: "someone talking", said: "milo talking" });
    const lines = fs.readFileSync(b.LOG_FILE, "utf8");
    expect(lines).toContain("the quiz is on friday everyone"); // before: a line for Milo, logged as usual
    expect(lines).not.toMatch(/roommate|private|a reply about it|someone talking/);
    expect(lines).toMatch(/"kind":"chat","n":3/);
    expect(lines).toMatch(/"text":"\(34 chars\)"/);
  });
  it("quiet window: no words under any key, labels only (steps, why, reason, result included)", async () => {
    const b = await import("../src/main/blackbox");
    b.quietWords(60_000);
    b.log("task", "plan", { steps: ['type "secret words"', "click Send"], why: "call my mom", reason: "she asked me", result: "ok, done it", kind: "chat", status: "ask" });
    b.log("ears", "dropped", { why: "no_wake_word", seconds: 3 });
    const lines = fs.readFileSync(b.LOG_FILE, "utf8");
    expect(lines).not.toMatch(/secret|words|mom|asked|click Send|done it/);
    expect(lines).toMatch(/"kind":"chat","status":"ask"/);
    expect(lines).toMatch(/"why":"no_wake_word","seconds":3/);
  });
  it("quiet window: an allowlist, not a denylist; single words under any other key, at any depth, are lengths", async () => {
    const b = await import("../src/main/blackbox");
    b.quietWords(60_000);
    b.log("app", "convo_rewrite", { from: "Sarah", to: "yes", why: "mom", kind: "rewrite" });
    b.log("app", "card_added", { added: "mom", name: "photosynthesis", topic: "chemistry" });
    b.log("ipc", "route", { out: { say: "Sarah" }, args: [{ value: "mom" }, "biology"] });
    b.log("brain", "why", { why: "grandma", reason: "Jessica", result: "Tuesday", step: "Hamlet", status: "Sarah's" });
    b.log("ears", "dropped", { why: "no_wake_word", seconds: 3 });
    b.log("ears", "wake_check", { result: "no", ms: 900 });
    const lines = fs.readFileSync(b.LOG_FILE, "utf8");
    for (const w of ["Sarah", "yes", "mom", "photosynthesis", "chemistry", "biology", "grandma", "Jessica", "Tuesday", "Hamlet"]) expect(lines, w).not.toContain(w);
    // only code-made labels under label keys survive
    expect(lines).toContain('"kind":"rewrite"');
    expect(lines).toContain('"why":"no_wake_word","seconds":3');
    expect(lines).toMatch(/"ev":"wake_check","result":"no"/);
    expect(b.redactWords({ a: { b: [{ c: "word" }] } })).toEqual({ a: { b: [{ c: "(4 chars)" }] } });
    expect(b.redactWords({ c: "word", control: "word", kind: "two words" })).toEqual({ c: "(4 chars)", control: "(4 chars)", kind: "(9 chars)" });
    expect(b.redactWords({ control: "quit", out: { kind: "chat" } })).toEqual({ control: "quit", out: { kind: "chat" } });
  });
  it("this version's logs say so in their first line (privacy: 2)", async () => {
    const b = await import("../src/main/blackbox");
    const first = JSON.parse(fs.readFileSync(b.LOG_FILE, "utf8").split("\n")[0]);
    expect(first.ev).toBe("session_start");
    expect(first.privacy).toBe(2);
  });
  it("old session logs: only session-*.jsonl without the privacy mark, never this launch's, no folders or links", async () => {
    const b = await import("../src/main/blackbox");
    const logs = path.join(dir, "logs");
    fs.mkdirSync(path.join(logs, "sub"), { recursive: true });
    // dev builds all say version 0.1.0: the version can't tell old from new, the privacy mark can
    const line = (privacy?: number) => JSON.stringify({ src: "main", ev: "session_start", version: "0.1.0", ...(privacy ? { privacy } : {}) }) + "\n";
    fs.writeFileSync(path.join(logs, "session-2026-11-01-00-00-00.jsonl"), line());
    fs.writeFileSync(path.join(logs, "session-2026-11-02-00-00-00.jsonl"), "not json\n");
    fs.writeFileSync(path.join(logs, "session-2026-12-01-00-00-00.jsonl"), line(2));
    const current = path.join(logs, "session-2026-12-03-00-00-00.jsonl");
    fs.writeFileSync(current, line()); // this launch: never offered, whatever it says
    fs.writeFileSync(path.join(logs, "sub", "session-2026-10-01-00-00-00.jsonl"), line());
    fs.writeFileSync(path.join(logs, "notes.txt"), "keep");
    fs.symlinkSync(path.join(logs, "notes.txt"), path.join(logs, "session-2026-09-01-00-00-00.jsonl"));
    expect(b.oldLogCount(logs, current)).toBe(2);
    expect(b.deleteOldLogs(logs, current)).toBe(2);
    expect(fs.readdirSync(logs).sort()).toEqual(["notes.txt", "session-2026-09-01-00-00-00.jsonl", "session-2026-12-01-00-00-00.jsonl", "session-2026-12-03-00-00-00.jsonl", "sub"]);
    expect(fs.readdirSync(path.join(logs, "sub"))).toHaveLength(1);
    expect(fs.readFileSync(path.join(logs, "notes.txt"), "utf8")).toBe("keep");
  });
  it("the app offers both on one card and deletes only on the click", () => {
    const main = src("src/main/main.ts");
    expect(main).toMatch(/milo:clips-info", \(\) => \(\{ count: clipCount\(\), logs: oldLogCount\(\) \}\)/);
    expect(main).toMatch(/milo:clips-delete", \(\) => \{\s*const n = deleteClips\(\);\s*const logs = deleteOldLogs\(\);/);
    expect(main.match(/deleteOldLogs\(/g)).toHaveLength(1);
  });
});

describe("relaunch goes through the capped quit", () => {
  it("app.relaunch(); app.quit() (mic closed, voice freed, 3 s cap)", () => {
    expect(src("src/main/main.ts")).toMatch(/milo:relaunch[\s\S]{0,200}app\.relaunch\(\);\s*app\.quit\(\);/);
  });
});
