// Email round 2, the app: R4 (the line through App's real runTask and job reader; it counts as a draft), R5, R6, R7.
// PINS marked "as on main" also pass on origin/main. Tests only: the builder never edits them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { spokenPart } from "../src/renderer/progressLine";
import { APP, balancedJs, declOf, evalApp, flush, mount, pttLine, roads, roomLine, setMode, settle, type World } from "./emailYouSendHarness";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const CANT = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you."; // (round 4, P1)
const NEVER = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
const NONE = "I don't have an email ready. Tell me who it's for and what to say.";
const DRAFT_LINE = "Draft an email to myself in Gmail saying test.";
const READY = "Your email to you is ready in Gmail. Look it over, then press Send when you're happy with it.";

afterEach(() => void vi.useRealTimers());

type Reply = Record<string, unknown>;
const WEB: Reply = { ok: true, opened: true, link: "https://mail.google.com/x", text: READY };
const NEED: Reply = { ok: false, needAddress: "Professor Weltman", text: "What's Professor Weltman's email? Or say open it blank." };
const BLANK: Reply = { ok: true, opened: true, to: "", text: "Your email is open in Gmail. Add the address, look it over, then press Send when you're happy with it." };
const world = async (draft: Reply | Reply[] = WEB) => {
  const w = await mount();
  w.env.isFrustrated = () => false;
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
  milo.google = { draft: rec("g_draft", next), send: rec("g_send", () => ({ ok: true, text: "Sent!" })), eventParse: rec("g_event_parse", () => ({ ok: false, text: "" })), eventAdd: rec("g_event_add", () => ({ ok: true, text: "" })) };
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
const typed = async (w: World, text: string) => {
  await later(6_000);
  w.env.turnTrusted.current = true;
  (w.env.routeRef.current as (t: string, spoken: boolean) => void)(text, false);
  await finish(w);
};
const command = (w: World, cmd: string) => {
  w.env.lastCommand.current = cmd;
  w.env.lastCommandAt.current = Date.now();
  w.env.lastCommandSure.current = true;
};
const routed = (w: World) => w.calls("route").map((a) => String(a[0]));
const drafted = async () => {
  const w = await world();
  await press(w, DRAFT_LINE);
  expect(w.calls("g_draft").length, roads(w)).toBe(1);
  return w;
};

// ---- App's real runTask and job reader ----------------------------------------------------------------------------
type Task = { ok: boolean; status?: string; text: string };
const runReal = async (w: World, task: string, result: Task, chain = false) => {
  const milo = (w.env.window as { milo: Record<string, unknown> }).milo;
  milo.handsAccess = async () => true;
  milo.task = async () => result;
  Object.assign(w.env, { moveTo: async () => {}, home: () => ({ x: 0, y: 0 }) });
  const d = declOf("runTask")!.replace(/^const runTask = /, "").replace(/;\s*$/, "");
  await (evalApp(d, w.env, w.missing) as (t: string, v?: boolean, c?: boolean) => Promise<boolean>)(task, false, chain);
  await flush();
};
const onJob = async (w: World, job: Record<string, unknown>) => {
  const at = APP.indexOf("window.milo.onJob(");
  const inner = balancedJs(APP, at + "window.milo.onJob".length);
  Object.assign(w.env, { posRef: { current: { x: 0, y: 0 } }, MILO_W: 100, moveTo: async () => {}, home: () => ({ x: 0, y: 0 }), jobSaid: { current: "" }, jobRef: { current: job } });
  (evalApp(inner, w.env, w.missing) as (j: unknown) => void)(job);
  await flush();
};
/** What comes out of the speaker for the last thing said (say() cuts a long answer unless `full`). */
const spoken = (w: World) => {
  const [text, opts] = w.calls("say").at(-1) as [string, { full?: boolean } | undefined];
  return opts?.full ? text : spokenPart(text).say;
};

describe("R4: the full line is spoken and shown", () => {
  it.each([false, true])("after a web task, through runTask (part of a chain = %s)", async (chain) => {
    const w = await world();
    await runReal(w, "reply to Sam's email", { ok: true, status: "done", text: LINE }, chain);
    expect(said(w).at(-1), roads(w)).toBe(LINE);
    expect(spoken(w)).toBe(LINE);
  });
  it("R3's line is not cut either", async () => {
    const w = await world();
    await runReal(w, "reply to Sam's email", { ok: true, status: "done", text: CANT });
    expect(spoken(w)).toBe(CANT);
  });
  it("PINS: any other wrap-up is still kept short", async () => {
    const w = await world();
    await runReal(w, "open my notes", { ok: true, status: "done", text: "I opened your notes app for you. Then I looked around for a while." });
    expect(said(w).at(-1)).toBe("I opened your notes app for you.");
  });
  it.each(["send it", "press send"])("after a web task, '%s' gets the send line", async (line) => {
    const w = await world();
    await runReal(w, "reply to Sam's email", { ok: true, status: "done", text: LINE });
    await press(w, line);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
    expect(w.calls("runTask")).toEqual([]);
    expect(w.calls("g_draft")).toEqual([]);
  });
  it("a mail task's question never reaches them; a pressed 'send it' then gets the send line", async () => {
    const w = await world();
    const cmd = "reply to Sam's email saying yes";
    command(w, cmd);
    await runReal(w, cmd, { ok: true, status: "done", text: LINE });
    expect(w.env.pendingTask.current, "nothing pending").toBeNull();
    await press(w, "send it", 2_000);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
    expect(routed(w)).not.toContain(cmd);
    expect(w.calls("runTask")).toEqual([]);
  });
  it("a job's summary that ends with the line is spoken to the end", async () => {
    const w = await world();
    const summary = `I added dinner to your calendar for Friday at seven, with the address of the restaurant in the notes. I also checked that nothing else is on your calendar that evening, so you are clear. ${LINE}`;
    await onJob(w, { id: "j1", status: "done", summary, updatedAt: Date.now(), steps: [] });
    expect(said(w).at(-1), roads(w)).toBe(summary);
    expect(spoken(w).endsWith(LINE), spoken(w)).toBe(true);
  });
  it("after a job, 'send it' gets the send line", async () => {
    const w = await world();
    const job = { id: "j1", status: "done", summary: `Dinner is added. ${LINE}`, updatedAt: Date.now(), steps: [] };
    await onJob(w, job);
    await press(w, "send it");
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
    expect(w.calls("job_resume")).toEqual([]);
  });
});

describe("R5: never twice", () => {
  it.each(["and send it", "then send it", "and then send it", "great, send it", "alright send it", "send my email", "send it off", "I want you to send it", "click the send button", "just send it already"])(
    "pressed '%s' right after the draft: the send line, nothing joined or redone",
    async (line) => {
      const w = await drafted();
      command(w, DRAFT_LINE);
      await press(w, line, 1_500);
      expect(w.calls("g_draft").length, roads(w)).toBe(1);
      expect(w.calls("runTask")).toEqual([]);
      expect(w.calls("getRoute")).toEqual([]);
      expect(routed(w).filter((r) => r.includes("Draft an email")).length, "only the first time").toBe(1);
      expect(said(w).at(-1), roads(w)).toBe(NEVER);
    },
  );
  it.each(["draft an email to myself saying test and", "draft an email to myself saying test,"])("after '%s', a pressed 'and send it' never joins", async (cmd) => {
    const w = await drafted();
    command(w, cmd);
    await press(w, "and send it", 1_500);
    expect(w.calls("g_draft").length, roads(w)).toBe(1);
    expect(routed(w).filter((r) => r.includes("and send it"))).toEqual([]);
    expect(said(w).at(-1), roads(w)).toBe(NEVER);
  });
  it("an unsure 'and send it' does nothing at all", async () => {
    const w = await drafted();
    command(w, "draft an email to myself saying test and");
    await room(w, "and send it", 1_500);
    expect(w.calls("g_draft").length, roads(w)).toBe(1);
    expect(w.calls("runTask")).toEqual([]);
    expect(said(w)).not.toContain(NEVER);
  });
  it.each([
    "reply to Professor Lee saying thanks", "forward the syllabus email to mom", "respond to Sam's email that I'm in", "shoot my professor an email", "email Sam",
    "write back to the last email", "compose a message to the dean in gmail", "tell my professor by email I'll be late", "write my boss an e-mail",
    "draft a reply to Dr. Kim", "answer Bob's email saying yes",
  ])("no bare go replays '%s'", async (cmd) => {
    for (const go of ["go", "do it"]) {
      const w = await world();
      command(w, cmd);
      await press(w, go);
      expect(routed(w), `${go}: ${roads(w)}`).not.toContain(cmd);
      expect(w.calls("g_draft")).toEqual([]);
      expect(w.calls("runTask")).toEqual([]);
      vi.useRealTimers();
    }
  });
  it.each(["open my email", "look up who invented email"])("PINS: 'go' still redoes '%s'", async (cmd) => {
    const w = await world();
    command(w, cmd);
    await press(w, "go");
    expect(routed(w), roads(w)).toContain(cmd);
  });
});

describe("R6: with no email in the last 10 minutes, 'send it' is as on main", () => {
  const CMDS = ["message Sam on Slack saying hi", "open chatgpt and type hello", "post this in the group chat"];
  it.each(CMDS.flatMap((c) => ["send it", "yes send it"].map((l) => [c, l])))("after '%s', pressed '%s': redone (as on main)", async (cmd, line) => {
    const w = await world();
    command(w, cmd);
    await press(w, line);
    expect(routed(w), roads(w)).toContain(cmd);
    expect(said(w)).not.toContain(NONE);
    expect(said(w)).not.toContain(NEVER);
  });
  it.each(["send it", "press send", "hit send for me", "send the message", "click the send button"])("with nothing before, pressed '%s': never the email lines (as on main)", async (line) => {
    const w = await world();
    await press(w, line);
    expect(said(w), roads(w)).not.toContain(NONE);
    expect(said(w)).not.toContain(NEVER);
    expect(w.calls("g_draft")).toEqual([]);
  });
  it.each(["press send", "send the message", "click the send button"])("typed '%s' with a Slack command before: handed on (as on main)", async (line) => {
    const w = await world();
    command(w, CMDS[0]);
    await typed(w, line);
    expect(said(w), roads(w)).not.toContain(NONE);
    expect(w.calls("getRoute").length + w.calls("runTask").length, roads(w)).toBeGreaterThan(0);
  });
  it.each([
    "draft an email to bob@x.com saying hi", "reply to Professor Lee saying thanks", "forward the syllabus email to mom",
  ])("an older email command ('%s') is not replayed: the no-email line", async (cmd) => {
    const w = await world();
    command(w, cmd);
    await press(w, "send it");
    expect(routed(w), roads(w)).not.toContain(cmd);
    expect(w.calls("g_draft")).toEqual([]);
    expect(said(w).at(-1), roads(w)).toBe(NONE);
  });
  it("a task question asked after the draft gets the answer (as on main)", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.pendingTask.current = "send a message to Sam on Slack";
    w.env.taskQuestion = { current: "Want me to send it?" };
    w.env.taskAskAt.current = Date.now();
    await typed(w, "send it");
    expect(w.calls("runTask").length, roads(w)).toBe(1);
    expect(said(w)).not.toContain(NEVER);
  });
  it("a job question asked after the draft gets the answer (as on main)", async () => {
    const w = await drafted();
    await later(20_000);
    w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
    await typed(w, "send it");
    expect(w.calls("job_resume"), roads(w)).toEqual([[true]]);
    expect(said(w)).not.toContain(NEVER);
  });
});

describe("R7: which words open it blank", () => {
  const asked = async () => {
    const w = await world([NEED, BLANK]);
    await press(w, "email Professor Weltman that I will miss Friday");
    expect(said(w)).toContain(NEED.text);
    return w;
  };
  const OPEN = ["open it blank", "Open it blank.", "leave it blank", "blank", "just open it"];
  const UNSURE = ["I don't know", "I don't have it", "not sure", "skip"];
  const blankOpened = (w: World) => {
    expect(w.calls("g_draft").length, roads(w)).toBe(2);
    expect(w.calls("g_draft")[1]).toEqual([w.calls("g_draft")[0][0], { blank: true }]);
    expect(w.calls("g_send")).toEqual([]);
  };
  it.each(OPEN)("on the mic he opened himself: '%s'", async (line) => {
    const w = await asked();
    await room(w, line, 500);
    blankOpened(w);
  });
  it.each(UNSURE)("on the mic he opened himself, '%s' needs a press", async (line) => {
    const w = await asked();
    await room(w, line, 500);
    expect(w.calls("g_draft").length, roads(w)).toBe(1);
  });
  it.each([...OPEN, ...UNSURE])("pressed '%s'", async (line) => {
    const w = await asked();
    await press(w, line);
    blankOpened(w);
  });
  it.each([...OPEN, ...UNSURE])("typed '%s'", async (line) => {
    const w = await asked();
    await typed(w, line);
    blankOpened(w);
  });
});
