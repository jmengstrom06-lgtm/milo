// The points decided after d2lNotLoaded, undoTruth and nextWeek were written. No AI, no network.
//   the AI that picks the assignment fails or takes too long: said, never blamed on D2L, and looked up again
//   one class refusing never reads as signed out while the others load
//   "in the next week" is 7 days, "not next week" decides nothing
//   the panel's Undo button says what was left in the paper
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pick: "ok" as "ok" | "fails" | "throws" | "hangs" | "none",
  folder: {} as Record<number, number>,
  handlers: new Map<string, any>(),
  items: null as unknown[] | null,
  buttons: [] as any[],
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
// (static markup has no clicks: the buttons are kept so a test can press one)
vi.mock("react/jsx-dev-runtime", async (orig) => {
  const r: any = await orig();
  return { ...r, jsxDEV: (type: unknown, props: any, ...rest: unknown[]) => (type === "button" && h.buttons.push(props), r.jsxDEV(type, props, ...rest)) };
});
vi.mock("react/jsx-runtime", async (orig) => {
  const r: any = await orig();
  const keep = (make: any) => (type: unknown, props: any, ...rest: unknown[]) => (type === "button" && h.buttons.push(props), make(type, props, ...rest));
  return { ...r, jsx: keep(r.jsx), jsxs: keep(r.jsxs) };
});
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  // Milo's own D2L page is at the school's sign-in: only Chrome can read D2L here
  class SignedOutWin {
    webContents = { setAudioMuted: () => {}, loadURL: async () => {}, getURL: () => "https://school.okta.example.invalid/app", getTitle: () => "Sign in", isLoading: () => false, executeJavaScript: async () => 403 };
    loadURL = async () => {};
    isDestroyed = () => false;
    destroy = () => {};
    static getAllWindows = () => [];
  }
  return {
    ...stub,
    app,
    BrowserWindow: SignedOutWin,
    clipboard: { readText: async () => "" },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: () => {}, once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/bridge", async (orig) => ({
  ...(await orig<object>()),
  bridgeConnected: () => true,
  call: async (_cmd: string, a: { url: string }) => {
    const json = (s: number, body: unknown) => ({ s, t: "application/json", b: JSON.stringify(body), url: a.url });
    if (/whoami/.test(a.url)) return json(200, { Identifier: "77" });
    if (/myenrollments/.test(a.url)) {
      const cls = (Id: number, Name: string) => ({ OrgUnit: { Id, Name, Code: "" }, Access: { CanAccess: true, EndDate: "2099-01-01T00:00:00Z" } });
      return json(200, { Items: [cls(1, "Composition 2"), cls(2, "Microeconomics")] });
    }
    const id = Number(/\/(\d+)\/dropbox\/folders\//.exec(a.url)?.[1] ?? 0);
    return id ? json(h.folder[id] ?? 200, [{ Id: id * 10, Name: id === 1 ? "Essay 3" : "Econ memo", DueDate: null, CustomInstructions: { Text: "Argue a position." } }]) : json(404, {});
  },
}));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (_body: unknown, name: string) => {
    if (name === "doc_plan") return { ok: true, data: { understood: "", answer: "Looks good.", summary: "", cant: "", notes: [], ops: [], requirements: [] } };
    if (h.pick === "hangs") return new Promise(() => {});
    if (h.pick === "throws") throw new Error("connection reset");
    return h.pick === "fails" ? { ok: false, text: "The AI isn't answering." } : { ok: true, data: { pick: h.pick === "none" ? -1 : 0, why: "topic" } };
  },
}));
vi.mock("../src/main/classData", async (orig) => ({ ...(await orig<object>()), syllabusOf: async () => ({ title: "Syllabus", text: "MLA format.", from: "lms" }) }));

import ActivityPanel from "../src/renderer/ActivityPanel";
import { PaperPanel } from "../src/renderer/PaperPanel";
import { askedDays } from "../src/renderer/dueWindow";
import { parseRadar } from "../src/renderer/decide";
import { CouldntLook, findAssignment } from "../src/main/assignmentMatch";
import { currentD2lState } from "../src/main/d2l";
import { COULDNT } from "../src/main/verify";

const PORTAL = "https://d2l.example.edu";
const PICK = "I couldn't check which assignment this is for, so I did this without the instructions and rubric. Ask me again in a minute if you want it checked against them.";
let n = 0;
const paper = () => ({ key: `p${++n}`, title: "Paper", text: "Words about a topic." });

// main.ts starts its own timers on load: they never fire here. It is loaded before the first D2L read, never after: that
// read opens Milo's D2L page in the background, and a wait the page starts on the fake clock is lost (it hangs 30 seconds).
beforeAll(async () => {
  vi.useFakeTimers();
  await import("../src/main/main");
  vi.useRealTimers();
}, 60000);
beforeEach(() => void Object.assign(h, { pick: "ok", folder: {}, buttons: [] }));
afterEach(() => void (vi.useRealTimers(), vi.unstubAllGlobals()));

describe("the AI that picks the assignment", () => {
  it.each(["fails", "throws"] as const)("%s: not D2L's fault, and the next ask looks again", async (how) => {
    const p = paper();
    h.pick = how;
    await expect(findAssignment(PORTAL, p, "edit my paper")).rejects.toMatchObject({ why: "pick" });
    h.pick = "ok";
    expect((await findAssignment(PORTAL, p, "edit my paper"))?.name).toBe("Essay 3");
  }, 30000);

  it("takes too long: the same", async () => {
    await findAssignment(PORTAL, paper(), "edit my paper"); // (the class list is read)
    h.pick = "hangs";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); // (the clock itself stays right for the tests after)
    const r = findAssignment(PORTAL, paper(), "edit my paper").catch((e) => e);
    await vi.advanceTimersByTimeAsync(21000);
    const e = await r;
    expect(e).toBeInstanceOf(CouldntLook);
    expect(e.why).toBe("pick");
  }, 30000);

  it("the student reads its own sentence, without a word about D2L", async () => {
    h.pick = "fails";
    const r = await h.handlers.get("milo:paper-edit-text")({}, "edit my paper", "This sentence is about college in some detail. ".repeat(10), "Your paper", PORTAL);
    expect(r).toMatchObject({ ok: true, view: null, unmatched: PICK });
    expect(JSON.stringify(r)).not.toContain("D2L");
  }, 60000);
});

describe("one class refusing (403), with only Chrome signed in", () => {
  it("is a class with no list, and D2L still reads as signed in", async () => {
    h.folder = { 2: 403 };
    h.pick = "none";
    expect(await findAssignment(PORTAL, paper(), "edit my paper")).toBeNull();
    expect(currentD2lState()).toBe("ok");
  }, 30000);

  it("every class refusing is signed out", async () => {
    h.folder = { 1: 403, 2: 403 };
    await expect(findAssignment(PORTAL, paper(), "edit my paper")).rejects.toMatchObject({ why: "d2l" });
    expect(currentD2lState()).toBe("signin");
  }, 30000);
});

describe("the coming week and a negated next week", () => {
  it.each([
    ["what's due in the next week", 7],
    ["anything due within the next week?", 7],
    ["what do i have over the next week", 7],
    ["what's due next week", 14],
    ["what's due over the next weekend", null],
    ["what's due, not next week", null],
    ["not just next week", null],
    ["not next week, today", 0],
    ["not next week, tomorrow", 1],
    ["not this week, next week", 14],
  ] as [string, number | null][])("%s -> %s", (said, days) => expect(askedDays(said)).toBe(days));
  it("on the exact road too", () => {
    expect(parseRadar("what's due in the next week", false)).toEqual({ do: "list", days: 7 });
    expect(parseRadar("what's due not next week", false)).toEqual({ do: "list", days: Infinity });
  });
});

describe("the panel's Undo button", () => {
  const NOTE = "I put back 3 of 5 changes. The other 2 are still in your paper, because the text around them changed.";
  it.each([
    ["part of it came back", { ok: true, text: NOTE }, NOTE, NOTE],
    ["all of it came back", { ok: true, text: "Your paper is back how it was." }, undefined, "Undone."],
    ["it failed", { ok: false, text: "I couldn't undo that: gone" }, undefined, "I couldn't undo that: gone"],
  ])("%s", async (_name, r, undoNote, says) => {
    const entry = { id: "a", at: Date.now(), kind: "doc", title: "Worked on it", canUndo: true };
    vi.stubGlobal("window", { milo: { activity: { undo: async () => r, list: async () => [{ ...entry, undoNote }] } } });
    h.items = [entry];
    const said: string[] = [];
    renderToStaticMarkup(createElement(ActivityPanel as any, { style: {}, hover: () => {}, onClose: () => {}, onSay: (t: string) => said.push(t), onFeedback: () => {} }));
    h.buttons.find((b) => b.children === "Undo").onClick();
    await vi.waitFor(() => expect(said).toEqual([says]));
  });
});

describe("the paper panel", () => {
  const panel = (unmatched?: string) =>
    renderToStaticMarkup(
      createElement(PaperPanel as any, {
        p: { phase: "review", title: "Paper", source: "text", rows: [], view: { summary: "Tightened a line.", cant: "", missing: "", unmatched, notes: [], groups: [], requirements: [], assignment: "", answer: "" } },
        rejected: new Set(),
        style: {},
        hover: () => {},
      })
    ).replace(/&#x27;/g, "'");
  it.each([COULDNT.noAssignments, COULDNT.noPick])("shows: %s", (line) => expect(panel(line)).toContain(line));
  it("says nothing when the lookup worked", () => expect(panel()).not.toContain("instructions and rubric"));
});
