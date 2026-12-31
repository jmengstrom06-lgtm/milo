// The window of a homework run through the real main.ts (window spec, W1 to W3 and W5; harness of homeworkFast2Main.test.ts
// and sweepFastMain.test.ts). A fake screen with two windows that scroll on their own; the wheel goes to the window
// under the pointer. The bug of Dec 24: questions left, chat in front on the right: he scrolled the chat.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Rect = { x: number; y: number; width: number; height: number };
type Win = { id: number; app: string; title: string; box: Rect };
const h = vi.hoisted(() => ({
  /** Milo's server, for the jobs. null: there is none, and the AI is asked straight */ server: null as null | ((route: string, o: { body: string; job?: string }) => Response | null), home: "/nonexistent-milo-test",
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
  url: "",
  files: {} as Record<string, Buffer>,
  got: [] as string[],
  tool: null as null | ((body: any) => any),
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
  activeTab: async () => ({ url: h.url, title: "" }),
  windowsOnScreen: async () => (h.listed++, h.list && structuredClone(h.list)),
}));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  type Pic = { w: number; h: number; d: Uint8Array };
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
      return image({ w: width, h: H, d });
    },
    crop: (r: Rect) => {
      const d = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) d[y * r.width + x] = p.d[(y + r.y) * p.w + x + r.x];
      return image({ w: r.width, h: r.height, d });
    },
    toBitmap: () => {
      const b = Buffer.alloc(p.w * p.h * 4, 255);
      for (let i = 0; i < p.d.length; i++) b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = p.d[i];
      return b;
    },
    toJPEG: () => Buffer.from(JSON.stringify(halves(p))),
    toPNG: () => Buffer.from(JSON.stringify(halves(p))),
  });
  const display = () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea: { x: 0, y: 24, width: 800, height: 576 }, scaleFactor: 1, size: { width: 800, height: 600 } });
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => h.home : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    nativeImage: { createFromBuffer: (b: Buffer) => ({ isEmpty: () => false, getSize: () => ({ width: 1100, height: 700 }), toJPEG: () => b }), createFromBitmap: (b: Buffer, o: { width: number; height: number }) => image({ w: o.width, h: o.height, d: Uint8Array.from({ length: o.width * o.height }, (_, i) => b[i * 4]) }) },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ x: 795, y: 595 }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(h.frame!()) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: (...a: unknown[]) => void h.logs.push(a), saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async (route: string, o: { body: string; job?: string }) => h.server?.(route, o) ?? null }));
vi.mock("../src/main/d2l", async (orig) => ({
  ...(await orig<typeof import("../src/main/d2l")>()),
  fileBase64: async (_portal: string, url: string) => (h.got.push(url), h.files[decodeURIComponent(new URL(url).pathname)]?.toString("base64") ?? null),
  contentTopics: async () => CLASS,
  courses: async () => [{ id: 70707, name: "Statistical Analysis", short: "Statistical Analysis", code: "INSC 20153" }],
  d2lOptional: async (_o: string, p: string) => (/content\/topics\/9$/.test(p) ? { Title: "CH08 Homework", Url: "/content/enforced/1-X/CH08_Homework.docx" } : null),
}));
vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return { ...real, callTool: async (body: any, name: string, ...rest: any[]) => (h.tool && ["homework", "pick", "study_guide"].includes(name) ? { ok: true, data: await h.tool(body) } : (real.callTool as any)(body, name, ...rest)), sweepPlan: (...a: Parameters<typeof real.sweepPlan>) => h.plan!(...a) };
});

import { idOf, jobNow } from "../src/main/bigJob";
import { CLASS, DATA, groupsDocx, homeworkDocx, sheet } from "../evals/wholeHomework";
import { forgetList } from "../src/main/homeworkAsk";
import { walkPages } from "../src/main/homeworkRun";
import { PlaceMemory } from "../src/main/samePlace";
import { makeDoc, text, type Doc, type Gray } from "./fixtures/pixelPage";

// ---------- the fake screen ----------------------------------------------------------------------
const LEFT: Rect = { x: 0, y: 30, width: 400, height: 570 };
const RIGHT: Rect = { x: 400, y: 30, width: 400, height: 570 };
const BAR = 40; // the window's own toolbar
type Pane = { id: number; app: string; box: Rect; doc: Doc; pos: number; asks: boolean };
let panes: Pane[] = []; // front to back, what is really on the screen
let wheels: { x: number; y: number; dy: number; hit: number | null }[] = [];
let sent: number[][] = []; // brightness of [left, right] in every picture the AI got
let aiArgs: unknown[] = [];
let miloBar = false; // this Mac does not keep Milo's own bar out of the pictures
let label: ((n: number) => string) | null = null; // what number the page prints on question n
const MILO_BAR: Rect = { x: 250, y: 42, width: 300, height: 36 };

const pane = (id: number, box: Rect, asks: boolean): Pane => ({ id, app: asks ? "SECRETAPPHOME" : `SECRETAPPOTHER${id}`, box: { ...box }, doc: makeDoc(2800, [], id), pos: 0, asks });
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

const call = (channel: string, ...args: unknown[]) => h.handlers.get(channel)!({ sender: { send() {} } } as any, ...args);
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
  h.url = "";
  h.files = {};
  h.got = [];
  h.tool = null;
  h.listed = 0;
  miloBar = false;
  label = null;
  wheels = [];
  sent = [];
  aiArgs = [];
  h.frame = draw;
  h.onScroll = (x, y, dy) => {
    const p = panes.find((q) => has(q.box, x, y));
    wheels.push({ x, y, dy, hit: p?.id ?? null });
    if (p && y >= p.box.y + BAR) p.pos = Math.max(0, Math.min(maxPos(p), p.pos + Math.round(dy)));
  };
  h.plan = async (b64: string, ...rest: unknown[]) => {
    sent.push(JSON.parse(Buffer.from(b64, "base64").toString()));
    aiArgs.push(rest.slice(0, 4));
    return { ok: true, data: { more_below: true, questions: questions() } };
  };
}, 60_000);

const toOverlay = (b: Rect) => ({ ...b, y: b.y - 24 });

describe("W1, W2: the questions choose the window", () => {
  it.each([
    ["left", "show"],
    ["right", "show"],
    ["left", "fill"],
  ])("homework %s, the chat in front (%s): nothing dimmed on the first look, the homework scrolls", async (side, mode) => {
    two(side as "left" | "right");
    await front(other());
    const r = await first(mode === "show");
    expect(sent[0].every((v) => v > bright), `first picture, nothing dimmed: ${sent[0]}`).toBe(true);
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.window).toEqual(toOverlay(home().box));
    expect((await step()).ok).toBe(true);
    onlyHome();
    expect(home().pos).toBeGreaterThan(100);
  }, 30_000);

  it("the homework in front: the same, the first picture whole", async () => {
    two();
    await front(home());
    await first();
    expect(sent[0].every((v) => v > bright), `${sent[0]}`).toBe(true);
    await step();
    onlyHome();
  }, 30_000);

  it("questions in another window are left out of the reply", async () => {
    two();
    await front(other());
    h.plan = async () => ({ ok: true, data: { more_below: true, questions: [...questions(), { label: "9", box: { x: 420, y: 300, width: 200, height: 14 }, work: "w", answer: "CHAT", printed: true, input: { kind: "none" } }] } });
    const r = await first();
    expect(r.items.map((i) => i.answer)).not.toContain("CHAT");
    expect(r.items.length).toBe(questions().length);
  }, 30_000);

  it("later pictures: the other window is dimmed, the homework is not", async () => {
    two();
    await front(other());
    await first();
    const s = await step();
    const n = sent.length;
    expect((await call("milo:sweep-read", s.look, "do it", "Jake")).ok).toBe(true);
    expect(sent.length).toBeGreaterThan(n);
    const [left, right] = sent.at(-1)!;
    expect(left, "homework bright").toBeGreaterThan(bright);
    expect(right, "the chat dimmed").toBeLessThan(bright / 2);
  }, 30_000);

  it("up and back stay in the window", async () => {
    two();
    home().pos = 600;
    await front(other());
    await first();
    await step("up");
    await step("back");
    onlyHome();
    expect(Math.abs(home().pos - 600)).toBeLessThanOrEqual(3);
  }, 30_000);

  it("scroll-page and scroll-top in a run", async () => {
    two();
    home().pos = 600;
    await front(other());
    await first();
    expect((await call("milo:scroll-page", undefined, false)).moved).toBe(true);
    expect((await call("milo:scroll-page", undefined, true)).moved).toBe(true);
    expect((await call("milo:scroll-top")).ok).toBe(true);
    onlyHome();
    expect(home().pos).toBe(0);
  }, 30_000);

  it("the student clicks another app in the middle of a run: nothing changes", async () => {
    two();
    await front(home());
    await first();
    await step();
    await front(other());
    await step();
    await call("milo:scroll-page", undefined, false);
    onlyHome();
  }, 30_000);

  it("a frame from the AI counts only inside this window", async () => {
    two();
    await front(other());
    await first();
    expect((await step("down", other().box)).ok).toBe(true);
    onlyHome();
    const frame = { x: 40, y: 150, width: 200, height: 250 };
    wheels = [];
    await step("down", frame);
    onlyHome();
    expect(wheels.every((w) => has(frame, w.x, w.y)), "inside the frame").toBe(true);
  }, 30_000);
});

describe("W3: never the wrong window", () => {
  it("the window moved before the first scroll: its new box is used", async () => {
    two();
    await front(home()); // (the 3 s guess stays on its old box)
    await first();
    [home().box, other().box] = [{ ...RIGHT }, { ...LEFT }];
    tell();
    expect((await step()).ok).toBe(true);
    onlyHome();
  }, 30_000);

  it("it moved in the middle of the run (a scroll moves nothing): the list is asked again", async () => {
    two();
    await front(home()); // (the 3 s guess stays on its old box)
    await first();
    await step();
    const at = home().pos;
    panes = [home()]; // the chat is closed, the homework is dragged to the right: the old spot is bare desktop
    home().box = { ...RIGHT };
    tell();
    await step();
    await step();
    expect(home().pos).toBeGreaterThan(at);
    expect(wheels.at(-1)!.hit).toBe(1);
  }, 30_000);

  it.each(["gone", "covered"])("the window is %s: no wheel at all, and he says so", async (how) => {
    two();
    await front(other());
    await first();
    if (how === "gone") panes = [other()];
    else panes = [pane(3, { x: 0, y: 30, width: 800, height: 570 }, false), ...panes];
    tell();
    const r = await step();
    expect(r.ok).toBe(false);
    expect(r.text).toBe("I lost the homework window. Click it and ask me again.");
    await call("milo:scroll-page", undefined, false);
    await call("milo:scroll-top");
    expect(wheels).toEqual([]);
  }, 30_000);

  it("a small window over the middle: the wheel goes beside it", async () => {
    two();
    await front(other());
    await first();
    panes = [pane(3, { x: 80, y: 220, width: 240, height: 190 }, false), ...panes];
    tell();
    expect((await step()).ok).toBe(true);
    onlyHome();
    expect(home().pos).toBeGreaterThan(100);
  }, 30_000);
});

describe("as today (W1 a, b, d) and after the run", () => {
  it("one window that fills the screen: nothing dimmed, the wheel in the middle of the screen", async () => {
    panes = [pane(1, { x: 0, y: 24, width: 800, height: 576 }, true)];
    tell();
    await front(home());
    await first();
    expect(sent[0].every((v) => v > bright)).toBe(true);
    await step();
    expect([wheels[0].x, wheels[0].y]).toEqual([400, 312]);
  }, 30_000);

  it("one window on half the screen: the same picture as before (the rest dimmed), the wheel in its middle", async () => {
    panes = [pane(1, LEFT, true)];
    tell();
    await front(home());
    await first();
    expect(sent[0][0]).toBeGreaterThan(bright);
    expect(sent[0][1]).toBeLessThan(bright / 2);
    await step();
    expect([wheels[0].x, wheels[0].y]).toEqual([200, 315]);
  }, 30_000);

  it("a picked area: as today", async () => {
    two();
    await front(other());
    await call("milo:area-set", toOverlay(LEFT));
    await first();
    expect(sent[0][0]).toBeGreaterThan(bright);
    expect(sent[0][1]).toBeLessThan(bright / 2);
    await call("milo:scroll-page", undefined, false);
    expect([wheels[0].x, wheels[0].y]).toEqual([200, 315]);
  }, 30_000);

  it("list unknown, most questions outside the front window: he scrolls over the questions, the whole screen is the area", async () => {
    two();
    h.list = null;
    await front(other());
    const r = await first();
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.window?.x ?? 0, "not the chat's box").toBeLessThan(400);
    const s = await step();
    expect(s.ok).toBe(true);
    onlyHome();
    await call("milo:sweep-read", s.look, "do it", "Jake");
    expect(sent.at(-1)![0], "the homework is not dimmed").toBeGreaterThan(bright);
  }, 30_000);

  it("list unknown, the questions in the front window: as today", async () => {
    two();
    h.list = null;
    await front(home());
    await first();
    await step();
    onlyHome();
    expect([wheels[0].x, wheels[0].y]).toEqual([200, 315]);
  }, 30_000);

  it.each(["stop", "drop", "2 minutes"])("after %s the front window counts again", async (how) => {
    two();
    await front(other());
    if (how === "2 minutes") {
      vi.useFakeTimers();
      try {
        const p = first();
        await vi.advanceTimersByTimeAsync(5000);
        await p;
        await vi.advanceTimersByTimeAsync(2 * 60_000 + 1000);
      } finally {
        vi.useRealTimers();
      }
    } else {
      await first();
      fire(how === "stop" ? "milo:task-stop" : "milo:sweep-drop");
    }
    wheels = [];
    await call("milo:scroll-page", undefined, false);
    expect(wheels.length).toBeGreaterThan(0);
    expect(wheels.every((w) => w.hit === 2), "workWindow is the chat").toBe(true);
  }, 30_000);

  it("a new run chooses again", async () => {
    two();
    await front(other());
    await first();
    two("right");
    await front(other());
    await first();
    await step();
    onlyHome();
    expect(wheels.every((w) => w.x > 400)).toBe(true);
  }, 30_000);
});

// ---------- W5: one question, one line -----------------------------------------------------------
type Read = { ok: boolean; items: { answer: string; label: string; place: number }[] };
let said = 0;
/** the other window is a chat: it writes and scrolls by itself */
function chatter() {
  said++;
  other().doc = makeDoc(2800, [], 20 + said);
  other().pos = (said * 70) % 400;
}
/** one run: the first look, a second look with nothing moved, up, back, down, and a scroll-page with its look */
async function readings(): Promise<Read[]> {
  const run = `one ${++runs}`;
  const plan = async () => (await call("milo:sweep-plan", [], "do it", "Jake", { run, show: true })) as Read;
  const got = [await plan()];
  chatter();
  got.push(await plan());
  for (const to of ["up", "back", "down"]) {
    chatter();
    const s = await step(to);
    expect(s.ok, to).toBe(true);
    chatter();
    got.push((await call("milo:sweep-read", s.look, "do it", "Jake")) as Read);
  }
  chatter();
  expect((await call("milo:scroll-page", undefined, true)).moved).toBe(true);
  chatter();
  got.push(await plan());
  expect(got.map((r) => r.ok)).toEqual(got.map(() => true));
  return got;
}
/** every question (its answer says which one it is) keeps one place, and no two share one */
function oneEach(got: Read[]) {
  const by = new Map<string, Set<number>>();
  for (const r of got) for (const i of r.items) by.set(i.answer, (by.get(i.answer) ?? new Set()).add(i.place));
  expect(Object.fromEntries([...by].map(([a, p]) => [a, p.size])), "places per question").toEqual(Object.fromEntries([...by].map(([a]) => [a, 1])));
  expect(new Set([...by.values()].map((p) => [...p][0])).size, "two questions never share a place").toBe(by.size);
  expect(got.reduce((n, r) => n + r.items.length, 0), "known questions were read again").toBeGreaterThan(by.size);
}

describe("W5: what goes on in the other window never makes a known question new", () => {
  it.each(["home", "chat"])("the chat writes and scrolls between the looks (%s in front)", async (who) => {
    two();
    home().pos = 600;
    await front(who === "home" ? home() : other());
    oneEach(await readings());
    expect(wheels.every((w) => w.hit === 1)).toBe(true);
  }, 60_000);

  it("two different questions with the same number stay two, a real scroll still finds the known ones", async () => {
    two();
    home().pos = 600;
    label = () => "1";
    await front(home());
    oneEach(await readings());
  }, 60_000);

  it("the pictures for the places are one flat gray outside the window, from the first look on", async () => {
    const seen: number[] = [];
    const keep = PlaceMemory.prototype.keep;
    const spy = vi.spyOn(PlaceMemory.prototype, "keep").mockImplementation(function (this: PlaceMemory, g, ...rest) {
      const values = new Set<number>();
      for (let y = 40; y < 590; y++) for (let x = 410; x < 790; x++) values.add(g.d[y * g.w + x]);
      seen.push(values.size);
      return keep.call(this, g, ...rest);
    });
    try {
      two();
      home().pos = 600;
      await front(home());
      await readings();
    } finally {
      spy.mockRestore();
    }
    expect(seen.length).toBeGreaterThanOrEqual(6);
    expect(seen).toEqual(seen.map(() => 1));
  }, 60_000);

  // his own bar is at the top center, half over the homework window and half beside it: that check needs the whole picture
  it.each([true, false])("\"shows_in_pictures\" as today (his bar is in the pictures: %s)", async (shows) => {
    two();
    await front(home());
    await first();
    miloBar = shows;
    expect((await step()).ok).toBe(true);
    expect(h.logs.some((l) => l.includes("shows_in_pictures"))).toBe(shows);
  }, 30_000);
});

describe("privacy", () => {
  it("the list is used, and no title or app name of it reaches the AI or the log", async () => {
    two();
    await front(other());
    h.logs.length = 0;
    await first();
    const s = await step();
    await call("milo:sweep-read", s.look, "do it", "Jake");
    await call("milo:scroll-page", undefined, false);
    expect(h.listed, "the list was asked for").toBeGreaterThan(0);
    const all = JSON.stringify([h.logs, aiArgs]);
    expect(all).not.toContain("SECRETTITLE");
    expect(all).not.toContain("SECRETAPP");
  }, 30_000);
});

describe("the whole homework at once (Dec 24, evening: 37 and 38 stood above 17, and he threw them away)", () => {
  const TAB = "https://tcu.brightspace.com/d2l/le/lessons/7/topics/9", FILE = "/content/topics/9/file";
  type Q = { section: string; problem: string; part: string; extra: string; asks: string; files: string[] };
  const q = (problem: string, part = "", files: string[] = []): Q => ({ section: "", problem, part, extra: "", asks: `SECRETASK ${problem}${part}`, files });
  const bodies: any[] = [];
  const ai = (list: Q[]) => {
    forgetList();
    bodies.length = 0;
    h.tool = (body) => {
      bodies.push(body);
      const said = body.messages[0].content.at(-1).text as string;
      return /^Give the LIST/.test(said) ? { questions: list } : { answers: [...said.matchAll(/^id (\d+): /gm)].map((m) => ({ id: Number(m[1]), calc: ["2*21"], work: "", answer: `SECRETANSWER {1}`, missing: "" })) };
    };
  };
  const whole = (what: unknown, run = `win ${runs}`) => call("milo:sweep-plan", [], "do it", "Jake", { run, show: true, whole: what });
  const chrome = () => (home().app = "Google Chrome", tell());
  const file = () => ((h.url = TAB), Object.entries({ [`/d2l/api/le/1.100/7${FILE}`]: homeworkDocx(), ...Object.fromEntries(Object.entries(DATA).map(([n, rows]) => [`/content/enforced/1-X/${n}.xlsx`, sheet(rows)])) }).forEach(([k, b]) => (h.files[k] = b)));
  const logs = () => JSON.stringify(h.logs);

  it("the file of the class, with the chat in front: no picture of the screen, no scroll, every word and picture, the data file counted, no one's answers opened", async () => {
    two();
    chrome();
    other().app = "Claude";
    tell();
    await front(other());
    file();
    ai([q("37", "a"), q("37", "b"), q("17", "", ["Harbor"]), q("8.A1"), q("8.A4", "", ["Nowhere"])]);
    const r = await whole("file", `win ${++runs}`);
    expect(r.whole.lines.map((l: any) => l.label)).toEqual(["37a", "37b", "17", "8.A1", "8.A4"]);
    expect([sent.length, wheels.length]).toEqual([0, 0]);
    const content = bodies[0].messages[0].content;
    expect(content.filter((b: any) => b.type === "image")).toHaveLength(6);
    const all = (await Promise.all(r.whole.groups.map((_: unknown, g: number) => call("milo:sweep-read", g, "do it", "Jake")))).flatMap((x) => x.answers);
    expect(all.map((a: any) => a.answer)).toEqual(Array(5).fill("SECRETANSWER 42"));
    const told = bodies.slice(1).map((b) => b.messages[0].content.at(-1).text).join("\n");
    expect(told).toMatch(/DATA FILE Harbor[\s\S]*"Rating": 44 numbers, mean/);
    expect(told).toMatch(/DATA FILE Nowhere: it is not in the class/);
    expect(h.got.join(" ")).not.toMatch(/answers/i);
    // the pages are the same bytes in both calls (they come from the cache), and nothing of them is in the log
    expect(JSON.stringify(bodies[1].messages[0].content.slice(0, -1))).toBe(JSON.stringify(content.slice(0, -1)));
    expect(logs()).not.toMatch(/SECRET/);
  }, 30_000);

  it("a study guide about a problem: the class of the homework, that problem, its chapter; not the next exam", async () => {
    two();
    chrome();
    other().app = "Claude";
    tell();
    await front(other());
    file();
    h.url = TAB.replace("/7/", "/70707/"); // (a real course number: 4 digits or more)
    h.files[`/d2l/api/le/1.100/70707${FILE}`] = homeworkDocx();
    ai([q("16", "a"), q("16", "b"), q("17")]);
    const list = h.tool!, wrote: any[] = [], SAID = "create me a study guide based on problem sixteen in my homework";
    h.tool = (b) => (b.tools[0].name === "pick" ? { ids: [1, 2], ask: "" } : b.tools[0].name === "study_guide" ? (wrote.push(b), { title: "x", sections: [{ topic: "Two means", points: ["a point"] }] }) : list(b));
    h.home = mkdtempSync(join(tmpdir(), "milo-hw-")); // (a place this user may write)
    await call("kit:classes-save", [{ id: "s1", name: "Statistical Analysis", code: "INSC 20153", subject: "stats", color: "#fff" }, { id: "b1", name: "Biology", code: "BIOL 10504", subject: "science", color: "#fff" }], null);
    const task = await call("kit:task-class", { request: SAID, app: "notes", portal: "https://tcu.brightspace.com" });
    expect(task).toMatchObject({ classId: "s1", ask: null });
    const r = await call("kit:guide", SAID, "https://tcu.brightspace.com");
    expect(r).toMatchObject({ ok: true, kind: "built", title: "Statistical Analysis: problem 16 study guide", exam: null });
    const said = JSON.stringify(wrote[0].messages);
    expect(said).toMatch(/16a: SECRETASK 16a.*16b: SECRETASK 16b.*Covers: problem 16 \(chapter 8\)/);
    expect(said).not.toMatch(/SECRETASK 17|Exam/);
    expect(h.got.join(" ")).not.toMatch(/answers/i);
    expect(logs()).not.toMatch(/SECRET/);
    h.home = "/nonexistent-milo-test";
  }, 30_000);

  it("one big job for the server: its size is what he does, every answer counts in it, and it ends when the last one is in", async () => {
    two();
    chrome();
    await front(home());
    file();
    ai([q("37", "a"), q("37", "b"), q("37", "c"), q("17", "a"), q("17", "b"), q("18", "a"), q("18", "b"), q("19")]);
    const doors: any[] = [], within: (string | undefined)[] = [], month = { percent: 80, level: "warn", resets: "2027-02-01" };
    let room = true;
    const real = h.tool!;
    // (the AI is stood in for above gateway.ts, which counts a job's calls: so it is counted here)
    h.tool = (b) => { const j = jobNow(); if (j) j.calls++; within.push(idOf(j)); return real(b); };
    h.server = (route, o) => {
      if (route !== "job") return null;
      const b = JSON.parse(o.body);
      doors.push(b);
      const no = { ok: false, why: "room", text: "There isn't enough left of this month's AI for all of that. There is enough for the first 6 problems, if you want that. It starts again February 1.", fits: 6, unit: "problems", month };
      return new Response(JSON.stringify(b.op === "open" && !room ? no : { ok: true, given: b.how === "failed" ? "all" : "none", ...(b.how === "failed" ? { text: "That didn't work out, so it didn't use any of your month." } : {}), month }));
    };
    try {
      const r = await whole("file", `win ${++runs}`);
      const groups = r.whole.groups.length;
      expect(groups).toBeGreaterThan(1);
      expect(doors).toEqual([{ op: "open", id: expect.any(String), kind: "homework", size: 8, pages: 6 }]); // (the 6 pictures of the file go along with every call)
      for (let g = 0; g < groups; g++) (expect(doors).toHaveLength(1), await call("milo:sweep-read", g, "do it", "Jake"));
      await vi.waitFor(() => expect(doors[1]).toEqual({ op: "end", id: doors[0].id, how: "done" }));
      expect(within).toEqual([undefined, ...Array(groups).fill(doors[0].id)]); // (the list comes first, and says how big it is)
      // Stop in the middle: the student's Stop
      doors.length = 0;
      await whole("file", `win ${++runs}`);
      fire("milo:sweep-drop");
      await vi.waitFor(() => expect(doors[1]).toMatchObject({ how: "stopped" }));
      // not one answer: failed, given back, and he says so with the last of them
      doors.length = 0;
      const works = h.tool!;
      h.tool = (b) => { const r = works(b); return r.questions ? r : { answers: [] }; };
      await whole("file", `win ${++runs}`);
      const got: any[] = [];
      for (let g = 0; g < groups; g++) got.push(await call("milo:sweep-read", g, "do it", "Jake"));
      expect(doors[1]).toMatchObject({ how: "failed" });
      expect(got.map((x) => x.back)).toEqual([...Array(groups - 1).fill(undefined), "That didn't work out, so it didn't use any of your month."]);
      // no room: nothing is answered. The server counts questions; he offers whole problems, as the student counts them
      doors.length = within.length = 0;
      room = false;
      expect(await whole("file", `win ${++runs}`)).toEqual({ ok: false, ask: true, fits: 2, text: "There isn't enough left of this month's AI for all of that. There is enough for the first 2 problems, if you want that. It starts again February 1.", rest: "There isn't enough left of this month's AI for all of the rest. It starts again February 1." });
      expect([doors.length, within.length]).toEqual([1, 0]);
    } finally {
      h.server = null;
    }
  }, 30_000);

  it("only some: the others are not answered, their data is not fetched, and nothing that fits is asked back", async () => {
    two();
    chrome();
    await front(home());
    file();
    ai([q("37", "a", ["TownPlan"]), q("37", "b"), q("17", "", ["Harbor"]), q("8.A1")]);
    const list = h.tool!;
    let ids = [3];
    const picks: any[] = [];
    h.tool = (b) => (b.tools[0].name === "pick" ? (picks.push(b), { ids, ask: "" }) : list(b));
    const say = (said: string) => call("milo:sweep-plan", [], said, "Jake", { run: `win ${++runs}`, show: true, whole: "file" });
    const r = await say("only do problem seventeen");
    expect(r.whole).toMatchObject({ lines: [{ id: 3, label: "17" }], groups: [[3]], some: { left: 3, told: "problem 17" } });
    expect((await call("milo:sweep-read", 0, "", "")).answers).toHaveLength(1);
    expect(h.got.join(" ")).toMatch(/Harbor/);
    expect(h.got.join(" ")).not.toMatch(/TownPlan/);
    ids = [1, 2, 4];
    expect((await say("now do the rest")).whole.some).toEqual({ left: 1, told: "problems 37 and 8.A1" });
    expect(JSON.stringify(picks[1].messages)).toMatch(/only do problem seventeen.*got: 17/);
    // the homework is read once: the same names every time he asks, unless he says something is missing
    const lists = () => bodies.filter((b) => /^Give the LIST/.test(b.messages[0].content.at(-1).text)).length;
    expect(lists()).toBe(1);
    ids = [3];
    await say("you missed one, do 17");
    expect(lists()).toBe(2);
    h.files[`/d2l/api/le/1.100/7${FILE}`] = groupsDocx(); // the professor put another file there
    await say("do 17");
    expect(lists()).toBe(3);
    ids = [];
    expect(await say("do problem 40")).toEqual({ ok: false, ask: true, text: "I see problems 37, 17 and 8.A1. Which one do you want?" });
    expect(logs()).not.toMatch(/SECRET/);
  }, 30_000);

  it.each<[string, () => void | Promise<void>]>([
    ["he works in another app, an old homework tab stands behind it", async () => { other().app = "Microsoft Word"; tell(); await front(other()); }],
    ["the tab shows no file", () => { h.url = "https://tcu.brightspace.com/d2l/home"; }],
    ["a page of somebody else that looks like it", () => { h.url = TAB.replace("tcu.brightspace.com", "brightspace.com.evil.io"); }],
    ["the file does not come", () => { h.files = {}; }],
    ["there is no question in it", () => ai([])],
  ])("none: %s: he goes over the screen instead", async (_n, change) => {
    two();
    chrome();
    await front(home());
    file();
    ai([q("1")]);
    await change();
    expect(await whole("file", `win ${++runs}`)).toMatchObject({ ok: false, none: true });
  }, 30_000);

  it("no file: from the middle to the top, then down to the end, only the homework's window, and all of it in one call", async () => {
    two();
    await front(other());
    home().pos = 900;
    ai([q("37"), q("17")]);
    const f = await call("milo:sweep-plan", [], "do it", "Jake", { run: `win ${++runs}`, show: true, whole: true });
    const at = new Map([[f.look, home().pos]]);
    const way = await walkPages({ step: async (to) => { const s: any = await step(to); if (s.ok && !s.ended) at.set(s.look, home().pos); return s; }, drop: () => {}, stopped: () => false }, f.look);
    if (!way.ok) throw new Error(way.text);
    const seen = way.looks.map((l) => at.get(l)!);
    expect(seen[0]).toBe(0);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(maxPos(home()));
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1], "no gap between two screens").toBeLessThan(home().box.height - BAR);
    onlyHome();
    const r = await whole(way.looks);
    expect(r.whole.lines.map((l: any) => l.label)).toEqual(["37", "17"]);
    const pics = bodies[0].messages[0].content.filter((b: any) => b.type === "image");
    expect(pics).toHaveLength(way.looks.length);
    expect((await call("milo:sweep-read", 0, "", "")).answers).toHaveLength(2);
    expect(bodies).toHaveLength(2);
  }, 60_000);

  it("Stop while the AI lists: nothing goes on", async () => {
    two();
    chrome();
    await front(home());
    file();
    ai([q("1")]);
    const list = h.tool!;
    h.tool = async (b) => (fire("milo:sweep-drop"), list(b));
    expect(await whole("file", `win ${++runs}`)).toMatchObject({ ok: false, text: "Stopped." });
    expect((await call("milo:sweep-read", 0, "", "")).ok).toBe(false);
  }, 30_000);
});
