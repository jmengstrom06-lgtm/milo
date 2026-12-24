// Email round 4, the app. P4: "send it" while the email is still being written. P1: the hands-off line is said whole, and
// a worksheet run that meets it says it. Tests only: the builder never edits them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { declOf, evalApp, flush, loadFor, mount, pttLine, roads, setMode, settle, type World } from "./emailYouSendHarness";

const STILL = "I'm still writing it. When it opens, look it over and press Send.";
const NEVER = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
const HANDS = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
const DRAFT_LINE = "Draft an email to myself in Gmail saying test.";
const READY = "Your email to you is ready in Gmail. Look it over, then press Send when you're happy with it.";
type Reply = Record<string, unknown>;
const WEB: Reply = { ok: true, opened: true, link: "https://mail.google.com/x", text: READY };

afterEach(() => void vi.useRealTimers());

const world = async (held = false) => {
  const w = await mount();
  w.env.isFrustrated = () => false;
  w.env.say = async (...args: unknown[]) => {
    w.log.push({ what: "say", args });
    w.env.lastSaid.current = String(args[0]);
  };
  const rec = (what: string, ret: () => unknown) => async (...args: unknown[]) => {
    w.log.push({ what, args });
    return ret();
  };
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  // (held: the first draft is still being written; its promise never comes back)
  let first = held;
  const draft = () => (first ? ((first = false), new Promise<Reply>(() => {})) : WEB);
  milo.google = { draft: rec("g_draft", draft), send: rec("g_send", () => ({ ok: true, text: "Sent!" })), eventParse: rec("g_event_parse", () => ({ ok: false, text: "" })), eventAdd: rec("g_event_add", () => ({ ok: true, text: "" })) };
  milo.jobResume = rec("job_resume", () => ({}));
  return w;
};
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
const press = async (w: World, text: string, wait = 6_000) => {
  await later(wait);
  await setMode(w.e, "once", { auto: true });
  await flush();
  await pttLine(w, text, n(w));
  await finish(w);
};
const room = async (w: World, text: string, wait = 6_000) => {
  await later(wait);
  await setMode(w.e, "once", { auto: true });
  await flush();
  await roomLine(w, text, n(w));
  await finish(w);
};
const typed = async (w: World, text: string, wait = 6_000) => {
  await later(wait);
  w.env.turnTrusted.current = true;
  (w.env.routeRef.current as (t: string, spoken: boolean) => void)(text, false);
  await finish(w);
};
/** `cmd` was the last command, just started (what both merge roads read). */
const command = (w: World, cmd: string) => {
  w.env.lastCommand.current = cmd;
  w.env.lastCommandAt.current = Date.now();
  w.env.lastCommandSure.current = true;
  w.env.lastRun.current = { text: cmd, at: Date.now(), sure: true };
};
const routed = (w: World) => w.calls("route").map((a) => String(a[0]));
const drafts = (w: World) => w.calls("g_draft").map((a) => String(a[0]));
// (C4: the test's own first press also goes through setPendingCmd, as on main: only the calls after it can be glued)
const FIRST = new WeakMap<World, number>();
const joinedAfter = (w: World) => w.calls("setPendingCmd").slice(FIRST.get(w)!).filter((a) => String(a[0]).includes("Draft an email"));
const drafted = async (held = false) => {
  const w = await world(held);
  await press(w, DRAFT_LINE);
  expect(drafts(w).length, roads(w)).toBe(1);
  FIRST.set(w, w.calls("setPendingCmd").length);
  return w;
};

const VARIANTS = [
  "and send it", "then send it", "so send it", "but send it", "okay send it", "perfect, send it", "great, send it", "please send it", "now send it",
  "you can send it", "can you send it", "go ahead and send it", "I want you to send it", "send it now", "send it thank you", "send it to him",
  "send it to my professor", "send it to her now", "send that", "send this", "send that to my professor", "send this now", "send the email now",
  "send the email to him", "send my email now", "send the message now", "send the message to her", "submit it", "submit that", "submit this now",
  "submit the email", "submit my email", "okay now you can send it", "so can you send this now", "perfect, go ahead and send that", "great, now submit it",
  "and you can send the message", "then submit this to my professor", "send it to Professor Lee now", "please send my email thank you",
  "Great. Now send it to my professor.", "okay, I want you to submit it now", "Milo, and send that to him",
];

const WRITING = ["send it", "Send it.", "yes send it", "press send", "send the email", "hit send for me", ...VARIANTS];
const held = async () => {
  const w = await drafted(true);
  command(w, DRAFT_LINE);
  return w;
};
const check = (w: World) => {
  expect(said(w).at(-1), roads(w)).toBe(STILL);
  expect(drafts(w).length).toBe(1);
  expect(w.calls("g_send")).toEqual([]);
  expect(w.calls("runTask"), roads(w)).toEqual([]);
  expect(w.calls("getRoute")).toEqual([]);
};
describe("P4: 'send it' while the email is still being written", () => {
  it.each(WRITING)("pressed: '%s'", async (line) => {
    const w = await held();
    await press(w, line, 1_500);
    check(w);
  });
  it.each(WRITING)("typed: '%s'", async (line) => {
    const w = await held();
    await typed(w, line, 1_500);
    check(w);
  });
  it("a second one being written after a ready one", async () => {
    const w = await drafted();
    (w.env.window as { milo: { google: Record<string, unknown> } }).milo.google.draft = () => new Promise(() => {});
    await press(w, "email Bob that I'm late");
    command(w, "email Bob that I'm late");
    await press(w, "send it", 1_500);
    expect(said(w).at(-1), roads(w)).toBe(STILL);
  });
  it("PINS: once it is open, the usual line", async () => {
    const w = await drafted();
    await press(w, "send it");
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
  });
});

describe("P1: the hands-off line is said whole", () => {
  it.each([false, true])("from a task (in a chain: %s)", async (chain) => {
    const w = await world();
    const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
    milo.handsAccess = async () => true;
    milo.task = async () => ({ ok: true, status: "done", text: HANDS });
    Object.assign(w.env, { moveTo: async () => {}, home: () => ({ x: 0, y: 0 }) });
    const runTask = evalApp(declOf("runTask")!.replace(/^const runTask = /, "").replace(/;\s*$/, ""), w.env, w.missing) as (t: string, v: boolean, c: boolean) => Promise<boolean>;
    await runTask("open the second email", false, chain);
    await flush();
    const last = w.calls("say").at(-1)!;
    expect(last[0], roads(w)).toBe(HANDS);
    expect((last[1] as { full?: boolean } | undefined)?.full).toBe(true);
  });
  it("a worksheet run that meets it stops and says it", async () => {
    const w = await world();
    const src = declOf("runSweep")!.replace(/^const runSweep = /, "").replace(/;\s*$/, "");
    await loadFor(src);
    let fills = 0;
    const item = (label: string) => ({ label, work: "", answer: "B", box: { x: 1, y: 1, width: 10, height: 10 }, kind: "choose", point: null, screen: { x: 5, y: 5 } });
    const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
    Object.assign(milo, {
      prefs: { get: async () => ({ autofill: true }) },
      sweepPlan: async () => ({ ok: true, items: [item("1"), item("2")], more: false }),
      sweepFill: async () => (fills++, { ok: false, text: HANDS }),
      scrollPage: async () => ({ ok: true, moved: false }),
      scrollTop: async () => ({ ok: true }),
      convo: { note: () => {} },
    });
    delete (w.env as Record<string, unknown>).runSweep;
    Object.assign(w.env, { heldBack: async () => false, sleep: async () => {}, moveTo: async () => {}, home: () => ({ x: 0, y: 0 }), name: "Jake", lastAsk: { current: "fill this in" }, areaOn: { current: false }, MILO_H: 100, MILO_W: 100 });
    const runSweep = evalApp(src, w.env, w.missing) as () => Promise<void>;
    void runSweep();
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(200);
    expect(fills, "it stops at the first one").toBe(1);
    expect(said(w), roads(w)).toContain(HANDS);
  });
});
