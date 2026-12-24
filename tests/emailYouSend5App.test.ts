// Email round 5, the app. R5: a yes that adds a time reaches the calendar and a waiting job. R6: after a command that is
// not about writing an email, "send it" is not answered as if it were. Tests only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { declOf, evalApp, flush, mount, pttLine, roads, setMode, settle, type World } from "./emailYouSendHarness";
import { mainParseAnswer } from "./emailYouSendMainFrozen";

const NO_DRAFT = "I don't have an email ready. Tell me who it's for and what to say.";
afterEach(() => void vi.useRealTimers());

const world = async () => {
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
  milo.google = {
    draft: rec("g_draft", () => ({ ok: false, text: "" })),
    send: rec("g_send", () => ({ ok: true, text: "" })),
    eventParse: rec("g_event_parse", () => ({ ok: true, ev: { title: "Dinner", start: "2027-01-05T19:00:00" }, text: "Add dinner Tuesday at 7?" })),
    eventAdd: rec("g_event_add", () => ({ ok: true, text: "Added." })),
  };
  return w;
};
const done = new WeakMap<World, Set<unknown[]>>();
const lines = new WeakMap<World, number>();
const press = async (w: World, text: string, wait = 6_000) => {
  await vi.advanceTimersByTimeAsync(wait);
  await flush();
  await setMode(w.e, "once", { auto: true });
  await flush();
  const i = lines.get(w) ?? 0;
  lines.set(w, i + 1);
  await pttLine(w, text, i);
  if (!done.has(w)) done.set(w, new Set());
  await settle(w, done.get(w));
  await flush();
};

describe("R5: the calendar takes a yes that adds a time", () => {
  // ("ok tonight at 8" is pinned on parseAnswer only: in the app the leading "ok" is taken off before it, on main too)
  // (email polish P2 wins: a yes with another day or time adds nothing yet and asks with the new one)
  it.each(["yes, tomorrow at 5", "yes add it for tomorrow"])("'%s' asks '... instead?' first", async (line) => {
    const w = await world();
    await press(w, "add dinner to my calendar friday at 7");
    await press(w, line);
    expect(w.calls("g_event_add"), roads(w)).toEqual([]);
    expect(w.calls("say").filter((a) => /instead\?/i.test(String(a[0]))).length, roads(w)).toBe(1);
  });
  it.each(["Sure, I don't see why not", "yes don't stop"])("'%s'", async (line) => {
    const w = await world();
    await press(w, "add dinner to my calendar friday at 7");
    await press(w, line);
    expect(w.calls("g_event_add").length, roads(w)).toBe(1);
  });
  it.each(["yes, but not tomorrow", "sure, later", "don't add it tonight"])("PINS: '%s' adds nothing", async (line) => {
    const w = await world();
    await press(w, "add dinner to my calendar friday at 7");
    await press(w, line);
    expect(w.calls("g_event_add"), roads(w)).toEqual([]);
  });
});

const APPROVE = /^(yes|yeah|yep|sure|go ahead|do it|ok(ay)?|submit( it)?|turn (it|this) in|hand it in|send it|approved?)\b/;
const STARTS = ["yes", "yeah", "yep", "sure", "go ahead", "do it", "ok", "okay", "submit it", "turn it in", "hand it in", "send it", "approved"];
const TIMES = [
  "tomorrow", "tonight", "tomorrow at 5", "for tomorrow", "add it for tomorrow", "tonight at 8", "post it tomorrow", "schedule it for tomorrow",
  "submit it before tonight", "book it for tomorrow night", "I don't see why not", "don't stop",
];
const HELD = ["not tomorrow", "don't, tomorrow", "not yet", "don't", "never", "stop", "later", "later tonight", "wait till tomorrow", "hold on", "in an hour"];
describe("R5: job approvals, compared with main", () => {
  const voice = async () => {
    const w = await mount();
    const calls: unknown[] = [];
    (w.env.window as { milo: Record<string, unknown> }).milo.jobResume = async (a: unknown) => void calls.push(a);
    const jobVoice = evalApp(declOf("jobVoice")!.replace(/^const jobVoice = /, "").replace(/;\s*$/, ""), w.env, w.missing) as (t: string) => boolean;
    return (line: string) => {
      calls.length = 0;
      w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
      jobVoice(line);
      return [...calls];
    };
  };
  // (Dec 24, E2: a job is never run now when he said when; was "a time added: approved as on main")
  it("a time that is not now approves nothing", async () => {
    const say = await voice();
    // ("for tomorrow" alone may name the work, as "for Friday" does: not pinned either way)
    const NOT_A_TIME = ["I don't see why not", "don't stop"];
    const when = TIMES.filter((t) => !NOT_A_TIME.includes(t) && !["for tomorrow", "add it for tomorrow"].includes(t));
    const all = STARTS.flatMap((s) => when.map((t) => `${s}, ${t}`));
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((l) => say(l.toLowerCase()).includes(true))).toEqual([]);
    const yes = STARTS.flatMap((s) => NOT_A_TIME.map((t) => `${s}, ${t}`));
    expect(yes.filter((l) => !APPROVE.test(l.toLowerCase()) || JSON.stringify(say(l.toLowerCase())) !== "[true]")).toEqual([]);
  });
  it("a refusal or 'later': nothing is approved", async () => {
    const say = await voice();
    const all = STARTS.flatMap((s) => HELD.map((t) => `${s}, ${t}`));
    expect(all.filter((l) => say(l.toLowerCase()).includes(true))).toEqual([]);
  });
  it("the list is really main's yes", () => expect(mainParseAnswer("yes, tomorrow at 5")).toBe("yes"));
});

const sendItAfter = async (cmd: string) => {
  const w = await world();
  w.env.lastCommand.current = cmd;
  w.env.lastCommandAt.current = Date.now();
  w.env.lastCommandSure.current = true;
  w.env.lastRun.current = { text: cmd, at: Date.now(), sure: true };
  await press(w, "send it");
  return { w, said: w.calls("say").map((a) => String(a[0])) };
};
describe("R6: 'send it' with no email", () => {
  it.each([
    "reply to the discussion post", "respond to the prompt in my essay", "forward 10 seconds", "compose a poem", "remind me to email Bob",
  ])("after '%s': not the email line", async (cmd) => {
    const { w, said } = await sendItAfter(cmd);
    expect(said, roads(w)).not.toContain(NO_DRAFT);
  });
  it.each(["reply to Sam's email", "forward the syllabus email to mom"])("PINS: after '%s': the email line, never replayed", async (cmd) => {
    const { w, said } = await sendItAfter(cmd);
    expect(said.at(-1), roads(w)).toBe(NO_DRAFT);
    expect(w.calls("g_draft")).toEqual([]);
  });
});
