// Dec 22 live test (Jake's Mac, part B build 7c38ce4), PR E "email and answers": the renderer side.
// Tests only (a separate builder makes them pass and never edits them). HIGH risk: these guard what sends mail.
// App's real microphone effect, routeRef, routeNow, googleVoice and startDraft run on recorders (liveAppHarness.ts,
// copied from roomWordHoles). Nothing is ever sent: window.milo.google is recorders.
//
// Names the builder adds (match exactly):
//   commands.ts     export function isSendIt(text: string): boolean
//   preload/global  window.milo.google.sendOpen(): Promise<GoogleReply & { needAddress?: string; changedTo?: string }>
//                   window.milo.google.draft(request: string, opts?: { blank?: boolean })
//   the draft reply for a web draft he can send: { ok: true, opened: true, sendable: true, to, subject, text }
//   the line with nothing to send: "I don't have an email ready to send. Who should I write to?"
import { afterEach, describe, expect, it, vi } from "vitest";
import * as commands from "../src/renderer/commands";
import { parseGoogle } from "../src/renderer/decide";
import { AUTO_GO_CHANGE_MS, AUTO_GO_MS, autoGoMs, cardStep, type Card } from "../src/renderer/listenFlow";
import { ProgressWatch } from "../src/renderer/progressLine";
import { declOf, evalApp, flush, mount, namedLine, pttLine, roads, roomLine, setMode, settle, type World } from "./liveAppHarness";

const NOTHING = "I don't have an email ready to send. Who should I write to?";
const YES_HOW = "To do that, press the mic and say yes.";
const ME = "jake@tcu.edu";
const ASK = `It's written and open in Gmail, to you, subject "zebra budget". Want me to send it?`;
const DRAFT_LINE = "Draft an email to myself in Gmail saying test.";

afterEach(() => void vi.useRealTimers());

// ---- helpers --------------------------------------------------------------------------------------------------------
type Reply = Record<string, unknown>;
type Google = { draft: Reply | Reply[]; sendOpen: Reply | Reply[] };
const WEB: Reply = { ok: true, opened: true, sendable: true, to: ME, subject: "zebra budget", body: "test", text: ASK };
const SENT: Reply = { ok: true, text: "Sent." };
const next = (r: Reply | Reply[]) => (Array.isArray(r) ? (r.length > 1 ? r.shift()! : r[0]) : r);
/** A world with the Gmail calls recorded. */
const world = async (g: Partial<Google> = {}) => {
  const w = await mount();
  w.env.isFrustrated = () => false; // (App's rephrase detector reads a helper this harness can't load)
  const answers: Google = { draft: WEB, sendOpen: SENT, ...g };
  const rec = (what: string, ret: () => unknown) => async (...args: unknown[]) => {
    w.log.push({ what, args });
    return ret();
  };
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  milo.google = {
    draft: rec("g_draft", () => next(answers.draft)),
    sendOpen: rec("g_send_open", () => next(answers.sendOpen)),
    send: rec("g_send", () => SENT),
    eventParse: rec("g_event_parse", () => ({ ok: true, ev: { title: "Dinner", start: "2026-12-25T19:00" }, text: "Add dinner?" })),
    eventAdd: rec("g_event_add", () => ({ ok: true, text: "Added it." })),
  };
  return w;
};
const drafts = (w: World) => w.calls("g_draft");
const sends = (w: World) => w.calls("g_send_open");
const apiSends = (w: World) => w.calls("g_send");
const said = (w: World) => w.calls("say").map((a) => String(a[0]));
const bubbles = (w: World) => w.calls("bubble").map((a) => a[0]).filter((b) => typeof b === "string") as string[];
const DONE = new WeakMap<World, Set<unknown[]>>();
const finish = async (w: World) => {
  if (!DONE.has(w)) DONE.set(w, new Set());
  await settle(w, DONE.get(w));
  await flush();
};
const lineNo = new WeakMap<World, number>();
const n = (w: World) => {
  const i = lineNo.get(w) ?? 0;
  lineNo.set(w, i + 1);
  return i;
};
/** The student's own press (push-to-talk): surely theirs. */
const press = async (w: World, text: string) => {
  await later(6_000); // (a student waits a moment: a line right on the heels of the last one is joined to it)
  await setMode(w.e, "once", { auto: true });
  await flush();
  await pttLine(w, text, n(w));
  await finish(w);
};
/** A line with no press and no name, on the mic he reopened. */
const room = async (w: World, text: string) => {
  await later(6_000);
  await setMode(w.e, "once", { auto: true });
  await flush();
  await roomLine(w, text, n(w));
  await finish(w);
};
const later = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
/** A web draft is up and he has asked "Want me to send it?". */
const drafted = async (g: Partial<Google> = {}) => {
  const w = await world(g);
  await press(w, DRAFT_LINE);
  expect(drafts(w).length, `the draft was asked for: ${roads(w)}`).toBe(1);
  return w;
};

// =====================================================================================================================
// The real conversation
// =====================================================================================================================
describe("the real conversation: draft, 45 s, 'Yes. Send it.' sends once and never drafts twice", () => {
  it.each(["Yes. Send it.", "yes, send", "send it", "yes sand", "hit send for me"])("pressed '%s'", async (line) => {
    const w = await drafted();
    await later(45_000);
    await press(w, line);
    expect(sends(w).length, `sent once: ${roads(w)}`).toBe(1);
    expect(drafts(w).length, "never drafted again").toBe(1);
    expect(apiSends(w)).toEqual([]);
    expect(said(w)).toContain("Sent.");
  });
  it("'Milo hit send for me.' (name heard) sends it, and never becomes a web task", async () => {
    const w = await drafted();
    await later(45_000);
    await namedLine(w, "Milo hit send for me.", n(w));
    await finish(w);
    expect(sends(w).length, `sent once: ${roads(w)}`).toBe(1);
    expect(w.calls("runTask"), "no generic web task").toEqual([]);
    expect(drafts(w).length).toBe(1);
  });
  it("typed 'hit send for me' (routeRef, before the router) sends it", async () => {
    const w = await drafted();
    await later(45_000);
    w.env.turnTrusted.current = true;
    (w.env.routeRef.current as (t: string, spoken: boolean) => void)("hit send for me", false);
    await finish(w);
    expect(sends(w).length, `sent once: ${roads(w)}`).toBe(1);
    expect(w.calls("getRoute"), "the router is never asked").toEqual([]);
    expect(w.calls("runTask")).toEqual([]);
  });
  it("with a 'Got it' card up, a pressed 'send it' is about the live draft, not the card", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.pendingRef.current = { text: "open my notes", sure: true, needsOk: false, started: Date.now(), unfinished: false };
    await setMode(w.e, "once", { auto: true });
    await flush();
    await pttLine(w, "send it", n(w));
    expect(sends(w).length, roads(w)).toBe(1);
    expect(w.calls("confirmPending"), "the card was not run by it").toEqual([]);
  });
  it("saying it twice sends once", async () => {
    const w = await drafted();
    await later(20_000);
    await press(w, "send it");
    await later(2_000);
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
    expect(drafts(w).length, "the second one replays nothing").toBe(1);
    expect(said(w)).toContain(NOTHING);
  });
  it("after 'no', a later 'send it' sends nothing", async () => {
    const w = await drafted();
    await press(w, "no");
    await later(10_000);
    await press(w, "send it");
    expect(sends(w)).toEqual([]);
    expect(drafts(w).length).toBe(1);
    expect(said(w).join(" "), "no 'it is in your drafts' promise for a Gmail tab").not.toMatch(/still in your drafts/i);
  });
});

// =====================================================================================================================
// E3: the open draft and its yes
// =====================================================================================================================
describe("E3: a web draft he can send asks and takes a yes", () => {
  it("a pressed 'yes' right after the question sends the open draft once", async () => {
    const w = await drafted();
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
    expect(sends(w)[0], "no arguments: main holds the draft").toEqual([]);
    expect(apiSends(w)).toEqual([]);
  });
  it("a bare yes counts 100 s later", async () => {
    const w = await drafted();
    await later(100_000);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it("a bare yes 130 s later sends nothing (PINS)", async () => {
    const w = await drafted();
    await later(130_000);
    await press(w, "yes");
    expect(sends(w)).toEqual([]);
  });
  it("the two minutes start when he FINISHES saying the question", async () => {
    const w = await world();
    let done!: () => void;
    const slow = new Promise<void>((r) => (done = r));
    w.env.say = (...args: unknown[]) => {
      w.log.push({ what: "say", args });
      return args[0] === ASK ? slow : Promise.resolve();
    };
    await press(w, DRAFT_LINE);
    await later(60_000);
    done();
    await flush();
    await later(100_000);
    await press(w, "yes");
    expect(sends(w).length, `100 s after he stopped talking: ${roads(w)}`).toBe(1);
  });
  it("'send it' still works 5 minutes later (a live open draft lasts 10)", async () => {
    const w = await drafted();
    await later(5 * 60_000);
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it("11 minutes later there is nothing to send, and nothing is replayed", async () => {
    const w = await drafted();
    await later(11 * 60_000);
    await press(w, "send it");
    expect(sends(w)).toEqual([]);
    expect(drafts(w).length).toBe(1);
    expect(said(w)).toContain(NOTHING);
  });
  it("sendable false: no question is waiting, 'yes' and 'send it' send nothing", async () => {
    const w = await drafted({ draft: { ...WEB, sendable: false, text: "I wrote it and opened it in Gmail. Check it and hit Send when you're ready." } });
    await press(w, "yes");
    await press(w, "send it");
    expect(sends(w)).toEqual([]);
    expect(apiSends(w)).toEqual([]);
    expect(said(w)).toContain(NOTHING);
  });
  it("the recipient changed: he asks again, and the next yes sends", async () => {
    const changed = { ok: false, changedTo: "bob@tcu.edu", text: "It's to bob@tcu.edu now. Want me to send it?" };
    const w = await drafted({ sendOpen: [changed, SENT] });
    await press(w, "yes");
    expect(said(w)).toContain(changed.text);
    expect(sends(w).length, "not sent again by itself").toBe(1);
    await later(3_000);
    await press(w, "yes");
    expect(sends(w).length, `the new yes: ${roads(w)}`).toBe(2);
  });
  it("an unconfirmed send is never clicked again by a second yes or 'send it'", async () => {
    const w = await drafted({ sendOpen: { ok: false, text: "I clicked Send but I can't tell if it went. Check your Sent folder." } });
    await press(w, "yes");
    await press(w, "yes");
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
    expect(drafts(w).length).toBe(1);
  });
});

describe("E5: a live Gmail-API draft takes 'send it' the same way", () => {
  const API: Reply = { ok: true, draftId: "d1", to: "bob@x.com", subject: "Hi", text: `I wrote an email to bob@x.com, subject "Hi". It's in your drafts. Want me to send it?` };
  it.each(["hit send for me", "go ahead and send it", "send the email"])("pressed '%s' 45 s later", async (line) => {
    const w = await drafted({ draft: API });
    await later(45_000);
    await press(w, line);
    expect(apiSends(w), roads(w)).toEqual([["d1"]]);
    expect(sends(w)).toEqual([]);
    expect(drafts(w).length).toBe(1);
  });
});

// =====================================================================================================================
// Never from an unsure line
// =====================================================================================================================
describe("an UNSURE yes or 'send it' never sends: one spoken hint, then a bubble", () => {
  it.each(["send it", "yes send it", "hit send for me", "yes", "yes sand"])("'%s' with no press and no name", async (line) => {
    const w = await drafted();
    await later(10_000);
    await room(w, line);
    expect(sends(w), `'${line}' sent: ${roads(w)}`).toEqual([]);
    expect(drafts(w).length, "and replayed nothing").toBe(1);
    expect(said(w).filter((s) => s === YES_HOW)).toEqual([YES_HOW]);
    await room(w, line);
    expect(sends(w)).toEqual([]);
    expect(said(w).filter((s) => s === YES_HOW).length, "said once").toBe(1);
    expect(bubbles(w)).toContain(YES_HOW);
  });
  it("then the student's press sends it", async () => {
    const w = await drafted();
    await room(w, "send it");
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it("a hands-free follow-window 'send it' (heard, not named) never sends", async () => {
    const w = await drafted();
    w.env.inFollow = () => true;
    w.env.followUntil.current = Date.now() + 12_000;
    (w.env.heardRef.current as (t: string, ptt: boolean) => void)("send it", false);
    await finish(w);
    expect(sends(w), roads(w)).toEqual([]);
    expect(drafts(w).length).toBe(1);
  });
});

// =====================================================================================================================
// Nothing to send, and bare go
// =====================================================================================================================
describe("isSendIt with nothing to send never replays anything", () => {
  it.each(["send it", "Yes. Send it.", "hit send for me"])("'%s' after an email command", async (line) => {
    const w = await world();
    w.env.lastCommand.current = "draft an email to bob@x.com saying hi";
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await press(w, line);
    expect(drafts(w), `replayed: ${roads(w)}`).toEqual([]);
    expect(sends(w)).toEqual([]);
    expect(w.calls("runTask")).toEqual([]);
    expect(said(w)).toContain(NOTHING);
  });
});

describe("a bare go never replays an email draft or a calendar event", () => {
  it.each([
    ["draft an email to bob@x.com saying hi", "go"],
    ["draft an email to bob@x.com saying hi", "do it"],
    ["email professor weltman that I'll miss friday", "okay go"],
    ["add dinner to my calendar friday at 7", "go"],
  ])("last command '%s', pressed '%s'", async (cmd, go) => {
    const w = await world();
    w.env.lastCommand.current = cmd;
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await press(w, go);
    expect(drafts(w), roads(w)).toEqual([]);
    expect(w.calls("g_event_parse")).toEqual([]);
    expect(w.calls("route").map((a) => a[0]), "the stored command is not routed").not.toContain(cmd);
  });
  it("PINS: any other recent command is still redone by 'go'", async () => {
    const w = await world();
    w.env.lastCommand.current = "look up who won the 1920 election";
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await press(w, "go");
    expect(w.calls("route").map((a) => a[0]), roads(w)).toContain("look up who won the 1920 election");
  });
});

// =====================================================================================================================
// E2: no address
// =====================================================================================================================
describe("E2: no address: he asks, then drafts with it, or opens it blank", () => {
  const NEED: Reply = { ok: false, needAddress: "Professor Weltman", text: "What's Professor Weltman's email? Or say open it blank." };
  const BLANK: Reply = { ok: true, opened: true, sendable: false, to: "", subject: "Hi", text: "It's open in Gmail with no address. Add it, check it and hit Send when you're ready." };
  const REQ = "email Professor Weltman that I will miss Friday";
  const asked = async () => {
    const w = await world({ draft: [NEED, BLANK] });
    await press(w, REQ);
    expect(drafts(w).length, roads(w)).toBe(1);
    expect(said(w)).toContain(NEED.text);
    return w;
  };
  it("PINS: a pressed address redrafts with it", async () => {
    const w = await asked();
    await press(w, "weltman at tcu dot edu");
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(String(drafts(w)[1][0])).toContain("weltman@tcu.edu");
  });
  it.each(["open it blank", "Open it blank.", "I don't know", "skip"])("pressed '%s' opens it with an empty To", async (line) => {
    const w = await asked();
    await press(w, line);
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(drafts(w)[1], "the same request, blank").toEqual([drafts(w)[0][0], { blank: true }]);
    expect(said(w)).toContain(BLANK.text);
    expect(sends(w)).toEqual([]);
  });
  it("an unsure 'open it blank' opens nothing", async () => {
    const w = await asked();
    await room(w, "open it blank");
    expect(drafts(w).length, roads(w)).toBe(1);
  });
  it("PINS: 'no' cancels", async () => {
    const w = await asked();
    await press(w, "no");
    await press(w, "weltman at tcu dot edu");
    expect(drafts(w).length, roads(w)).toBe(1);
    expect(said(w)).toContain("Okay, never mind the email.");
  });
});

// =====================================================================================================================
// E6: the hands task's yes carries the question
// =====================================================================================================================
describe("E6: taskAnswer sends the exact question he asked along with the yes", () => {
  it("runTask's own ask, then a pressed yes: the second task holds the task, the question and the yes note", async () => {
    const w = await mount();
    delete w.env.runTask; // App's real runTask
    w.env.moveTo = async () => {};
    w.env.home = () => ({ x: 0, y: 0 });
    const tasks: string[] = [];
    const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
    milo.handsAccess = async () => true;
    milo.task = async (t: string) => (tasks.push(t), tasks.length === 1 ? { ok: true, status: "ask", text: "Want me to send it as is?" } : { ok: true, status: "done", text: "Done." });
    await (evalApp("runTask", w.env, w.missing) as (t: string) => Promise<boolean>)("send the email in Gmail");
    expect(w.env.pendingTask.current, `the ask is open (missing: ${[...w.missing].join(", ")})`).toBeTruthy();
    await setMode(w.e, "once", { auto: true });
    await flush();
    await pttLine(w, "yes");
    await settle(w);
    await flush();
    expect(tasks.length, roads(w)).toBe(2);
    expect(tasks[1]).toContain("send the email in Gmail");
    expect(tasks[1]).toContain("Want me to send it as is?");
    expect(tasks[1]).toContain("The student said yes");
  });
});

// =====================================================================================================================
// E8: silent actions settle the progress line
// =====================================================================================================================
describe("E8: after a silent action there is no 'Thinking it over'", () => {
  const withProgress = async () => {
    const w = await mount();
    const shown: string[] = [];
    w.env.progress = {
      current: new ProgressWatch({ setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as number), show: (l) => shown.push(l) }),
    };
    return { w, shown };
  };
  const run = async (w: World, text: string) => {
    const d = declOf("runPending")!.replace(/^const runPending = /, "").replace(/;\s*$/, "");
    (evalApp(d, w.env, w.missing) as (t: string, s?: boolean) => void)(text, true);
    await flush();
    await later(5_000);
  };
  it.each([
    ["close study", { kitApp: "study" }, "kit_close"],
    ["make it smaller", { kitApp: "study" }, ""],
    ["save that to my notes", {}, ""],
  ])("'%s'", async (text, env, did) => {
    const { w, shown } = await withProgress();
    Object.assign(w.env, env);
    if (text.startsWith("save")) w.env.lastAnswer = () => "an answer";
    await run(w, text);
    if (did) expect(w.calls(did).length, roads(w)).toBe(1);
    expect(w.calls("getRoute"), "it was a quick action").toEqual([]);
    expect(shown, "no progress line after the thing is done").toEqual([]);
  });
});

// =====================================================================================================================
// E5: isSendIt (pure)
// =====================================================================================================================
describe("E5: isSendIt, whole lines only", () => {
  const isSendIt = (t: string) => (commands as unknown as { isSendIt: (t: string) => boolean }).isSendIt(t);
  it.each([
    "send it", "Send it.", "yes send it", "Yes. Send it.", "yes, send", "send", "hit send", "hit send for me", "press send", "click send",
    "go ahead and send it", "send the email", "send that email", "send this", "send it now", "please send it", "send it please", "okay send it", "Milo hit send for me.",
  ])("yes: %s", (t) => expect(isSendIt(t)).toBe(true));
  it.each([
    "send it to Bob", "send it tomorrow", "don't send it", "Don't send it.", "do not send", "send my essay to turnitin", "did you send it", "Did you send it?",
    "no don't send it", "wait don't send it", "never send it", "send it after class", "should I send it", "can you send it to my professor",
    "send me the notes", "send a text to mom", "send an email to Bob", "hit send on my discussion post", "press submit", "he told me to send it", "send it back", "sand", "",
  ])("no: %s", (t) => expect(isSendIt(t)).toBe(false));
});

// =====================================================================================================================
// E7: reconnect
// =====================================================================================================================
describe("E7: parseGoogle reads reconnect phrases as connect", () => {
  it.each([
    "Reconnecting to Google Docs.", "reconnect google", "reconnect my google account", "reconnect gmail", "reconnect google calendar",
    "connecting to google drive", "reconnect to google slides", "reconnect google sheets", "sign back in to google", "sign back in to google docs",
    "Milo, reconnect Google.",
  ])("connect: %s", (t) => expect(parseGoogle(t)).toEqual({ do: "connect" }));
  it("PINS", () => expect(parseGoogle("connect google")).toEqual({ do: "connect" }));
  it.each([
    "reconnect the wifi", "connect google docs to notion", "reconnect google drive to notion", "how do I connect google", "how do I reconnect google",
    "I was reconnecting with an old friend", "reconnect my airpods",
  ])("not: %s", (t) => expect(parseGoogle(t)).not.toEqual({ do: "connect" }));
});

// =====================================================================================================================
// E9: one app open or close waits 1 s
// =====================================================================================================================
describe("E9: opening or closing ONE app waits 1 s", () => {
  it.each([
    ["Open messages.", "task"], ["open spotify", "task"], ["close spotify", "task"], ["close study", "close"], ["close study", "kit"], ["open messages", "kit"],
  ])("'%s' (%s)", (t, kind) => expect(autoGoMs(t, { kind })).toBe(AUTO_GO_MS));
  it.each([
    "open my email and send the draft", "close all my tabs", "open it and delete it", "quit without saving", "open my essay and fix it",
    "close spotify and delete my playlist", "open messages and send mom hi", "open canvas and submit my quiz", "open messages then reply to Sam",
  ])("the look-alike '%s' waits 4 s", (t) => expect(autoGoMs(t, { kind: "task" })).toBe(AUTO_GO_CHANGE_MS));
  it("only once the router answered task, close or kit", () => {
    expect(autoGoMs("open messages")).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("open messages", { kind: "task", failed: true })).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("open messages", { kind: "sweep" })).toBe(AUTO_GO_CHANGE_MS);
  });
  const card = (extra: Record<string, unknown>) => ({ text: "open messages", started: 0, unfinished: false, ...extra }) as Card;
  it("the student's own card runs after 1 s", () => {
    expect(cardStep(card({ sure: true }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("run");
  });
  it("an unsure card keeps today's rule: still counting at 1.1 s", () => {
    expect(cardStep(card({ sure: false }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("count");
  });
  it("PINS: a card that needs the student's OK still asks", () => {
    expect(cardStep(card({ needsOk: true }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("confirm");
  });
});

// =====================================================================================================================
// Nothing personal in the new logs
// =====================================================================================================================
describe("no renderer log carries the address or the subject", () => {
  it("draft, unsure send, send: bb never sees them, nor the unsure line's words", async () => {
    const w = await drafted();
    await room(w, "hit send for me");
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
    const logs = JSON.stringify(w.calls("bb"));
    expect(logs).not.toContain(ME);
    expect(logs).not.toContain("zebra budget");
    const beforePress = w.calls("bb").findIndex((a) => a[0] === "heard" && (a[1] as { trusted?: boolean }).trusted && /^send it$/.test(String((a[1] as { text?: string }).text)));
    expect(JSON.stringify(w.calls("bb").slice(0, beforePress)), "the room line's words are never logged").not.toContain("hit send");
  });
});
