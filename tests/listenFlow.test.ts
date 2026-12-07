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
import { AUTO_GO_CHANGE_MS, AUTO_GO_MS, autoGoMs, cardStep, changesSomething, chimeAllowed, CONFIRM_WAIT_MS, GO_AHEAD_LINE_MS, GO_AHEAD_MS, mayConfirm, MISS_HINT, MissHint, WakeFlow, type Card, type RouteHint } from "../src/renderer/listenFlow";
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
  let say: "woke" | "woke_alone" | "woke_fuzzy" | "no" = "no";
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
  e.isAddressed = () => followOpen({ now: Date.now(), until: followUntil, lastTrustedAt }) || wf.open();
  e.onState = (st) => {
    if (st === "off") wf.cancel();
    if (st === "hearing") wf.lineStarted();
  };
  e.onWake = (alone, fuzzy) => wf.wake(alone, fuzzy);
  e.onDropped = () => wf.lineDropped();
  e.onPartial = (t) => mark(`live:${t}`);
  const heard = (text: string, heardWake: boolean) => {
    const goAhead = !heardWake && wf.takeLine();
    mark(`heard:${heardWake ? "wake" : goAhead ? "go-ahead" : "ignored"}`);
    if (!heardWake && !goAhead) return;
    mood = "thinking"; // setPendingCmd (finished-sounding) / handle (direct)
    mark("thinking");
    sentToCloud.push(text);
    card = { text: stripWake(text).rest || text, started: Date.now(), unfinished: false, smart: true, needsOk: goAhead }; // the card never holds "Milo,"
    setTimeout(() => (route = o.route ?? { kind: "look", mode: "teach" }), o.routeMs ?? 1600); // getRoute starts with the card
  };
  e.onTranscript = (text, _p, _f, _w, heardWake) => heard(text, !!heardWake);
  e.onUtterance = (_w, _p, _f, heardWake) => heard("(from the cloud transcript)", !!heardWake);
  const tick = setInterval(() => {
    if (!card) return;
    const st = cardStep(card, { now: Date.now(), stillTalking: false, route });
    if (st.do === "count") mark(`count:${st.slow ? st.secondsLeft : "-"}`);
    if (st.do === "confirm") mark("needs-ok");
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
  return { e, wf, ev, at, mark, when, feed, flux, sentToCloud, trustedAt: () => lastTrustedAt, followUntil: () => followUntil, mood: () => mood, wake: (r: typeof say) => (say = r), stop: () => clearInterval(tick) };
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
    const r = rig({ routeMs: 600 }); // only the router's answer (harmless) shortens the pause; the 1 s counts from the card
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
    r.stop();
  });

  it("a slow router: he waits for its answer (the words alone never shorten the pause), then goes at once", async () => {
    const r = rig({ routeMs: 2000 });
    r.wake("woke");
    await r.feed(100, voice);
    const stopped = r.at();
    r.flux({ type: "end", text: "Milo, look at question 4" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.when("action") - stopped).toBeGreaterThanOrEqual(2000);
    expect(r.when("action") - stopped).toBeLessThan(2200);
    r.stop();
  });

  it("'look at question 4' that the router sends to look/do (fills answers): the long pause, never 1 s", async () => {
    const r = rig({ routeMs: 600, route: { kind: "look", mode: "do" } });
    r.wake("woke");
    await r.feed(100, voice);
    const stopped = r.at();
    r.flux({ type: "end", text: "Milo, look at question 4" });
    await vi.advanceTimersByTimeAsync(6000);
    expect(r.when("action") - stopped).toBeGreaterThanOrEqual(AUTO_GO_CHANGE_MS);
    r.stop();
  });

  it("a go-ahead request the router calls changing never runs on its own: it waits for the student's OK", async () => {
    const r = rig({ routeMs: 600, route: { kind: "look", mode: "do" } });
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    await r.feed(20, voice);
    r.flux({ type: "end", text: "look at question 4" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(r.when("action")).toBe(-1);
    expect(r.ev.some((x) => x.what === "needs-ok")).toBe(true);
    r.stop();
  });

  it("a request that changes something: the long pause, with a visible countdown", async () => {
    const r = rig({ route: { kind: "edit_paper" } });
    r.wake("woke");
    await r.feed(100, voice);
    const stopped = r.at();
    r.flux({ type: "end", text: "Milo, fix the grammar in my essay" });
    await vi.advanceTimersByTimeAsync(6000);
    expect(r.when("thinking") - stopped).toBeLessThan(300);
    expect(r.when("action") - stopped).toBeGreaterThanOrEqual(AUTO_GO_CHANGE_MS);
    expect(r.when("action") - stopped).toBeLessThan(AUTO_GO_CHANGE_MS + 200);
    const counts = r.ev.filter((x) => x.what.startsWith("count:")).map((x) => x.what);
    expect(new Set(counts)).toEqual(new Set(["count:4", "count:3", "count:2", "count:1"]));
    r.stop();
  });

  it('"Milo, ..." in one breath: chime the moment the wake word is confirmed, then the line streams (live words)', async () => {
    const r = rig({ routeMs: 600 });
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
  it("a line that never arrives and is never reported can't hold him forever, or promote a later line", () => {
    const f = flow();
    f.wf.wake(true);
    f.now.t += 7500;
    f.wf.lineStarted();
    f.now.t += 600;
    f.fire(); // 8 s are up mid-line: he waits for that line...
    expect(f.calls).not.toContain("relax");
    f.now.t += GO_AHEAD_LINE_MS;
    f.fire(); // ...but not past the longest a line can be
    expect(f.calls.at(-1)).toBe("relax");
    expect(f.wf.takeLine()).toBe(false);
  });
  it("cancel (mic off, mute, hands-free off, auto-pause, quit): the window is shut and he relaxes", () => {
    const f = flow();
    f.wf.wake(true);
    f.wf.lineStarted();
    f.wf.cancel();
    expect(f.calls.at(-1)).toBe("relax");
    expect(f.wf.open()).toBe(false);
    expect(f.wf.takeLine()).toBe(false);
    f.wf.cancel(); // nothing open: nothing to do
    expect(f.calls.filter((c) => c === "relax")).toHaveLength(1);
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
    expect(app).toMatch(/e\.onWake = \(alone, fuzzy, unproven\) => \{[\s\S]{0,500}wf\.wake\(alone, fuzzy, unproven\);/);
    expect(app).toMatch(/if \(alone && !fuzzy && !unproven\) e\.learnVoice\(\);/); // an unproven wake teaches him nothing
    expect(app).toMatch(/e\.onWakeProven = \(\) => \{\s*if \(!testDeaf\.current\) wf\.proven\(\);/);
    // the request said in the window goes through once, but is NOT a trusted line: no words in the log, no clip,
    // no new windows (a plain follow-window line)
    expect(app).toMatch(/const goAhead = !pushToTalk && !heardWake && !!wakeFlow\.current\?\.takeLine\(\);/);
    expect(app).toMatch(/const trusted = pushToTalk \|\| heardWake;\s*if \(trusted\) trustNow\(\);\s*else \{\s*turnTrusted\.current = false;\s*window\.milo\.quietLog\(60_000\);/);
    expect(app).toMatch(/bb\("heard", \{ \.\.\.\(trusted \? \{ text \} : \{ chars: text\.length \}\)/);
    expect(app).toMatch(/if \(trusted\) window\.milo\.saveClip\(wav, true\)/);
    // and every way the mic goes quiet shuts the window
    expect(app).toMatch(/if \(st === "off"\) wakeFlow\.current\?\.cancel\(\);/);
    expect(app).toMatch(/ears\.current\?\.mute\(true, [^\n]*\n\s*wakeFlow\.current\?\.cancel\(\);/);
  });
});

describe("the card's pause", () => {
  const clear = ["what's due tomorrow", "teach me how to do this.", "help me with this.", "look at problem 37", "look at question 4", "research photosynthesis", "move to the bottom left", "quiz me on chapter 8", "how do I solve this problem"];
  it("before the router answers: always the long pause, however harmless the words sound", () => {
    for (const t of clear) expect(autoGoMs(t), t).toBe(AUTO_GO_CHANGE_MS);
    for (const t of clear) expect(autoGoMs(t, { kind: "chat", failed: true }), t).toBe(AUTO_GO_CHANGE_MS); // the router failed: not an answer
  });
  it("1 s only when the router's answer is on the harmless list", () => {
    for (const k of ["chat", "look", "research", "move", "quiz", "classes"]) expect(autoGoMs("look at question 4", { kind: k, mode: "teach" }), k).toBe(AUTO_GO_MS);
    for (const k of ["task", "sweep", "edit_paper", "discussion", "build", "in_app", "cite", "undo", "kit", "close"]) expect(autoGoMs("look at question 4", { kind: k }), k).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("look at question 4", { kind: "look", mode: "do" })).toBe(AUTO_GO_CHANGE_MS); // fills answers
  });
  it("anything that changes, fills in or sends something: the long pause, whatever the router says", () => {
    for (const t of ["fix the grammar in my essay", "fill in the answers", "do this one for me in the background", "submit it", "send this to my professor", "turn it in", "answer all the questions", "email my advisor", "rewrite the intro", "post my reply to the discussion", "type the answer in", "delete that paragraph", "look at problem 37. Do this one for me"])
      expect(autoGoMs(t, { kind: "chat" }), t).toBe(AUTO_GO_CHANGE_MS);
    expect(changesSomething("what's due tomorrow", { kind: "task" })).toBe(true);
  });
  it("the 1 s counts from when the card appeared: a fast router feels fast, a slow one runs the moment it answers", () => {
    const card: Card = { text: "look at question 4", started: 0, unfinished: false };
    expect(cardStep(card, { now: 400, stillTalking: false, route: { kind: "look", mode: "teach" } }).do).toBe("count");
    expect(cardStep(card, { now: 1000, stillTalking: false, route: { kind: "look", mode: "teach" } }).do).toBe("run");
    expect(cardStep(card, { now: 1700, stillTalking: false }).do).toBe("count"); // no answer yet
    expect(cardStep(card, { now: 1700, stillTalking: false, route: { kind: "research" } }).do).toBe("run");
    expect(cardStep(card, { now: 3999, stillTalking: false }).do).toBe("count");
    expect(cardStep(card, { now: 4000, stillTalking: false }).do).toBe("run"); // the router never answered: the long pause
  });
  it("a go-ahead card: runs on its own only when the router says harmless; otherwise a click or 'Milo, go'", () => {
    const card: Card = { text: "look at question 4", started: 0, unfinished: false, needsOk: true };
    expect(cardStep(card, { now: 5000, stillTalking: false }).do).toBe("wait"); // no answer yet: no countdown either
    expect(cardStep(card, { now: 1000, stillTalking: false, route: { kind: "look", mode: "teach" } }).do).toBe("run");
    for (const route of [{ kind: "look", mode: "do" }, { kind: "task" }, { kind: "edit_paper" }]) {
      expect(cardStep(card, { now: 10_000, stillTalking: false, route }).do, route.kind).toBe("confirm");
      expect(cardStep(card, { now: CONFIRM_WAIT_MS + 1, stillTalking: false, route }).do).toBe("cancel"); // put away, never run
    }
    expect(cardStep({ ...card, text: "submit it" }, { now: 9000, stillTalking: false }).do).toBe("confirm");
    expect(mayConfirm(card, { heardWake: false, pushToTalk: false })).toBe(false); // "go" from the room: no
    expect(mayConfirm(card, { heardWake: true, pushToTalk: false })).toBe(true); // "Milo, go"
    expect(mayConfirm(card, { heardWake: false, pushToTalk: true })).toBe(true);
    expect(mayConfirm({ needsOk: false }, { heardWake: false, pushToTalk: false })).toBe(true); // an ordinary card: as before
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/if \(!mayConfirm\(P, \{ heardWake, pushToTalk \}\)\) \{/);
    expect(app).toMatch(/const needsOk = goAheadTurn\.current \|\|/);
    expect(app).toMatch(/if \(goNow && !needsOk && !soundsUnfinished\(text\)\) return runPending\(text\);/);
    expect(app).toMatch(/if \(!goAhead && \(\(answerUntil\.current/); // no skipping the card from the go-ahead window
  });
  it("still holds while they keep talking; an unfinished sentence runs on its own after a longer beat (Dec 7)", () => {
    const card: Card = { text: "what's due", started: 0, unfinished: false };
    const route = { kind: "classes" };
    expect(cardStep(card, { now: 2000, stillTalking: true, route }).do).toBe("hold");
    expect(card.started).toBe(2000);
    expect(cardStep(card, { now: 2900, stillTalking: false, route }).do).toBe("count");
    expect(cardStep(card, { now: 3000, stillTalking: false, route }).do).toBe("run");
    const half: Card = { text: "look up the", started: 0, unfinished: true };
    expect(cardStep(half, { now: 2000, stillTalking: false }).do).toBe("count"); // the ring runs: never stuck
    expect(cardStep(half, { now: 3500, stillTalking: false }).do).toBe("count"); // never sooner than the finished sentence would (4 s, no route yet)
    expect(cardStep(half, { now: 4000, stillTalking: false }).do).toBe("run");
    const changing: Card = { text: "delete the", started: 0, unfinished: true, needsOk: true };
    expect(["confirm", "wait"]).toContain(cardStep(changing, { now: 9000, stillTalking: false }).do); // a needs-OK card still asks
    for (const text of ["turn in the", "submit the", "delete the"]) {
      const cut: Card = { text, started: 0, unfinished: true };
      expect(cardStep(cut, { now: 3600, stillTalking: false }).do).toBe("confirm"); // a cut-off changing action never runs by itself
    }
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
  it("only lines held for the wake word count (not a dropped line inside a window he opened)", () => {
    const h = new MissHint();
    for (let i = 0; i < 6; i++) expect(h.dropped({ now: i * 1000, ...mine, gated: false })).toBe(false);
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
    expect(app).toMatch(/listening: \(\) => \{\s*setHeard\(null\);\s*(?:setHearingDots\(false\);[^\n]*\s*)?setMood\("listening"\);/);
    expect(app).toMatch(/setMood\(unfinished \? "listening" : "thinking"\)/);
    expect(app).toMatch(/setNewMiloLive\(\{ (?:awaitingNow: awaitingNow\.current, followingNow: followingNow\.current, )?mood,[^}]*micLevel: level/); // the new look's rim follows the mic level
  });
});

describe("review fixes: drops reach the flow through the real mic path; the window dies with the mic; the chime has manners", () => {
  it("a cough inside the go-ahead window (dropped by the mic itself) doesn't use the window up or hold him awake", async () => {
    const r = rig();
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    const chimed = r.when("chime");
    expect(r.wf.open()).toBe(true);
    r.e.setSmart(false); // (the built-in pause detection, so the mic itself ends and drops the sound)
    const left = GO_AHEAD_MS - (r.at() - chimed);
    await r.feed(Math.floor(left / FRAME_MS) - 12, quiet);
    await r.feed(5, voice); // a cough ~0.7 s before the window ends: the mic starts a line
    await r.feed(45, quiet); // ...and drops it as too short, after the 8 s are up
    expect(r.ev.some((x) => x.what.startsWith("heard:"))).toBe(false);
    expect(r.when("relax")).toBeGreaterThan(0); // he relaxed (it used to hang: lineAt stayed set)
    expect(r.mood()).toBe("idle");
    // and a later line can't ride on that cough's slot: it is gated again
    r.wake("no");
    await r.feed(30, voice);
    await r.feed(60, quiet);
    expect(r.sentToCloud).toEqual([]);
    expect(r.wf.takeLine()).toBe(false);
    r.stop();
  });
  it("the mic goes off inside the window (mic off, hands-free off, auto-pause, quit all end there): window shut", async () => {
    const r = rig();
    r.wake("woke_alone");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    expect(r.wf.open()).toBe(true);
    await r.e.setMode("off");
    expect(r.wf.open()).toBe(false);
    expect(r.mood()).toBe("idle");
    expect(r.wf.takeLine()).toBe(false);
    r.stop();
  });
  it("the chime: not with sounds off, Milo's voice off, or in quiet hours", () => {
    const on = { sounds: true, voice: true, quiet: true, quietFrom: 23, quietTo: 8 };
    expect(chimeAllowed({ ...on, hour: 14 })).toBe(true);
    expect(chimeAllowed({ ...on, sounds: false, hour: 14 })).toBe(false);
    expect(chimeAllowed({ ...on, voice: false, hour: 14 })).toBe(false);
    for (const hour of [23, 0, 3, 7]) expect(chimeAllowed({ ...on, hour }), String(hour)).toBe(false);
    expect(chimeAllowed({ ...on, hour: 8 })).toBe(true);
    expect(chimeAllowed({ ...on, quiet: false, hour: 3 })).toBe(true); // quiet hours turned off
    expect(chimeAllowed({ sounds: true, voice: true, quiet: true, quietFrom: 9, quietTo: 17, hour: 12 })).toBe(false);
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/if \(chimeAllowed\(\{ sounds: soundsOn\(\), voice: voiceRef\.current, \.\.\.quietPrefs\.current, hour: new Date\(\)\.getHours\(\) \}\)\) sfx\.chime\(\);/);
  });
});

describe("a misheard name alone ('My low.') is only a guess", () => {
  it("chime, listening and one go-ahead line; lastTrustedAt doesn't move and no follow window opens", async () => {
    const r = rig({ routeMs: 600 });
    r.wake("woke_fuzzy");
    await r.feed(8, voice);
    await r.feed(60, quiet);
    expect(r.when("chime") - r.when("verdict:woke_fuzzy")).toBeLessThan(300);
    expect(r.mood()).toBe("listening");
    expect(r.trustedAt()).toBe(0); // never trusted
    expect(r.followUntil()).toBe(0); // no follow chain opened or extended
    expect(r.wf.open()).toBe(true);
    expect(cloud.open).not.toHaveBeenCalled();
    r.wake("no");
    await r.feed(20, voice); // the request
    r.flux({ type: "end", text: "what's due tomorrow" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.ev.some((x) => x.what === "heard:go-ahead")).toBe(true);
    expect(r.trustedAt()).toBe(0);
    expect(r.wf.open()).toBe(false); // one line only
    r.stop();
  });
  it("'My low... score was a 40' in one line: zero cloud audio for it, nothing reaches the app, no trust", async () => {
    const r = rig({ checkMs: 300 });
    r.wake("woke_fuzzy");
    await r.feed(8, voice);
    await r.feed(6, quiet); // the pause: the name alone is checked
    await r.feed(40, voice); // ...and they go on talking
    await r.feed(60, quiet);
    expect(r.when("chime")).toBeGreaterThan(0);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
    expect(r.sentToCloud).toEqual([]);
    expect(r.ev.some((x) => x.what.startsWith("heard:"))).toBe(false);
    expect(r.trustedAt()).toBe(0);
    r.stop();
  });
  it("the flow itself: fuzzy never calls trust or opens the app's follow window; the exact name does both", () => {
    const calls: string[] = [];
    const mk = () =>
      new WakeFlow({
        now: () => 5000,
        chime: () => void calls.push("chime"),
        listening: () => void calls.push("listening"),
        relax: () => {},
        trust: () => (calls.push("trust"), 5000),
        openWindow: () => void calls.push("window"),
        setTimer: () => 1,
        clearTimer: () => {},
      });
    const f = mk();
    f.wake(true, true);
    expect(calls).toEqual(["chime", "listening"]);
    expect(f.open()).toBe(true);
    calls.length = 0;
    mk().wake(true, false);
    expect(calls).toEqual(["trust", "chime", "listening", "window"]);
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/e\.onWake = \(alone, fuzzy, unproven\) => \{[\s\S]{0,500}wf\.wake\(alone, fuzzy, unproven\);/);
    expect(app).toMatch(/if \(alone && !fuzzy && !unproven\) e\.learnVoice\(\);/); // an unproven wake teaches him nothing
    expect(app).toMatch(/e\.onWakeProven = \(\) => \{\s*if \(!testDeaf\.current\) wf\.proven\(\);/);
    expect(app).toMatch(/e\.needCheck = \(\) => !!pendingRef\.current\?\.needsOk;/);
  });
});

describe("last nits", () => {
  it("misheard names can't open windows back to back: at most one per 30 s (the exact name always can)", () => {
    const calls: string[] = [];
    const now = { t: 100_000 };
    const f = new WakeFlow({
      now: () => now.t,
      chime: () => void calls.push("chime"),
      listening: () => {},
      relax: () => {},
      trust: () => now.t,
      openWindow: () => {},
      setTimer: () => 1,
      clearTimer: () => {},
    });
    f.wake(true, true);
    expect(f.takeLine()).toBe(true); // the one go-ahead line
    now.t += 10_000;
    f.wake(true, true); // another mishearing 10 s later: nothing
    expect(calls).toEqual(["chime"]);
    expect(f.open()).toBe(false);
    now.t += 5000;
    f.wake(true, false); // "Hey Milo", exact: always
    expect(f.open()).toBe(true);
    expect(calls).toEqual(["chime", "chime"]);
    f.close();
    now.t += 15_001; // 30 s after the first guess
    f.wake(true, true);
    expect(f.open()).toBe(true);
  });
  it("the wake gate's new answers show as labels in a quiet log; speech never does", async () => {
    const { redactWords } = await import("../src/main/blackbox");
    for (const v of ["woke_alone", "woke_fuzzy", "busy", "after_name", "mic_closed"]) {
      expect(redactWords({ result: v }), v).toEqual({ result: v });
      expect(redactWords({ why: v }), v).toEqual({ why: v });
    }
    expect(redactWords({ reason: "wake_only" })).toEqual({ reason: "wake_only" });
    expect(redactWords({ why: "my_low_score" })).toEqual({ why: "(12 chars)" });
    expect(redactWords({ result: "what's due tomorrow" })).toEqual({ result: "(19 chars)" });
    expect(redactWords({ text: "woke_fuzzy" })).toEqual({ text: "(10 chars)" });
  });
});
