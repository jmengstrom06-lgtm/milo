// The real handlers in main.ts, driven as tests/sweepSamePlace.test.ts does, on a drawn document viewer:
// milo:sweep-step (move, settle, picture, pageStep, keep it under a look number), milo:sweep-read (one kept look to the
// AI, places in look order) and milo:scroll-page (no more "moved" for a fading bar, no more "the end" for a thin slide).
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  listeners: new Map<string, any[]>(),
  logs: [] as unknown[][],
  plan: null as null | ((...a: any[]) => Promise<any>),
  /** the screen right now; `tag` says which page position it shows (it travels into the picture sent to the AI) */
  frame: null as null | (() => { w: number; h: number; d: Uint8Array; tag?: string }),
  cursor: { x: 790, y: 590 },
  onScroll: null as null | ((dy: number) => void),
  onClick: null as null | ((x: number, y: number) => void),
}));
vi.mock("../src/main/hands", async (orig) => ({
  ...(await orig<typeof import("../src/main/hands")>()),
  scrollAt: async (_x: number, _y: number, dy: number) => (h.onScroll?.(dy), true),
  pressKeys: async () => {},
  click: async (x: number, y: number) => void h.onClick?.(x, y),
  typeText: async () => {},
}));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  type Pic = { w: number; h: number; d: Uint8Array; tag?: string };
  const image = (p: Pic): any => ({
    isEmpty: () => false,
    getSize: () => ({ width: p.w, height: p.h }),
    resize: ({ width, height }: { width: number; height?: number }) => {
      const H = height ?? Math.round((p.h * width) / p.w);
      const d = new Uint8Array(width * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < width; x++) d[y * width + x] = p.d[Math.floor((y * p.h) / H) * p.w + Math.floor((x * p.w) / width)];
      return image({ w: width, h: H, d, tag: p.tag });
    },
    crop: (r: { x: number; y: number; width: number; height: number }) => {
      const d = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) d[y * r.width + x] = p.d[(y + r.y) * p.w + x + r.x];
      return image({ w: r.width, h: r.height, d, tag: p.tag });
    },
    toBitmap: () => {
      const b = Buffer.alloc(p.w * p.h * 4, 255);
      for (let i = 0; i < p.d.length; i++) b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = p.d[i];
      return b;
    },
    toJPEG: () => Buffer.from(p.tag ?? "jpeg"),
    toPNG: () => Buffer.from(p.tag ?? "png"),
  });
  const display = () => {
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    return { id: 1, bounds, workArea: bounds, scaleFactor: 1, size: { width: 800, height: 600 } };
  };
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ ...h.cursor }), on: () => {} },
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

import { makeDoc, maxScroll, PANE, viewer, type Doc } from "./fixtures/pixelPage";

const STEP = PANE.height * 0.55;
const call = (channel: string, ...args: unknown[]) => {
  const f = h.handlers.get(channel);
  expect(f, `main.ts handles ${channel}`).toBeDefined();
  return f({}, ...args);
};

/** The viewer as a student has it: the zoom bar comes at every scroll and fades, a window beside it is busy. */
let doc: Doc, pos = 0, scrolledAt = 0, shots = 0, amounts: number[] = [];
function open(d: Doc, at = 0) {
  doc = d;
  pos = at;
  scrolledAt = -1e9;
}
const frame = () => {
  const since = Date.now() - scrolledAt;
  const g = viewer(doc, { scroll: pos, zoom: Math.max(0, Math.min(1, (700 - since) / 300)), counter: `${1 + Math.floor(pos / doc.pageHeight)}/4`, busy: ++shots });
  return { ...g, tag: `at:${pos}` };
};
/** every 5th line is a question; its box, as the AI would give it for the picture taken at `at` */
const questions = (at: number) =>
  doc.lines.flatMap((l, i) => (i % 5 === 1 && l.y >= at && l.y + 14 <= at + PANE.height ? [{ label: String((i - 1) / 5 + 1), box: { x: 84, y: PANE.y + l.y - at, width: l.s.length * 12, height: 14 }, work: "w", answer: `SECRETANSWER${i}`, printed: true, input: { kind: "none" } }] : []));
let asked: number[] = [];
let ai: (at: number) => Promise<{ delay?: number; fail?: boolean }>;

beforeEach(async () => {
  if (!h.handlers.has("milo:scroll-page")) {
    vi.useFakeTimers(); // main.ts's background watchers never tick
    await import("../src/main/main");
    vi.useRealTimers();
  }
  h.logs.length = 0;
  amounts = [];
  asked = [];
  ai = async () => ({});
  h.frame = frame;
  h.onClick = null;
  h.onScroll = (dy) => {
    amounts.push(dy);
    pos = Math.max(0, Math.min(maxScroll(doc), pos + Math.round(dy)));
    scrolledAt = Date.now();
  };
  h.plan = async (b64: string) => {
    const tag = Buffer.from(b64, "base64").toString();
    const at = Number(/^at:(\d+)$/.exec(tag)?.[1] ?? NaN);
    expect(at, "the AI is sent a picture of the page").not.toBeNaN();
    asked.push(at);
    const how = await ai(at);
    if (how.delay) await new Promise((r) => setTimeout(r, how.delay));
    if (how.fail) return { ok: false, text: "The AI is busy." };
    return { ok: true, data: { more_below: at < maxScroll(doc), questions: questions(at) } };
  };
}, 60_000);
afterEach(() => vi.restoreAllMocks());

const scrollPage = (up = false) => call("milo:scroll-page", PANE, up);

describe("milo:scroll-page knows when the page has ended (A2, A3)", () => {
  it.each([false, true])("at the end (up: %s), with a fading zoom bar and a busy window beside: said within 2 looks, after a longer scroll", async (up) => {
    const d = makeDoc(2800);
    open(d, up ? 0 : maxScroll(d));
    const said = [(await scrollPage(up)).moved];
    if (said[0] !== false) said.push((await scrollPage(up)).moved);
    expect(said.at(-1)).toBe(false);
    expect(Math.max(...amounts.map(Math.abs)), "one longer scroll before giving up").toBeGreaterThanOrEqual(0.85 * PANE.height);
  }, 30_000);
  it("a page that moves: moved", async () => {
    open(makeDoc(2800), 300);
    expect((await scrollPage()).moved).toBe(true);
    expect((await scrollPage(true)).moved).toBe(true);
  }, 30_000);
  it("slides with little ink, one after another: each is a move (he stopped early on 113 of 150 test decks)", async () => {
    const thin = (s: string): Doc => ({ height: 2000, pageHeight: 2000, lines: [{ y: 120, s }] });
    const titles = ["WHAT IS A TARIFF", "NAME A PUBLIC GOOD", "DEFINE SUNK COST", "WHO SETS THE RATE"];
    let n = 0;
    open(thin(titles[0]));
    // nothing else on this screen changes: the flip is all there is to see
    h.frame = () => ({ ...viewer(doc, { busy: 1 }), tag: "at:0" });
    h.onScroll = () => void (doc = thin(titles[++n]));
    for (let i = 1; i < titles.length; i++) expect((await scrollPage()).moved, titles[i]).toBe(true);
  }, 30_000);
  it("1.5 screens of empty space in the middle: he goes on to the end", async () => {
    const d = makeDoc(3200, [[600, 600 + 1.5 * PANE.height]], 4);
    open(d);
    let calls = 0;
    while ((await scrollPage()).moved && ++calls < 25);
    expect(pos).toBe(maxScroll(d));
    expect(calls).toBeLessThan(20);
  }, 60_000);
});

// The signatures: invoke("milo:sweep-step", to, at, area) -> RTStep; invoke("milo:sweep-read", look, extra, name) -> RTRead.
const first = async (run: string) => {
  const r = await call("milo:sweep-plan", [], "do it", "Jake", { run, show: true });
  expect(r.ok).toBe(true);
  return r;
};
const step = async (to: string, at?: unknown) => {
  const r = await call("milo:sweep-step", to, at, PANE);
  expect(r.ok).toBe(true);
  return r as { ok: true; look: number; ended: boolean; travelled: number; nothingNew: boolean };
};
const read = (look: number) => call("milo:sweep-read", look, "do it", "Jake");
/** RTDeps.drop: "milo:sweep-drop", when main needs to be told (it may also not wait for an unread look at all) */
const drop = (look: number) => h.handlers.get("milo:sweep-drop")?.({}, look) ?? h.listeners.get("milo:sweep-drop")?.forEach((f) => f({}, look));
/** one place for one answer, over all these readings */
function places(readings: { items: { answer: string; place: number }[] }[]) {
  const by = new Map<string, Set<number>>();
  for (const r of readings) for (const i of r.items) by.set(i.answer, (by.get(i.answer) ?? new Set()).add(i.place));
  return by;
}
const oneEach = (by: Map<string, Set<number>>) => {
  for (const [a, p] of by) expect([...p].length, `${a} has one place`).toBe(1);
  expect(new Set([...by.values()].map((p) => [...p][0])).size, "two questions never share one").toBe(by.size);
};

describe("milo:sweep-step and milo:sweep-read", () => {
  it("a step moves the page and keeps the picture, with a fading bar and a busy window: no AI yet", async () => {
    open(makeDoc(2800));
    await first("a");
    const sent = asked.length;
    const s = await step("down");
    expect([s.ended, s.nothingNew]).toEqual([false, false]);
    expect(Math.abs(s.travelled - STEP)).toBeLessThanOrEqual(3);
    expect(asked.length).toBe(sent);
    const u = await step("up");
    expect(Math.abs(u.travelled + STEP)).toBeLessThanOrEqual(3);
    expect(u.look).not.toBe(s.look);
  }, 30_000);
  it("a step takes under 2 s even while the window beside it never stands still", async () => {
    open(makeDoc(2800));
    await first("a2");
    const t = Date.now();
    await step("down");
    expect(Date.now() - t).toBeLessThan(2000);
  }, 30_000);
  it("at the end: ended, after at most 2 pictures that hold nothing new; no read of them needed", async () => {
    const d = makeDoc(2800);
    open(d, maxScroll(d));
    await first("b");
    let n = 0;
    for (; n < 3; n++) {
      const s = await step("down");
      if (s.ended) break;
      expect(s.nothingNew).toBe(true);
    }
    expect(n).toBeLessThan(3);
    expect(asked.length).toBe(1);
  }, 30_000);
  it("the empty end of the last page is not read (A5)", async () => {
    const d = makeDoc(2000, [[900, 2000]], 1, 2000);
    open(d, 900 - PANE.height);
    await first("b2");
    expect((await step("down")).nothingNew).toBe(true);
  }, 30_000);
  it("places are settled in the order of the pictures, whatever order the answers come in", async () => {
    open(makeDoc(2800));
    const r0 = await first("c");
    const looks = [(await step("down")).look, (await step("down")).look, (await step("down")).look];
    const at = [...looks.keys()].map((i) => Math.round((i + 1) * STEP));
    ai = async (p) => ({ delay: 400 - 100 * at.findIndex((a) => Math.abs(a - p) <= 3) });
    const got = await Promise.all(looks.map(read));
    expect(got.map((r) => r.ok)).toEqual([true, true, true]);
    const by = places([r0, ...got]);
    expect([...by.keys()].length).toBeGreaterThanOrEqual(4);
    oneEach(by);
  }, 30_000);
  it("a look that is dropped does not hold up the ones after it", async () => {
    open(makeDoc(2800));
    await first("c2");
    const skipped = (await step("down")).look;
    const second = (await step("down")).look;
    const third = (await step("down")).look;
    await drop(skipped);
    const got = await Promise.race([Promise.all([read(third), read(second)]), new Promise((r) => setTimeout(() => r("stuck"), 8000))]);
    expect(got === "stuck" ? "stuck" : (got as { ok: boolean }[]).map((r) => r.ok)).toEqual([true, true]);
  }, 30_000);
  it("up to the top and back: the student's place joins the first look, and what is below is known by it", async () => {
    open(makeDoc(2800), 600);
    const r0 = await first("d");
    const ups = [await step("up"), await step("up"), await step("up")];
    const back = await step("back");
    expect(pos).toBe(600);
    expect(back.travelled).toBeGreaterThan(0);
    const down = await step("down");
    const looks = [...ups.filter((s) => !s.ended).map((s) => s.look), back.look, down.look];
    const got = [] as any[];
    for (const l of looks) got.push(await read(l));
    const again = got.at(-2)!, below = got.at(-1)!;
    expect(places([r0, again]).size).toBe(r0.items.length);
    oneEach(places([r0, again, below]));
  }, 40_000);
  it("Next clicks where it was told and takes the new page", async () => {
    open(makeDoc(540, [], 2));
    await first("e");
    const clicks: number[][] = [];
    h.onClick = (x, y) => void (clicks.push([x, y]), (doc = makeDoc(540, [], 3)));
    const s = await step("next", { x: 300, y: 560 });
    expect(clicks).toEqual([[300, 560]]);
    expect([s.ended, s.nothingNew]).toEqual([false, false]);
  }, 30_000);
  it("a failed read can be tried again with the same picture; a read one is dropped", async () => {
    open(makeDoc(2800));
    await first("f");
    const { look } = await step("down");
    let n = 0;
    ai = async () => ({ fail: !n++ });
    expect((await read(look)).ok).toBe(false);
    expect((await read(look)).ok).toBe(true);
    expect(asked.slice(-2)[0]).toBe(asked.at(-1));
    const sent = asked.length;
    expect((await read(look)).ok).toBe(false);
    expect(asked.length).toBe(sent);
  }, 30_000);
  const gone = async (look: number) => {
    const sent = asked.length;
    expect((await read(look)).ok).toBe(false);
    expect(asked.length, "no picture is left to send").toBe(sent);
  };
  it("Stop drops all pictures", async () => {
    open(makeDoc(2800));
    await first("g");
    const { look } = await step("down");
    for (const stop of h.listeners.get("milo:task-stop") ?? []) await stop({});
    await gone(look);
  }, 30_000);
  it("a new run drops them", async () => {
    open(makeDoc(2800));
    await first("h1");
    const { look } = await step("down");
    await first("h2");
    await gone(look);
  }, 30_000);
  it("so do 2 minutes", async () => {
    open(makeDoc(2800));
    vi.useFakeTimers();
    try {
      const run = async <T,>(p: Promise<T>) => (await vi.advanceTimersByTimeAsync(5000), p);
      await run(first("i"));
      const { look } = await run(step("down"));
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 1000);
      await gone(look);
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);
  it("nothing of the page is written to the log or to disk", async () => {
    const writes: string[] = [];
    for (const k of ["writeFileSync", "appendFileSync", "createWriteStream", "writeFile", "appendFile"] as const) vi.spyOn(fs, k).mockImplementation(((p: unknown) => void writes.push(String(p))) as never);
    for (const k of ["writeFile", "appendFile"] as const) vi.spyOn(fs.promises, k).mockImplementation((async (p: unknown) => void writes.push(String(p))) as never);
    open(makeDoc(2800));
    await first("j");
    const { look } = await step("down");
    await read(look);
    const all = JSON.stringify(h.logs);
    expect(all).not.toContain("SECRETANSWER");
    for (const l of doc.lines) expect(all).not.toContain(l.s);
    expect(all).not.toMatch(/"data":\[|"type":"Buffer"|"d":\{/);
    expect(all.length).toBeLessThan(5000);
    expect(writes.filter((p) => !/usage\.json$/.test(p))).toEqual([]);
  }, 30_000);
  it("the app's side of the two calls", () => {
    const pre = fs.readFileSync("src/main/preload.ts", "utf8");
    expect(pre).toMatch(/invoke\("milo:sweep-step"/);
    expect(pre).toMatch(/invoke\("milo:sweep-read"/);
    expect(fs.readFileSync("src/renderer/App.tsx", "utf8")).toMatch(/through\b/);
  });
});
