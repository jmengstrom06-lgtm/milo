// What the student sees and hears when they talk to Milo hands-free (Dec 4 2026: ~10 s from speaking to anything
// happening, and no sign he was listening). The real mic logic (ears.ts), the real wake flow and card countdown
// (listenFlow.ts) and the real window rules (micPolicy.ts), on a fake clock with a fake on-device check, a fake
// cloud stream and a fake router: $0.
import fs from "node:fs";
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

import { Ears } from "../src/renderer/ears";
import { AUTO_GO_CHANGE_MS, AUTO_GO_MS, autoGoMs, cardStep, changesSomething, GO_AHEAD_MS, MISS_HINT, MissHint, WakeFlow, type Card, type RouteHint } from "../src/renderer/listenFlow";
import { stripWake } from "../src/renderer/commands";
import { FOLLOW_CHAIN_MS, followOpen, followUntilFor } from "../src/renderer/micPolicy";

const FRAME = 1024;
const FRAME_MS = 64;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);

/** The app's wiring (App.tsx "Wire up the microphone once"), with everything outside replaced by fakes. */
function rig(o: { checkMs?: number; routeMs?: number; route?: RouteHint } = {}) {
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const ev: { t: number; what: string }[] = [];
  const mark = (what: string) => void ev.push({ t: at(), what });
  const when = (what: string) => ev.find((x) => x.what === what)?.t ?? -1;
  let mood = "idle";
  let followUntil = 0;
  let lastTrustedAt = 0;
  let card: Card | null = null;
  let route: RouteHint;
  const sentToCloud: string[] = [];
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  let say: "woke" | "woke_alone" | "no" = "no";
  e.wakeCheck = (async () => {
    await new Promise((r) => setTimeout(r, o.checkMs ?? 2200)); // the Dec 4 logs: ~2.2 s per check
    mark(`verdict:${say}`);
    return say;
  }) as Ears["wakeCheck"];
  const wf = new WakeFlow({
    now: () => Date.now(),
    chime: () => mark("chime"),
    listening: () => {
      mood = "listening";
      mark("listening");
    },
    relax: () => {
      if (mood === "listening") mood = "idle";
      mark("relax");
    },
    trust: () => (lastTrustedAt = Date.now()),
    openWindow: (ms) => (followUntil = Math.max(followUntil, followUntilFor({ now: Date.now(), ms, lastTrustedAt }))),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  });
  e.isAddressed = () => followOpen({ now: Date.now(), until: followUntil, lastTrustedAt });
  e.onState = (st) => {
    if (st === "hearing") wf.lineStarted();
  };
  e.onWake = (alone) => wf.wake(alone);
  e.onDropped = () => wf.lineDropped();
  e.onPartial = (t) => mark(`live:${t}`);
  const heard = (text: string, heardWake: boolean) => {
    const goAhead = !heardWake && wf.takeLine();
    mark(`heard:${heardWake ? "wake" : goAhead ? "go-ahead" : "ignored"}`);
    if (!heardWake && !goAhead) return;
    mood = "thinking"; // setPendingCmd (finished-sounding) / handle (direct)
    mark("thinking");
    sentToCloud.push(text);
    card = { text: stripWake(text).rest || text, started: Date.now(), unfinished: false, smart: true }; // the card never holds "Milo,"
    setTimeout(() => (route = o.route ?? { kind: "look", mode: "teach" }), o.routeMs ?? 1600); // getRoute starts with the card
  };
  e.onTranscript = (text, _p, _f, _w, heardWake) => heard(text, !!heardWake);
  e.onUtterance = (_w, _p, _f, heardWake) => heard("(from the cloud transcript)", !!heardWake);
  const tick = setInterval(() => {
    if (!card) return;
    const st = cardStep(card, { now: Date.now(), stillTalking: false, route });
    if (st.do === "count") mark(`count:${st.slow ? st.secondsLeft : "-"}`);
    if (st.do === "run") {
      mark("action");
      card = null;
    }
  }, 80);
  const feed = async (n: number, mk: () => Float32Array) => {
    for (let i = 0; i < n; i++) {
      const f = mk();
      (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
      await vi.advanceTimersByTimeAsync(FRAME_MS);
    }
  };
  const flux = (x: Record<string, unknown>) => (e as unknown as { handleFlux: (ev: unknown) => void }).handleFlux({ turn: 0, confidence: 1, ...x });
  return { e, wf, ev, at, mark, when, feed, flux, sentToCloud, mood: () => mood, wake: (r: typeof say) => (say = r), stop: () => clearInterval(tick) };
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const f of Object.values(cloud)) f.mockClear();
  store.clear();
});
afterEach(() => vi.useRealTimers());

describe("timing, on a fake clock", () => {
  it('"Hey Milo" alone: chime and listening within 300 ms of the wake word being recognised; then 8 s to go ahead', async () => {
    const r = rig();
    r.wake("woke_alone");
    await r.feed(8, voice); // "Hey Milo"
    await r.feed(60, quiet);
    expect(r.when("verdict:woke_alone")).toBeGreaterThan(0);
    expect(r.when("chime") - r.when("verdict:woke_alone")).toBeLessThan(300);
    expect(r.when("listening") - r.when("verdict:woke_alone")).toBeLessThan(300);
    // heard at the first pause: about one check (2.2 s) after "Hey Milo", not after the 1.8 s end-of-line wait too
    expect(r.when("chime")).toBeLessThan(8 * FRAME_MS + 400 + 2200 + 300);
    expect(r.mood()).toBe("listening");
    expect(r.wf.open()).toBe(true);
    expect(cloud.open).not.toHaveBeenCalled(); // "Hey Milo" itself never left the Mac
    expect(r.sentToCloud).toEqual([]);
    r.stop();
  });

  it("the request after it: live words while talking, thinking within 300 ms of stopping, acting within 1.5 s", async () => {
    const r = rig({ routeMs: 1600 }); // the router is slower than the pause: a clear request doesn't wait for it
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    r.wake("no"); // from here the on-device check would say no: the window is what lets the request through
    await r.feed(10, voice); // "teach me how to do this", 2 s after the chime, no "Milo"
    expect(cloud.open).toHaveBeenCalledTimes(1); // streaming only now: the gate is open
    r.flux({ type: "update", text: "teach me how" });
    expect(r.ev.some((x) => x.what === "live:teach me how")).toBe(true);
    await r.feed(12, voice);
    const stopped = r.at(); // end of speech (Flux's end of turn)
    r.flux({ type: "end", text: "teach me how to do this" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(r.ev.some((x) => x.what === "heard:go-ahead")).toBe(true);
    expect(r.when("thinking") - stopped).toBeLessThan(300);
    expect(r.when("action") - stopped).toBeGreaterThanOrEqual(AUTO_GO_MS);
    expect(r.when("action") - stopped).toBeLessThan(1500);
    expect(r.ev.some((x) => /^count:\d/.test(x.what))).toBe(false); // no countdown for a harmless request
    r.stop();
  });

  it("a request that changes something: the long pause, with a visible countdown", async () => {
    const r = rig({ route: { kind: "edit_paper" } });
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    await r.feed(20, voice);
    const stopped = r.at();
    r.flux({ type: "end", text: "fix the grammar in my essay" });
    await vi.advanceTimersByTimeAsync(6000);
    expect(r.when("thinking") - stopped).toBeLessThan(300);
    expect(r.when("action") - stopped).toBeGreaterThanOrEqual(AUTO_GO_CHANGE_MS);
    expect(r.when("action") - stopped).toBeLessThan(AUTO_GO_CHANGE_MS + 200);
    const counts = r.ev.filter((x) => x.what.startsWith("count:")).map((x) => x.what);
    expect(new Set(counts)).toEqual(new Set(["count:4", "count:3", "count:2", "count:1"]));
    r.stop();
  });

  it('"Milo, ..." in one breath: chime the moment the wake word is confirmed, then the line streams (live words)', async () => {
    const r = rig();
    r.wake("woke");
    await r.feed(100, voice); // a long request: the head is checked while they talk
    expect(r.when("chime") - r.when("verdict:woke")).toBeLessThan(300);
    expect(r.mood()).toBe("listening");
    expect(cloud.open).toHaveBeenCalledTimes(1);
    r.flux({ type: "update", text: "Milo, when is my" });
    expect(r.ev.some((x) => x.what === "live:Milo, when is my")).toBe(true);
    const stopped = r.at();
    r.flux({ type: "end", text: "Milo, when is my next stats quiz" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.ev.some((x) => x.what === "heard:wake")).toBe(true);
    expect(r.when("thinking") - stopped).toBeLessThan(300);
    expect(r.when("action") - stopped).toBeLessThan(1500);
    r.stop();
  });

  it("nothing said in the 8 s: he relaxes quietly (no words), and the window is shut", async () => {
    const r = rig();
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    const chimed = r.when("chime");
    await r.feed(Math.ceil(GO_AHEAD_MS / FRAME_MS) + 5, quiet);
    expect(r.when("relax") - chimed).toBeGreaterThanOrEqual(GO_AHEAD_MS);
    expect(r.when("relax") - chimed).toBeLessThan(GO_AHEAD_MS + 200);
    expect(r.mood()).toBe("idle");
    expect(r.ev.filter((x) => x.what === "chime")).toHaveLength(1);
    expect(r.wf.open()).toBe(false);
    // and the next line without "Milo" is room talk again: checked on this Mac, dropped
    r.wake("no");
    cloud.open.mockClear();
    await r.feed(20, voice);
    await r.feed(80, quiet);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(r.sentToCloud).toEqual([]);
    r.stop();
  });

  it("room talk with no wake word: nothing chimes, nothing is shown, nothing is sent", async () => {
    const r = rig();
    await r.feed(8, voice);
    await r.feed(40, quiet);
    await r.feed(150, voice);
    await r.feed(80, quiet);
    expect(r.ev.filter((x) => !x.what.startsWith("verdict:no"))).toEqual([]);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(r.mood()).toBe("idle");
    r.stop();
  });
});

describe("the go-ahead window", () => {
  const flow = () => {
    let timer: (() => void) | null = null;
    const calls: string[] = [];
    const now = { t: 1_000_000 };
    let trusted = 0;
    const wf = new WakeFlow({
      now: () => now.t,
      chime: () => void calls.push("chime"),
      listening: () => void calls.push("listening"),
      relax: () => void calls.push("relax"),
      trust: () => (trusted = now.t),
      openWindow: (ms) => void calls.push(`window:${ms}`),
      setTimer: (fn) => (timer = fn),
      clearTimer: () => (timer = null),
    });
    return { wf, calls, now, fire: () => timer?.(), trustedAt: () => trusted };
  };
  it("one line goes straight through; the one after needs 'Milo' again (room talk can't chain it)", () => {
    const f = flow();
    f.wf.wake(true);
    expect(f.calls).toEqual(["chime", "listening", "window:8000"]);
    f.now.t += 3000;
    expect(f.wf.takeLine()).toBe(true);
    expect(f.wf.takeLine()).toBe(false);
    expect(f.wf.open()).toBe(false);
  });
  it("a request that starts inside the window and ends after it still counts; he doesn't relax mid-sentence", () => {
    const f = flow();
    f.wf.wake(true);
    f.now.t += 7000;
    f.wf.lineStarted();
    f.now.t += 1000;
    f.fire(); // the 8 s are up while they're talking
    expect(f.calls).not.toContain("relax");
    f.now.t += 6000;
    expect(f.wf.takeLine()).toBe(true);
  });
  it("a line that starts after the window is not let through", () => {
    const f = flow();
    f.wf.wake(true);
    f.now.t += GO_AHEAD_MS + 1;
    f.fire();
    expect(f.calls.at(-1)).toBe("relax");
    f.wf.lineStarted();
    expect(f.wf.takeLine()).toBe(false);
  });
  it("a cough inside the window doesn't use it up, and he still relaxes on time", () => {
    const f = flow();
    f.wf.wake(true);
    f.now.t += 7500;
    f.wf.lineStarted();
    f.now.t += 600;
    f.fire();
    expect(f.calls).not.toContain("relax");
    f.wf.lineDropped(); // it was nothing
    expect(f.calls.at(-1)).toBe("relax");
    expect(f.wf.takeLine()).toBe(false);
  });
  it("'Milo, do X' in one breath opens no go-ahead window (the request is already on its way)", () => {
    const f = flow();
    f.wf.wake(false);
    expect(f.calls).toEqual(["chime", "listening"]);
    expect(f.wf.open()).toBe(false);
  });
  it("the window never outlasts the chain limit, and the app opens it only through armFollow after a wake", () => {
    expect(GO_AHEAD_MS).toBeLessThan(FOLLOW_CHAIN_MS);
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/openWindow: \(ms\) => \{\s*armFollow\(ms\);/);
    expect(app).toMatch(/e\.onWake = \(alone\) => \{[\s\S]{0,300}wf\.wake\(alone\);/);
    // the request said in the window is trusted once, without moving the chain's start
    expect(app).toMatch(/if \(goAhead\) turnTrusted\.current = true;\s*else if \(trusted\) trustNow\(\);/);
  });
});

describe("the card's pause", () => {
  it("clear, harmless requests: 1 s", () => {
    for (const t of ["what's due tomorrow", "teach me how to do this.", "help me with this.", "look at problem 37", "look up the causes of the dust bowl", "research photosynthesis", "move to the bottom left", "quiz me on chapter 8", "how do I solve this problem", "can you explain confidence intervals", "when is my next exam"])
      expect(autoGoMs(t), t).toBe(AUTO_GO_MS);
    expect(autoGoMs("problem 37", { kind: "look", mode: "teach" })).toBe(AUTO_GO_MS); // unclear words, but the router says look
  });
  it("anything that changes, fills in or sends something: the long pause", () => {
    for (const t of ["fix the grammar in my essay", "fill in the answers", "do this one for me in the background", "submit it", "send this to my professor", "turn it in", "answer all the questions", "email my advisor", "rewrite the intro", "post my reply to the discussion", "type the answer in", "delete that paragraph", "look at problem 37. Do this one for me"])
      expect(autoGoMs(t), t).toBe(AUTO_GO_CHANGE_MS);
    expect(changesSomething("what's due tomorrow", { kind: "task" })).toBe(true); // the router says it will operate something
    expect(autoGoMs("this one", { kind: "look", mode: "do" })).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("what about this one", { kind: "sweep" })).toBe(AUTO_GO_CHANGE_MS);
  });
  it("not clear yet: waits, and shortens as soon as the router says it's harmless", () => {
    expect(autoGoMs("chapter eight confidence intervals")).toBe(AUTO_GO_CHANGE_MS);
    const card: Card = { text: "chapter eight confidence intervals", started: 0, unfinished: false };
    expect(cardStep(card, { now: 1700, stillTalking: false }).do).toBe("count");
    expect(cardStep(card, { now: 1700, stillTalking: false, route: { kind: "research" } }).do).toBe("run");
  });
  it("still holds while they keep talking, and waits on an unfinished sentence", () => {
    const card: Card = { text: "what's due", started: 0, unfinished: false };
    expect(cardStep(card, { now: 2000, stillTalking: true }).do).toBe("hold");
    expect(card.started).toBe(2000);
    expect(cardStep(card, { now: 2900, stillTalking: false }).do).toBe("count");
    expect(cardStep(card, { now: 3000, stillTalking: false }).do).toBe("run");
    const half: Card = { text: "look up the", started: 0, unfinished: true };
    expect(cardStep(half, { now: 5000, stillTalking: false }).do).toBe("wait");
    expect(cardStep(half, { now: 15001, stillTalking: false }).do).toBe("cancel");
  });
});

describe("the 'didn't catch my name' hint", () => {
  const mine = { level: 0.1, userLevel: 0.1 };
  it("3 lines in a row dropped within a minute at the student's voice level: shown once", () => {
    const h = new MissHint();
    expect(h.dropped({ now: 0, ...mine })).toBe(false);
    expect(h.dropped({ now: 10_000, ...mine })).toBe(false);
    expect(h.dropped({ now: 20_000, ...mine })).toBe(true);
    for (let i = 0; i < 20; i++) expect(h.dropped({ now: 21_000 + i * 2000, ...mine })).toBe(false); // ONE hint, however long it goes on
    expect(MISS_HINT).toBe("Didn't catch my name. Try again or press ⌘⇧Space.");
  });
  it("not for quieter voices (the TV, the next table), and not when the drops are spread out", () => {
    const h = new MissHint();
    for (let i = 0; i < 10; i++) expect(h.dropped({ now: i * 1000, level: 0.03, userLevel: 0.1 })).toBe(false);
    const g = new MissHint();
    for (let i = 0; i < 10; i++) expect(g.dropped({ now: i * 31_000, ...mine })).toBe(false);
  });
  it("hearing 'Milo' starts the count over and re-arms it", () => {
    const h = new MissHint();
    h.dropped({ now: 0, ...mine });
    h.dropped({ now: 1000, ...mine });
    h.heard();
    expect(h.dropped({ now: 2000, ...mine })).toBe(false);
    expect(h.dropped({ now: 3000, ...mine })).toBe(false);
    expect(h.dropped({ now: 4000, ...mine })).toBe(true);
    h.heard();
    h.dropped({ now: 5000, ...mine });
    h.dropped({ now: 6000, ...mine });
    expect(h.dropped({ now: 7000, ...mine })).toBe(true);
  });
  it("the app shows it as one bubble, from the mic's dropped lines only", () => {
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/e\.onDropped = \(d\) => \{[\s\S]{0,300}missHint\.current\.dropped\([\s\S]{0,200}setBubble\(MISS_HINT\)/);
  });
});

describe("both looks get the states", () => {
  it("listening and thinking are moods; the old look draws them and the new look maps them to listen / think", async () => {
    const { momentFor } = await import("../src/renderer/newmilo/moments");
    const base = { speaking: false, working: false, job: null, micLive: true, muted: false, paused: false, moving: false };
    expect(momentFor({ ...base, mood: "listening" } as never)).toBe("listen");
    expect(momentFor({ ...base, mood: "thinking" } as never)).toBe("think");
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/listening: \(\) => \{\s*setHeard\(null\);\s*setMood\("listening"\);/);
    expect(app).toMatch(/setMood\(unfinished \? "listening" : "thinking"\)/);
    expect(app).toMatch(/setNewMiloLive\(\{ mood,[^}]*micLevel: level/); // the new look's rim follows the mic level
  });
});
