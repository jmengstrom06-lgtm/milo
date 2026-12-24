// Round 2 of the window spec (R1 to R5), after "do not merge cfefa51": the list of windows may only CORRECT today's
// choice, never replace it without a reason. Real main.ts with the fakes of homeworkWindowMain.test.ts (copied), plus a
// list that can be slow or hang, small windows of the same app, and see-through windows.
import fs from "node:fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Rect = { x: number; y: number; width: number; height: number };
type Win = { id: number; app: string; title: string; box: Rect };
const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  listeners: new Map<string, any[]>(),
  logs: [] as unknown[][],
  plan: null as null | ((...a: any[]) => Promise<any>),
  frame: null as null | (() => { w: number; h: number; d: Uint8Array }),
  onScroll: null as null | ((x: number, y: number, dy: number) => void),
  ticks: [] as (() => unknown)[],
  front: null as null | { app: string; title: string; frame: { x: number; y: number; w: number; h: number } },
  list: null as null | Win[],
  listed: 0,
  /** the list is slow or hangs: what waits to be answered, and how many were out at once */
  slow: 0 as number | "hang",
  waiting: [] as ((list?: Win[]) => void)[],
  open: 0,
  most: 0,
}));
vi.mock("../src/main/hands", async (orig) => ({
  ...(await orig<typeof import("../src/main/hands")>()),
  scrollAt: async (x: number, y: number, dy: number) => (h.onScroll?.(x, y, dy), true),
  pressKeys: async () => {},
  click: async () => {},
  typeText: async () => {},
  frontApp: async () => h.front?.app ?? "",
}));
vi.mock("../src/main/focus", async (orig) => ({
  ...(await orig<typeof import("../src/main/focus")>()),
  frontWindow: async () => h.front ?? { app: "", title: "", frame: null },
  windowsOnScreen: () => {
    h.listed++;
    const told = h.list && structuredClone(h.list);
    if (!h.slow) return Promise.resolve(told);
    h.most = Math.max(h.most, ++h.open);
    return new Promise<Win[] | null>((resolve) => {
      const answer = (other?: Win[]) => (h.open--, resolve(other ?? told));
      if (h.slow === "hang") h.waiting.push(answer);
      else setTimeout(answer, h.slow);
    });
  },
}));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  type Pic = { w: number; h: number; d: Uint8Array; q?: unknown[] /* the questions that are in the picture */ };
  let drawn: unknown[] | undefined; // (createFromBitmap gets them from the picture before)
  /** how bright each half of the screen is in the picture: all the fake AI needs to know what was dimmed */
  const halves = (p: Pic) =>
    [0, 1].map((half) => {
      let sum = 0, n = 0;
      for (let y = Math.floor(p.h / 6); y < p.h - 10; y += 2) for (let x = Math.floor((half * p.w) / 2) + 6; x < ((half + 1) * p.w) / 2 - 6; x += 2) (sum += p.d[y * p.w + x]), n++;
      return Math.round(sum / n);
    });
  const image = (p: Pic): any => ({
    isEmpty: () => false,
    getSize: () => ({ width: p.w, height: p.h }),
    resize: ({ width, height }: { width: number; height?: number }) => {
      const H = height ?? Math.round((p.h * width) / p.w);
      const d = new Uint8Array(width * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < width; x++) d[y * width + x] = p.d[Math.floor((y * p.h) / H) * p.w + Math.floor((x * p.w) / width)];
      return image({ w: width, h: H, d, q: p.q });
    },
    crop: (r: Rect) => {
      const d = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) d[y * r.width + x] = p.d[(y + r.y) * p.w + x + r.x];
      return image({ w: r.width, h: r.height, d, q: p.q });
    },
    toBitmap: () => {
      drawn = p.q;
      const b = Buffer.alloc(p.w * p.h * 4, 255);
      for (let i = 0; i < p.d.length; i++) b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = p.d[i];
      return b;
    },
    toJPEG: () => Buffer.from(JSON.stringify({ halves: halves(p), q: p.q })),
    toPNG: () => Buffer.from(JSON.stringify({ halves: halves(p), q: p.q })),
  });
  const display = () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea: { x: 0, y: 24, width: 800, height: 576 }, scaleFactor: 1, size: { width: 800, height: 600 } });
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    nativeImage: { createFromBitmap: (b: Buffer, o: { width: number; height: number }) => image({ w: o.width, h: o.height, d: Uint8Array.from({ length: o.width * o.height }, (_, i) => b[i * 4]), q: drawn }) },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ x: 795, y: 595 }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(h.frame!()) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: (...a: unknown[]) => void h.logs.push(a), saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return { ...real, sweepPlan: (...a: Parameters<typeof real.sweepPlan>) => h.plan!(...a) };
});

import { readThrough } from "../src/main/readThrough";
import { sweepSummary } from "../src/main/sweepCore";
import { SweepSummary } from "../src/renderer/Sweep";
import { makeDoc, text, type Doc, type Gray } from "./fixtures/pixelPage";

// ---------- the fake screen ----------------------------------------------------------------------
const LEFT: Rect = { x: 0, y: 30, width: 400, height: 570 };
const RIGHT: Rect = { x: 400, y: 30, width: 400, height: 570 };
const BAR = 40; // the window's own toolbar
type Pane = { id: number; app: string; box: Rect; doc: Doc; pos: number; asks: boolean; ghost?: boolean /* see-through: in the list, not to be seen, the wheel goes through */ };
let panes: Pane[] = []; // front to back, what is really on the screen
let wheels: { x: number; y: number; dy: number; hit: number | null }[] = [];
let sent: number[][] = []; // brightness of [left, right] in every picture the AI got
let aiArgs: unknown[] = [];
let miloBar = false; // this Mac does not keep Milo's own bar out of the pictures
let label: ((n: number) => string) | null = null; // what number the page prints on question n
const MILO_BAR: Rect = { x: 250, y: 42, width: 300, height: 36 };

const pane = (id: number, box: Rect, asks: boolean): Pane => ({ id, app: asks ? "SECRETAPPHOME" : `SECRETAPPOTHER${id}`, box: { ...box }, doc: makeDoc(1400, [], id), pos: 0, asks });
const home = () => panes.find((p) => p.id === 1)!, other = () => panes.find((p) => p.id === 2)!;
const has = (b: Rect, x: number, y: number) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
const listOf = () => panes.map((p) => ({ id: p.id, app: p.app, title: `SECRETTITLE${p.id}`, box: { ...p.box } }));
/** what macOS tells: the list, and the front app's window */
function tell() {
  h.list = listOf();
}
/** the student is in this window: the 3 s watcher of main.ts sees it */
async function front(p: Pane) {
  h.front = { app: p.app, title: `SECRETTITLE${p.id}`, frame: { x: p.box.x, y: p.box.y, w: p.box.width, h: p.box.height } };
  for (const t of h.ticks) await t();
}
function draw(): Gray {
  const g: Gray = { w: 800, h: 600, d: new Uint8Array(800 * 600).fill(150) };
  const fill = (b: Rect, v: number) => {
    for (let y = Math.max(0, b.y); y < Math.min(g.h, b.y + b.height); y++) g.d.fill(v, y * g.w + Math.max(0, b.x), y * g.w + Math.min(g.w, b.x + b.width));
  };
  for (const p of [...panes].reverse()) {
    if (p.ghost) continue;
    fill(p.box, 255);
    for (const l of p.doc.lines) {
      const y = p.box.y + BAR + l.y - p.pos;
      text(g, l.s.slice(0, Math.floor((p.box.width - 20) / 12)), p.box.x + 10, y, 1, 0, p.box.y + BAR, p.box.y + p.box.height);
    }
    fill({ ...p.box, height: BAR }, 90);
  }
  if (miloBar) fill(MILO_BAR, 20);
  return g;
}
const maxPos = (p: Pane) => Math.max(0, p.doc.height - (p.box.height - BAR));
/** every 5th line of a window with homework is a question, where it is on the screen now */
const questions = () =>
  panes.flatMap((p) =>
    !p.asks
      ? []
      : p.doc.lines.flatMap((l, i) => {
          const y = p.box.y + BAR + l.y - p.pos;
          return i % 5 === 1 && y >= p.box.y + BAR && y + 14 <= p.box.y + p.box.height
            ? [{ label: label?.((i - 1) / 5 + 1) ?? String((i - 1) / 5 + 1), box: { x: p.box.x + 10, y, width: Math.min(l.s.length * 12, p.box.width - 20), height: 14 }, work: "w", answer: `A${p.id}-${i}`, printed: true, input: { kind: "none" } }]
            : [];
        })
  );

const call = (channel: string, ...args: unknown[]) => h.handlers.get(channel)!({}, ...args);
const fire = (channel: string) => {
  for (const f of h.listeners.get(channel) ?? []) f({});
};
let runs = 0;
const first = async (show = true) => {
  const r = await call("milo:sweep-plan", [], "do it", "Jake", { run: `win ${++runs}`, show });
  expect(r.ok).toBe(true);
  return r as { ok: true; items: { answer: string }[]; window?: Rect };
};
const step = (to = "down", frame?: Rect) => call("milo:sweep-step", to, undefined, frame) as Promise<{ ok: boolean; text?: string; look: number; travelled: number }>;
const bright = 100;
/** the wheel only ever landed in the homework window, and the other one never moved */
function onlyHome(where = home()) {
  expect(wheels.length, "he scrolled").toBeGreaterThan(0);
  expect(wheels.map((w) => w.hit), "every wheel lands in the homework window").toEqual(wheels.map(() => where.id));
  for (const p of panes) if (p.id !== where.id) expect(p.pos, "the other window did not move").toBe(0);
}
/** left: homework, right: something else (or the other way around) */
function two(homeworkOn: "left" | "right" = "left") {
  panes = [pane(2, homeworkOn === "left" ? RIGHT : LEFT, false), pane(1, homeworkOn === "left" ? LEFT : RIGHT, true)];
  tell();
}

beforeEach(async () => {
  if (!h.handlers.has("milo:scroll-page")) {
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((f: () => unknown, ms: number) => (ms === 3000 && h.ticks.push(f), { ref() {}, unref() {} })) as never);
    await import("../src/main/main");
    spy.mockRestore();
    vi.useRealTimers();
    expect(h.ticks.length, "main.ts's 3 s window watcher was caught").toBeGreaterThan(0);
  }
  fire("milo:sweep-drop");
  await call("milo:area-set", null);
  h.logs.length = 0;
  h.listed = 0;
  release();
  h.slow = 0;
  h.most = 0;
  miloBar = false;
  label = null;
  wheels = [];
  sent = [];
  aiArgs = [];
  h.frame = () => ({ ...draw(), q: questions() });
  h.onScroll = (x, y, dy) => {
    const p = panes.find((q) => !q.ghost && has(q.box, x, y));
    wheels.push({ x, y, dy, hit: p?.id ?? null });
    if (p && y >= p.box.y + BAR) p.pos = Math.max(0, Math.min(maxPos(p), p.pos + Math.round(dy)));
  };
  h.plan = async (b64: string, ...rest: unknown[]) => {
    const picture = JSON.parse(Buffer.from(b64, "base64").toString());
    sent.push(picture.halves);
    aiArgs.push(rest.slice(0, 4));
    return { ok: true, data: { more_below: true, questions: picture.q } };
  };
}, 60_000);

const toOverlay = (b: Rect) => ({ ...b, y: b.y - 24 });
const LOST_WORDS = "I lost the homework window. Click it and ask me again.";
const BIG: Rect = { x: 0, y: 24, width: 800, height: 576 }; // maximized
const BUBBLE: Rect = { x: 415, y: 420, width: 370, height: 160 };

function release(list?: Win[]) {
  for (const answer of h.waiting.splice(0)) answer(list);
  h.open = 0;
}
/** another window of the homework's own app */
const same = (id: number, box: Rect) => ({ ...pane(id, box, false), app: home().app });
const wheelsAt = () => wheels.map((w) => [w.x, w.y]);
/** every answer of the homework on the page, by its own text */
const all = () => home().doc.lines.flatMap((_l, i) => (i % 5 === 1 ? [`A1-${i}`] : []));
const sorted = (a: string[]) => [...a].sort();
const timed = async <T,>(p: () => Promise<T>) => {
  const t = Date.now(), r = await p();
  return { r, ms: Date.now() - t };
};
/** a whole showing run, as App.tsx does it: the first look, then readThrough over the real handlers */
async function through() {
  const r = (await first()) as unknown as { ok: true; items: any[]; more: boolean; window?: Rect; look: number };
  const out = await readThrough<any>(
    {
      step: (to, at, area) => call("milo:sweep-step", to, at, area),
      read: (look) => call("milo:sweep-read", look, "do it", "Jake"),
      drop: (look) => h.listeners.get("milo:sweep-drop")!.forEach((f) => f({}, look)),
      show: () => {},
      stopped: () => false,
    },
    { look: r.look, read: r }
  );
  return { out, window: r.window, answers: sorted(out.results.map((x) => x.answer)), words: sweepSummary({ ...out, onCard: true }, false) };
}
/** all answers, the plain end words */
function whole(x: Awaited<ReturnType<typeof through>>) {
  expect(x.out.error).toBeUndefined();
  expect(x.answers).toEqual(sorted(all()));
  expect(x.words).toMatch(/^Done\. \d+ answers on the card/);
  expect(x.words).not.toMatch(/only read|lost/i);
}

// ---------- R1 ------------------------------------------------------------------------------------
describe("R1: without a choice by questions the run's window is the one he works in, as before", () => {
  it("a small browser bubble in front of a maximized homework window: the homework scrolls, all answers", async () => {
    panes = [pane(1, BIG, true)];
    panes.unshift(same(3, BUBBLE));
    tell();
    await front(home());
    const x = await through();
    expect(x.window, "tags anywhere on the screen, as before").toBeUndefined();
    expect(sent[0].every((v) => v > bright), `${sent[0]}`).toBe(true);
    whole(x);
    expect(wheelsAt()).toEqual(wheels.map(() => [400, 312]));
    expect(wheels.every((w) => w.hit === 1)).toBe(true);
  }, 60_000);

  it("a see-through full screen window first in the list: the window he works in, all answers", async () => {
    two();
    panes.unshift({ ...pane(3, BIG, false), ghost: true });
    tell();
    await front(home());
    const x = await through();
    expect(x.window).toEqual(toOverlay(LEFT));
    expect(sent[0][0]).toBeGreaterThan(bright);
    expect(sent[0][1], "dimmed as before").toBeLessThan(bright / 2);
    whole(x);
    expect(wheelsAt()).toEqual(wheels.map(() => [200, 315]));
  }, 60_000);

  it("the listed box is off by 3 points: the same window, his box as before", async () => {
    panes = [pane(1, LEFT, true)];
    await front(home());
    tell();
    h.list![0].box.x += 3;
    panes.unshift(same(3, { x: 560, y: 400, width: 220, height: 180 }));
    h.list!.unshift(listOf()[0]);
    const r = await first();
    expect(r.window).toEqual(toOverlay(LEFT));
    await step();
    expect(wheelsAt()).toEqual([[200, 315]]);
  }, 30_000);

  it.each([
    ["no listed window has his box", false],
    ["no question on the first look, a window of the same app in front", true],
  ])("%s: his box, as before", async (_n, none) => {
    two();
    await front(home());
    if (none) {
      panes.unshift(same(3, { x: 420, y: 300, width: 300, height: 250 }));
      tell();
      const normal = h.plan!;
      h.plan = async (...a) => {
        h.plan = normal;
        await normal(...a);
        return { ok: true, data: { more_below: true, questions: [] } };
      };
    } else h.list!.find((w) => w.id === 1)!.box.width -= 40;
    const r = await first();
    expect(r.window).toEqual(toOverlay(LEFT));
    expect((await step()).ok).toBe(true);
    expect(wheelsAt()).toEqual([[200, 315]]);
    expect(other().pos).toBe(0);
  }, 30_000);
});

// ---------- R2 ------------------------------------------------------------------------------------
describe("R2: a bubble of the same app inside the homework window never wins", () => {
  // over two of the three questions of the first screen; under a quarter of the window
  const over = (w: Rect): Rect => ({ x: w.x, y: 70, width: 220, height: 250 });
  it.each(["left", "right"] as const)("homework %s: the homework window wins, the pointer stays off the bubble", async (side) => {
    two(side);
    const box = side === "left" ? LEFT : RIGHT;
    const want = questions().length;
    panes.unshift(same(3, over(box)));
    tell();
    await front(other());
    const r = await first();
    expect(r.window).toEqual(toOverlay(box));
    expect(r.items.length, "the questions under the bubble are the homework's").toBe(want);
    expect((await step()).ok).toBe(true);
    onlyHome();
    expect(wheels.every((w) => !has(over(box), w.x, w.y))).toBe(true);
  }, 30_000);

  it("a whole run with the bubble up, the homework in front", async () => {
    two();
    panes.unshift(same(3, over(LEFT)));
    tell();
    await front(home());
    const x = await through();
    expect(x.window).toEqual(toOverlay(LEFT));
    whole(x);
    expect(wheels.every((w) => w.hit === 1)).toBe(true);
  }, 60_000);
});

// ---------- R3 ------------------------------------------------------------------------------------
describe("R3: covered or gone in the middle of a run", () => {
  /** two steps into a run, side by side, the homework in front */
  async function midRun() {
    two();
    await front(home());
    await first();
    expect((await step()).ok).toBe(true);
    expect((await step()).ok).toBe(true);
    return [...panes];
  }
  const app = () => pane(3, BIG, false);
  /** the step after the next one finds out: no wheel, the words */
  async function lost() {
    await step();
    wheels = [];
    const r = await step();
    expect([r.ok, r.text]).toEqual([false, LOST_WORDS]);
    expect(wheels).toEqual([]);
  }

  it("the student switches to a full screen app", async () => {
    await midRun();
    panes.unshift(app());
    tell();
    await front(panes[0]);
    await lost();
  }, 30_000);

  it("and comes back later: the homework scrolls again", async () => {
    const before = await midRun();
    panes.unshift(app());
    tell();
    await lost();
    panes = before;
    tell();
    await step(); // (the list is asked again)
    wheels = [];
    const at = home().pos;
    expect((await step()).ok).toBe(true);
    expect(wheels.map((w) => w.hit)).toEqual([1]);
    expect(home().pos).toBeGreaterThanOrEqual(at);
  }, 30_000);

  it("the homework window is minimized", async () => {
    await midRun();
    panes = panes.filter((p) => p.id !== 1);
    tell();
    await lost();
  }, 30_000);

  it("in a whole run: the answers so far stay, and the words are the error", async () => {
    two();
    await front(home());
    let after = -1; // wheels once the other app is in front
    const scroll = h.onScroll!;
    h.onScroll = (x, y, dy) => {
      scroll(x, y, dy);
      if (after >= 0) after++;
      else if (home().pos > 300) (after = 0), (panes = [app(), ...panes]), tell();
    };
    const x = await through();
    expect(x.out.error).toBe(LOST_WORDS);
    expect(x.answers.length).toBeGreaterThan(0);
    expect(x.answers.every((a) => a.startsWith("A1-"))).toBe(true);
    expect(after, "one step more at most goes to the other app").toBeGreaterThanOrEqual(0);
    expect(after).toBeLessThanOrEqual(2);
  }, 60_000);

  it("a list that hangs: nobody waits for it, and only one is out", async () => {
    two();
    await front(home());
    await first();
    await step();
    const free = await timed(() => step());
    h.slow = "hang";
    const asked = h.listed;
    for (let i = 0; i < 3; i++) {
      const s = await timed(() => step());
      expect(s.r.ok).toBe(true);
      expect(s.ms - free.ms, "not waited for").toBeLessThan(350);
    }
    expect(h.listed - asked, "asked in the background, one at a time").toBe(1);
    onlyHome();
    release();
  }, 30_000);

  it("a slow list: asked during the steps, never two at once", async () => {
    two();
    await front(home());
    await first();
    await step();
    h.slow = 900;
    const asked = h.listed;
    for (let i = 0; i < 6; i++) expect((await step(i % 2 ? "down" : "up")).ok).toBe(true);
    expect(h.listed - asked).toBeGreaterThanOrEqual(2);
    expect(h.most).toBe(1);
    onlyHome();
    await new Promise((r) => setTimeout(r, 1000));
  }, 30_000);

  it.each(["an empty list", "only a full screen app"])("a late list of an old run changes nothing (%s)", async (what) => {
    two();
    await front(home());
    await first();
    await step();
    h.slow = "hang";
    await step();
    expect(h.waiting.length, "a list is still out").toBeGreaterThan(0);
    const late = [...h.waiting.splice(0)];
    h.slow = 0;
    two("right");
    await front(home());
    await first();
    h.open = 0;
    for (const answer of late) answer(what === "an empty list" ? [] : [{ id: 3, app: "x", title: "x", box: BIG }]);
    await new Promise((r) => setTimeout(r, 50));
    wheels = [];
    for (let i = 0; i < 2; i++) expect((await step()).ok).toBe(true);
    onlyHome();
  }, 30_000);
});

// ---------- R4 ------------------------------------------------------------------------------------
describe("R4: a run with one window does not wait for the list after the first look", () => {
  it.each<[string, () => Promise<{ ok: boolean }>]>([
    ["a step", () => step()],
    ["scroll-page", () => call("milo:scroll-page", undefined, false)],
    ["scroll-top", () => call("milo:scroll-top")],
  ])("%s with a list that hangs is as quick as with one that answers", async (_n, act) => {
    const run = async (hang: boolean) => {
      panes = [pane(1, BIG, true)];
      home().pos = 300;
      tell();
      await front(home());
      await first();
      h.slow = hang ? "hang" : 0;
      wheels = [];
      const x = await timed(act);
      expect(x.r.ok).toBe(true);
      expect(wheelsAt()[0]).toEqual([400, 312]);
      h.slow = 0;
      release();
      return x.ms;
    };
    const free = await run(false);
    expect((await run(true)) - free).toBeLessThan(350);
  }, 30_000);
});

// ---------- R5 ------------------------------------------------------------------------------------
describe("R5", () => {
  const CHAT_Q = { label: "9", box: { x: 420, y: 300, width: 200, height: 14 }, work: "w", answer: "CHAT", printed: true, input: { kind: "none" } };
  it.each(["down", "up", "back"])("a later look (%s) leaves out questions of the other window", async (to) => {
    two();
    home().pos = 300;
    await front(other());
    await first();
    if (to === "back") {
      const up = await step("up");
      h.listeners.get("milo:sweep-drop")!.forEach((f) => f({}, up.look)); // (looks are placed in order)
    }
    const s = await step(to);
    h.plan = async () => ({ ok: true, data: { more_below: true, questions: [...questions(), CHAT_Q] } }); // (nothing moves until it is read)
    const r = (await call("milo:sweep-read", s.look, "do it", "Jake")) as { ok: boolean; items: { answer: string }[] };
    expect(r.ok).toBe(true);
    expect(r.items.map((i) => i.answer)).toEqual(questions().map((q) => q.answer));
  }, 30_000);

  it.each<[string, () => Promise<unknown>]>([
    ["a step", () => step()],
    ["scroll-page", () => call("milo:scroll-page", undefined, false)],
    ["scroll-top", () => call("milo:scroll-top")],
  ])("%s of an old run never scrolls in a new one", async (_n, act) => {
    two();
    home().pos = 300;
    await front(home());
    await first();
    h.slow = "hang";
    const old = act(); // (its first scroll)
    await new Promise((r) => setTimeout(r, 30));
    h.slow = 0;
    two("right");
    await front(home());
    await first();
    const n = wheels.length;
    release();
    await old;
    await new Promise((r) => setTimeout(r, 300));
    expect(wheels.slice(n)).toEqual([]);
  }, 30_000);

  // what the student sees after "I lost the homework window": the card with what was read stays up
  const results = [1, 2, 3].map((n) => ({ label: String(n), answer: `answer ${n}`, filled: false }));
  const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
  it("the card of a run that ended with it shows every answer, and they can be copied", () => {
    const html = renderToStaticMarkup(createElement(SweepSummary as unknown as ComponentType<Record<string, unknown>>, { s: { items: [], index: -1, status: "error", message: LOST_WORDS, live: true, results, fill: false }, tags: [], style: {}, onClose: () => {}, hover: () => {} }));
    for (const r of results) expect(html).toContain(r.answer);
    expect(html).toContain("Copy all answers");
    expect(html).not.toContain("Worksheet complete");
  });
  it("App keeps that card up, with the answers", () => {
    expect(app, "shown for a live run whatever its status").toMatch(/\(sweep\.live \|\| [^)]*\) && sweep\.results\.length > 0 && \(\s*<SweepSummary/);
    const at = app.indexOf("if (out.error) {", app.indexOf("const runSweep = async"));
    const block = app.slice(at, app.indexOf("\n    }", at));
    expect(block).toMatch(/status: "error", message: out\.error/);
    expect(block).toMatch(/say\(out\.error\)/);
    expect(block).not.toMatch(/setSweep\(null\)|results\.(splice|length = 0)|results: \[\]/);
  });
});

// ---------- Small follow-up (F1, F2) --------------------------------------------------------------
describe("F1 and F2: a chat's numbered lines are no homework, and the window he works in stays", () => {
  /** what the fake AI lists as questions in the other window: 9 numbered lines */
  const nine = () =>
    Array.from({ length: 9 }, (_, i) => ({ label: String(i + 1), box: { x: other().box.x + 10, y: 80 + i * 50, width: 200, height: 14 }, work: "w", answer: `LINE-${i + 1}`, printed: true, input: { kind: "none" } }));
  /** the homework on the left with its 3 questions on the first screen, the other window on the right with 9 */
  async function scene(homeworkApp: string, otherApp: string, inFront: "homework" | "other") {
    two();
    home().app = homeworkApp;
    other().app = otherApp;
    tell();
    expect(questions().length, "3 on the first screen").toBe(3);
    h.frame = () => ({ ...draw(), q: [...questions(), ...nine()] });
    await front(inFront === "homework" ? home() : other());
  }
  it.each<[string, string, string, "homework" | "other"]>([
    ["the Claude app on the right and in front", "Preview", "Claude", "other"],
    ["the homework in front, the Claude app beside it", "Preview", "Claude", "homework"],
    ["a browser homework in front, another browser window with more questions", "Google Chrome", "Safari", "homework"],
  ])("%s: every wheel in the homework, only its answers on the card", async (_n, mine, theirs, inFront) => {
    await scene(mine, theirs, inFront);
    const x = await through();
    expect(x.window).toEqual(toOverlay(LEFT));
    onlyHome();
    whole(x); // (all of the homework's answers and not one line of the other window)
  }, 60_000);
});
