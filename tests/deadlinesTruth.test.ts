// W3 (deadlines): Milo's real deadline code, graded against the spring fake D2L's truth (evals/fakeD2L/seedSpring.ts).
// Each test runs the exact path the radar, the morning brief and "what's due this week" use: classData.dueRead
// (what the brief and the radar get from main), radar.mergeScan / listDue / pastDue / pendingAlerts (the voice list
// and the alerts), and nudges.weekNudge (the crunch heads-up). The clock is pinned and the Mac is in Fort Worth's
// zone, so every "today" and "Wednesday" is the student's.
//
// The D2L page is played without Electron (FakeWin runs the JavaScript Milo sends, against the fake), exactly like
// tests/fakeD2L.test.ts. Chrome's extension is not connected.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import type { FakeD2LSeed, SeedCourse } from "../evals/fakeD2L/seed";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

// ---------- the hidden D2L page, played without Electron ----------
const jar = vi.hoisted(() => ({ cookie: "", base: "" }));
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
        const here = this.url || jar.base;
        const pageFetch = (input: string, init: RequestInit = {}) => {
          const headers = new Headers(init.headers);
          if (jar.cookie) headers.set("cookie", jar.cookie);
          return fetch(new URL(String(input), here), { ...init, headers, redirect: "follow" });
        };
        const run = new Function("fetch", "location", "localStorage", "btoa", `return (${js});`);
        return run(pageFetch, { host: new URL(here).host }, { getItem: () => "fake-xsrf" }, btoa);
      },
    };
    async loadURL(url: string) {
      let at = url;
      for (let i = 0; i < 5; i++) {
        const r = await fetch(at, { redirect: "manual", headers: jar.cookie ? { cookie: jar.cookie } : {} });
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
vi.mock("../src/main/bridge", () => ({ bridgeConnected: () => false, call: async () => null })); // Chrome's extension: not connected
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

const MON_NOON = new Date("2027-02-22T18:00:00Z"); // Monday Feb 22, noon in Fort Worth (the spring seed's "now")
const MON_11AM = new Date("2027-02-22T17:00:00Z");
const HW6 = "Homework 6: Inventory and Cash";
const HW3 = springTruth.overdue[0]; // "Homework 3: Adjusting Entries": 6 days late, not turned in
const copy = (s: FakeD2LSeed): FakeD2LSeed => JSON.parse(JSON.stringify(s));

/** A fresh Milo (no cached class read, empty radar) talking to a fresh fake D2L at `now`. */
async function boot(seed: FakeD2LSeed, now: Date) {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(now);
  const d2l: FakeD2L = await startFakeD2L({ seed, now });
  open.push(d2l);
  jar.base = d2l.url;
  jar.cookie = await fakeLogin(d2l.url, "jordan.example");
  const CD = await import("../src/main/classData");
  const R = await import("../src/renderer/radar");
  return { d2l, portal: `${d2l.url}/d2l/home`, CD, R, now: now.getTime() };
}
const open: FakeD2L[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
  vi.useRealTimers();
});

/** The morning brief's list. App.startBrief counts EVERY item dueRead hands it (via the milo:d2l-due IPC) that is
 *  due after now - 6 h and before now + 7 days; it never looks at `done`. So the brief is only right if dueRead
 *  itself never hands it turned-in work as due. (If the builder moves the brief onto a shared pure helper instead,
 *  call that helper here; do not loosen the outcome: 12 items, no HW6.) */
const briefOf = (items: { title: string; due_iso?: string }[], now: number) =>
  items.filter((x) => {
    const t = x.due_iso ? new Date(x.due_iso).getTime() : NaN;
    return !isNaN(t) && t > now - 6 * 3600e3 && t < now + 7 * 86400e3;
  });
const titles = (xs: { title: string }[]) => xs.map((x) => x.title).sort();

describe("W3 deadlines vs the spring truth", () => {
  // Failure 1: turned-in work stays "due". dueRead keeps every future item whatever its turn-in status
  // (classData.ts dueRead), knows turn-in status only from a class read in the last 5 min, the radar trusts it
  // 30 min (radar.ts DONE_TRUSTED_MS), and the brief ignores it (App.tsx startBrief).
  it("turned-in work is never 'due': not in the week list, the brief says 12, voice and brief agree", async () => {
    const seed = copy(springSeed);
    const acct = seed.courses.find((c: SeedCourse) => c.code.startsWith("ACCT"))!;
    acct.assignments.find((a) => a.name === HW6)!.submitted = { day: -1, at: "20:00" }; // turned in last night, due Wednesday
    const { portal, CD, R, now, d2l } = await boot(seed, MON_NOON);
    const truth = [...springTruth.dueThisWeek, ...springTruth.testsThisWeek].filter((t) => t !== HW6);
    expect(truth.length).toBe(12);

    // cold: the normal path (the radar's 3-hourly scan, the morning brief), no class read in the last 5 minutes
    const cold = await CD.dueRead(portal, now);
    const radar = R.mergeScan(R.emptyRadar(), cold.items, now, { via: "d2l", covers: cold.covers });
    const week = R.listDue(radar, now, 7); // "what's due this week" by voice
    const brief = briefOf(cold.items, now);
    expect(titles(week), "voice week list").not.toContain(HW6);
    expect(week.length, "voice week count").toBe(12);
    expect(titles(brief), "brief list").not.toContain(HW6);
    expect(brief.length, "brief count").toBe(12);
    expect(titles(brief), "brief and voice name the same things").toEqual(titles(week));
    expect(titles(week)).toEqual([...truth].sort());
    expect(R.pendingAlerts(radar, now).map((a) => a.item.title), "no heads-up for turned-in work").not.toContain(HW6);

    // warm: right after a full class read, then an hour later with no new scan: still not due
    await CD.readClasses(portal, "all classes", { fresh: true });
    const warm = await CD.dueRead(portal, now);
    const r2 = R.mergeScan(radar, warm.items, now, { via: "d2l", covers: warm.covers });
    expect(titles(briefOf(warm.items, now)), "brief right after a class read").not.toContain(HW6);
    const later = now + 3600e3;
    vi.setSystemTime(later);
    expect(titles(R.listDue(r2, later, 7)), "voice list an hour after the class read").not.toContain(HW6);
    expect(R.pendingAlerts(r2, later).map((a) => a.item.title), "heads-up an hour after the class read").not.toContain(HW6);
    expect(d2l.events()).toEqual([]); // reading only: nothing posted or submitted
  }, 60000);

  // Failure 3: overdue work is missed on the normal path. D2L's calendar is read from 1 day back (d2l.ts
  // calendarDue) and work with unknown turn-in status is shown only 1 day past due (lms/when.ts PAST_SHOWN).
  it("a cold read lists Homework 3 (6 days late, not turned in) as past due", async () => {
    const { portal, CD, R, now } = await boot(springSeed, MON_NOON);
    const cold = await CD.dueRead(portal, now); // no class read in the last 5 minutes
    const radar = R.mergeScan(R.emptyRadar(), cold.items, now, { via: "d2l", covers: cold.covers });
    const past = R.pastDue(radar, now);
    // never past due: turned in, hidden, last term (guards; these pass today)
    for (const n of springTruth.never) expect(titles(past)).not.toContain(n);
    expect(titles(past), "past due on the radar").toContain(HW3);
    const line = R.listLine(R.listDue(radar, now, 7), 7, now, past);
    expect(line, "the spoken 'what's due this week' mentions the late work").toMatch(/Homework 3/);
  }, 60000);

  // Failure 5: the crunch nudge picks the first day with 2+ items (Tuesday: two at 9 AM, one at 11:59 PM) and gives
  // no order (nudges.ts weekNudge, home/weekFix.ts). The real crunch is Wednesday night: 4 things at 11:59 PM.
  it("the crunch nudge names Wednesday, 4 things, and the first one to start (the planner's order)", async () => {
    const { portal, CD, R, now } = await boot(springSeed, MON_11AM);
    const cold = await CD.dueRead(portal, now);
    const radar = R.mergeScan(R.emptyRadar(), cold.items, now, { via: "d2l", covers: cold.covers });
    // exactly what App hands weekNudge (App.tsx, the once-a-day nudge)
    const items = radar.items.filter((x) => x.dueAt != null).map((x) => ({ id: x.id, title: x.title, course: x.course, dueAt: x.dueAt!, kind: x.kind === "exam" ? ("exam" as const) : undefined }));
    const { weekNudge } = await import("../src/renderer/nudges");
    const { fixWeek } = await import("../src/renderer/home/weekFix");
    // the crunch night in the truth: 4 assignments due Wednesday at 11:59 PM (guard: passes today)
    const night = items.filter((i) => new Date(i.dueAt).getDay() === 3 && R.daysUntil(i.dueAt, now) === springTruth.crunchDay);
    expect(night.length).toBe(4);
    // the first of them to start, by the week planner's own order (its first study block)
    const plan = fixWeek(items, [], now);
    const firstBlock = plan.blocks.filter((b) => night.some((i) => i.id === b.itemId)).sort((a, b) => a.start - b.start)[0];
    const first = night.find((i) => i.id === firstBlock.itemId)!.title;

    const n = weekNudge(items, now, 0);
    expect(n, "a nudge on a 4-item night").not.toBeNull();
    expect(n!.text).toMatch(/Wednesday/);
    expect(n!.text).toMatch(/\b(4|four) things\b/i);
    expect(n!.text, "names where to start").toContain(first);
    expect(n!.text).not.toMatch(/things due Tuesday/);
  }, 60000);
});
