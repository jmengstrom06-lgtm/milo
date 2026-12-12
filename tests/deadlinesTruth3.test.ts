// W3 (deadlines), round 3: the reviewer's findings on PR #177 at da7305c, each as a behavior test against the spring
// fake D2L (evals/fakeD2L/seedSpring.ts) through Milo's real code: classData.dueRead (what the radar, the brief and
// "what's due" get from main), d2l.ts (sign-in state, the request cap), radar.ts (the voice list, alerts).
//
// B1  Restart: Homework 6 turned in, two good scans, the radar saved (localStorage, JSON). Milo restarts (a fresh main
//     process: vi.resetModules) and 3 h later the dropbox folder list answers 500, or "my submissions" 403: Homework 6
//     is NOT listed as due and there is NO "New in D2L" alert for it. (The builder may persist turned-in keys with the
//     radar, or never alert "new" for an item whose status wasn't checked once the radar has scanned before, plus keep
//     it off the list: only the outcome is tested.) Guards: a clean restart; a really new item still alerts "new".
// B2  Bounded wait after "D2L is slow": the voice path (radar.ts radarAsk, below) says a second line ("Still waiting on
//     D2L") by ~10 s and ends by ~15 s with the last list ("from my last check") or "I couldn't reach D2L right now";
//     never silent more than ~8 s after a spoken line, never left thinking; a late answer after the conversation
//     moved on is not spoken. Opening Milo's D2L page has a timeout: a whoami that never answers on a cold read ends
//     within 30 s with an honest error (not "sign in"), and the next read works.
// S3  Request cap: a hard ceiling that counts stuck requests too (at most 8 D2L GETs really in flight while status
//     reads hang); foreground reads (calendar, enrollments, whoami) are not held up by stuck status reads (< 1 s).
// S4  A cold voice ask on a normal D2L (300 ms per GET) does not say "slow": the quick status wait ends before the 3 s
//     deadline and answers with what's known. At 700 ms per GET it may say slow, but then the list comes (guard).
// S5  Quiz attempts: only an attempt that clearly shows completion counts as taken (started, not submitted = still
//     due); with whoami unknown, quiz status is unknown (listed), never "taken" from someone else's attempt.
// S6  Main reads (calendar, enrollments) that answer a plain 500, an HTML error page, or nothing (a stall) are "D2L
//     error / slow", NOT "signed out": state unchanged (main.ts clears drafts on 'signin'). Guards: a redirect to the
//     login page and a 401 still sign out.
// Nit A voice ask or the brief re-reads the status of anything due within 48 h (no 10-minute cache), so work just
//     turned in isn't listed with a day-before warning.
//
// The clock is pinned (Date only; timers are real, except the radarAsk tests, which fake every timer) and the Mac is
// in Fort Worth's zone. The D2L page is played without Electron (FakeWin runs the JavaScript Milo sends against the
// fake), as in tests/deadlinesTruth2.test.ts; every D2L data request passes through `net`, which can fail, slow or
// stall it and counts what is in flight.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

// ---------- the network between Milo and D2L, scriptable ----------
type Rule = { test: (path: string, via: "milo" | "chrome") => boolean; status?: number; type?: string; body?: string; stall?: boolean; toLogin?: boolean };
const net = vi.hoisted(() => ({
  cookie: "",
  base: "",
  rules: [] as Rule[],
  slowMs: 0,
  delayMs: 0,
  inflight: 0,
  maxInflight: 0,
  log: [] as { path: string; via: "milo" | "chrome" }[],
  stalls: [] as (() => void)[],
  chrome: { connected: false, calls: [] as string[] },
}));
/** One D2L data request, as either sign-in would make it: rules first (fail / stall / bounce to the login page), else
 *  the fake answers. */
async function through(url: URL, via: "milo" | "chrome", init: RequestInit = {}): Promise<Response> {
  const api = url.pathname.startsWith("/d2l/api/");
  if (api) {
    net.log.push({ path: url.pathname + url.search, via });
    net.inflight++;
    net.maxInflight = Math.max(net.maxInflight, net.inflight);
  }
  try {
    const wait = net.slowMs || (api ? net.delayMs : 0);
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const rule = net.rules.find((r) => r.test(url.pathname, via));
    if (rule?.stall) {
      await new Promise<void>((r) => net.stalls.push(r));
      return new Response("gone", { status: 504, headers: { "content-type": "text/plain" } });
    }
    // the D2L session ran out: D2L bounces the request to its login page (a real redirect, no cookie)
    if (rule?.toLogin) return await fetch(new URL("/d2l/home", net.base), { redirect: "follow" });
    if (rule) return new Response(rule.body ?? "boom", { status: rule.status ?? 500, headers: { "content-type": rule.type ?? "text/plain" } });
    const headers = new Headers(init.headers);
    if (net.cookie) headers.set("cookie", net.cookie);
    return await fetch(url, { ...init, headers, redirect: "follow" });
  } finally {
    if (api) net.inflight--;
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
const HW6 = "Homework 6: Inventory and Cash"; // ACCT, due Wednesday 11:59 PM
const HW_ENGL = "Homework: Analysis and Sources"; // ENGL, due Tuesday 9:00 AM (21 h away)
const QUIZ5 = "Quiz 5: Inventory"; // ACCT quiz 72011, due Tuesday 11:59 PM, not taken
const QUIZ5_ID = 72011;
const ME = springSeed.user.id;
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MYSUBS = /\/dropbox\/folders\/\d+\/submissions\/mysubmissions\/?$/;
const FOLDERS = /\/dropbox\/folders\/?$/;
const CALENDAR = /\/calendar\/events\/myEvents\/?$/;
const ENROLL = /\/enrollments\/myenrollments\/?$/;
const WHOAMI = /\/users\/whoami\/?$/;
/** Every background status read dueRead makes: dropbox folders + "my submissions", quiz attempts, discussion lists + posts. */
const STATUS = [FOLDERS, MYSUBS, /\/quizzes\/\d+\/attempts\/?$/, /\/discussions\/forums\/?$/, /\/discussions\/forums\/\d+\/topics\/?$/, /\/topics\/\d+\/posts\/?$/];
const isStatus = (p: string) => STATUS.some((re) => re.test(p));
const fail = (re: RegExp, status = 500, extra: Partial<Rule> = {}): Rule => ({ test: (p) => re.test(p), status, ...extra });

const open: FakeD2L[] = [];
function resetNet() {
  net.rules = [];
  net.slowMs = 0;
  net.delayMs = 0;
  net.inflight = 0;
  net.maxInflight = 0;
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
type Booted = Awaited<ReturnType<typeof boot>>;
type Mods = Awaited<ReturnType<typeof loadMilo>>;
type Read = Awaited<ReturnType<Mods["CD"]["dueRead"]>>;
type RadarT = ReturnType<Mods["R"]["emptyRadar"]>;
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

// =====================================================================================================
describe("B1: a restart never brings turned-in work back as due or new", () => {
  /** Homework 6 turned in Sunday night; good scans at 9 AM and noon; the radar saved; Milo restarts; 3 h later. */
  async function restartAfterGoodScans(extra?: (seed: FakeD2LSeed) => void) {
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
    const b = await boot(seed);
    const t0 = b.now - 3 * 3600e3;
    vi.setSystemTime(t0);
    let r = scan(b.R, b.R.emptyRadar(), await b.CD.dueRead(b.portal, t0), t0);
    vi.setSystemTime(b.now);
    r = scan(b.R, r, await b.CD.dueRead(b.portal, b.now), b.now);
    expect(titles(b.R.listDue(r, b.now, 7)), "guard: after good scans HW6 is not due").not.toContain(HW6);
    const saved = JSON.stringify(r); // App keeps the radar in localStorage
    extra?.(seed);
    // quit and reopen: a fresh main process (and renderer); same Mac, same D2L, same sign-in
    vi.resetModules();
    const m = await loadMilo();
    const t2 = b.now + 3 * 3600e3;
    vi.setSystemTime(t2);
    return { b, m, t2, saved: JSON.parse(saved) as RadarT };
  }

  for (const v of [
    { name: "the dropbox folder list answers 500", rule: () => fail(FOLDERS, 500, { type: "application/json", body: "{}" }) },
    { name: "every 'my submissions' answers 403", rule: () => fail(MYSUBS, 403, { type: "application/json", body: "{}" }) },
  ])
    it(`restart, then ${v.name}: Homework 6 is not listed as due and there is no "New in D2L" for it`, async () => {
      const { b, m, t2, saved } = await restartAfterGoodScans();
      net.rules = [v.rule()];
      const read = await m.CD.dueRead(b.portal, t2);
      for (const t of springTruth.dueThisWeek.filter((x) => x !== HW6)) expect(titles(read.items), "guard: the list still comes back").toContain(t);
      const r = scan(m.R, saved, read, t2);
      const hw6 = m.R.pendingAlerts(r, t2).filter((a) => a.item.title === HW6);
      expect(hw6.map((a) => a.why.join(",")), `alerts for turned-in HW6 after a restart (today: "${hw6.length ? m.R.alertLine(hw6, t2) : ""}")`).toEqual([]);
      expect(titles(m.R.listDue(r, t2, 7)), "HW6 listed as due this week after a restart").not.toContain(HW6);
    }, 90000);

  it("guard: a clean restart (status reads work): Homework 6 not due, no alert for it", async () => {
    const { b, m, t2, saved } = await restartAfterGoodScans();
    const r = scan(m.R, saved, await m.CD.dueRead(b.portal, t2), t2);
    expect(titles(m.R.listDue(r, t2, 7))).not.toContain(HW6);
    expect(m.R.pendingAlerts(r, t2).filter((a) => a.item.title === HW6)).toEqual([]);
  }, 90000);

  it("guard: an assignment really added to D2L while Milo was closed (status read: not turned in) still alerts 'New in D2L'", async () => {
    const { b, m, t2, saved } = await restartAfterGoodScans((seed) =>
      course(seed, "ACCT").assignments.push({ id: 52199, name: "Homework 7: Payroll", due: { day: 4, at: "23:59" }, points: 20, instructions: "Problems 1-4." })
    );
    const r = scan(m.R, saved, await m.CD.dueRead(b.portal, t2), t2);
    const hw7 = m.R.pendingAlerts(r, t2).filter((a) => a.item.title === "Homework 7: Payroll");
    expect(hw7.flatMap((a) => a.why), "the new homework is news").toContain("new");
    expect(titles(m.R.listDue(r, t2, 7))).toContain("Homework 7: Payroll");
  }, 90000);
});

// =====================================================================================================
// The voice path's timing after "D2L is slow" lives inline in App.askRadar today (it waits on the read with no end).
// Contract: one pure helper in src/renderer/radar.ts that App.askRadar uses, made the moment the ask starts:
//   radarAsk(out: { say(line: string): void; thinking(on: boolean): void; lastList(): string | null })
//     -> { slow(): void; landed(line: string | null): void; moved(): void }
// slow()   main answered "D2L is slow" (the 3 s quick deadline): say so now.
// landed() the read came back: the spoken list line (listLine), or null if it failed.
// moved()  the conversation moved on (a new turn, another ask): end silently, never speak this ask again.
// lastList() the list line from the radar's last check, or null if there is none.
// It uses setTimeout (fake timers here). Times below are from the ask's start.
type AskOut = { say: (line: string) => void; thinking: (on: boolean) => void; lastList: () => string | null };
type AskHandle = { slow(): void; landed(line: string | null): void; moved(): void };
type RadarAsk = (out: AskOut) => AskHandle;
const LIST = "3 things this week. First up: Homework: Analysis and Sources for Writing as Inquiry, due tomorrow at 9:00 AM.";
const OLD = "2 things this week. First up: Problem Set 2: Marketing Math for Marketing, due Wednesday.";

describe("B2: a bounded wait after 'D2L is slow' (radar.ts radarAsk)", () => {
  async function rig(last: string | null) {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(MON_NOON);
    const R = (await import("../src/renderer/radar")) as unknown as { radarAsk?: RadarAsk };
    expect(typeof R.radarAsk, "radar.ts must expose radarAsk(out) -> { slow, landed, moved } for App.askRadar").toBe("function");
    const t0 = Date.now();
    const said: { t: number; line: string }[] = [];
    const think: { t: number; on: boolean }[] = [];
    const h = R.radarAsk!({ say: (line) => said.push({ t: Date.now() - t0, line }), thinking: (on) => think.push({ t: Date.now() - t0, on }), lastList: () => last });
    const at = async (ms: number) => vi.advanceTimersByTimeAsync(Math.max(0, ms - (Date.now() - t0)));
    const notThinking = () => think.length === 0 || think[think.length - 1].on === false;
    /** Longest silence between spoken lines from the first one through `end`. */
    const longestGap = (end: number) => {
      const ts = said.map((s) => s.t);
      let gap = 0;
      for (let i = 1; i < ts.length; i++) gap = Math.max(gap, ts[i] - ts[i - 1]);
      return ts.length ? Math.max(gap, Math.min(end, ts[ts.length - 1]) - ts[ts.length - 1]) : end;
    };
    return { h, said, think, at, notThinking, longestGap };
  }

  it("slow at 3 s, nothing lands: 'Still waiting on D2L' by 10 s, the last list 'from my last check' by 15 s, then quiet", async () => {
    const k = await rig(OLD);
    await k.at(3000);
    k.h.slow();
    await k.at(3100);
    expect(k.said.map((s) => s.line).join(" | "), "says D2L is slow at 3 s").toMatch(/slow/i);
    await k.at(10000);
    const waiting = k.said.find((s) => /still waiting/i.test(s.line));
    expect(waiting, `a second line by 10 s (said: ${JSON.stringify(k.said)})`).toBeTruthy();
    await k.at(15000);
    const end = k.said.find((s) => /from my last check/i.test(s.line));
    expect(end, `ends by 15 s with the last list (said: ${JSON.stringify(k.said)})`).toBeTruthy();
    expect(end!.line).toContain(OLD);
    expect(k.notThinking(), "not left thinking").toBe(true);
    expect(k.longestGap(15000), "never silent more than ~8 s after a spoken line").toBeLessThanOrEqual(8000);
    const n = k.said.length;
    await k.at(60000);
    k.h.landed(LIST); // the read finally lands at 60 s, long after the ask ended
    await k.at(61000);
    expect(k.said.slice(n).map((s) => s.line), "nothing more after the ask ended").toEqual([]);
  });

  it("slow at 3 s, nothing lands, no earlier list: ends by 15 s with 'I couldn't reach D2L right now'", async () => {
    const k = await rig(null);
    await k.at(3000);
    k.h.slow();
    await k.at(15000);
    expect(k.said.map((s) => s.line).join(" | "), "honest end by 15 s").toMatch(/couldn'?t reach D2L right now/i);
    expect(k.said.map((s) => s.line).join(" | ")).not.toMatch(/caught up/i);
    expect(k.notThinking(), "not left thinking").toBe(true);
    expect(k.longestGap(15000)).toBeLessThanOrEqual(8000);
  });

  it("slow at 3 s, the list lands at 6 s: the list is said at once, no 'still waiting' after it", async () => {
    const k = await rig(OLD);
    await k.at(3000);
    k.h.slow();
    await k.at(6000);
    k.h.landed(LIST);
    await k.at(6100);
    expect(k.said.map((s) => s.line), "the list, right when it lands").toContain(LIST);
    await k.at(30000);
    expect(k.said.filter((s) => s.t > 6100).map((s) => s.line), "nothing after the list").toEqual([]);
    expect(k.said.map((s) => s.line).join(" | ")).not.toMatch(/still waiting|last check/i);
    expect(k.notThinking()).toBe(true);
  });

  it("slow at 3 s, the student moves on at 5 s, the list lands at 8 s: nothing more is said for this ask", async () => {
    const k = await rig(OLD);
    await k.at(3000);
    k.h.slow();
    await k.at(5000);
    const n = k.said.length;
    k.h.moved();
    await k.at(8000);
    k.h.landed(LIST);
    await k.at(30000);
    expect(k.said.slice(n).map((s) => s.line), "a late answer after the conversation moved on is not spoken").toEqual([]);
    expect(k.notThinking(), "not left thinking").toBe(true);
  });

  it("guard: the list lands at 1 s (before any slow): the list, no 'slow' line", async () => {
    const k = await rig(OLD);
    await k.at(1000);
    k.h.landed(LIST);
    await k.at(20000);
    expect(k.said.map((s) => s.line)).toEqual([LIST]);
    expect(k.notThinking()).toBe(true);
  });
});

describe("B2: opening Milo's D2L page can't hang", () => {
  it("cold read, whoami never answers on Milo's page: the read ends within 30 s with an honest error (not 'sign in'); the next read works", async () => {
    const b = await boot();
    net.rules = [{ test: (p, via) => via === "milo" && WHOAMI.test(p), stall: true }];
    const first = await settle(b.CD.dueRead(b.portal, b.now), 30000);
    expect(first.how, `the read ends by 30 s (today: ${first.how} after ${Math.round(first.ms)} ms)`).toBe("err");
    expect(first.msg, "an honest error, not 'sign in'").not.toMatch(/sign in/i);
    expect(b.states, "a stuck page check is not a sign-out").not.toContain("signin");
    // D2L answers again: the next read opens the page afresh (not stuck behind the first)
    net.rules = [];
    for (const r of net.stalls.splice(0)) r();
    const again = await settle(b.CD.dueRead(b.portal, b.now), 30000);
    expect(again.how, `the next read works (${again.msg})`).toBe("ok");
    expect(titles(again.v!.items)).toContain(HW6);
  }, 90000);
});

// =====================================================================================================
describe("S3: a hard request ceiling that counts stuck requests", () => {
  it("every status read hangs; two reads 16 s apart: never more than 8 D2L GETs really in flight", async () => {
    const b = await boot();
    net.delayMs = 20;
    net.rules = [{ test: (p) => isStatus(p), stall: true }];
    const a = await settle(b.CD.dueRead(b.portal, b.now), 40000);
    expect(a.how, `guard: the first read answers (${a.msg})`).toBe("ok");
    b.CD.forgetClasses();
    const c = await settle(b.CD.dueRead(b.portal, b.now), 40000);
    expect(c.how, `guard: the second read answers (${c.msg})`).not.toBe("hung");
    expect(net.maxInflight, "D2L GETs in flight at once, stuck ones included").toBeLessThanOrEqual(8);
  }, 120000);

  it("status reads hang: the calendar, enrollments and whoami still answer in under 1 s each", async () => {
    const b = await boot();
    const warm = await b.CD.dueRead(b.portal, b.now); // page open, classes known
    expect(titles(warm.items), "guard: a good first read").toContain(HW6);
    await sleep(5500); // past Chrome's first wait
    const calm = await settle(b.D.calendarDue(b.portal, 60, b.now, 14), 8000);
    expect(calm.how === "ok" && calm.ms < 1000, `guard: with nothing stuck the calendar answers in under 1 s (${calm.how}, ${Math.round(calm.ms)} ms)`).toBe(true);
    b.CD.forgetClasses();
    net.rules = [{ test: (p) => isStatus(p), stall: true }];
    void b.CD.dueRead(b.portal, b.now).catch(() => {});
    const t0 = performance.now();
    while (net.stalls.length < 4 && performance.now() - t0 < 10000) await sleep(20);
    expect(net.stalls.length, "guard: status reads are stuck").toBeGreaterThanOrEqual(4);
    await sleep(200);
    const timed = async (what: string, p: () => Promise<unknown>) => {
      const s = await settle(p(), 8000);
      expect(s.how, `${what} while status reads hang: ${s.how === "hung" ? "no answer in 8 s" : s.msg}`).toBe("ok");
      return Math.round(s.ms);
    };
    const cal = await timed("calendar", () => b.D.calendarDue(b.portal, 60, b.now, 14));
    const enr = await timed("enrollments", () => b.D.d2lGet(b.portal, "/d2l/api/lp/1.64/enrollments/myenrollments/?orgUnitTypeId=3"));
    const who = await timed("whoami", () => b.D.d2lGet(b.portal, "/d2l/api/lp/1.64/users/whoami"));
    expect(cal, "calendar ms").toBeLessThan(1000);
    expect(enr, "enrollments ms").toBeLessThan(1000);
    expect(who, "whoami ms").toBeLessThan(1000);
  }, 90000);
});

// =====================================================================================================
describe("S4: a cold voice ask on a normal D2L", () => {
  const ask = (b: Booted) => {
    const t0 = performance.now();
    return b.CD.dueRead(b.portal, b.now, { progress: () => {}, deadlineMs: 3000 }).then(
      (r) => ({ ok: true as const, r, msg: "", ms: performance.now() - t0 }),
      (e: Error) => ({ ok: false as const, r: null, msg: String(e?.message ?? e), ms: performance.now() - t0 })
    );
  };

  it("300 ms per GET: no 'D2L is slow'; the answer comes by 3 s with what's known (this week's work listed)", async () => {
    const b = await boot();
    net.delayMs = 300;
    const a = await ask(b);
    expect(a.ok, `a normal D2L is not 'slow' (today: "${a.msg}" after ${Math.round(a.ms)} ms)`).toBe(true);
    expect(a.ms, "answered by the 3 s bar").toBeLessThan(3400);
    for (const t of springTruth.dueThisWeek) expect(titles(a.r!.items), "this week's work").toContain(t);
  }, 60000);

  it("guard: 700 ms per GET: it may say slow, but then the list comes", async () => {
    const b = await boot();
    net.delayMs = 700;
    const a = await ask(b);
    if (!a.ok) {
      expect(a.msg).toMatch(/slow/i);
      const again = await b.CD.dueRead(b.portal, b.now);
      for (const t of springTruth.dueThisWeek) expect(titles(again.items)).toContain(t);
    } else for (const t of springTruth.dueThisWeek) expect(titles(a.r.items)).toContain(t);
  }, 60000);
});

// =====================================================================================================
describe("S5: quiz attempts", () => {
  const attempts = (list: object[]): Rule => ({
    test: (p) => new RegExp(`/quizzes/${QUIZ5_ID}/attempts/?$`).test(p),
    status: 200,
    type: "application/json; charset=utf-8",
    body: JSON.stringify({ Objects: list, Next: null }),
  });
  const attempt = (o: object) => ({ AttemptId: QUIZ5_ID * 10, QuizId: QUIZ5_ID, AttemptNumber: 1, Score: null, IsGraded: false, ...o });

  it("an attempt started but not submitted (Completed false, no SubmittedDate): Quiz 5 is still listed", async () => {
    const b = await boot();
    net.rules = [attempts([attempt({ UserId: ME, Completed: false, SubmittedDate: null })])];
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "a quiz only started is not taken").toContain(QUIZ5);
  }, 60000);

  it("whoami can't be read for status, someone else's finished attempt is listed: Quiz 5 is listed (status unknown)", async () => {
    const b = await boot();
    const calendarSeen = () => net.log.some((x) => CALENDAR.test(x.path.split("?")[0]));
    net.rules = [
      // the page check before the calendar works; whoami after it (the status reads' "who am I") answers 500
      { test: (p) => WHOAMI.test(p) && calendarSeen(), status: 500, type: "text/plain", body: "error" },
      attempts([attempt({ UserId: ME + 1, Completed: true, SubmittedDate: "2027-02-21T20:00:00.000Z" })]),
    ];
    const read = await b.CD.dueRead(b.portal, b.now);
    const q = read.items.find((x) => x.title === QUIZ5);
    expect(q, "never 'taken' from someone else's attempt when Milo can't tell who he is").toBeTruthy();
    expect(q!.done, "not claimed taken").not.toBe(true);
  }, 60000);

  it("guard: the student's own finished attempt: Quiz 5 is not listed", async () => {
    const b = await boot();
    net.rules = [attempts([attempt({ UserId: ME, Completed: true, SubmittedDate: "2027-02-21T20:00:00.000Z" })])];
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items)).not.toContain(QUIZ5);
    expect(titles(read.items)).toContain("Quiz 3: Databases");
  }, 60000);
});

// =====================================================================================================
describe("S6: a main read that errors or stalls is not a sign-out", () => {
  /** Signed in and known good (state 'ok'), nothing cached but the page. */
  async function signedIn() {
    const b = await boot();
    await b.D.d2lGet(b.portal, "/d2l/api/lp/1.64/users/whoami");
    expect(b.D.currentD2lState(), "guard: signed in").toBe("ok");
    return b;
  }
  const variants: { name: string; rule: () => Rule }[] = [
    { name: "the calendar answers a plain 500", rule: () => fail(CALENDAR, 500, { type: "text/plain", body: "Internal Server Error" }) },
    { name: "the calendar answers an HTML error page (503)", rule: () => fail(CALENDAR, 503, { type: "text/html; charset=utf-8", body: "<!DOCTYPE html><html><head><title>Service Unavailable</title></head><body><h1>Brightspace is temporarily unavailable</h1></body></html>" }) },
    { name: "the class list (enrollments) answers a plain 500", rule: () => fail(ENROLL, 500, { type: "text/plain", body: "Internal Server Error" }) },
    { name: "the class list (enrollments) answers an HTML error page (500)", rule: () => fail(ENROLL, 500, { type: "text/html", body: "<html><body>Oops. Something went wrong.</body></html>" }) },
  ];
  for (const v of variants)
    it(`${v.name}: the read fails as a D2L error, the student stays signed in (no drafts cleared)`, async () => {
      const b = await signedIn();
      net.rules = [v.rule()];
      const r = await settle(b.CD.dueRead(b.portal, b.now), 50000);
      expect(r.how, "the read fails (never an empty list)").toBe("err");
      expect(r.msg, "not 'sign in'").not.toMatch(/sign in/i);
      expect(b.states, "D2L state changes (main.ts clears drafts and class context on 'signin')").not.toContain("signin");
      expect(b.D.currentD2lState()).toBe("ok");
    }, 60000);

  it("the calendar never answers: the read ends as 'D2L is slow / not answering' within 50 s, still signed in", async () => {
    const b = await signedIn();
    net.rules = [{ test: (p) => CALENDAR.test(p), stall: true }];
    const r = await settle(b.CD.dueRead(b.portal, b.now), 50000);
    expect(r.how, "the read ends").toBe("err");
    expect(r.msg, "not 'sign in'").not.toMatch(/sign in/i);
    expect(b.states, "a stall is not a sign-out").not.toContain("signin");
    expect(b.D.currentD2lState()).toBe("ok");
  }, 70000);

  it("guard: the calendar request is bounced to D2L's login page: signed out", async () => {
    const b = await signedIn();
    net.rules = [{ test: (p) => CALENDAR.test(p), toLogin: true }];
    await expect(b.CD.dueRead(b.portal, b.now)).rejects.toThrow(/sign in/i);
    expect(b.states).toContain("signin");
  }, 60000);

  it("guard: the calendar answers 401: signed out", async () => {
    const b = await signedIn();
    net.rules = [fail(CALENDAR, 401, { type: "application/json", body: "{}" })];
    await expect(b.CD.dueRead(b.portal, b.now)).rejects.toThrow(/sign in/i);
    expect(b.states).toContain("signin");
  }, 60000);
});

// =====================================================================================================
// Contract: a read for a student who is asking re-reads the status of anything due within 48 h, whatever the
// 10-minute cache says. A voice ask is a dueRead with `deadlineMs` (main.ts milo:d2l-due quick); the brief is
// dueRead(portal, now, { ask: true }) (App.startBrief asks main with a brief flag, main passes ask: true).
describe("nit: a voice ask or the brief re-reads what's due within 48 h", () => {
  async function turnedInAfterFirstRead() {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const first = await b.CD.dueRead(b.portal, b.now);
    expect(titles(first.items), "guard: listed before it's turned in").toContain(HW_ENGL);
    // the student turns it in on D2L's site; 5 minutes later they ask
    course(seed, "ENGL").assignments.find((a) => a.name === HW_ENGL)!.submitted = { day: 0, at: "12:03" };
    const t1 = b.now + 5 * 60e3;
    vi.setSystemTime(t1);
    return { b, t1 };
  }

  it("voice ask 5 minutes after turning in Tuesday's 9 AM homework: it isn't listed", async () => {
    const { b, t1 } = await turnedInAfterFirstRead();
    const read = await b.CD.dueRead(b.portal, t1, { progress: () => {}, deadlineMs: 3000 });
    expect(titles(read.items), "just turned in, due in 21 h: not due").not.toContain(HW_ENGL);
    expect(titles(read.items), "guard: the rest still listed").toContain(HW6);
  }, 60000);

  it("the brief 5 minutes after turning it in: it isn't listed", async () => {
    const { b, t1 } = await turnedInAfterFirstRead();
    const read = await b.CD.dueRead(b.portal, t1, { ask: true } as Parameters<Mods["CD"]["dueRead"]>[2]);
    expect(titles(read.items), "just turned in, due in 21 h: not in the brief").not.toContain(HW_ENGL);
    expect(titles(read.items), "guard: the rest still listed").toContain(HW6);
  }, 60000);
});
