// Email round 3 (last), the app: Q3 (never twice, by structure) and Q5's confetti. Tests only: the builder never edits.
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP, balancedJs, evalApp, flush, mount, pttLine, roads, roomLine, setMode, settle, type World } from "./emailYouSendHarness";

const NEVER = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
const CANT = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you."; // (round 4, P1)
const STILL = "I'm still writing it. When it opens, look it over and press Send."; // (round 4, P4)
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

describe("Q3: in the 10 minutes after a draft, every 'send it' line gets the send line", () => {
  it("at least 40 variants", () => expect(VARIANTS.length).toBeGreaterThanOrEqual(40));
  const check = (w: World, line = NEVER) => {
    expect(drafts(w).length, `no new draft: ${roads(w)}`).toBe(1);
    expect(w.calls("g_send")).toEqual([]);
    expect(w.calls("runTask"), roads(w)).toEqual([]);
    expect(w.calls("getRoute"), "no router").toEqual([]);
    expect(w.calls("job_resume")).toEqual([]);
    expect(joinedAfter(w), "nothing joined").toEqual([]);
    expect(routed(w).filter((r) => r.includes("Draft an email")).length, "only the first time").toBe(1);
    expect(said(w).at(-1), roads(w)).toBe(line);
  };
  it.each(VARIANTS)("pressed, right after: '%s'", async (line) => {
    const w = await drafted();
    command(w, DRAFT_LINE);
    await press(w, line, 1_500);
    check(w);
  });
  it.each(VARIANTS)("typed: '%s'", async (line) => {
    const w = await drafted();
    await typed(w, line);
    check(w);
  });
  it.each(VARIANTS)("no email before, a Slack command: '%s' is never an email line (as on main)", async (line) => {
    const w = await world();
    command(w, "message Sam on Slack saying hi");
    await press(w, line);
    expect(said(w), roads(w)).not.toContain(NEVER);
    expect(said(w).join(" ")).not.toContain("I don't have an email ready");
    expect(w.calls("g_draft")).toEqual([]);
  });
  it("9 minutes later", async () => {
    const w = await drafted();
    await press(w, "great, now submit it", 9 * 60_000);
    check(w);
  });
  it.each(["send it now", "perfect, send that to my professor", "submit it", "and send it to him"])("while it is being written: '%s'", async (line) => {
    const w = await drafted(true);
    command(w, DRAFT_LINE);
    await press(w, line, 1_500);
    check(w, STILL);
  });
  it.each(["don't send it", "don't send it yet", "submit my assignment", "what did you send", "send me the syllabus", "send a message to Sam on Slack"])("PINS: '%s' is not that line", async (line) => {
    const w = await drafted();
    await press(w, line);
    expect(said(w), roads(w)).not.toContain(NEVER);
    expect(w.calls("g_send")).toEqual([]);
  });
  it("a task question asked after the draft wins", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.pendingTask.current = "send a message to Sam on Slack";
    w.env.taskQuestion = { current: "Want me to send it?" };
    w.env.taskAskAt.current = Date.now();
    await typed(w, "okay send it now");
    expect(w.calls("runTask").length, roads(w)).toBe(1);
    expect(said(w)).not.toContain(NEVER);
  });
  it("a job question asked after the draft wins", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
    await typed(w, "okay send it now");
    expect(w.calls("job_resume"), roads(w)).toEqual([[true]]);
    expect(said(w)).not.toContain(NEVER);
  });
});

const MORE = [
  "and cc Bob", "and tell him thanks", "and also mention the quiz", "also say I'm sorry", "to Bob", "with the subject Friday", "that I will be late",
  "and make it shorter", "so he knows",
];
describe("Q3: no line is ever merged or joined into the email command", () => {
  const notJoined = (w: World) => {
    expect(joinedAfter(w), roads(w)).toEqual([]);
    expect(routed(w).filter((r) => r.includes("Draft an email")).length, roads(w)).toBe(1);
    expect(drafts(w).filter((d) => d !== drafts(w)[0] && d.includes("Draft an email")), roads(w)).toEqual([]);
  };
  const CMDS = [DRAFT_LINE, "Draft an email to myself saying test and", "Draft an email to myself saying test,"];
  it.each(CMDS.flatMap((c) => MORE.map((m) => [c, m])))("after '%s', pressed '%s'", async (cmd, line) => {
    const w = await drafted();
    command(w, cmd);
    await press(w, line, 1_500);
    notJoined(w);
  });
  it.each(CMDS.flatMap((c) => MORE.map((m) => [c, m])))("after '%s', on his own mic '%s'", async (cmd, line) => {
    const w = await drafted();
    command(w, cmd);
    await room(w, line, 1_500);
    notJoined(w);
  });
  it.each(MORE)("while it is being written: '%s'", async (line) => {
    const w = await drafted(true);
    command(w, DRAFT_LINE);
    await press(w, line, 1_500);
    notJoined(w);
  });
  it.each(["email Bob that I'm late", "write an email to Sam saying hi", "send an email to my mom saying hi"])("a new email still starts: '%s'", async (line) => {
    const w = await drafted();
    command(w, "Draft an email to myself saying test and");
    await press(w, line, 1_500);
    expect(drafts(w).length, roads(w)).toBe(2);
    expect(drafts(w)[1]).not.toContain("myself");
    expect(said(w)).not.toContain(NEVER);
  });
});

// ---- Q5: no confetti when a step was skipped --------------------------------------------------------------------------
const onJob = async (w: World, job: Record<string, unknown>) => {
  const at = APP.indexOf("window.milo.onJob(");
  const inner = balancedJs(APP, at + "window.milo.onJob".length);
  Object.assign(w.env, {
    posRef: { current: { x: 0, y: 0 } }, MILO_W: 100, moveTo: async () => {}, home: () => ({ x: 0, y: 0 }), jobSaid: { current: "" }, jobRef: { current: job },
    setConfetti: (x: unknown) => void w.log.push({ what: "confetti", args: [x] }),
  });
  (evalApp(inner, w.env, w.missing) as (j: unknown) => void)(job);
  await flush();
};
const step = (status: string, text: string) => ({ do: text, done_when: "done", status, tries: 0 });
describe("Q5: a job with a step he could not do", () => {
  it("no confetti, and the whole summary is said", async () => {
    const w = await world();
    const summary = `I added dinner to your calendar for Friday at seven, with the restaurant's address in the notes. Nothing else is on your calendar that evening. ${CANT}`;
    await onJob(w, { id: "j1", status: "done", summary, updatedAt: Date.now(), steps: [step("skipped", "Reply to Sam's email"), step("done", "Add dinner")] });
    expect(w.calls("confetti"), roads(w)).toEqual([]);
    expect(said(w).at(-1)).toBe(summary);
    expect((w.calls("say").at(-1)?.[1] as { full?: boolean })?.full).toBe(true);
  });
  it("PINS: a job with every step done still has confetti", async () => {
    const w = await world();
    await onJob(w, { id: "j2", status: "done", summary: "Dinner is added.", updatedAt: Date.now(), steps: [step("done", "Add dinner")] });
    expect(w.calls("confetti").length).toBe(1);
  });
});
