// W3 (deadlines), round 2: what a status read that fails, or a slow D2L, must never do to the student.
// The reviewer's findings on PR #177 (c66c784), each as a behavior test against the spring fake D2L
// (evals/fakeD2L/seedSpring.ts) through Milo's real code: classData.dueRead (what the radar, the brief and "what's
// due" get from main), d2l.ts (sign-in state), radar.ts (the voice list, past due, alerts).
//
// B1  A background turn-in read (dropbox folder list, "my submissions") that answers 403, a web page twice, or
//     nothing for 20 s is "status unknown", never "signed out": D2L state stays ok (no drafts cleared, main.ts
//     onD2lState), Chrome's sign-in is not put in its penalty box. Guard: a real sign-in failure still signs out.
// B2  One failed status read must not bring turned-in work back as "New in D2L".
// S1  Status failures must not hide real overdue work; the folders nearest to now are read first; `checked` only
//     for items whose own status was read.
// S2  A discussion already posted in is not due; an overdue quiz is past due.
// S3  3 s cutoff on a slow D2L: "D2L is slow" (not "can't reach"), and the read already running is used, not thrown away.
// S4  A second dueRead while one runs shares it.
// S5  At most 4 D2L GETs at once; turn-in status kept at least 10 minutes.
// S6  The morning brief names overdue unsubmitted work, like the voice's "Also past due".
// S7  Same-title items with different due dates stay separate.
// Nits: Status 3 with no submission is not "turned in"; the brief says "tonight at midnight".
//
// The clock is pinned (Date only; timers are real) and the Mac is in Fort Worth's zone. The D2L page is played
// without Electron (FakeWin runs the JavaScript Milo sends against the fake), as in tests/fakeD2L.test.ts; every
// D2L data request Milo makes passes through `net`, which can fail, slow or stall it and counts what is in flight.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { resolveWhen, type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

// ---------- the network between Milo and D2L, scriptable ----------
type Rule = { test: (path: string, via: "milo" | "chrome") => boolean; status?: number; type?: string; body?: string; stall?: boolean };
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
/** One D2L data request, as either sign-in would make it: rules first (fail / stall), else the fake answers. */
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
        return run(pageFetch, { host: new URL(here).host }, { getItem: () => "fake-xsrf" }, btoa);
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
// Chrome's extension: off unless a test connects it; when on, its d2l_fetch goes through the same network.
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => net.chrome.connected,
  call: async (cmd: string, a: { url?: string } = {}) => {
    if (!net.chrome.connected) throw new Error("extension gone");
    if (cmd !== "d2l_fetch" || !a.url) return null;
    net.chrome.calls.push(a.url);
    const r = await through(new URL(a.url), "chrome", { headers: { Accept: "application/json" } });
    return { s: r.status, t: r.headers.get("content-type") || "", b: await r.text(), url: a.url };
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

// ---------- the student ----------
const MON_NOON = new Date("2027-02-22T18:00:00Z"); // Monday Feb 22, noon in Fort Worth (the spring seed's "now")
const HW3 = springTruth.overdue[0]; // "Homework 3: Adjusting Entries": 6 days late, not turned in
const HW6 = "Homework 6: Inventory and Cash"; // due Wednesday 11:59 PM
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const has = (xs: { title: string }[], t: string) => xs.some((x) => x.title === t);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MYSUBS = /\/dropbox\/folders\/\d+\/submissions\/mysubmissions\/?$/;
const FOLDERS = /\/dropbox\/folders\/?$/;
const fail = (re: RegExp, status = 500, extra: Partial<Rule> = {}): Rule => ({ test: (p) => re.test(p), status, ...extra });
/** Only the first path that matches `re` (and every later request to that same path). */
function firstOnly(re: RegExp, extra: Partial<Rule>, via?: "milo" | "chrome"): Rule {
  let hit = "";
  return { ...extra, test: (p, v) => (!via || v === via) && (hit ? p === hit : re.test(p) && !!(hit = p)) };
}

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
  const D = await import("../src/main/d2l");
  const CD = await import("../src/main/classData");
  const R = await import("../src/renderer/radar");
  const states: string[] = [];
  D.onD2lState((s) => states.push(s));
  return { d2l, portal: `${d2l.url}/d2l/home`, D, CD, R, now: now.getTime(), states };
}
type Booted = Awaited<ReturnType<typeof boot>>;
const scan = (b: Booted, r: ReturnType<Booted["R"]["emptyRadar"]>, read: Awaited<ReturnType<Booted["CD"]["dueRead"]>>, at: number) =>
  b.R.mergeScan(r, read.items, at, { via: "d2l", covers: read.covers });
/** D2L data GETs made since `from` (an index into net.log). */
const gets = (from: number, re?: RegExp) => net.log.slice(from).filter((x) => !re || re.test(x.path.split("?")[0]));

/** How many D2L data GETs one cold dueRead of the spring seed makes (a fresh Milo, nothing cached). */
let oneRead = 0;
async function oneReadGets(): Promise<number> {
  if (oneRead) return oneRead;
  const b = await boot();
  await b.CD.dueRead(b.portal, b.now);
  oneRead = net.log.length;
  return oneRead;
}

// =====================================================================================================
describe("B1: a background turn-in read that fails never signs the student out", () => {
  const variants: { name: string; rule: () => Rule }[] = [
    { name: "one 'my submissions' GET answers 403", rule: () => firstOnly(MYSUBS, { status: 403, type: "application/json", body: "{}" }) },
    { name: "one class's dropbox folder list answers 403", rule: () => firstOnly(/\/\d+\/dropbox\/folders\/?$/, { status: 403, type: "application/json", body: "{}" }) },
    { name: "one 'my submissions' GET answers a web page (twice: the retry too)", rule: () => firstOnly(MYSUBS, { status: 200, type: "text/html", body: "<html>Session check</html>" }) },
    { name: "every dropbox folder list answers 500 (a plain-text error page)", rule: () => fail(FOLDERS, 500) },
  ];
  for (const v of variants)
    it(`${v.name}: D2L state stays ok (no sign-in card, drafts kept), the list still comes back`, async () => {
      const b = await boot();
      net.rules = [v.rule()];
      const read = await b.CD.dueRead(b.portal, b.now);
      // guard (passes today): the read itself still answers, with the calendar's list
      for (const t of springTruth.dueThisWeek) expect(titles(read.items), "the list still comes back").toContain(t);
      expect(b.states, "D2L state changes during the read (main.ts clears drafts and class context on 'signin')").not.toContain("signin");
      expect(b.D.currentD2lState()).toBe("ok");
      expect(b.d2l.events()).toEqual([]);
    }, 60000);

  it("one 'my submissions' GET never answers (20 s and more): still signed in a minute later", async () => {
    const b = await boot();
    net.rules = [firstOnly(MYSUBS, { stall: true })];
    const t0 = performance.now();
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(read.items.length, "guard: the read gives up on the stuck GET and answers").toBeGreaterThan(0);
    // Milo's page gives a stuck GET 20 s, looks once more (20 s), then today says "sign in": wait that out
    await sleep(Math.max(0, 43000 - (performance.now() - t0)));
    expect(b.states, "a stuck status read is not a sign-out").not.toContain("signin");
    expect(b.D.currentD2lState()).toBe("ok");
  }, 90000);

  it("Chrome's extension answers 403 for one 'my submissions' GET: Chrome's sign-in is still used for the next read", async () => {
    const b = await boot();
    net.chrome.connected = true;
    net.rules = [firstOnly(MYSUBS, { status: 403, type: "application/json", body: "{}" }, "chrome")];
    await b.CD.dueRead(b.portal, b.now);
    expect(b.states).not.toContain("signin");
    // the very next main read (any D2L data) goes through Chrome: it was not put in the 15 s "signed out" box
    net.chrome.calls = [];
    await b.D.d2lGet(b.portal, "/d2l/api/lp/1.64/users/whoami");
    expect(net.chrome.calls.some((u) => /users\/whoami/.test(u)), "Chrome asked for the next read").toBe(true);
  }, 60000);

  it("guard: a real sign-in failure on the main data read still signs out (state 'signin', the read fails)", async () => {
    const b = await boot();
    await b.CD.dueRead(b.portal, b.now);
    expect(b.states).not.toContain("signin");
    net.cookie = ""; // the D2L session ran out
    b.CD.forgetClasses();
    vi.setSystemTime(b.now + 3 * 3600e3);
    await expect(b.CD.dueRead(b.portal, b.now + 3 * 3600e3)).rejects.toThrow(/sign in/i);
    expect(b.states).toContain("signin");
  }, 60000);
});

// =====================================================================================================
describe("B2: one failed status read never brings turned-in work back as new", () => {
  for (const v of [
    { name: "the dropbox folder list answers 500", rule: () => fail(FOLDERS, 500, { type: "application/json", body: "{}" }) },
    { name: "every 'my submissions' answers 500", rule: () => fail(MYSUBS, 500, { type: "application/json", body: "{}" }) },
  ])
    it(`Homework 6 turned in, good scans, then 3 h later ${v.name}: no "New in D2L" for it, not listed as due`, async () => {
      const seed = copy(springSeed);
      course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" };
      const b = await boot(seed);
      const t0 = b.now - 3 * 3600e3;
      vi.setSystemTime(t0);
      let r = scan(b, b.R.emptyRadar(), await b.CD.dueRead(b.portal, t0), t0);
      vi.setSystemTime(b.now);
      r = scan(b, r, await b.CD.dueRead(b.portal, b.now), b.now);
      // guard (passes today): after good scans HW6 is known turned in and not due
      expect(titles(b.R.listDue(r, b.now, 7))).not.toContain(HW6);
      const t2 = b.now + 3 * 3600e3;
      vi.setSystemTime(t2);
      net.rules = [v.rule()];
      r = scan(b, r, await b.CD.dueRead(b.portal, t2), t2);
      const hw6 = b.R.pendingAlerts(r, t2).filter((a) => a.item.title === HW6);
      expect(hw6.map((a) => a.why.join(",")), `alerts for turned-in HW6 after one failed status read (today: "${hw6.length ? b.R.alertLine(hw6, t2) : ""}")`).toEqual([]);
      expect(titles(b.R.listDue(r, t2, 7)), "HW6 listed as due this week").not.toContain(HW6);
    }, 60000);
});

// =====================================================================================================
describe("S1: status failures never hide real overdue work", () => {
  for (const v of [
    { name: "the dropbox folder list answers 500", rule: () => fail(FOLDERS, 500, { type: "application/json", body: "{}" }) },
    { name: "every 'my submissions' answers 500", rule: () => fail(MYSUBS, 500, { type: "application/json", body: "{}" }) },
  ]) {
    it(`cold read, ${v.name}: Homework 3 (6 days late) is listed, past due, status unknown (not 'checked')`, async () => {
      const b = await boot();
      net.rules = [v.rule()];
      const read = await b.CD.dueRead(b.portal, b.now);
      const hw3 = read.items.find((x) => x.title === HW3);
      expect(hw3, "Homework 3 in the due list").toBeTruthy();
      expect(hw3!.done, "not claimed turned in").not.toBe(true);
      expect(hw3!.checked, "its status wasn't read: not 'checked'").toBeFalsy();
      // `checked` only for items whose own status was read: no dropbox item's status was read in this scan
      const folders = new Set(springSeed.courses.flatMap((c) => c.assignments.map((a) => a.name)));
      expect(read.items.filter((x) => folders.has(x.title) && x.checked).map((x) => x.title), "dropbox items marked checked with no status read").toEqual([]);
      const r = scan(b, b.R.emptyRadar(), read, b.now);
      expect(titles(b.R.pastDue(r, b.now)), "past due on the radar").toContain(HW3);
      expect(b.R.listLine(b.R.listDue(r, b.now, 7), 7, b.now, b.R.pastDue(r, b.now))).toMatch(/Homework 3/);
    }, 60000);

    it(`radar knew Homework 3 wasn't turned in; 40 min later ${v.name}: still on the radar, still past due`, async () => {
      const b = await boot();
      let r = scan(b, b.R.emptyRadar(), await b.CD.dueRead(b.portal, b.now), b.now);
      expect(titles(b.R.pastDue(r, b.now)), "guard: past due after the good scan").toContain(HW3);
      const t1 = b.now + 40 * 60e3;
      vi.setSystemTime(t1);
      net.rules = [v.rule()];
      r = scan(b, r, await b.CD.dueRead(b.portal, t1), t1);
      expect(has(r.items, HW3), "Homework 3 still on the radar").toBe(true);
      expect(titles(b.R.pastDue(r, t1)), "still past due").toContain(HW3);
    }, 60000);
  }

  it("a class with more than 10 folders in range: the overdue 'Pitch Memo (late)' gets its status read (nearest to now first)", async () => {
    const seed = copy(springSeed);
    const en = course(seed, "ENTR");
    for (let i = 0; i < 12; i++) en.assignments.push({ id: 53000 + i, name: `Weekly Log ${i + 1}`, due: { day: 5 + i * 2, at: "23:59" }, points: 5, instructions: "Log your week." });
    en.assignments.push({ id: 53100, name: "Pitch Memo (late)", due: { day: -3, at: "23:59" }, points: 20, instructions: "One page." });
    const b = await boot(seed);
    const read = await b.CD.dueRead(b.portal, b.now);
    const memo = read.items.find((x) => x.title === "Pitch Memo (late)");
    expect(memo, "the memo is in the due list").toBeTruthy();
    expect(memo!.checked, "its status was read").toBe(true);
    expect(memo!.done, "D2L says not turned in").toBe(false);
    const r = scan(b, b.R.emptyRadar(), read, b.now);
    expect(titles(b.R.pastDue(r, b.now))).toContain("Pitch Memo (late)");
    // guard (passes today): far-off logs stay in the list whatever their status
    expect(titles(read.items)).toContain("Weekly Log 1");
  }, 60000);
});

// =====================================================================================================
describe("S2: discussions and quizzes on a cold read", () => {
  it("a discussion the student already posted in is not listed as due (cold read)", async () => {
    const seed = copy(springSeed);
    const t = course(seed, "MARK").forums[0].topics.find((x) => x.name.startsWith("Week 7"))!;
    t.posts.push({ id: 9202199, userId: seed.user.id, who: "Jordan Example", subject: "My ad", text: "A phone ad that positions on battery life.", at: { day: -1, at: "10:00" } });
    const b = await boot(seed);
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "posted discussion listed as due").not.toContain(t.name);
    // guard (passes today): a discussion with no post from the student is still due
    expect(titles(read.items)).toContain("Response 6: the bus driver op-ed");
  }, 60000);

  it("an overdue quiz (3 days, not taken) is listed as past due", async () => {
    const seed = copy(springSeed);
    course(seed, "ACCT").quizzes.push({ id: 72099, name: "Quiz 4: Receivables", due: { day: -3, at: "23:59" }, minutes: 20, attempts: 1, description: "Chapter 5.", questions: [{ text: "q" }] });
    const b = await boot(seed);
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "the overdue quiz is in the due list").toContain("Quiz 4: Receivables");
    const r = scan(b, b.R.emptyRadar(), read, b.now);
    expect(titles(b.R.pastDue(r, b.now)), "past due on the radar").toContain("Quiz 4: Receivables");
    expect(titles(read.items), "guard: the future quiz is listed").toContain("Quiz 5: Inventory");
  }, 60000);
});

// =====================================================================================================
/** radarAsk (the spoken ask) with every timer faked, as in tests/deadlinesTruth5.test.ts. Times are from the ask's start. */
async function askRig(last: () => string | null) {
  vi.useRealTimers();
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(MON_NOON);
  const R = await import("../src/renderer/radar");
  const t0 = Date.now();
  const said: { t: number; line: string }[] = [];
  const think: { t: number; on: boolean }[] = [];
  const h = R.radarAsk({ say: (line) => said.push({ t: Date.now() - t0, line }), thinking: (on) => think.push({ t: Date.now() - t0, on }), lastList: last });
  const at = async (ms: number) => vi.advanceTimersByTimeAsync(Math.max(0, ms - (Date.now() - t0)));
  const notThinking = () => think.length === 0 || think[think.length - 1].on === false;
  return { R, h, said, at, notThinking };
}
/** No count, no "Nothing due", no "all caught up" (Truth5's noClaim). */
function noClaim(line: string, why: string) {
  expect(line, `${why}: states a count while items are pending`).not.toMatch(/\b(\d+ things|one thing)\b/i);
  expect(line, `${why}: says "Nothing due" while items are pending`).not.toMatch(/nothing due/i);
  expect(line, `${why}: says "all caught up" while items are pending`).not.toMatch(/caught up/i);
}

describe("S3: a slow D2L at the 3 s cutoff", () => {
  // Why the time bound moved (Dec 12): this case used to ask the no-deadline re-ask to land within 5 s. Round 5's rule
  // (tests/deadlinesTruth5.test.ts B2) says a no-deadline read that joins a running one waits for the FULL list and
  // never gets pending items; at 700 ms per GET the full list lands at about 9.6 s, so both could not pass. Jake
  // approved the change on Dec 12 at 6:49 pm. The 5 s raw-latency bound is replaced by two stricter ones:
  //   (a) correctness: the re-ask gets the whole truth (no pending, nothing still being checked, turned-in Homework 6
  //       not listed, everything due listed), from the same shared read (no extra GETs), within 15 s;
  //   (b) what the student hears (radarAsk, the clock Truth5 uses): the slow line by 3.5 s, then the full list through
  //       the live ask before its 14 s end, and never a count or "Nothing due" while items are pending.
  it("each GET takes 700 ms: at 3 s the answer says D2L is slow (not 'can't reach'); the read already running is used when it lands", async () => {
    const full = await oneReadGets();
    const seed = copy(springSeed);
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" }; // turned in Sunday
    const b = await boot(seed);
    net.slowMs = 700;
    const t0 = performance.now();
    let checkingAt = -1;
    const progress = () => {
      if (checkingAt < 0) checkingAt = performance.now() - t0;
    };
    const first = await b.CD.dueRead(b.portal, b.now, { progress, deadlineMs: 3000 }).then(
      (r) => ({ ok: true as const, msg: "", ms: performance.now() - t0, pending: r.pending }),
      (e: Error) => ({ ok: false as const, msg: String(e?.message ?? e), ms: performance.now() - t0, pending: 0 })
    );
    if (!first.ok) {
      expect(first.ms, "the quick answer comes by the 3 s bar").toBeLessThan(3400);
      expect(first.msg, "what Milo says at 3 s").toMatch(/slow/i);
      expect(first.msg).not.toMatch(/(can'?t|cannot|couldn'?t) reach/i);
      expect(first.msg).not.toMatch(/caught up/i);
    }
    // the App asks again right away (scanRadar after a timeout): that must be the same read, not a new one
    const again = await b.CD.dueRead(b.portal, b.now);
    const landed = performance.now() - t0;
    for (const t of springTruth.dueThisWeek.filter((x) => x !== HW6)) expect(titles(again.items), "the full list").toContain(t);
    expect(titles(again.items)).toContain(HW3);
    // (a) correctness: the re-ask has no deadline, so it waits for the full list (Truth5 B2)
    expect(again.pending, "the re-ask never gets pending items").toBe(0);
    expect(again.covers.checking ?? [], "nothing still being checked").toEqual([]);
    expect(titles(again.items), "Homework 6 is turned in: not listed").not.toContain(HW6);
    for (const t of springTruth.testsThisWeek) expect(titles(again.items), "the full list (tests)").toContain(t);
    expect(again.items.find((x) => x.title === HW3)!.checked, "Homework 3's status was read").toBe(true);
    expect(landed, `the full list lands with the shared read (~9.6 s at 700 ms per GET; took ${Math.round(landed)} ms), not after a second full read`).toBeLessThan(15000);
    expect(net.log.length, `D2L GETs for the cutoff + the re-ask (one read is ${full})`).toBeLessThanOrEqual(full);

    // (b) what the student hears: App's spoken ask on radarAsk's clock, replayed at the times measured above
    const r = b.R.mergeScan(b.R.emptyRadar(), again.items, b.now, { via: "d2l", covers: again.covers });
    const k = await askRig(() => null);
    const line = k.R.dueLine(r, b.now, 7);
    expect(line, "the full line: the truth, 12 things this week (Homework 6 turned in)").toMatch(/^12 things this week/);
    expect(line, "Homework 3: past due").toMatch(new RegExp(`Also past due: ${HW3}`));
    expect(line).not.toMatch(/couldn'?t check|still checking/i);
    if (checkingAt >= 0) {
      await k.at(checkingAt);
      k.h.progress();
    }
    await k.at(first.ms);
    const how = k.R.askOutcome(first.ok ? { ok: true, pending: first.pending } : { ok: false, timeout: /slow/i.test(first.msg), text: first.msg });
    expect(["slow", "pending"], `askOutcome at ${Math.round(first.ms)} ms`).toContain(how);
    k.h.slow(); // App: "slow" re-asks (scanRadar again), "pending" waits for later; either way the ask waits
    await k.at(landed);
    k.h.landed(line); // the re-ask (or later) hands the full list to the live ask
    await k.at(30000);
    const slow = k.said.find((s) => s.line === k.R.SLOW_LINE);
    expect(slow, "the slow line is said").toBeTruthy();
    expect(slow!.t, "the slow line by 3.5 s").toBeLessThanOrEqual(3500);
    const spoken = k.said.filter((s) => s.line === line);
    expect(spoken.length, "the full list is spoken once").toBe(1);
    expect(spoken[0].t, "the full list is spoken inside the ask's clock").toBeLessThan(k.R.ASK_END_MS);
    for (const s of k.said.filter((x) => x.line !== line)) noClaim(s.line, `said at ${s.t} ms: "${s.line}"`);
    const still = landed >= k.R.ASK_STILL_MS ? [k.R.STILL_LINE] : [];
    expect(k.said.map((s) => s.line), "Checking D2L, the slow line, then the full list; nothing else").toEqual([...(checkingAt >= 0 ? [k.R.CHECKING_LINE] : []), k.R.SLOW_LINE, ...still, line]);
    expect(k.notThinking(), "not left thinking").toBe(true);
  }, 60000);

  it("guard: when D2L's calendar can't be read the read fails (never an empty list read as 'all caught up')", async () => {
    const b = await boot();
    net.rules = [fail(/\/calendar\/events\/myEvents\/?$/, 500)];
    await expect(b.CD.dueRead(b.portal, b.now)).rejects.toBeTruthy();
  }, 60000);
});

// =====================================================================================================
describe("S4: a second dueRead while one is running shares it", () => {
  it("two at once (the brief and the radar) make one read's worth of GETs and get the same list", async () => {
    const full = await oneReadGets();
    const b = await boot();
    net.delayMs = 30;
    const [a, c] = await Promise.all([b.CD.dueRead(b.portal, b.now), b.CD.dueRead(b.portal, b.now)]);
    expect(titles(c.items)).toEqual(titles(a.items));
    expect(net.log.length, `D2L GETs for two overlapping dueReads (one read is ${full})`).toBeLessThanOrEqual(full);
  }, 60000);
});

// =====================================================================================================
describe("S5: request load on D2L", () => {
  it("a cold read keeps at most 4 D2L GETs in flight", async () => {
    const b = await boot();
    net.delayMs = 40; // every GET takes a moment, so overlaps show
    const read = await b.CD.dueRead(b.portal, b.now);
    expect(titles(read.items), "guard: the full list").toContain(HW3);
    expect(net.maxInflight, "D2L GETs in flight at once").toBeLessThanOrEqual(4);
  }, 60000);

  it("turn-in status is kept at least 10 minutes: a second cold read 9 minutes later makes no dropbox GETs", async () => {
    const b = await boot();
    await b.CD.dueRead(b.portal, b.now);
    const t1 = b.now + 9 * 60e3;
    vi.setSystemTime(t1);
    const from = net.log.length;
    const read = await b.CD.dueRead(b.portal, t1);
    expect(titles(read.items)).toContain(HW3);
    expect(gets(from, /\/dropbox\//).map((x) => x.path), "dropbox GETs 9 minutes after the last read").toEqual([]);
    // guard (passes today): 3 hours later it is read again
    const t2 = b.now + 3 * 3600e3;
    vi.setSystemTime(t2);
    const from2 = net.log.length;
    await b.CD.dueRead(b.portal, t2);
    expect(gets(from2, /\/dropbox\//).length, "re-read after 3 h").toBeGreaterThan(0);
  }, 60000);
});

// =====================================================================================================
// The brief today lives inline in App.startBrief (items due after now - 6 h, before now + 7 days; the spoken line
// names only the first). Contract: one pure helper in src/renderer/radar.ts that App.startBrief uses:
//   morningBrief(items: ScanItem[], now: number): { week: ScanItem[]; pastDue: ScanItem[]; spoken: string }
// week = what's due this week (the voice's listDue(…, 7)); pastDue = the voice's pastDue; spoken = the line said.
type Brief = (items: unknown[], now: number) => { week: { title: string }[]; pastDue: { title: string }[]; spoken: string };
const briefFn = (R: object): Brief => {
  const fn = (R as { morningBrief?: Brief }).morningBrief;
  expect(typeof fn, "radar.ts must expose morningBrief(items, now) -> { week, pastDue, spoken } for App.startBrief").toBe("function");
  return fn!;
};

describe("S6 + nit: the morning brief", () => {
  it("names Homework 3 (6 days late, not turned in), the same past-due list the voice gives", async () => {
    const b = await boot();
    const read = await b.CD.dueRead(b.portal, b.now);
    const r = scan(b, b.R.emptyRadar(), read, b.now);
    const voicePast = titles(b.R.pastDue(r, b.now));
    // guard (passes today): the voice says "Also past due: Homework 3"
    expect(b.R.listLine(b.R.listDue(r, b.now, 7), 7, b.now, b.R.pastDue(r, b.now))).toMatch(/Also past due: Homework 3/);
    const brief = briefFn(b.R)(read.items, b.now);
    expect(titles(brief.pastDue), "brief's past-due list").toContain(HW3);
    expect([...titles(brief.pastDue)].sort(), "brief and voice agree on past due").toEqual([...voicePast].sort());
    expect([...titles(brief.week)].sort(), "brief and voice agree on this week").toEqual(titles(b.R.listDue(r, b.now, 7)).sort());
    expect(brief.spoken, "the brief says it").toMatch(/past due/i);
    expect(brief.spoken).toMatch(/Homework 3/);
  }, 60000);

  it("Monday 9 AM, first up is due Tuesday 12:00 AM: the brief says 'tonight at midnight'", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = new Date(2027, 1, 22, 9, 0).getTime();
    const items = [
      { title: "Reading Check: Chapter 7", course: "ACCT 20353", due: "Tue, Feb 23, 12:00 AM", due_iso: "2027-02-23T00:00", kind: "assignment" },
      { title: "Problem Set 2: Marketing Math", course: "MARK 30153", due: "Wed, Feb 24, 11:59 PM", due_iso: "2027-02-24T23:59", kind: "assignment" },
    ];
    const brief = briefFn(R)(items, now);
    expect(brief.spoken).toMatch(/Reading Check: Chapter 7/);
    expect(brief.spoken).toMatch(/tonight at midnight/);
    expect(brief.spoken).not.toMatch(/12:00 AM|tomorrow/);
  });
});

// =====================================================================================================
describe("S7: same-title items with different due dates stay separate", () => {
  it("'Weekly Reflection' due day 2, day 9, and day -5 (turned in): both future ones listed, the day-2 one this week", async () => {
    const seed = copy(springSeed);
    const ac = course(seed, "ACCT");
    ac.assignments.push({ id: 52103, name: "Weekly Reflection", due: { day: -5, at: "23:59" }, points: 5, instructions: "Reflect.", submitted: { day: -6, at: "18:00" } });
    ac.assignments.push({ id: 52104, name: "Weekly Reflection", due: { day: 2, at: "17:00" }, points: 5, instructions: "Reflect." });
    ac.assignments.push({ id: 52105, name: "Weekly Reflection", due: { day: 9, at: "17:00" }, points: 5, instructions: "Reflect." });
    const b = await boot(seed);
    const at = (day: number) => resolveWhen({ day, at: "17:00" }, MON_NOON).getTime();
    const read = await b.CD.dueRead(b.portal, b.now);
    const wr = read.items.filter((x) => x.title === "Weekly Reflection");
    const when = wr.map((x) => b.R.parseDue(x.due_iso));
    expect(when, "the day-2 one is in the due list").toContain(at(2));
    expect(when, "the day-9 one is in the due list").toContain(at(9));
    expect(wr.length, "the turned-in day -5 one is not").toBe(2);
    expect(wr.find((x) => b.R.parseDue(x.due_iso) === at(2))!.done, "a past turned-in copy never marks a future one done").not.toBe(true);
    const r = scan(b, b.R.emptyRadar(), read, b.now);
    const week = b.R.listDue(r, b.now, 7).filter((x) => x.title === "Weekly Reflection");
    expect(week.map((x) => x.dueAt), "this week's list has the day-2 one").toEqual([at(2)]);
  }, 60000);
});

// =====================================================================================================
describe("nit: D2L's Status 3 ('feedback published') is not 'turned in'", () => {
  it("Status 3 with no submission: not turned in; guards: a real submission is", async () => {
    vi.resetModules();
    const CD = await import("../src/main/classData");
    expect(CD.submittedOf([{ Status: 3, Submissions: [], CompletionDate: null }]).submitted, "feedback published, nothing submitted").not.toBe(true);
    // guards (pass today)
    expect(CD.submittedOf([{ Status: 1, Submissions: [{ SubmissionDate: "2027-02-21T02:00:00Z", Files: [{}] }] }]).submitted).toBe(true);
    expect(CD.submittedOf([{ Status: 0, Submissions: [] }]).submitted).toBe(false);
  });
});
