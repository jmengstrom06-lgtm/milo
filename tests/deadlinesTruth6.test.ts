// W3 (deadlines), round 6: the round-5 reviewer's findings on PR #177 at 3040c74, each as a behavior test against the
// spring fake D2L (evals/fakeD2L/seedSpring.ts) and its calendar feed (feed.ics, read with school.ts parseIcs) through
// Milo's real code: classData.dueRead, d2l.ts fileBase64, radar.ts (mergeScan, dueLine, unsureIn, pendingAlerts,
// cardBadges), firstRunCore.weekOf. App.tsx has no renderer harness (one React component, vitest runs in plain Node),
// so App's wiring is pinned by reading its source, as in rounds 4 and 5.
//
// The principle: a wrong answer is worse than a slow one. Milo never states a count, "Nothing due" or "all caught up",
// and never warns about or lists work, while that work's status is unknown or D2L says it is turned in.
//
// B1  A feed scan clears `unsure`. radar.ts mergeScan runs `delete old.unsure` for any source, the feed too, and
//     App's scanFeed bumps scans / lastScan, so a feed scan makes the radar look fresh for askRadar's shortcut.
//     Repro: the radar is 3 h old (a D2L read and a feed scan; no alert check since, Milo was busy). A quick D2L
//     answer has Essay 3's rough draft (ENGL, due tomorrow 6 PM) in covers.checking: "First up so far: ... I'm still
//     checking N more." 1 s later the feed lists the same item: unsureIn goes to 0, the line states a count, and
//     pendingAlerts gives it a d1 "Heads up".
//     Contracts: only a D2L scan (the source that set unsure) clears unsure; a feed scan does not make the radar
//     "fresh" for the shortcut when there is a D2L source; pendingAlerts never warns about unsure items after a feed
//     scan.
// B2  Turned-in work is still listed and warned about while the feed lists it. mergeScan records covers.turnedIn
//     only in the turnedIn map (by keyOf), removes only the d2l source from the item, and the item keeps
//     sources.feed. Main names the class "Fundamentals of Accounting"; the feed's LOCATION says "Fundamentals of
//     Accounting 030 (Ledgerman)", so keyOf never matches across the two.
//     Repro: the radar is a D2L read and a feed scan 3 h ago with HW6 not turned in; HW6 is submitted; the feed lands
//     first, then dueRead({ ask: true }) reports HW6 in covers.turnedIn: HW6 is still listed and gets a d3 alert.
//     Contracts: when covers.turnedIn names an item (matched like sameItem, not keyOf) it is done / turned in or
//     dropped, whatever other source lists it: not counted, listed, alerted or nudged; a later feed scan does not
//     bring it back; also when the feed spells the class differently from main.
// S1  fileBase64: a slow download that keeps making progress (10 MB over 40 s) is not cut off by the flat 25 s abort;
//     a download that stalls still ends in about 25 to 35 s.
// S2  joinedAnswer: a no-deadline joiner (the brief, the first run) whose running read's full list fails (x.full
//     rejects) never gets pending items in a form morningBrief or weekOf shows as due: it fails, or gets a list
//     without them that says it is not whole.
// Nit cardBadges: an item really added keeps its NEW badge when checkAlerts runs in the same millisecond it came in.
// Nit convo.note: while items are unsure, the total App hands the conversation is not stated as the full count
//     (pinned by source shape only).
//
// The clock is pinned (Date only; timers are real). The D2L page is played without Electron (FakeWin runs the
// JavaScript Milo sends against the fake), as in rounds 4 and 5; every D2L data request passes through `net`, which can
// slow, stall or trickle it.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { type FakeD2LSeed, type SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed } from "../evals/fakeD2L/seedSpring";

const HOME_TZ = "America/Chicago";

// ---------- the network between Milo and D2L, scriptable ----------
/** `trickle`: a 200 whose body arrives `chunk` bytes every `everyMs`, `chunks` times; with `stallAfter`, it stops
 *  sending after that many chunks (the body never ends unless the request is aborted). */
type Trickle = { chunk: number; everyMs: number; chunks: number; stallAfter?: number };
type Rule = { test: (path: string, via: "milo" | "chrome") => boolean; status?: number; type?: string; body?: string; stall?: boolean; trickle?: Trickle };
type Delay = { test: (path: string) => boolean; ms: number };
const net = vi.hoisted(() => ({
  cookie: "",
  base: "",
  rules: [] as Rule[],
  delays: [] as Delay[],
  delayMs: 0,
  inflight: 0,
  pageStall: false,
  gen: 0,
  log: [] as { path: string; via: "milo" | "chrome" }[],
  stalls: [] as (() => void)[],
  chrome: { connected: false, calls: [] as string[] },
  /** classData's full list fails to build (d2l.calendarAssignment throws) while this is on */
  breakBuild: false,
  /** bytes a trickled body has sent so far */
  sent: 0,
}));
const STATUS_GET = /\/dropbox\/folders\/|\/quizzes\/\d+\/attempts\/?$|\/discussions\/forums\//;
const aborted = () => Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
/** A body that arrives a little at a time; erred when the request is aborted through its signal. */
function trickled(t: Trickle, signal?: AbortSignal | null): Response {
  let timer: ReturnType<typeof setInterval> | undefined;
  let n = 0;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const stop = (e?: Error) => {
        clearInterval(timer);
        try {
          if (e) c.error(e);
        } catch {
          /* already closed */
        }
      };
      if (signal) {
        if (signal.aborted) return stop(aborted());
        signal.addEventListener("abort", () => stop(aborted()), { once: true });
      }
      net.stalls.push(() => stop(new Error("released")));
      timer = setInterval(() => {
        if (t.stallAfter != null && n >= t.stallAfter) return; // stalled: nothing more, never the end
        if (n >= t.chunks) {
          clearInterval(timer);
          c.close();
          return;
        }
        n++;
        net.sent += t.chunk;
        c.enqueue(new Uint8Array(t.chunk).fill(65 + (n % 26)));
      }, t.everyMs);
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/octet-stream" } });
}
async function through(url: URL, via: "milo" | "chrome", init: RequestInit = {}): Promise<Response> {
  const api = url.pathname.startsWith("/d2l/api/");
  const key = url.pathname + url.search;
  if (api) {
    net.log.push({ path: key, via });
    net.inflight++;
  }
  try {
    const extra = api ? net.delays.filter((d) => d.test(url.pathname)).reduce((n, d) => n + d.ms, 0) : 0;
    const wait = (api ? net.delayMs : 0) + extra;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const rule = net.rules.find((r) => r.test(url.pathname, via));
    if (rule?.trickle) return trickled(rule.trickle, init.signal);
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
// d2l.ts as it is, except that classData's full list can be made to fail to build (S2: a rejecting x.full)
vi.mock("../src/main/d2l", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/main/d2l")>();
  return {
    ...real,
    calendarAssignment: (...a: Parameters<typeof real.calendarAssignment>) => {
      if (net.breakBuild) throw new Error("the full list could not be built (test)");
      return real.calendarAssignment(...a);
    },
  };
});

// ---------- the student ----------
const MON_NOON = new Date("2027-02-22T18:00:00Z"); // Monday Feb 22, noon in Fort Worth (the spring seed's "now")
const HW6 = "Homework 6: Inventory and Cash"; // ACCT folder 52012, due Wednesday 11:59 PM
const ESSAY = "Essay 3 Rough Draft (for peer review)"; // ENGL folder 52043 (moved to tomorrow 6 PM in B1)
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));
const course = (s: FakeD2LSeed, code: string) => s.courses.find((c: SeedCourse) => c.code.startsWith(code))!;
const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WHOAMI_PATH = "/d2l/api/lp/1.64/users/whoami";
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const FEED_ALL = { from: -Infinity, to: Infinity }; // what App's scanFeed says a feed covers

function resetNet() {
  net.rules = [];
  net.delays = [];
  net.delayMs = 0;
  net.inflight = 0;
  net.pageStall = false;
  net.gen++;
  net.log = [];
  net.chrome.connected = false;
  net.chrome.calls = [];
  net.breakBuild = false;
  net.sent = 0;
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
type Mods = Awaited<ReturnType<typeof loadMilo>>;
type Read = Awaited<ReturnType<Mods["CD"]["dueRead"]>>;
type RadarT = ReturnType<Mods["R"]["emptyRadar"]>;
type Opts = Parameters<Mods["CD"]["dueRead"]>[2];
const scan = (R: Mods["R"], r: RadarT, read: Read, at: number) => R.mergeScan(r, read.items, at, { via: "d2l", covers: read.covers });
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
async function signedIn() {
  const b = await boot();
  await b.D.d2lGet(b.portal, WHOAMI_PATH);
  expect(b.D.currentD2lState(), "guard: signed in").toBe("ok");
  await sleep(5500);
  return b;
}

const COUNT = /\b(\d+ things|one thing)\b/i;
function noClaim(line: string, why: string) {
  expect(line, `${why}: states a count while items are pending`).not.toMatch(COUNT);
  expect(line, `${why}: says "Nothing due" while items are pending`).not.toMatch(/nothing due/i);
  expect(line, `${why}: says "all caught up" while items are pending`).not.toMatch(/caught up/i);
}
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const item = (title: string, course: string, due: number) => ({ title, course, due: "", due_iso: iso(due), checked: true, done: false });
const d2lCovers = (now: number) => ({ from: now - DAY, to: now + 60 * DAY });

const APP = () => readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
/** The text inside the parentheses of the call that starts at `src[i]` (`i` = the index of its name). */
function callText(src: string, i: number): string {
  const from = src.indexOf("(", i) + 1;
  let depth = 0;
  for (let k = from; k < src.length; k++) {
    const ch = src[k];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return src.slice(from, k);
      depth--;
    }
  }
  return src.slice(from);
}

// =====================================================================================================
describe("B1: a feed scan never clears what a D2L quick answer left unsure", () => {
  /** 3 h ago: a full D2L read and a feed scan (no alert check since: Milo was busy). Now (Monday 3 PM): a quick D2L
   *  answer with ENGL's status reads still going (Essay 3's rough draft, due tomorrow 6 PM, in covers.checking); 1 s
   *  later the feed lands and lists the same items. */
  async function quickThenFeed() {
    const seed = copy(springSeed);
    course(seed, "ENGL").assignments.find((a) => a.name === ESSAY)!.due = { day: 1, at: "18:00" };
    const b = await boot(seed);
    const t0 = b.now;
    const full = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(full.pending, "guard: the read 3 h ago was whole").toBe(0);
    let r = scan(b.R, b.R.emptyRadar(), full, t0);
    r = b.R.mergeScan(r, b.S.parseIcs(await b.feedText(), t0), t0 + 1000, { via: "feed", covers: FEED_ALL });
    // 3 h later: main's status cache has run out, and ENGL's status reads are slow
    const t1 = t0 + 3 * HOUR;
    vi.setSystemTime(t1);
    const engl = course(seed, "ENGL").ou;
    net.delays = [{ test: (p) => STATUS_GET.test(p) && p.includes(`/${engl}/`), ms: 6000 }];
    const quick = await b.CD.dueRead(b.portal, t1, { progress: () => {}, deadlineMs: 3000, later: () => {} } as unknown as Opts);
    expect(quick.pending, "guard: the quick answer has items still being checked").toBeGreaterThan(0);
    expect(titles(quick.covers.checking ?? []), "guard: Essay 3's rough draft is still being checked").toContain(ESSAY);
    const afterQuick = scan(b.R, r, quick, t1);
    const t2 = t1 + 1000;
    const feedItems = b.S.parseIcs(await b.feedText(), t2);
    expect(titles(feedItems), "guard: the feed lists Essay 3's rough draft").toContain(ESSAY);
    const afterFeed = b.R.mergeScan(afterQuick, feedItems, t2, { via: "feed", covers: FEED_ALL });
    const checking = new Set(titles(quick.covers.checking ?? []));
    return { b, r, afterQuick, afterFeed, t1, t2, quick, checking };
  }

  it("after the feed lands, the items D2L is still checking stay unsure: no count, 'I'm still checking N more'", async () => {
    const { b, afterQuick, afterFeed, t1, t2, checking } = await quickThenFeed();
    const before = b.R.dueLine(afterQuick, t1, 7);
    noClaim(before, `guard: the line after the quick answer ("${before}")`);
    expect(before, "guard: the quick answer's line says it is still checking").toMatch(/still checking \d+ more/i);
    const unsureBefore = titles(b.R.unsureIn(afterQuick, t1, 7));
    expect(unsureBefore, "guard: Essay 3's rough draft is unsure after the quick answer").toContain(ESSAY);
    const unsureAfter = titles(b.R.unsureIn(afterFeed, t2, 7));
    expect(unsureAfter.sort(), `the feed scan cleared unsure (only a D2L scan may): unsureIn went from ${unsureBefore.length} to ${unsureAfter.length}`).toEqual(unsureBefore.sort());
    const line = b.R.dueLine(afterFeed, t2, 7);
    noClaim(line, `the line 1 s after the feed landed ("${line}")`);
    expect(line).toMatch(/still checking \d+ more/i);
    for (const x of b.R.listDue(afterFeed, t2, 7)) expect(checking.has(x.title), `"${x.title}" (status still being read) is listed as due after the feed scan`).toBe(false);
  }, 90000);

  it("after the feed lands, no alert for an item whose status D2L is still reading (no d1 'Heads up' for Essay 3's rough draft)", async () => {
    const { b, afterQuick, afterFeed, t1, t2, checking } = await quickThenFeed();
    expect(b.R.pendingAlerts(afterQuick, t1).filter((a) => checking.has(a.item.title)), "guard: none after the quick answer").toEqual([]);
    const bad = b.R.pendingAlerts(afterFeed, t2).filter((a) => checking.has(a.item.title));
    expect(bad.map((a) => `${a.item.title}: ${a.why.join("+")}`), `pendingAlerts after the feed scan ("${bad.length ? b.R.alertLine(bad, t2) : ""}")`).toEqual([]);
  }, 90000);

  it("a feed scan does not make the radar 'fresh' for askRadar's shortcut when there is a D2L source", async () => {
    const { r, afterFeed, afterQuick } = await quickThenFeed();
    expect(Object.values(afterQuick.items).some((x) => x.sources?.d2l != null), "guard: the radar has a D2L source").toBe(true);
    // either the radar keeps D2L's time when the feed lands, or App's shortcut is timed by D2L's own scan, or App's
    // scanFeed keeps lastScan when there is a portal
    const radarKeeps = afterFeed.lastScan === afterQuick.lastScan;
    const src = code(APP());
    const from = src.indexOf("const askRadar = (days: number) =>");
    expect(from, "guard: askRadar is found").toBeGreaterThan(0);
    const gate = src.slice(from, src.indexOf("return showRadarList(days)", from));
    const gateByD2l = /sources\??\.d2l|lastD2l|d2lAt|d2lScan|covered/i.test(gate);
    const fs = src.indexOf("const scanFeed = async");
    expect(fs, "guard: scanFeed is found").toBeGreaterThan(0);
    const feedKeeps = /lastScan/.test(src.slice(fs, src.indexOf("const scanRadar = (", fs)));
    expect(
      { radarKeeps, gateByD2l, feedKeeps },
      `a feed scan moved lastScan from ${new Date(afterQuick.lastScan).toISOString()} to ${new Date(afterFeed.lastScan).toISOString()} (3 h old before: ${new Date(r.lastScan).toISOString()}) and askRadar's shortcut is timed by lastScan alone: the radar looks fresh`
    ).not.toEqual({ radarKeeps: false, gateByD2l: false, feedKeeps: false });
  }, 90000);

  it("guard: a D2L scan that reads the item's status clears unsure (the full list)", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const essay = item(ESSAY, "Intermediate Composition: Writing Argument", now + 30 * HOUR);
    const quick = R.mergeScan(R.emptyRadar(), [{ ...essay, checked: false, done: undefined }], now, { via: "d2l", covers: { ...d2lCovers(now), checking: [{ title: essay.title, course: essay.course, due_iso: essay.due_iso }] } });
    expect(R.unsureIn(quick, now, 7)).toHaveLength(1);
    const full = R.mergeScan(quick, [essay], now + 2000, { via: "d2l", covers: d2lCovers(now + 2000) });
    expect(R.unsureIn(full, now + 2000, 7)).toHaveLength(0);
    expect(R.dueLine(full, now + 2000, 7)).toMatch(/^One thing this week/);
  });
});

// =====================================================================================================
describe("B2: work D2L says is turned in is never listed, counted, alerted or nudged, whatever the feed says", () => {
  /** 3 h ago: a D2L read and a feed scan, HW6 not turned in (no alert check since). HW6 is submitted. Now: the feed
   *  lands first, then dueRead({ ask: true }) (the brief) reports HW6 in covers.turnedIn. `sameSpelling`: the feed's
   *  class names rewritten to main's ("Fundamentals of Accounting"), so keyOf would match. */
  async function turnedInWhileFeedLists(sameSpelling: boolean) {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const t0 = b.now;
    const first = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    const hw6 = first.items.find((x) => x.title === HW6);
    expect(hw6, "guard: HW6 listed 3 h ago").toBeTruthy();
    expect(hw6!.checked && hw6!.done === false, "guard: HW6 not turned in 3 h ago").toBe(true);
    const mainCourse = new Map(first.items.map((x) => [x.title, x.course]));
    const feed = async (at: number) => {
      const xs = b.S.parseIcs(await b.feedText(), at);
      return sameSpelling ? xs.map((x) => ({ ...x, course: mainCourse.get(x.title) ?? x.course })) : xs;
    };
    const feed0 = await feed(t0);
    const fHw6 = feed0.find((x) => x.title === HW6)!;
    expect(fHw6, "guard: the feed lists HW6").toBeTruthy();
    if (sameSpelling) expect(fHw6.course).toBe(hw6!.course);
    else expect(fHw6.course, "guard: the feed spells the class differently from main").not.toBe(hw6!.course);
    let r = scan(b.R, b.R.emptyRadar(), first, t0);
    r = b.R.mergeScan(r, feed0, t0 + 1000, { via: "feed", covers: FEED_ALL });
    // HW6 is submitted (Monday 2:30 PM); 3 h after the first read (main's status cache has run out)
    course(seed, "ACCT").assignments.find((a) => a.name === HW6)!.submitted = { day: 0, at: "14:30" };
    const t1 = t0 + 3 * HOUR;
    vi.setSystemTime(t1);
    r = b.R.mergeScan(r, await feed(t1), t1, { via: "feed", covers: FEED_ALL }); // the feed lands first
    const read = await b.CD.dueRead(b.portal, t1, { ask: true } as Opts);
    expect(titles(read.covers.turnedIn ?? []), "guard: D2L reports HW6 turned in").toContain(HW6);
    expect(titles(read.items), "guard: main does not list HW6").not.toContain(HW6);
    const t2 = t1 + 1000;
    r = scan(b.R, r, read, t2);
    return { b, r, t2, feed };
  }
  /** Every way the radar could still put HW6 in front of the student at `t`. */
  function never(R: Mods["R"], r: RadarT, t: number, when: string) {
    const listed = titles(R.listDue(r, t, 7));
    const line = R.dueLine(r, t, 7);
    expect(listed, `${when}: HW6 is listed this week (the card; dueLine "${line}" counts ${listed.length})`).not.toContain(HW6);
    expect(titles(R.upcoming(r, t)), `${when}: HW6 is upcoming`).not.toContain(HW6);
    expect(titles(R.pastDue(r, t)), `${when}: HW6 is past due`).not.toContain(HW6);
    const a = R.pendingAlerts(r, t).filter((x) => x.item.title === HW6);
    expect(a.map((x) => x.why.join("+")), `${when}: HW6 gets an alert ("${a.length ? R.alertLine(a, t) : ""}")`).toEqual([]);
    // App's nudges (weekNudge, backNudge) read shown(radar.items); an item kept as done must at least not be open
    const nudged = R.shown(r.items).filter((x) => x.title === HW6 && R.doneNow(x, t) !== true);
    expect(nudged.map((x) => x.title), `${when}: HW6 goes to the nudges as open work`).toEqual([]);
  }

  it("the feed spells the class differently from main (the fake's LOCATION): HW6 is not listed, alerted or nudged, now or after a later feed scan", async () => {
    const { b, r, t2, feed } = await turnedInWhileFeedLists(false);
    never(b.R, r, t2, "right after D2L said turned in");
    const t3 = t2 + HOUR; // past DONE_TRUSTED_MS: what D2L said 1 h ago is no longer "now"
    vi.setSystemTime(t3);
    const later = b.R.mergeScan(r, await feed(t3), t3, { via: "feed", covers: FEED_ALL });
    never(b.R, later, t3, "after a feed scan 1 h later");
  }, 90000);

  it("the feed spells the class like main: HW6 is not listed, alerted or nudged, now or after a later feed scan", async () => {
    const { b, r, t2, feed } = await turnedInWhileFeedLists(true);
    never(b.R, r, t2, "right after D2L said turned in");
    const t3 = t2 + HOUR;
    vi.setSystemTime(t3);
    const later = b.R.mergeScan(r, await feed(t3), t3, { via: "feed", covers: FEED_ALL });
    never(b.R, later, t3, "after a feed scan 1 h later");
  }, 90000);

  it("guard: a calendar event that only the feed lists stays on the card as an event, not counted as work", async () => {
    // Jake approved Dec 12 9:40 pm: feed events are not homework.
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const d2l = [item("Problem Set 2: Marketing Math", "Marketing Management", now + 2 * DAY)];
    let r = R.mergeScan(R.emptyRadar(), d2l, now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [...d2l, { title: "Guest founder visit", course: "Entrepreneurship and New Ventures 020 (Founderson)", due: "", due_iso: iso(now + 6 * DAY), kind: "event" }], now + 1000, { via: "feed", covers: FEED_ALL });
    r = R.mergeScan(r, d2l, now + 2000, { via: "d2l", covers: { ...d2lCovers(now + 2000), turnedIn: [] } });
    expect(titles(R.listDue(r, now + 2000, 7))).toContain("Guest founder visit");
    expect(R.listDue(r, now + 2000, 7).find((x) => x.title === "Guest founder visit")?.kind).toBe("event");
    expect(R.dueLine(r, now + 2000, 7)).toMatch(/^One thing this week/);
  });
});

// =====================================================================================================
describe("S1: fileBase64 on a slow download (the page fetch's abort)", () => {
  const ATTACH = /\/attachments\/520131$/;
  const fileUrl = (b: Awaited<ReturnType<typeof signedIn>>) => `${b.d2l.url}/d2l/api/le/1.100/${course(springSeed, "ACCT").ou}/dropbox/folders/52013/attachments/520131`;

  it("a 10 MB download that keeps arriving for 40 s completes (never cut off by a flat 25 s abort)", async () => {
    const b = await signedIn();
    const t: Trickle = { chunk: 250_000, everyMs: 1000, chunks: 40 };
    net.rules = [{ test: (p, via) => via === "milo" && ATTACH.test(p), trickle: t }];
    const r = await settle(b.D.fileBase64(b.portal, fileUrl(b)), 60000);
    const got = r.v ? Buffer.from(r.v, "base64").length : 0;
    expect(
      { how: r.how, bytes: got },
      `fileBase64 on a download still making progress (${(net.sent / 1e6).toFixed(1)} MB had arrived; ended after ${(r.ms / 1000).toFixed(1)} s with ${r.how === "ok" ? (r.v ? `${got} bytes` : "null") : r.how})`
    ).toEqual({ how: "ok", bytes: t.chunk * t.chunks });
  }, 120000);

  it("guard: a download that stalls after 1 MB still ends within about 25 to 35 s (null, or an error)", async () => {
    const b = await signedIn();
    const cap = b.D.PAGE_FETCH_ABORT_MS;
    net.rules = [{ test: (p, via) => via === "milo" && ATTACH.test(p), trickle: { chunk: 250_000, everyMs: 500, chunks: 40, stallAfter: 4 } }];
    const r = await settle(b.D.fileBase64(b.portal, fileUrl(b)), cap + 20000);
    expect(r.how, `a stalled download (${r.how === "hung" ? "never ended" : r.msg})`).not.toBe("hung");
    expect(r.ms, "it ends within about 35 s").toBeLessThanOrEqual(cap + 10000);
    if (r.how === "ok") expect(r.v).toBeNull();
  }, 90000);
});

// =====================================================================================================
describe("S2: a no-deadline joiner whose running read's full list fails", () => {
  /** A quick ask (ENGL's status reads slow); the joiner (`opts`) starts 0.5 s in; the full list then fails to build. */
  async function joinedFails(opts: Opts | undefined) {
    const seed = copy(springSeed);
    const b = await boot(seed);
    const engl = course(seed, "ENGL").ou;
    net.delays = [{ test: (p) => STATUS_GET.test(p) && p.includes(`/${engl}/`), ms: 6000 }];
    const quick = b.CD.dueRead(b.portal, b.now, { progress: () => {}, deadlineMs: 3000, later: () => {} } as unknown as Opts);
    await sleep(500);
    const join = settle(b.CD.dueRead(b.portal, b.now, opts), 40000);
    const q = await quick;
    net.breakBuild = true; // the status reads are still going: the full list, when they end, fails to build
    expect(q.pending, "guard: the quick read answered with items pending").toBeGreaterThan(0);
    const j = await join;
    expect(j.how, "the joiner ends").not.toBe("hung");
    return { b, q, j };
  }
  function neverSilent(b: Mods & { now: number }, q: Read, j: Awaited<ReturnType<typeof joinedFails>>["j"], who: string, show: (items: Read["items"]) => { title: string }[]) {
    if (j.how === "err") return; // main answers ok: false; the brief / first run say they couldn't read D2L
    const v = j.v!;
    const unsettled = new Set(titles(q.covers.checking ?? []));
    const shownDue = titles(show(v.items)).filter((t) => unsettled.has(t));
    expect(shownDue, `${who}: items whose status was never read are shown as due`).toEqual([]);
    const flagged = v.pending > 0 || (v as { failed?: unknown }).failed === true || (v as { error?: unknown }).error != null || (v as { partial?: unknown }).partial === true;
    expect(flagged, `${who}: the list is short of the unsettled items but says it is whole (pending ${v.pending})`).toBe(true);
  }

  it("the morning brief ({ ask: true }): morningBrief(r.items) never shows an item whose status was never read", async () => {
    const { b, q, j } = await joinedFails({ ask: true } as Opts);
    neverSilent(b, q, j, "the brief", (items) => {
      const m = b.R.morningBrief(items, b.now);
      return [...m.week, ...m.pastDue];
    });
  }, 90000);

  it("the first run (no options): weekOf(items) never shows an item whose status was never read", async () => {
    const { b, q, j } = await joinedFails(undefined);
    const { weekOf } = await import("../src/renderer/firstRunCore");
    neverSilent(b, q, j, "the first run", (items) => weekOf(items, b.now));
  }, 90000);
});

// =====================================================================================================
describe("nit: the card's NEW badge when checkAlerts runs in the same millisecond", () => {
  it("an assignment really added keeps NEW after its 'New in D2L' alert at the very ms it came in", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const base = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * HOUR), item("Problem Set 2: Marketing Math", "MARK", now + 2 * DAY)];
    let r = R.mergeScan(R.emptyRadar(), base, now, { via: "d2l", covers: d2lCovers(now) });
    const t1 = now + 3 * HOUR;
    r = R.mergeScan(r, [...base, item("Homework 7: Payroll", "ACCT", t1 + 3 * DAY)], t1, { via: "d2l", covers: d2lCovers(t1) });
    const x = () => r.items.find((i) => i.title === "Homework 7: Payroll")!;
    expect(R.cardBadges(r, x(), t1), "guard: NEW before the alert").toContain("new");
    const { shown, radar } = R.alertBatch(r, t1, 5); // checkAlerts, the same ms as the ingest
    expect(shown.find((a) => a.item.title === "Homework 7: Payroll")?.why, "guard: it was alerted as new").toContain("new");
    r = radar;
    expect(R.cardBadges(r, x(), t1), `NEW lost: warned.new (${x().warned.new}) equals firstSeen (${x().firstSeen}), which reads as "already there"`).toContain("new");
    expect(R.cardBadges(r, x(), t1 + 60e3), "a minute later too").toContain("new");
  });

  it("guard: an item from the first scan never gets NEW", async () => {
    vi.resetModules();
    const R = await import("../src/renderer/radar");
    const now = MON_NOON.getTime();
    const base = [item("Excel Lab 4: Conditional Functions", "BIS", now + 6 * HOUR)];
    let r = R.mergeScan(R.emptyRadar(), base, now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, base, now + HOUR, { via: "d2l", covers: d2lCovers(now + HOUR) });
    expect(R.cardBadges(r, r.items[0], now + HOUR)).not.toContain("new");
  });
});

// =====================================================================================================
describe("nit: the total App hands the conversation while items are unsure (source shape)", () => {
  it("showRadarList's convo.note does not state all.length as the total without the items still being checked", () => {
    const src = code(APP());
    const from = src.indexOf("const showRadarList = (");
    expect(from, "guard: showRadarList is found").toBeGreaterThan(0);
    const body = src.slice(from, src.indexOf("const askRadar = (", from));
    const at = body.indexOf("convo.note(");
    expect(at, "guard: showRadarList notes the list for the conversation").toBeGreaterThan(0);
    const note = callText(body, at);
    expect(note, `convo.note(${note.replace(/\s+/g, " ").slice(0, 200)}): the total is the full count even while items are unsure`).toMatch(/checking|unsure|pending/i);
  });
});
