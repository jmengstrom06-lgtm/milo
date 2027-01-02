// "D2L didn't load" is not "no assignment". Through the real paper handlers of main.ts, the real d2l.ts and the real
// assignmentMatch.ts. Stand-ins only for Chrome's extension and Milo's D2L page (one made-up D2L behind both), the
// AI, the syllabus and Google.
//   a class that failed and no match: the student is told, and nothing is kept (the next ask looks again)
//   a class that failed and a match elsewhere: the match is used and kept, nothing is said
//   404, or 403 from one class among good ones: that class just has no list
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  chrome: true,
  signedOut: false,
  classList: 200,
  /** class id -> the status its dropbox list answers (200 unless set) */
  folder: {} as Record<number, number>,
  /** class ids with no assignments at all */
  empty: new Set<number>(),
  folderCalls: 0,
  pick: "ok" as "ok" | "none",
  picks: 0,
  edits: 0,
  change: false,
  clip: "",
  answer(url: string): { s: number; body: unknown } {
    if (this.signedOut) return { s: 403, body: {} };
    if (/whoami/.test(url)) return { s: 200, body: { Identifier: "77" } };
    if (/enrollments\/myenrollments/.test(url)) {
      const cls = (Id: number, Name: string) => ({ OrgUnit: { Id, Name, Code: "" }, Access: { CanAccess: true, EndDate: "2099-01-01T00:00:00Z" } });
      return { s: this.classList, body: { Items: [cls(1, "Composition 2"), cls(2, "Microeconomics"), cls(3, "World History")] } };
    }
    const id = Number(/\/(\d+)\/dropbox\/folders\//.exec(url)?.[1] ?? 0);
    if (id) {
      this.folderCalls++;
      const work: Record<number, [string, string]> = {
        1: ["Essay 3", "Argue a position on college sports."],
        2: ["Econ memo", "Explain who pays for a trade policy."],
        3: ["Reading log", "Log what you read about old empires."],
      };
      const [Name, Text] = work[id];
      return { s: this.folder[id] ?? 200, body: this.empty.has(id) ? [] : [{ Id: id * 10, Name, DueDate: null, CustomInstructions: { Text } }] };
    }
    return { s: 404, body: {} };
  },
}));

vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  // Milo's own D2L page: it runs the real request script against the made-up D2L
  class FakeWin {
    webContents = {
      setAudioMuted: () => {},
      loadURL: async () => {},
      getURL: () => (h.signedOut ? "https://school.okta.example.invalid/app" : "https://d2l.example.edu/d2l/home"),
      getTitle: () => "Homepage",
      isLoading: () => false,
      executeJavaScript: async (js: string) => {
        const fetch = async (url: string) => {
          const a = h.answer(url);
          return { status: a.s, url, headers: { get: () => "application/json" }, text: async () => JSON.stringify(a.body) };
        };
        return new Function("fetch", "location", `return ${js}`)(fetch, { host: "d2l.example.edu" });
      },
    };
    loadURL = async () => {};
    isDestroyed = () => false;
    destroy = () => {};
    static getAllWindows = () => [];
  }
  return {
    ...stub,
    app,
    BrowserWindow: FakeWin,
    clipboard: { readText: async () => h.clip },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: () => {}, once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  };
});
vi.mock("../src/main/bridge", async (orig) => ({
  ...(await orig<object>()),
  bridgeConnected: () => h.chrome,
  call: async (_cmd: string, a: { url: string }) => {
    const r = h.answer(a.url);
    return { s: r.s, t: "application/json", b: JSON.stringify(r.body), url: a.url };
  },
}));
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<object>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: any, name: string) => {
    if (name === "pick_assignment") {
      h.picks++;
      if (h.pick === "none") return { ok: true, data: { pick: -1, why: "none" } };
      const [paper, list] = String(body.messages[0].content).split("Assignments:\n");
      const want = /tariffs/.test(paper) ? "Econ memo" : "Essay 3";
      return { ok: true, data: { pick: Number(new RegExp(`\\[(\\d+)\\][^\\n]*${want}`).exec(list)?.[1] ?? -1), why: "topic" } };
    }
    if (name === "doc_plan") {
      h.edits++;
      const ops = h.change ? [{ op: "replace_text", para: 4, find: "in some detail", replace: "closely", why: "tighter" }] : [];
      return { ok: true, data: { understood: "", answer: h.change ? "" : "Looks good.", summary: h.change ? "Tightened a line." : "", cant: "", notes: [], ops, requirements: [] } };
    }
    return { ok: false, text: "no AI in unit tests" };
  },
}));
vi.mock("../src/main/classData", async (orig) => ({
  ...(await orig<object>()),
  syllabusOf: async () => ({ title: "Syllabus", text: "Papers are in MLA format.", from: "lms" }),
}));

const PORTAL = "https://d2l.example.edu";
const SAID = "I couldn't load your assignments from D2L, so I did this without the instructions and rubric. Ask me again in a minute if you want it checked against them.";

// ---------- BUILDER MAY ADAPT (only this): where a paper-edit result puts words the student gets ----------
// These are what App.tsx and PaperPanel show today. If the line goes in a new field, add it here AND show it there.
function shownToStudent(r: any): string[] {
  const v = r.view;
  const all: unknown[] = v ? [v.summary, v.answer, v.cant, v.missing, v.unchecked, v.unmatched, ...(v.notes ?? [])] : [r.answer || r.summary, r.cant, r.unmatched];
  return all.filter((x): x is string => typeof x === "string").map((x) => x.replace(/’/g, "'"));
}
// ---------- end of the adaptable part ----------
const told = (r: any) => shownToStudent(r).some((x) => x.includes(SAID));
const notTold = (r: any) => expect(JSON.stringify(r)).not.toMatch(/couldn['’]t load your assignments/);

/** A pasted paper; `name` makes each one its own. */
const paper = (name: string, topic: "college" | "tariffs") =>
  `${name}\nProfessor Fake\n1 December 2026\n${Array.from({ length: 30 }, () => `This sentence is about ${topic} in some detail.`).join(" ")}`;
type Seen = { r: any; assignment: string; folders: number; picks: number };
async function ask(text: string, o: { portal?: string; ask?: string } = {}): Promise<Seen> {
  const before = { folders: h.folderCalls, picks: h.picks, edits: h.edits };
  const r = await h.handlers.get("milo:paper-edit-text")({}, o.ask ?? "edit my paper", text, "Your paper", o.portal ?? PORTAL);
  expect(r.ok, r.text).toBe(true);
  expect(h.edits, "the paper was still worked on").toBeGreaterThan(before.edits);
  return { r, assignment: String(r.assignment ?? ""), folders: h.folderCalls - before.folders, picks: h.picks - before.picks };
}

let skip = 0; // the clock only ever goes ahead, so nothing kept by an earlier test is still good
const later = (minutes: number) => void (skip += minutes);
beforeAll(async () => {
  vi.useFakeTimers(); // main.ts starts its own timers on load: they never fire here
  await import("../src/main/main");
  vi.useRealTimers();
}, 60000);
beforeEach(() => {
  Object.assign(h, { chrome: true, signedOut: false, classList: 200, folder: {}, empty: new Set(), pick: "ok", change: false, clip: "" });
  later(7 * 60); // past the class list's 6 hours
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + skip * 60e3);
});
afterEach(() => void vi.restoreAllMocks());

/** D2L is back: a minute later the same paper is looked up again and gets its memo. */
async function looksAgain(text: string) {
  Object.assign(h, { signedOut: false, classList: 200, folder: {}, pick: "ok" });
  later(1);
  const again = await ask(text);
  expect(again.folders, "looked again").toBeGreaterThan(0);
  expect(again.assignment).toContain("Econ memo");
  notTold(again.r);
}
/** A real answer: nothing said, and not looked up again within 30 minutes. */
async function kept(text: string, first: Seen) {
  notTold(first.r);
  later(29);
  const again = await ask(text);
  expect(again.folders).toBe(0);
  expect(again.picks).toBe(0);
  expect(again.assignment).toBe(first.assignment);
  notTold(again.r);
}

// first: main.ts remembers the last portal it was given
describe("no school connected", () => {
  it("says nothing about D2L", async () => {
    h.classList = 500;
    const s = await ask(paper("Noel Example", "tariffs"), { portal: "" });
    expect(s.folders).toBe(0);
    notTold(s.r);
  }, 30000);
});

describe("a class didn't load and nothing matched: couldn't look", () => {
  it.each([
    ["one class of three fails", () => (h.folder = { 2: 500 })],
    ["every class fails", () => (h.folder = { 1: 500, 2: 500, 3: 500 })],
    ["every class refuses (403)", () => (h.folder = { 1: 403, 2: 403, 3: 403 })],
    ["the class with the work fails and the others have none", () => ((h.folder = { 2: 500 }), (h.empty = new Set([1, 3])))],
    ["the class list fails", () => (h.classList = 500)],
    ["signed out", () => (h.signedOut = true)],
  ])("%s: the student is told, and the next ask looks again", async (name, down) => {
    const text = paper(`Quinn ${name}`, "tariffs");
    down();
    const first = await ask(text);
    expect(first.assignment).toBe("");
    expect(told(first.r), shownToStudent(first.r).join(" | ")).toBe(true);
    h.empty = new Set();
    await looksAgain(text);
  }, 60000);

  it("signed out after the class list was already read", async () => {
    await ask(paper("Reese Example", "college"));
    const text = paper("Reese Example", "tariffs");
    h.signedOut = true;
    later(5);
    const first = await ask(text);
    expect(told(first.r)).toBe(true);
    await looksAgain(text);
  }, 60000);

  it("is said when the paper has changes to show, too, and only once in the notes", async () => {
    h.folder = { 2: 500 };
    h.change = true;
    const s = await ask(paper("Sage Example", "tariffs"));
    expect(s.r.view, "a proposal with changes").toBeTruthy();
    expect(told(s.r), shownToStudent(s.r).join(" | ")).toBe(true);
    expect(s.r.view.notes.filter((n: string) => /load your assignments/.test(n)).length).toBeLessThanOrEqual(1);
  }, 60000);

  it("is not said when the student copied the rubric", async () => {
    h.folder = { 2: 500 };
    h.clip = "Grading rubric. Criteria: thesis 10 points, evidence 10 points. Must include at least three sources.";
    const s = await ask(paper("Tatum Example", "tariffs"), { ask: "edit my paper with the rubric" });
    notTold(s.r);
  }, 60000);
});

describe("a class didn't load but the match is elsewhere", () => {
  it("is used, kept, and nothing is said", async () => {
    h.folder = { 2: 500 };
    const text = paper("Uma Example", "college");
    const first = await ask(text);
    expect(first.assignment).toContain("Essay 3");
    await kept(text, first);
  }, 60000);
});

describe("a real “nothing matches” is kept for 30 minutes", () => {
  it("every class loaded", async () => {
    h.pick = "none";
    const text = paper("Vale Example", "tariffs");
    await kept(text, await ask(text));
  }, 60000);

  it("a 404 class is a class with no list", async () => {
    h.folder = { 2: 404 };
    const text = paper("Wren Example", "tariffs");
    const first = await ask(text);
    expect(first.assignment).toBe("");
    await kept(text, first);
  }, 60000);

  it("every class 404: nothing to match", async () => {
    h.folder = { 1: 404, 2: 404, 3: 404 };
    const text = paper("Xan Example", "tariffs");
    await kept(text, await ask(text));
  }, 60000);

  it.each([
    ["through Chrome", true],
    ["through Milo's own page", false],
  ])("one class refusing (403) among good ones, %s, never blocks or complains", async (name, chrome) => {
    h.chrome = chrome;
    h.folder = { 2: 403 };
    const text = paper(`Yael ${name}`, "tariffs");
    const first = await ask(text);
    expect(first.assignment).toBe("");
    await kept(text, first);
    later(2);
    const other = await ask(paper(`Zion ${name}`, "college"));
    expect(other.assignment).toContain("Essay 3");
    notTold(other.r);
  }, 60000);
});

describe("assignmentsOrFail and assignmentsFor", () => {
  const C = { id: 2, name: "Microeconomics", short: "ECON", code: "", subject: "" };
  const d2l = async () => (await import("../src/main/d2l")) as any;

  it("returns the list when D2L answers", async () => {
    expect((await (await d2l()).assignmentsOrFail(PORTAL, C)).map((a: any) => a.name)).toEqual(["Econ memo"]);
  }, 30000);
  it("404 is an empty list", async () => {
    h.folder = { 2: 404 };
    expect(await (await d2l()).assignmentsOrFail(PORTAL, C)).toEqual([]);
  }, 30000);
  it("a D2L error throws", async () => {
    h.folder = { 2: 500 };
    const m = await d2l();
    expect(typeof m.assignmentsOrFail).toBe("function");
    await expect(m.assignmentsOrFail(PORTAL, C)).rejects.toThrow();
  }, 30000);
  it("signed out throws SignInNeeded", async () => {
    h.signedOut = true;
    const m = await d2l();
    expect(typeof m.assignmentsOrFail).toBe("function");
    await expect(m.assignmentsOrFail(PORTAL, C)).rejects.toBeInstanceOf(m.SignInNeeded);
  }, 30000);
  it.each([404, 500, 403])("assignmentsFor still answers an empty list on %s", async (status) => {
    h.folder = { 2: status };
    expect(await (await d2l()).assignmentsFor(PORTAL, C)).toEqual([]);
  }, 30000);
});
