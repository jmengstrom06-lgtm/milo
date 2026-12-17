// W3 (deadlines), round 12: three reviewer bugs at 3623d76. Behavior tests only, run on the real FirstRun.tsx (a tiny
// hook stand-in for React and a scripted window.milo, as deadlinesTruth11) and on school.ts / radar.ts.
//   B1 FirstRun's list: a late row never says "today"; late rows never take a counted row's slot (no "+N more" that
//      disagrees with the count line); a list of only closing items is not under "DUE THIS WEEK".
//   B2 the work-word rule is applied in full: a work word wins over an event word in the same title.
//   B3 a past due item with an unknown status (no `done`) is never "all caught up", spoken or on screen.
// The clock is fixed (Date only; real timers still run so FirstRun's own waits work).
process.env.TZ = "America/Chicago";

import { describe, it, expect, vi, afterEach } from "vitest";

const MON_NOON = new Date("2027-02-22T18:00:00Z");
const NOW = MON_NOON.getTime();
const ACCT_NAME = "Fundamentals of Accounting 030 (Ledgerman)";
const COURSE = "Business Information Systems";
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
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const stampOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
};
type Ev = { summary: string; at: number; location: string; uid?: string };
const icsOf = (evs: Ev[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    ...evs.flatMap((e, i) => [
      "BEGIN:VEVENT",
      `UID:${e.uid ?? `t12-${i}@test`}`,
      `DTSTART:${stampOf(e.at)}`,
      `DTEND:${stampOf(e.at)}`,
      `SUMMARY:${icsText(e.summary)}`,
      `LOCATION:${icsText(e.location)}`,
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

/** Runs FirstRun as a student would (name, TCU, already signed in to D2L); `due` is what main answers for d2lDue.
 *  Returns every line Milo said and what the screen shows at the offer or "clear" step: the kicker over the list, each
 *  list row's text, the "+N more" text, and all screen text. */
async function runFirstRun(due: { items: unknown[]; closing?: unknown[]; pending?: number }) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MON_NOON);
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
      d2lCourses: async () => ({ ok: true, courses: [{ name: COURSE, short: COURSE }] }),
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
  const started = performance.now();
  let clicked = 0;
  try {
    while (performance.now() - started < 20000 && !stop) {
      if (dirty || rt.queued.length) {
        dirty = false;
        draw();
      } else await new Promise((ok) => setTimeout(ok, 25));
      const step = steps[steps.length - 1] ?? "hi";
      if (clicked === 0 && step === "hi" && press((e) => e.type === "button" && String(e.props?.className ?? "").includes("fr-go"))) clicked = 1;
      else if (clicked === 1 && step === "school" && press((e) => e.type === "button" && e.props?.role === "option")) clicked = 2;
      if (step === "offer" || step === "clear") {
        await new Promise((ok) => setTimeout(ok, 150));
        draw();
        stop = true;
      }
    }
  } finally {
    rt.redraw = () => {};
    g.window = realWindow;
  }
  const cls = (e: El, c: string) => String(e.props?.className ?? "").split(/\s+/).includes(c);
  return {
    said,
    steps,
    screen: textOf(rt.tree),
    kickers: find(rt.tree, (e) => cls(e, "fr-kicker")).map((e) => textOf(e.props?.children)),
    rows: find(rt.tree, (e) => cls(e, "fr-due__row")).map((e) => textOf(e.props?.children)),
    more: find(rt.tree, (e) => cls(e, "fr-more")).map((e) => textOf(e.props?.children)),
  };
}

const item = (title: string, hoursFromNow: number, extra: Record<string, unknown> = {}) => ({
  title,
  course: COURSE,
  due: "",
  due_iso: iso(NOW + hoursFromNow * HOUR),
  checked: true,
  ...extra,
});
const closes = (title: string, hoursFromNow: number) => item(title, hoursFromNow, { kind: "closes", done: false });

describe("B1: FirstRun's on-screen list", () => {
  it("a past due row says 'past due', never 'today'", async () => {
    const r = await runFirstRun({
      items: [item("Homework 3: Ledgers", -72, { done: false }), item("Essay 2", 30, { done: false }), item("Lab 4 Report", 50, { done: false })],
    });
    expect(r.steps, "guard: reached the offer step").toContain("offer");
    expect(r.said.join(" | "), "guard: voice says it is past due").toMatch(/Homework 3: Ledgers is past due/);
    const row = r.rows.find((x) => x.includes("Homework 3"));
    expect(row, `guard: the late item has a row (${r.rows.join(" / ")})`).toBeTruthy();
    expect(row, `late row reads today (${row})`).not.toMatch(/today/i);
    expect(row, `late row does not say past due (${row})`).toMatch(/past due/i);
  }, 40000);

  it("2 late + 4 soon: the four counted rows are all shown, no '+N more', late items shown as past due", async () => {
    const soon = ["Essay 2", "Lab 4 Report", "Quiz 5", "Reading Response 6"];
    const r = await runFirstRun({
      items: [
        item("Homework 3: Ledgers", -72, { done: false }),
        item("Homework 2: Cash", -96, { done: false }),
        item(soon[0], 20, { done: false }),
        item(soon[1], 30, { done: false }),
        item(soon[2], 50, { done: false }),
        item(soon[3], 70, { done: false }),
      ],
    });
    expect(r.steps, "guard: reached the offer step").toContain("offer");
    expect(r.said.join(" | "), "guard: count line is over the four soon items").toMatch(/four things due this week/i);
    const missing = soon.filter((t) => !r.rows.some((x) => x.includes(t)));
    expect(missing, `counted items not shown as rows (${r.rows.join(" / ")})`).toEqual([]);
    expect(r.more, `a "+N more" that disagrees with the count line (${r.more.join(",")})`).toEqual([]);
    for (const t of ["Homework 3", "Homework 2"]) {
      const row = r.rows.find((x) => x.includes(t));
      expect(row ?? r.screen, `late item ${t} is not on screen`).toContain(t);
      if (row) expect(row, `late row ${t} reads today (${row})`).not.toMatch(/today/i);
    }
    expect(r.screen, "late items are not marked past due on screen").toMatch(/past due/i);
  }, 40000);

  it("only closing items: the list is not under 'DUE THIS WEEK' (closing wording)", async () => {
    const r = await runFirstRun({ items: [], closing: [closes("Quiz 9: Networks", 30), closes("Quiz 10: Security", 50)] });
    expect(r.steps, "guard: reached the offer step").toContain("offer");
    expect(r.said.join(" | "), "guard: count line says closing").toMatch(/closing this week/i);
    const k = r.kickers.find((x) => !/YOUR CLASSES/i.test(x)) ?? "";
    expect(k, `guard: the list has a heading (${r.kickers.join(",")})`).not.toBe("");
    expect(k, `closing items sit under a "due" heading (${k})`).not.toMatch(/\bdue\b/i);
    expect(k, `heading is not worded closing (${k})`).toMatch(/closing/i);
  }, 40000);

  it("guard: soon items only keep 'DUE THIS WEEK' and show every row", async () => {
    const r = await runFirstRun({ items: [item("Essay 2", 30, { done: false }), item("Lab 4 Report", 50, { done: false })] });
    expect(r.kickers.join(",")).toMatch(/DUE THIS WEEK/);
    expect(r.rows.length).toBe(2);
    expect(r.more).toEqual([]);
  }, 40000);
});

describe("B3: a past due item with unknown status is never 'all caught up'", () => {
  const noStatus = () => item("Homework 3: Ledgers", -72); // no `done`: the status read gave no answer
  it("no done field: not 'all caught up' in Milo's words or on screen", async () => {
    const r = await runFirstRun({ items: [noStatus()] });
    expect(r.steps.some((s) => s === "offer" || s === "clear"), "guard: reached the last step").toBe(true);
    expect(r.said.join(" | "), `Milo says all caught up (${r.said.join(" | ")})`).not.toMatch(/all caught up/i);
    expect(r.screen, `screen says all caught up (${r.screen})`).not.toMatch(/all caught up/i);
    expect(r.screen, `screen says nothing is due (${r.screen})`).not.toMatch(/nothing's due/i);
  }, 40000);

  it("guard: done false is handled (named, not caught up)", async () => {
    const r = await runFirstRun({ items: [item("Homework 3: Ledgers", -72, { done: false })] });
    const all = r.said.join(" | ");
    expect(r.steps.some((s) => s === "offer" || s === "clear")).toBe(true);
    expect(all).not.toMatch(/all caught up/i);
    expect(all).toMatch(/Homework 3/);
    expect(r.screen).not.toMatch(/all caught up/i);
  }, 40000);

  it("guard: done true stays 'all caught up' (spoken and on screen)", async () => {
    const r = await runFirstRun({ items: [item("Homework 3: Ledgers", -72, { done: true })] });
    expect(r.steps).toContain("clear");
    expect(r.said.join(" | ")).toMatch(/all caught up/i);
    expect(r.screen).toMatch(/all caught up/i);
  }, 40000);

  it("guard: weekOf still drops an old item with no status (the listing rule is unchanged)", async () => {
    const { weekOf } = await import("../src/renderer/firstRunCore");
    expect(weekOf([noStatus() as any], NOW)).toEqual([]);
  });
});

// ---------- B2: school.ts work-word rule ----------
async function readTitles(table: string[]) {
  vi.resetModules();
  const S = await import("../src/main/school");
  const at = (i: number) => NOW + (i + 1) * DAY - 2 * HOUR;
  const evs = [{ summary: "Homework 6: Inventory and Cash - Due", at: NOW + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME }, ...table.map((t, i) => ({ summary: t, at: at(i), location: ACCT_NAME }))];
  const got = S.parseIcs(icsOf(evs), NOW);
  const byIso = new Map(got.map((x) => [x.due_iso, x]));
  expect(table.filter((_, i) => !byIso.get(iso(at(i)))), "guard: every title is read from the feed").toEqual([]);
  return { S, kind: (t: string) => (byIso.get(iso(at(table.indexOf(t))))!.kind === "event" ? "event" : "work") };
}
async function feedRadar(title: string) {
  vi.resetModules();
  const S = await import("../src/main/school");
  const R = await import("../src/renderer/radar");
  const evs = [
    { summary: "Homework 6: Inventory and Cash - Due", at: NOW + 2 * DAY + 11 * HOUR + 59 * 60e3, location: ACCT_NAME },
    { summary: title, at: NOW + DAY - 2 * HOUR, location: ACCT_NAME },
  ];
  const r = R.mergeScan(R.emptyRadar(), S.parseIcs(icsOf(evs), NOW), NOW, { via: "feed", covers: FEED_ALL });
  const at = NOW + 1000;
  const alerted = R.pendingAlerts(r, at).map((a) => a.item.title);
  return { count: countOf(R.dueLine(r, at, 7)), alerted };
}

const HALF_APPLIED = [
  "Final Exam (Finals Week)",
  "Exam 2 (no class Friday)",
  "Exam 3 - covers guest speaker",
  "Midterm Exam - Guest Lecture material",
  "Discussion Post: Guest Speaker",
  "Discussion Board 4: Spring Break Plans",
  "Speech 2: Holiday Traditions",
  "Case Study: Holiday Sales",
  "Chapter 5 Reading - Social Stratification",
];
const STAY_EVENTS = [
  "Exam Week",
  "Finals Week",
  "Midterm grades posted",
  "Exam 2 Review",
  "Final Exam Review Session",
  "Quiz 3 Review",
  "Career Fair",
  "Office Hours",
  "Club Meeting",
  "Study Abroad Info Session",
  "Guest Lecture",
  "Spring Break",
  "Resume Workshop",
  "Reading Day",
];
const STAY_WORK = ["Test", "HW 4", "Peer Review for Final Paper", "Conference Paper", "Review for Final Paper"];

describe("B2: a work word wins over an event word", () => {
  it("isWorkTitle and parseIcs read every half-applied title as work", async () => {
    const { S, kind } = await readTitles(HALF_APPLIED);
    expect(HALF_APPLIED.filter((t) => !S.isWorkTitle(t)), "isWorkTitle says event").toEqual([]);
    expect(HALF_APPLIED.filter((t) => kind(t) !== "work"), "parseIcs reads them as calendar events").toEqual([]);
  });

  it("each is counted with Homework 6 (2 things) and alerted when due tomorrow", async () => {
    const notCounted: string[] = [];
    const notAlerted: string[] = [];
    for (const t of HALF_APPLIED) {
      const x = await feedRadar(t);
      if (x.count !== 2) notCounted.push(t);
      if (!x.alerted.includes(t)) notAlerted.push(t);
    }
    expect(notCounted, "left out of the count").toEqual([]);
    expect(notAlerted, "never alerted").toEqual([]);
  });

  it("'Final Exam (Finals Week)' + 'Homework 6': the due line says 2 things and both are alerted", async () => {
    const x = await feedRadar("Final Exam (Finals Week)");
    expect(x.count, "due line count").toBe(2);
    expect(x.alerted.sort()).toEqual(["Final Exam (Finals Week)", "Homework 6: Inventory and Cash"].sort());
  });

  it("guard: these stay events (never work, never counted)", async () => {
    const { S, kind } = await readTitles(STAY_EVENTS);
    expect(STAY_EVENTS.filter((t) => kind(t) !== "event" || S.isWorkTitle(t)), "events that became work").toEqual([]);
  });

  it("guard: these stay work", async () => {
    const { S, kind } = await readTitles(STAY_WORK);
    expect(STAY_WORK.filter((t) => kind(t) !== "work" || !S.isWorkTitle(t)), "work read as events").toEqual([]);
  });
});
