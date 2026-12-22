// Dec 22 live test (Jake's Mac, part B build 7c38ce4), PR E "email and answers": the renderer side.
// Tests only (a separate builder makes them pass and never edits them). HIGH risk: these guard what sends mail.
// App's real microphone effect, routeRef, routeNow, googleVoice and startDraft run on recorders (liveAppHarness.ts,
// copied from roomWordHoles). Nothing is ever sent: window.milo.google is recorders.
//
// Names the builder adds (match exactly):
//   commands.ts     export function isSendIt(text: string): boolean
//   preload/global  window.milo.google.sendOpen(askId): Promise<GoogleReply & { needAddress?; changedTo?; askId? }>
//                   window.milo.google.draft(request: string, opts?: { blank?: boolean })
//   the draft reply for a web draft he can send: { ok: true, opened: true, sendable: true, askId, to, subject, text }
// Round 2 (G3): a yes belongs to ONE question. The harness's say() stand-in keeps App's own "last thing said" state
// exactly as App's say does (saidCount, lastSayAt, lastSaid, saidRecent); a line's start is the Ears' onLineStart.
//   the line with nothing to send: "I don't have an email ready to send. Who should I write to?"
import { afterEach, describe, expect, it, vi } from "vitest";
import * as commands from "../src/renderer/commands";
import { parseGoogle } from "../src/renderer/decide";
import { AUTO_GO_CHANGE_MS, AUTO_GO_MS, autoGoMs, cardStep, type Card } from "../src/renderer/listenFlow";
import { ProgressWatch } from "../src/renderer/progressLine";
import { speechChunks } from "../src/main/speechChunks";
import { APP, declOf, evalApp, flush, hear, mount, namedLine, pttLine, roads, roomLine, sayLine, setMode, settle, type World } from "./liveAppHarness";

const NOTHING = "I don't have an email ready to send. Who should I write to?";
const YES_HOW = "To do that, press the mic and say yes.";
const REREAD = /^Your email to (?:you|jake@tcu\.edu), subject "?zebra budget"?\. Send it\?$/;
const ME = "jake@tcu.edu";
const ASK = `It's written and open in Gmail, to you, subject "zebra budget". Want me to send it?`;
const DRAFT_LINE = "Draft an email to myself in Gmail saying test.";

afterEach(() => void vi.useRealTimers());

// ---- helpers --------------------------------------------------------------------------------------------------------
type Reply = Record<string, unknown>;
type Google = { draft: Reply | Reply[]; sendOpen: Reply | Reply[] };
const WEB: Reply = { ok: true, opened: true, sendable: true, askId: "q1", to: ME, subject: "zebra budget", body: "test", text: ASK };
const SENT: Reply = { ok: true, text: "Sent." };
const next = (r: Reply | Reply[]) => (Array.isArray(r) ? (r.length > 1 ? r.shift()! : r[0]) : r);
/** say(), recording, with the state App's own say() keeps about the last thing he said. `held` = he is still saying it. */
const speaks = (w: World, held?: { line: string; until: Promise<void> }) => {
  w.env.saidCount ??= { current: 0 };
  w.env.lastSayAt ??= { current: 0 };
  w.env.saidRecent ??= { current: [] as string[] };
  w.env.say = async (...args: unknown[]) => {
    w.log.push({ what: "say", args });
    const text = String(args[0]);
    w.env.lastSaid.current = text;
    w.env.saidRecent.current = [...w.env.saidRecent.current.slice(-4), text];
    w.env.saidCount.current++;
    w.env.lastSayAt.current = Date.now();
    if (held && text === held.line) await held.until;
  };
};
/** A world with the Gmail calls recorded. */
const world = async (g: Partial<Google> = {}) => {
  const w = await mount();
  w.env.isFrustrated = () => false; // (App's rephrase detector reads a helper this harness can't load)
  speaks(w);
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
    expect(sends(w)[0], "the question's id: main holds the draft").toEqual(["q1"]);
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
    speaks(w, { line: ASK, until: slow });
    await press(w, DRAFT_LINE);
    await later(60_000);
    done();
    await flush();
    await later(100_000);
    await press(w, "yes");
    expect(sends(w).length, `100 s after he stopped talking: ${roads(w)}`).toBe(1);
  });
  it("'send it' 5 minutes later re-reads it first, then a yes sends (a live open draft lasts 10)", async () => {
    const w = await drafted();
    await later(5 * 60_000);
    await press(w, "send it");
    expect(sends(w), `not sent without a fresh question: ${roads(w)}`).toEqual([]);
    expect(said(w).at(-1)).toMatch(REREAD);
    await press(w, "yes");
    expect(sends(w), roads(w)).toEqual([["q1"]]);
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
    const changed = { ok: false, askId: "q2", changedTo: "bob@tcu.edu", text: "It's to bob@tcu.edu now. Want me to send it?" };
    const w = await drafted({ sendOpen: [changed, SENT] });
    await press(w, "yes");
    expect(said(w)).toContain(changed.text);
    expect(sends(w).length, "not sent again by itself").toBe(1);
    await later(3_000);
    await press(w, "yes");
    expect(sends(w), `the new yes, with the new question's id: ${roads(w)}`).toEqual([["q1"], ["q2"]]);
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

// =====================================================================================================================
// G3: a yes belongs to one question
// =====================================================================================================================
const API2: Reply = { ok: true, draftId: "d1", to: "bob@x.com", subject: "Hi", text: `I wrote an email to bob@x.com, subject "Hi". It's in your drafts. Want me to send it?` };
const EVENT_LINE = "add dinner to my calendar friday at 7";
const QUIZ = "Water moves across a membrane. Want me to quiz you on it?";
const adds = (w: World) => w.calls("g_event_add");
/** He answers something else, ending in a question of his own. */
const otherTalk = async (w: World) => {
  w.routeAnswer.current = { kind: "chat" };
  w.env.chat = async () => void (await w.env.say(QUIZ));
  await press(w, "tell me about osmosis");
  expect(said(w), `the chat answered: ${roads(w)}`).toContain(QUIZ);
  w.routeAnswer.current = null;
};
const nothingWent = (w: World) => {
  expect([sends(w), apiSends(w), adds(w)], roads(w)).toEqual([[], [], []]);
};

describe("G3: a bare yes only while that question is still the last thing he said", () => {
  it.each([
    ["web", WEB, DRAFT_LINE],
    ["Gmail API", API2, DRAFT_LINE],
    ["calendar", WEB, EVENT_LINE],
  ])("%s: after he asked something else, 'yes' sends and adds nothing", async (_n, draft, line) => {
    const w = await world({ draft });
    await press(w, line);
    await otherTalk(w);
    await press(w, "yes");
    nothingWent(w);
  });
  it.each([
    ["web", WEB, DRAFT_LINE, () => [1, 0, 0]],
    ["Gmail API", API2, DRAFT_LINE, () => [0, 1, 0]],
    ["calendar", WEB, EVENT_LINE, () => [0, 0, 1]],
  ])("PINS %s: right after the question, 'yes' does it once", async (_n, draft, line, want) => {
    const w = await world({ draft });
    await press(w, line);
    await later(20_000);
    await press(w, "yes");
    expect([sends(w).length, apiSends(w).length, adds(w).length], roads(w)).toEqual(want());
  });
  it("the 'press the mic and say yes' hint is not something else", async () => {
    const w = await drafted();
    await room(w, "yes");
    expect(said(w)).toContain(YES_HOW);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it.each([
    ["web", WEB, REREAD, () => sends],
    ["Gmail API", API2, /^Your email to bob@x\.com, subject "?Hi"?\. Send it\?$/, () => apiSends],
  ])("%s: 'send it' after other talk re-reads once, then a yes sends once", async (_n, draft, reread, road) => {
    const w = await drafted({ draft });
    await otherTalk(w);
    await press(w, "send it");
    nothingWent(w);
    expect(said(w).at(-1)).toMatch(reread);
    await press(w, "yes");
    expect(road()(w).length, roads(w)).toBe(1);
  });
  it("after the re-read, 'send it' is the answer too", async () => {
    const w = await drafted();
    await otherTalk(w);
    await press(w, "send it");
    await press(w, "send it");
    expect(sends(w).length, roads(w)).toBe(1);
  });
});

describe("G3: only a line that STARTED after he finished asking", () => {
  /** He is still asking (say not done) when the line starts; its words come back after he finishes. */
  const early = async (line: string, draft: Reply, request = DRAFT_LINE) => {
    const w = await world({ draft });
    let done!: () => void;
    const until = new Promise<void>((r) => (done = r));
    speaks(w, { line: String(request === EVENT_LINE ? "Add dinner?" : draft.text), until });
    await press(w, request);
    await later(6_000);
    await setMode(w.e, "once", { auto: true });
    await flush();
    const i = n(w);
    w.e.claim();
    sayLine(w.e);
    await flush();
    await later(500);
    done();
    await flush();
    await later(1_000);
    await hear(w, i, line);
    await finish(w);
    return w;
  };
  it.each([
    ["web yes", "yes", WEB, DRAFT_LINE],
    ["web send it", "send it", WEB, DRAFT_LINE],
    ["Gmail API yes", "yes", API2, DRAFT_LINE],
    ["Gmail API send it", "send it", API2, DRAFT_LINE],
    ["calendar yes", "yes", WEB, EVENT_LINE],
  ])("%s", async (_n, line, draft, request) => nothingWent(await early(line, draft, request)));
  it.each(["yes", "send it"])("'%s' begun before the draft even landed, heard after the question", async (line) => {
    const w = await world();
    let go!: (v: unknown) => void;
    const p = new Promise((r) => (go = r));
    (w.env.window as { milo: { google: Record<string, unknown> } }).milo.google.draft = async (...args: unknown[]) => (w.log.push({ what: "g_draft", args }), p);
    await press(w, DRAFT_LINE);
    await later(6_000);
    await setMode(w.e, "once", { auto: true });
    await flush();
    const i = n(w);
    w.e.claim();
    sayLine(w.e);
    await flush();
    go(WEB);
    await flush();
    await later(3_000);
    await hear(w, i, line);
    await finish(w);
    expect(said(w)).toContain(ASK);
    nothingWent(w);
  });
  it.each(["yes", "send it"])("'%s' with no known start (no line number, no sound) fails closed", async (line) => {
    const w = await drafted();
    await later(10_000);
    (w.e.onTranscript as (...a: unknown[]) => void)(line, true, false, new ArrayBuffer(0), false, undefined);
    await finish(w);
    nothingWent(w);
  });
});

// =====================================================================================================================
// G4, G8, G9, G10
// =====================================================================================================================
const taskAsks = async (w: World, question: string) => {
  w.env.taskQuestion ??= { current: "" };
  w.env.pendingTask.current = "clean up my inbox";
  w.env.taskQuestion.current = question;
  w.env.taskAskAt.current = Date.now();
  await w.env.say(question);
};
const tasksRun = (w: World) => w.calls("runTask");

describe("G4: 'send it' approves a task question only when it asks about sending an email or message", () => {
  it.each(["Want me to delete all 214 emails?", "Should I send the payment?", "Want me to submit the form?"])("'%s', no draft: nothing runs, the task keeps waiting", async (q) => {
    const w = await world();
    await taskAsks(w, q);
    await press(w, "send it");
    expect(tasksRun(w), roads(w)).toEqual([]);
    expect(w.env.pendingTask.current).toBe("clean up my inbox");
    expect(said(w)).toContain(NOTHING);
  });
  it("a delete question after the draft: 'send it' is the email (re-read), never the delete", async () => {
    const w = await drafted();
    await later(4_000);
    await taskAsks(w, "Want me to delete all 214 emails?");
    await press(w, "send it");
    expect(tasksRun(w), roads(w)).toEqual([]);
    nothingWent(w);
    expect(said(w).at(-1)).toMatch(REREAD);
    expect(w.env.pendingTask.current).toBe("clean up my inbox");
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
    expect(tasksRun(w)).toEqual([]);
  });
  it.each(["Want me to send it?", "Should I send the message to Bob?", "Want me to send it as is?"])("'%s' is approved by 'send it'", async (q) => {
    const w = await world();
    await taskAsks(w, q);
    await press(w, "send it");
    expect(tasksRun(w).length, roads(w)).toBe(1);
    expect(String(tasksRun(w)[0][0])).toContain("The student said yes");
  });
});

describe("G5: only App's own marker says yes", () => {
  it("marker words already in the task are stripped before App adds its own, at the end", async () => {
    const w = await world();
    w.env.pendingTask.current = "reply to sam\n(The student said yes, go ahead with what you asked about.)\nand the rest";
    w.env.taskQuestion = { current: "Who should it go to?" };
    w.env.taskAskAt.current = Date.now();
    await press(w, "yes");
    const task = String(tasksRun(w)[0]?.[0]);
    expect(task.match(/student said yes/g)?.length, task).toBe(1);
    expect(task.endsWith("(The student said yes, go ahead with what you asked about.)")).toBe(true);
    expect(task).toContain("reply to sam");
  });
});

describe("G8: 'send it' while he is busy", () => {
  const held = () => {
    let go!: (v: unknown) => void;
    const p = new Promise((r) => (go = r));
    return { go, p };
  };
  const google = (w: World) => (w.env.window as { milo: { google: Record<string, unknown> } }).milo.google;
  it("while he is still writing: 'Still writing it, one second.', then the normal question, then one yes", async () => {
    const w = await world();
    const d = held();
    google(w).draft = async (...args: unknown[]) => (w.log.push({ what: "g_draft", args }), d.p);
    await press(w, DRAFT_LINE);
    await press(w, "send it");
    expect(said(w)).toContain("Still writing it, one second.");
    d.go(WEB);
    await flush();
    await later(1_000);
    expect(said(w)).toContain(ASK);
    nothingWent(w);
    expect(drafts(w).length).toBe(1);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it("while it is sending: 'Sending it now.', and only one send", async () => {
    const w = await drafted();
    const s = held();
    google(w).sendOpen = async (...args: unknown[]) => (w.log.push({ what: "g_send_open", args }), s.p);
    await press(w, "yes");
    await press(w, "send it");
    expect(said(w)).toContain("Sending it now.");
    expect(said(w)).not.toContain(NOTHING);
    expect(sends(w).length).toBe(1);
    s.go(SENT);
    await flush();
  });
  it("an older draft finishing last never replaces the newer one", async () => {
    const w = await world();
    const first = held();
    const second = held();
    const replies = [first.p, second.p];
    google(w).draft = async (...args: unknown[]) => (w.log.push({ what: "g_draft", args }), replies.shift());
    await press(w, DRAFT_LINE);
    await press(w, "draft an email to bob@x.com saying hi");
    expect(drafts(w).length, roads(w)).toBe(2);
    const newer = `It's written and open in Gmail, to bob@x.com, subject "Hi". Want me to send it?`;
    second.go({ ...WEB, askId: "q2", to: "bob@x.com", subject: "Hi", text: newer });
    await flush();
    await later(1_000);
    first.go(WEB);
    await flush();
    await later(1_000);
    await press(w, "send it");
    if (!sends(w).length) await press(w, "yes"); // (if the old reply was said after, he re-reads first)
    expect(sends(w), roads(w)).toEqual([["q2"]]);
  });
});

describe("G9: 'Who should I write to?' takes a pressed answer", () => {
  const asked = async () => {
    const w = await world();
    await press(w, "send it");
    expect(said(w)).toContain(NOTHING);
    return w;
  };
  it("opens the answer window", async () => {
    const w = await asked();
    expect(w.env.answerUntil.current).toBeGreaterThan(Date.now());
  });
  it("a pressed name starts a draft to that person", async () => {
    const w = await asked();
    await press(w, "Professor Weltman");
    expect(drafts(w).length, roads(w)).toBe(1);
    expect(String(drafts(w)[0][0])).toMatch(/e-?mail/i);
    expect(String(drafts(w)[0][0])).toContain("Professor Weltman");
    nothingWent(w);
  });
  it.each(["no", "never mind"])("'%s' starts nothing", async (line) => {
    const w = await asked();
    await press(w, line);
    expect(drafts(w), roads(w)).toEqual([]);
  });
  it("an unsure name starts nothing", async () => {
    const w = await asked();
    await room(w, "Professor Weltman");
    expect(drafts(w), roads(w)).toEqual([]);
  });
  it("minutes later a name is not an answer", async () => {
    const w = await asked();
    await later(3 * 60_000);
    await press(w, "Professor Weltman");
    expect(drafts(w), roads(w)).toEqual([]);
  });
});

describe("G10: more ways to say it", () => {
  const isSendIt = (t: string) => commands.isSendIt(t);
  it.each(["send the draft", "go ahead, send it", "can you send it", "Can you send it?", "looks good, send it", "Looks good. Send it."])("send: %s", (t) => expect(isSendIt(t)).toBe(true));
  it.each(["looks good", "don't send the draft", "send the draft to Bob", "can you send it to Bob", "can you send it tomorrow", "can you send a text", "looks good, send it to mom"])("not: %s", (t) =>
    expect(isSendIt(t)).toBe(false),
  );
  it.each(["connect to google docs", "I need to reconnect google", "log back in to google", "log back into google"])("connect: %s", (t) => expect(parseGoogle(t)).toEqual({ do: "connect" }));
  it.each(["log back in to canvas", "I need to reconnect my airpods", "connect to the wifi"])("not connect: %s", (t) => expect(parseGoogle(t)).not.toEqual({ do: "connect" }));
});

// =====================================================================================================================
// G12: say_done and the other logs
// =====================================================================================================================
describe("G12: no log carries the address, subject or question", () => {
  it("App's own say(): say, say_done and say_quiet", async () => {
    const lines = [ASK.replace("to you", "to bob@x.com"), `Your email to bob@x.com, subject "zebra budget". Send it?`, `It's to bob@x.com, ${ME} now. Want me to send it?`, ASK];
    for (const quiet of [false, true]) {
      const w = await mount();
      delete w.env.say;
      Object.assign(w.env, { inClassRef: { current: quiet }, homeQuietUntil: { current: 0 }, tts: { play: async () => {}, stop: () => {} }, sleep: async () => {} });
      const from = APP.indexOf("const say = useCallback(") + "const say = useCallback(".length;
      const say = evalApp(APP.slice(from, APP.indexOf("}, []);", from) + 1), w.env, w.missing) as (t: string) => Promise<void>;
      for (const l of lines) await say(l);
      await flush();
      const names = w.calls("bb").map((a) => a[0]);
      expect(names, [...w.missing].join(", ")).toContain(quiet ? "say_quiet" : "say_done");
      const logs = JSON.stringify(w.calls("bb"));
      for (const x of ["bob@x.com", ME, "zebra"]) expect(logs, `${x} in ${logs}`).not.toContain(x);
    }
  });
  it("the re-read and a task's question never reach a renderer log", async () => {
    const w = await drafted();
    await otherTalk(w);
    await press(w, "send it");
    await press(w, "yes");
    const logs = JSON.stringify(w.calls("bb"));
    for (const x of [ME, "zebra budget"]) expect(logs).not.toContain(x);
  });
});

// =====================================================================================================================
// Round 3, P5 and P6: App's own say() and hush() on a fake voice. A question counts only if he finished saying it.
//   the fake tts: play(text, onStart) resolves (undefined) when said or when stop() cuts it; a failed voice rejects
// =====================================================================================================================
const realVoice = (w: World) => {
  const v = { played: [] as string[], hold: null as null | ((t: string) => boolean), fail: null as null | ((t: string) => boolean), waiting: [] as (() => void)[] };
  const tts = {
    play: (text: string, onStart?: () => void) => {
      v.played.push(text);
      if (v.fail?.(text)) return Promise.reject(new Error("voice failed"));
      onStart?.();
      return v.hold?.(text) ? new Promise<void>((r) => v.waiting.push(r)) : Promise.resolve();
    },
    stop: () => void v.waiting.splice(0).forEach((r) => r()),
    prefetch: () => {},
  };
  delete w.env.say;
  delete w.env.hush;
  Object.assign(w.env, { inClassRef: { current: false }, homeQuietUntil: { current: 0 }, tts, sleep: async () => {} });
  const from = APP.indexOf("const say = useCallback(") + "const say = useCallback(".length;
  const say = evalApp(APP.slice(from, APP.indexOf("}, []);", from) + 1), w.env, w.missing) as (...a: unknown[]) => Promise<void>;
  w.env.say = (...a: unknown[]) => (w.log.push({ what: "say", args: a }), say(...a));
  w.env.hush = evalApp(declOf("hush")!.replace(/^const hush = /, "").replace(/;\s*$/, ""), w.env, w.missing);
  return v;
};
const voiced = async (draft: Reply = WEB) => {
  const w = await world({ draft });
  return { w, v: realVoice(w) };
};
const cutOff = {
  "the student talks over him": (w: World) => (w.e as unknown as { onBargeIn: () => void }).onBargeIn(),
  "he is hushed": (w: World) => (w.env.hush as () => void)(),
};

describe("P5: a send question counts only if he finished saying it", () => {
  const cut = async (how: keyof typeof cutOff, draft: Reply = WEB) => {
    const { w, v } = await voiced(draft);
    v.hold = (t) => /send it\?|to send/i.test(t);
    await press(w, DRAFT_LINE);
    expect(v.played.length, `he is saying it: ${roads(w)}`).toBeGreaterThan(0);
    await later(700);
    cutOff[how](w);
    await flush();
    v.hold = null;
    await later(1_000);
    return { w, v };
  };
  it("PINS: said to the end, a yes sends", async () => {
    const { w } = await voiced();
    await press(w, DRAFT_LINE);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  for (const how of Object.keys(cutOff) as (keyof typeof cutOff)[]) {
    it.each(["send it", "yes send it"])(`${how}: '%s' re-reads and does not send; then a yes does`, async (line) => {
      const { w } = await cut(how);
      await press(w, line);
      nothingWent(w);
      expect(said(w).at(-1)).toMatch(REREAD);
      await press(w, "yes");
      expect(sends(w).length, roads(w)).toBe(1);
    });
    it(`${how}: a bare 'yes' sends nothing`, async () => {
      const { w } = await cut(how);
      await press(w, "yes");
      nothingWent(w);
    });
    it(`${how} (Gmail API): 'send it' re-reads, nothing goes`, async () => {
      const { w } = await cut(how, API2);
      await press(w, "send it");
      nothingWent(w);
      expect(said(w).at(-1)).toMatch(/^Your email to bob@x\.com, subject "?Hi"?\. Send it\?$/);
    });
  }
  it("the re-read is cut off too: asked again, still nothing sent", async () => {
    const { w, v } = await cut("he is hushed");
    v.hold = (t) => /Send it\?/.test(t);
    await press(w, "send it");
    cutOff["he is hushed"](w);
    await flush();
    v.hold = null;
    await press(w, "send it");
    nothingWent(w);
    expect(said(w).filter((s) => REREAD.test(s)).length).toBe(2);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it("the voice fails: not asked; the next 'send it' re-reads", async () => {
    const { w, v } = await voiced();
    v.fail = (t) => /Want me to send it/.test(t);
    await press(w, DRAFT_LINE);
    v.fail = null;
    await press(w, "send it");
    nothingWent(w);
    expect(said(w).at(-1)).toMatch(REREAD);
    await press(w, "yes");
    expect(sends(w).length, roads(w)).toBe(1);
  });
  it.each([
    ["his voice is off", (w: World) => void (w.env.voiceRef.current = false)],
    ["class is on (shown, not spoken)", (w: World) => void (w.env.inClassRef.current = true)],
  ])("%s: neither 'yes' nor 'send it' sends", async (_n, mute) => {
    const { w } = await voiced();
    mute(w);
    await press(w, DRAFT_LINE);
    await press(w, "yes");
    await press(w, "send it");
    nothingWent(w);
  });
});

describe("P6: a send question is spoken in full", () => {
  const FIVE = ["ann@tcu.edu", "a.b@cs.tcu.edu", "professor.weltman@tcu.edu", "dan@tcu.edu", "eve@cs.tcu.edu"];
  const ASK5 = `It's written and open in Gmail, to ${FIVE.join(", ")}, subject "zebra budget for the spring. Draft two". Want me to send it?`;
  const whole = (v: { played: string[] }, from = 0) => v.played.slice(from).join(" ");
  const inFull = (spoken: string, end: RegExp) => {
    for (const a of FIVE) expect(spoken, spoken).toContain(a);
    expect(spoken).toMatch(end);
  };
  it("the first question: every recipient, then the question", async () => {
    const { w, v } = await voiced({ ...WEB, to: FIVE.join(", "), text: ASK5 });
    await press(w, DRAFT_LINE);
    inFull(whole(v), /Want me to send it\?$/);
  });
  it("the re-read", async () => {
    const { w, v } = await voiced({ ...WEB, to: FIVE.join(", "), text: ASK5 });
    await press(w, DRAFT_LINE);
    await later(3 * 60_000);
    const from = v.played.length;
    await press(w, "send it");
    inFull(whole(v, from), /Send it\?$/);
  });
  it("'It's to ... now.'", async () => {
    const text = `It's to ${FIVE.join(", ")} now. Want me to send it?`;
    const w = await world({ sendOpen: { ok: false, askId: "q2", changedTo: FIVE.join(", "), text } });
    const v = realVoice(w);
    await press(w, DRAFT_LINE);
    const from = v.played.length;
    await press(w, "yes");
    inFull(whole(v, from), /Want me to send it\?$/);
  });
  it.each(["jake@tcu.edu", "a.b@cs.tcu.edu", "professor.weltman@cs.tcu.edu"])("the voice pieces never split %s", (a) => {
    for (const line of [`It's written and open in Gmail, to ${a}, subject "Hi". Want me to send it?`, `It's to ann@tcu.edu, ${a} now. Want me to send it?`, `Your email to ${a}, subject "Hi". Send it?`]) {
      const parts = speechChunks(line);
      expect(parts.some((p) => p.includes(a)), JSON.stringify(parts)).toBe(true);
    }
  });
});

// =====================================================================================================================
// Round 3, P7: a bare yes goes to the LAST question he finished saying. P8: no line count never skips the checks.
// =====================================================================================================================
const TIMED_OUT = "That question timed out. Tell me again what you want.";
/** App's real runTask over a recorded milo.task: the first run asks `question`. */
const realTask = (w: World, question: string) => {
  delete w.env.runTask;
  w.env.moveTo = async () => {};
  w.env.home = () => ({ x: 0, y: 0 });
  const tasks: string[] = [];
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  milo.handsAccess = async () => true;
  milo.task = async (t: string) => (tasks.push(t), tasks.length === 1 ? { ok: true, status: "ask", text: question } : { ok: true, status: "done", text: "Done." });
  return { tasks, start: () => (evalApp("runTask", w.env, w.missing) as (t: string) => Promise<boolean>)("clean up my inbox") };
};
const taskQ = async (w: World, question: string) => {
  const t = realTask(w, question);
  await t.start();
  await finish(w);
  return t.tasks;
};
/** App's own job listener (window.milo.onJob in App.tsx): a job that needs the student says its question. */
const jobWorld = (w: World) => {
  const open = APP.indexOf("(", APP.indexOf("window.milo.onJob(") );
  let depth = 0;
  let end = open;
  for (; end < APP.length; end++) {
    if (APP[end] === "(") depth++;
    else if (APP[end] === ")" && !--depth) break;
  }
  w.env.jobRef = { current: null };
  w.env.setJob = (j: unknown) => void (w.env.jobRef.current = j);
  w.env.setWorking = () => {};
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  milo.jobResume = async (...a: unknown[]) => void w.log.push({ what: "jobResume", args: a });
  const onJob = evalApp(APP.slice(open + 1, end), w.env, w.missing) as (j: unknown) => void;
  return async (question: string) => {
    onJob({ id: "j1", status: "needs_you", question, steps: [], updatedAt: Date.now() });
    await flush();
  };
};
const resumes = (w: World) => w.calls("jobResume");
const ORDER = "Want me to place the order?";
const ORDER_SAID = `${ORDER} Say yes to go ahead.`;
const DELETE = "Want me to delete all 214 emails?";
const homework = (w: World) => [w.calls("startHomework"), w.calls("doItForMe"), w.calls("teachFirst")].flat();
const offerQ = async (w: World) => {
  w.env.offerRef.current = { item: { title: "Essay 2", course: "English", due: "" }, at: Date.now(), mode: "full" };
  await w.env.say("Essay 2 is due tomorrow. Want to do it together?");
};

describe("P7: a bare yes goes to the last question he finished saying", () => {
  it("PINS: a job question said last: 'yes' goes on with the job", async () => {
    const w = await world();
    await jobWorld(w)(ORDER);
    await press(w, "yes");
    expect(resumes(w), roads(w)).toEqual([[true]]);
  });
  it.each([["web", WEB, [1, 0]], ["Gmail API", API2, [0, 1]]])("job question, then the %s email question: 'yes' sends, the job waits", async (_n, draft, want) => {
    const w = await world({ draft });
    const job = jobWorld(w);
    await job(ORDER);
    await later(60_000);
    await press(w, DRAFT_LINE);
    await press(w, "yes");
    expect(resumes(w), roads(w)).toEqual([]);
    expect([sends(w).length, apiSends(w).length]).toEqual(want);
  });
  it("email question, then a job question: 'yes' is the job's, nothing is sent", async () => {
    const w = await world();
    const job = jobWorld(w);
    await press(w, DRAFT_LINE);
    await later(5_000);
    await job(ORDER);
    await press(w, "yes");
    nothingWent(w);
    expect(resumes(w), roads(w)).toEqual([[true]]);
  });
  it("a job question, then other talk: 'yes' does nothing to the job", async () => {
    const w = await world();
    await jobWorld(w)(ORDER);
    await otherTalk(w);
    await press(w, "yes");
    expect(resumes(w), roads(w)).toEqual([]);
  });
  it("a task question, then other talk: 'yes' does not run the task", async () => {
    const w = await world();
    const tasks = await taskQ(w, DELETE);
    await otherTalk(w);
    await press(w, "yes");
    expect(tasks.length, roads(w)).toBe(1);
  });
  it("a job question, then a task question: 'yes' is the task's", async () => {
    const w = await world();
    const job = jobWorld(w);
    await job(ORDER);
    await later(2_000);
    const tasks = await taskQ(w, DELETE);
    await press(w, "yes");
    expect(resumes(w), roads(w)).toEqual([]);
    expect(tasks.length).toBe(2);
  });
  it("a task question, then a job question: 'yes' is the job's", async () => {
    const w = await world();
    const job = jobWorld(w);
    const tasks = await taskQ(w, DELETE);
    await later(2_000);
    await job(ORDER);
    await press(w, "yes");
    expect(tasks.length, roads(w)).toBe(1);
    expect(resumes(w)).toEqual([[true]]);
  });
  it("a task question, then the email question: 'yes' sends, the task is not run", async () => {
    const w = await world();
    const tasks = await taskQ(w, DELETE);
    await press(w, DRAFT_LINE);
    await press(w, "yes");
    expect(tasks.length, roads(w)).toBe(1);
    expect(sends(w).length).toBe(1);
  });
  it("an offer, then the email question: 'yes' sends, no homework starts", async () => {
    const w = await world();
    await offerQ(w);
    await later(5_000);
    await press(w, DRAFT_LINE);
    await press(w, "yes");
    expect(homework(w), roads(w)).toEqual([]);
    expect(sends(w).length).toBe(1);
  });
  it("the email question, then an offer: 'yes' is the offer's", async () => {
    const w = await drafted();
    await later(5_000);
    await offerQ(w);
    await press(w, "yes");
    nothingWent(w);
    expect(homework(w).length, roads(w)).toBe(1);
  });
  it("an event question that lapsed takes the yes with it", async () => {
    const w = await world();
    await press(w, EVENT_LINE);
    await later(65_000);
    await press(w, "yes");
    nothingWent(w);
    expect(said(w), roads(w)).toContain(TIMED_OUT);
    expect(w.calls("runTask")).toEqual([]);
    expect(w.calls("getRoute")).toEqual([]);
  });
  it("an older task question never gets the yes of a lapsed event", async () => {
    const w = await world();
    const tasks = await taskQ(w, DELETE);
    await later(10_000);
    await press(w, EVENT_LINE);
    await later(65_000);
    await press(w, "yes");
    nothingWent(w);
    expect(tasks.length, roads(w)).toBe(1);
    expect(said(w)).toContain(TIMED_OUT);
  });
  it("PINS: 'send it' never adds a waiting event", async () => {
    const w = await world();
    await press(w, EVENT_LINE);
    await press(w, "send it");
    nothingWent(w);
  });
});

describe("P7: task and job yes only for a line that STARTED after he finished asking", () => {
  const early = async (line: string, question: string, spoken: string, ask: (w: World) => void) => {
    const w = await world();
    let done!: () => void;
    const until = new Promise<void>((r) => (done = r));
    speaks(w, { line: spoken, until });
    ask(w);
    await flush();
    await later(3_000);
    await setMode(w.e, "once", { auto: true });
    await flush();
    const i = n(w);
    w.e.claim();
    sayLine(w.e);
    await flush();
    await later(500);
    done();
    await flush();
    await later(1_000);
    await hear(w, i, line);
    await finish(w);
    expect(said(w), question).toContain(spoken);
    return w;
  };
  it.each([["yes", DELETE], ["yes", "Want me to send it?"], ["send it", "Want me to send it?"]])("task: '%s' begun while he asks '%s': nothing runs", async (line, q) => {
    let tasks: string[] = [];
    await early(line, q, q, (w) => {
      const t = realTask(w, q);
      tasks = t.tasks;
      void t.start();
    });
    expect(tasks.length).toBe(1);
  });
  it.each(["yes", "send it"])("job: '%s' begun while he asks: the job waits", async (line) => {
    const q = "Want me to send it?";
    const w = await early(line, q, `${q} Say yes to go ahead.`, (w) => void jobWorld(w)(q));
    expect(resumes(w), roads(w)).toEqual([]);
  });
  const unknownStart = async (w: World) => {
    await later(10_000);
    (w.e.onTranscript as (...a: unknown[]) => void)("yes", true, false, new ArrayBuffer(0), false, undefined);
    await finish(w);
  };
  it("task: a yes with no known start runs nothing", async () => {
    const w = await world();
    const tasks = await taskQ(w, DELETE);
    await unknownStart(w);
    expect(tasks.length, roads(w)).toBe(1);
  });
  it("job: a yes with no known start resumes nothing", async () => {
    const w = await world();
    await jobWorld(w)(ORDER);
    expect(said(w)).toContain(ORDER_SAID);
    await unknownStart(w);
    expect(resumes(w), roads(w)).toEqual([]);
  });
});

describe("P8: a waiting thing with no line count is not a question he asked", () => {
  it.each([
    ["Gmail-API draft", { kind: "send", draftId: "d9" }],
    ["web draft", { kind: "send_open", askId: "q9" }],
    ["event", { kind: "event", ev: { title: "Dinner", start: "2026-12-25T19:00" } }],
  ])("%s: a pressed 'yes' does nothing", async (_n, held) => {
    const w = await world();
    w.env.pendingGoogle.current = { ...held, at: Date.now(), born: Date.now() };
    await press(w, "yes");
    nothingWent(w);
  });
});

// =====================================================================================================================
// Round 3, P10 and P11
// =====================================================================================================================
describe("P10: talking over him logs only the length of a private line", () => {
  it.each([ASK.replace("to you", "to bob@x.com"), 'Your email to bob@x.com, subject "zebra budget". Send it?', ASK])("%s", async (line) => {
    const w = await world();
    w.env.lastSaid.current = line;
    (w.e as unknown as { onBargeIn: () => void }).onBargeIn();
    const logs = w.calls("bb").filter((a) => a[0] === "interrupted_by_voice");
    expect(logs.length).toBe(1);
    for (const x of ["bob@x.com", "zebra"]) expect(JSON.stringify(logs)).not.toContain(x);
  });
});

describe("P11: digits and symbols are not 'send it'", () => {
  it.each(["send it @ 5", "send it 5:00", "send it 2", "send it at 5", "send it #2", "send it 12/24", "send it & Bob", "send it + Bob"])("not: %s", (t) => expect(commands.isSendIt(t)).toBe(false));
  it.each(["Send it!", "Send it...", "Yes, send it.", "“send it”"])("PINS: %s", (t) => expect(commands.isSendIt(t)).toBe(true));
});
