// W3 (deadlines), round 7: the round-6 reviewer's findings on PR #177 at f097d13, each as a behavior test against the
// spring fake D2L (evals/fakeD2L/seedSpring.ts) and its calendar feed (feed.ics, read with school.ts parseIcs) through
// Milo's real code: classData.dueRead, radar.ts (mergeScan, dueLine, pendingAlerts, alertLine, morningBrief),
// firstRunCore.weekOf, convoState. App.tsx and FirstRun.tsx have no renderer harness (React components, vitest runs in
// plain Node), so their wiring is pinned by reading their source, as in rounds 4 to 6.
//
// The principle: a wrong answer is worse than a slow one. Milo never states a count, says "Nothing due" or "all caught
// up", or lists, alerts or nudges about work while its status is unknown or D2L says it is turned in.
//
// B1  Loose turned-in matching clears the wrong mark. radar.ts turnedInKeys (used where a scan reads an item as not
//     turned in) matches a mark by the same title and due minute whatever the class (sameName's "class written as a
//     code" branch), and sameCourse("Intro to Marketing", "Marketing Analytics") is true.
//     Repro: "Homework 6" in Fundamentals of Accounting is turned in, "Homework 6" in Calculus I is not, both due
//     Wednesday 11:59 PM. D2L reads Calculus as not turned in: the Accounting mark is deleted; the feed brings
//     Accounting back: "Heads up: Homework 6 for Fundamentals of Accounting ... is due ...".
//     Also: "Intro to Marketing" / "Marketing Analytics" (Quiz 3, due 1 h apart), "Accounting I" / "Accounting II",
//     two sections of one course.
//     Contract: a loose match needs the same class; only an exact key clears a mark. Each class's own item stays
//     correct: the open one is listed (as its own class), the turned-in one never is.
// B2  Alerts about work whose status is unknown. pendingAlerts skips only items D2L said are turned in within
//     DONE_TRUSTED_MS; anything else (a status read 3 h ago, an item only the feed lists) is warned about.
//     Repro: HW6 is submitted 30 min after the last D2L read; an alert tick 3 h later, or the next morning at 8:05,
//     says "Heads up: Homework 6 ... is due ...".
//     Contract with a portal: alert only on items D2L read as not turned in within 30 min; otherwise checkAlerts
//     starts a fresh scan (scanRadar) and alerts after fresh statuses land; items only the feed lists are never
//     alerted while a portal exists. Feed-only users (no portal) untouched.
//     How a test says "a portal exists": the radar was fed by D2L (covered.d2l, sources.d2l), and pendingAlerts gets
//     a third argument { portal: true } (ignored today). A fix may use either.
// B3  A read with no deadline (the brief, the first run) that hits the 15 s status cutoff answers with pending = 0:
//     classData.ts dueReadInner sets `open` (what is still being read) only for a read with a deadline.
//     Repro: a cold brief; one class's discussion status reads (forums, then topics, then posts) take ~27 s; Response 6
//     is already posted in. At 15 s the read answers pending 0, lists Response 6 and the brief states a count.
//     (With 20 s GETs, as in the reviewer's repro, d2l.ts STATUS_MS (12 s) fails each read first: that is the
//     failed-read path, not the cutoff. See the report.)
//     Contract: a no-deadline read that hits the status cutoff answers with `pending` and covers.checking, and those
//     items never show as due in the brief (morningBrief(r.items)) or the first run (weekOf(r.items)); the full list
//     comes after (its `later`).
// Should-fix
//  S1 A merge with no source (connect my calendar, the page-reading fallback) clears `unsure` (radar.ts `via == null
//     || via === "d2l"`). Only a D2L status scan may. And "Connected! I can see N things on your calendar, M due this
//     week" counts the raw feed (turned-in and unsure work too).
//  S2 Cost: with a portal whose sign-in expired, the page-reading fallback (an AI vision call) runs every 10 min (the
//     stale check is lastScan alone, which a failed page read never moves). At most every 3 h.
//  S3 The ask's fallback while D2L is failing ("from my last check") states a count that includes feed data D2L never
//     checked.
//  S4 Lost later: items stuck at "Still checking N more" are re-read only when lastScan is 3 h old. Bound pinned
//     here: the background check (every 10 min) counts a radar with unsure items as stale, so they are re-read
//     within about 10 min of being left unsure (20 min worst case).
//  S5 Dedupe: "Quiz 1" and "Quiz 2" (same class, same due time) fold into one (similar() drops 1-character words and
//     digits); "Homework 6" and "Homework 6 (late)" too.
//  S6 Feed parsing: the same title on two dates keeps only one ("Weekly Reflection" tomorrow and next week); "Quiz 8 -
//     Availability Starts" becomes its own due item.
// Jake's decisions (Dec 12, 9:40 pm), added to this round
//  J1 Feed-only users (no D2L portal) keep alerts, in neutral wording: Milo can't see turned-in status, so an alert
//     never implies the work is open. radar.ts exports ON_CALENDAR (the wording is the builder's, e.g. "On your
//     calendar:"); a feed-only alert line includes it, and never "Want to start it?", "Heads up", "start it", "not
//     turned in" or "haven't turned in". List and spoken lines for feed-only items never say "not turned in" (a guard:
//     they already don't). Portal users keep B2.
//  J2 Calendar events that aren't work (the feed's "Guest founder visit": no "- Due" / "- Availability Ends") are not
//     homework. Contract: parseIcs gives them kind "event"; the radar keeps them (listDue, so the card can show them,
//     with kind "event"), but dueLine / listLine never count them, pendingAlerts never warns about them, and shown()
//     (what App's nudges read) leaves them out. tests/deadlinesTruth6.test.ts's feed-only guard is updated to this
//     contract (Jake approved).
// Nits
//  N1 convoState drops a list with 0 known items, and with it "N still being checked".
//  N2 FirstRun shows "+N more" when the list isn't whole.
//
// The clock is pinned (Date only; timers are real). The D2L page is played without Electron (FakeWin runs the
// JavaScript Milo sends against the fake), as in rounds 4 to 6; every D2L data request passes through `net`, which can
// slow or fail it.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse, type When } from "../evals/fakeD2L/seed";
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
const STATUS_GET = /\/dropbox\/folders\/|\/quizzes\/\d+\/attempts\/?$|\/discussions\/forums\//;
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
const ESSAY = "Essay 3 Rough Draft (for peer review)"; // ENGL folder 52043, due Wednesday 11:59 PM
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const FEED_ALL = { from: -Infinity, to: Infinity }; // what App's scanFeed says a feed covers
const PORTAL = { portal: true }; // B2: "a portal exists" (see the header)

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
/** pendingAlerts with a portal (B2): the radar carries D2L's source, and the third argument says so outright. */
const alertsWithPortal = (R: RadarMod, r: RadarT, t: number): AlertT[] => (R.pendingAlerts as (r: RadarT, now: number, o?: { portal?: boolean }) => AlertT[])(r, t, PORTAL);

const COUNT = /\b(\d+ things|one thing)\b/i;
function noClaim(line: string, why: string) {
  expect(line, `${why}: states a count`).not.toMatch(COUNT);
  expect(line, `${why}: says "Nothing due"`).not.toMatch(/nothing due/i);
  expect(line, `${why}: says "all caught up"`).not.toMatch(/caught up/i);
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
const d2lCovers = (now: number) => ({ from: now - DAY, to: now + 60 * DAY });

const APP = () => readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
const FIRST_RUN = () => readFileSync(new URL("../src/renderer/FirstRun.tsx", import.meta.url), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
/** The source between `from` and `to` (both must be found). */
function slice(src: string, from: string, to: string, what: string): string {
  const a = src.indexOf(from);
  expect(a, `guard: ${what} is found`).toBeGreaterThan(0);
  const b = src.indexOf(to, a + from.length);
  expect(b, `guard: the end of ${what} is found`).toBeGreaterThan(a);
  return src.slice(a, b);
}

/** Every way the radar could put this item in front of the student at `t` (the card and the voice list, upcoming, past
 *  due, the alerts, the nudges). */
function never(R: RadarMod, r: RadarT, t: number, when: string, is: (x: { title: string; course: string }) => boolean, name: string) {
  const listed = R.listDue(r, t, 7).filter(is);
  const line = R.dueLine(r, t, 7);
  expect(listed.map((x) => `${x.title} (${x.course})`), `${when}: ${name} is listed this week (dueLine "${line}")`).toEqual([]);
  expect(R.upcoming(r, t).filter(is).map((x) => x.title), `${when}: ${name} is upcoming`).toEqual([]);
  expect(R.pastDue(r, t).filter(is).map((x) => x.title), `${when}: ${name} is past due`).toEqual([]);
  for (const [who, a] of [
    ["pendingAlerts", R.pendingAlerts(r, t)],
    ["pendingAlerts with a portal", alertsWithPortal(R, r, t)],
  ] as const) {
    const bad = a.filter((x) => is(x.item));
    expect(bad.map((x) => x.why.join("+")), `${when}: ${name} gets an alert from ${who} ("${bad.length ? R.alertLine(bad, t) : ""}")`).toEqual([]);
  }
  const nudged = R.shown(r.items).filter((x) => is(x) && R.doneNow(x, t) !== true);
  expect(nudged.map((x) => `${x.title} (${x.course})`), `${when}: ${name} goes to the nudges as open work`).toEqual([]);
}

// =====================================================================================================
describe("B1: a class's turned-in mark is cleared only by that same item, never by another class's", () => {
  /** "Homework 6" in Fundamentals of Accounting (turned in this morning) and "Homework 6" in Calculus I (not turned in),
   *  both due Wednesday 11:59 PM. A brief reads D2L at noon; the feed lands 1 s later. */
  async function twoHomework6() {
    const seed = copy(springSeed);
    const acct = course(seed, "ACCT");
    const hw = acct.assignments.find((a) => a.id === 52012)!;
    hw.name = "Homework 6";
    hw.submitted = { day: 0, at: "09:15" };
    const calc: SeedCourse = {
      ou: 220106,
      name: "Calculus I 010 (Integral)",
      code: "MATH10524-010",
      professor: "Prof. Ada Integral",
      kind: "current",
      start: { day: -40 },
      end: { day: 75 },
      description: "Limits, derivatives and integrals (a made-up class).",
      modules: [],
      assignments: [{ id: 52061, name: "Homework 6", due: hw.due as When, points: 20, instructions: "Section 3.4, problems 1 to 25 odd." }],
      quizzes: [],
      forums: [],
      announcements: [],
      grades: null,
    };
    seed.courses.push(calc);
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    const isAcct = (x: { title: string; course: string }) => x.title === "Homework 6" && /accounting/i.test(x.course);
    const isCalc = (x: { title: string; course: string }) => x.title === "Homework 6" && /calculus/i.test(x.course);
    expect((read.covers.turnedIn ?? []).filter(isAcct).length, "guard: D2L reports Accounting's Homework 6 turned in").toBe(1);
    const calcRead = read.items.filter(isCalc);
    expect(calcRead.length, "guard: D2L lists Calculus's Homework 6").toBe(1);
    expect(calcRead[0].checked && calcRead[0].done === false, "guard: Calculus's Homework 6 read as not turned in").toBe(true);
    expect(calcRead[0].due_iso, "guard: both due the same minute").toBe((read.covers.turnedIn ?? []).find(isAcct)!.due_iso);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const t1 = t0 + 1000;
    const feed = async (at: number) => b.S.parseIcs(await b.feedText(), at);
    const f1 = await feed(t1);
    expect(f1.filter((x) => x.title === "Homework 6").length, "guard: the feed lists both classes' Homework 6").toBe(2);
    r = b.R.mergeScan(r, f1, t1, { via: "feed", covers: FEED_ALL });
    return { b, r, t1, feed, isAcct, isCalc };
  }

  it("Accounting's turned-in Homework 6 is never listed or alerted after the feed lands, now or 1 h later", async () => {
    const { b, r, t1, feed, isAcct } = await twoHomework6();
    never(b.R, r, t1, "1 s after the feed landed", isAcct, "Accounting's Homework 6 (turned in)");
    const t2 = t1 + HOUR;
    vi.setSystemTime(t2);
    const later = b.R.mergeScan(r, await feed(t2), t2, { via: "feed", covers: FEED_ALL });
    never(b.R, later, t2, "after a feed scan 1 h later", isAcct, "Accounting's Homework 6 (turned in)");
  }, 90000);

  it("Calculus's Homework 6 (not turned in) is still listed, as Calculus's", async () => {
    const { b, r, t1, isCalc, isAcct } = await twoHomework6();
    const hw = b.R.listDue(r, t1, 7).filter((x) => x.title === "Homework 6");
    expect(
      hw.map((x) => `${x.title} (${x.course})`),
      `the week's list has the wrong Homework 6 (dueLine "${b.R.dueLine(r, t1, 7)}")`
    ).toEqual([expect.stringMatching(/calculus/i)]);
    expect(hw.filter(isAcct)).toEqual([]);
    expect(hw.filter(isCalc).length).toBe(1);
  }, 90000);
});

describe("B1: the same title in two classes that look alike (pure mergeScan, D2L then the feed)", () => {
  type Side = { course: string; feedCourse: string; due: number };
  /** `done` is turned in (D2L's covers.turnedIn), `open` is read as not turned in; then the feed lists both (status
   *  never read), and again 1 h later. */
  function run(R: RadarMod, now: number, title: string, done: Side, open: Side) {
    let r = R.mergeScan(R.emptyRadar(), [item(title, open.course, open.due)], now, {
      via: "d2l",
      covers: { ...d2lCovers(now), turnedIn: [{ title, course: done.course, due_iso: iso(done.due) }] },
    });
    const feed = [feedItem(title, done.feedCourse, done.due), feedItem(title, open.feedCourse, open.due)];
    const r1 = R.mergeScan(r, feed, now + 1000, { via: "feed", covers: FEED_ALL });
    const r2 = R.mergeScan(r1, feed, now + HOUR, { via: "feed", covers: FEED_ALL });
    return [
      { r: r1, t: now + 1000, when: "1 s after the feed" },
      { r: r2, t: now + HOUR, when: "after a feed scan 1 h later" },
    ];
  }
  const cases: { name: string; title: string; done: (now: number) => Side; open: (now: number) => Side; doneRe: RegExp; openRe: RegExp }[] = [
    {
      name: '"Intro to Marketing" (taken) vs "Marketing Analytics" (not taken): Quiz 3, due 1 h apart',
      title: "Quiz 3",
      done: (now) => ({ course: "Intro to Marketing", feedCourse: "Intro to Marketing 010 (Pratt)", due: now + 3 * DAY - 3 * HOUR }),
      open: (now) => ({ course: "Marketing Analytics", feedCourse: "Marketing Analytics 020 (Quant)", due: now + 3 * DAY - 2 * HOUR }),
      doneRe: /intro to marketing/i,
      openRe: /marketing analytics/i,
    },
    {
      name: '"Accounting I" (turned in) vs "Accounting II" (not turned in): Homework 6, the same minute',
      title: "Homework 6",
      done: (now) => ({ course: "Accounting I", feedCourse: "Accounting I 030 (Ledgerman)", due: now + 2 * DAY + 11 * HOUR + 59 * 60e3 }),
      open: (now) => ({ course: "Accounting II", feedCourse: "Accounting II 040 (Debit)", due: now + 2 * DAY + 11 * HOUR + 59 * 60e3 }),
      doneRe: /accounting i(?!i)\b/i,
      openRe: /accounting ii\b/i,
    },
    {
      name: "two sections of one course (lecture 010 turned in, lab 055 not): Homework 6, the same minute",
      title: "Homework 6",
      done: (now) => ({ course: "Business Statistics 010", feedCourse: "Business Statistics 010 (Hale)", due: now + 2 * DAY + 11 * HOUR + 59 * 60e3 }),
      open: (now) => ({ course: "Business Statistics 055 (Lab)", feedCourse: "Business Statistics 055 (Lab)", due: now + 2 * DAY + 11 * HOUR + 59 * 60e3 }),
      doneRe: /statistics 010/i,
      openRe: /statistics 055/i,
    },
  ];
  for (const c of cases)
    it(c.name, async () => {
      const R = await pureRadar();
      const now = MON_NOON.getTime();
      for (const { r, t, when } of run(R, now, c.title, c.done(now), c.open(now))) {
        never(R, r, t, when, (x) => x.title === c.title && c.doneRe.test(x.course), `the turned-in ${c.title}`);
        const listed = R.listDue(r, t, 7).filter((x) => x.title === c.title);
        expect(listed.map((x) => x.course), `${when}: the open ${c.title} is listed once, as its own class (dueLine "${R.dueLine(r, t, 7)}")`).toEqual([expect.stringMatching(c.openRe)]);
      }
    });

  it("each class's own Homework 6, both open, the same minute (Calculus I and Fundamentals of Accounting, both from D2L): two items", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    const r = R.mergeScan(R.emptyRadar(), [item("Homework 6", "Fundamentals of Accounting", due), item("Homework 6", "Calculus I", due)], now, { via: "d2l", covers: d2lCovers(now) });
    const listed = R.listDue(r, now, 7);
    expect(listed.map((x) => `${x.title} (${x.course})`).sort(), `two classes' Homework 6 folded into one (dueLine "${R.dueLine(r, now, 7)}")`).toEqual(["Homework 6 (Calculus I)", "Homework 6 (Fundamentals of Accounting)"]);
    expect(R.dueLine(r, now, 7)).toMatch(/^2 things this week/);
  });

  it("guard: the same item read as not turned in (a submission taken back) clears its own mark (exact key)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn: [{ title: "Homework 6", course: "Fundamentals of Accounting", due_iso: iso(due) }] } });
    r = R.mergeScan(r, [item("Homework 6", "Fundamentals of Accounting", due)], now + HOUR, { via: "d2l", covers: d2lCovers(now + HOUR) });
    expect(R.listDue(r, now + HOUR, 7).map((x) => x.title)).toEqual(["Homework 6"]);
  });

  it("guard: the feed spelling the class differently from D2L still never brings back a turned-in item (round 6 B2)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn: [{ title: "Homework 6", course: "Fundamentals of Accounting", due_iso: iso(due) }] } });
    r = R.mergeScan(r, [feedItem("Homework 6", "Fundamentals of Accounting 030 (Ledgerman)", due)], now + 1000, { via: "feed", covers: FEED_ALL });
    expect(R.listDue(r, now + 1000, 7)).toEqual([]);
  });
});

// =====================================================================================================
describe("B2: with a portal, no alert about work whose status D2L hasn't read in the last 30 min", () => {
  /** Noon: a brief reads D2L (HW6 not turned in) and the feed lands. HW6 is submitted at 12:30. */
  async function readThenSubmit() {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    const hw6 = read.items.find((x) => x.title === HW6);
    expect(hw6 && hw6.checked && hw6.done === false, "guard: HW6 read as not turned in at noon").toBe(true);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), t0 + 1000), t0 + 1000, { via: "feed", covers: FEED_ALL });
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: 0, at: "12:30" };
    return { b, r, t0 };
  }
  const isHw6 = (x: { title: string }) => x.title === HW6;

  it("an alert tick 3 h later (no check since: Milo was busy) never says 'Heads up: Homework 6 ... is due'", async () => {
    const { b, r, t0 } = await readThenSubmit();
    const t1 = t0 + 3 * HOUR;
    vi.setSystemTime(t1);
    const bad = alertsWithPortal(b.R, r, t1).filter((a) => isHw6(a.item));
    expect(bad.map((a) => a.why.join("+")), `3 h after D2L last read it (submitted since): "${bad.length ? b.R.alertLine(bad, t1) : ""}"`).toEqual([]);
    // what D2L says now: turned in (the alert would have been wrong)
    const fresh = await b.CD.dueRead(b.portal, t1, { ask: true } as Opts);
    expect(titles(fresh.covers.turnedIn ?? []), "guard: D2L now says HW6 is turned in").toContain(HW6);
  }, 90000);

  it("the next morning at 8:05 (warned at noon), no d1 'Heads up' from noon's status", async () => {
    const { b, r, t0 } = await readThenSubmit();
    const noon = b.R.alertBatch(r, t0 + 2000, 100); // every pending warning marked (the card shows 5 at a time)
    expect(noon.shown.filter((a) => isHw6(a.item)).map((a) => a.why.join("+")), "guard: at noon (status just read) HW6 gets its 3-day warning").toEqual(["d3"]);
    const tue = new Date("2027-02-23T14:05:00Z").getTime(); // Tuesday 8:05 AM in Fort Worth
    vi.setSystemTime(tue);
    const bad = alertsWithPortal(b.R, noon.radar, tue).filter((a) => isHw6(a.item));
    expect(bad.map((a) => a.why.join("+")), `Tuesday 8:05 from Monday noon's status: "${bad.length ? b.R.alertLine(bad, tue) : ""}"`).toEqual([]);
  }, 90000);

  it("an item only the feed lists is never alerted as work while a portal exists", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const d2l = [item("Problem Set 2: Marketing Math", "Marketing Management", now + 4 * DAY)];
    let r = R.mergeScan(R.emptyRadar(), d2l, now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [...d2l.map((x) => feedItem(x.title, "Marketing Management 015 (Brandt)", now + 4 * DAY)), feedItem("Chapter 9 Reading Check", "Entrepreneurship and New Ventures 020 (Founderson)", now + 2 * DAY)], now + 1000, { via: "feed", covers: FEED_ALL });
    r = R.mergeScan(r, d2l, now + 2000, { via: "d2l", covers: d2lCovers(now + 2000) });
    const bad = alertsWithPortal(R, r, now + 3000).filter((a) => a.item.title === "Chapter 9 Reading Check");
    expect(bad.map((a) => a.why.join("+")), `a feed-only item alerted with a portal: "${bad.length ? R.alertLine(bad, now + 3000) : ""}"`).toEqual([]);
  });

  it("checkAlerts starts a fresh D2L scan (scanRadar) instead of alerting from stale status, when there is a portal (source shape)", () => {
    const src = code(APP());
    const body = slice(src, "const checkAlerts = (", "const radarListDays", "checkAlerts");
    expect(body, "checkAlerts never calls scanRadar: with a portal it alerts from whatever status the radar last had").toMatch(/\bscanRadar\s*\(/);
    expect(body, "checkAlerts' fresh scan depends on there being a portal").toMatch(/\bportal\b/);
  });

  it("guard: right after D2L read it as not turned in, the 3-day warning still fires", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [item("Homework 7: Payroll", "Fundamentals of Accounting", now + 2 * DAY)], now, { via: "d2l", covers: d2lCovers(now) });
    expect(alertsWithPortal(R, r, now + 60e3).map((a) => `${a.item.title}: ${a.why.join("+")}`)).toEqual(["Homework 7: Payroll: d3"]);
  });

  it("guard: feed-only users (no portal) are untouched: a feed item due tomorrow gets its d1 warning", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [feedItem("Reading Response 6", "Intermediate Composition 041", now + DAY)], now, { via: "feed", covers: FEED_ALL });
    expect(R.pendingAlerts(r, now + 3 * HOUR).map((a) => `${a.item.title}: ${a.why.join("+")}`)).toEqual(["Reading Response 6: d1"]);
  });
});

// =====================================================================================================
describe("B3: a read with no deadline that hits the status cutoff never states the list as whole", () => {
  /** A cold read. ENGL's discussion status GETs take 9 s each (each under the 12 s per-read limit, so none fails):
   *  forums, then topics, then posts is ~27 s, past the 15 s status cutoff. Response 6 (due tomorrow 9 AM) is already
   *  posted in; its status is still being read at the cutoff. (The reviewer's repro used 20 s GETs on Essay 3: those hit
   *  d2l.ts STATUS_MS, 12 s, first, a failed read, not the cutoff; see the report.) */
  async function coldSlowDiscussions(opts: Opts | undefined) {
    const seed = copy(springSeed);
    const engl = course(seed, "ENGL");
    engl.forums[0].topics.find((t) => t.name === RESP6)!.posts.push({ id: 9204119, parentId: null, userId: seed.user.id, who: "Jordan Example", subject: "Not persuaded", text: "The op-ed leans on one anecdote.", at: { day: 0, at: "08:00" } });
    const b = await boot(seed);
    net.delays = [{ test: (p) => p.includes(`/${engl.ou}/discussions/`), ms: 9000 }];
    let full: Read | null = null;
    const t0 = performance.now();
    const r = await b.CD.dueRead(b.portal, b.now, { ...(opts ?? {}), later: (x: Read) => (full = x) } as Opts);
    const ms = performance.now() - t0;
    return { b, r, ms, full: () => full };
  }
  const RESP6 = "Response 6: the bus driver op-ed";

  it("the brief ({ ask: true }): pending and covers.checking, Response 6 not shown as due, no count said", async () => {
    const { b, r, ms } = await coldSlowDiscussions({ ask: true } as Opts);
    expect(ms, "guard: the read answered at the 15 s status cutoff, before the ~27 s discussion reads ended").toBeLessThan(24000);
    expect(r.pending, `the brief's read answered at ${(ms / 1000).toFixed(1)} s with Response 6's status still being read, and says the list is whole`).toBeGreaterThan(0);
    expect(titles(r.covers.checking ?? []), "Response 6 (status still being read) is not named in covers.checking").toContain(RESP6);
    const m = b.R.morningBrief(r.items, b.now, { pending: r.pending ?? 0 }); // exactly as App.startBrief calls it
    expect(titles([...m.week, ...m.pastDue]), `the brief shows Response 6 (posted in, status still being read) as due ("${m.spoken}")`).not.toContain(RESP6);
    noClaim(m.spoken, `the brief's line ("${m.spoken}")`);
  }, 90000);

  it("the first run (no options): weekOf(r.items) never shows Response 6, and the list is not whole", async () => {
    const { b, r } = await coldSlowDiscussions(undefined);
    const { weekOf } = await import("../src/renderer/firstRunCore");
    expect(titles(weekOf(r.items, b.now)), "the first run shows Response 6 (posted in, status still being read) as due").not.toContain(RESP6);
    expect(r.pending, "the first run's list says it is whole (FirstRun then says 'You've got N things due this week')").toBeGreaterThan(0);
  }, 90000);

  it("the full list comes after (later): Response 6 is posted in, nothing pending", async () => {
    const { full } = await coldSlowDiscussions({ ask: true } as Opts);
    const until = performance.now() + 30000;
    while (!full() && performance.now() < until) await sleep(250);
    const f = full() as Read | null;
    expect(f, "the full list never came to the read's later (a no-deadline read that hit the cutoff)").not.toBeNull();
    expect(f!.pending).toBe(0);
    expect(titles(f!.items)).not.toContain(RESP6);
    expect(titles(f!.covers.turnedIn ?? [])).toContain(RESP6);
  }, 120000);

  it("guard: with no slow class the brief's read is whole and states the count", async () => {
    const b = await boot(copy(springSeed));
    const r = await b.CD.dueRead(b.portal, b.now, { ask: true } as Opts);
    expect(r.pending).toBe(0);
    expect(b.R.morningBrief(r.items, b.now, { pending: 0 }).spoken).toMatch(COUNT);
  }, 90000);
});

// =====================================================================================================
describe("S1: only a D2L status scan clears unsure; the calendar's first words count nothing unknown", () => {
  /** A quick D2L answer left Essay 3's draft unsure (its status still being read). */
  function quickUnsure(R: RadarMod, now: number) {
    const essay = item(ESSAY, "Intermediate Composition: Writing Argument", now + 30 * HOUR);
    const r = R.mergeScan(R.emptyRadar(), [{ ...essay, checked: false, done: undefined }], now, { via: "d2l", covers: { ...d2lCovers(now), checking: [{ title: essay.title, course: essay.course, due_iso: essay.due_iso }] } });
    expect(R.unsureIn(r, now, 7), "guard: unsure after the quick answer").toHaveLength(1);
    return { r, essay };
  }

  it("'connect my calendar' (mergeScan with no source, as App.connectFeed does) keeps it unsure: no count, no alert", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const { r, essay } = quickUnsure(R, now);
    const after = R.mergeScan(r, [feedItem(essay.title, "Intermediate Composition: Writing Argument 041 (Placeholder)", now + 30 * HOUR)], now + 1000);
    expect(titles(R.unsureIn(after, now + 1000, 7)), "a merge with no source cleared unsure").toEqual([ESSAY]);
    noClaim(R.dueLine(after, now + 1000, 7), `the line after the calendar connected ("${R.dueLine(after, now + 1000, 7)}")`);
    expect(R.pendingAlerts(after, now + 1000).filter((a) => a.item.title === ESSAY).map((a) => a.why.join("+"))).toEqual([]);
  });

  it("the page-reading fallback (onRadarScan: ingest(st.items), no source, no status) keeps it unsure", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const { r, essay } = quickUnsure(R, now);
    const page = [{ title: essay.title, course: essay.course, due: "Tue 6:00 PM", due_iso: essay.due_iso }];
    const after = R.mergeScan(r, page, now + 5000, {});
    expect(titles(R.unsureIn(after, now + 5000, 7)), "the page read (no source, no status) cleared unsure").toEqual([ESSAY]);
    noClaim(R.dueLine(after, now + 5000, 7), `the line after the page read ("${R.dueLine(after, now + 5000, 7)}")`);
  });

  it("App.connectFeed never states the raw feed count ('I can see N things on your calendar, M due this week') (source shape)", () => {
    const src = code(APP());
    const body = slice(src, "const connectFeed = async", "const onRadarScan", "connectFeed");
    expect(body, "connectFeed says items.length (every feed event: turned-in and unknown-status work too)").not.toMatch(/\$\{\s*items\.length\s*\}/);
    expect(body, "connectFeed counts 'due this week' from the raw feed (items.filter on due_iso)").not.toMatch(/items\.filter\([^)]*due_iso/);
  });
});

// =====================================================================================================
describe("S2: cost: the page-reading fallback runs at most every 3 h, whatever moves lastScan (source shape)", () => {
  it("each page-reading scan (setRadarScan(Date.now())) in scanRadar is gated by when the page read last ran, not lastScan", () => {
    const src = code(APP());
    const body = slice(src, "const scanRadar = (", "const connectFeed = async", "scanRadar");
    const at: number[] = [];
    for (let i = body.indexOf("setRadarScan(Date.now())"); i >= 0; i = body.indexOf("setRadarScan(Date.now())", i + 1)) at.push(i);
    expect(at.length, "guard: scanRadar starts the page-reading scan").toBeGreaterThan(0);
    for (const i of at) {
      const before = body.slice(Math.max(0, i - 500), i);
      const gate = /Date\.now\(\)\s*-\s*(?!radarRef\.current\.lastScan\b)[A-Za-z_$][\w$.]*/.test(before) && /3\s*\*\s*3600e3|3\s*\*\s*HOUR|10800e3|10_?800_?000|[A-Z_]*(PAGE|VISION|FALLBACK)[A-Z_]*_MS/.test(before);
      expect(gate, `the page-reading scan at "${body.slice(Math.max(0, i - 120), i + 24).replace(/\s+/g, " ")}" has no 3 h gate of its own: with an expired sign-in the background check (every 10 min, stale by lastScan) runs an AI vision read every 10 min`).toBe(true);
    }
  });
});

// =====================================================================================================
describe("S3: the ask's fallback while D2L is failing states no count from feed data D2L never checked", () => {
  it("'I couldn't reach D2L just now, so this is from my last check.' never counts Homework 7 (only the feed has it)", async () => {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(read.pending, "guard: noon's read was whole").toBe(0);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), t0 + 1000), t0 + 1000, { via: "feed", covers: FEED_ALL });
    // 1 PM: the professor adds Homework 7 (due Friday); D2L starts failing
    course(seed, "ACCT").assignments.push({ id: 52016, name: "Homework 7: Payroll", due: { day: 4, at: "23:59" }, points: 30, instructions: "Problems 3 and 9." });
    net.rules = [{ test: (p) => p.startsWith("/d2l/api/") && !p.endsWith("/users/whoami"), status: 503 }];
    const t1 = t0 + 2 * HOUR;
    vi.setSystemTime(t1);
    const feed = b.S.parseIcs(await b.feedText(), t1);
    expect(titles(feed), "guard: the feed lists Homework 7").toContain("Homework 7: Payroll");
    r = b.R.mergeScan(r, feed, t1, { via: "feed", covers: FEED_ALL });
    const ask = await b.CD.dueRead(b.portal, t1 + 60e3, { progress: () => {}, deadlineMs: 3000, later: () => {} } as unknown as Opts).then(
      () => "ok",
      () => "failed"
    );
    expect(ask, "guard: D2L is failing").toBe("failed");
    // App's lastList(): dueLine(radarRef.current, now, days), said through lastCheckLine
    const line = b.R.lastCheckLine(b.R.dueLine(r, t1 + 60e3, 7));
    noClaim(line, `the fallback ("${line}")`);
  }, 90000);

  it("guard: feed-only users (no portal) are untouched: the fallback still states the count", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [feedItem("Reading Response 6", "Intermediate Composition 041", now + DAY), feedItem("Problem Set 2", "Marketing Management 015", now + 2 * DAY)], now, { via: "feed", covers: FEED_ALL });
    expect(R.lastCheckLine(R.dueLine(r, now + 2 * HOUR, 7))).toMatch(/2 things this week/);
  });
});

// =====================================================================================================
describe("S4: lost later: items left at 'I'm still checking N more' are re-read within about 10 min (source shape)", () => {
  it("the background check counts a radar with unsure items as stale (it runs every 10 min or less)", () => {
    const src = code(APP());
    const effect = slice(src, "const stale = ", "return () => {", "the background scan effect");
    const staleFn = effect.slice(0, effect.indexOf(";"));
    expect(staleFn, `stale() is "${staleFn.trim()}": only lastScan 3 h old, so items whose full list never landed stay "still checking" for up to 3 h`).toMatch(/unsure/);
    const every = effect.match(/setInterval\(\s*\(\)\s*=>\s*stale\(\)[^,]*,\s*([^)]+)\)/);
    expect(every, "guard: the background check is found").not.toBeNull();
    const ms = Function(`return (${every![1]})`)() as number;
    expect(ms, "the background check runs every 10 min or less").toBeLessThanOrEqual(10 * 60e3);
  });
});

// =====================================================================================================
describe("S5: dedupe keeps different assignments apart", () => {
  it("Quiz 1 and Quiz 2 in the same class, due the same time, are two things", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 3 * DAY;
    const r = R.mergeScan(R.emptyRadar(), [item("Quiz 1", "Business Information Systems", due), item("Quiz 2", "Business Information Systems", due)], now, { via: "d2l", covers: d2lCovers(now) });
    const line = R.dueLine(r, now, 7);
    expect(titles(R.listDue(r, now, 7)).sort(), `Quiz 1 and Quiz 2 folded into one ("${line}")`).toEqual(["Quiz 1", "Quiz 2"]);
    expect(line).toMatch(/^2 things this week/);
  });

  it("'Homework 6' and 'Homework 6 (late)' stay separate", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    const r = R.mergeScan(R.emptyRadar(), [item("Homework 6", "Fundamentals of Accounting", due), item("Homework 6 (late)", "Fundamentals of Accounting", due)], now, { via: "d2l", covers: d2lCovers(now) });
    const line = R.dueLine(r, now, 7);
    expect(titles(R.listDue(r, now, 7)).sort(), `"Homework 6" and "Homework 6 (late)" folded into one ("${line}")`).toEqual(["Homework 6", "Homework 6 (late)"]);
  });

  it("guard: the same assignment with D2L's longer title still folds into one ('Homework 6' = 'Homework 6: Inventory and Cash')", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Homework 6: Inventory and Cash", "Fundamentals of Accounting", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Homework 6", "Fundamentals of Accounting 030 (Ledgerman)", due)], now + 1000, { via: "feed", covers: FEED_ALL });
    expect(R.listDue(r, now + 1000, 7)).toHaveLength(1);
  });
});

// =====================================================================================================
describe("S6: the feed (feed.ics through parseIcs)", () => {
  it("the same title on two dates keeps both ('Weekly Reflection' due tomorrow and next week)", async () => {
    const seed = copy(springSeed);
    const entr = course(seed, "ENTR");
    entr.assignments.push(
      { id: 52056, name: "Weekly Reflection", due: { day: 1, at: "23:59" }, points: 5, instructions: "300 words on this week's venture work." },
      { id: 52057, name: "Weekly Reflection", due: { day: 8, at: "23:59" }, points: 5, instructions: "300 words on this week's venture work." }
    );
    const b = await boot(seed);
    const feed = b.S.parseIcs(await b.feedText(), b.now);
    const wr = feed.filter((x) => x.title === "Weekly Reflection").map((x) => x.due_iso);
    expect(wr, "the feed's two Weekly Reflections (tomorrow, and a week later) became one").toEqual([iso(b.now + DAY + 11 * HOUR + 59 * 60e3), iso(b.now + 8 * DAY + 11 * HOUR + 59 * 60e3)]);
    const r = b.R.mergeScan(b.R.emptyRadar(), feed, b.now, { via: "feed", covers: FEED_ALL });
    expect(b.R.listDue(b.R.mergeScan(r, feed, b.now + 1000, { via: "feed", covers: FEED_ALL }), b.now + 1000, 1).map((x) => x.title), "tomorrow's Weekly Reflection is missing from 'what's due tomorrow'").toContain("Weekly Reflection");
  }, 90000);

  it("'Quiz 8 - Availability Starts' is not its own due item", async () => {
    const seed = copy(springSeed);
    const bis = course(seed, "INSC");
    bis.quizzes.push({ id: 72038, name: "Quiz 8", due: { day: 3, at: "23:59" }, minutes: 15, attempts: 1, description: "Covers Unit 8.", questions: [{ text: "A question." }] });
    bis.events = [...(bis.events ?? []), { id: 72038, title: "Quiz 8 - Availability Starts", at: { day: 0, at: "13:00" } }];
    const b = await boot(seed);
    const text = await b.feedText();
    expect(text, "guard: the feed has the start event").toContain("Quiz 8 - Availability Starts");
    const feed = b.S.parseIcs(text, b.now);
    const q8 = feed.filter((x) => /quiz 8/i.test(x.title) && x.kind !== "event"); // a calendar event (J2) is not a due item
    expect(q8.map((x) => `${x.title} @ ${x.due_iso}`), "the start of Quiz 8's window is listed as a due item").toEqual([`Quiz 8 @ ${iso(b.now + 3 * DAY + 11 * HOUR + 59 * 60e3)}`]);
  }, 90000);
});

// =====================================================================================================
describe("nits", () => {
  it("the conversation keeps 'N still being checked' when 0 items are known yet", async () => {
    vi.resetModules();
    const { makeConvo, convoPrompt, routeLine } = await import("../src/main/convoState");
    const c = makeConvo();
    const now = MON_NOON.getTime();
    c.showed({ kind: "due", items: [{ title: "Problem Set 2", course: "Marketing Management" }], total: 1, days: 7 }, now - 60e3);
    c.showed({ kind: "due", items: [], total: 0, checking: 3, days: 7 }, now); // showRadarList with nothing known yet
    const st = c.snapshot(now);
    expect(st.list?.checking, "the 'still being checked' signal is dropped when no item is known yet").toBe(3);
    expect(convoPrompt(st, now)).toMatch(/3 still being checked/);
    expect(routeLine(st, now)).toMatch(/3 more still being checked/);
    expect(convoPrompt(st, now), "the older list (1 in all) still stands as the last list").not.toMatch(/1 in all/);
  });

  it("FirstRun shows no '+N more' when the list isn't whole (source shape)", () => {
    const src = code(FIRST_RUN());
    const at = src.indexOf("fr-more");
    expect(at, "guard: the '+N more' row is found").toBeGreaterThan(0);
    const lineStart = src.lastIndexOf("\n", at);
    const expr = src.slice(lineStart, src.indexOf("\n", at));
    expect(expr, `"+N more" is shown whether or not the list is whole: ${expr.trim()}`).toMatch(/whole/);
  });
});

// =====================================================================================================
describe("J1: feed-only users (no portal) keep alerts, in neutral wording", () => {
  const FORBIDDEN = /want to start|heads up|start it|not turned in|haven't turned in|still need to/i;
  /** No portal: the feed is the only source. Noon Monday: the first feed scan and its alert check; then Tuesday 8:05. */
  async function feedOnly() {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const t0 = b.now;
    let r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(await b.feedText(), t0), t0, { via: "feed", covers: FEED_ALL });
    r = b.R.alertBatch(r, t0 + 1000, 100).radar;
    return { b, seed, r, t0 };
  }

  it("the day-before alert for Homework 6 reads 'On your calendar' (ON_CALENDAR), never 'Heads up ... Want to start it?'", async () => {
    const { b, r } = await feedOnly();
    const tue = new Date("2027-02-23T14:05:00Z").getTime(); // Tuesday 8:05 AM
    vi.setSystemTime(tue);
    const hw6 = b.R.pendingAlerts(r, tue).filter((a) => a.item.title === HW6);
    expect(hw6.map((a) => a.why.join("+")), "guard: feed-only users keep the day-before alert").toEqual(["d1"]);
    const on = (b.R as unknown as { ON_CALENDAR?: unknown }).ON_CALENDAR;
    expect(typeof on === "string" && on.trim().length > 0, "radar.ts exports no ON_CALENDAR wording for feed-only alerts").toBe(true);
    for (const line of [b.R.alertLine(hw6, tue), b.R.alertLine(b.R.pendingAlerts(r, tue), tue)]) {
      expect(line, `a feed-only alert implies the work is open ("${line}")`).not.toMatch(FORBIDDEN);
      expect(line, `a feed-only alert ("${line}") does not use ON_CALENDAR`).toContain(String(on));
    }
  }, 90000);

  it("guard: the feed-only list line never says 'not turned in' (no D2L status)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [feedItem("Homework 5", "Fundamentals of Accounting 030", now - 3 * HOUR), feedItem("Quiz 6", "Fundamentals of Accounting 030", now + DAY)], now - 4 * HOUR, { via: "feed", covers: FEED_ALL });
    const line = R.dueLine(r, now, 7);
    expect(line).not.toMatch(/not turned in/i);
  });
});

// =====================================================================================================
describe("J2: calendar events that aren't work are not homework (not counted, alerted or nudged)", () => {
  const EVENT = "Guest founder visit"; // ENTR's calendar event, day 6 at 11:00 (no "- Due")

  it("parseIcs gives the feed's 'Guest founder visit' kind 'event' (and work its own kind)", async () => {
    const b = await boot(copy(springSeed));
    const feed = b.S.parseIcs(await b.feedText(), b.now);
    const ev = feed.find((x) => x.title === EVENT);
    expect(ev, "guard: the feed lists the event").toBeTruthy();
    expect(ev!.kind, "a plain calendar event is read as homework").toBe("event");
    expect(feed.find((x) => x.title === HW6)?.kind, "guard: Homework 6 is work").not.toBe("event");
  }, 90000);

  it("feed only: 'N things this week' leaves the event out; the card can still show it, as an event", async () => {
    const b = await boot(copy(springSeed));
    const t = b.now + 1000;
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(await b.feedText(), b.now), b.now, { via: "feed", covers: FEED_ALL });
    const week = b.R.listDue(r, t, 7);
    const work = week.filter((x) => x.title !== EVENT);
    expect(week.find((x) => x.title === EVENT)?.kind, "the event is on the card, as an event").toBe("event");
    const line = b.R.dueLine(r, t, 7);
    expect(line, `the event is counted as homework ("${line}")`).toMatch(new RegExp(`^${work.length} things this week`));
  }, 90000);

  it("with a portal (D2L read + the feed): 13 things this week, not 14", async () => {
    const b = await boot(copy(springSeed));
    const read = await b.CD.dueRead(b.portal, b.now, { ask: true } as Opts);
    let r = scan(b.R, b.R.emptyRadar(), read, b.now);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), b.now + 1000), b.now + 1000, { via: "feed", covers: FEED_ALL });
    const t = b.now + 2000;
    const work = b.R.listDue(r, t, 7).filter((x) => x.title !== EVENT);
    expect(work.length, "guard: 13 assignments due this week").toBe(13);
    const line = b.R.dueLine(r, t, 7);
    expect(line, `the event is counted as homework ("${line}")`).toMatch(/^13 things this week/);
  }, 90000);

  it("never alerted (the day before it, feed only, and with a portal)", async () => {
    const b = await boot(copy(springSeed));
    let r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(await b.feedText(), b.now), b.now, { via: "feed", covers: FEED_ALL });
    r = b.R.alertBatch(r, b.now + 1000, 100).radar;
    const sat = new Date("2027-02-27T18:00:00Z").getTime(); // Saturday noon: the event is Sunday 11:00 AM
    vi.setSystemTime(sat);
    for (const [who, a] of [
      ["pendingAlerts", b.R.pendingAlerts(r, sat)],
      ["pendingAlerts with a portal", alertsWithPortal(b.R, r, sat)],
    ] as const) {
      const bad = a.filter((x) => x.item.title === EVENT);
      expect(bad.map((x) => x.why.join("+")), `${who} warns about a calendar event as homework ("${bad.length ? b.R.alertLine(bad, sat) : ""}")`).toEqual([]);
    }
  }, 90000);

  it("never nudged: shown() (what App's nudges read) leaves it out, and the back-from-class nudge never names it", async () => {
    const b = await boot(copy(springSeed));
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(await b.feedText(), b.now), b.now, { via: "feed", covers: FEED_ALL });
    expect(titles(b.R.shown(r.items)), "shown() hands the event to the nudges as work").not.toContain(EVENT);
    const { backNudge } = await import("../src/renderer/nudges");
    const sat = new Date("2027-02-27T18:00:00Z").getTime();
    const n = backNudge(2 * HOUR, sat, [], b.R.shown(r.items));
    expect(n?.text ?? "", "the back-from-class nudge names the event as due").not.toContain(EVENT);
  }, 90000);
});
