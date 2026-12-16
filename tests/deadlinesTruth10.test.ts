// W3 (deadlines), round 10: the round-9 reviewer's findings on PR #177 at 1a45c97, each as a behavior test that runs
// Milo's real code. No test reads source text: the spring fake D2L (evals/fakeD2L/seedSpring.ts) and its calendar feed
// through classData.dueRead, radar.ts, school.ts, firstRunCore.ts, decide.ts; FirstRun.tsx and RadarCard.tsx run for
// real (a tiny hook stand-in for React and a scripted window.milo for FirstRun; RadarCard is rendered with the radar's
// own rows). Not tested: App.tsx:3562 (the conversation note's count is inline in App, no harness and no pure helper)
// and the jsString use in d2l.ts (jsString round-trips every input; the plain JSON.stringify is still correct).
//
// The principle: a wrong answer is worse than a slow one. While an item's status is unknown, or D2L says it is turned
// in, Milo never states a count, says "Nothing due" or "all caught up", or lists, alerts or nudges about the work.
// Jake's decisions: J1 feed-only users get neutral wording ("On your calendar: ..."), never "Heads up", "Want to start
// it?" or "not turned in", and no "Start" offers. J2 calendar events that aren't work are not counted or alerted as
// homework.
//
// BL1 FirstRun says "You're all caught up" when the only work is an untaken close-only quiz. "Quiz 9: Networks": no due
//     date, Availability Ends Wednesday 11:59 PM, not taken; dueRead answers items [], closing [Quiz 9], pending 0.
//     FirstRun.tsx:249 and :284 build the week from `items` alone (weekOf(dr.items) / weekOf(full.items)), so :347
//     says LINES.clear and :539-541 shows "You're all caught up / Nothing's due in the next 7 days". Contract:
//     FirstRun's week includes the untaken `closing` items; never "caught up" while one exists; its offer says
//     "closes <day>", never "is due".
// BL2 A taken close-only quiz comes back as listed work when its class has nothing else on D2L's calendar.
//     classData.ts:677 `course: short.get(r.courseId) ?? ""`: a row that comes only from closeOnly (no class snapshot,
//     no due event in that class) gets course "", so its turned-in mark has an empty class and never matches the
//     feed's copy. Contract: a close-only row carries its class name and code (from the calendar entry itself when
//     the snapshot lacks it); a taken close-only quiz is never listed, counted, on the also-line, alerted or nudged,
//     before or after a feed scan.
// BL3 "Exam 2 Review" is counted as homework for a feed-only user: school.ts EVENT_WORDS needs "exam" and "review"
//     side by side. Contract: "review" next to or near an exam word, in either order, a number between, is an event;
//     plus the reviewer's other events and work titles. Not pinned: "Final" alone as work (Truth9's table row
//     ["Final", "event"] says the opposite; see the round-10 report).
// Should-fix
//  CC App.tsx:3562: the conversation note's `known` leaves out calendar-only items too (its total is the spoken count).
//  SB RadarCard.tsx:82: no Start button on a calendar-only "closes" item with a portal.
//  FA A failed attempts read (GET attempts answers 500) on a close-only quiz: the same as a due quiz whose status read
//     fails (listed with its status unknown, never "checked", never "not turned in", never alerted). Guard only: at
//     1a45c97 the two already behave the same (see the round-10 report).
//  JS d2l.ts fileBase64 (:821), postToTopic (:912), deletePost (:930) build their JavaScript strings through jsString().
// Not in this round: classStore.test.ts:279's "all caught up ... Also past due ... couldn't check" wording, and Start
// buttons on the card for feed-only users (both waiting on Jake).
//
// The clock is pinned (Date only; timers are real). The D2L page is played without Electron (FakeWin runs the
// JavaScript Milo sends against the fake), as in rounds 4 to 9.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed } from "../evals/fakeD2L/seedSpring";

const HOME_TZ = "America/Chicago";

// ---------- the network between Milo and D2L, scriptable ----------
type Rule = { test: (path: string, via: "milo" | "chrome") => boolean; status?: number; type?: string; body?: string };
type Delay = { test: (path: string) => boolean; ms: number };
const net = vi.hoisted(() => ({
  cookie: "",
  base: "",
  rules: [] as Rule[],
  delays: [] as Delay[],
  stalls: [] as (() => void)[],
  log: [] as { path: string; via: "milo" | "chrome" }[],
  chrome: { connected: false, calls: [] as string[] },
}));
async function through(url: URL, via: "milo" | "chrome", init: RequestInit = {}): Promise<Response> {
  const api = url.pathname.startsWith("/d2l/api/");
  if (api) net.log.push({ path: url.pathname + url.search, via });
  const wait = api ? net.delays.filter((d) => d.test(url.pathname)).reduce((n, d) => n + d.ms, 0) : 0;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  const rule = net.rules.find((r) => r.test(url.pathname, via));
  if (rule) return new Response(rule.body ?? "boom", { status: rule.status ?? 500, headers: { "content-type": rule.type ?? "text/plain" } });
  const headers = new Headers(init.headers);
  if (net.cookie) headers.set("cookie", net.cookie);
  return await fetch(url, { method: init.method, body: init.body, headers, redirect: "follow" });
}
vi.mock("electron", async (importOriginal) => {
  const stub = await importOriginal<Record<string, unknown>>();
  class FakeWin {
    destroyed = false;
    url = "";
    webContents = {
      setAudioMuted: () => {},
      getURL: () => this.url,
      getTitle: () => "Homepage",
      isLoading: () => false,
      executeJavaScript: async (js: string) => {
        const here = this.url || net.base;
        const pageFetch = (input: string, init: RequestInit = {}) => through(new URL(String(input), here), "milo", init);
        const run = new Function("fetch", "location", "localStorage", "btoa", `return (${js});`);
        return run(pageFetch, { host: new URL(here).host, href: here, origin: new URL(here).origin }, { getItem: () => "fake-xsrf" }, btoa);
      },
    };
    async loadURL(url: string) {
      let at = url;
      for (let i = 0; i < 5; i++) {
        const r = await fetch(at, { redirect: "manual", headers: net.cookie ? { cookie: net.cookie } : {} });
        const to = r.headers.get("location");
        await r.arrayBuffer();
        if (r.status < 300 || r.status >= 400 || !to) break;
        at = new URL(to, at).href;
      }
      this.url = at;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { ...stub, BrowserWindow: FakeWin };
});
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => net.chrome.connected,
  call: async (cmd: string, a: { url?: string } = {}) => {
    if (!net.chrome.connected) throw new Error("extension gone");
    if (cmd !== "d2l_fetch" || !a.url) return null;
    net.chrome.calls.push(a.url);
    const r = await through(new URL(a.url), "chrome", { headers: { Accept: "application/json" } });
    return { s: r.status, t: r.headers.get("content-type") || "", b: await r.text(), url: r.url || a.url };
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

// ---------- the student ----------
const MON_NOON = new Date("2027-02-22T18:00:00Z"); // Monday Feb 22, noon in Fort Worth (the spring seed's "now")
const HW6 = "Homework 6: Inventory and Cash"; // ACCT folder 52012, due Wednesday 11:59 PM
const RESP6 = "Response 6: the bus driver op-ed";
const ACCT_NAME = "Fundamentals of Accounting 030 (Ledgerman)";
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const FEED_ALL = { from: -Infinity, to: Infinity }; // what App's scanFeed says a feed covers
const PORTAL = { portal: true };
const FORBIDDEN = /want to start|heads up|start it|not turned in|haven't turned in|still need to/i;

function resetNet() {
  net.rules = [];
  net.delays = [];
  net.log = [];
  net.chrome.connected = false;
  net.chrome.calls = [];
}
const open: FakeD2L[] = [];
afterEach(() => {
  for (const r of net.stalls.splice(0)) r();
  resetNet();
  while (open.length) open.pop()!.close();
  vi.useRealTimers();
  process.env.TZ = HOME_TZ;
});

async function loadMilo() {
  const D = await import("../src/main/d2l");
  const CD = await import("../src/main/classData");
  const R = await import("../src/renderer/radar");
  const S = await import("../src/main/school");
  return { D, CD, R, S };
}
async function boot(seed: FakeD2LSeed = springSeed, now: Date = MON_NOON) {
  vi.resetModules();
  resetNet();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(now);
  const d2l: FakeD2L = await startFakeD2L({ seed, now });
  open.push(d2l);
  net.base = d2l.url;
  net.cookie = await fakeLogin(d2l.url, "jordan.example");
  const feedText = async () => (await fetch(`${d2l.url}/d2l/le/calendar/feed/user/feed.ics?token=${seed.feedToken}`)).text();
  return { d2l, seed, portal: `${d2l.url}/d2l/home`, now: now.getTime(), feedText, ...(await loadMilo()) };
}
async function pureRadar() {
  vi.resetModules();
  return await import("../src/renderer/radar");
}
type Mods = Awaited<ReturnType<typeof loadMilo>>;
type RadarMod = Mods["R"];
type Read = Awaited<ReturnType<Mods["CD"]["dueRead"]>>;
type RadarT = ReturnType<RadarMod["emptyRadar"]>;
type Opts = Parameters<Mods["CD"]["dueRead"]>[2];
type AlertT = ReturnType<RadarMod["pendingAlerts"]>[number];
const scan = (R: RadarMod, r: RadarT, read: Read, at: number) => R.mergeScan(r, read.items, at, { via: "d2l", covers: read.covers });
const alertsWithPortal = (R: RadarMod, r: RadarT, t: number): AlertT[] => (R.pendingAlerts as (r: RadarT, now: number, o?: { portal?: boolean }) => AlertT[])(r, t, PORTAL);

function countOf(line: string): number {
  const m = line.match(/^(\d+) things\b/);
  if (m) return Number(m[1]);
  if (/^One thing\b/.test(line)) return 1;
  if (/^Nothing due\b/.test(line)) return 0;
  return NaN; // no count stated
}
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** A D2L item whose status D2L just read: not turned in. */
const item = (title: string, course: string, due: number) => ({ title, course, due: "", due_iso: iso(due), checked: true, done: false });
/** The same item as a calendar feed lists it: status never read. */
const feedItem = (title: string, course: string, due: number) => ({ title, course, due: "", due_iso: iso(due) });
/** A D2L item with D2L's own course code (B3: classData carries courses()' `code` through the due items). */
const coded = <T extends object>(x: T, code: string) => Object.assign({}, x, { code });
const d2lCovers = (now: number) => ({ from: now - DAY, to: now + 60 * DAY });

/** Text for an iCalendar TEXT value (RFC 5545 3.3.11): the backslash first, then newlines, commas and semicolons. */
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const stampOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
};
type Ev = { summary: string; at: number; location: string; uid?: string; url?: string };
const icsOf = (evs: Ev[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    ...evs.flatMap((e, i) => [
      "BEGIN:VEVENT",
      `UID:${e.uid ?? `t9-${i}@test`}`,
      `DTSTART:${stampOf(e.at)}`,
      `DTEND:${stampOf(e.at)}`,
      `SUMMARY:${icsText(e.summary)}`,
      `LOCATION:${icsText(e.location)}`,
      ...(e.url ? [`URL:${e.url}`] : []),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n") + "\r\n";

const Q9 = "Quiz 9: Networks"; // BIS quiz 72039: no due date, closes Wednesday 11:59 PM
const BIS = "Business Information Systems";
const WED = MON_NOON.getTime() + 2 * DAY + 11 * HOUR + 59 * 60e3;
const isQ9 = (x: { title: string }) => x.title === Q9;
const quiz9 = (taken: boolean) => ({ id: 72039, name: Q9, due: null, end: { day: 2, at: "23:59" }, minutes: 15, attempts: 1, description: "Covers Unit 4.", questions: [{ text: "A question." }], ...(taken ? { taken: { day: -1, at: "20:00" } } : {}) });
/** Business Information Systems has only Quiz 9 (close only) in D2L; no plain events anywhere. `alone`: it is the only
 *  class, so Quiz 9 is the only item anywhere. No class snapshot is cached (a cold start). */
async function onlyQuiz9(o: { taken: boolean; alone: boolean }) {
  const seed = copy(springSeed);
  for (const c of seed.courses) c.events = [];
  const bis = course(seed, "INSC");
  bis.assignments = [];
  bis.forums = [];
  bis.quizzes = [quiz9(o.taken)];
  if (o.alone) seed.courses = [bis];
  const b = await boot(seed);
  const text = await b.feedText();
  expect(text, "guard: the feed has Quiz 9's close event").toContain(`SUMMARY:${Q9} - Availability Ends`);
  expect(text, "guard: and no due event for it").not.toContain(`SUMMARY:${Q9} - Due`);
  expect(b.CD.cachedSnapshot(b.portal), "guard: no cached class snapshot").toBeNull();
  return { b, text };
}

// ---------- a tiny stand-in for React's hooks, so FirstRun.tsx (the real component) can run in plain Node ----------
const rt = vi.hoisted(() => ({
  slots: [] as any[],
  at: 0,
  queued: [] as (() => void)[],
  redraw: () => {},
  tree: null as unknown,
}));
vi.mock("react", async (importOriginal) => {
  const R = await importOriginal<typeof import("react")>();
  const useState = (init: unknown) => {
    const k = rt.at++;
    if (!(k in rt.slots)) rt.slots[k] = { v: typeof init === "function" ? (init as () => unknown)() : init };
    const s = rt.slots[k];
    return [
      s.v,
      (n: unknown) => {
        const nv = typeof n === "function" ? (n as (p: unknown) => unknown)(s.v) : n;
        if (!Object.is(nv, s.v)) {
          s.v = nv;
          rt.redraw();
        }
      },
    ];
  };
  const useRef = (init: unknown) => {
    const k = rt.at++;
    if (!(k in rt.slots)) rt.slots[k] = { current: init };
    return rt.slots[k];
  };
  const useEffect = (fn: () => unknown, deps?: unknown[]) => {
    const k = rt.at++;
    const prev = rt.slots[k];
    const changed = !prev || !deps || !prev.deps || deps.some((d, i) => !Object.is(d, prev.deps[i]));
    if (!prev) rt.slots[k] = { deps, cleanup: undefined };
    if (changed) {
      rt.slots[k].deps = deps;
      rt.queued.push(() => {
        if (typeof rt.slots[k].cleanup === "function") (rt.slots[k].cleanup as () => void)();
        rt.slots[k].cleanup = fn();
      });
    }
  };
  const useMemo = (fn: () => unknown) => fn();
  const useCallback = (fn: unknown) => fn;
  const patch = { useState, useRef, useEffect, useLayoutEffect: useEffect, useMemo, useCallback };
  return { ...R, ...patch, default: { ...R, ...patch } };
});
vi.mock("../src/renderer/voice", () => ({ prefetch: async () => {}, voiceReady: () => {} }));
vi.mock("../src/renderer/sfx", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));
vi.mock("../src/renderer/MiloArt", () => ({ default: () => null }));
vi.mock("../src/renderer/Effects", () => ({ Confetti: () => null }));

type FrProps = Record<string, unknown>;
type El = { type?: unknown; props?: { children?: unknown; [k: string]: unknown } };
const kids = (n: unknown): unknown[] => (Array.isArray(n) ? n.flatMap(kids) : n == null || typeof n === "boolean" ? [] : [n]);
const textOf = (n: unknown): string => kids(n).map((x) => (typeof x === "object" ? textOf((x as El).props?.children) : String(x))).join("");
function find(n: unknown, pick: (e: El) => boolean, out: El[] = []): El[] {
  for (const x of kids(n)) {
    if (typeof x !== "object") continue;
    const e = x as El;
    if (pick(e)) out.push(e);
    find(e.props?.children, pick, out);
  }
  return out;
}

/** Runs FirstRun as a student would: types a name, picks TCU, and is already signed in to D2L; `d2lDue` is what main
 *  answers. Returns every line Milo said, in order, once the first run reaches its offer or its "clear" step (or 20 s). */
async function runFirstRun(due: { items: unknown[]; closing?: unknown[]; pending?: number }) {
  rt.slots = [];
  rt.at = 0;
  rt.queued = [];
  const said: string[] = [];
  const steps: string[] = [];
  const g = globalThis as any;
  const realWindow = g.window;
  g.window = {
    milo: {
      accountEnsure: async () => true,
      d2lCheck: async () => ({ ok: true, signin: false, text: "", chrome: false }),
      d2lCourses: async () => ({ ok: true, courses: [{ name: "Business Information Systems", short: "Business Information Systems" }] }),
      d2lDue: async () => ({ ok: true, covers: { from: 0, to: 0 }, pending: 0, ...due }),
      home: { grades: async () => [] },
      onD2lDueLater: () => () => {},
    },
  };
  const props: FrProps = {
    name: "Sam",
    setName: () => {},
    speaking: false,
    say: async (t: string) => void said.push(t),
    voice: true,
    onVoice: () => {},
    setPortal: () => {},
    signIn: false,
    openSignIn: () => {},
    onConnected: () => {},
    onFinish: () => {},
    hover: () => {},
    log: (ev: string, d?: Record<string, unknown>) => ev === "firstrun_step" && steps.push(String(d?.step)),
  };
  const { default: FirstRun } = await import("../src/renderer/FirstRun");
  let dirty = true;
  let stop = false;
  rt.redraw = () => (dirty = true);
  const draw = () => {
    rt.at = 0;
    rt.tree = (FirstRun as unknown as (p: FrProps) => unknown)(props);
    const run = rt.queued.splice(0);
    for (const f of run) f();
  };
  const press = (pick: (e: El) => boolean) => {
    const b = find(rt.tree, pick)[0];
    if (b) (b.props!.onClick as () => void)();
    return !!b;
  };
  const started = Date.now();
  let clicked = 0;
  try {
    while (Date.now() - started < 20000 && !stop) {
      if (dirty || rt.queued.length) {
        dirty = false;
        draw();
      } else await new Promise((ok) => setTimeout(ok, 25));
      const step = steps[steps.length - 1] ?? "hi";
      if (clicked === 0 && step === "hi" && press((e) => e.type === "button" && String(e.props?.className ?? "").includes("fr-go"))) clicked = 1;
      else if (clicked === 1 && step === "school" && press((e) => e.type === "button" && e.props?.role === "option")) clicked = 2;
      if (step === "offer" || step === "clear") {
        await new Promise((ok) => setTimeout(ok, 150)); // his line for that step
        draw();
        stop = true;
      }
    }
  } finally {
    rt.redraw = () => {};
    g.window = realWindow;
  }
  return { said, steps };
}

const tomorrowEnd = () => {
  const d = new Date(Date.now() + DAY);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T23:59`;
};
const closesQuiz = () => ({ title: "Quiz 9: Networks", course: "Business Information Systems", due: "", due_iso: tomorrowEnd(), kind: "closes", checked: true, done: false });

// =====================================================================================================
describe("BL1: FirstRun never says 'You're all caught up' when the only work is an untaken close-only quiz", () => {
  it("guard (the repro): dueRead answers items [], closing [Quiz 9], pending 0; the week from `items` alone is empty, with `closing` it has Quiz 9", async () => {
    const { b } = await onlyQuiz9({ taken: false, alone: true });
    const r = await b.CD.dueRead(b.portal, b.now, { later: () => {} } as Opts); // FirstRun's no-option read
    expect(titles(r.items)).toEqual([]);
    expect(titles(r.closing ?? [])).toEqual([Q9]);
    expect(r.closing![0].kind).toBe("closes");
    expect(r.pending).toBe(0);
    const { weekOf } = await import("../src/renderer/firstRunCore");
    const { firstOffer } = await import("../src/renderer/decide");
    expect(titles(weekOf(r.items, b.now)), "guard: what FirstRun reads today (whole and empty: 'You're all caught up')").toEqual([]);
    const week = weekOf([...r.items, ...(r.closing ?? [])], b.now);
    expect(titles(week), "guard: weekOf keeps a closing item").toEqual([Q9]);
    expect(firstOffer(week, b.now)?.title, "guard: firstOffer offers it (so the step is 'offer', never 'clear')").toBe(Q9);
  }, 90000);

  it("BL1: a quiz closing tomorrow (nothing else due): the first run is never 'all caught up'", async () => {
    const { said } = await runFirstRun({ items: [], closing: [closesQuiz()] });
    expect(said.join(" | "), `guard: the first run reached its last step ("${said.join(" | ")}")`).toMatch(/\bclasses?\b|one class/i);
    expect(said.join(" | "), "Quiz 9 closes tomorrow and Milo says the student is all caught up").not.toMatch(/all caught up/i);
  }, 40000);

  it("BL1: the quiz that closes tomorrow is named on the first-run screen (counted as this week's work), worded 'closes'", async () => {
    const { said } = await runFirstRun({ items: [], closing: [closesQuiz()] });
    const line = said.find((s) => /Quiz 9/.test(s)) ?? "";
    expect(line, `no line names Quiz 9 (said: ${said.join(" | ")})`).not.toBe("");
    expect(line, `Quiz 9 only closes; it is not "due" (${line})`).not.toMatch(/\bis due\b/i);
    expect(line).toMatch(/\bcloses\b/i);
  }, 40000);

  it("BL1: a due item and a closing quiz in the same week are both counted ('two things')", async () => {
    const due = { title: "Homework 6: Inventory", course: "Business Information Systems", due: "", due_iso: iso(Date.now() + 2 * DAY), checked: true, done: false };
    const { said } = await runFirstRun({ items: [due], closing: [closesQuiz()] });
    expect(said.join(" | "), `one thing is counted, the quiz that closes tomorrow is left out (${said.join(" | ")})`).toMatch(/two things due this week|two things/i);
  }, 40000);
});

// =====================================================================================================
describe("BL2: a close-only quiz whose class has nothing else on D2L's calendar keeps its class; taken, it never comes back", () => {
  type B = Awaited<ReturnType<typeof boot>>;
  /** D2L at noon, the feed 1 s later, D2L again, the feed again. */
  async function scans(b: B, text: string) {
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    const d2l = (r: RadarT, at: number) => b.R.mergeScan(r, [...read.items, ...(read.closing ?? [])], at, { via: "d2l", covers: read.covers }); // App's ingest
    const feed = (r: RadarT, at: number) => b.R.mergeScan(r, b.S.parseIcs(text, at), at, { via: "feed", covers: FEED_ALL });
    const out: { r: RadarT; t: number; when: string }[] = [];
    let r = d2l(b.R.emptyRadar(), t0);
    out.push({ r, t: t0 + 500, when: "after D2L" });
    r = feed(r, t0 + 1000);
    out.push({ r, t: t0 + 1500, when: "after the feed" });
    r = d2l(r, t0 + 2000);
    r = feed(r, t0 + 3000);
    out.push({ r, t: t0 + 3500, when: "after D2L, then the feed again" });
    return { read, out };
  }
  /** Quiz 9 is nowhere: not a row, not counted, not on the also-line, not alerted (with or without a portal), not nudged. */
  function gone(b: B, out: { r: RadarT; t: number; when: string }[], base: number) {
    for (const { r, t, when } of out) {
      const line = b.R.dueLine(r, t, 7);
      expect(line, `${when}: the taken Quiz 9 is said ("${line}")`).not.toMatch(/Quiz 9/);
      expect(line, `${when}: "couldn't check" for a quiz D2L said is taken ("${line}")`).not.toMatch(/couldn't check|still checking/i);
      expect(countOf(line), `${when}: the count ("${line}")`).toBe(base);
      expect(b.R.listDue(r, t, 7).filter(isQ9).map((x) => `${x.title} (${x.course || "no class"}, ${x.kind})`), `${when}: the taken Quiz 9 is a card row (with a Start button)`).toEqual([]);
      expect(titles(b.R.uncheckedIn(r, t, 7)).filter((x) => x === Q9), `${when}: waits on a D2L check`).toEqual([]);
      for (const [who, a] of [
        ["pendingAlerts", b.R.pendingAlerts(r, t)],
        ["pendingAlerts with a portal", alertsWithPortal(b.R, r, t)],
      ] as const)
        expect(a.filter((x) => isQ9(x.item)).map((x) => x.item.title), `${when}: ${who} warns about the taken Quiz 9`).toEqual([]);
      expect(titles(b.R.shown(r.items, PORTAL)).filter((x) => x === Q9), `${when}: the taken Quiz 9 goes to the nudges`).toEqual([]);
      expect(titles(b.R.upcoming(r, t)).filter((x) => x === Q9), `${when}: the taken Quiz 9 is upcoming work`).toEqual([]);
    }
  }

  it("classData.ts:677: not taken: its `closing` row carries the class name and D2L's code (from the calendar entry)", async () => {
    const { b, text } = await onlyQuiz9({ taken: false, alone: false });
    const { read, out } = await scans(b, text);
    const q9 = (read.closing ?? []).filter(isQ9);
    expect(titles(q9), "guard: D2L lists Quiz 9 in `closing`").toEqual([Q9]);
    expect(q9[0].course, "Quiz 9's row has no class (short.get(courseId) ?? \"\": its class has no due event and no snapshot)").toMatch(/^Business Information Systems/);
    expect((q9[0] as { code?: string }).code, "and D2L's course code").toMatch(/^INSC20263/);
    for (const { r, t, when } of out) {
      const rows = b.R.listDue(r, t, 7).filter(isQ9);
      expect(rows.map((x) => x.course), `${when}: Quiz 9 is one row, with its class`).toEqual([expect.stringMatching(/^Business Information Systems/)]);
      const line = b.R.dueLine(r, t, 7);
      expect(line, `${when}: D2L's own Quiz 9 is said apart, as a calendar-only entry ("${line}")`).not.toMatch(/Also on your calendar: Quiz 9/);
      expect(line).not.toMatch(/couldn't check/i);
    }
  }, 90000);

  it("Repro A: taken yesterday, other classes have work: its turned-in mark names the class; never 'Also on your calendar: Quiz 9 ..., closes Wednesday' after a feed scan", async () => {
    const { b, text } = await onlyQuiz9({ taken: true, alone: false });
    const { read, out } = await scans(b, text);
    expect(titles([...read.items, ...(read.closing ?? [])]).filter((x) => x === Q9), "guard: D2L doesn't list the taken Quiz 9").toEqual([]);
    const mark = (read.covers.turnedIn ?? []).filter(isQ9);
    expect(titles(mark), "guard: D2L says Quiz 9 is turned in").toEqual([Q9]);
    const base = countOf(b.R.dueLine(out[0].r, out[0].t, 7));
    expect(Number.isFinite(base) && base > 0, "guard: D2L's own list states a count").toBe(true);
    expect(mark[0].course, "the turned-in mark has an empty class: it never matches the feed's 'Business Information Systems 060 (Query)' copy").toMatch(/^Business Information Systems/);
    gone(b, out, base);
  }, 90000);

  it("Repro B: taken, and the only item anywhere: never 'One thing this week. First up: Quiz 9 ...' after a feed scan", async () => {
    const { b, text } = await onlyQuiz9({ taken: true, alone: true });
    const { read, out } = await scans(b, text);
    expect(titles([...read.items, ...(read.closing ?? [])]), "guard: D2L lists nothing").toEqual([]);
    expect(titles(read.covers.turnedIn ?? []), "guard: D2L says Quiz 9 is turned in").toEqual([Q9]);
    expect(b.R.dueLine(out[0].r, out[0].t, 7), "guard: after D2L alone, nothing is due").toMatch(/^Nothing due this week\./);
    gone(b, out, 0);
  }, 90000);

  it("guard (pure): with the class on the mark, the feed's copy of a taken close-only quiz never comes back (the fix is in classData, not the radar)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const turnedIn = [coded({ title: Q9, course: BIS, due_iso: iso(WED) }, "INSC20263-060")];
    let r = R.mergeScan(R.emptyRadar(), [], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn } });
    r = R.mergeScan(r, [{ ...feedItem(Q9, "Business Information Systems 060 (Query)", WED), kind: "closes" }], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    expect(titles(R.listDue(r, t, 7))).toEqual([]);
    expect(R.dueLine(r, t, 7)).toMatch(/^Nothing due this week\./);
    expect(R.dueLine(r, t, 7)).not.toMatch(/Quiz 9/);
  });
});

// =====================================================================================================
describe("BL3: 'Exam 2 Review' is an event, 'HW 4' is work: the reviewer's titles (parseIcs, feed only)", () => {
  /** Each is a plain calendar event of one D2L class (no " - Due"), each on its own day at 10:00 AM, in a feed that also
   *  has D2L's own "Homework 6 - Due" (as Truth9's table). */
  async function kinds(table: string[]) {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const at = (i: number) => now + (i + 1) * DAY - 2 * HOUR;
    const evs = [{ summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME }, ...table.map((t, i) => ({ summary: t, at: at(i), location: ACCT_NAME }))];
    const got = S.parseIcs(icsOf(evs), now);
    const byIso = new Map(got.map((x) => [x.due_iso, x]));
    expect(table.filter((_, i) => !byIso.get(iso(at(i)))), "guard: every title is read from the feed").toEqual([]);
    return { S, of: (t: string) => (byIso.get(iso(at(table.indexOf(t))))!.kind === "event" ? "event" : "work") };
  }
  // "review" next to or near an exam word, in either order, a number between
  const REVIEWS = ["Exam 2 Review", "Review for Exam 2", "Quiz 2 review", "Midterm 1 review session"];
  const EVENTS = ["Grades due", "Midterm grades posted", "Reading day", "Quiz bowl", "Homework help session", "Paper conference with Dr. Smith"];
  // not here: "Final" alone (Truth9's table says it is an event) and "Extra credit"
  const WORK = ["HW 4", "Test", "Journal 4", "Read Chapter 7", "Persuasive Speech", "Report 2", "Pset 3"];
  // Truth9 rows that must not move
  const STAY_WORK = ["Peer review", "Reading Response 4", "Essay peer review", "Pop quiz", "Homework 7", "Term Paper", "Midterm", "Test 2", "Ch. 5 reading"];
  const STAY_EVENT = ["Quiz review", "Midterm review session", "Final", "Journal club", "Annual report", "Report card pickup", "Study session for Exam 2"];

  it("'review' with an exam word (either order, a number between) is an event, never counted as homework", async () => {
    const { S, of } = await kinds(REVIEWS);
    const wrong = REVIEWS.filter((t) => of(t) !== "event" || S.isWorkTitle(t));
    expect(wrong, "review sessions read as homework (EVENT_WORDS needs the exam word and 'review' side by side)").toEqual([]);
  });

  it("feed only: 'Exam 2 Review' tomorrow is not counted in 'what's due' and not alerted", async () => {
    const { S } = await kinds([]);
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const hw6 = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    const evs = [
      { summary: "Homework 6: Inventory and Cash - Due", at: hw6, location: ACCT_NAME },
      { summary: "Exam 2 Review", at: now + DAY - 2 * HOUR, location: ACCT_NAME },
    ];
    const r = R.mergeScan(R.emptyRadar(), S.parseIcs(icsOf(evs), now), now, { via: "feed", covers: FEED_ALL });
    const t = now + 1000;
    const line = R.dueLine(r, t, 7);
    expect(countOf(line), `the review session is counted as homework ("${line}")`).toBe(1);
    expect(line).toMatch(/First up: Homework 6/);
    expect(R.pendingAlerts(r, t).filter((a) => a.item.title === "Exam 2 Review").map((a) => a.why.join("+")), "an alert for a review session").toEqual([]);
  });

  it("the reviewer's other events: grades, a reading day, a quiz bowl, a help session, a paper conference", async () => {
    const { S, of } = await kinds(EVENTS);
    const wrong = EVENTS.filter((t) => of(t) !== "event" || S.isWorkTitle(t));
    expect(wrong, "events read as homework").toEqual([]);
  });

  it("the reviewer's work: HW 4, Test, Journal 4, Read Chapter 7, Persuasive Speech, Report 2, Pset 3", async () => {
    const { S, of } = await kinds(WORK);
    const wrong = WORK.filter((t) => of(t) !== "work" || !S.isWorkTitle(t));
    expect(wrong, "work hidden as a calendar event").toEqual([]);
  });

  it("guard: 'Peer review' and 'Reading Response 4' stay work; Truth9's nearby rows keep their kind", async () => {
    const { of } = await kinds([...STAY_WORK, ...STAY_EVENT]);
    expect(STAY_WORK.filter((t) => of(t) !== "work"), "work that became an event").toEqual([]);
    expect(STAY_EVENT.filter((t) => of(t) !== "event"), "events that became work").toEqual([]);
  });
});

// =====================================================================================================
describe("CC + SB: calendar-only items on the card and in the spoken count", () => {
  /** Reads whether an item is calendar-only (radar.ts calendarOnly: no turn-in, or a close date D2L doesn't list). */
  const CAL_ONLY = /calendarOnly|CalendarOnly|alsoOnCalendar|onCalendarOnly|noTurnIn|\bCLOSES\b|"closes"|\bsources\b|\bcounted\w*|\bdueWork\w*|\bworkIn\w*|\bspoken\w*|\bsaid\w*/;

  it("guard (pure): with a portal, a feed-only 'closes' quiz and an in-class exam are rows on the card but not in the spoken count", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    let r = R.mergeScan(R.emptyRadar(), [item(HW6, "Fundamentals of Accounting", WED)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem(HW6, "Fundamentals of Accounting", WED), { ...feedItem(Q9, BIS, WED), kind: "closes" }, { ...feedItem("Exam 2 (in class)", "Fundamentals of Accounting", now + DAY), noTurnIn: true }], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    const all = R.listDue(r, t, 7);
    expect(titles(all).sort()).toEqual(["Exam 2 (in class)", HW6, Q9].sort());
    expect(countOf(R.dueLine(r, t, 7)), "the spoken count: Homework 6 only").toBe(1);
  });

  it("RadarCard.tsx:82: no Start button on a calendar-only 'closes' row with a portal (RadarCard rendered with the radar's own row)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    let r = R.mergeScan(R.emptyRadar(), [item(HW6, "Fundamentals of Accounting", WED)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem(HW6, "Fundamentals of Accounting", WED), { ...feedItem(Q9, BIS, WED), kind: "closes" }], now + 1000, { via: "feed", covers: FEED_ALL });
    const rows = R.listDue(r, now + 2000, 7);
    expect(titles(rows).sort(), "guard: both rows are on the card").toEqual([HW6, Q9].sort());
    const { default: RadarCard } = await import("../src/renderer/RadarCard");
    const card = (RadarCard as unknown as (p: Record<string, unknown>) => unknown)({
      view: { mode: "list", title: "What's due", rows: rows.map((item) => ({ item, why: [] })) },
      now: now + 2000,
      lastScan: now,
      style: {},
      hover: () => {},
      onStart: () => {},
      onClose: () => {},
      onRefresh: () => {},
      scanning: false,
    });
    const rowsOut = find(card, (e) => e.type === "li" && String(e.props?.className ?? "").includes("rd-row"));
    const rowOf = (title: string) => rowsOut.find((e) => textOf(e).includes(title));
    const starts = (title: string) => find(rowOf(title), (e) => e.type === "button" && String(e.props?.className ?? "").includes("rd-start")).length;
    expect(rowOf(HW6) && rowOf(Q9), "guard: the card renders both rows").toBeTruthy();
    expect(starts(HW6), "guard: a real work row (D2L has it due) keeps its Start button").toBe(1);
    expect(starts(Q9), "Quiz 9's close date comes only from the calendar ('Also on your calendar: ..., closes Wednesday'), and the card offers Start on it").toBe(0);
  });
});

// =====================================================================================================
describe("FA: a failed attempts read on a close-only quiz is the same as on a due quiz", () => {
  const Q5 = "Quiz 5: Inventory"; // ACCT quiz 72011, due tomorrow 11:59 PM
  it("guard: GET attempts answers 500 for Quiz 5 (due) and Quiz 9 (close only): both listed with status unknown, neither 'checked', 'not turned in' or alerted", async () => {
    const seed = copy(springSeed);
    for (const c of seed.courses) c.events = [];
    course(seed, "INSC").quizzes.push(quiz9(false));
    const b = await boot(seed);
    net.rules = [{ test: (p) => /\/quizzes\/(?:72011|72039)\/attempts\/?$/.test(p), status: 500 }];
    const read = await b.CD.dueRead(b.portal, b.now, { ask: true } as Opts);
    expect(net.log.filter((l) => /\/quizzes\/(?:72011|72039)\/attempts\/?$/.test(l.path)).length, "guard: both attempts reads were tried").toBeGreaterThanOrEqual(2);
    const q5 = read.items.find((x) => x.title === Q5);
    const q9 = (read.closing ?? []).find(isQ9);
    expect(q5, "guard: the due quiz is still listed").toBeTruthy();
    expect(q9, "the close-only quiz is still listed (in `closing`)").toBeTruthy();
    const flags = (x: { done?: boolean; checked?: boolean }) => ({ done: x.done ?? null, checked: !!x.checked });
    expect(flags(q5!), "guard: a due quiz whose attempts read failed: status unknown").toEqual({ done: null, checked: false });
    expect(flags(q9!), "the close-only quiz's status is claimed without a read").toEqual(flags(q5!));
    const marks = [...(read.covers.turnedIn ?? []), ...(read.covers.checking ?? [])].map((x) => x.title);
    expect(marks.includes(Q9), "the close-only quiz is marked turned in / still checking, the due quiz is not").toBe(marks.includes(Q5));
    const r = b.R.mergeScan(b.R.emptyRadar(), [...read.items, ...(read.closing ?? [])], b.now, { via: "d2l", covers: read.covers });
    const t = b.now + 500;
    const has = (xs: { title: string }[], title: string) => xs.some((x) => x.title === title);
    for (const [what, xs] of [
      ["on the card", b.R.listDue(r, t, 7)],
      ["unsure", b.R.unsureIn(r, t, 7)],
      ["unchecked", b.R.uncheckedIn(r, t, 7)],
      ["alerted with a portal", alertsWithPortal(b.R, r, t).map((a) => a.item)],
      ["nudged", b.R.shown(r.items, PORTAL)],
    ] as const)
      expect(has(xs, Q9), `${what}: Quiz 9 (close only) differs from Quiz 5 (due)`).toBe(has(xs, Q5));
    expect(alertsWithPortal(b.R, r, t).filter((a) => a.item.title === Q9 || a.item.title === Q5).map((a) => a.item.title), "an alert with no status read").toEqual([]);
    expect(b.R.dueLine(r, t, 7)).not.toMatch(/Quiz 9[^.]*not turned in/i);
  }, 90000);
});

// =====================================================================================================
describe("SF-attempts: an attempts read that failed is not an answer", () => {
  const bodies: [string, string][] = [
    ["an error body with no attempts list", JSON.stringify({ Errors: [{ Message: "Not available" }] })],
    ["an empty object", "{}"],
  ];
  for (const [name, body] of bodies)
    it(`SF-attempts: ${name} leaves Quiz 5's status unknown (never "read, not turned in")`, async () => {
      const b = await boot();
      net.rules = [{ test: (p) => /\/quizzes\/\d+\/attempts/.test(p), status: 200, type: "application/json", body }];
      const read = await b.CD.dueRead(b.portal, b.now, { ask: true } as Opts);
      const q5 = read.items.find((x) => /^Quiz 5/.test(x.title)) as { checked?: boolean; done?: boolean } | undefined;
      expect(q5, "guard: Quiz 5 is listed").toBeTruthy();
      expect(!!q5!.checked, "an answer that is not an attempts list is read as 'D2L says: not taken' (checked, done false)").toBe(false);
    }, 90000);
});
