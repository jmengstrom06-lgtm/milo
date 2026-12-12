// W3 (deadlines), round 5: the reviewer's findings on PR #177 at d2e0e1c, each as a behavior test against the spring
// fake D2L (evals/fakeD2L/seedSpring.ts) through Milo's real code: classData.dueRead (what the radar, the brief, the
// first run and "what's due" get from main), d2l.ts (page fetches), radar.ts (the voice list, radarAsk, askOutcome,
// the card badges, alerts), firstRunCore.weekOf. App.tsx has no renderer harness in this repo (it is one React
// component, and vitest runs in plain Node), so App's wiring is pinned by reading its source, as in round 4.
//
// The principle: a wrong answer is worse than a slow one. Milo never states a count, "Nothing due" or "all caught up"
// while any item in range has unknown status.
//
// B1  Quick answer while items are pending. 300 ms per GET, Homework 6 turned in, a cold voice ask: main answers by
//     ~2.7 s with ~21 items still pending. Today App speaks listLine(..., pending): "Nothing due this week so far.
//     I'm still checking 21 more." (at 200 ms: "4 things this week", the truth is 12), and the full list that lands
//     ~4.8 s ("12 things this week ... Also past due: Homework 3") is never spoken.
//     Contract: with pending > 0 Milo speaks no count and no "Nothing due": askOutcome({ ok: true, pending > 0 }) is
//     "slow" (or "pending"), so the ask takes the slow path and says SLOW_LINE; when "milo:d2l-due-later" lands while
//     the same ask is live, the full list line is spoken once (ask.landed), inside the radarAsk clock (by 14 s); a
//     later that lands after the ask ended, or after another turn, is never spoken. Pinned in Chicago, Los Angeles
//     and Tokyo.
// B1b Re-ask before later lands. Within DONE_TRUSTED_MS of a scan with unsure items App answers from the radar:
//     "Nothing due this week. You're all caught up." lastList() and the sign-in fallback build the same line, and
//     `unsure` is saved with the radar, so a lost later carries it across a restart.
//     Contract: radar.ts dueLine(r, now, days) is the one spoken line for the radar's list: unsure items in range
//     count as pending (no count, never "all caught up", "I'm still checking N more"), also after a restart. App's
//     list lines all go through it (or listLine with a pending count), and a radar with unsure items in range is not
//     "fresh" (askRadar asks D2L).
// B2  A brief that joins a running quick read gets the quick answer (pending 21, turned-in HW6 listed, "Homework 3,
//     I couldn't check"). Contract: a dueRead with no deadline that joins a running read waits for the full result
//     (x.full ?? x.result): never pending items. The first run's weekOf gets the same.
// S1  Double reads: a second quick ask while the first one's status reads are in flight makes no status GET whose
//     path is already in flight, and the renderer gets one "later".
// S2  later and alerts: the later handler never calls checkAlerts ("Heads up" during another turn); it ingests and
//     refreshes, and speaks only through the live ask.
// S3  NEW badge: radar.ts cardBadges(r, x, now) is the card's badges (App uses it); no NEW for an item that only
//     entered the 60-day window (the same rule as the alert).
// S4  Missing aborts: calendarFeedUrl and fileBase64 end on a stalled page fetch (PAGE_FETCH_ABORT_MS).
// Nit A radar saved before `covered` existed gives no false "New in D2L" on its first scan after the upgrade.
//
// The clock is pinned (Date only; timers are real, except the radarAsk tests, which fake every timer). The D2L page
// is played without Electron (FakeWin runs the JavaScript Milo sends against the fake), as in round 4; every D2L data
// request passes through `net`, which can slow or stall it and notes a status GET made while the same one is in flight.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

const ZONES = ["America/Chicago", "America/Los_Angeles", "Asia/Tokyo"] as const;
const HOME_TZ = "America/Chicago";

// ---------- the network between Milo and D2L, scriptable ----------
type Rule = { test: (path: string, via: "milo" | "chrome") => boolean; status?: number; type?: string; body?: string; stall?: boolean };
type Delay = { test: (path: string) => boolean; ms: number };
const net = vi.hoisted(() => ({
  cookie: "",
  base: "",
  rules: [] as Rule[],
  delays: [] as Delay[],
  delayMs: 0,
  inflight: 0,
  maxInflight: 0,
  pageStall: false,
  /** status GETs (dropbox, quiz attempts, discussions) in flight right now, by path */
  open: {} as Record<string, number>,
  /** a status GET made while the same path's GET was still in flight */
  dupes: [] as string[],
  /** bumped on every reset: a request left over from an earlier test never counts in this one */
  gen: 0,
  log: [] as { path: string; via: "milo" | "chrome" }[],
  stalls: [] as (() => void)[],
  chrome: { connected: false, calls: [] as string[] },
}));
/** The turn-in status reads (classData readCourseStatus): dropbox folders and "my submissions", quiz attempts,
 *  discussion forums, topics and posts. */
const STATUS_GET = /\/dropbox\/folders\/|\/quizzes\/\d+\/attempts\/?$|\/discussions\/forums\//;
const aborted = () => Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
/** One D2L data request, as either sign-in would make it: rules first (fail / stall), else the fake answers. A stall
 *  ends when the test releases it (a 504) or when the request is aborted through its signal. */
async function through(url: URL, via: "milo" | "chrome", init: RequestInit = {}): Promise<Response> {
  const api = url.pathname.startsWith("/d2l/api/");
  const key = url.pathname + url.search;
  const gen = net.gen;
  const status = api && STATUS_GET.test(url.pathname) && !!net.base && url.host === new URL(net.base).host;
  if (api) {
    net.log.push({ path: key, via });
    net.inflight++;
    net.maxInflight = Math.max(net.maxInflight, net.inflight);
  }
  if (status) {
    if ((net.open[key] ?? 0) > 0) net.dupes.push(key);
    net.open[key] = (net.open[key] ?? 0) + 1;
  }
  try {
    const extra = api ? net.delays.filter((d) => d.test(url.pathname)).reduce((n, d) => n + d.ms, 0) : 0;
    const wait = (api ? net.delayMs : 0) + extra;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const rule = net.rules.find((r) => r.test(url.pathname, via));
    if (rule?.stall) {
      await new Promise<void>((ok, no) => {
        net.stalls.push(ok);
        const sig = init.signal;
        if (sig) {
          if (sig.aborted) no(aborted());
          sig.addEventListener("abort", () => no(aborted()), { once: true });
        }
      });
      return new Response("gone", { status: 504, headers: { "content-type": "text/plain" } });
    }
    if (rule) return new Response(rule.body ?? "boom", { status: rule.status ?? 500, headers: { "content-type": rule.type ?? "text/plain" } });
    const headers = new Headers(init.headers);
    if (net.cookie) headers.set("cookie", net.cookie);
    return await fetch(url, { method: init.method, body: init.body, headers, redirect: "follow" });
  } finally {
    if (api) net.inflight--;
    if (status && gen === net.gen) net.open[key]--;
  }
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
      // the page never finishes loading (D2L or the school's sign-in is stuck): the window stays on no page at all
      if (net.pageStall) return new Promise<void>((r) => net.stalls.push(r));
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
const HW6_ID = 52012;
const QUIZ5 = "Quiz 5: Inventory"; // ACCT quiz 72011, due Tuesday 11:59 PM, one attempt allowed
const QUIZ5_ID = 72011;
const QUIZ3 = "Quiz 3: Databases"; // BIS quiz 72031, due Sunday 11:59 PM, two attempts allowed
const QUIZ3_ID = 72031;
const GMP = "Group Marketing Plan"; // MARK, due day 60 at 11:59 PM: just outside a Monday-noon read's 60 days
const ME = springSeed.user.id;
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CALENDAR = /\/calendar\/events\/myEvents\/?$/;
const WHOAMI = /\/users\/whoami\/?$/;
const WHOAMI_PATH = "/d2l/api/lp/1.64/users/whoami";
const fail = (re: RegExp, status = 500, extra: Partial<Rule> = {}): Rule => ({ test: (p) => re.test(p), status, ...extra });

const open: FakeD2L[] = [];
function resetNet() {
  net.rules = [];
  net.delays = [];
  net.delayMs = 0;
  net.inflight = 0;
  net.maxInflight = 0;
  net.pageStall = false;
  net.open = {};
  net.dupes = [];
  net.gen++;
  net.log = [];
  net.chrome.connected = false;
  net.chrome.calls = [];
}
afterEach(() => {
  for (const r of net.stalls.splice(0)) r();
  resetNet();
  while (open.length) open.pop()!.close();
  vi.useRealTimers();
});

/** Milo's main process and renderer code, freshly loaded (nothing cached in memory). */
async function loadMilo() {
  const D = await import("../src/main/d2l");
  const CD = await import("../src/main/classData");
  const R = await import("../src/renderer/radar");
  const states: string[] = [];
  D.onD2lState((s) => states.push(s));
  return { D, CD, R, states };
}
/** A fresh Milo (nothing cached, empty radar) talking to a fresh fake D2L at `now`. */
async function boot(seed: FakeD2LSeed = springSeed, now: Date = MON_NOON) {
  vi.resetModules();
  resetNet();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(now);
  const d2l: FakeD2L = await startFakeD2L({ seed, now });
  open.push(d2l);
  net.base = d2l.url;
  net.cookie = await fakeLogin(d2l.url, "jordan.example");
  return { d2l, portal: `${d2l.url}/d2l/home`, now: now.getTime(), ...(await loadMilo()) };
}
type Mods = Awaited<ReturnType<typeof loadMilo>>;
type Read = Awaited<ReturnType<Mods["CD"]["dueRead"]>>;
type RadarT = ReturnType<Mods["R"]["emptyRadar"]>;
type Opts = Parameters<Mods["CD"]["dueRead"]>[2];
const scan = (R: Mods["R"], r: RadarT, read: Read, at: number) => R.mergeScan(r, read.items, at, { via: "d2l", covers: read.covers });
/** Settle a promise, or say it hung after `ms`. */
async function settle<T>(p: Promise<T>, ms: number) {
  const t0 = performance.now();
  return Promise.race([
    p.then(
      (v) => ({ how: "ok" as const, v, msg: "", ms: performance.now() - t0 }),
      (e: Error) => ({ how: "err" as const, v: null, msg: String(e?.message ?? e), ms: performance.now() - t0 })
    ),
    sleep(ms).then(() => ({ how: "hung" as const, v: null, msg: "", ms })),
  ]);
}
/** Signed in and known good (state 'ok'), Milo's page open, past Chrome's first wait (no extension here). */
async function signedIn() {
  const b = await boot();
  await b.D.d2lGet(b.portal, WHOAMI_PATH);
  expect(b.D.currentD2lState(), "guard: signed in").toBe("ok");
  await sleep(5500);
  return b;
}

afterEach(() => {
  process.env.TZ = HOME_TZ;
});

// ---------- what a line may never say while status is unknown ----------
const HW3 = "Homework 3: Adjusting Entries"; // ACCT, 6 days late, not turned in
const COUNT = /\b(\d+ things|one thing)\b/i;
/** No count, no "Nothing due", no "all caught up". */
function noClaim(line: string, why: string) {
  expect(line, `${why}: states a count while items are pending`).not.toMatch(COUNT);
  expect(line, `${why}: says "Nothing due" while items are pending`).not.toMatch(/nothing due/i);
  expect(line, `${why}: says "all caught up" while items are pending`).not.toMatch(/caught up/i);
}
type R5 = Mods["R"] & {
  dueLine?: (r: RadarT, now: number, days: number) => string;
  cardBadges?: (r: RadarT, x: RadarT["items"][number], now: number) => string[];
};
/** The line App says for the radar's list: the contract's dueLine once it exists, else what App builds today
 *  (showRadarList, lastList, the sign-in fallback: listLine with no pending count). */
const radarLine = (R: Mods["R"], r: RadarT, now: number, days: number) =>
  (R as R5).dueLine ? (R as R5).dueLine!(r, now, days) : R.listLine(R.listDue(r, now, days), days, now, days <= 7 ? R.pastDue(r, now) : []);
/** What App's speakList says for a quick answer today: listLine with main's pending count. */
const quickLine = (R: Mods["R"], r: RadarT, now: number, pending: number) => R.listLine(R.listDue(r, now, 7), 7, now, R.pastDue(r, now), pending);

// ---------- radar items made by hand, in whatever zone the Mac is in ----------
const DAY = 86400e3;
const pad = (n: number) => String(n).padStart(2, "0");
/** ms -> "2027-02-23T09:00" in the Mac's zone (what main's items carry). */
const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const item = (title: string, course: string, due: number) => ({ title, course, due: "", due_iso: iso(due), checked: true, done: false });
const d2lCovers = (now: number) => ({ from: now - DAY, to: now + 60 * DAY });
const ref = (x: { title: string; course: string; due_iso?: string }) => ({ title: x.title, course: x.course, due_iso: x.due_iso });

// ---------- radarAsk with every timer faked (as in rounds 3 and 4). Times are from the ask's start. ----------
type AskOut = { say: (line: string) => void; thinking: (on: boolean) => void; lastList: () => string | null };
type AskHandle = { slow(): void; landed(line: string | null): void; moved(): void; progress(): void };
type Outcome = "list" | "slow" | "failed" | "signin" | "pending";
type AskOutcome = (r: { ok: boolean; signin?: boolean; timeout?: boolean; text?: string; pending?: number }) => Outcome;
type RadarMod = Mods["R"] & { radarAsk: (out: AskOut) => AskHandle; askOutcome: AskOutcome; SLOW_LINE: string; ASK_END_MS: number; CHECKING_LINE: string };

async function rig(tz: string, last: (R: RadarMod) => string | null) {
  process.env.TZ = tz;
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(MON_NOON);
  const R = (await import("../src/renderer/radar")) as unknown as RadarMod;
  const t0 = Date.now();
  const said: { t: number; line: string }[] = [];
  const think: { t: number; on: boolean }[] = [];
  const h = R.radarAsk({ say: (line) => said.push({ t: Date.now() - t0, line }), thinking: (on) => think.push({ t: Date.now() - t0, on }), lastList: () => last(R) });
  const at = async (ms: number) => vi.advanceTimersByTimeAsync(Math.max(0, ms - (Date.now() - t0)));
  const notThinking = () => think.length === 0 || think[think.length - 1].on === false;
  return { R, h, said, at, notThinking, t0 };
}
/** What App does with main's answer for a spoken ask, by askOutcome (a "pending" outcome waits like "slow"). */
function apply(k: Awaited<ReturnType<typeof rig>>, o: Outcome, line: string) {
  if (o === "list") k.h.landed(line);
  else if (o === "slow" || o === "pending") k.h.slow();
  else if (o === "failed") k.h.landed(null);
}
/** A quick read's radar (the three items this week still being checked) and the full one, at MON_NOON in this zone. */
function week3(R: Mods["R"]) {
  const now = MON_NOON.getTime();
  const xs = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Homework: Analysis and Sources", "ENGL", now + 21 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
  const quick = R.mergeScan(R.emptyRadar(), xs.map((x) => ({ ...x, checked: false, done: undefined })), now, { via: "d2l", covers: { ...d2lCovers(now), checking: xs.map(ref) } });
  const full = R.mergeScan(quick, xs, now + 2000, { via: "d2l", covers: d2lCovers(now + 2000) });
  return { now, quick, full };
}

const APP = () => readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
/** App's source with comments taken out (a comment never counts as wiring). */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
/** The arguments of each call `name(` in the source (top-level commas only). */
function callArgs(src: string, name: string): string[][] {
  const out: string[][] = [];
  const re = new RegExp(`(?<![\\w.])${name}\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0;
    let cur = "";
    const args: string[] = [];
    for (let i = m.index + m[0].length; i < src.length; i++) {
      const ch = src[i];
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      if (ch === ")" || ch === "]" || ch === "}") {
        if (depth === 0) {
          if (cur.trim()) args.push(cur.trim());
          break;
        }
        depth--;
      }
      if (ch === "," && depth === 0) {
        args.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(args);
  }
  return out;
}

// =====================================================================================================
/** A cold voice ask (deadline 3 s, with `later`) on a D2L that takes `ms` per GET; Homework 6 turned in Sunday. */
async function quickAsk(ms: number, tz: string) {
  process.env.TZ = tz;
  const seed = copy(springSeed);
  course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
  const b = await boot(seed);
  net.delayMs = ms;
  const t0 = performance.now();
  const late: { r: Read; ms: number }[] = [];
  const opts = { progress: () => {}, deadlineMs: 3000, later: (r: Read) => late.push({ r, ms: performance.now() - t0 }) } as unknown as Opts;
  const read = await b.CD.dueRead(b.portal, b.now, opts);
  return { b, read, late, answered: performance.now() - t0 };
}
async function waitFor(ok: () => boolean, ms = 20000) {
  const t0 = performance.now();
  while (!ok() && performance.now() - t0 < ms) await sleep(100);
}

describe("B1: a quick answer while items are pending (fake D2L, main + radar)", () => {
  for (const tz of ZONES)
    for (const ms of [300, 200])
      it(`${tz}, ${ms} ms per GET: the quick answer (pending > 0) is not spoken as a list: askOutcome waits, and no line states a count or 'Nothing due'`, async () => {
        const { b, read, answered } = await quickAsk(ms, tz);
        expect(answered, "guard: main answers by the 3 s bar").toBeLessThan(3500);
        expect(read.pending, "guard: status reads are still going at the quick cutoff").toBeGreaterThan(0);
        const r = scan(b.R, b.R.emptyRadar(), read, b.now);
        const today = quickLine(b.R, r, b.now, read.pending);
        const how = (b.R as unknown as RadarMod).askOutcome({ ok: true, pending: read.pending });
        expect(["slow", "pending"], `askOutcome({ ok: true, pending: ${read.pending} }) is "${how}": App speaks the quick list at once ("${today}")`).toContain(how);
        noClaim(today, `listLine(..., pending ${read.pending}) = "${today}"`);
      }, 60000);

  for (const tz of ZONES)
    it(`${tz}, 300 ms: the full list lands (later) inside the radarAsk clock, with the truth: HW6 not due, Homework 3 past due`, async () => {
      const { b, read, late } = await quickAsk(300, tz);
      expect(read.pending, "guard: pending at the quick cutoff").toBeGreaterThan(0);
      let r = scan(b.R, b.R.emptyRadar(), read, b.now);
      await waitFor(() => late.length > 0);
      expect(late.length, "later(full) is called once").toBe(1);
      expect(late[0].ms, "the full list lands before the ask's clock ends (ASK_END_MS)").toBeLessThan((b.R as unknown as RadarMod).ASK_END_MS);
      const full = late[0].r;
      expect(full.pending, "nothing left to check").toBe(0);
      const t1 = Date.now();
      r = scan(b.R, r, full, t1);
      const week = b.R.listDue(r, t1, 7);
      expect(titles(week), "HW6 turned in: not due").not.toContain(HW6);
      if (tz === HOME_TZ) {
        expect(week.length, "the truth: 12 things this week").toBe(12);
        for (const t of [...springTruth.dueThisWeek, ...springTruth.testsThisWeek].filter((x) => x !== HW6)) expect(titles(week)).toContain(t);
      }
      const line = radarLine(b.R, r, t1, 7);
      expect(line, "the full line counts the whole week").toMatch(new RegExp(`^${week.length} things this week`));
      expect(line, "Homework 3: past due, not turned in").toMatch(new RegExp(`Also past due: ${HW3}`));
      expect(line).not.toMatch(/couldn'?t check|still checking/i);
    }, 60000);

  for (const tz of ZONES)
    it(`${tz}, 300 ms: a re-ask a minute later, before later lands (App's fresh shortcut and lastList): never 'all caught up' or a count`, async () => {
      const { b, read } = await quickAsk(300, tz);
      expect(read.pending, "guard: pending at the quick cutoff").toBeGreaterThan(0);
      const r = scan(b.R, b.R.emptyRadar(), read, b.now);
      const t1 = b.now + 60e3;
      const line = radarLine(b.R, r, t1, 7);
      noClaim(line, `the radar's line a minute later ("${line}")`);
      expect(line, "the unsure items are counted as pending").toMatch(/still checking \d+ more/i);
    }, 60000);
});

// =====================================================================================================
describe("B1: the spoken ask with pending items (radarAsk + askOutcome, every timer faked)", () => {
  for (const tz of ZONES) {
    it(`${tz}: ok with 21 pending at 2.67 s, later at 4.8 s: 'Checking D2L.', the slow line, then the full list once; nothing else`, async () => {
      let lines: ReturnType<typeof week3> | null = null;
      const k = await rig(tz, (R) => radarLine(R, lines!.quick, Date.now(), 7));
      lines = week3(k.R);
      const quick = quickLine(k.R, lines.quick, lines.now, 21);
      const full = radarLine(k.R, lines.full, lines.now + 4800, 7);
      expect(full, "guard: the full line is a list").toMatch(/^3 things this week/);
      await k.at(700);
      k.h.progress();
      await k.at(2670);
      apply(k, k.R.askOutcome({ ok: true, pending: 21 }), quick);
      await k.at(4800);
      k.h.landed(full); // App's later handler, the ask still live
      await k.at(30000);
      for (const s of k.said.filter((x) => x.line !== full)) noClaim(s.line, `said at ${s.t} ms: "${s.line}"`);
      expect(k.said.map((s) => s.line), "the slow line, then the full list once").toEqual([k.R.CHECKING_LINE, k.R.SLOW_LINE, full]);
      expect(k.said[2].t, "inside the clock").toBeLessThanOrEqual(k.R.ASK_END_MS);
      expect(k.notThinking(), "not left thinking").toBe(true);
    });

    it(`${tz}: ok with 21 pending at 2.67 s, later only at 15 s (the ask ended at 14 s): no count, no 'Nothing due' at any time; nothing said at 15 s`, async () => {
      let lines: ReturnType<typeof week3> | null = null;
      const k = await rig(tz, (R) => radarLine(R, lines!.quick, Date.now(), 7));
      lines = week3(k.R);
      const quick = quickLine(k.R, lines.quick, lines.now, 21);
      const full = radarLine(k.R, lines.full, lines.now + 15000, 7);
      await k.at(2670);
      apply(k, k.R.askOutcome({ ok: true, pending: 21 }), quick);
      await k.at(14000);
      const n = k.said.length;
      for (const s of k.said) noClaim(s.line, `said at ${s.t} ms: "${s.line}"`);
      expect(k.said.length, "the ask ends by 14 s with a line").toBeGreaterThanOrEqual(1);
      await k.at(15000);
      k.h.landed(full); // App only hands it to a live ask; a radarAsk that is over says nothing
      await k.at(30000);
      expect(k.said.slice(n), "nothing after the ask ended").toEqual([]);
      expect(k.notThinking()).toBe(true);
    });

    it(`${tz}: ok with 21 pending at 2.67 s, another turn at 3.5 s, later at 4.8 s: no count before, nothing after the turn`, async () => {
      let lines: ReturnType<typeof week3> | null = null;
      const k = await rig(tz, (R) => radarLine(R, lines!.quick, Date.now(), 7));
      lines = week3(k.R);
      const quick = quickLine(k.R, lines.quick, lines.now, 21);
      const full = radarLine(k.R, lines.full, lines.now + 4800, 7);
      await k.at(2670);
      apply(k, k.R.askOutcome({ ok: true, pending: 21 }), quick);
      await k.at(3500);
      for (const s of k.said) noClaim(s.line, `said at ${s.t} ms: "${s.line}"`);
      const n = k.said.length;
      k.h.moved();
      await k.at(4800);
      k.h.landed(full);
      await k.at(30000);
      expect(k.said.slice(n)).toEqual([]);
      expect(k.notThinking()).toBe(true);
    });
  }

  it("guard: askOutcome({ ok: true, pending: 0 }) is still 'list'", async () => {
    const k = await rig(HOME_TZ, () => null);
    expect(k.R.askOutcome({ ok: true, pending: 0 })).toBe("list");
    expect(k.R.askOutcome({ ok: true })).toBe("list");
  });

  it("wiring: scanRadar decides a quick answer by askOutcome before the ok branch speaks it", () => {
    const src = code(APP());
    const from = src.indexOf("const scanRadar = (");
    const body = src.slice(from, src.indexOf("const connectFeed", from));
    const ao = body.indexOf("askOutcome(");
    const ok = body.indexOf("after(true");
    expect(ao, "guard: scanRadar maps main's answer through askOutcome").toBeGreaterThan(0);
    expect(ok, "guard: scanRadar's ok branch is found after it").toBeGreaterThan(ao);
    expect(body.slice(ao, ok), "the ok branch (after(true, ...)) is reached only for askOutcome's 'list' (pending > 0 takes the slow path)").toMatch(/["'](list|slow|pending)["']/);
  });

  it("wiring: the later handler speaks only through the live ask, never checkAlerts", () => {
    const src = code(APP());
    const from = src.indexOf("dueLaterRef.current = ");
    expect(from, "guard: App's milo:d2l-due-later handler is found").toBeGreaterThan(0);
    const body = src.slice(from, src.indexOf("useEffect(", from));
    expect(body, "later never calls checkAlerts ('Heads up' during another turn)").not.toMatch(/checkAlerts\(/);
    expect(body, "later never says anything itself").not.toMatch(/\bsay\(/);
    expect(body, "later hands the full list to the live ask (radarAskRef / landed / the waiting ask)").toMatch(/radarAsk|landed\(|speakList|wait|\bask/i);
  });
});

// =====================================================================================================
describe("B1b: unsure items are never 'all caught up' (radar.ts dueLine)", () => {
  for (const tz of ZONES) {
    it(`${tz}: three items this week still unsure (a lost later): no count, no 'Nothing due', 'still checking 3 more'; also after a restart`, async () => {
      process.env.TZ = tz;
      vi.resetModules();
      const R = await import("../src/renderer/radar");
      const { now, quick } = week3(R);
      expect(R.shown(quick.items), "guard: nothing is sure").toHaveLength(0);
      const t = now + 60e3;
      const line = radarLine(R, quick, t, 7);
      noClaim(line, `the radar's line a minute later ("${line}")`);
      expect(line).toMatch(/still checking 3 more/i);
      // Milo restarts: the radar comes back from localStorage (App: JSON, then dedupe)
      const saved = JSON.parse(JSON.stringify(quick)) as RadarT;
      const back = { ...saved, items: R.dedupe(saved.items) };
      const t2 = now + 2 * 3600e3;
      const line2 = radarLine(R, back, t2, 7);
      noClaim(line2, `after a restart ("${line2}")`);
      expect(line2).toMatch(/still checking \d+ more/i);
    });

    it(`${tz}: two known, two unsure this week: no '2 things' (the count would be wrong), 'still checking 2 more'`, async () => {
      process.env.TZ = tz;
      vi.resetModules();
      const R = await import("../src/renderer/radar");
      const now = MON_NOON.getTime();
      const known = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
      const unsure = [item("Homework: Analysis and Sources", "ENGL", now + 21 * 3600e3), item("Essay 3: Researched Argument", "ENGL", now + 4 * DAY)];
      const r = R.mergeScan(R.emptyRadar(), [...known, ...unsure.map((x) => ({ ...x, checked: false, done: undefined }))], now, { via: "d2l", covers: { ...d2lCovers(now), checking: unsure.map(ref) } });
      const line = radarLine(R, r, now + 60e3, 7);
      noClaim(line, `"${line}"`);
      expect(line).toMatch(/still checking 2 more/i);
    });

    it(`${tz}: guard: an unsure item outside the window leaves the plain line; nothing in range at all is 'all caught up'`, async () => {
      process.env.TZ = tz;
      vi.resetModules();
      const R = await import("../src/renderer/radar");
      const now = MON_NOON.getTime();
      const known = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
      const far = item("Group Marketing Plan", "MARK", now + 30 * DAY);
      const r = R.mergeScan(R.emptyRadar(), [...known, { ...far, checked: false, done: undefined }], now, { via: "d2l", covers: { ...d2lCovers(now), checking: [ref(far)] } });
      expect(radarLine(R, r, now + 60e3, 7)).toMatch(/^2 things this week/);
      const r2 = R.mergeScan(R.emptyRadar(), [item("Final Paper", "ENGL", now + 30 * DAY)], now, { via: "d2l", covers: d2lCovers(now) });
      expect(radarLine(R, r2, now + 60e3, 7)).toMatch(/Nothing due this week\. You're all caught up\./);
    });
  }

  it("wiring: every list line App builds counts the unsure items (dueLine, or listLine with a pending count)", () => {
    const src = code(APP());
    const short = callArgs(src, "listLine").filter((a) => a.length < 5);
    expect(short.map((a) => `listLine(${a.join(", ")})`), "listLine calls with no pending count (showRadarList, lastList, the sign-in fallback)").toEqual([]);
  });

  it("wiring: askRadar's 'fresh' shortcut is not taken while the radar has unsure items in range", () => {
    const src = code(APP());
    const from = src.indexOf("const askRadar = (days: number) =>");
    expect(from, "guard: askRadar is found").toBeGreaterThan(0);
    const gate = src.slice(from, src.indexOf("return showRadarList(days)", from));
    expect(gate, "the fresh check also looks at unsure / pending items").toMatch(/unsure|pending/i);
  });
});

// =====================================================================================================
describe("B2: a read with no deadline that joins a running quick read waits for the full result", () => {
  /** A cold quick ask at 300 ms per GET, Homework 6 turned in; the joiner starts 0.5 s in. */
  async function joined(opts: Opts | undefined) {
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
    const b = await boot(seed);
    net.delayMs = 300;
    const quick = b.CD.dueRead(b.portal, b.now, { progress: () => {}, deadlineMs: 3000, later: () => {} } as unknown as Opts);
    await sleep(500);
    const join = settle(b.CD.dueRead(b.portal, b.now, opts), 30000);
    const q = await quick;
    expect(q.pending, "guard: the quick read answered with items pending").toBeGreaterThan(0);
    const j = await join;
    expect(j.how, `the joiner ends (${j.msg})`).toBe("ok");
    return { b, j: j.v! };
  }
  const whole = (j: Read, who: string) => {
    expect(j.pending, `${who}: never pending items`).toBe(0);
    expect(j.covers.checking ?? [], `${who}: nothing still being checked`).toEqual([]);
    expect(titles(j.items), `${who}: HW6 is turned in`).not.toContain(HW6);
    const hw3 = j.items.find((x) => x.title === HW3);
    expect(hw3, `${who}: Homework 3 (past due) listed`).toBeTruthy();
    expect(hw3!.checked, `${who}: Homework 3's status known`).toBe(true);
  };

  it("the morning brief (ask) at 0.5 s: the full list: 12 things this week, Homework 3 not turned in, HW6 not listed", async () => {
    const { b, j } = await joined({ ask: true } as Opts);
    whole(j, "the brief");
    const brief = b.R.morningBrief(j.items, b.now);
    expect(titles(brief.week)).not.toContain(HW6);
    expect(brief.spoken, "the brief's line").toMatch(/^12 things this week/);
    expect(brief.spoken).toMatch(new RegExp(`Also past due: ${HW3}, not turned in yet`));
    expect(brief.spoken).not.toMatch(/couldn'?t check/i);
  }, 60000);

  it("the first run's read (no options) at 0.5 s: the full list; weekOf has no turned-in HW6", async () => {
    const { b, j } = await joined(undefined);
    whole(j, "the first run");
    const { weekOf } = await import("../src/renderer/firstRunCore");
    const week = weekOf(j.items, b.now);
    expect(titles(week)).not.toContain(HW6);
    expect(titles(week)).toContain("Homework: Analysis and Sources");
  }, 60000);
});

// =====================================================================================================
describe("S1: a second quick ask while status reads are in flight", () => {
  const statusInFlight = () => Object.values(net.open).some((n) => n > 0);
  async function twoAsks(second: boolean) {
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
    const b = await boot(seed);
    net.delayMs = 300;
    const late: Read[] = [];
    const opts = () => ({ progress: () => {}, deadlineMs: 3000, later: (r: Read) => late.push(r) }) as unknown as Opts;
    const a = await b.CD.dueRead(b.portal, b.now, opts());
    expect(a.pending, "guard: the first ask answered with items pending").toBeGreaterThan(0);
    expect(statusInFlight(), "guard: its status reads are still in flight").toBe(true);
    if (second) {
      const r2 = await settle(b.CD.dueRead(b.portal, Date.now(), opts()), 15000);
      expect(r2.how, `guard: the second ask answers (${r2.msg})`).toBe("ok");
    }
    await waitFor(() => late.length > 0 && !statusInFlight(), 25000);
    await sleep(3000);
    return { late };
  }

  it("no status GET is made while the same one is in flight, and the renderer gets one later", async () => {
    const { late } = await twoAsks(true);
    const dupes = [...new Set(net.dupes)];
    const all = net.log.filter((x) => STATUS_GET.test(x.path.split("?")[0])).length;
    expect(
      { duplicateStatusGets: net.dupes.length, laterEvents: late.length },
      `${all} status GETs in all; already in flight and made again: ${dupes.slice(0, 4).join(", ")}${dupes.length > 4 ? " ..." : ""}`
    ).toEqual({ duplicateStatusGets: 0, laterEvents: 1 });
  }, 90000);

  it("guard: one quick ask alone: no duplicate status GETs, one later", async () => {
    const { late } = await twoAsks(false);
    expect(net.dupes).toEqual([]);
    expect(late.length).toBe(1);
  }, 90000);
});

// =====================================================================================================
describe("S3: the card's NEW badge (radar.ts cardBadges)", () => {
  /** Monday noon's scan, then Tuesday 9 AM's: Group Marketing Plan (due day 60, 11:59 PM) only now in range. */
  async function twoScans(extra: (t1: number) => ReturnType<typeof item>[] = () => []) {
    vi.resetModules();
    const R = (await import("../src/renderer/radar")) as R5;
    const now = MON_NOON.getTime();
    const base = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
    const gmp = item(GMP, "MARK", new Date(2027, 3, 23, 23, 59).getTime()); // day 60 at 11:59 PM, Fort Worth
    let r = R.mergeScan(R.emptyRadar(), base, now, { via: "d2l", covers: d2lCovers(now) });
    const t1 = now + 21 * 3600e3;
    expect(R.parseDue(gmp.due_iso)! > now + 60 * DAY && R.parseDue(gmp.due_iso)! < t1 + 60 * DAY, "guard: outside Monday's range, inside Tuesday's").toBe(true);
    r = R.mergeScan(r, [...base, gmp, ...extra(t1)], t1, { via: "d2l", covers: d2lCovers(t1) });
    return { R, r, t1 };
  }
  const appToday = (r: RadarT, x: RadarT["items"][number], now: number) => (r.scans > 1 && now - x.firstSeen < 3 * DAY ? ["new"] : []);

  it("Group Marketing Plan only came into the 60-day window: no NEW badge (the same rule as the alert)", async () => {
    const { R, r, t1 } = await twoScans();
    const x = r.items.find((i) => i.title === GMP)!;
    expect(x, "guard: listed by Tuesday's scan").toBeTruthy();
    expect(R.pendingAlerts(r, t1).filter((a) => a.item.title === GMP).flatMap((a) => a.why), "guard: no 'new' alert (round 4)").not.toContain("new");
    expect(typeof R.cardBadges, `radar.ts must expose cardBadges(r, x, now) for App's card (App's rule today, scans > 1 && firstSeen < 3 days, gives [${appToday(r, x, t1)}])`).toBe("function");
    expect(R.cardBadges!(r, x, t1), "no NEW for an item that only entered the window").not.toContain("new");
  });

  it("guard: an assignment really added inside Monday's range gets NEW", async () => {
    const { R, r, t1 } = await twoScans((t) => [item("Homework 7: Payroll", "ACCT", t + 3 * DAY)]);
    const x = r.items.find((i) => i.title === "Homework 7: Payroll")!;
    expect(typeof R.cardBadges, "radar.ts must expose cardBadges(r, x, now)").toBe("function");
    expect(R.cardBadges!(r, x, t1)).toContain("new");
  });

  it("wiring: App's card badges come from cardBadges", () => {
    const src = code(APP());
    expect(src, "App uses radar.ts cardBadges for the card").toMatch(/cardBadges\(/);
    const i = src.indexOf("const badges = ");
    if (i >= 0) expect(src.slice(i, src.indexOf("};", i)), "App's badges() goes through cardBadges").toMatch(/cardBadges\(/);
  });
});

// =====================================================================================================
describe("S4: page fetches with no abort", () => {
  const SUBSCRIBE = /\/subscribe\/subscribeDialogLaunch/;
  it("calendarFeedUrl: the Subscribe page fetch on Milo's page stalls: it ends within PAGE_FETCH_ABORT_MS (null, or an error)", async () => {
    const b = await signedIn();
    const cap = b.D.PAGE_FETCH_ABORT_MS;
    net.rules = [{ test: (p, via) => via === "milo" && SUBSCRIBE.test(p), stall: true }];
    const r = await settle(b.D.calendarFeedUrl(b.portal), cap + 10000);
    expect(r.how, `calendarFeedUrl with a stalled page fetch (${r.how === "hung" ? `no answer in ${(cap + 10000) / 1000} s: never aborted` : r.msg})`).not.toBe("hung");
    expect(r.ms).toBeLessThanOrEqual(cap + 5000);
    if (r.how === "ok") expect(r.v).toBeNull();
  }, 90000);

  it("guard: calendarFeedUrl with no stall finds the feed link", async () => {
    const b = await signedIn();
    const url = await b.D.calendarFeedUrl(b.portal);
    expect(url).toMatch(/feed\.ics\?token=/);
  }, 60000);

  it("fileBase64: the file fetch on Milo's page stalls: it ends within PAGE_FETCH_ABORT_MS (null, or an error)", async () => {
    const b = await signedIn();
    const cap = b.D.PAGE_FETCH_ABORT_MS;
    const ou = course(springSeed, "ACCT").ou;
    const file = `${b.d2l.url}/d2l/api/le/1.100/${ou}/dropbox/folders/52013/attachments/520131`;
    net.rules = [{ test: (p, via) => via === "milo" && /\/attachments\/520131$/.test(p), stall: true }];
    const r = await settle(b.D.fileBase64(b.portal, file), cap + 10000);
    expect(r.how, `fileBase64 with a stalled page fetch (${r.how === "hung" ? `no answer in ${(cap + 10000) / 1000} s: never aborted` : r.msg})`).not.toBe("hung");
    expect(r.ms).toBeLessThanOrEqual(cap + 5000);
    if (r.how === "ok") expect(r.v).toBeNull();
  }, 90000);

  it("guard: fileBase64 with no stall downloads the file", async () => {
    const b = await signedIn();
    const ou = course(springSeed, "ACCT").ou;
    const b64 = await b.D.fileBase64(b.portal, `${b.d2l.url}/d2l/api/le/1.100/${ou}/dropbox/folders/52013/attachments/520131`);
    expect(typeof b64).toBe("string");
    expect((b64 ?? "").length).toBeGreaterThan(10);
  }, 60000);
});

// =====================================================================================================
describe("nit: a radar saved before `covered` existed", () => {
  it("its first scan after the upgrade: Group Marketing Plan (only now in range) is not 'New in D2L'", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const base = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
    const monday = R.mergeScan(R.emptyRadar(), base, now, { via: "d2l", covers: d2lCovers(now) });
    // what an older Milo saved: the same radar, no `covered`
    const { covered: _gone, ...old } = JSON.parse(JSON.stringify(monday)) as RadarT;
    expect("covered" in old, "guard: saved before covered existed").toBe(false);
    const t1 = now + 21 * 3600e3;
    const gmp = item(GMP, "MARK", new Date(2027, 3, 23, 23, 59).getTime());
    const r = R.mergeScan({ ...old, items: R.dedupe(old.items) }, [...base, gmp], t1, { via: "d2l", covers: d2lCovers(t1) });
    const a = R.pendingAlerts(r, t1).filter((x) => x.item.title === GMP);
    expect(a.flatMap((x) => x.why), `it was always in D2L ("${a.length ? R.alertLine(a, t1) : ""}")`).not.toContain("new");
  });

  it("guard: the scan after that (covered saved now): an assignment really added in range is 'New in D2L'", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const base = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * 3600e3), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
    const { covered: _gone, ...old } = JSON.parse(JSON.stringify(R.mergeScan(R.emptyRadar(), base, now, { via: "d2l", covers: d2lCovers(now) }))) as RadarT;
    const t1 = now + 21 * 3600e3;
    let r = R.mergeScan(old, base, t1, { via: "d2l", covers: d2lCovers(t1) });
    const t2 = t1 + 3 * 3600e3;
    r = R.mergeScan(r, [...base, item("Homework 7: Payroll", "ACCT", t2 + 3 * DAY)], t2, { via: "d2l", covers: d2lCovers(t2) });
    expect(R.pendingAlerts(r, t2).filter((x) => x.item.title === "Homework 7: Payroll").flatMap((x) => x.why)).toContain("new");
  });
});
