// Email polish P1 and P2, on App's real microphone, routeRef and googleVoice. He proposed one time; the student answers.
// Tests only. The mocked eventParse always answers with the OLD event: the new time is worked out in the app.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flush, mount, pttLine, roads, setMode, settle, type World } from "./emailYouSendHarness";

afterEach(() => void vi.useRealTimers());

// Saturday Jan 2 2027, 10 am. He proposes Tuesday Jan 5 at 7 pm.
const NOW = new Date(2027, 0, 2, 10, 0, 0);
const OLD = "2027-01-05T19:00:00";
type Ev = { title: string; start: string; end?: string };
const world = async (ev: Ev = { title: "Dinner", start: OLD }) => {
  const w = await mount();
  vi.setSystemTime(NOW);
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
    eventParse: rec("g_event_parse", () => ({ ok: true, ev: { ...ev }, text: "Add \"Dinner\" on Tuesday, Jan 5 at 7:00 PM to your calendar?" })),
    eventAdd: rec("g_event_add", () => ({ ok: true, text: "Added." })),
  };
  return w;
};
const done = new WeakMap<World, Set<unknown[]>>();
const lines = new WeakMap<World, number>();
const press = async (w: World, text: string) => {
  await vi.advanceTimersByTimeAsync(6_000);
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
const ASK = "add dinner to my calendar tuesday at 7";
const answered = async (line: string, ev?: Ev) => {
  const w = await world(ev);
  await press(w, ASK);
  expect(w.calls("g_event_parse").length, roads(w)).toBe(1);
  const before = w.calls("say").length;
  await press(w, line);
  return { w, said: () => w.calls("say").slice(before).map((a) => String(a[0])), added: () => w.calls("g_event_add").map((a) => a[0] as Ev) };
};
const at = (s: string) => new Date(s).getTime();

describe("P1 and P3: a plain yes adds the event he proposed", () => {
  it.each([
    "go ahead and add it", "yes go ahead and add it", "yep add it", "sure, put it in", "sure I don't care", "yes you don't need to ask",
    "yes I can't wait", "yes don't ask again", "yes it isn't a problem", "yeah why not", "no problem, go ahead", "no worries, add it",
  ])("'%s'", async (line) => {
    const r = await answered(line);
    expect(r.added().map((e) => e.start), roads(r.w)).toEqual([OLD]);
  });
  it.each(["please dont", "please don't", "dont", "nah dont", "yes no wait", "yes, not yet", "yes but later", "yes wait"])("not yes: '%s'", async (line) => {
    const r = await answered(line);
    expect(r.added(), roads(r.w)).toEqual([]);
  });
});

describe("P2: the same time or day said again is a plain yes", () => {
  it.each(["yes, at 7", "yes at 7 pm", "yeah, 7pm", "yes, tuesday", "sure, tuesday at 7", "yes tuesday at 7 pm", "yep, at seven", "yes, 7:00 works"])("'%s'", async (line) => {
    const r = await answered(line);
    expect(r.added().map((e) => e.start), roads(r.w)).toEqual([OLD]);
  });
});

// [line, the new start, what the question must hold]
const MOVES: [string, string, RegExp[]][] = [
  ["ok tonight at 8", "2027-01-02T20:00:00", [/(tonight|today) at 8/i]],
  ["yes, tonight at 8", "2027-01-02T20:00:00", [/(tonight|today) at 8/i]],
  ["yeah tomorrow", "2027-01-03T19:00:00", [/tomorrow at 7(:00)? ?p\.?m/i]],
  ["yes, tomorrow", "2027-01-03T19:00:00", [/tomorrow at 7(:00)? ?p\.?m/i]],
  ["yes add it for tomorrow", "2027-01-03T19:00:00", [/tomorrow at 7/i]],
  ["yes, tomorrow at 5", "2027-01-03T17:00:00", [/tomorrow at 5(:00)? ?p\.?m/i]],
  ["yes, at 8", "2027-01-05T20:00:00", [/at 8(:00)? ?p\.?m/i]],
  ["yes at 6", "2027-01-05T18:00:00", [/at 6(:00)? ?p\.?m/i]],
  ["sure, 8:30", "2027-01-05T20:30:00", [/8:30/]],
  ["yes, at 11 am", "2027-01-05T11:00:00", [/at 11(:00)? ?a\.?m/i]],
  ["yes, wednesday at noon", "2027-01-06T12:00:00", [/wednesday/i, /noon|12(:00)? ?p\.?m/i]],
  ["yeah, friday", "2027-01-08T19:00:00", [/friday at 7/i]],
  ["yes but make it 8", "2027-01-05T20:00:00", [/at 8(:00)? ?p\.?m/i]],
];
describe("P2: a yes with another time or day asks once with the new one, never adds the old", () => {
  describe.each(MOVES)("'%s'", (line, start, holds) => {
    it("adds nothing yet and asks '... instead?'", async () => {
      const r = await answered(line);
      expect(r.added(), roads(r.w)).toEqual([]);
      const q = r.said().filter((s) => /instead\?/i.test(s));
      expect(q.length, roads(r.w)).toBe(1);
      for (const re of holds) expect(q[0]).toMatch(re);
    });
    it("yes then adds the new one, once", async () => {
      const r = await answered(line);
      await press(r.w, "yes");
      expect(r.added().map((e) => at(e.start)), roads(r.w)).toEqual([at(start)]);
    });
  });
  it("no to the new time adds nothing", async () => {
    const r = await answered("yes, at 8");
    await press(r.w, "no");
    expect(r.added(), roads(r.w)).toEqual([]);
  });
  it("the new time said again is a plain yes", async () => {
    const r = await answered("yes, at 8");
    await press(r.w, "yes, at 8");
    expect(r.added().map((e) => at(e.start)), roads(r.w)).toEqual([at("2027-01-05T20:00:00")]);
  });
  it("an event with an end keeps its length", async () => {
    const r = await answered("yes, tomorrow", { title: "Dinner", start: OLD, end: "2027-01-05T20:30:00" });
    await press(r.w, "yes");
    expect(r.added().map((e) => [at(e.start), at(e.end!)]), roads(r.w)).toEqual([[at("2027-01-03T19:00:00"), at("2027-01-03T20:30:00")]]);
  });
});

describe("P2: a yes with a change that is not clear asks which time, and adds nothing", () => {
  it.each(["yes, at a different time", "yes, 8 or 9", "yes, tomorrow or friday", "sure, another day", "yeah, change the time", "yes but a different day"])("'%s'", async (line) => {
    const r = await answered(line);
    expect(r.added(), roads(r.w)).toEqual([]);
    expect(r.said().filter((s) => /(\b(what|which) (time|day)\b|\bwhen\b)[^?]*\?/i.test(s)).length, roads(r.w)).toBe(1);
  });
});
