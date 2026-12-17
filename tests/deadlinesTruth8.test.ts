// W3 (deadlines), round 8: the round-7 reviewer's findings on PR #177 at 0550d6c, each as a behavior test against the
// spring fake D2L (evals/fakeD2L/seedSpring.ts) and its calendar feed (feed.ics, read with school.ts parseIcs) through
// Milo's real code: classData.dueRead, radar.ts (mergeScan, dueLine, listDue, pendingAlerts, alertLine, shown,
// morningBrief), firstRunCore.weekOf, decide.firstOffer, nudges.weekNudge, checkup. App.tsx, FirstRun.tsx,
// home/HomeApp.tsx, RadarCard.tsx and Brief.tsx have no renderer harness (React components, vitest runs in plain
// Node), so their wiring is pinned by reading their source, as in rounds 4 to 7.
//
// The principle: a wrong answer is worse than a slow one. While status is unknown, or after D2L says the item is
// turned in, Milo never states a count, says "Nothing due" or "all caught up", or lists, alerts or nudges about it.
// Jake's decisions (Dec 12, 9:40 pm): J1 feed-only users get neutral alerts ("On your calendar: ..."), never "Want to
// start it?", "Heads up" or "not turned in". J2 feed calendar events that aren't work are not counted, alerted or
// nudged as homework (they may show on the card as events).
//
// B1  FirstRun says or shows "all caught up" when the full list lands. FirstRun's step picking is not in
//     firstRunCore (only weekOf is), so it is pinned by source shape plus the core functions (weekOf, firstOffer).
//     Repro: only Response 6 is due this week; ENGL discussion GETs take 9 s each. The first answer: pending 1, week 0,
//     step "clear" ("I couldn't read all your due dates yet"). ~28 s later the full list: week [Response 6], whole.
//     The clear step's card (whole now true) shows "You're all caught up / Nothing's due in the next 7 days" above a
//     DUE THIS WEEK row; if it lands during the reveal, the reveal picks "clear" from its stale week and says it.
//     Contract: when the full list lands FirstRun re-picks its step from the NEW week; "caught up" only when whole
//     and the week has no work.
// B2  HomeApp reads the cut list as the whole list: loadDue ignores `pending` (a no-option read answers without the
//     items still being read, classData withoutUnread), so "Nothing due this week. You're all caught up." Contract:
//     never "caught up", "Nothing due" or a count while pending > 0; "still checking"; updates when the later lands.
// B3  The J2 rule hides real work and the count flips between scans. parseIcs marks anything in a D2L class without
//     " - Due" / " - Availability Ends" at the end as an event ("Paper 2 Due", "Exam 2 (in class)"); D2L's own list
//     (calendarDue: any title with "due") lists "Paper 2 Due" as work; mergeScan lets the newest source set the kind.
//     Contract: anything D2L's due list includes is work; a title with due / exam / quiz / test / midterm / final /
//     paper / assignment / homework / project / lab / essay / discussion / reflection (any position, any case) is
//     work; only plain events (talks, visits, office hours, holidays, socials) are events; the count never flips.
// B4  The course-code fallback was removed from sameName: a feed whose LOCATION is a code ("ACCT 20353") or empty no
//     longer matches D2L's "Fundamentals of Accounting": duplicate rows, turned-in Quiz 5 back, "I couldn't check N
//     more" every time. Contract: same title + same due minute matches when one side's class is a code or empty and
//     the code's subject agrees with the other side's class (the subject map: classResolve's department words, e.g.
//     accounting -> ACCT, marketing -> MARK); with no map entry (INSC) or an empty class, only when exactly one D2L
//     class has that title and minute. Never two different D2L classes (round 7 B1 cases stay apart).
// B5  "Availability Ends" more than 7 days after the due date becomes a second item (school.ts CLOSES_WITHIN_MS).
//     Contract: it folds into its own item's due event at any distance; a close-only item (no due event) is not
//     listed as due with a portal and never "couldn't check" forever; feed only, never alerted as "is due".
// Should-fix
//  F1 With a portal, feed-only work is listed on the card (listDue, as classStore review fix 3 expects) and also
//     counted in "Still checking N more" (App showRadarList: checking adds uncheckedIn): listed twice.
//  F2 The brief's interim line says "I couldn't check N more yet. Ask me again in a minute." while its full list
//     follows by itself: it should say "I'm still checking N more".
//  J1 weekNudge says "Heads up: N things due ..." for feed-only users; with a portal, shown() keeps feed-only work.
//     How a test says "no portal" to weekNudge: a fourth argument { portal: false } (as pendingAlerts' { portal }),
//     ignored today; a fix may instead make the nudge neutral for everyone.
//  EV Events on the card: an Event label and no Start button; "and N more" counts work only; an events-only week's
//     card doesn't contradict the voice ("Nothing due this week").
//  SO Signed out with a portal: alerts stop silently (checkAlerts only warns from fresh D2L status). The checkup
//     already says a D2L sign-in loss once (checkupLine, milo.checkupBad); pinned: its words say the warnings are
//     paused until D2L is signed in again.
//  PE A class whose feed has only plain events: today every one is work (no "- Due" in that class), and with a portal
//     "I couldn't check N more" forever.
// Nits
//  N1 stale() re-reads D2L every 10 min while anything is unsure, forever: back off (e.g. 30 min after 3 re-reads).
//  N2 Brief.tsx shows no "still checking" note when pending > 0 and there are items.
//
// The clock is pinned (Date only; timers are real). The D2L page is played without Electron (FakeWin runs the
// JavaScript Milo sends against the fake), as in rounds 4 to 7; every D2L data request passes through `net`, which can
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

// ---------- round 8 ----------
const HOME_APP = () => readFileSync(new URL("../src/renderer/home/HomeApp.tsx", import.meta.url), "utf8");
const CARD = () => readFileSync(new URL("../src/renderer/RadarCard.tsx", import.meta.url), "utf8");
const BRIEF = () => readFileSync(new URL("../src/renderer/Brief.tsx", import.meta.url), "utf8");
const RESP6 = "Response 6: the bus driver op-ed";
const QUIZ5 = "Quiz 5: Inventory"; // ACCT quiz 72011, due tomorrow 11:59 PM
const ACCT_NAME = "Fundamentals of Accounting 030 (Ledgerman)";
const FORBIDDEN = /want to start|heads up|start it|not turned in|haven't turned in|still need to/i;
function countOf(line: string): number {
  const m = line.match(/^(\d+) things\b/);
  if (m) return Number(m[1]);
  if (/^One thing\b/.test(line)) return 1;
  if (/^Nothing due\b/.test(line)) return 0;
  return NaN; // no count stated
}
/** Source with every "…" and '…' string blanked out (same length, so indices line up). */
const blankStrings = (s: string) => s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => " ".repeat(m.length));
/** Every regex metacharacter escaped (a full escape, for building a RegExp from a name). */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `const id = …;` in src (its first statement). */
function defOf(src: string, id: string): string {
  const m = new RegExp(`\\b(?:const|let)\\s+${escapeRe(id)}\\s*=`).exec(src);
  if (!m) return "";
  const end = src.indexOf(";", m.index);
  return src.slice(m.index, end < 0 ? undefined : end);
}
/** The expression says `re`, itself or through the identifiers it uses (two levels of `const x = …`). */
function says(expr: string, src: string, re: RegExp, depth = 2): boolean {
  if (re.test(expr)) return true;
  if (depth <= 0) return false;
  const ids = new Set(blankStrings(expr).match(/[A-Za-z_$][\w$]*/g) ?? []);
  for (const id of ids) {
    const d = defOf(src, id);
    if (d && d !== expr && says(d, src, re, depth - 1)) return true;
  }
  return false;
}
/** A check that the week has no work (itself, or in the definition of a name it uses: see says()). */
const EMPTY_WEEK = /\bweek\.length\s*(?:===?\s*0|<\s*1)|!\s*(?:data\.current\.)?week\.length\b|!\s*firstOffer\s*\(/;

// =====================================================================================================
describe("B1/B2: the cut list, then the full list (FirstRun's and HomeApp's no-option read)", () => {
  /** Only Response 6 (ENGL topic, due tomorrow 9 AM, not posted in) is due this week; every other ENGL item is moved
   *  three weeks out and the other classes are left out. ENGL's discussion GETs take 9 s each (forums, topics, posts:
   *  ~27 s, past the 15 s status cutoff; each under the 12 s per-read limit, so none fails). The read is FirstRun's and
   *  HomeApp's: window.milo.d2lDue(portal) with no options, which main runs as dueRead(portal, now, { later }). */
  async function onlyResponse6() {
    const seed = copy(springSeed);
    const engl = course(seed, "ENGL");
    engl.assignments = engl.assignments.map((a) => (a.due && a.due !== "today" && a.due.day >= 0 ? { ...a, due: { day: a.due.day + 21, at: a.due.at } } : a));
    seed.courses = [engl];
    const b = await boot(seed);
    net.delays = [{ test: (p) => p.includes(`/${engl.ou}/discussions/`), ms: 9000 }];
    let full: Read | null = null;
    const r = await b.CD.dueRead(b.portal, b.now, { later: (x: Read) => (full = x) } as Opts);
    return { b, r, full: () => full };
  }

  it("guard (the repro): the first answer is cut (pending 1, week empty), the full list ~28 s later has Response 6 and is whole", async () => {
    const { b, r, full } = await onlyResponse6();
    const { weekOf } = await import("../src/renderer/firstRunCore");
    const { firstOffer } = await import("../src/renderer/decide");
    expect(r.pending, "guard: the first answer left Response 6's status unread").toBe(1);
    expect(titles(weekOf(r.items, b.now)), "guard: the first answer's week is empty (FirstRun: step 'clear', not whole)").toEqual([]);
    const until = performance.now() + 45000;
    while (!full() && performance.now() < until) await sleep(250);
    const f = full() as Read | null;
    expect(f, "guard: the full list came").not.toBeNull();
    expect(f!.pending, "guard: the full list is whole").toBe(0);
    const week = weekOf(f!.items, b.now);
    expect(titles(week), "guard: the full list's week is Response 6").toEqual([RESP6]);
    expect(firstOffer(week, b.now)?.title, "guard: re-picked from the new week, the step is the offer for Response 6, never 'clear'").toBe(RESP6);
  }, 120000);

  it("B1: when the full list lands, FirstRun re-picks its step from the new week (onD2lDueLater sets the step)", () => {
    const src = code(FIRST_RUN());
    const body = slice(src, "onD2lDueLater", "const [shownClasses", "FirstRun's full-list handler");
    expect(body, "the full list only updates data.current (week, whole): the step stays 'clear' and its card now reads 'You're all caught up' above a DUE THIS WEEK row").toMatch(/\bsetStep\s*\(/);
  });

  it("B1: the reveal picks offer or clear from the week as it is now, not the week it started with", () => {
    const src = code(FIRST_RUN());
    const body = slice(src, 'if (step !== "reveal") return;', "const offerItem", "the reveal");
    const picks = body.match(/setStep\([^;]*;/g) ?? [];
    expect(picks.length, "guard: the reveal ends by picking a step").toBeGreaterThan(0);
    for (const p of picks)
      expect(p, `the reveal picks its step from the week it read when it started (${p.trim()}): a full list that lands during the reveal makes it 'clear', then "You're all caught up"`).not.toMatch(/(?<![.\w$])week\b/);
  });

  it("B1: 'You're all caught up / Nothing's due in the next 7 days' shows only when the week has no work", () => {
    const src = code(FIRST_RUN());
    const at = src.indexOf("You're all caught up");
    expect(at, "guard: the caught-up card is found").toBeGreaterThan(0);
    const before = src.slice(Math.max(0, at - 400), at);
    const c = before.lastIndexOf('step === "clear"');
    const cond = c >= 0 ? before.slice(c) : before;
    expect(says(cond, src, EMPTY_WEEK), `the caught-up card's condition (${cond.replace(/\s+/g, " ").trim()}) never checks that the week is empty`).toBe(true);
  });

  it("B1: Milo says LINES.clear ('You're all caught up') only when the week has no work", () => {
    const src = code(FIRST_RUN());
    const uses: number[] = [];
    for (let i = src.indexOf("LINES.clear"); i >= 0; i = src.indexOf("LINES.clear", i + 1)) uses.push(i);
    expect(uses.length, "guard: LINES.clear is said somewhere").toBeGreaterThan(0);
    for (const i of uses) {
      const before = src.slice(Math.max(0, i - 400), i);
      const s = Math.max(before.lastIndexOf("if ("), before.lastIndexOf("{\n"));
      const stmt = s >= 0 ? before.slice(s) : before;
      expect(says(stmt, src, EMPTY_WEEK), `"${stmt.replace(/\s+/g, " ").trim()} LINES.clear" says caught up from 'whole' alone, with no check that the week is empty`).toBe(true);
    }
  });

  it("B2: HomeApp's loadDue reads `pending` and listens for the full list (onD2lDueLater)", () => {
    const src = code(HOME_APP());
    const body = slice(src, "export default function HomeApp", "function ApprovalCard", "HomeApp");
    const load = slice(body, "const loadDue = useCallback", "useEffect(", "loadDue");
    expect(load, "loadDue ignores r.pending: the cut list (items still being read left out) is taken as the whole list").toMatch(/\.pending\b/);
    expect(body, "HomeApp never hears the full list (milo:d2l-due-later): what it showed as cut stays cut until the 10 min reload").toMatch(/onD2lDueLater/);
    expect(HOME_APP(), "HomeApp has no 'still checking' words for a cut list").toMatch(/still checking/i);
  });

  it("B2: every 'caught up', 'Nothing due', \"You're clear\" and count on the home page depends on pending", () => {
    const raw = code(HOME_APP());
    const a = raw.indexOf("export default function HomeApp");
    const z = raw.indexOf("function ApprovalCard", a);
    expect(a > 0 && z > a, "guard: HomeApp is found").toBe(true);
    const body = raw.slice(a, z);
    const blank = blankStrings(body);
    const CLAIM = /caught up|Nothing due|You're clear|\} thing\$\{|things? due this week/g;
    const bad: string[] = [];
    let n = 0;
    for (let m = CLAIM.exec(body); m; m = CLAIM.exec(body)) {
      n++;
      const near = blank.slice(Math.max(0, m.index - 700), m.index);
      if (!/\b\w*(?:pending|Pending|checking|Checking|whole|Whole|partial|Partial|unsure|Unsure)\w*\b/.test(near)) bad.push(body.slice(Math.max(0, m.index - 60), m.index + 30).replace(/\s+/g, " ").trim());
    }
    expect(n, "guard: the home page's claims are found").toBeGreaterThanOrEqual(5);
    expect(bad, "these claims are made with no check that D2L's list is whole (pending)").toEqual([]);
  });
});

// =====================================================================================================
describe("B3: what is work and what is an event (parseIcs, a 46-title table)", () => {
  /** One D2L class whose feed uses D2L's words ("Homework 6 - Due"), plus each title below as a plain calendar event
   *  of that class (no " - Due"), each on its own day at 10:00 AM. */
  const TABLE: [string, "work" | "event"][] = [
    // work: "due" anywhere, any case
    ["Paper 2 Due", "work"],
    ["paper 2 due", "work"],
    ["DUE: Reading Log 4", "work"],
    ["Reading log due in class", "work"],
    ["Case Study 2 Due", "work"],
    ["Problem Set 4 due at noon", "work"],
    ["Project proposal due", "work"],
    // work: exams, quizzes, tests
    ["Exam 2 (in class)", "work"],
    ["EXAM 3", "work"],
    ["Midterm", "work"],
    ["Midterm exam in Smith Hall 204", "work"],
    ["Final Exam", "work"],
    ["Final exam: Chapters 1-12", "work"],
    ["Quiz 6 (in class)", "work"],
    ["Pop quiz", "work"],
    ["Unit 3 Test", "work"],
    ["Test 2", "work"],
    // work: papers, assignments, homework, projects, labs, essays, discussions, reflections
    ["Term Paper", "work"],
    ["Paper outline", "work"],
    ["Assignment 4", "work"],
    ["Group assignment 2 check-in", "work"],
    ["Homework 7", "work"],
    ["Homework set 8", "work"],
    ["Group Project Milestone 1", "work"],
    ["Final Project Presentations", "work"],
    ["Lab 5", "work"],
    ["Lab Practical 2", "work"],
    ["Lab Report 3", "work"],
    ["Essay 3 Final Draft", "work"],
    ["Essay peer review", "work"],
    ["Discussion 4", "work"],
    ["Discussion board: Week 8", "work"],
    ["Weekly Reflection", "work"],
    ["Reflection 5", "work"],
    // plain events: talks, visits, office hours, holidays, socials
    ["Guest founder visit", "event"],
    ["Guest Speaker: Maya Chen, CFO", "event"],
    ["Office Hours", "event"],
    ["Office hours (Zoom)", "event"],
    ["Office hours cancelled", "event"],
    ["Spring Break - No Class", "event"],
    ["No class: Good Friday", "event"],
    ["MLK Day (no classes)", "event"],
    ["Career fair", "event"],
    ["Class social at the Commons", "event"],
    ["Pizza social", "event"],
    ["Founder fireside chat", "event"],
  ];
  const stampOf = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  };
  /** Text for an iCalendar TEXT value (RFC 5545 3.3.11): the backslash first, then newlines, commas and semicolons. */
  const icsText = (v: string) => v.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const icsOf = (evs: { summary: string; at: number; location: string }[]) =>
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      ...evs.flatMap((e, i) => ["BEGIN:VEVENT", `UID:t8-${i}@test`, `DTSTART:${stampOf(e.at)}`, `DTEND:${stampOf(e.at)}`, `SUMMARY:${icsText(e.summary)}`, `LOCATION:${icsText(e.location)}`, "END:VEVENT"]),
      "END:VCALENDAR",
    ].join("\r\n") + "\r\n";

  it(`${TABLE.length} titles: work is work, only plain events are events`, async () => {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const at = (i: number) => now + (i + 1) * DAY - 2 * HOUR; // day i+1, 10:00 AM
    const evs = [{ summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME }, ...TABLE.map(([t], i) => ({ summary: t, at: at(i), location: ACCT_NAME }))];
    const got = S.parseIcs(icsOf(evs), now);
    const byIso = new Map(got.map((x) => [x.due_iso, x]));
    const missing = TABLE.filter((_, i) => !byIso.get(iso(at(i))));
    expect(missing.map(([t]) => t), "guard: every title is read from the feed").toEqual([]);
    const wrong = TABLE.filter(([, want], i) => (byIso.get(iso(at(i)))!.kind === "event") !== (want === "event")).map(([t, want], i) => `"${t}": ${want}, read as kind "${byIso.get(iso(at(i)))!.kind}"`);
    expect(wrong, "titles read as the wrong kind (work hidden as an event, or an event counted as homework)").toEqual([]);
    expect(byIso.get(iso(now + 2 * DAY + 11 * HOUR + 59 * 60e3))?.kind, "guard: '- Due' is work").not.toBe("event");
  });

  it("guard: the fake's feed: every '- Due' item is work, 'Guest founder visit' is an event", async () => {
    const b = await boot(copy(springSeed));
    const text = await b.feedText();
    const feed = b.S.parseIcs(text, b.now);
    const dueTitles = [...text.matchAll(/SUMMARY:(.*) - Due\r?$/gm)].map((m) => m[1].replace(/\\([,;])/g, "$1"));
    expect(dueTitles.length, "guard: the feed has '- Due' items").toBeGreaterThan(10);
    const asEvents = feed.filter((x) => dueTitles.includes(x.title) && x.kind === "event").map((x) => x.title);
    expect(asEvents, "'- Due' items read as events").toEqual([]);
    expect(feed.find((x) => x.title === "Guest founder visit")?.kind).toBe("event");
  }, 90000);

  /** ACCT instructor events with "due" in the title: D2L's own due list (calendarDue) lists each of them. */
  async function instructorDue() {
    const seed = copy(springSeed);
    course(seed, "ACCT").events = [
      { id: 22071, title: "Paper 2 Due", at: { day: 3, at: "23:59" } },
      { id: 22073, title: "Quiz 6 due in class", at: { day: 4, at: "10:00" } },
      { id: 22074, title: "DUE: Ch. 7 Problems", at: { day: 5, at: "23:00" } },
    ];
    const b = await boot(seed);
    const read = await b.CD.dueRead(b.portal, b.now, { ask: true } as Opts);
    return { b, read };
  }

  it("anything D2L's own due list includes is work in the feed too, never an event", async () => {
    const { b, read } = await instructorDue();
    expect(titles(read.items), "guard: D2L's due list includes the instructor's 'due' events").toEqual(expect.arrayContaining(["Paper 2 Due", "Quiz 6 due in class", "DUE: Ch. 7 Problems"]));
    const feed = b.S.parseIcs(await b.feedText(), b.now);
    const bad: string[] = [];
    for (const d of read.items) for (const f of feed) if (f.due_iso === d.due_iso && /accounting/i.test(f.course) && /accounting/i.test(d.course) && f.kind === "event") bad.push(`D2L "${d.title}" = feed "${f.title}" (event)`);
    expect(bad, "the feed reads work D2L lists as a calendar event").toEqual([]);
  }, 90000);

  it("Repro A (portal): 'Paper 2 Due' never flips between work and event; the count never changes between scans", async () => {
    const { b, read } = await instructorDue();
    const t0 = b.now;
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const steps: string[] = [];
    const look = (when: string, t: number) => {
      const line = b.R.dueLine(r, t, 7);
      const p2 = b.R.listDue(r, t, 7).filter((x) => /^paper 2\b/i.test(x.title));
      steps.push(`${when}: ${countOf(line)} things, Paper 2 ${p2.map((x) => x.kind).join("/") || "missing"}`);
    };
    look("D2L", t0 + 500);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), t0 + 1000), t0 + 1000, { via: "feed", covers: FEED_ALL });
    look("then the feed", t0 + 1500);
    r = scan(b.R, r, read, t0 + 2000);
    look("then D2L", t0 + 2500);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), t0 + 3000), t0 + 3000, { via: "feed", covers: FEED_ALL });
    look("then the feed", t0 + 3500);
    const first = steps[0].replace(/^D2L: /, "");
    expect(first, "guard: D2L's list counts Paper 2 as work").toMatch(/Paper 2 (?!event)\w+/);
    expect(steps.map((s) => s.replace(/^[^:]+: /, "")), `the count or Paper 2's kind changes between scans:\n${steps.join("\n")}`).toEqual(steps.map(() => first));
  }, 90000);

  it("Repro B (feed only): 'Exam 2 (in class)' and 'Paper 2 Due' tomorrow are counted in 'what's due tomorrow' and alerted", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").events = [
      { id: 22072, title: "Exam 2 (in class)", at: { day: 1, at: "09:30" } },
      { id: 22071, title: "Paper 2 Due", at: { day: 1, at: "23:00" } },
    ];
    const b = await boot(seed);
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(await b.feedText(), b.now), b.now, { via: "feed", covers: FEED_ALL });
    const t = b.now + 1000;
    const is = (x: { title: string }) => /^exam 2 \(in class\)|^paper 2\b/i.test(x.title);
    const work = b.R.listDue(r, t, 1).filter((x) => !b.R.isEvent(x));
    expect(work.filter(is).map((x) => x.title.replace(/\s+due$/i, "")).sort(), `'what's due tomorrow' leaves them out ("${b.R.dueLine(r, t, 1)}")`).toEqual(["Exam 2 (in class)", "Paper 2"]);
    expect(countOf(b.R.dueLine(r, t, 1)), "the spoken count for tomorrow").toBe(work.length);
    const al = b.R.pendingAlerts(r, t).filter((a) => is(a.item));
    expect(al.map((a) => a.item.title.replace(/\s+due$/i, "")).sort(), "no day-before alert for tomorrow's exam and paper (feed only)").toEqual(["Exam 2 (in class)", "Paper 2"]);
    expect(b.R.alertLine(al, t), "guard J1: feed-only alerts stay neutral").not.toMatch(FORBIDDEN);
  }, 90000);

  it("pure mergeScan: D2L lists it as work, then the feed calls it an event: it stays work", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 3 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [{ ...item("Paper 2 Due", "Fundamentals of Accounting", due), kind: "assignment" }], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [{ ...feedItem("Paper 2", ACCT_NAME, due), kind: "event" }], now + 1000, { via: "feed", covers: FEED_ALL });
    const p2 = R.listDue(r, now + 2000, 7).filter((x) => /^paper 2/i.test(x.title));
    expect(p2.map((x) => x.kind), `a feed scan turned D2L's work into an event ("${R.dueLine(r, now + 2000, 7)}")`).toEqual([expect.not.stringMatching(/^event$/)]);
    expect(R.dueLine(r, now + 2000, 7)).toMatch(/^One thing this week/);
  });
});

// =====================================================================================================
describe("B4: a feed whose class is a code or empty still matches D2L's item (same title, same due minute)", () => {
  const ACCT_CODE = "ACCT 20353";
  /** Quiz 5 is taken (D2L: turned in); no plain events. D2L reads at noon; then the feed, D2L, the feed again, each
   *  1 s apart, with the feed's LOCATION rewritten. */
  async function codedFeed(relocate: (name: string) => string) {
    const seed = copy(springSeed);
    course(seed, "ACCT").quizzes.find((q) => q.id === 72011)!.taken = { day: 0, at: "08:00" };
    for (const c of seed.courses) c.events = [];
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(titles(read.covers.turnedIn ?? []), "guard: D2L says Quiz 5 is turned in").toContain(QUIZ5);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const base = b.R.dueLine(r, t0 + 500, 7);
    const text = (await b.feedText()).replace(/^LOCATION:(.*)$/gm, (_m, loc: string) => `LOCATION:${relocate(loc.replace(/\\([,;])/g, "$1"))}`);
    const feed = (at: number) => b.S.parseIcs(text, at);
    const out: { r: RadarT; t: number; when: string }[] = [];
    r = b.R.mergeScan(r, feed(t0 + 1000), t0 + 1000, { via: "feed", covers: FEED_ALL });
    out.push({ r, t: t0 + 1500, when: "after the feed" });
    r = scan(b.R, r, read, t0 + 2000);
    r = b.R.mergeScan(r, feed(t0 + 3000), t0 + 3000, { via: "feed", covers: FEED_ALL });
    out.push({ r, t: t0 + 3500, when: "after D2L, then the feed again" });
    return { b, base, out, text };
  }
  function check(b: Awaited<ReturnType<typeof boot>>, base: string, out: { r: RadarT; t: number; when: string }[]) {
    expect(countOf(base), `guard: D2L's own list ("${base}")`).toBe(12);
    for (const { r, t, when } of out) {
      const line = b.R.dueLine(r, t, 7);
      expect(line, `${when}: "I couldn't check N more" for items D2L lists under the class's full name`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `${when}: the count ("${line}")`).toBe(countOf(base));
      const work = b.R.listDue(r, t, 7).filter((x) => !b.R.isEvent(x)).map((x) => x.title);
      const twice = work.filter((x, i) => work.indexOf(x) !== i);
      expect(twice, `${when}: listed twice on the card`).toEqual([]);
      never(b.R, r, t, when, (x) => x.title === QUIZ5, "Quiz 5 (turned in)");
    }
  }

  it("LOCATION 'ACCT 20353' / 'MARK 30153' (codes with a subject-map entry) and 'INSC 20263' (no entry, one D2L class has each title and minute)", async () => {
    const { b, base, out, text } = await codedFeed((n) => (n.startsWith("Fundamentals of Accounting") ? ACCT_CODE : n.startsWith("Marketing Management") ? "MARK 30153" : n.startsWith("Business Information Systems") ? "INSC 20263" : n));
    expect(text, "guard: the feed now names the class by code").toContain(`LOCATION:${ACCT_CODE}`);
    check(b, base, out);
  }, 90000);

  it("LOCATION empty (one D2L class has each title and minute)", async () => {
    const { b, base, out } = await codedFeed(() => "");
    check(b, base, out);
  }, 90000);

  it("pure: 'Quiz 5' from D2L (Fundamentals of Accounting) and from the feed ('ACCT 20353'), the same minute: one item", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Quiz 5", "Fundamentals of Accounting", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Quiz 5", ACCT_CODE, due)], now + 1000, { via: "feed", covers: FEED_ALL });
    const line = R.dueLine(r, now + 2000, 7);
    expect(R.listDue(r, now + 2000, 7).map((x) => `${x.title} (${x.course})`), `two rows for one quiz ("${line}")`).toHaveLength(1);
    expect(line).toMatch(/^One thing this week/);
  });

  it("pure: D2L says 'Quiz 5' (Fundamentals of Accounting) is turned in; the feed ('ACCT 20353', same minute) never brings it back", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn: [{ title: "Quiz 5", course: "Fundamentals of Accounting", due_iso: iso(due) }] } });
    r = R.mergeScan(r, [feedItem("Quiz 5", ACCT_CODE, due)], now + 1000, { via: "feed", covers: FEED_ALL });
    never(R, r, now + 2000, "after the feed", (x) => x.title === "Quiz 5", "Quiz 5 (turned in)");
  });

  it("pure: an empty class in the feed, one D2L class with that title and minute: one item", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Homework 6: Inventory and Cash", "Fundamentals of Accounting", due), item("Problem Set 2: Marketing Math", "Marketing Management", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Homework 6: Inventory and Cash", "", due)], now + 1000, { via: "feed", covers: FEED_ALL });
    expect(R.listDue(r, now + 2000, 7).map((x) => x.title).sort(), `the feed's copy is a second row ("${R.dueLine(r, now + 2000, 7)}")`).toEqual(["Homework 6: Inventory and Cash", "Problem Set 2: Marketing Math"]);
    expect(R.dueLine(r, now + 2000, 7)).not.toMatch(/couldn't check/i);
  });

  it("guard: a code whose subject disagrees ('MATH 10524' vs Fundamentals of Accounting) never merges", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Homework 6", "Fundamentals of Accounting", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Homework 6", "MATH 10524", due)], now + 1000, { via: "feed", covers: FEED_ALL });
    const hw = r.items.filter((x) => x.title === "Homework 6");
    expect(hw.map((x) => x.course).sort()).toEqual(["Fundamentals of Accounting", "MATH 10524"]);
  });

  it("guard: two D2L classes never merge through a code (Accounting I and II, both open, the same minute; the feed says 'ACCT 20353')", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 2 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Homework 6", "Accounting I", due), item("Homework 6", "Accounting II", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Homework 6", ACCT_CODE, due)], now + 1000, { via: "feed", covers: FEED_ALL });
    r = R.mergeScan(r, [item("Homework 6", "Accounting I", due), item("Homework 6", "Accounting II", due)], now + 2000, { via: "d2l", covers: d2lCovers(now + 2000) });
    expect(r.items.filter((x) => x.title === "Homework 6" && x.sources?.d2l != null).length, "Accounting I's and II's Homework 6 folded into one").toBe(2);
  });

  it("guard: two D2L classes never merge through a code with no map entry ('INSC 20263'; Quiz 3 in two classes, the same minute)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const due = now + 6 * DAY + 11 * HOUR + 59 * 60e3;
    let r = R.mergeScan(R.emptyRadar(), [item("Quiz 3", "Business Information Systems", due), item("Quiz 3", "Operations Management", due)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Quiz 3", "INSC 20263", due)], now + 1000, { via: "feed", covers: FEED_ALL });
    r = R.mergeScan(r, [item("Quiz 3", "Business Information Systems", due), item("Quiz 3", "Operations Management", due)], now + 2000, { via: "d2l", covers: d2lCovers(now + 2000) });
    expect(r.items.filter((x) => x.title === "Quiz 3" && x.sources?.d2l != null).length).toBe(2);
  });
});

// =====================================================================================================
describe("B5: 'Availability Ends' belongs to its own item at any distance; a close-only item is never 'due'", () => {
  const Q4 = "Quiz 4: Spreadsheets"; // due tomorrow 11:59 PM, closes 11 days later
  const Q9 = "Quiz 9: Networks"; // no due date, closes Wednesday 11:59 PM
  async function closing() {
    const seed = copy(springSeed);
    const bis = course(seed, "INSC");
    bis.quizzes.push(
      { id: 72034, name: Q4, due: { day: 1, at: "23:59" }, end: { day: 12, at: "23:59" }, minutes: 15, attempts: 1, description: "Covers Unit 2.", questions: [{ text: "A question." }] },
      { id: 72039, name: Q9, due: null, end: { day: 2, at: "23:59" }, minutes: 15, attempts: 1, description: "Covers Unit 4.", questions: [{ text: "A question." }] }
    );
    for (const c of seed.courses) c.events = [];
    const b = await boot(seed);
    const text = await b.feedText();
    expect(text, "guard: the feed has Quiz 4's close event").toContain(`SUMMARY:${Q4} - Availability Ends`);
    expect(text, "guard: Quiz 9 only has a close event").toContain(`SUMMARY:${Q9} - Availability Ends`);
    expect(text).not.toContain(`SUMMARY:${Q9} - Due`);
    return { b, text };
  }
  const notDueKind = (x: { kind?: string }) => x.kind === "event" || /clos/i.test(x.kind ?? "");

  it("the feed: Quiz 4's close event 11 days after its due date folds into it (one item, at the due time)", async () => {
    const { b, text } = await closing();
    const q4 = b.S.parseIcs(text, b.now).filter((x) => x.title === Q4);
    expect(q4.map((x) => x.due_iso), "Quiz 4 is two items (its due date and its close date)").toEqual([iso(b.now + DAY + 11 * HOUR + 59 * 60e3)]);
  }, 90000);

  it("with a portal: Quiz 4 is listed once, and Quiz 9 (close only) is never listed as due or 'couldn't check', scan after scan", async () => {
    const { b, text } = await closing();
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(titles(read.items), "guard: D2L's due list has Quiz 4, not Quiz 9").toContain(Q4);
    expect(titles(read.items)).not.toContain(Q9);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const base = b.R.dueLine(r, t0 + 500, 7);
    const steps = [
      { at: t0 + 1000, feed: true },
      { at: t0 + HOUR, feed: false },
      { at: t0 + HOUR + 1000, feed: true },
    ];
    for (const s of steps) {
      vi.setSystemTime(s.at);
      r = s.feed ? b.R.mergeScan(r, b.S.parseIcs(text, s.at), s.at, { via: "feed", covers: FEED_ALL }) : scan(b.R, r, read, s.at);
      const t = s.at + 500;
      const when = `at +${Math.round((s.at - t0) / 1000)} s (${s.feed ? "feed" : "D2L"})`;
      expect(b.R.listDue(r, t, 14).filter((x) => x.title === Q4).length, `${when}: Quiz 4 listed twice (due date and close date) ("${b.R.dueLine(r, t, 14)}")`).toBe(1);
      const line = b.R.dueLine(r, t, 7);
      expect(line, `${when}: "couldn't check" for a quiz that only closes`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `${when}: the count ("${line}" vs D2L's "${base}")`).toBe(countOf(base));
      expect(titles(b.R.uncheckedIn(r, t, 7)), `${when}: Quiz 9 is waiting on a D2L check that never comes`).not.toContain(Q9);
      expect(b.R.listDue(r, t, 7).filter((x) => x.title === Q9 && !notDueKind(x)).map((x) => x.kind), `${when}: Quiz 9 (close only) is listed as due`).toEqual([]);
    }
  }, 90000);

  it("feed only: Quiz 9 (close only) is never alerted as 'is due'", async () => {
    const { b, text } = await closing();
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(text, b.now), b.now, { via: "feed", covers: FEED_ALL });
    const t = b.now + 1000;
    const a = b.R.pendingAlerts(r, t).filter((x) => x.item.title === Q9);
    const line = a.length ? b.R.alertLine(a, t) : "";
    expect(line, `a close-only quiz is alerted as due ("${line}")`).not.toMatch(/\bis due\b|\bdue (today|tomorrow|mon|tue|wed|thu|fri|sat|sun)/i);
  }, 90000);
});

// =====================================================================================================
describe("F1: with a portal, feed-only work is on the card once, never also in 'Still checking'", () => {
  it("guard (classStore review fix 3): listDue lists the feed-only item, once", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    let r = R.mergeScan(R.emptyRadar(), [item("Problem Set 2: Marketing Math", "Marketing Management", now + 2 * DAY)], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Chapter 9 Reading Check", "Entrepreneurship and New Ventures 020 (Founderson)", now + 3 * DAY)], now + 1000, { via: "feed", covers: FEED_ALL });
    expect(R.listDue(r, now + 2000, 7).filter((x) => x.title === "Chapter 9 Reading Check")).toHaveLength(1);
    expect(R.uncheckedIn(r, now + 2000, 7).map((x) => x.title), "guard: it is feed-only (never checked by D2L)").toEqual(["Chapter 9 Reading Check"]);
  });

  it("App's showRadarList: the card's 'checking' never adds uncheckedIn (those items are already rows) (source shape)", () => {
    const src = code(APP());
    const body = slice(src, "const showRadarList = (", "const askRadar = (", "showRadarList");
    const checking = defOf(body, "checking");
    expect(checking, "guard: the card's checking count is found").not.toBe("");
    const rows = defOf(body, "all");
    const rowsDropUnchecked = /uncheckedIn/.test(rows) || /uncheckedIn/.test(defOf(body, "rows"));
    expect(/uncheckedIn/.test(checking) && !rowsDropUnchecked, `feed-only work is a row (listDue) and also counted in "Still checking N more in D2L…": ${checking.trim()}`).toBe(false);
  });
});

// =====================================================================================================
describe("F2 + N2: the brief's interim words while its full list follows by itself", () => {
  it("the brief's spoken line with items pending says 'I'm still checking N more', not 'Ask me again in a minute'", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    for (const items of [[item(HW6, "Fundamentals of Accounting", now + 2 * DAY + 11 * HOUR + 59 * 60e3)], []]) {
      const m = R.morningBrief(items, now, { pending: 2 }); // exactly as App.startBrief calls it
      expect(m.spoken, `with ${items.length} known item(s): "${m.spoken}"`).toMatch(/I'm still checking 2 more/);
      expect(m.spoken).not.toMatch(/ask me again in a minute/i);
      noClaim(m.spoken, `the brief's interim line ("${m.spoken}")`);
    }
  });

  it("guard: the brief whose read failed for good still never states a count (morningBrief with pending 0 and no items says nothing)", async () => {
    const R = await pureRadar();
    expect(R.morningBrief([], MON_NOON.getTime(), { pending: 0 }).spoken).toBe("");
  });

  it("Brief.tsx: the empty card while pending says it is still checking, not 'Ask me again in a minute' (source shape)", () => {
    const src = code(BRIEF());
    const body = slice(src, 'className="brief-empty"', "</div>", "the brief's empty card");
    expect(body, "the brief's empty card while pending").toMatch(/pending/);
    expect(body, `the empty card tells them to ask again while the full list is on its way: ${body.replace(/\s+/g, " ")}`).not.toMatch(/ask me again in a minute/i);
  });

  it("N2 Brief.tsx: with items and pending > 0, the card shows a 'still checking' note (source shape)", () => {
    const src = code(BRIEF());
    const list = slice(src, 'className="brief-list"', 'className="tool-bar"', "the brief's list");
    expect(list, "the brief's list shows no 'still checking' note when some items' status is still being read").toMatch(/pending/);
  });
});

// =====================================================================================================
describe("J1 in the weekly nudge, and shown() with a portal", () => {
  const TUE_2PM = new Date("2027-02-23T20:00:00Z").getTime(); // Tuesday 2 PM in Fort Worth
  const night = (d: number, h = 23, m = 59) => {
    const x = new Date(TUE_2PM + d * DAY);
    x.setHours(h, m, 0, 0);
    return x.getTime();
  };
  async function nudges() {
    vi.resetModules();
    return await import("../src/renderer/nudges");
  }
  const pile = () => [
    { id: "a", title: HW6, course: ACCT_NAME, dueAt: night(1) },
    { id: "b", title: "Problem Set 2: Marketing Math", course: "Marketing Management 015 (Brandt)", dueAt: night(1) },
    { id: "c", title: ESSAY, course: "Intermediate Composition: Writing Argument 041 (Placeholder)", dueAt: night(1) },
  ];
  const nextTo = () => [
    { id: "e", title: "Midterm Exam", course: "Marketing Management 015 (Brandt)", dueAt: night(2, 14, 0), kind: "exam" as const },
    { id: "f", title: "Problem Set 2: Marketing Math", course: "Marketing Management 015 (Brandt)", dueAt: night(1) },
  ];

  for (const [name, items] of [
    ["a pile-up (3 things due Wednesday)", pile],
    ["an exam right next to other work", nextTo],
  ] as const)
    it(`feed only (no portal): ${name} is said in neutral words`, async () => {
      const N = await nudges();
      const n = (N.weekNudge as (i: ReturnType<typeof pile>, now: number, last: number, o?: { portal?: boolean }) => { text: string } | null)(items(), TUE_2PM, 0, { portal: false });
      expect(n, "guard: the week's problem gets a nudge").not.toBeNull();
      expect(n!.text, `a feed-only nudge implies the work is still open ("${n!.text}")`).not.toMatch(FORBIDDEN);
    });

  it("App passes the portal to weekNudge, or weekNudge is neutral for everyone (source shape + pure)", async () => {
    const N = await nudges();
    const n = N.weekNudge(pile(), TUE_2PM, 0);
    if (n && FORBIDDEN.test(n.text)) expect(code(APP()), `weekNudge says "${n.text}" and App never tells it whether there is a portal`).toMatch(/weekNudge\([^;]*\bportal\b/);
  });

  it("with a portal, shown() (what App's nudges read) leaves out work only the feed lists", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const d2l = [item("Problem Set 2: Marketing Math", "Marketing Management", now + 2 * DAY)];
    let r = R.mergeScan(R.emptyRadar(), d2l, now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Problem Set 2: Marketing Math", "Marketing Management 015 (Brandt)", now + 2 * DAY), feedItem("Chapter 9 Reading Check", "Entrepreneurship and New Ventures 020 (Founderson)", now + DAY)], now + 1000, { via: "feed", covers: FEED_ALL });
    expect(titles(R.shown(r.items)), "shown() hands feed-only work (status never read by D2L) to the nudges").toEqual(["Problem Set 2: Marketing Math"]);
  });

  it("guard: feed only (no portal), shown() keeps the feed's work", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [feedItem("Chapter 9 Reading Check", "Entrepreneurship and New Ventures 020 (Founderson)", now + DAY)], now, { via: "feed", covers: FEED_ALL });
    expect(titles(R.shown(r.items))).toEqual(["Chapter 9 Reading Check"]);
  });
});

// =====================================================================================================
describe("EV: calendar events on the card", () => {
  it("RadarCard: an event row says 'Event' and has no Start button (source shape)", () => {
    const src = code(CARD());
    expect(src, "the card has no 'Event' label for a calendar event").toMatch(/["']Event["']/);
    const at = src.indexOf("rd-start");
    expect(at, "guard: the Start button is found").toBeGreaterThan(0);
    const before = src.slice(Math.max(0, at - 500), at);
    expect(before, "every row, a calendar event too, gets a Start button").toMatch(/isEvent\s*\(|kind\s*[!=]==?\s*["']event["']/);
  });

  it("App's showRadarList: 'and N more' counts work only, never events (source shape)", () => {
    const src = code(APP());
    const body = slice(src, "const showRadarList = (", "const askRadar = (", "showRadarList");
    const m = body.match(/\bmore:\s*([^,}]+)/);
    expect(m, "guard: the card's 'more' is found").not.toBeNull();
    expect(says(m![1], body, /\bisEvent\s*\(/), `"and N more" counts calendar events: more: ${m![1].trim()}`).toBe(true);
  });

  it("an events-only week: the voice says nothing is due; the card then doesn't title it 'Due this week' (pure + source shape)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [{ ...feedItem("Guest founder visit", "Entrepreneurship and New Ventures 020 (Founderson)", now + 6 * DAY - HOUR), kind: "event" }], now, { via: "feed", covers: FEED_ALL });
    expect(R.listDue(r, now + 1000, 7).map((x) => x.kind), "guard: the card's list is the one event").toEqual(["event"]);
    const line = R.dueLine(r, now + 1000, 7);
    if (/nothing due|caught up/i.test(line) && !/guest founder visit/i.test(line)) {
      const body = slice(code(APP()), "const showRadarList = (", "const askRadar = (", "showRadarList");
      const m = body.match(/\btitle:\s*([^}]+)\}\s*\)/);
      expect(m, "guard: the card's title is found").not.toBeNull();
      expect(says(m![1], body, /\bisEvent\s*\(/), `the voice says "${line}" while the card shows the event under "Due this week": title: ${m![1].trim()}`).toBe(true);
    }
  });
});

// =====================================================================================================
describe("SO: signed out of D2L with a portal: alerts are paused, and Milo says so once", () => {
  it("the checkup's words for a lost D2L sign-in say the warnings are paused until D2L is signed in again", async () => {
    vi.resetModules();
    const { checklist, checkupLine } = await import("../src/main/checkup");
    const probe = {
      devKey: false,
      signedIn: true,
      aiServer: true,
      portal: "d2l.tcu.edu",
      d2l: { ok: false, signin: true },
      google: { ready: true, connected: true, works: true, reconnect: false },
      chrome: { running: true, extension: true },
      perms: { screen: true, hands: true, mic: true },
    };
    const line = checkupLine(checklist(probe), []);
    expect(line, "guard: the checkup says the D2L sign-in ran out").toMatch(/D2L/);
    expect(line, `the checkup never says deadline warnings stop while D2L is signed out ("${line}")`).toMatch(/\b(warn\w*|alerts?|deadlines?|reminders?)\b/i);
    expect(line).toMatch(/\b(paused|stopped|off|until)\b/i);
    expect(checkupLine(checklist(probe), ["d2l"]), "guard: said once per sign-in loss").toBe("");
  });
});

// =====================================================================================================
describe("PE: a class whose feed has only plain events", () => {
  async function colloquium() {
    const seed = copy(springSeed);
    for (const c of seed.courses) c.events = [];
    const hcol: SeedCourse = {
      ou: 220107,
      name: "Honors Colloquium 010 (Speaker)",
      code: "HCOL20003-010",
      professor: "Dr. Pat Speaker",
      kind: "current",
      start: { day: -40 },
      end: { day: 75 },
      description: "A weekly talk series (a made-up class).",
      modules: [],
      assignments: [],
      quizzes: [],
      forums: [],
      announcements: [],
      grades: null,
      events: [
        { id: 22081, title: "Guest Speaker: Dean of Business", at: { day: 2, at: "16:00" } },
        { id: 22082, title: "Office Hours", at: { day: 3, at: "14:00" } },
      ],
    };
    seed.courses.push(hcol);
    const b = await boot(seed);
    return { b, text: await b.feedText() };
  }
  const isHcol = (x: { course: string }) => /honors colloquium/i.test(x.course);

  it("parseIcs: its talk and office hours are events", async () => {
    const { b, text } = await colloquium();
    const xs = b.S.parseIcs(text, b.now).filter(isHcol);
    expect(xs.map((x) => x.title).sort(), "guard: the feed lists both").toEqual(["Guest Speaker: Dean of Business", "Office Hours"]);
    expect(xs.filter((x) => x.kind !== "event").map((x) => `${x.title}: ${x.kind}`), "a talk and office hours read as homework").toEqual([]);
  }, 90000);

  it("with a portal: never 'couldn't check' for them, scan after scan; the count is D2L's", async () => {
    const { b, text } = await colloquium();
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const base = b.R.dueLine(r, t0 + 500, 7);
    for (const [k, at] of [t0 + 1000, t0 + HOUR, t0 + HOUR + 1000].entries()) {
      vi.setSystemTime(at);
      r = k === 1 ? scan(b.R, r, read, at) : b.R.mergeScan(r, b.S.parseIcs(text, at), at, { via: "feed", covers: FEED_ALL });
      const line = b.R.dueLine(r, at + 500, 7);
      expect(line, `scan ${k + 1}: "couldn't check" for a class with no work`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `scan ${k + 1}: "${line}" vs D2L's "${base}"`).toBe(countOf(base));
      expect(alertsWithPortal(b.R, r, at + 500).filter((a) => isHcol(a.item)).map((a) => a.item.title)).toEqual([]);
    }
  }, 90000);

  it("feed only: never counted or alerted as homework", async () => {
    const { b, text } = await colloquium();
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(text, b.now), b.now, { via: "feed", covers: FEED_ALL });
    const t = b.now + 1000;
    const work = b.R.listDue(r, t, 7).filter((x) => !b.R.isEvent(x));
    expect(work.filter(isHcol).map((x) => x.title), "the colloquium's events are listed as work").toEqual([]);
    expect(countOf(b.R.dueLine(r, t, 7))).toBe(work.length);
    expect(b.R.pendingAlerts(r, t).filter((a) => isHcol(a.item)).map((a) => a.item.title), "the colloquium's events are alerted as homework").toEqual([]);
  }, 90000);
});

// =====================================================================================================
describe("N1: the background re-read of unsure items backs off", () => {
  it("stale() can't start a D2L read every 10 min forever: it backs off (e.g. 30 min after 3 unsure re-reads) (source shape)", () => {
    const src = code(APP());
    const effect = slice(src, "const stale = ", "return () => {", "the background scan effect");
    expect(effect, "guard: unsure items count as stale (round 7 S4)").toMatch(/unsure/);
    expect(effect, `the unsure re-read has no back-off: ${effect.slice(0, effect.indexOf(";") + 1).replace(/\s+/g, " ").trim()}`).toMatch(/30\s*\*\s*60e3|1800e3|30\s*\*\s*60_?000|1_?800_?000|backoff|backOff|tries|reReads?|rereads?|attempts?/i);
  });
});
