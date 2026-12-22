// Email for launch: the renderer (M2 to M5, M7, M13), on App's real microphone effect, routeRef, routeNow, jobVoice,
// googleVoice and startDraft. The first block runs main.ts's real draft handler behind them. Nothing is ever sent:
// every send is a recorder. Tests only: the builder never edits them.
//
// Name the builder adds: commands.ts `export function isSendIt(text: string): boolean` (as on team/live-email).
import { afterEach, describe, expect, it, vi } from "vitest";
import * as commands from "../src/renderer/commands";
import { ProgressWatch } from "../src/renderer/progressLine";
import { declOf, evalApp, flush, mount, namedLine, pttLine, roads, roomLine, setMode, settle, type World } from "./emailYouSendHarness";
import { ME, mailMain, toOf } from "./emailYouSendMainScope";

const h = vi.hoisted(() => ({ ai: { to: "me", subject: "zebra budget", body: "test" }, lookup: "", profile: {} as Record<string, string> }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email-app", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/google", () => ({ findAddress: async () => h.lookup, gmailSearch: async () => [] }));
vi.mock("../src/main/profile", () => ({ getProfile: () => h.profile }));
vi.mock("../src/main/brain", () => ({ persona: () => "", callTool: async () => ({ ok: true, data: { ...h.ai } }) }));

const DRAFT_LINE = "Draft an email to myself in Gmail saying test.";
const READY = "Your email to you is ready in Gmail. Look it over, then press Send when you're happy with it.";
const NEVER = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
const NONE = "I don't have an email ready. Tell me who it's for and what to say.";

afterEach(() => void vi.useRealTimers());

// ---- helpers ---------------------------------------------------------------------------------------------------------
type Reply = Record<string, unknown>;
const WEB: Reply = { ok: true, opened: true, link: "https://mail.google.com/x", to: ME, subject: "zebra budget", body: "test", text: READY };
const world = async (draft: Reply | Reply[] = WEB) => {
  const w = await mount();
  w.env.isFrustrated = () => false; // (App's rephrase detector reads a helper this harness can't load)
  w.env.say = async (...args: unknown[]) => {
    w.log.push({ what: "say", args });
    w.env.lastSaid.current = String(args[0]);
  };
  const next = () => (Array.isArray(draft) ? (draft.length > 1 ? draft.shift()! : draft[0]) : draft);
  const rec = (what: string, ret: () => unknown) => async (...args: unknown[]) => {
    w.log.push({ what, args });
    return ret();
  };
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  milo.google = {
    draft: rec("g_draft", next),
    send: rec("g_send", () => ({ ok: true, text: "Sent!" })),
    eventParse: rec("g_event_parse", () => ({ ok: true, ev: { title: "Dinner", start: "2026-12-25T19:00" }, text: "Add dinner?" })),
    eventAdd: rec("g_event_add", () => ({ ok: true, text: "Added it." })),
  };
  milo.jobResume = rec("job_resume", () => ({}));
  return w;
};
const drafts = (w: World) => w.calls("g_draft");
const sends = (w: World) => w.calls("g_send");
const said = (w: World) => w.calls("say").map((a) => String(a[0]));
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
const later = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
const press = async (w: World, text: string) => {
  await later(6_000); // (a student waits a moment: a line right on the heels of the last one is joined to it)
  await setMode(w.e, "once", { auto: true });
  await flush();
  await pttLine(w, text, n(w));
  await finish(w);
};
const named = async (w: World, text: string) => {
  await later(6_000);
  await namedLine(w, text, n(w));
  await finish(w);
};
const room = async (w: World, text: string) => {
  await later(6_000);
  await setMode(w.e, "once", { auto: true });
  await flush();
  await roomLine(w, text, n(w));
  await finish(w);
};
const typed = async (w: World, text: string) => {
  await later(6_000);
  w.env.turnTrusted.current = true;
  (w.env.routeRef.current as (t: string, spoken: boolean) => void)(text, false);
  await finish(w);
};
const drafted = async (draft: Reply | Reply[] = WEB) => {
  const w = await world(draft);
  await press(w, DRAFT_LINE);
  expect(drafts(w).length, `the draft was asked for: ${roads(w)}`).toBe(1);
  return w;
};
const nothingElse = (w: World, drafted = 1) => {
  expect(drafts(w).length, `no new draft: ${roads(w)}`).toBe(drafted);
  expect(sends(w), "nothing sent").toEqual([]);
  expect(w.calls("runTask"), "no web task").toEqual([]);
  expect(w.calls("job_resume")).toEqual([]);
};

// =====================================================================================================================
// The real conversation, App and main together
// =====================================================================================================================
describe("the real conversation: one draft to their address, Send never pressed, never drafted twice", () => {
  it("'Draft an email to myself...', 45 s, 'Yes. Send it.', then 'Milo hit send for me.'", async () => {
    h.profile = {};
    const w = await world();
    const main = await mailMain(h, { profile: { name: "Jake Engstrom", email: ME } });
    const milo = (w.env.window as { milo: { google: Record<string, unknown> } }).milo;
    milo.google.draft = async (request: string, opts?: unknown) => {
      w.log.push({ what: "g_draft", args: [request, opts] });
      return main.draft(request, opts);
    };
    await press(w, DRAFT_LINE);
    await later(45_000);
    await press(w, "Yes. Send it.");
    await named(w, "Milo hit send for me.");
    nothingElse(w);
    expect(main.urls().map(toOf), "one tab, their address").toEqual([ME]);
    expect(main.commands.map((c) => c.cmd).filter((c) => c === "click" || c === "type"), "zero clicks on Send").toEqual([]);
    expect(main.apiSends).toEqual([]);
    expect(said(w), roads(w)).toEqual([READY, NEVER, NEVER]);
  });
});

// =====================================================================================================================
// M5
// =====================================================================================================================
const PHRASES = ["send it", "Yes. Send it.", "yes send it", "hit send for me", "press send", "send the email"];

describe("M5: in the 10 minutes after a draft, 'send it' never sends and never redrafts", () => {
  it.each(PHRASES)("pressed '%s'", async (line) => {
    const w = await drafted();
    await later(20_000);
    await press(w, line);
    nothingElse(w);
    expect(w.calls("getRoute"), "before the router").toEqual([]);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
  });
  it.each(PHRASES)("typed '%s'", async (line) => {
    const w = await drafted();
    await typed(w, line);
    nothingElse(w);
    expect(w.calls("getRoute")).toEqual([]);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
  });
  it("9 minutes later, and again", async () => {
    const w = await drafted();
    await later(9 * 60_000 - 20_000);
    await press(w, "send it");
    await press(w, "send it");
    nothingElse(w);
    expect(said(w).filter((s) => s === NEVER).length, roads(w)).toBe(2);
  });
  it.each(PHRASES)("a line with no press and no name, '%s', does nothing", async (line) => {
    const w = await drafted();
    await later(10_000);
    await room(w, line);
    nothingElse(w);
  });
  it("after a Gmail-API draft too", async () => {
    const w = await drafted({ ok: true, to: "bob@x.com", subject: "Hi", text: "Your email to bob@x.com is in your Gmail drafts. Look it over, then press Send when you're happy with it." });
    await press(w, "send it");
    nothingElse(w);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
  });
  it.each(["yes", "yeah", "sounds good"])("PINS: a plain '%s' does nothing special", async (line) => {
    const w = await drafted();
    await press(w, line);
    expect(drafts(w).length, roads(w)).toBe(1);
    expect(sends(w)).toEqual([]);
    expect(said(w)).not.toContain(NEVER);
  });
  it("PINS: with a 'Got it' card up, 'send it' runs the card as today", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.pendingRef.current = { text: "open my notes", sure: true, needsOk: false, started: Date.now(), unfinished: false };
    await setMode(w.e, "once", { auto: true });
    await flush();
    await pttLine(w, "send it", n(w));
    expect(w.calls("confirmPending").length, roads(w)).toBe(1);
    expect(said(w)).not.toContain(NEVER);
  });
});

describe("M5: with no draft", () => {
  it.each(PHRASES)("'%s' after an earlier command replays nothing", async (line) => {
    const w = await world();
    w.env.lastCommand.current = "draft an email to bob@x.com saying hi";
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await press(w, line);
    nothingElse(w, 0);
    expect(w.calls("getRoute")).toEqual([]);
    expect(said(w).at(-1), roads(w)).toBe(NONE);
  });
  it("11 minutes after a draft", async () => {
    const w = await drafted();
    await later(11 * 60_000);
    await press(w, "send it");
    nothingElse(w);
    expect(said(w).at(-1), roads(w)).toBe(NONE);
  });
});

describe("M5: a bare go never replays an email draft or a calendar event", () => {
  it.each([
    ["draft an email to bob@x.com saying hi", "go"],
    ["draft an email to bob@x.com saying hi", "do it"],
    ["email professor weltman that I'll miss friday", "okay go"],
    ["add dinner to my calendar friday at 7", "go"],
    ["add dinner to my calendar friday at 7", "do it"],
  ])("last command '%s', pressed '%s'", async (cmd, go) => {
    const w = await world();
    w.env.lastCommand.current = cmd;
    w.env.lastCommandAt.current = Date.now();
    w.env.lastCommandSure.current = true;
    await press(w, go);
    expect(drafts(w), roads(w)).toEqual([]);
    expect(w.calls("g_event_parse")).toEqual([]);
    expect(w.calls("route").map((a) => a[0])).not.toContain(cmd);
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
// Jobs, tasks and events behave as on main (no email draft up)
// =====================================================================================================================
describe("PINS: approvals with no email draft behave as today", () => {
  // (typed: a SPOKEN bare "send it" / "go ahead" is taken off as a go word before jobVoice sees it, today too)
  it.each(["yes", "send it", "go ahead"])("typed, a job waiting for a yes takes '%s'", async (line) => {
    const w = await world();
    w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
    await typed(w, line);
    expect(w.calls("job_resume"), roads(w)).toEqual([[true]]);
  });
  it.each(["yes", "send it"])("typed, a task that asked takes '%s' once", async (line) => {
    const w = await world();
    w.env.pendingTask.current = "send a message to Sam on Slack";
    w.env.taskQuestion = { current: "Want me to send it?" };
    w.env.taskAskAt.current = Date.now();
    await typed(w, line);
    expect(w.calls("runTask").length, roads(w)).toBe(1);
    expect(String(w.calls("runTask")[0][0])).toContain("send a message to Sam on Slack");
  });
  it("a calendar event still takes 'yes'", async () => {
    const w = await world();
    await press(w, "add dinner to my calendar friday at 7");
    await press(w, "yes");
    expect(w.calls("g_event_add").length, roads(w)).toBe(1);
  });
});

// =====================================================================================================================
// M3 in the app
// =====================================================================================================================
const REQ = "email Professor Weltman that I will miss Friday";
const NEED: Reply = { ok: false, needAddress: "Professor Weltman", text: "What's Professor Weltman's email? Or say open it blank." };
const OPEN_BLANK: Reply = { ok: true, opened: true, to: "", subject: "Hi", text: "Your email is open in Gmail. Add the address, look it over, then press Send when you're happy with it." };

describe("M3: he asks for the address, then drafts with it or opens it blank", () => {
  const asked = async () => {
    const w = await world([NEED, OPEN_BLANK]);
    await press(w, REQ);
    expect(said(w)).toContain(NEED.text);
    return w;
  };
  it("PINS: a pressed address", async () => {
    const w = await asked();
    await press(w, "weltman at tcu dot edu");
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(String(drafts(w)[1][0])).toContain("weltman@tcu.edu");
  });
  it("PINS: a typed address", async () => {
    const w = await asked();
    await typed(w, "weltman@tcu.edu");
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(String(drafts(w)[1][0])).toContain("weltman@tcu.edu");
  });
  it.each(["open it blank", "Open it blank.", "I don't know", "skip"])("pressed '%s': the same request, blank", async (line) => {
    const w = await asked();
    await press(w, line);
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(drafts(w)[1]).toEqual([drafts(w)[0][0], { blank: true }]);
    expect(said(w)).toContain(OPEN_BLANK.text);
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
// M13 and isSendIt
// =====================================================================================================================
describe("M13: the renderer's logs carry no address or subject", () => {
  it("PINS: draft, then 'send it'", async () => {
    const w = await drafted();
    await press(w, "send it");
    const logs = JSON.stringify(w.calls("bb"));
    expect(logs).not.toContain(ME);
    expect(logs).not.toContain("zebra budget");
  });
});

describe("M5: isSendIt (commands.ts), whole lines only", () => {
  const isSendIt = (t: string) => (commands as unknown as { isSendIt: (t: string) => boolean }).isSendIt(t);
  it.each([
    "send it", "Send it.", "yes send it", "Yes. Send it.", "yes, send", "send", "hit send", "hit send for me", "press send", "click send",
    "go ahead and send it", "send the email", "send that email", "send this", "send it now", "please send it", "send it please", "okay send it",
    "Milo hit send for me.", "can you send it", "looks good, send it", "send the draft", "go ahead, send it",
  ])("yes: %s", (t) => expect(isSendIt(t)).toBe(true));
  it.each([
    "send it to Bob", "send it tomorrow", "don't send it", "do not send", "did you send it", "never send it", "send it after class", "should I send it",
    "send it @ 5", "send it 5:00", "send it & the notes", "send it 2", "send me the notes", "send a text to mom", "send an email to Bob",
    "hit send on my discussion post", "press submit", "send it back", "sand", "",
  ])("no: %s", (t) => expect(isSendIt(t)).toBe(false));
});

// ---- M10 -------------------------------------------------------------------------------------------------------------
describe('M10: after a silent action there is no "Thinking it over"', () => {
  it.each([
    ["close study", { kitApp: "study" }, "kit_close"],
    ["make it smaller", { kitApp: "study" }, ""],
    ["save that to my notes", {}, ""],
  ] as [string, Record<string, unknown>, string][])("'%s'", async (text, extra, did) => {
    const w: World = await mount();
    const shown: string[] = [];
    w.env.progress = { current: new ProgressWatch({ setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as number), show: (l) => shown.push(l) }) };
    Object.assign(w.env, extra);
    if (text.startsWith("save")) w.env.lastAnswer = () => "an answer";
    const d = declOf("runPending")!.replace(/^const runPending = /, "").replace(/;\s*$/, "");
    (evalApp(d, w.env, w.missing) as (t: string, s?: boolean) => void)(text, true);
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    if (did) expect(w.calls(did).length, roads(w)).toBe(1);
    expect(w.calls("getRoute"), "it was a quick action").toEqual([]);
    expect(shown, "no progress line after the thing is done").toEqual([]);
  });
});
