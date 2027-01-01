// Undo tells the truth: when some of Milo's edits can't be taken back (the student changed the text around them),
// the words say so, and "What Milo did" keeps saying so. The real activity timeline, the real doc_edits undo in
// main.ts and the real docAgent on an in-memory doc. No AI, no network.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  doc: null as any,
  /** what the panel's first useState holds (its effects don't run in static markup) */
  items: null as unknown[] | null,
}));
vi.mock("react", async (orig) => {
  const r: any = await orig();
  return {
    ...r,
    useState: (init: unknown) => {
      const s = r.useState(init);
      if (!h.items) return s;
      const items = h.items;
      h.items = null;
      return [items, s[1]];
    },
  };
});
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return { ...stub, app };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<object>()),
  docsFull: async () => ({ title: "Essay", content: h.doc.content() }),
  docsBatch: async (_id: string, reqs: unknown[]) => h.doc.apply(reqs),
}));

import ActivityPanel from "../src/renderer/ActivityPanel";
import { makeActivity, type ActEntry } from "../src/main/activity";
import { applyPlan } from "../src/main/docAgent";
import { SimDoc } from "../src/main/docSim";

const FULL = "Your paper is back how it was.";
const words = async (undone: number, missed: number): Promise<string> => ((await import("../src/main/activity")) as any).undoneText(undone, missed);

describe("undoneText", () => {
  it.each([1, 5])("%i undone, none missed: as today", async (n) => expect(await words(n, 0)).toBe(FULL));
  it("many missed", async () => {
    expect(await words(3, 2)).toBe("I put back 3 of 5 changes. The other 2 are still in your paper, because the text around them changed.");
  });
  it("one missed", async () => {
    expect(await words(4, 1)).toBe("I put back 4 of 5 changes. The other one is still in your paper, because the text around it changed.");
  });
});

const NOTE = "I put back 3 of 5 changes. The other 2 are still in your paper, because the text around them changed.";
function timeline() {
  let saved: ActEntry[] = [];
  const a = makeActivity({ load: () => saved, save: (x) => (saved = JSON.parse(JSON.stringify(x))) });
  return { a, saved: () => saved as any[] };
}

describe("activity.undo with a handler that has its own words", () => {
  it("says them, keeps the entry undone, remembers the partial result, and never runs twice", async () => {
    const { a, saved } = timeline();
    let runs = 0;
    a.onUndo("doc_edits", (async () => (runs++, { text: NOTE })) as any);
    const id = a.record({ kind: "doc", title: "Worked on it", undo: { type: "doc_edits", data: {} } });
    expect(await a.undo(id)).toEqual({ ok: true, text: NOTE });
    expect(saved()[0].undone).toBeTruthy();
    expect(typeof saved()[0].undoNote).toBe("string");
    expect(saved()[0].undoNote).not.toBe("");
    expect(a.canUndo(a.list()[0])).toBe(false);
    expect((await a.undo(id)).text).toMatch(/already/);
    expect(runs).toBe(1);
  });
  it("a handler that returns nothing keeps today's words and no note", async () => {
    const { a, saved } = timeline();
    a.onUndo("doc_edits", async () => {});
    a.onUndo("calendar_delete", async () => {});
    const one = a.record({ kind: "doc", title: "Worked on it", undo: { type: "doc_edits", data: {} } });
    const two = a.record({ kind: "calendar", title: "Added X", undo: { type: "calendar_delete", data: {} } });
    expect((await a.undo(one)).text).toBe(FULL);
    expect((await a.undo(two)).text).toBe("Undone: Added X");
    expect(saved().map((e) => e.undoNote)).toEqual([undefined, undefined]);
  });
});

// ---------- the real doc_edits undo of main.ts ----------
const LINES = ["The first line says apples.", "The second line says pears.", "The third line says plums."];
const SWAPS = [
  ["apples", "oranges"],
  ["pears", "melons"],
  ["plums", "grapes"],
];
let activity: any;
beforeAll(async () => {
  vi.useFakeTimers(); // main.ts starts its own timers on load: they never fire here
  await import("../src/main/main");
  activity = (await import("../src/main/activityLog")).activity;
  vi.useRealTimers();
}, 60000);
beforeEach(() => void activity.clear());

/** Milo changes all three lines, then the student rewrites `theirs` of them, then Undo. */
async function undoAfter(theirs: number[]) {
  h.doc = SimDoc.fromText(LINES.join("\n"));
  const io = { read: async () => ({ title: "Essay", content: h.doc.content() }), batch: async (r: unknown[]) => h.doc.apply(r) };
  const { changes } = await applyPlan(io, { ops: SWAPS.map(([find, replace], i) => ({ op: "replace_text", para: i + 1, find, replace, why: "x" })) } as any);
  expect(changes).toHaveLength(3);
  for (const i of theirs) {
    const text = () => h.doc.full().map((p: any) => p.text).join("\n");
    const at = text().indexOf(SWAPS[i][1]) + 1;
    h.doc.apply([{ deleteContentRange: { range: { startIndex: at, endIndex: at + SWAPS[i][1].length } } }]);
    h.doc.apply([{ insertText: { location: { index: at }, text: "figs" } }]);
  }
  const id = activity.record({ kind: "doc", title: "Worked on “Essay”: 3 changes", undo: { type: "doc_edits", data: { docId: "d1", edits: changes } } });
  const r = await activity.undo(id);
  return { r, e: activity.list()[0] as any, paper: h.doc.full().map((p: any) => p.text) as string[] };
}

describe("undoing the paper's changes", () => {
  it("all put back: today's words, no note", async () => {
    const { r, e, paper } = await undoAfter([]);
    expect(paper).toEqual(LINES);
    expect(r).toEqual({ ok: true, text: FULL });
    expect(e.undone).toBeTruthy();
    expect(e.undoNote).toBeUndefined();
  });
  it("one the student changed: says how many came back", async () => {
    const { r, e, paper } = await undoAfter([1]);
    expect(paper).toEqual([LINES[0], "The second line says figs.", LINES[2]]);
    expect(r).toEqual({ ok: true, text: "I put back 2 of 3 changes. The other one is still in your paper, because the text around it changed." });
    expect(e.undone).toBeTruthy();
    expect(e.undoNote).toBeTruthy();
  });
  it("two the student changed", async () => {
    const { r } = await undoAfter([0, 2]);
    expect(r).toEqual({ ok: true, text: "I put back 1 of 3 changes. The other 2 are still in your paper, because the text around them changed." });
  });
  it("none could be put back: it fails, as today", async () => {
    const { r, e } = await undoAfter([0, 1, 2]);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/couldn't undo that: the text changed since/);
    expect(e.undone).toBeUndefined();
  });
});

describe("the What Milo did panel", () => {
  const row = (extra: Record<string, unknown>) => {
    h.items = [{ id: "a", at: Date.now(), kind: "doc", title: "Worked on it", undone: Date.now(), canUndo: false, ...extra }];
    return renderToStaticMarkup(createElement(ActivityPanel as any, { style: {}, hover: () => {}, onClose: () => {}, onSay: () => {}, onFeedback: () => {} }))
      .replace(/<!-- -->/g, "")
      .replace(/<[^>]+>/g, " ");
  };
  it("shows the note instead of a plain “undone”", () => {
    const text = row({ undoNote: NOTE });
    expect(text).toContain(NOTE);
    expect(text).not.toMatch(/·\s*undone/);
  });
  it("a full undo still says “undone”", () => expect(row({})).toMatch(/·\s*undone/));
});
