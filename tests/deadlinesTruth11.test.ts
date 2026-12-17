// W3 (deadlines), round 11: a work word always wins; past due is never "all caught up". Behavior tests only: parseIcs,
// radar.ts, school.ts isWorkTitle and the real FirstRun.tsx (a tiny hook stand-in for React and a scripted window.milo,
// as deadlinesTruth10).
//
// Jake's rule: a missed deadline is the worst error. If a calendar title has a work word, it is WORK. A title is an event
// only when it has event words and no work word. Work words: paper, project, draft, essay, presentation, portfolio,
// assignment, homework, hw, problems, problem set, pset, packet, worksheet, quiz, exam (a thing to take, not "exam
// review" alone), proposal, reflection, report, journal, lab, response, discussion post, reading response, summary,
// outline, due.
//   G1 work titles hidden as events (the reviewer's list at 4a37475): feed-only, counted in what's due and alerted.
//   G2 event guards that must stay events (and keep passing).
//   G3 past due is never "all caught up" (FirstRun drops anything older than 6 h: weekOf).
//   G4 a close-only item is not worded "due" in FirstRun's count line.
// Not tested: a bare "test" (kept as is). The Truth9/Truth10 event rows that contain a bare work word ("Paper airplane
// contest", "Draft day", "Writing workshop", "Lab safety orientation", "Project kickoff social") live in their own files;
// they sit in tension with "a work word always wins" and are for the reviewer to settle.
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";

const MON_NOON = new Date("2027-02-22T18:00:00Z");
const ACCT_NAME = "Fundamentals of Accounting 030 (Ledgerman)";
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const FEED_ALL = { from: -Infinity, to: Infinity };
afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = "America/Chicago";
});

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function countOf(line: string): number {
  const m = line.match(/^(\d+) things\b/);
  if (m) return Number(m[1]);
  if (/^One thing\b/.test(line)) return 1;
  if (/^Nothing due\b/.test(line)) return 0;
  return NaN;
}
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
const pastDue = (title: string, days: number) => ({ title, course: "Business Information Systems", due: "", due_iso: iso(Date.now() - days * DAY), checked: true, done: false });

/** Each title is a plain calendar event of one D2L class (no " - Due"), each on its own day at 10:00 AM, in a feed that
 *  also has D2L's own "Homework 6 - Due" (as Truth9/10). */
async function readTitles(table: string[]) {
  vi.resetModules();
  const S = await import("../src/main/school");
  const now = MON_NOON.getTime();
  const at = (i: number) => now + (i + 1) * DAY - 2 * HOUR;
  const evs = [{ summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME }, ...table.map((t, i) => ({ summary: t, at: at(i), location: ACCT_NAME }))];
  const got = S.parseIcs(icsOf(evs), now);
  const byIso = new Map(got.map((x) => [x.due_iso, x]));
  expect(table.filter((_, i) => !byIso.get(iso(at(i)))), "guard: every title is read from the feed").toEqual([]);
  return { S, kind: (t: string) => (byIso.get(iso(at(table.indexOf(t))))!.kind === "event" ? "event" : "work") };
}
async function feedRadar(title: string) {
  vi.resetModules();
  const S = await import("../src/main/school");
  const R = await import("../src/renderer/radar");
  const now = MON_NOON.getTime();
  const evs = [
    { summary: "Homework 6: Inventory and Cash - Due", at: now + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME },
    { summary: title, at: now + DAY - 2 * HOUR, location: ACCT_NAME },
  ];
  const r = R.mergeScan(R.emptyRadar(), S.parseIcs(icsOf(evs), now), now, { via: "feed", covers: FEED_ALL });
  const at = now + 1000;
  return { count: countOf(R.dueLine(r, at, 7)), alerted: R.pendingAlerts(r, at).some((a) => a.item.title === title) };
}

const HIDDEN_WORK = [
  "Paper conference",
  "Journal club",
  "Annual report",
  "Report card pickup",
  "Peer Review for Final Paper",
  "Peer review of final draft",
  "Literature Review for Final Project",
  "Article Review for Quiz 2 credit",
  "Conference Paper",
  "Conference Presentation",
  "Conference Proposal Assignment",
  "Press Conference Assignment",
  "Reading day essay",
  "Grade Reflection",
  "Exam 2 Review Assignment",
  "Exam 2 Review Problems",
  "Test 1 Review Packet",
  "Final Exam Review Quiz",
  "Exam Review Homework",
  "Guest Speaker Reflection Paper",
  "Workshop Draft",
  "Social Media Assignment",
  "Break-even Analysis Homework",
  "Orientation Quiz",
];
const KEEP_EVENTS = ["Exam 2 Review", "Review for Exam 2", "Quiz 2 review", "Midterm 1 review session", "Grades due", "Reading day", "Quiz bowl", "Help session"];
// Truth9/Truth10 event rows near these words
const STAY_EVENTS = ["Quiz review", "Midterm review session", "Final", "Study session for Exam 2", "Office Hours", "Career fair", "Exam week", "Finals week"];

describe("G1: a work word always wins: these titles are WORK (feed only: counted in what's due and alerted)", () => {
  it("isWorkTitle and parseIcs both read every title as work (not an event)", async () => {
    const { S, kind } = await readTitles(HIDDEN_WORK);
    expect(HIDDEN_WORK.filter((t) => !S.isWorkTitle(t)), "isWorkTitle says event (a work word hidden by an event word)").toEqual([]);
    expect(HIDDEN_WORK.filter((t) => kind(t) !== "work"), "parseIcs reads them as calendar events").toEqual([]);
  });

  it("feed only: each is counted in 'what's due' (with Homework 6) and alerted when due tomorrow", async () => {
    const notCounted: string[] = [];
    const notAlerted: string[] = [];
    for (const t of HIDDEN_WORK) {
      const x = await feedRadar(t);
      if (x.count !== 2) notCounted.push(t);
      if (!x.alerted) notAlerted.push(t);
    }
    expect(notCounted, "left out of the count (read as a calendar event)").toEqual([]);
    expect(notAlerted, "never alerted").toEqual([]);
  });

  it("guard: a plain work title ('Homework 7') is counted and alerted the same way (the harness sees work)", async () => {
    const x = await feedRadar("Homework 7");
    expect(x).toEqual({ count: 2, alerted: true });
  });
});

describe("G2: event guards stay events (never counted or alerted as homework)", () => {
  it("the reviewer's events", async () => {
    const { S, kind } = await readTitles(KEEP_EVENTS);
    expect(KEEP_EVENTS.filter((t) => kind(t) !== "event" || S.isWorkTitle(t)), "events read as homework").toEqual([]);
  });
  it("Truth9/Truth10 event rows near these words keep their kind", async () => {
    const { S, kind } = await readTitles(STAY_EVENTS);
    expect(STAY_EVENTS.filter((t) => kind(t) !== "event" || S.isWorkTitle(t)), "events that became work").toEqual([]);
  });
  it("feed only: 'Exam 2 Review' tomorrow is not counted and not alerted", async () => {
    expect(await feedRadar("Exam 2 Review")).toEqual({ count: 1, alerted: false });
  });
});

describe("G3: past due is never 'all caught up' (FirstRun)", () => {
  it("only a not-turned-in item 2 days past due: not 'all caught up', and the item is named", async () => {
    const { said } = await runFirstRun({ items: [pastDue("Homework 3: Ledgers", 2)] });
    const all = said.join(" | ");
    expect(all, `guard: the first run reached its last step (${all})`).toMatch(/\bclasses?\b|one class/i);
    expect(all, `a past due item and Milo says all caught up (${all})`).not.toMatch(/all caught up/i);
    expect(all, `the past due item is never named (${all})`).toMatch(/Homework 3/);
  }, 40000);

  it("past due plus a quiz closing tomorrow: not 'all caught up', and both are named", async () => {
    const { said } = await runFirstRun({ items: [pastDue("Homework 3: Ledgers", 2)], closing: [closesQuiz()] });
    const all = said.join(" | ");
    expect(all, `guard: the first run reached its last step (${all})`).toMatch(/\bclasses?\b|one class/i);
    expect(all, `a past due item and Milo says all caught up (${all})`).not.toMatch(/all caught up/i);
    expect(all, `the past due item is not named (${all})`).toMatch(/Homework 3/);
    expect(all, `the closing quiz is not named (${all})`).toMatch(/Quiz 9/);
  }, 40000);
});

describe("G4: FirstRun's count line never calls a close-only item 'due'", () => {
  it("only a quiz that closes tomorrow: the count line does not say 'due'", async () => {
    const { said } = await runFirstRun({ items: [], closing: [closesQuiz()] });
    const count = said.find((s) => /^(You've got|One thing|\w+ things)/i.test(s) && /\bthings?\b/i.test(s)) ?? "";
    expect(count, `guard: a count line was said (${said.join(" | ")})`).not.toBe("");
    expect(count, `a close-only item is worded "due" (${count})`).not.toMatch(/\bdue\b/i);
  }, 40000);
});
