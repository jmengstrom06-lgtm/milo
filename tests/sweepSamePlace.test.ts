// The sweep with problems known by their place (samePlace.ts). Dec 22 live test: 2 problems became 7.
//   S3 the sweep-plan handler attaches place / fuller / printed, keeps pictures on the Mac
//   S4 show / read-only mode: one card per place, nothing recorded is overwritten by another place
//   S5 fill mode is main, exactly (tests/fixtures/sweepCoreMain.ts is main's, frozen)
//   S6 the AI request: unchanged unless showing    S7 the words at the end
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  listeners: new Map<string, any[]>(),
  logs: [] as unknown[][],
  plan: null as null | ((...a: any[]) => Promise<any>),
  screen: { width: 480, height: 600, scale: 1 },
  picture: null as null | { w: number; h: number; d: Uint8Array },
  cursor: { x: 470, y: 590 },
  wheel: true, // the native helper can use the wheel
  onScroll: null as null | (() => void),
  keys: [] as string[],
}));
vi.mock("../src/main/hands", async (orig) => ({
  ...(await orig<typeof import("../src/main/hands")>()),
  scrollAt: async () => (h.wheel ? (h.onScroll?.(), true) : false),
  pressKeys: async (k: string) => void (h.keys.push(k), k !== "escape" && h.onScroll?.()),
  click: async () => {},
  typeText: async () => {},
}));

vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  type Pic = { w: number; h: number; d: Uint8Array };
  const image = (p: Pic): any => ({
    isEmpty: () => false,
    getSize: () => ({ width: p.w, height: p.h }),
    resize: ({ width, height }: { width: number; height: number }) => {
      const d = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) d[y * width + x] = p.d[Math.floor((y * p.h) / height) * p.w + Math.floor((x * p.w) / width)];
      return image({ w: width, h: height, d });
    },
    crop: (r: { x: number; y: number; width: number; height: number }) => {
      const d = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) d[y * r.width + x] = p.d[(y + r.y) * p.w + x + r.x];
      return image({ w: r.width, h: r.height, d });
    },
    toBitmap: () => {
      const b = Buffer.alloc(p.w * p.h * 4, 255);
      for (let i = 0; i < p.d.length; i++) b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = p.d[i];
      return b;
    },
    toJPEG: () => Buffer.from("jpeg"),
    toPNG: () => Buffer.from("png"),
  });
  const display = () => {
    const bounds = { x: 0, y: 0, width: h.screen.width, height: h.screen.height };
    return { id: 1, bounds, workArea: bounds, scaleFactor: h.screen.scale, size: { width: bounds.width, height: bounds.height } };
  };
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    ipcMain: {
      handle: (c: string, f: unknown) => h.handlers.set(c, f),
      on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]),
      once: () => {},
      removeHandler: () => {},
      removeAllListeners: () => {},
    },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ ...h.cursor }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(h.picture!) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: (...a: unknown[]) => void h.logs.push(a), saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return { ...real, sweepPlan: (...a: Parameters<typeof real.sweepPlan>) => (h.plan ? h.plan(...a) : real.sweepPlan(...a)) };
});

import { brainTrouble, sweepPlan } from "../src/main/brain";
import { PlaceMemory } from "../src/main/samePlace";
import { sweepCore, sweepSummary, type SweepItemCore, type SweepOutcome } from "../src/main/sweepCore";
import * as main from "./fixtures/sweepCoreMain";
import { shoot, SCREEN, type Block, type Shot } from "./fixtures/pixelPage";

type Item = SweepItemCore & { id?: number; place?: number; fuller?: boolean; printed?: boolean };

// =============================================================================================
// S4: scripted looks. Each entry is what one screen reads as; scrolling goes to the next.
function looks(list: Item[][]) {
  let pos = 0;
  const skips: string[][] = [];
  const shown: { label: string; answer: string; inItems: boolean }[] = [];
  return {
    skips,
    shown,
    deps: {
      plan: async (skip: string[]) => (skips.push([...skip]), { ok: true as const, items: list[pos].map((i) => ({ ...i })), more: pos < list.length - 1 }),
      fill: async (i: Item, items: Item[]) => (shown.push({ label: i.label, answer: i.answer, inItems: items.includes(i) }), false),
      scroll: async () => (pos < list.length - 1 ? (pos++, true) : false),
      top: async () => void (pos = 0),
      stopped: () => false,
    },
  };
}
const it_ = (label: string, answer: string, place?: number, more: Partial<Item> = {}): Item => ({ label, answer, kind: "none", printed: false, ...(place === undefined ? {} : { place, fuller: false }), ...more });
const run = async (list: Item[][], fill = false) => {
  const f = looks(list);
  const o = await sweepCore<Item>(f.deps, { fill, start: "top" });
  return { ...f, o, card: o.results.map((r) => [r.label, r.answer]) };
};

describe("S4: show mode goes by place", () => {
  it("the same place read again, renumbered and reworded: not shown, counted or labelled again", async () => {
    const r = await run([[it_("1", "225", 10)], [it_("3", "225 tickets", 10), it_("4", "$1750", 11)], [it_("5", "1,750 dollars", 11), it_("6", "225.", 10)]]);
    expect(r.card).toEqual([["1", "225"], ["4", "$1750"]]);
    expect(r.shown.map((s) => s.label)).toEqual(["1", "4"]);
  });
  it("fuller: the new answer is shown again under the first label, and replaces the old one (E2, E4)", async () => {
    const r = await run([[it_("1", "half read", 10), it_("2", "B", 11)], [it_("7", "read whole", 10, { fuller: true })]]);
    expect(r.card).toEqual([["1", "read whole"], ["2", "B"]]);
    expect(r.shown.map((s) => [s.label, s.answer])).toEqual([["1", "half read"], ["2", "B"], ["1", "read whole"]]);
    expect(r.shown.every((s) => s.inItems)).toBe(true);
  });
  it("Stop right after a cut-off question was read whole: the app's own list has the new answer", async () => {
    const list = [[it_("1", "A1", 1), it_("2", "GUESS from half", 2, { printed: true })], [it_("2", "RIGHT, read whole", 2, { fuller: true, printed: true })], [it_("3", "A3", 3)]];
    const f = looks(list);
    const app = new Map<string, string>(); // App.tsx doItem: its list, by label
    let stop = false;
    const scroll = f.deps.scroll;
    let n = 0;
    const o = await sweepCore<Item>({ ...f.deps, fill: async (i) => (app.set(i.label, i.answer), false), scroll: async () => (++n === 2 ? ((stop = true), true) : scroll()), stopped: () => stop }, { fill: false, start: "top" });
    expect(o.stopped).toBe(true);
    expect([...app]).toEqual([["1", "A1"], ["2", "RIGHT, read whole"]]);
  });
  it("E1: every known question carries its card label before anything on that screen is shown", async () => {
    const list = [[it_("1", "A1", 1), it_("2", "A2", 2)], [it_("1", "A2 again", 2), it_("2", "A3", 3), it_("3", "A1 again", 1)]];
    const f = looks(list);
    const card = new Map<number, string>(); // place -> the label it went on the card with
    const wrong: string[] = [];
    await sweepCore<Item>(
      { ...f.deps, fill: async (i, items) => {
        for (const x of items) if (card.has(x.place!) && x.label !== card.get(x.place!)) wrong.push(`place ${x.place} tagged ${x.label}, on the card as ${card.get(x.place!)}`);
        card.set(i.place!, i.label);
        return false;
      } },
      { fill: false, start: "top" }
    );
    expect(wrong).toEqual([]);
    expect([...card]).toEqual([[1, "1"], [2, "2"], [3, "3"]]);
  });
  it("not fuller: the first answer stays", async () => {
    const r = await run([[it_("1", "252", 10)], [it_("1", "250", 10)]]);
    expect(r.card).toEqual([["1", "252"]]);
  });
  it("a new place whose unprinted label is taken gets the next whole number above all used", async () => {
    const r = await run([[it_("1", "a", 1), it_("4", "b", 2)], [it_("1", "c", 3)], [it_("1", "d", 4)]]);
    expect(r.card).toEqual([["1", "a"], ["4", "b"], ["5", "c"], ["6", "d"]]);
    expect(r.shown.map((s) => s.label)).toEqual(["1", "4", "5", "6"]); // the card shows the label he will be told
    expect(r.shown.every((s) => s.inItems), "the app finds the item in the list it was given").toBe(true);
  });
  it.each([["printed", true], ["not known to be unprinted", undefined]])("a new place whose label is taken, %s: 5 (2), 5 (3); nothing is overwritten", async (_n, printed) => {
    const x = (a: string, p: number) => it_("5", a, p, { printed });
    const r = await run([[x("a", 1)], [x("b", 2)], [x("c", 3)], [x("again", 2)]]);
    expect(r.card).toEqual([["5", "a"], ["5 (2)", "b"], ["5 (3)", "c"]]);
  });
  it("two new places under one label on one screen are both kept", async () => {
    const r = await run([[it_("1", "a", 1), it_("1", "b", 2)]]);
    expect(r.card).toEqual([["1", "a"], ["2", "b"]]);
  });
  it("half hidden first (never shown), whole after the scroll: shown once", async () => {
    for (const fuller of [true, false]) {
      const r = await run([[it_("1", "a", 1), it_("2", "guess", 2, { kind: "type", later: true })], [it_("2", "b", 2, { fuller })]]);
      expect(r.card).toEqual([["1", "a"], ["2", "b"]]);
    }
  });
  it("items that carry a place: the skip list sent is empty (the AI is not told to leave things out)", async () => {
    const r = await run([[it_("1", "a", 1)], [it_("2", "b", 2)], [it_("3", "c", 3)]]);
    expect(r.skips.length).toBeGreaterThanOrEqual(3);
    for (const s of r.skips) expect(s).toEqual([]);
  });
  it("items without a place: the skip list and overwriting are as on main", async () => {
    const list = [[it_("1", "a")], [it_("1", "b")], [it_("2", "c")]];
    const r = await run(list);
    expect(r.card).toEqual([["1", "b"], ["2", "c"]]);
    expect(r.skips.at(-1)).toEqual(["1"]);
  });
  it("read-only (nothing to type into) behaves the same way", async () => {
    const r = await run([[it_("1", "225", 1)], [it_("1", "1750", 2)], [it_("2", "225", 1)]], true);
    expect(r.o.readOnly).toBe(true);
    expect(r.card).toEqual([["1", "225"], ["2", "1750"]]);
  });
  it("read-only because nothing took: what was on page 0 is still known by its place", async () => {
    const t = (l: string, a: string, p: number): Item => it_(l, a, p, { kind: "type" });
    const r = await run([[t("1", "a", 1), t("2", "b", 2)], [t("1", "a again", 1), t("2", "c", 3)]], true);
    expect(r.o.readOnly).toBe(true);
    expect(r.card).toEqual([["1", "a"], ["2", "b"], ["3", "c"]]);
  });
  it("round 4: a numbered PDF whose page counter changes while it scrolls: no \"3 (2)\" on the card", async () => {
    const page: Block[] = ["WHAT IS A PRICE FLOOR?", "NAME TWO CAUSES OF DEBT.", "WHY DO FIRMS EXIT?", "WHAT DOES GDP COUNT?", "NAME ONE PUBLIC GOOD.", "WHO SETS THE RATE?", "DEFINE A SUNK COST.", "WHAT IS A MONOPOLY?", "WHY DO CEILINGS FAIL?", "WHAT IS A TARIFF?", "WHEN IS SUPPLY FLAT?", "HOW DO BANKS LEND?"].map((a, i) => ({ id: String(i + 1), lines: [`${i + 1}. ${a}`, "SHOW YOUR WORK."], gap: 60 }));
    const mem = new PlaceMemory();
    mem.start("run-1");
    let top = 0, n = 0;
    const plan = async () => {
      const s = shoot(page, { scroll: top, counter: `${++n} / 9` });
      const read = s.boxes.filter((b) => b.visible === b.full).map((b) => ({ label: b.id, box: b.box, printed: true, answer: `answer ${b.id}` }));
      const got = mem.look(s.gray, read, 1);
      return { ok: true as const, more: top < 926, items: read.map((r, i) => ({ label: r.label, answer: r.answer, printed: true, kind: "none" as const, ...got[i] })) };
    };
    const scroll = async () => {
      const to = Math.min(top + 330, 926), moved = to !== top;
      top = to;
      mem.moved({ kind: "down", by: 330, area: { x: 0, y: 0, width: 480, height: SCREEN.height } });
      return moved;
    };
    const o = await sweepCore<SweepItemCore>({ plan, fill: async () => false, scroll, top: async () => void ((top = 0), mem.moved({ kind: "top" })), stopped: () => false }, { fill: false, start: "top" });
    expect(o.results.map((r) => r.label)).toEqual(page.map((b) => b.id));
  });
  it("a range that is all there is never reported as not found", async () => {
    const f = looks([[it_("1", "a", 1)], [it_("1", "b", 2)]]);
    const o = await sweepCore<Item>(f.deps, { fill: false, start: "top", range: { from: 1, to: 2 } });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2"]);
    expect(o.unseen).toEqual([]);
  });
});

// =============================================================================================
// S5: fill mode is main (seeded random worksheets)
function hash(...xs: (number | string)[]): number {
  let v = 2166136261;
  for (const c of xs.join("|")) v = Math.imul(v ^ c.charCodeAt(0), 16777619);
  v = Math.imul(v ^ (v >>> 15), 2246822507);
  v = Math.imul(v ^ (v >>> 13), 3266489909);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
}
type Q = { id: number; y: number; kind: Item["kind"]; printed: boolean; label: string; answers: string[]; fails: number; refuses: boolean };
function worksheet(seed: number, mode: "fill" | "show") {
  let k = 0;
  const r = () => hash(seed, "gen", k++);
  const int = (n: number) => Math.floor(r() * n);
  const pageCount = r() < 0.15 ? 2 + int(2) : 1;
  const unprintedSheet = r() < 0.35;
  const allNone = mode === "show" && r() < 0.5;
  let id = 0;
  const pages: Q[][] = [];
  for (let p = 0; p < pageCount; p++) {
    const qs: Q[] = [];
    let y = 40 + int(200);
    let number = 0;
    const n = 1 + int(pageCount > 1 ? 5 : 14);
    for (let i = 0; i < n; i++) {
      number = number > 0 && r() < 0.15 ? 1 : number + (r() < 0.07 ? 2 : 1); // a new section, or a gap
      const printed = !unprintedSheet && r() < 0.95;
      const split = r() < 0.08 ? 2 : 1;
      for (let b = 0; b < split; b++) {
        id++;
        const value = id * 7 + 100;
        const suffix = split > 1 ? (b ? " bottom" : " top") : "";
        const kind: Q["kind"] = allNone ? "none" : r() < 0.05 ? "none" : r() < 0.7 ? "type" : r() < 0.5 ? "choose" : "select";
        const f = r();
        qs.push({ id, y, kind, printed, label: printed ? `${number}${suffix}` : suffix, answers: [String(value), `x = ${value}`, `${value}.0`], fails: f < 0.8 ? 0 : f < 0.88 ? 1 : f < 0.93 ? 2 : 99, refuses: r() < 0.4 });
        y += split > 1 ? 60 : 0;
      }
      y += 70 + int(380);
    }
    pages.push(qs);
  }
  const range = r() < 0.18 ? { from: 1 + int(3), to: 0 } : undefined;
  if (range) range.to = range.from + int(7);
  const startOpt = r();
  return {
    seed, pages, view: 800, step: 300 + int(200), startAt: r() < 0.6 ? 0 : int(1500), hasUp: r() < 0.7, obeys: r() < 0.6,
    listsFilled: r() < 0.15, lies: r() < 0.5, globalNumbers: r() < 0.3,
    failPlanAt: mode === "fill" && r() < 0.05 ? 1 + int(5) : undefined,
    opt: { ...(startOpt < 0.1 ? { start: "top" as const } : {}), ...(r() < 0.06 ? { noScroll: true } : {}), ...(range ? { range } : {}) },
  };
}
type World = ReturnType<typeof worksheet>;

/** `places`: the items also carry place / fuller / printed, partly wrong on purpose (fill mode must not care). */
function fakePage(w: World, places: boolean) {
  let page = 0;
  const maxTop = () => Math.max(0, Math.max(...w.pages[page].map((q) => q.y)) + 100 - w.view);
  let top = Math.min(w.startAt, maxTop());
  const filled = new Set<number>(), shown = new Set<number>();
  const tries = new Map<number, number>();
  const trace: string[] = [];
  let plans = 0, readOnly = false;
  const state = () => `${page}:${top}:${filled.size}`;
  const deps = {
    plan: async (skip: string[]) => {
      plans++;
      trace.push(`plan ${state()} skip=[${skip}]`);
      if (w.failPlanAt !== undefined && filled.size >= w.failPlanAt) return { ok: false as const, text: "couldn't see the page" };
      const visible = w.pages[page].filter((q) => q.y >= top && q.y < top + w.view);
      let n = w.globalNumbers ? w.pages[page].filter((q) => q.y < top).length : 0;
      const items: Item[] = [];
      for (const q of visible) {
        if (filled.has(q.id) && !(w.listsFilled && hash(w.seed, "again", q.id, top) < 0.5)) continue;
        const label = q.printed ? q.label : `${++n}${q.label}`;
        const read = Math.floor(hash(w.seed, "word", q.id, state()) * 3);
        const answer = q.answers[hash(w.seed, "answer", q.id, state()) < 0.8 ? 0 : read];
        if (w.obeys && q.printed && skip.includes(label) && shown.has(q.id)) continue;
        const wrong = hash(w.seed, "place", q.id, state()) < 0.2;
        items.push({ id: q.id, label, answer, kind: q.kind, later: q.kind !== "none" && q.y - top > w.view - 70, ...(places ? { place: wrong ? Math.floor(hash(w.seed, "p", state()) * 4) : q.id, fuller: wrong, printed: q.printed } : {}) });
      }
      const below = top < maxTop();
      return { ok: true as const, items, more: w.lies && hash(w.seed, "lie", state()) < 0.35 ? !below : below, next: page < w.pages.length - 1 ? { x: 1, y: 1 } : undefined };
    },
    fill: async (i: Item, items: Item[]) => {
      trace.push(`fill ${i.id} "${i.label}" ${i.answer} ${i.kind} of [${items.map((x) => x.label)}]`);
      shown.add(i.id!);
      if (i.kind === "none") return false;
      const q = w.pages[page].find((x) => x.id === i.id)!;
      const t = (tries.get(q.id) ?? 0) + 1;
      tries.set(q.id, t);
      if (t <= q.fails) return !q.refuses;
      filled.add(q.id);
      return true;
    },
    scroll: async () => {
      const to = Math.min(top + w.step, maxTop());
      const moved = to !== top;
      top = to;
      trace.push(`scroll ${moved}`);
      return moved;
    },
    ...(w.hasUp ? { up: async () => { const to = Math.max(0, top - w.step); const moved = to !== top; top = to; // F1: the picture check sometimes says "did not move" about a page that did
      const said = moved && hash(w.seed, "quiet", page, to) >= 0.3; trace.push(`up ${said}`); return said; } } : {}),
    top: async () => void ((top = 0), trace.push("top")),
    next: async () => void (page++, (top = 0), trace.push("next")),
    stopped: () => false,
    onReadOnly: () => void (readOnly = true),
  };
  return { deps, trace, plans: () => plans, readOnly: () => readOnly };
}

/** The same look twice with the screen unmoved counts once: the page 0 allowance, and the only one. */
const onceEach = (t: string[]) => t.filter((e) => e !== "up false").filter((e, i, a) => !(e.startsWith("plan ") && a[i - 1] === e));
type Core = typeof sweepCore;
async function both(w: World, fill: boolean, places: boolean) {
  const one = async (c: Core) => {
    const f = fakePage(w, places);
    const o = await c<Item>(f.deps, { fill, ...w.opt });
    return { f, o };
  };
  return { base: await one(main.sweepCore as unknown as Core), head: await one(sweepCore) };
}
function difference({ base: b, head: hd }: Awaited<ReturnType<typeof both>>, fill: boolean): string[] {
  const out: string[] = [];
  const cmp = (what: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${what}: main ${JSON.stringify(x)?.slice(0, 250)} now ${JSON.stringify(y)?.slice(0, 250)}`);
  };
  const fills = (r: typeof b) => r.f.trace.filter((e) => e.startsWith("fill "));
  cmp("fills", fills(b), fills(hd));
  cmp("results", b.o.results, hd.o.results);
  cmp("missed", b.o.missed, hd.o.missed);
  cmp("unseen", b.o.unseen, hd.o.unseen);
  cmp("flags", [b.o.readOnly, b.o.unchecked, b.o.error, b.o.empty], [hd.o.readOnly, hd.o.unchecked, hd.o.error, hd.o.empty]);
  if (!b.o.readOnly) cmp("sentence", main.sweepSummary(b.o as main.SweepOutcome, fill), sweepSummary(hd.o, fill));
  const bt = onceEach(b.f.trace), ht = onceEach(hd.f.trace);
  const at = bt.findIndex((e, i) => e !== ht[i]);
  if (at >= 0 || bt.length !== ht.length) cmp(`walk at step ${at}`, bt.slice(Math.max(0, at - 1), at + 3), ht.slice(Math.max(0, at - 1), at + 3));
  if (hd.f.plans() > b.f.plans() || hd.f.plans() < b.f.plans() - 1) out.push(`reads: main ${b.f.plans()} now ${hd.f.plans()}`);
  return out;
}
const SEEDS = Array.from({ length: 700 }, (_, i) => i + 1);

describe("S5: fill mode is main, exactly", () => {
  it.each([["no places", false], ["items carry places (some wrong)", true]])("700 random worksheets, %s", async (_n, places) => {
    const bad: string[] = [];
    let kept = 0, saved = 0;
    for (const seed of SEEDS) {
      const r = await both(worksheet(seed, "fill"), true, places);
      if (places && r.base.f.readOnly()) continue; // took no typing: that is show mode
      kept++;
      saved += Number(r.base.f.plans() > r.head.f.plans());
      const d = difference(r, true);
      if (d.length) bad.push(`seed ${seed}: ${d[0]}`);
    }
    expect(bad.slice(0, 6), `${bad.length} of ${kept} differ`).toEqual([]);
    expect(kept).toBeGreaterThanOrEqual(300);
    expect(saved, "page 0 is not read twice when nothing scrolled").toBeGreaterThanOrEqual(100);
  }, 60_000);
  it("show mode without places is main too", async () => {
    const bad: string[] = [];
    for (const seed of SEEDS) {
      const d = difference(await both(worksheet(seed, "show"), false, false), false);
      if (d.length) bad.push(`seed ${seed}: ${d[0]}`);
    }
    expect(bad.slice(0, 6), `${bad.length} differ`).toEqual([]);
  }, 60_000);
});

// =============================================================================================
// F1 (review 2): "did not move" from up() is never proof. The page moved 62 points and the old reading was typed into it.
describe("F1: up() says it did not move, but the page did", () => {
  const VIEW = 640;
  function sheet(n: number, gap: number, start: number) {
    let top = start;
    const rows = Array.from({ length: n }, (_, i) => ({ id: i, label: String(i + 5), y: 16 + i * (22 + gap) }));
    const typed = new Map<number, number>(), wrong: string[] = [], fills: string[] = [];
    const visible = () => rows.filter((r) => r.y >= top && r.y + 22 <= top + VIEW);
    const deps = {
      plan: async () => ({ ok: true as const, more: true, items: visible().filter((r) => !typed.has(r.id)).map((r) => ({ label: r.label, answer: `a${r.id}`, kind: "type" as const, id: r.id, at: r.y - top + 11 })) }),
      fill: async (it: Item & { at?: number }) => {
        const hit = rows.find((r) => Math.abs(r.y - top + 11 - it.at!) <= 11);
        fills.push(`#${it.label} at ${it.at} -> ${hit ? `#${hit.label}` : "nothing"}`);
        if (hit) typed.set(hit.id, it.id!);
        if (!hit || hit.id !== it.id) wrong.push(fills.at(-1)!);
        return true;
      },
      up: async () => {
        const to = Math.max(0, top - 352), moved = top - to;
        top = to;
        return moved > 150; // a few faint lines moving a little are not seen
      },
      scroll: async () => {
        const to = Math.min(top + 352, 900), moved = to !== top;
        top = to;
        return moved;
      },
      top: async () => void (top = 0),
      stopped: () => false,
    };
    return { deps, typed, wrong, fills };
  }
  it.each([[6, 40], [6, 90], [10, 40]])("%i questions from 5, %i points apart, scrolled a little down: every answer lands in its own box, as on main", async (n, gap) => {
    for (const start of [20, 40, 62, 80, 130]) {
      const now = sheet(n, gap, start), base = sheet(n, gap, start);
      const o = await sweepCore<Item>(now.deps, { fill: true });
      const m = await (main.sweepCore as unknown as typeof sweepCore)<Item>(base.deps, { fill: true });
      expect(now.wrong, `scrolled ${start}`).toEqual([]);
      expect(now.fills, `scrolled ${start}`).toEqual(base.fills);
      expect([o.results, o.missed]).toEqual([m.results, m.missed]);
    }
  });
});

// =============================================================================================
// S6: what the AI is sent
describe("S6: the request", () => {
  let sent: string[] = [];
  beforeEach(() => {
    sent = [];
    h.plan = null;
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      sent.push(init.body);
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "worksheet", input: { questions: [] } }], usage: {} }), { status: 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_API_KEY;
  });
  const size = { width: 1280, height: 800 };
  const noModel = (s: string) => s.replace(/"model":"[^"]*"/, '"model":"-"');
  const BASE: string[] = JSON.parse(fs.readFileSync("tests/fixtures/sweepPlanMain.json", "utf8"));
  const call = (opts: object) => sweepPlan("aGk=", size, ["1", "2"], "do it, my name is Jake", "Jake", opts);

  it("not showing: byte for byte main's request (also after a showing one)", async () => {
    await sweepPlan("aGk=", size, [], "", "");
    await call({ area: true, show: true });
    await call({ area: true });
    await call({ area: true, show: false });
    expect(noModel(sent[0])).toBe(noModel(BASE[0]));
    expect(noModel(sent[2])).toBe(noModel(BASE[1]));
    expect(noModel(sent[3])).toBe(noModel(BASE[1]));
  });
  it("showing: one extra field (printed); the line to skip answered questions is replaced by the line to list them all", async () => {
    await sweepPlan("aGk=", size, [], "do it, my name is Jake", "Jake", { area: true, show: true });
    const b = JSON.parse(sent[0]), m = JSON.parse(BASE[1]);
    const tool = (x: any) => x.tools.find((t: any) => t.name === "worksheet");
    const props = tool(b).input_schema.properties.questions.items.properties;
    expect(props.printed?.type).toBe("boolean");
    expect(props.printed.description).toMatch(/slide|page number/i);
    delete props.printed;
    const item = tool(b).input_schema.properties.questions.items;
    item.required = item.required.filter((r: string) => r !== "printed");
    expect(tool(b).input_schema).toEqual(tool(m).input_schema);
    const lines = (x: any) => x.system.map((s: any) => s.text).join("").split("\n");
    const now: string[] = lines(b), was: string[] = lines(m);
    const skip = (l: string) => l.startsWith("Skip questions that already have an answer");
    const all = (l: string) => /answered before/i.test(l);
    expect(was.filter(skip)).toHaveLength(1);
    expect(now.filter(skip), "it must not say to skip them and then to list them").toEqual([]);
    expect(now.filter(all)).toHaveLength(1);
    expect(now.find(all)).toMatch(/from 1/i);
    expect(now.find(all)).toMatch(/reading order/i);
    expect(now.filter((l) => !all(l))).toEqual(was.filter((l) => !skip(l)));
    expect(b.messages).toEqual(m.messages);
  });
});

// =============================================================================================
// S7: the words
describe("S7: what he says", () => {
  const ro = (n: number, unseen: string[] = []): SweepOutcome => ({ results: Array.from({ length: n }, (_, i) => ({ label: String(i + 1), answer: "x", filled: false })), missed: [], readOnly: true, unseen });
  it.each([
    [1, "This page can't be typed into, so the answer is on the card."],
    [2, "This page can't be typed into, so both answers are on the card."],
    [3, "This page can't be typed into, so all 3 answers are on the card."],
    [13, "This page can't be typed into, so all 13 answers are on the card."],
  ])("read-only, %i", (n, said) => expect(sweepSummary(ro(n), true)).toBe(said));
  it("read-only still says what it could not find", () => {
    expect(sweepSummary(ro(2, ["3"]), false)).toBe("This page can't be typed into, so both answers are on the card. I couldn't find number 3 on the page.");
  });
  const KEY = "My brain's key stopped working. That's on Jake's side, not yours.";
  it.each([[401, '{"error":{"message":"invalid x-api-key"}}'], [403, "{}"], [400, "authentication_error"], [400, "bad api key"]])("key trouble %i", (s, d) => expect(brainTrouble(s, d)).toBe(KEY));
});

// =============================================================================================
// S3: the real sweep-plan handler from main.ts, with a drawn screen and a fake AI
const PAGE: Block[] = [
  { id: "seats", lines: ["THE HALL HOLDS 14 ROWS OF 18", "SEATS. 27 SEATS STAY EMPTY FOR", "THE LIGHTING EQUIPMENT.", "HOW MANY TICKETS CAN THEY SELL", "FOR ONE SHOW?"], figure: 4, gap: 40 },
  { id: "budget", lines: ["RENT IS $1350 PER SHOW AND A", "PRINTED PROGRAM COSTS $2.", "200 PEOPLE ATTEND ONE SHOW AND", "EACH GETS A PROGRAM. WHAT IS THE", "TOTAL COST OF THAT SHOW?"], figure: 6, gap: 300 },
];
const ANSWER: Record<string, string> = { seats: "225", budget: "1750" };

describe("S3: milo:sweep-plan", () => {
  let asked: any[][] = [];
  let printed: string[] = []; // the blocks the AI says carry a printed number
  let writes: string[] = [];
  let typeable = false; // the first question on screen has a box to type into
  /** what the AI reads: every block at least 100 points visible, numbered from the top of the screen */
  let onScreen: Shot;
  const see = (scroll: number, pointer?: { x: number; y: number }) => {
    const s = shoot(PAGE, { scroll, scale: h.screen.scale, pointer, screen: { ...SCREEN, height: h.screen.height } });
    onScreen = { ...s, boxes: s.boxes.filter((b) => b.visible > 100 * h.screen.scale) };
    h.picture = s.gray;
    h.cursor = pointer ?? { x: 470, y: 590 };
  };
  const plan = async (opts?: { run?: string; show?: boolean }) => {
    const handler = h.handlers.get("milo:sweep-plan");
    const r = await (opts ? handler({}, [], "do it", "Jake", opts) : handler({}, [], "do it", "Jake"));
    expect(r.ok).toBe(true);
    return r.items as any[];
  };
  const placeLogs = () => h.logs.filter((a) => a.includes("sweep_place")).map((a) => a.at(-1) as { known: number; fresh: number; ms: number });

  beforeEach(async () => {
    if (!h.handlers.has("milo:sweep-plan")) {
      vi.useFakeTimers(); // main.ts's background watchers never tick
      await import("../src/main/main");
      vi.useRealTimers();
    }
    h.screen = { width: 480, height: 600, scale: 1 };
    h.wheel = true;
    h.onScroll = null;
    h.keys = [];
    h.logs.length = 0;
    asked = [];
    printed = ["budget"];
    typeable = false;
    writes = [];
    for (const k of ["writeFileSync", "appendFileSync", "createWriteStream", "writeFile", "appendFile"] as const)
      vi.spyOn(fs, k).mockImplementation(((p: unknown) => void writes.push(String(p))) as never);
    for (const k of ["writeFile", "appendFile"] as const) vi.spyOn(fs.promises, k).mockImplementation((async (p: unknown) => void writes.push(String(p))) as never);
    h.plan = async (...a) => {
      asked.push(a);
      return { ok: true, data: { more_below: false, questions: onScreen.boxes.map((b, i) => ({ label: printed.includes(b.id) ? "2" : String(i + 1), box: b.box, work: "w", answer: ANSWER[b.id], printed: printed.includes(b.id), input: typeable && i === 0 ? { kind: "type", x: b.box.x + 10, y: b.box.y + 10 } : { kind: "none" } })) } };
    };
    see(0);
  }, 60_000);
  afterEach(() => vi.restoreAllMocks());

  it("no opts: exactly today's result", async () => {
    const items = await plan();
    expect(items).toEqual(onScreen.boxes.map((b, i) => ({ label: String(i + 1), work: "w", answer: ANSWER[b.id], box: b.box, kind: "none", point: null, screen: null, later: false })));
    expect(asked[0][5]?.show).toBeFalsy();
  });
  it("the first look of a run gets places even in fill mode; printed is for showing only", async () => {
    typeable = true; // a fill sheet: places are for the first look only
    const first = await plan({ run: "a", show: false });
    expect(first.map((i) => [typeof i.place, i.fuller, "printed" in i])).toEqual([["number", false, false], ["number", false, false]]);
    expect(new Set(first.map((i) => i.place)).size).toBe(2);
    expect(asked[0][5]?.show).toBeFalsy();
    const second = await plan({ run: "a", show: false });
    expect(second.some((i) => "place" in i || "fuller" in i || "printed" in i)).toBe(false);
  });
  it("nowhere to type on any item: every fill look still gets places", async () => {
    const first = await plan({ run: "h", show: false });
    const second = await plan({ run: "h", show: false });
    expect(second.map((i) => typeof i.place)).toEqual(["number", "number"]);
    expect(second.map((i) => i.place)).toEqual(first.map((i) => i.place));
    expect(second.some((i) => "printed" in i)).toBe(false);
  });
  it("showing: places, fuller and printed; the first look counts; a scroll keeps the place", async () => {
    h.screen = { width: 480, height: 480, scale: 1 }; // the second problem is cut off by the bottom edge
    see(0);
    const first = await plan({ run: "b", show: false });
    const again = await plan({ run: "b", show: true });
    expect(again.map((i) => i.place)).toEqual(first.map((i) => i.place));
    expect(again.map((i) => i.printed)).toEqual([false, true]);
    expect(asked[1][5]?.show).toBe(true);
    h.onScroll = () => see(138); // now it is the only one on screen, and whole
    await h.handlers.get("milo:scroll-page")({});
    const after = await plan({ run: "b", show: true });
    expect(after.map((i) => [i.answer, i.place, i.fuller, i.printed])).toEqual([["1750", first[1].place, true, true]]);
  });
  const call = (channel: string, ...args: unknown[]) => h.handlers.get(channel)({}, ...args);
  const moves = () => {
    const spy = vi.spyOn(PlaceMemory.prototype, "moved");
    return () => spy.mock.calls.map((c) => c[0]);
  };
  it("scroll-page tells the memory which way, how far (points) and where (picture pixels)", async () => {
    h.screen = { width: 480, height: 600, scale: 2 };
    see(0);
    await plan({ run: "m1", show: true });
    const got = moves();
    h.onScroll = () => see(138);
    await call("milo:scroll-page");
    h.onScroll = () => see(0);
    await call("milo:scroll-page", undefined, true);
    h.onScroll = () => see(100);
    await call("milo:scroll-page", { x: 20, y: 100, width: 400, height: 400 }, false);
    const whole = { x: 0, y: 0, width: 960, height: 1200 };
    expect(got()).toEqual([
      { kind: "down", by: 330, area: whole },
      { kind: "up", by: 330, area: whole },
      { kind: "down", by: 220, area: { x: 40, y: 200, width: 800, height: 800 } },
    ]);
  });
  it("an older helper (Page Down): the distance is not known", async () => {
    await plan({ run: "m2", show: true });
    const got = moves();
    h.wheel = false;
    h.onScroll = () => see(138);
    await call("milo:scroll-page");
    expect(got()).toHaveLength(1);
    expect(got()[0]).toMatchObject({ kind: "down" });
    expect((got()[0] as { by?: number }).by).toBeUndefined();
  });
  it("scroll-top", async () => {
    await plan({ run: "m3", show: true });
    const got = moves();
    h.onScroll = () => see(0);
    await call("milo:scroll-top");
    expect(got()).toEqual([{ kind: "top" }]);
  });
  it("the Next click says so itself; a fill click never does, whatever its label", async () => {
    await plan({ run: "m4", show: true });
    const got = moves();
    const item = { label: "next", kind: "choose", answer: "", screen: { x: 10, y: 10 } };
    await call("milo:sweep-fill", item);
    expect(got()).toEqual([]);
    await call("milo:sweep-fill", item, { next: true });
    expect(got()).toEqual([{ kind: "next" }]);
  });
  it("end to end: what he scrolled past is known; what the student scrolled himself is new", async () => {
    await plan({ run: "m5", show: true });
    h.onScroll = () => see(50);
    await call("milo:scroll-page");
    await plan({ run: "m5", show: true });
    see(0); // no Milo move
    await plan({ run: "m5", show: true });
    expect(placeLogs().map((l) => [l.known, l.fresh])).toEqual([[0, 2], [2, 0], [0, 2]]);
  });
  it("round 4: through the real handlers, a page counter that changes with the scroll: the numbered question stays known", async () => {
    printed = ["seats", "budget"];
    const counted = (scroll: number, counter: string) => {
      see(scroll);
      h.picture = shoot(PAGE, { scroll, counter }).gray;
    };
    counted(0, "1 / 9");
    const first = await plan({ run: "r4", show: true });
    h.onScroll = () => counted(10, "2 / 9");
    await call("milo:scroll-page");
    const again = await plan({ run: "r4", show: true });
    expect(again.map((i) => i.place)).toEqual(first.map((i) => i.place));
  });
  it("logs counts only, and no picture is written or logged", async () => {
    await plan({ run: "c", show: true });
    await plan({ run: "c", show: true });
    const logs = placeLogs();
    expect(logs.map((l) => [l.known, l.fresh])).toEqual([[0, 2], [2, 0]]);
    for (const l of logs) {
      expect(Object.keys(l).sort()).toEqual(["fresh", "known", "ms"]);
      expect(typeof l.ms).toBe("number");
    }
    expect(writes.filter((p) => !/usage\.json$/.test(p))).toEqual([]); // (the usage counter is not a picture)
    const all = JSON.stringify(h.logs);
    expect(all.length).toBeLessThan(5000);
    expect(all).not.toMatch(/"data":\[|"type":"Buffer"|"d":\{/);
  });
  it("a new run forgets", async () => {
    await plan({ run: "d", show: true });
    await plan({ run: "e", show: true });
    expect(placeLogs().map((l) => l.known)).toEqual([0, 0]);
  });
  it("Stop forgets", async () => {
    await plan({ run: "f", show: true });
    for (const stop of h.listeners.get("milo:task-stop") ?? []) await stop({});
    await plan({ run: "f", show: true });
    expect(placeLogs().map((l) => l.known)).toEqual([0, 0]);
  });
  it("the mouse pointer over a problem does not make it new (Retina screen)", async () => {
    h.screen = { width: 480, height: 600, scale: 2 };
    see(0);
    const first = await plan({ run: "g", show: true });
    see(0, { x: 250, y: 180 });
    const again = await plan({ run: "g", show: true });
    expect(first.map((i) => typeof i.place)).toEqual(["number", "number"]);
    expect(again.map((i) => i.place)).toEqual(first.map((i) => i.place));
  }, 30_000);
});

describe("the app passes the run and show along", () => {
  it("preload", () => expect(fs.readFileSync("src/main/preload.ts", "utf8")).toMatch(/invoke\("milo:sweep-plan",\s*skip,\s*extra,\s*name,\s*\w+\)/));
  it("the Next click carries its own small argument", () => {
    expect(fs.readFileSync("src/main/preload.ts", "utf8")).toMatch(/invoke\("milo:sweep-fill",\s*item,\s*\w+\)/);
    expect(fs.readFileSync("src/renderer/App.tsx", "utf8")).toMatch(/sweepFill\(\{[^\n]*label: "next"[^\n]*\},\s*\{\s*next: true\s*\}\)/);
  });
  it("App", () => expect(fs.readFileSync("src/renderer/App.tsx", "utf8")).toMatch(/sweepPlan\(skip, ask, name, \{[^}]*\brun\b[^}]*\bshow\b/));
});
