// W3 (deadlines), round 4: the reviewer's findings on PR #177 at 8cd5da1, each as a behavior test against the spring
// fake D2L (evals/fakeD2L/seedSpring.ts) through Milo's real code: classData.dueRead (what the radar, the brief and
// "what's due" get from main), d2l.ts (sign-in state, the request pools), radar.ts (the voice list, alerts, radarAsk).
//
// B1  Real quiz attempts. D2L's QuizAttemptData (Valence quiz.html) has `Started` and `Completed` as UTC date strings,
//     `Completed` null while the attempt is in progress; there is no `SubmittedDate`, no `IsGraded`, no boolean
//     `Completed`. The student's own attempt with a `Completed` date counts as taken (the quiz is not listed); one in
//     progress does not; someone else's never does; whoami unknown = status unknown (listed). The fake's attempts route
//     now answers D2L's real shape (evals/fakeD2L/server.ts attemptsOf).
// B2  A quick voice ask while status reads are slow (250 ms per GET; Homework 6 turned in, its status lands after the
//     3 s quick cutoff): turned-in HW6 is NOT stated as due; an item whose status read is still going is not stated as
//     due without a note: the line lists the known items and says "I'm still checking N more"; when that status lands,
//     main hands the renderer the full list (a `later` callback), and no alert fires for an item whose status wasn't
//     known (no "Heads up" for turned-in work, no "New in D2L" when the rest lands).
// B3  Every failed voice ask is on the radarAsk clock: a fast D2L error ("D2L isn't answering right now.") ends the ask
//     with the honest line within 2 s or starts slow(); never the page-reading fallback with no clock; no silence over
//     8 s; the ask ends by 14 s. Only a real sign-in problem goes to the sign-in path.
// S1  A stuck page fetch is aborted (~25 s) so its place in the request pool is always given back: with 4 calendar GETs
//     stuck, a whoami 30 s later still answers.
// S2  A 5xx web page that contains a password form is a D2L error, not a sign-out (5xx is judged before looksLikeLogin).
// S3  A page-open stall (the page never loads: getURL "" when the wait ends) never reads as "sign in": "D2L isn't
//     answering", the sign-in state unchanged. Guard: a reopen that lands on the login page still signs out.
// S4  No false "New in D2L" when an item merely enters the 60-day window between scans (due on day 60, first listed by
//     a later scan). Guard: an item really added inside the range the last scan covered still alerts "new".
// S5  A clarify / reply turn ends a waiting "what's due" ask (moved()): after a new turn a late "Still waiting" or list
//     is never spoken.
// Nit "Checking D2L." is not said once the student moved on (radarAsk handle.progress()).
//
// Contracts (new; each test names the one it needs):
//   main  dueRead(portal, now, { deadlineMs, progress, later }) for a quick ask resolves DueResult plus
//         `pending: number`, the items whose status read was still going at the quick cutoff. Those are not stated as
//         due (scanning read.items with read.covers into the radar never lists them or alerts for them). `later(full)`
//         is called once, when those status reads land, with the full DueResult (pending 0); main.ts sends it to the
//         renderer (e.g. "milo:d2l-due-later") and App refreshes the card and the radar.
//   radar listLine(items, days, now, past, pending = 0): pending > 0 adds "I'm still checking N more."
//   radar askOutcome(r) for main's milo:d2l-due answer { ok, signin?, timeout?, text? } ->
//         "list" (ok) | "slow" (timeout, or the builder's choice for a D2L error) | "failed" (any other failure: App
//         calls ask.landed(null) at once) | "signin" (only signin: true). App's quick ask uses it; nothing but
//         "signin" leaves the radarAsk clock.
//   radar radarAsk(...) handle gets progress(): says "Checking D2L." once, only while the ask is live.
//   App   every turn (clarify, reply, rewrite, route) ends the waiting ask (radarAskRef.current?.moved()) before it
//         speaks.
//
// The clock is pinned (Date only; timers are real, except the radarAsk tests, which fake every timer) and the Mac is
// in Fort Worth's zone. The D2L page is played without Electron (FakeWin runs the JavaScript Milo sends against the
// fake), as in tests/deadlinesTruth3.test.ts; every D2L data request passes through `net`, which can fail, slow or
// stall it (a stalled request ends only when released or aborted through its AbortSignal) and counts what is in flight.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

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
  log: [] as { path: string; via: "milo" | "chrome" }[],
  stalls: [] as (() => void)[],
  chrome: { connected: false, calls: [] as string[] },
}));
const aborted = () => Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
/** One D2L data request, as either sign-in would make it: rules first (fail / stall), else the fake answers. A stall
 *  ends when the test releases it (a 504) or when the request is aborted through its signal. */
async function through(url: URL, via: "milo" | "chrome", init: RequestInit = {}): Promise<Response> {
  const api = url.pathname.startsWith("/d2l/api/");
  if (api) {
    net.log.push({ path: url.pathname + url.search, via });
    net.inflight++;
    net.maxInflight = Math.max(net.maxInflight, net.inflight);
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

// =====================================================================================================
describe("B1: real quiz attempts (D2L's QuizAttemptData: Completed is a date, null while in progress)", () => {
  /** One attempt exactly as D2L sends it (no SubmittedDate, no IsGraded, Completed a date string or null). */
  const real = (quizId: number, o: { UserId: number; AttemptNumber?: number; Completed: string | null }) => ({
    AttemptId: quizId * 10 + (o.AttemptNumber ?? 1),
    QuizId: quizId,
    UserId: o.UserId,
    AttemptNumber: o.AttemptNumber ?? 1,
    Score: o.Completed ? 8 : null,
    Started: "2027-02-21T19:40:00.000Z",
    Completed: o.Completed,
    AttemptFeedback: { Text: "", Html: "" },
    FeedbackLastModified: null,
    IsPublished: false,
    IsRetakeIncorrectOnly: false,
    AttemptDueDate: null,
    AttemptEnforceTimeLimit: true,
    AttemptSubmissionTimeLimit: 20,
    AttemptSubmissionGraceLimit: 0,
    AttemptSubmissionLateTypeId: 0,
    AttemptSubmissionLateData: 0,
    AttemptIsSynchronous: false,
    DeductionPercentage: null,
  });
  const attempts = (quizId: number, list: object[]): Rule => ({
    test: (p) => new RegExp(`/quizzes/${quizId}/attempts/?$`).test(p),
    status: 200,
    type: "application/json; charset=utf-8",
    body: JSON.stringify({ Objects: list, Next: null }),
  });
  const DONE_AT = "2027-02-21T20:00:00.000Z";

  it("attemptFinished: a Completed date string is finished; Completed null (in progress) is not", async () => {
    vi.resetModules();
    const CD = await import("../src/main/classData");
    expect(CD.attemptFinished(real(QUIZ5_ID, { UserId: ME, Completed: DONE_AT }) as never), "D2L's finished attempt: Completed = when it was completed").toBe(true);
    expect(CD.attemptFinished(real(QUIZ5_ID, { UserId: ME, Completed: null }) as never), "in progress: Completed null").toBe(false);
  });

  it("fixture: the fake's attempts route answers D2L's real shape (Started and Completed dates, no SubmittedDate)", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").quizzes.find((q) => q.id === QUIZ5_ID)!.taken = { day: -1, at: "14:00" };
    const b = await boot(seed);
    const ou = course(seed, "ACCT").ou;
    const page = await b.D.d2lGet<{ Objects: Record<string, unknown>[]; Next: unknown }>(b.portal, `/d2l/api/le/1.100/${ou}/quizzes/${QUIZ5_ID}/attempts/`);
    expect(page.Objects).toHaveLength(1);
    const a = page.Objects[0];
    expect(typeof a.Completed, "Completed is a UTC date string").toBe("string");
    expect(Date.parse(String(a.Completed))).toBeGreaterThan(0);
    expect(typeof a.Started).toBe("string");
    expect(a.UserId).toBe(ME);
    expect("SubmittedDate" in a || "IsGraded" in a, "not in D2L's QuizAttemptData").toBe(false);
  }, 60000);

  it("the student's own finished attempt (from the fake, real shape): Quiz 5 is not listed", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").quizzes.find((q) => q.id === QUIZ5_ID)!.taken = { day: -1, at: "14:00" };
    const b = await boot(seed);
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "guard: the rest of the week is listed").toContain(QUIZ3);
    expect(titles(read.items), "a quiz the student finished (Completed = a date) is taken: not due").not.toContain(QUIZ5);
  }, 60000);

  it("Quiz 3 (two attempts): attempt 1 finished, attempt 2 in progress: taken, not listed", async () => {
    const b = await boot();
    net.rules = [attempts(QUIZ3_ID, [real(QUIZ3_ID, { UserId: ME, AttemptNumber: 1, Completed: DONE_AT }), real(QUIZ3_ID, { UserId: ME, AttemptNumber: 2, Completed: null })])];
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "guard: Quiz 5 (no attempts) still listed").toContain(QUIZ5);
    expect(titles(read.items), "one finished attempt of the student's own: taken").not.toContain(QUIZ3);
  }, 60000);

  it("guard: an attempt in progress only (Completed null): Quiz 5 is still listed", async () => {
    const b = await boot();
    net.rules = [attempts(QUIZ5_ID, [real(QUIZ5_ID, { UserId: ME, Completed: null })])];
    const read = await b.CD.dueRead(b.portal, b.now);
    const q = read.items.find((x) => x.title === QUIZ5);
    expect(q, "started, not finished: still to take").toBeTruthy();
    expect(q!.done).not.toBe(true);
  }, 60000);

  it("guard: someone else's finished attempt (whoami known): Quiz 5 is still listed", async () => {
    const b = await boot();
    net.rules = [attempts(QUIZ5_ID, [real(QUIZ5_ID, { UserId: ME + 1, Completed: DONE_AT })])];
    const read = await b.CD.dueRead(b.portal, b.now);
    const q = read.items.find((x) => x.title === QUIZ5);
    expect(q, "never 'taken' from another student's attempt").toBeTruthy();
    expect(q!.done).not.toBe(true);
  }, 60000);

  it("guard: whoami can't be read for status, a finished attempt is listed: Quiz 5 is listed (status unknown)", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").quizzes.find((q) => q.id === QUIZ5_ID)!.taken = { day: -1, at: "14:00" };
    const b = await boot(seed);
    const calendarSeen = () => net.log.some((x) => CALENDAR.test(x.path.split("?")[0]));
    net.rules = [{ test: (p) => WHOAMI.test(p) && calendarSeen(), status: 500, type: "text/plain", body: "error" }];
    const read = await b.CD.dueRead(b.portal, b.now);
    const q = read.items.find((x) => x.title === QUIZ5);
    expect(q, "can't tell whose attempt it is: status unknown, listed").toBeTruthy();
    expect(q!.done, "not claimed taken").not.toBe(true);
  }, 60000);
});

// =====================================================================================================
describe("B2: a quick voice ask while status reads are slow", () => {
  /** Homework 6 turned in Sunday night. Every D2L GET takes 250 ms; HW6's "my submissions" answers after 3 s more
   *  (it lands after the 3 s quick cutoff). A cold voice ask (deadline 3 s), with a `later` callback. */
  async function slowAsk() {
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
    const b = await boot(seed);
    net.delayMs = 250;
    net.delays = [{ test: (p) => p.includes(`/dropbox/folders/${HW6_ID}/submissions/mysubmissions`), ms: 3000 }];
    const t0 = performance.now();
    const late: { r: Read; ms: number }[] = [];
    const opts = { progress: () => {}, deadlineMs: 3000, later: (r: Read) => late.push({ r, ms: performance.now() - t0 }) } as unknown as Opts;
    const read = (await b.CD.dueRead(b.portal, b.now, opts)) as Read & { pending?: number };
    const ms = performance.now() - t0;
    expect(ms, "guard: the quick ask answers by the 3 s bar").toBeLessThan(3500);
    return { b, read, late };
  }

  it("turned-in HW6 (status not in yet) is not stated as due; the line says it's still checking the rest", async () => {
    const { b, read } = await slowAsk();
    const r = scan(b.R, b.R.emptyRadar(), read, b.now);
    const week = b.R.listDue(r, b.now, 7);
    expect(titles(week), "guard: known items are listed").toContain("Homework: Analysis and Sources");
    expect(titles(week), "HW6 is turned in; its status hadn't landed, so it is not stated as due").not.toContain(HW6);
    const pending = read.pending;
    expect(pending, "read.pending: how many items' status is still being checked").toBeGreaterThanOrEqual(1);
    const line = (b.R.listLine as (...a: unknown[]) => string)(week, 7, b.now, b.R.pastDue(r, b.now), pending);
    expect(line, "the spoken line notes the items still being checked").toMatch(new RegExp(`still checking ${pending} more`, "i"));
  }, 60000);

  it("no alert for an item whose status wasn't known: no 'Heads up' for turned-in HW6 after the quick scan", async () => {
    const { b, read } = await slowAsk();
    const r = scan(b.R, b.R.emptyRadar(), read, b.now);
    const hw6 = b.R.pendingAlerts(r, b.now).filter((a) => a.item.title === HW6);
    expect(hw6.map((a) => a.why.join(",")), `alerts for turned-in HW6 (today: "${hw6.length ? b.R.alertLine(hw6, b.now) : ""}")`).toEqual([]);
  }, 60000);

  it("when the rest of the status lands, main hands over the full list (later): HW6 not due, the week listed, no 'New in D2L'", async () => {
    const { b, read, late } = await slowAsk();
    let r = scan(b.R, b.R.emptyRadar(), read, b.now);
    const t0 = performance.now();
    while (!late.length && performance.now() - t0 < 20000) await sleep(100);
    expect(late.length, "dueRead's later(full) is called once the slow status reads land").toBe(1);
    const full = late[0].r as Read & { pending?: number };
    expect(full.pending ?? 0, "nothing left to check").toBe(0);
    expect(titles(full.items), "HW6 turned in: not in the full list").not.toContain(HW6);
    for (const t of springTruth.dueThisWeek.filter((x) => x !== HW6)) expect(titles(full.items), "the week, in full").toContain(t);
    const t1 = Date.now();
    r = scan(b.R, r, full, t1);
    expect(titles(b.R.listDue(r, t1, 7))).not.toContain(HW6);
    const alerts = b.R.pendingAlerts(r, t1);
    const news = alerts.filter((a) => a.why.includes("new")).map((a) => a.item.title);
    expect(news, "items whose status landed late are not 'New in D2L'").toEqual([]);
    expect(alerts.filter((a) => a.item.title === HW6)).toEqual([]);
  }, 60000);

  it("listLine(items, days, now, past, pending): 'I'm still checking N more' when N > 0, nothing when 0", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [{ title: "Homework: Analysis and Sources", course: "ENGL", due: "Tue", due_iso: "2027-02-23T09:00" }], now);
    const items = R.listDue(r, now, 7);
    const ll = R.listLine as (...a: unknown[]) => string;
    expect(ll(items, 7, now, [], 3)).toMatch(/still checking 3 more/i);
    expect(ll(items, 7, now, [], 0), "guard: none pending, no note").not.toMatch(/still checking/i);
  });

  it("guard: a fast D2L: the quick ask has nothing pending and lists the week without HW6", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
    const b = await boot(seed);
    const read = (await b.CD.dueRead(b.portal, b.now, { progress: () => {}, deadlineMs: 3000 })) as Read & { pending?: number };
    expect(read.pending ?? 0).toBe(0);
    expect(titles(read.items)).not.toContain(HW6);
    for (const t of springTruth.dueThisWeek.filter((x) => x !== HW6)) expect(titles(read.items)).toContain(t);
  }, 60000);
});

// =====================================================================================================
// radarAsk with every timer faked (as in tests/deadlinesTruth3.test.ts). Times are from the ask's start.
type AskOut = { say: (line: string) => void; thinking: (on: boolean) => void; lastList: () => string | null };
type AskHandle = { slow(): void; landed(line: string | null): void; moved(): void; progress?: () => void };
type RadarAsk = (out: AskOut) => AskHandle;
type Outcome = "list" | "slow" | "failed" | "signin";
type AskOutcome = (r: { ok: boolean; signin?: boolean; timeout?: boolean; text?: string }) => Outcome;
const LIST = "3 things this week. First up: Homework: Analysis and Sources for Writing as Inquiry, due tomorrow at 9:00 AM.";
const OLD = "2 things this week. First up: Problem Set 2: Marketing Math for Marketing, due Wednesday.";

async function rig(last: string | null) {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(MON_NOON);
  const R = (await import("../src/renderer/radar")) as unknown as { radarAsk: RadarAsk; askOutcome?: AskOutcome; UNREACHABLE_LINE: string; SLOW_LINE: string };
  const t0 = Date.now();
  const said: { t: number; line: string }[] = [];
  const think: { t: number; on: boolean }[] = [];
  const h = R.radarAsk({ say: (line) => said.push({ t: Date.now() - t0, line }), thinking: (on) => think.push({ t: Date.now() - t0, on }), lastList: () => last });
  const at = async (ms: number) => vi.advanceTimersByTimeAsync(Math.max(0, ms - (Date.now() - t0)));
  const notThinking = () => think.length === 0 || think[think.length - 1].on === false;
  const longestGap = (end: number) => {
    const ts = said.map((s) => s.t);
    let gap = 0;
    for (let i = 1; i < ts.length; i++) gap = Math.max(gap, ts[i] - ts[i - 1]);
    return ts.length ? Math.max(gap, Math.min(end, ts[ts.length - 1]) - ts[ts.length - 1]) : end;
  };
  return { R, h, said, think, at, notThinking, longestGap };
}
/** What App does with main's answer for a spoken ask, by askOutcome. */
function apply(k: Awaited<ReturnType<typeof rig>>, o: Outcome, line: string) {
  if (o === "list") k.h.landed(line);
  else if (o === "slow") k.h.slow();
  else if (o === "failed") k.h.landed(null);
}
const APP = () => readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");

describe("B3: every failed voice ask is on the radarAsk clock", () => {
  it("askOutcome: a D2L error is 'failed' or 'slow' (never the page-reading fallback); only a sign-in problem is 'signin'", async () => {
    const k = await rig(OLD);
    expect(typeof k.R.askOutcome, "radar.ts must expose askOutcome(r) -> 'list' | 'slow' | 'failed' | 'signin' for App's quick ask").toBe("function");
    const ao = k.R.askOutcome!;
    for (const text of ["D2L isn't answering right now.", "D2L said 404 for /d2l/api/le/1.100/calendar/events/myEvents/", "fetch failed", ""])
      expect(["failed", "slow"], `main answered { ok: false, signin: false, text: "${text}" }`).toContain(ao({ ok: false, signin: false, text }));
    expect(ao({ ok: false, signin: false, timeout: true, text: "D2L is slow right now." })).toBe("slow");
    expect(ao({ ok: false, signin: true, text: "Sign in to D2L first." })).toBe("signin");
    expect(ao({ ok: true })).toBe("list");
  });

  it("main: a fast 5xx on a quick ask rejects with 'D2L isn't answering right now.' in under 2 s, and askOutcome keeps it on the clock", async () => {
    const b = await signedIn();
    b.CD.forgetClasses();
    net.rules = [fail(CALENDAR, 500, { type: "text/plain", body: "Internal Server Error" })];
    const t0 = performance.now();
    const r = await b.CD.dueRead(b.portal, b.now, { progress: () => {}, deadlineMs: 3000 }).then(
      () => ({ ok: true as const, signin: false, text: "" }),
      (e: Error) => ({ ok: false as const, signin: e instanceof b.D.SignInNeeded, text: e.message, ...(e.message === b.CD.SLOW_D2L ? { timeout: true as const } : {}) })
    );
    const ms = performance.now() - t0;
    expect(r.ok, "guard: the read fails").toBe(false);
    expect(r.signin, "guard: a D2L error is not a sign-in problem").toBe(false);
    expect(ms, `guard: it fails fast (${Math.round(ms)} ms)`).toBeLessThan(2000);
    vi.resetModules();
    const R = (await import("../src/renderer/radar")) as unknown as { askOutcome?: AskOutcome };
    expect(typeof R.askOutcome, "radar.ts must expose askOutcome").toBe("function");
    expect(["failed", "slow"], `askOutcome(${JSON.stringify(r)})`).toContain(R.askOutcome!(r));
  }, 60000);

  it("a fast 5xx at 1.2 s: the honest line (or 'D2L is slow') by 2 s, never silent over 8 s, over by 14 s, not left thinking", async () => {
    for (const last of [OLD, null]) {
      const k = await rig(last);
      expect(typeof k.R.askOutcome, "radar.ts must expose askOutcome").toBe("function");
      await k.at(1200);
      apply(k, k.R.askOutcome!({ ok: false, signin: false, text: "D2L isn't answering right now." }), LIST);
      await k.at(2000);
      expect(k.said.length, `something said by 2 s (said: ${JSON.stringify(k.said)})`).toBeGreaterThanOrEqual(1);
      await k.at(14000);
      const all = k.said.map((s) => s.line).join(" | ");
      expect(all, "ends with the last list or 'I couldn't reach D2L'").toMatch(last ? /from my last check/i : /couldn'?t reach D2L/i);
      expect(all).not.toMatch(/caught up/i);
      expect(k.longestGap(14000), "never silent more than 8 s after a spoken line").toBeLessThanOrEqual(8000);
      expect(k.notThinking(), "not left thinking").toBe(true);
      const n = k.said.length;
      k.h.landed(LIST);
      await k.at(30000);
      expect(k.said.slice(n), "nothing after the ask ended").toEqual([]);
      vi.useRealTimers();
    }
  });

  it("wiring: App's spoken ask maps main's answer through askOutcome", () => {
    expect(APP(), "App.tsx uses askOutcome for the quick ask").toMatch(/askOutcome\(/);
  });
});

// =====================================================================================================
describe("S1: a stuck page fetch gives its pool place back", () => {
  it("4 calendar GETs stuck on Milo's page; 30 s later a whoami still answers", async () => {
    const b = await signedIn();
    const warm = await b.CD.dueRead(b.portal, b.now);
    expect(titles(warm.items), "guard: a good read").toContain(HW6);
    net.rules = [{ test: (p, via) => via === "milo" && CALENDAR.test(p), stall: true }];
    const t0 = performance.now();
    const stuck = [1, 2, 3, 4].map(() => b.D.calendarDue(b.portal, 60, b.now, 14).catch((e: Error) => e));
    while (net.stalls.length < 4 && performance.now() - t0 < 10000) await sleep(20);
    expect(net.stalls.length, "guard: 4 calendar GETs are stuck").toBeGreaterThanOrEqual(4);
    await sleep(Math.max(0, 30000 - (performance.now() - t0)));
    net.rules = []; // D2L answers again (the 4 stuck requests never do)
    const who = await settle(b.D.d2lGet<{ Identifier: string }>(b.portal, WHOAMI_PATH), 10000);
    expect(who.how, `whoami 30 s after 4 stuck calendar GETs (${who.how === "hung" ? "no answer in 10 s: no free place" : who.msg})`).toBe("ok");
    expect(Number(who.v!.Identifier)).toBe(ME);
    void stuck;
  }, 90000);
});

// =====================================================================================================
describe("S2: a 5xx web page with a password form is a D2L error, not a sign-out", () => {
  const SSO_DOWN = `<!DOCTYPE html><html><head><title>Service Unavailable</title></head><body><h1>Brightspace is temporarily unavailable</h1><p>Sign in again in a few minutes.</p><form action="/d2l/lp/auth/login/login.d2l" method="post"><input type="text" name="userName"><input type="password" name="password"><button>Log In</button></form></body></html>`;
  for (const status of [503, 500])
    it(`the calendar answers ${status} with an HTML page that has a password form: a D2L error, still signed in`, async () => {
      const b = await signedIn();
      net.rules = [fail(CALENDAR, status, { type: "text/html; charset=utf-8", body: SSO_DOWN })];
      const r = await settle(b.CD.dueRead(b.portal, b.now), 50000);
      expect(r.how, "the read fails (never an empty list)").toBe("err");
      expect(r.msg, "not 'sign in'").not.toMatch(/sign in/i);
      expect(b.states, "a D2L error page is not a sign-out (main.ts clears drafts on 'signin')").not.toContain("signin");
      expect(b.D.currentD2lState()).toBe("ok");
    }, 60000);

  it("guard: a 200 web page with a password form where data should be: signed out", async () => {
    const b = await signedIn();
    net.rules = [fail(CALENDAR, 200, { type: "text/html; charset=utf-8", body: SSO_DOWN })];
    await expect(b.CD.dueRead(b.portal, b.now)).rejects.toThrow(/sign in/i);
    expect(b.states).toContain("signin");
  }, 60000);
});

// =====================================================================================================
describe("S3: a page-open stall never reads as sign-in", () => {
  /** Signed in with Milo's page open; 31 minutes later the page is old and is reopened on the next read. */
  async function pageIsOld() {
    const b = await signedIn();
    const t1 = b.now + 31 * 60e3;
    vi.setSystemTime(t1);
    return { b, t1 };
  }

  it("the reopen never loads (getURL stays empty): 'D2L isn't answering', the sign-in state unchanged", async () => {
    const { b, t1 } = await pageIsOld();
    net.pageStall = true;
    const r = await settle(b.CD.dueRead(b.portal, t1), 45000);
    expect(r.how, "the read ends").toBe("err");
    expect(r.msg, "an honest D2L error, not 'sign in'").toMatch(/isn'?t answering|slow/i);
    expect(b.states, "a stuck page is not a sign-out").not.toContain("signin");
    expect(b.D.currentD2lState()).toBe("ok");
  }, 60000);

  it("guard: the reopen lands on the login page (the session ran out): signed out", async () => {
    const { b, t1 } = await pageIsOld();
    net.cookie = "";
    await expect(b.CD.dueRead(b.portal, t1)).rejects.toThrow(/sign in/i);
    expect(b.states).toContain("signin");
  }, 60000);
});

// =====================================================================================================
describe("S4: an item entering the 60-day window is not 'New in D2L'", () => {
  it("Group Marketing Plan (due day 60, 11:59 PM) first listed by Tuesday's scan: no 'new' alert", async () => {
    const b = await boot();
    let r = scan(b.R, b.R.emptyRadar(), await b.CD.dueRead(b.portal, b.now), b.now);
    expect(titles(r.items), "guard: outside Monday noon's 60 days").not.toContain(GMP);
    const t1 = b.now + 21 * 3600e3; // Tuesday 9 AM
    vi.setSystemTime(t1);
    r = scan(b.R, r, await b.CD.dueRead(b.portal, t1), t1);
    expect(titles(r.items), "guard: inside Tuesday's 60 days").toContain(GMP);
    const gmp = b.R.pendingAlerts(r, t1).filter((a) => a.item.title === GMP);
    expect(gmp.flatMap((a) => a.why), `it was always in D2L; it only came into range (today: "${gmp.length ? b.R.alertLine(gmp, t1) : ""}")`).not.toContain("new");
  }, 90000);

  it("guard: an assignment really added inside the range Monday's scan covered still alerts 'New in D2L'", async () => {
    const seed = copy(springSeed);
    const b = await boot(seed);
    let r = scan(b.R, b.R.emptyRadar(), await b.CD.dueRead(b.portal, b.now), b.now);
    course(seed, "ACCT").assignments.push({ id: 52199, name: "Homework 7: Payroll", due: { day: 4, at: "23:59" }, points: 20, instructions: "Problems 1-4." });
    const t1 = b.now + 21 * 3600e3;
    vi.setSystemTime(t1);
    r = scan(b.R, r, await b.CD.dueRead(b.portal, t1), t1);
    expect(b.R.pendingAlerts(r, t1).filter((a) => a.item.title === "Homework 7: Payroll").flatMap((a) => a.why)).toContain("new");
  }, 90000);
});

// =====================================================================================================
describe("S5: a clarify / reply turn ends the waiting ask", () => {
  it("wiring: every turn ends a waiting 'what's due' ask before the clarify / reply branch speaks", () => {
    const src = APP();
    const from = src.indexOf("routeRef.current = (raw: string");
    const fn = src.indexOf("const resolveAndRoute");
    expect(from, "guard: the turn entry is found").toBeGreaterThan(0);
    expect(fn, "guard: resolveAndRoute is found").toBeGreaterThan(from);
    const branch = src.indexOf('r.kind === "clarify"', fn);
    expect(branch, "guard: the clarify / reply branch is found").toBeGreaterThan(fn);
    const turn = src.slice(from, src.indexOf("say(r.text)", branch));
    expect(turn, "the turn path ends the waiting ask (radarAskRef.current?.moved()) before a clarify / reply is said").toMatch(/radarAsk\w*\.current\?\.moved\(\)|\.moved\(\)/);
  });

  it("guard: after moved() (a new turn at 5 s), a late 'Still waiting' or list is never spoken", async () => {
    const k = await rig(OLD);
    await k.at(3000);
    k.h.slow();
    await k.at(5000);
    const n = k.said.length;
    k.h.moved();
    await k.at(9500);
    k.h.landed(LIST);
    await k.at(30000);
    expect(k.said.slice(n).map((s) => s.line)).toEqual([]);
    expect(k.notThinking()).toBe(true);
  });
});

// =====================================================================================================
describe("nit: 'Checking D2L.' is not said once the student moved on", () => {
  it("the student moves on at 0.3 s; progress at 0.7 s: nothing is said", async () => {
    const k = await rig(OLD);
    expect(typeof k.h.progress, "radarAsk's handle must expose progress() (says 'Checking D2L.' only while the ask is live)").toBe("function");
    await k.at(300);
    k.h.moved();
    await k.at(700);
    k.h.progress!();
    await k.at(3000);
    expect(k.said.map((s) => s.line)).toEqual([]);
  });

  it("contract: a live ask's progress at 0.7 s says 'Checking D2L.' once (a second call says nothing)", async () => {
    const k = await rig(OLD);
    expect(typeof k.h.progress, "radarAsk's handle must expose progress()").toBe("function");
    await k.at(700);
    k.h.progress!();
    k.h.progress!();
    await k.at(1000);
    expect(k.said.map((s) => s.line)).toEqual(["Checking D2L."]);
    k.h.landed(LIST);
    await k.at(1100);
    expect(k.said.map((s) => s.line)).toEqual(["Checking D2L.", LIST]);
  });

  it("wiring: App's 'Checking D2L.' goes through the ask (handle.progress() or a mine() check)", () => {
    const src = APP();
    const i = src.indexOf("const onProgress = () =>");
    expect(i, "guard: askRadar's onProgress is found").toBeGreaterThan(0);
    const body = src.slice(i, src.indexOf("};", i));
    expect(body, "onProgress checks the ask is still live").toMatch(/mine\(\)|\.progress\(/);
  });
});
