// W3 (deadlines), round 9: the round-8 reviewer's findings on PR #177 at 1385f1e, each as a behavior test against the
// spring fake D2L (evals/fakeD2L/seedSpring.ts) and its calendar feed (feed.ics, read with school.ts parseIcs) through
// Milo's real code (classData.dueRead, radar.ts, school.ts, nudges.ts), or, where there is no harness (App.tsx,
// FirstRun.tsx, home/HomeApp.tsx, home/WeekPanel.tsx, RadarCard.tsx are React components and vitest runs in plain
// Node), by reading their source, as in rounds 4 to 8.
//
// The principle: a wrong answer is worse than a slow one. While an item's status is unknown, or D2L says it is turned
// in, Milo never states a count, says "Nothing due" or "all caught up", or lists, alerts or nudges about the work.
// Jake's decisions: J1 feed-only users get neutral wording ("On your calendar: ..."), never "Heads up", "Want to start
// it?" or "not turned in", and no "Start" offers. J2 calendar events that aren't work are not counted or alerted as
// homework (they may show on the card as events).
//
// B1  Home still uses the cut list. Repro: Truth8's ENGL 9 s discussion chain (the first answer: pending 1, nothing
//     this week). The stat tile shows "0 DUE THIS WEEK" (HomeApp.tsx:835), the week panel says "Nothing due this week.
//     You're clear." (HomeApp.tsx:738 -> WeekPanel.tsx:140), a class page says "Nothing due right now." (HomeApp.tsx:
//     1145 -> ClassPage :2367), the nav badge counts the cut list (:599). Nits: the frog is "happy" (:511), ExamNight's
//     "N other things hidden" counts the cut list (:705), the later-list handler has no freshness guard (an older full
//     list overwrites a newer load). What Milo did (:2030) counts Milo's own actions, not the due list (guard only).
// B2  A close-only quiz gives "all caught up". "Quiz 9: Networks": no due date, Availability Ends Wednesday 11:59 PM,
//     not taken. Contract: it is work, worded "closes Wednesday", never "is due"; feed only, it is counted and alerted
//     in neutral words ("On your calendar: Quiz 9 closes Wednesday ..."); never "Nothing due" / "caught up" while one
//     exists. (The portal half, calendarDue listing EventType 3 quiz events with no due event, conflicts with Truth8's
//     guard "D2L's due list has Quiz 4, not Quiz 9" (line 708; 704 at 1385f1e): see the round-9 report. Only its pure
//     radar half is pinned here.)
// B3  codeMatch when the same title is in two classes at the same minute ("Quiz 1" in ACCT and MARK, Sunday 11:59 PM;
//     the feed's LOCATION "ACCT 20353" / "MARK 30153", "MANA 30153", or empty; cross-listed "INSC 30153" vs D2L's
//     "Accounting Information Systems"). Contract: a feed code is matched against D2L's own course codes (courses()
//     has `code`; the fake's OrgUnit.Code is "ACCT20353-030"), carried through the due items as `code` (classData ->
//     IPC -> radar); a code match is exact on subject + number; with no exact code, only classes whose subject doesn't
//     disagree; an empty LOCATION with two candidates: no merge, but never "couldn't check" forever and never a
//     duplicate row of a turned-in item.
// B4  The work-word rule: event words first (review session, (exam|midterm|final|test|quiz) review, study session /
//     hall / group, office hours, party, social, orientation, kickoff, workshop, fair, open house, pickup, report card,
//     cancelled, no class, break, holiday, last day to, guest, speaker, visit, fireside, contest, exam week, finals
//     week); then work words (due, exam, midterm, quiz, test + number, final exam / paper / project / draft, paper,
//     essay, assignment, homework, problem set(s), problems, lab + number / lab report / lab practical, presentation,
//     project + number / proposal / milestone, rough / first / final draft, reflection, discussion, reading(s),
//     reading response / log / check, response, worksheet, case study, peer review, bibliography, portfolio,
//     deliverable, submission, chapter / ch. + number + reading | problems, speech + number); anything else is an
//     event. A work word always wins: any title containing one (paper, project, lab, draft, report, journal, due, quiz, homework...) is work, except an exam-review phrase.
// B5  With a portal, a feed-only work event with no turn-in (an in-class exam, a speech) is shown on the card and said
//     in a separate neutral line ("Also on your calendar: Exam 2 (in class), tomorrow 9:30 AM."), never counted, never
//     "couldn't check", never past due, never "Heads up ... start it", never a Start button.
// Should-fix
//  FR FirstRun.tsx:248-249: a full list landing during the course read-out is not overwritten by the cut week.
//  CB school.ts:186: a close event folds only into a due event of the same run of the item, not one 20 days ago.
//  UL school.ts:189: an empty LOCATION: two classes' "Quiz 1" at the same minute stay two items (the UID differs).
//  PD radar.ts:587 + :573: never "Nothing due this week. You're all caught up." with "Also past due: X".
//  BN nudges.ts:55-62 + App.tsx:7692: feed-only users get no "Start Homework 6" button from the welcome-back nudge.
//  CodeQL: Truth8's incomplete escaping (lines 274 and 458) is replaced there by full escape helpers.
//
// The clock is pinned (Date only; timers are real). The D2L page is played without Electron (FakeWin runs the
// JavaScript Milo sends against the fake), as in rounds 4 to 8.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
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

const APP = () => readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
const FIRST_RUN = () => readFileSync(new URL("../src/renderer/FirstRun.tsx", import.meta.url), "utf8");
const HOME_APP = () => readFileSync(new URL("../src/renderer/home/HomeApp.tsx", import.meta.url), "utf8");
const WEEK_PANEL = () => readFileSync(new URL("../src/renderer/home/WeekPanel.tsx", import.meta.url), "utf8");
const CARD = () => readFileSync(new URL("../src/renderer/RadarCard.tsx", import.meta.url), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
/** The source between `from` and `to` (both must be found). */
function slice(src: string, from: string, to: string, what: string): string {
  const a = src.indexOf(from);
  expect(a, `guard: ${what} is found`).toBeGreaterThan(0);
  const b = src.indexOf(to, a + from.length);
  expect(b, `guard: the end of ${what} is found`).toBeGreaterThan(a);
  return src.slice(a, b);
}
/** A top-level function's source: from `function name(` to the next top-level function or export (or the end). */
function fnBody(src: string, name: string): string {
  const a = src.indexOf(`function ${name}(`);
  expect(a, `guard: function ${name} is found`).toBeGreaterThan(0);
  const ends = ["\nfunction ", "\nexport ", "\nconst "].map((m) => src.indexOf(m, a + 10)).filter((i) => i > a);
  return src.slice(a, ends.length ? Math.min(...ends) : undefined);
}
/** Source with every "…" and '…' string blanked out (same length, so indices line up). */
const blankStrings = (s: string) => s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => " ".repeat(m.length));
/** Every regex metacharacter escaped (a full escape, for building a RegExp from a name). */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `const id = …;` (or `const id: Type = …;`) in src (its first statement). */
function defOf(src: string, id: string): string {
  const m = new RegExp(`\\b(?:const|let)\\s+${escapeRe(id)}\\s*(?::[^=;]+)?=(?!=)`).exec(src);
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
/** Reads whether D2L's list is whole (main's `pending`, "still checking", unsure): any identifier naming it. */
const PENDING = /\b\w*(?:pending|Pending|checking|Checking|whole|Whole|partial|Partial|unsure|Unsure)\w*\b/;
/** The JSX element `<Tag … />` (or up to its first `>` line end), as source. */
function elementOf(src: string, tag: string): string {
  const a = src.indexOf(`<${tag}`);
  expect(a, `guard: <${tag}> is found`).toBeGreaterThan(0);
  const b = src.indexOf("/>", a);
  expect(b, `guard: the end of <${tag}> is found`).toBeGreaterThan(a);
  return src.slice(a, b + 2);
}

// =====================================================================================================
describe("B1: Home reads the cut list (pending) everywhere it counts or says 'Nothing due'", () => {
  /** Truth8's repro: only Response 6 (ENGL topic, due tomorrow 9 AM, not posted in) is due this week; every other ENGL
   *  item is moved three weeks out and the other classes are left out. ENGL's discussion GETs take 9 s each: the first
   *  answer (HomeApp's no-option read: window.milo.d2lDue(portal) -> dueRead(portal, now, { later })) is cut. */
  it("guard (the repro): the first answer has pending 1 and nothing this week (what Home shows until the full list lands)", async () => {
    const seed = copy(springSeed);
    const engl = course(seed, "ENGL");
    engl.assignments = engl.assignments.map((a) => (a.due && a.due !== "today" && a.due.day >= 0 ? { ...a, due: { day: a.due.day + 21, at: a.due.at } } : a));
    seed.courses = [engl];
    const b = await boot(seed);
    net.delays = [{ test: (p) => p.includes(`/${engl.ou}/discussions/`), ms: 9000 }];
    const r = await b.CD.dueRead(b.portal, b.now, { later: () => {} } as Opts);
    const { weekOf } = await import("../src/renderer/firstRunCore");
    expect(r.pending, "guard: the first answer left Response 6's status unread").toBe(1);
    expect(titles(weekOf(r.items, b.now)), "guard: nothing this week in the first answer (Home's thisWeek is empty)").toEqual([]);
    expect(titles(r.items)).not.toContain(RESP6);
  }, 120000);

  const home = () => {
    const src = code(HOME_APP());
    return { src, body: slice(src, "export default function HomeApp", "function ApprovalCard", "HomeApp") };
  };

  it("HomeApp.tsx:835: the stat tile never shows '0 DUE THIS WEEK' (or any count) while pending", () => {
    const { body } = home();
    const at = body.indexOf("<span>DUE THIS WEEK</span>");
    expect(at, "guard: the DUE THIS WEEK tile is found").toBeGreaterThan(0);
    const b = body.lastIndexOf("<b>", at);
    const expr = body.slice(b + 3, body.indexOf("</b>", b));
    expect(says(expr, body, PENDING), `the DUE THIS WEEK tile counts the cut list ("0 DUE THIS WEEK" while D2L is still reading): <b>${expr.trim()}</b>`).toBe(true);
  });

  it("HomeApp.tsx:738 -> WeekPanel.tsx:140: the week panel never says 'Nothing due this week. You're clear.' while pending", () => {
    const { body } = home();
    const el = elementOf(body, "WeekPanel");
    expect(el, `HomeApp hands WeekPanel the cut list with no word that it is cut: ${el.replace(/\s+/g, " ")}`).toMatch(PENDING);
    const wp = code(WEEK_PANEL());
    const at = wp.indexOf("\"Nothing due this week. You're clear.\"");
    expect(at, "guard: WeekPanel's 'Nothing due this week. You're clear.' is found").toBeGreaterThan(0);
    const near = blankStrings(wp).slice(Math.max(0, at - 700), at);
    expect(near, "WeekPanel says 'Nothing due this week. You're clear.' with no check that D2L's list is whole").toMatch(PENDING);
  });

  it("HomeApp.tsx:1145 -> ClassPage :2367: a class with items still being read never says 'Nothing due right now.'", () => {
    const { src, body } = home();
    const el = elementOf(body, "ClassPage");
    expect(el, `HomeApp hands ClassPage the cut list with no word of what is still being read: ${el.replace(/\s+/g, " ").slice(0, 300)}`).toMatch(PENDING);
    const page = fnBody(src, "ClassPage");
    const at = page.indexOf("Nothing due right now.");
    expect(at, "guard: ClassPage's 'Nothing due right now.' is found").toBeGreaterThan(0);
    const near = blankStrings(page).slice(Math.max(0, at - 600), at);
    expect(near, "ClassPage says 'Nothing due right now.' with no check that the class has nothing still being read").toMatch(PENDING);
  });

  it("HomeApp.tsx:599: the Today nav badge never counts the cut list as the whole list", () => {
    const { body } = home();
    const badge = slice(body, "<span>Today</span>", "</button>", "the Today nav button");
    expect(badge, "guard: the badge is found").toMatch(/<em>/);
    expect(says(badge, body, PENDING), `the Today badge counts the cut list: ${badge.replace(/\s+/g, " ").trim()}`).toBe(true);
  });

  it("nit HomeApp.tsx:511: the frog is not 'happy' (nothing due) while pending", () => {
    const { body } = home();
    const mood = defOf(body, "heroMood");
    expect(mood, "guard: heroMood is found").not.toBe("");
    const m = mood.match(/:\s*([^:?]*?)\s*\?\s*"happy"/);
    expect(m, "guard: heroMood's 'happy' branch is found").not.toBeNull();
    expect(says(m![1], body, PENDING), `the frog is "happy" from the cut list: ${m![1].trim()} ? "happy"`).toBe(true);
  });

  it("nit HomeApp.tsx:705: ExamNight's 'N other things hidden' never counts the cut list", () => {
    const { body } = home();
    const el = slice(body, "<ExamNight", "/>", "the ExamNight element");
    const m = el.match(/hidden=\{([\s\S]*?)\}\s*\n/);
    expect(m, "guard: ExamNight's hidden count is found").not.toBeNull();
    expect(says(m![1], body, PENDING), `ExamNight's hidden count is the cut list's: hidden={${m![1].trim()}}`).toBe(true);
  });

  it("guard (nit :2030): What Milo did's 'THIS WEEK' counts Milo's own actions, not the due list", () => {
    const did = fnBody(code(HOME_APP()), "DidPage");
    const week = defOf(did, "week");
    expect(week, "guard: DidPage's week is found").not.toBe("");
    expect(week).toMatch(/\bacts\b/);
    expect(week).not.toMatch(/\bdue\b/);
  });

  it("nit: the later-list handler has a freshness guard (an older full list never overwrites a newer load)", () => {
    const { body } = home();
    const handler = slice(body, "M.onD2lDueLater", "useEffect(", "HomeApp's full-list handler");
    const set = handler.indexOf("setDue(");
    expect(set, "guard: the handler sets the list").toBeGreaterThan(0);
    const before = handler.slice(0, set);
    expect(/\bif\s*\(|\?\s|&&|\breturn\b/.test(before) && /\.current\b|seq|stamp|fresh|newer|older|\bgen\b|token|startedAt|\bat\b/i.test(before), `the full list always replaces what Home shows, even after a newer load: ${handler.replace(/\s+/g, " ").trim()}`).toBe(true);
  });
});

// =====================================================================================================
describe("B2: a close-only quiz is work ('closes Wednesday'), never 'Nothing due' or 'caught up'", () => {
  const Q4 = "Quiz 4: Spreadsheets"; // due tomorrow 11:59 PM, closes 11 days later
  const Q9 = "Quiz 9: Networks"; // no due date, closes Wednesday 11:59 PM
  const BIS = "Business Information Systems";
  const WED = MON_NOON.getTime() + 2 * DAY + 11 * HOUR + 59 * 60e3;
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
    expect(text, "guard: Quiz 9 only has a close event").toContain(`SUMMARY:${Q9} - Availability Ends`);
    expect(text).not.toContain(`SUMMARY:${Q9} - Due`);
    return { b, text };
  }
  const notDueWords = (line: string) => line.match(/Quiz 9: Networks[^.]*?(\bis due\b|, due\b|\bdue (today|tomorrow|mon|tue|wed|thu|fri|sat|sun))/i);

  it("feed only: Quiz 9 is counted in 'what's due this week', worded 'closes'", async () => {
    const { b, text } = await closing();
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(text, b.now), b.now, { via: "feed", covers: FEED_ALL });
    const t = b.now + 1000;
    const rows = b.R.listDue(r, t, 7);
    expect(titles(rows), "guard: Quiz 9 is on the card").toContain(Q9);
    const work = rows.filter((x) => x.kind !== "event");
    const line = b.R.dueLine(r, t, 7);
    expect(countOf(line), `the count leaves out a quiz that closes Wednesday ("${line}"; work: ${titles(work).join(", ")})`).toBe(work.length);
    expect(notDueWords(line)?.[0] ?? "", "a close-only quiz is said as 'due'").toBe("");
  }, 90000);

  it("feed only: Quiz 9 is alerted in neutral words: 'On your calendar: Quiz 9 ... closes Wednesday', never 'is due'", async () => {
    const { b, text } = await closing();
    const r = b.R.mergeScan(b.R.emptyRadar(), b.S.parseIcs(text, b.now), b.now, { via: "feed", covers: FEED_ALL });
    const t = b.now + 1000;
    const a = b.R.pendingAlerts(r, t).filter((x) => x.item.title === Q9);
    expect(a.map((x) => x.item.title), "no alert for a quiz that closes in two days (feed only)").toEqual([Q9]);
    const line = b.R.alertLine(a, t);
    expect(line, "the close-only alert").toMatch(/^On your calendar: Quiz 9: Networks\b[^.]*\bcloses (?:on )?Wednesday\b/);
    expect(line).not.toMatch(/\bis due\b|\bdue Wednesday\b/i);
    expect(line, "J1: feed-only alerts stay neutral").not.toMatch(FORBIDDEN);
  }, 90000);

  it("pure, feed only: a week whose only work is Quiz 9 never says 'Nothing due' or 'caught up'", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [{ ...feedItem(Q9, BIS, WED), kind: "closes" }], now, { via: "feed", covers: FEED_ALL });
    const line = R.dueLine(r, now + 1000, 7);
    expect(line, "Quiz 9 closes Wednesday, and Milo says nothing is due").not.toMatch(/nothing due|caught up/i);
    expect(countOf(line)).toBe(1);
    expect(line).toMatch(/Quiz 9: Networks[^.]*\bcloses (?:on )?Wednesday/);
    expect(notDueWords(line)?.[0] ?? "").toBe("");
  });

  it("pure, with a portal: D2L lists Quiz 9 (close only, read as not taken): counted, worded 'closes', never 'Nothing due'", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [{ ...item(Q9, BIS, WED), kind: "closes" }], now, { via: "d2l", covers: d2lCovers(now) });
    const t = now + 1000;
    const line = R.dueLine(r, t, 7);
    expect(line, "D2L read Quiz 9 as not taken, and Milo says nothing is due").not.toMatch(/nothing due|caught up/i);
    expect(countOf(line)).toBe(1);
    const a = alertsWithPortal(R, r, t).filter((x) => x.item.title === Q9);
    expect(a.map((x) => x.item.title), "no alert for an open quiz that closes in two days").toEqual([Q9]);
    const al = R.alertLine(a, t);
    expect(al).toMatch(/\bcloses (?:on )?Wednesday\b/);
    expect(al).not.toMatch(/\bis due\b/);
  });
});

// =====================================================================================================
describe("B3: the same title in two classes at the same minute (Quiz 1 in ACCT and MARK, Sunday 11:59 PM)", () => {
  const SUN = MON_NOON.getTime() + 6 * DAY + 11 * HOUR + 59 * 60e3;
  const ACCT = "Fundamentals of Accounting";
  const MARK = "Marketing Management";
  const isAcctQ1 = (x: { title: string; course: string }) => x.title === "Quiz 1" && !/marketing|^MARK|^MANA/i.test(x.course);

  /** ACCT Quiz 1 (taken: D2L says turned in) and MARK Quiz 1 (not taken), both due Sunday 11:59 PM; no plain events.
   *  D2L reads at noon; then the feed (LOCATION rewritten), D2L, the feed again, each 1 s apart. */
  async function twoQuiz1(relocate: (name: string) => string) {
    const seed = copy(springSeed);
    for (const c of seed.courses) c.events = [];
    course(seed, "ACCT").quizzes.push({ id: 72091, name: "Quiz 1", due: { day: 6, at: "23:59" }, minutes: 15, attempts: 1, description: "Chapter 1.", questions: [{ text: "A question." }], taken: { day: 0, at: "08:00" } });
    course(seed, "MARK").quizzes.push({ id: 72092, name: "Quiz 1", due: { day: 6, at: "23:59" }, minutes: 15, attempts: 1, description: "Chapter 1.", questions: [{ text: "A question." }] });
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(read.covers.turnedIn?.filter((x) => x.title === "Quiz 1").map((x) => x.course), "guard: D2L says ACCT's Quiz 1 is turned in").toEqual([expect.stringMatching(/accounting/i)]);
    expect(read.items.filter((x) => x.title === "Quiz 1").map((x) => x.course), "guard: D2L lists MARK's Quiz 1").toEqual([expect.stringMatching(/marketing/i)]);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const base = b.R.dueLine(r, t0 + 500, 7);
    const text = (await b.feedText()).replace(/^LOCATION:(.*)$/gm, (_m, loc: string) => `LOCATION:${icsText(relocate(loc.replace(/\\([,;\\])/g, "$1")))}`);
    expect((text.match(/^SUMMARY:Quiz 1 - Due\r?$/gm) ?? []).length, "guard: the feed has both Quiz 1s").toBe(2);
    const feed = (at: number) => b.S.parseIcs(text, at);
    const out: { r: RadarT; t: number; when: string }[] = [];
    r = b.R.mergeScan(r, feed(t0 + 1000), t0 + 1000, { via: "feed", covers: FEED_ALL });
    out.push({ r, t: t0 + 1500, when: "after the feed" });
    r = scan(b.R, r, read, t0 + 2000);
    r = b.R.mergeScan(r, feed(t0 + 3000), t0 + 3000, { via: "feed", covers: FEED_ALL });
    out.push({ r, t: t0 + 3500, when: "after D2L, then the feed again" });
    return { b, base, out, read };
  }
  function check(b: Awaited<ReturnType<typeof boot>>, base: string, out: { r: RadarT; t: number; when: string }[]) {
    expect(Number.isFinite(countOf(base)), `guard: D2L's own list states a count ("${base}")`).toBe(true);
    for (const { r, t, when } of out) {
      const line = b.R.dueLine(r, t, 7);
      expect(line, `${when}: "couldn't check" for a Quiz 1 D2L lists (or said is turned in)`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `${when}: the count ("${line}" vs D2L's "${base}")`).toBe(countOf(base));
      const q1 = b.R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1" && !b.R.isEvent(x));
      expect(q1.map((x) => x.course), `${when}: Quiz 1 rows on the card (MARK's only)`).toEqual([expect.stringMatching(/marketing/i)]);
      const listed = b.R.listDue(r, t, 7).filter(isAcctQ1);
      expect(listed.map((x) => `${x.title} (${x.course || "no class"})`), `${when}: ACCT's turned-in Quiz 1 is back as a card row with a Start button`).toEqual([]);
      for (const [who, a] of [
        ["pendingAlerts", b.R.pendingAlerts(r, t)],
        ["pendingAlerts with a portal", alertsWithPortal(b.R, r, t)],
      ] as const)
        expect(a.filter((x) => isAcctQ1(x.item)).map((x) => x.item.course), `${when}: ${who} warns about ACCT's turned-in Quiz 1`).toEqual([]);
      expect(b.R.shown(r.items).filter(isAcctQ1).map((x) => x.course), `${when}: ACCT's turned-in Quiz 1 goes to the nudges`).toEqual([]);
    }
  }

  it("classData carries D2L's own course code through the due items (courses().code, e.g. 'MARK30153-015')", async () => {
    const { read } = await twoQuiz1((n) => n);
    const codes = read.items.map((x) => `${x.title} (${x.course}): ${String((x as { code?: unknown }).code ?? "none")}`);
    const missing = codes.filter((c) => !/: [A-Z]{2,5}\d{3,5}/.test(c));
    expect(missing, "due items without D2L's course code (the radar can't match a feed's 'ACCT 20353' to the right class)").toEqual([]);
    const q1 = read.items.find((x) => x.title === "Quiz 1") as { code?: string } | undefined;
    expect(q1?.code, "MARK's Quiz 1 carries MARK's code").toMatch(/^MARK30153/);
  }, 90000);

  it("LOCATION 'ACCT 20353' / 'MARK 30153': each Quiz 1 matches its own class's code", async () => {
    const { b, base, out } = await twoQuiz1((n) => (n.startsWith("Fundamentals of Accounting") ? "ACCT 20353" : n.startsWith("Marketing Management") ? "MARK 30153" : n));
    check(b, base, out);
  }, 90000);

  it("LOCATION 'ACCT 20353' / 'MANA 30153' (no exact code: only the class whose subject doesn't disagree)", async () => {
    const { b, base, out } = await twoQuiz1((n) => (n.startsWith("Fundamentals of Accounting") ? "ACCT 20353" : n.startsWith("Marketing Management") ? "MANA 30153" : n));
    check(b, base, out);
  }, 90000);

  it("guard: LOCATION empty for both: never 'couldn't check' and never ACCT's turned-in Quiz 1 as a row (holds today only because school.ts:189 folds the feed's two Quiz 1s into one; must still hold once they are two)", async () => {
    const { b, base, out } = await twoQuiz1((n) => (n.startsWith("Fundamentals of Accounting") || n.startsWith("Marketing Management") ? "" : n));
    check(b, base, out);
  }, 90000);

  it("pure: D2L's codes; feed 'ACCT 20353' / 'MARK 30153' at the same minute: one row per class", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", ACCT, SUN), "ACCT20353-030"), coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Quiz 1", "ACCT 20353", SUN), feedItem("Quiz 1", "MARK 30153", SUN)], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    const line = R.dueLine(r, t, 7);
    expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course).sort(), `the feed's copies are extra rows ("${line}")`).toEqual([ACCT, MARK]);
    expect(line).not.toMatch(/couldn't check/i);
  });

  it("pure: D2L says ACCT's Quiz 1 is turned in; the feed ('ACCT 20353', same minute as MARK's) never brings it back", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const turnedIn = [coded({ title: "Quiz 1", course: ACCT, due_iso: iso(SUN) }, "ACCT20353-030")];
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn } });
    r = R.mergeScan(r, [feedItem("Quiz 1", "ACCT 20353", SUN), feedItem("Quiz 1", "MARK 30153", SUN)], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    expect(R.listDue(r, t, 7).filter(isAcctQ1).map((x) => `${x.title} (${x.course})`), `ACCT's turned-in Quiz 1 is back ("${R.dueLine(r, t, 7)}")`).toEqual([]);
    expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course)).toEqual([MARK]);
    expect(R.dueLine(r, t, 7)).not.toMatch(/couldn't check/i);
  });

  it("pure, cross-listed: the feed's 'INSC 30153' is D2L's 'Accounting Information Systems' (D2L's own code INSC30153)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const AIS = "Accounting Information Systems";
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", AIS, SUN), "INSC30153-010"), coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Quiz 1", "INSC 30153", SUN)], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    const line = R.dueLine(r, t, 7);
    expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course).sort(), `the cross-listed feed copy is an extra row ("${line}")`).toEqual([AIS, MARK]);
    expect(line).not.toMatch(/couldn't check/i);
  });

  it("pure: a code match is exact on subject + number ('MARK 30153' is Marketing Management's MARK30153, never Marketing Analytics' MARK40153)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const MA = "Marketing Analytics";
    // Analytics first: a match by the class's name alone ("mark" fits "marketing") would take whichever comes first
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", MA, SUN), "MARK40153-010"), coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: d2lCovers(now) });
    r = R.mergeScan(r, [feedItem("Quiz 1", "MARK 30153", SUN)], now + 1000, { via: "feed", covers: FEED_ALL });
    const t = now + 2000;
    const line = R.dueLine(r, t, 7);
    expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course).sort(), `the feed's 'MARK 30153' copy is an extra row ("${line}")`).toEqual([MA, MARK]);
    const fed = r.items.filter((x) => x.title === "Quiz 1" && x.sources?.feed != null).map((x) => x.course);
    expect(fed, "the feed's 'MARK 30153' Quiz 1 was taken as Marketing Analytics' (MARK40153), not Marketing Management's (MARK30153)").toEqual([MARK]);
  });

  it("pure: Marketing Management's Quiz 1 (MARK30153) is turned in; the feed's 'MARK 30153' never lands on Marketing Analytics' (MARK40153)", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const MA = "Marketing Analytics";
    const turnedIn = [coded({ title: "Quiz 1", course: MARK, due_iso: iso(SUN) }, "MARK30153-015")];
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", MA, SUN), "MARK40153-010")], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn } });
    r = R.mergeScan(r, [feedItem("Quiz 1", "MARK 30153", SUN)], now + 1000, { via: "feed", covers: FEED_ALL });
    const fed = r.items.filter((x) => x.title === "Quiz 1" && x.sources?.feed != null).map((x) => x.course);
    expect(fed, "the feed's copy of a turned-in MARK30153 Quiz 1 was folded into Marketing Analytics' open Quiz 1").toEqual([]);
    expect(R.listDue(r, now + 2000, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course)).toEqual([MA]);
  });

  it("pure: an empty LOCATION, both D2L Quiz 1s open (ACCT and MARK): no merge, but never 'couldn't check' and no extra rows", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", ACCT, SUN), "ACCT20353-030"), coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: d2lCovers(now) });
    for (const at of [now + 1000, now + 3000]) {
      r = R.mergeScan(r, [feedItem("Quiz 1", "", SUN), feedItem("Quiz 1", "", SUN)], at, { via: "feed", covers: FEED_ALL });
      const t = at + 500;
      const line = R.dueLine(r, t, 7);
      expect(line, `"couldn't check" for two Quiz 1s D2L itself lists ("${line}")`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `the count ("${line}")`).toBe(2);
      expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course || "no class").sort(), "Quiz 1 rows").toEqual([ACCT, MARK]);
      r = R.mergeScan(r, [coded(item("Quiz 1", ACCT, SUN), "ACCT20353-030"), coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], at + 1000, { via: "d2l", covers: d2lCovers(at) });
    }
  });

  it("guard: an empty LOCATION, ACCT's Quiz 1 turned in: never 'couldn't check', never ACCT's turned-in Quiz 1", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const turnedIn = [coded({ title: "Quiz 1", course: ACCT, due_iso: iso(SUN) }, "ACCT20353-030")];
    let r = R.mergeScan(R.emptyRadar(), [coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], now, { via: "d2l", covers: { ...d2lCovers(now), turnedIn } });
    for (const at of [now + 1000, now + 3000]) {
      r = R.mergeScan(r, [feedItem("Quiz 1", "", SUN), feedItem("Quiz 1", "", SUN)], at, { via: "feed", covers: FEED_ALL });
      const t = at + 500;
      const line = R.dueLine(r, t, 7);
      expect(line, `"couldn't check" for Quiz 1s D2L already read ("${line}")`).not.toMatch(/couldn't check/i);
      expect(countOf(line), `the count ("${line}")`).toBe(1);
      expect(R.listDue(r, t, 7).filter((x) => x.title === "Quiz 1").map((x) => x.course || "no class"), "Quiz 1 rows (MARK's only: an empty-class copy may be ACCT's turned-in one)").toEqual([MARK]);
      r = R.mergeScan(r, [coded(item("Quiz 1", MARK, SUN), "MARK30153-015")], at + 1000, { via: "d2l", covers: { ...d2lCovers(at), turnedIn } });
    }
  });
});

// =====================================================================================================
describe("B4: the work-word rule (event words first, then work words, else an event): a table of titles", () => {
  /** Truth8's 46 rows (unchanged), then round 9's. Each is a plain calendar event of one D2L class (no " - Due"), each on
   *  its own day at 10:00 AM, in a feed that also has D2L's own "Homework 6 - Due". */
  const TRUTH8: [string, "work" | "event"][] = [
    ["Paper 2 Due", "work"],
    ["paper 2 due", "work"],
    ["DUE: Reading Log 4", "work"],
    ["Reading log due in class", "work"],
    ["Case Study 2 Due", "work"],
    ["Problem Set 4 due at noon", "work"],
    ["Project proposal due", "work"],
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
  const ROUND9: [string, "work" | "event"][] = [
    // the reviewer's events: an event word, or no work word (bare "final", "lab", "project", "draft", "report")
    ["Final Four watch party", "event"],
    ["Lab safety orientation", "work"],
    ["Project kickoff social", "work"],
    ["Draft day", "work"],
    ["Report card pickup", "work"],
    ["Midterm review session", "event"],
    ["Exam review session", "event"],
    // the reviewer's work
    ["Ch. 5 reading", "work"],
    ["Chapter 7 problems", "work"],
    ["Week 6 response", "work"],
    ["Peer review", "work"],
    ["Reading Response 4", "work"],
    ["Speech 2 (in class)", "work"],
    ["Response paper", "work"],
    // event words win over work words
    ["Final exam review session", "event"],
    ["Quiz review", "event"],
    ["Study session for Exam 2", "event"],
    ["Paper airplane contest", "work"],
    ["Finals week", "event"],
    ["Exam week", "event"],
    ["Last day to drop", "event"],
    ["Thanksgiving holiday", "event"],
    ["Writing workshop", "event"],
    ["Study group", "event"],
    // no work word: an event
    ["Final", "event"],
    ["Lab", "work"],
    ["Project", "work"],
    ["Journal club", "work"],
    ["Annual report", "work"],
    // work words
    ["Problem Set 3", "work"],
    ["Problems 4.1-4.12", "work"],
    ["Worksheet 4", "work"],
    ["Annotated bibliography", "work"],
    ["Portfolio", "work"],
    ["Final deliverable", "work"],
    ["Portfolio submission", "work"],
    ["Project 2", "work"],
    ["Rough draft", "work"],
    ["First draft", "work"],
    ["Final paper", "work"],
    ["Lab report", "work"],
    ["Readings for Week 3", "work"],
    ["Reading check 6", "work"],
    ["Case study: Tesla", "work"],
    ["Group presentation", "work"],
    ["Project proposal", "work"],
    ["Speech 1", "work"],
  ];
  const TABLE = [...TRUTH8, ...ROUND9];

  it(`guard: the table has 70+ titles, Truth8's 46 first`, () => {
    expect(TRUTH8).toHaveLength(46);
    expect(TABLE.length).toBeGreaterThanOrEqual(70);
    expect(new Set(TABLE.map(([t]) => t)).size, "guard: no title twice").toBe(TABLE.length);
  });

  it(`${TABLE.length} titles: work is work, events are events`, async () => {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const at = (i: number) => now + (i + 1) * DAY - 2 * HOUR; // day i+1, 10:00 AM
    const evs = [{ summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME }, ...TABLE.map(([t], i) => ({ summary: t, at: at(i), location: ACCT_NAME }))];
    const got = S.parseIcs(icsOf(evs), now);
    const byIso = new Map(got.map((x) => [x.due_iso, x]));
    const missing = TABLE.filter((_, i) => !byIso.get(iso(at(i))));
    expect(missing.map(([t]) => t), "guard: every title is read from the feed").toEqual([]);
    const isEv = (k?: string) => k === "event";
    const wrong = TABLE.map(([t, want], i) => ({ t, want, kind: byIso.get(iso(at(i)))!.kind })).filter((x) => isEv(x.kind) !== (x.want === "event")).map((x) => `"${x.t}": ${x.want}, read as kind "${x.kind}"`);
    expect(wrong, "titles read as the wrong kind (work hidden as an event, or an event counted as homework)").toEqual([]);
    expect(byIso.get(iso(now + 2 * DAY + 11 * HOUR + 59 * 60e3))?.kind, "guard: '- Due' is work").not.toBe("event");
  });
});

// =====================================================================================================
describe("B5: with a portal, an in-class exam D2L doesn't list: on the card, one neutral 'Also on your calendar' line", () => {
  const EXAM = "Exam 2 (in class)";
  const ALSO = "Also on your calendar:";
  /** ACCT's instructor event "Exam 2 (in class)" tomorrow 9:30 AM (no turn-in: D2L's due list never lists it); every
   *  other plain event removed. D2L reads at noon, then the feed. */
  async function inClass() {
    const seed = copy(springSeed);
    for (const c of seed.courses) c.events = [];
    course(seed, "ACCT").events = [{ id: 22072, title: EXAM, at: { day: 1, at: "09:30" } }];
    const b = await boot(seed);
    const t0 = b.now;
    const read = await b.CD.dueRead(b.portal, t0, { ask: true } as Opts);
    expect(titles(read.items), "guard: D2L's due list doesn't list the in-class exam").not.toContain(EXAM);
    let r = scan(b.R, b.R.emptyRadar(), read, t0);
    const base = b.R.dueLine(r, t0 + 500, 7);
    const feed = b.S.parseIcs(await b.feedText(), t0 + 1000);
    expect(feed.find((x) => x.title === EXAM)?.kind, "guard: the feed reads the exam as work").not.toBe("event");
    r = b.R.mergeScan(r, feed, t0 + 1000, { via: "feed", covers: FEED_ALL });
    return { b, r, base, t: t0 + 2000 };
  }
  const isExam = (x: { title: string }) => x.title === EXAM;

  it("radar.ts exports the line's start, 'Also on your calendar:'", async () => {
    const R = await pureRadar();
    expect(Object.values(R as Record<string, unknown>), "no 'Also on your calendar:' constant in radar.ts").toContain(ALSO);
  });

  it("shown on the card, said once in its own neutral line, never counted, never 'couldn't check'", async () => {
    const { b, r, base, t } = await inClass();
    expect(b.R.listDue(r, t, 7).filter(isExam).map((x) => x.title), "the in-class exam is not on the card").toEqual([EXAM]);
    const line = b.R.dueLine(r, t, 7);
    expect(line, `"I couldn't check" for an exam with no turn-in ("${line}")`).not.toMatch(/couldn't check/i);
    expect(countOf(line), `the exam is counted as due work ("${line}" vs D2L's "${base}")`).toBe(countOf(base));
    expect(titles(b.R.uncheckedIn(r, t, 7)), "the exam waits on a D2L check that never comes").not.toContain(EXAM);
    expect(line, `the separate neutral line ("${line}")`).toMatch(/Also on your calendar: Exam 2 \(in class\)(?: for [^,.]+)?, tomorrow (?:at )?9:30\sAM\./);
    expect(line.split(ALSO).length - 1, "said once").toBe(1);
  }, 90000);

  it("never alerted as 'Heads up ... start it', never nudged, never past due, never a Start button", async () => {
    const { b, r, t } = await inClass();
    expect(alertsWithPortal(b.R, r, t).filter((a) => isExam(a.item)).map((a) => a.why.join("+")), "a portal alert for the in-class exam").toEqual([]);
    const plain = b.R.pendingAlerts(r, t).filter((a) => isExam(a.item));
    if (plain.length) expect(b.R.alertLine(plain, t), "J1-style: an alert about it is neutral").not.toMatch(FORBIDDEN);
    expect(titles(b.R.shown(r.items)), "the exam goes to the nudges as open work").not.toContain(EXAM);
    const after = t + DAY; // tomorrow noon: the exam was at 9:30 AM
    expect(titles(b.R.pastDue(r, after)), "the exam is past due after it happens").not.toContain(EXAM);
    expect(b.R.dueLine(r, after, 7), "said as past due").not.toMatch(/past due: Exam 2 \(in class\)/);
    const row = b.R.listDue(r, t, 7).find(isExam);
    expect(row, "guard: the exam is on the card").toBeTruthy();
    if (!b.R.isEvent(row!)) {
      const src = code(CARD());
      const at = src.indexOf("rd-start");
      expect(at, "guard: the Start button is found").toBeGreaterThan(0);
      const gate = src.slice(Math.max(0, at - 500), at);
      expect(gate, `the card shows a Start button for work with no turn-in (its row is kind "${row!.kind}" and the card's Start gate is only isEvent)`).toMatch(/calendarOnly|feedOnly|noStart|startable|canStart|onCalendar|noTurnIn|turnIn|sources/);
    }
  }, 90000);
});

// =====================================================================================================
describe("FR: FirstRun's course read-out never overwrites a full list that landed during it", () => {
  /** The assignment at `pos` is guarded: inside an `if (…) {` block, after an inline `if (…)`, or a conditional value. */
  function guarded(src: string, pos: number): boolean {
    const stmtStart = Math.max(src.lastIndexOf(";", pos), src.lastIndexOf("{", pos), src.lastIndexOf("}", pos)) + 1;
    const stmtEnd = src.indexOf(";", pos);
    const stmt = src.slice(stmtStart, stmtEnd < 0 ? undefined : stmtEnd);
    if (/\bif\s*\(|\?|&&|\|\|/.test(stmt)) return true;
    let depth = 0;
    for (let i = pos - 1; i >= 0; i--) {
      const ch = src[i];
      if (ch === "}") depth++;
      else if (ch === "{") {
        if (depth === 0) return /\b(?:if\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|else)\s*$/.test(src.slice(Math.max(0, i - 300), i));
        depth--;
      }
    }
    return false;
  }

  it("FirstRun.tsx:248-249: data.current.week / whole are set from the first (cut) answer only if no full list landed", () => {
    const src = code(FIRST_RUN());
    const a = src.indexOf("const week = dr && dr.ok");
    expect(a, "guard: the read's week is found").toBeGreaterThan(0);
    const b = src.indexOf('setStep("reveal")', a);
    expect(b, "guard: the read ends at the reveal").toBeGreaterThan(a);
    for (const field of ["week", "whole"]) {
      const re = new RegExp(`data\\.current\\.${field}\\s*=(?!=)`, "g");
      re.lastIndex = a;
      const m = re.exec(src);
      expect(m && m.index < b, `guard: the read sets data.current.${field}`).toBe(true);
      expect(guarded(src, m!.index), `the course read-out sets data.current.${field} from the cut answer even when the full list (onD2lDueLater) landed during it: ${src.slice(m!.index, src.indexOf(";", m!.index) + 1)}`).toBe(true);
    }
  });
});

// =====================================================================================================
describe("CB + UL: parseIcs folding (school.ts:186, :189)", () => {
  it("school.ts:186: 'Participation Check - Due' 20 days ago never swallows a separate 'Participation Check - Availability Ends' Thursday", async () => {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const thu = now + 3 * DAY + 11 * HOUR + 59 * 60e3;
    const evs: Ev[] = [
      { summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME },
      { summary: "Participation Check - Due", at: now - 20 * DAY, location: ACCT_NAME },
      { summary: "Participation Check - Availability Ends", at: thu, location: ACCT_NAME },
    ];
    const got = S.parseIcs(icsOf(evs), now).filter((x) => x.title === "Participation Check");
    expect(got.map((x) => x.due_iso), "Thursday's close was folded into a due date 20 days ago and dropped").toEqual([iso(thu)]);
    expect(got[0]?.kind, "it is still not an event").not.toBe("event");
  });

  it("guard (Truth8 B5): a close 11 days after its own due date tomorrow still folds into it", async () => {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const due = now + DAY + 11 * HOUR + 59 * 60e3;
    const evs: Ev[] = [
      { summary: "Quiz 4: Spreadsheets - Due", at: due, location: "Business Information Systems" },
      { summary: "Quiz 4: Spreadsheets - Availability Ends", at: due + 11 * DAY, location: "Business Information Systems" },
    ];
    expect(S.parseIcs(icsOf(evs), now).filter((x) => x.title === "Quiz 4: Spreadsheets").map((x) => x.due_iso)).toEqual([iso(due)]);
  });

  it("school.ts:189: an empty LOCATION: two classes' 'Quiz 1 - Due' at the same minute stay two items (their UIDs differ)", async () => {
    vi.resetModules();
    const S = await import("../src/main/school");
    const now = MON_NOON.getTime();
    const sun = now + 6 * DAY + 11 * HOUR + 59 * 60e3;
    const evs: Ev[] = [
      { summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: "" },
      { summary: "Quiz 1 - Due", at: sun, location: "", uid: "372091@fake-d2l", url: "https://d2l.example.edu/d2l/le/calendar/220101/event/372091/detailsview" },
      { summary: "Quiz 1 - Due", at: sun, location: "", uid: "372092@fake-d2l", url: "https://d2l.example.edu/d2l/le/calendar/220102/event/372092/detailsview" },
    ];
    const got = S.parseIcs(icsOf(evs), now).filter((x) => x.title === "Quiz 1");
    expect(got.map((x) => x.due_iso), "two classes' Quiz 1 folded into one item").toEqual([iso(sun), iso(sun)]);
  });
});

// =====================================================================================================
describe("PD: never 'Nothing due this week. You're all caught up.' together with 'Also past due: X'", () => {
  it("radar.ts:587 + :573: a past-due, not-turned-in item and nothing this week", async () => {
    const R = await pureRadar();
    const now = MON_NOON.getTime();
    const r = R.mergeScan(R.emptyRadar(), [item(HW6, "Fundamentals of Accounting", now - DAY - HOUR)], now, { via: "d2l", covers: d2lCovers(now) });
    const line = R.dueLine(r, now + 1000, 7);
    expect(line, "guard: the past-due item is said").toMatch(/Also past due: Homework 6/);
    expect(line, `"all caught up" with work past due and not turned in ("${line}")`).not.toMatch(/caught up/i);
  });
});

// =====================================================================================================
describe("BN: the welcome-back nudge offers no Start button to a feed-only student (J1)", () => {
  const due = (now: number) => [{ title: HW6, course: ACCT_NAME, dueAt: now + 5 * HOUR, firstSeen: now - 10 * DAY }];

  it("nudges.ts:55-62: backNudge with { portal: false } has no 'start' action", async () => {
    vi.resetModules();
    const N = await import("../src/renderer/nudges");
    const now = MON_NOON.getTime();
    const bn = N.backNudge as (away: number, now: number, acts: { at: number; title: string }[], due: ReturnType<typeof due>, o?: { portal?: boolean }) => ReturnType<typeof N.backNudge>;
    const n = bn(2 * HOUR, now, [], due(now), { portal: false });
    expect(n, "guard: Homework 6 due in 5 hours gets a welcome-back nudge").not.toBeNull();
    expect(n!.actions, `a feed-only nudge offers "Start ${n!.start ?? ""}" ("${n!.text}")`).not.toContain("start");
    expect(n!.start).toBeUndefined();
    expect(n!.text, "J1: neutral words").not.toMatch(FORBIDDEN);
  });

  it("guard: with a portal, backNudge still offers Start", async () => {
    vi.resetModules();
    const N = await import("../src/renderer/nudges");
    const now = MON_NOON.getTime();
    const bn = N.backNudge as (away: number, now: number, acts: { at: number; title: string }[], due: ReturnType<typeof due>, o?: { portal?: boolean }) => ReturnType<typeof N.backNudge>;
    expect(bn(2 * HOUR, now, [], due(now), { portal: true })?.actions).toContain("start");
  });

  it("App.tsx:7177/7692: App tells backNudge whether there is a portal (its fifth argument)", () => {
    const src = code(APP());
    const a = src.indexOf("backNudge(");
    expect(a, "guard: App calls backNudge").toBeGreaterThan(0);
    let depth = 0;
    let i = a + "backNudge".length;
    const args: string[] = [];
    let cur = "";
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
        if (depth === 1) continue;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        depth--;
        if (depth === 0) {
          args.push(cur.trim());
          break;
        }
      } else if (ch === "," && depth === 1) {
        args.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    }
    expect(args.length, `App calls backNudge(${args.join(", ")}) with no word of whether there is a portal: a feed-only student gets "Start ${HW6.slice(0, 24)}"`).toBeGreaterThanOrEqual(5);
    expect(args[4]).toMatch(/portal/i);
  });
});
