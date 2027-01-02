// Which assignment a paper is checked against, through the real handlers of main.ts (paper-edit, paper-edit-text,
// paper-edit-file). Only the AI, D2L, the syllabus and Google are stand-ins.
//   R1 two pasted papers with the same first line (or none) are each matched on their own
//   R2 two files with the same name in different folders too
//   R3 the same paper, file or Google Doc asked again within 30 minutes reuses its match
//   R4 a lookup that failed is not kept: the next ask looks again
//   R5 a real "nothing matches" is kept, as before
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  globalThis.fetch = (async () => {
    throw new Error("no network in unit tests");
  }) as typeof fetch;
  return {
    handlers: new Map<string, any>(),
    courses: "ok" as "ok" | "throws" | "hangs",
    pick: "ok" as "ok" | "fails" | "throws" | "hangs" | "none",
    courseCalls: 0,
    picks: 0,
    /** every request the editing AI got, whole */
    edits: [] as string[],
    /** Google Docs by id */
    docs: new Map<string, string>(),
  };
});

vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    clipboard: { readText: async () => "" },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: () => {}, once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<typeof import("../src/main/brain")>()),
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: any, name: string) => {
    if (name === "pick_assignment") {
      h.picks++;
      if (h.pick === "hangs") return new Promise(() => {});
      if (h.pick === "throws") throw new Error("connection reset");
      if (h.pick === "fails") return { ok: false, text: "The AI isn't answering." };
      if (h.pick === "none") return { ok: true, data: { pick: -1, why: "none clearly matches" } };
      // reads the paper it was shown, then finds that assignment's number in the list
      const [paper, list] = String(body.messages[0].content).split("Assignments:\n");
      const want = /tariffs/.test(paper) ? "Econ memo" : "Essay 3";
      return { ok: true, data: { pick: Number(new RegExp(`\\[(\\d+)\\][^\\n]*${want}`).exec(list)?.[1] ?? -1), why: "topic" } };
    }
    if (name === "doc_plan") {
      h.edits.push(JSON.stringify(body));
      return { ok: true, data: { understood: "", answer: "Looks good.", summary: "", cant: "", notes: [], ops: [], requirements: [] } };
    }
    return { ok: false, text: "no AI in unit tests" };
  },
}));
vi.mock("../src/main/classData", async (orig) => ({
  ...(await orig<typeof import("../src/main/classData")>()),
  syllabusOf: async () => ({ title: "Syllabus", text: "Papers are in MLA format.", from: "lms" }),
}));
vi.mock("../src/main/d2l", async (orig) => {
  const ENGL = { id: 1, name: "Composition 2", short: "ENGL", code: "", subject: "" };
  const ECON = { id: 2, name: "Microeconomics", short: "ECON", code: "", subject: "" };
  const work = (id: number, course: typeof ENGL, name: string, instructions: string) => ({ id, course, name, due: null, instructions, rubric: "", attachments: [] });
  const assignmentsFor = async (_portal: string, c: { id: number }) =>
    c.id === 1 ? [work(1, ENGL, "Essay 3", "Argue a position on college sports.")] : [work(2, ECON, "Econ memo", "Explain who pays for a trade policy.")];
  return {
    ...(await orig<typeof import("../src/main/d2l")>()),
    courses: async () => {
      h.courseCalls++;
      if (h.courses === "throws") throw new Error("D2L isn't answering right now.");
      if (h.courses === "hangs") return new Promise(() => {});
      return [ENGL, ECON];
    },
    assignmentsFor,
    assignmentsOrFail: assignmentsFor,
  };
});
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<typeof import("../src/main/google")>()),
  googleStatus: () => ({ connected: true }),
  docsFull: async (id: string) => ({ title: "Untitled document", content: SimDoc.fromText(h.docs.get(id)!).content() }),
}));

import { SimDoc } from "../src/main/docSim";
import { splitPasted } from "../src/renderer/commands";

const PORTAL = "https://d2l.example.edu";
/** Same length whichever topic, so only the words tell two papers apart. */
const about = (topic: "college" | "tariffs") => Array.from({ length: 30 }, () => `This sentence is about ${topic} in some detail.`).join(" ");
const mla = (name: string, topic: "college" | "tariffs") => `${name}\nProfessor Fake\n1 December 2026\n${about(topic)}`;

type Seen = { assignment: string; edit: string; picks: number; lookups: number };
/** One ask through a real handler: what came back, what the editing AI was sent, and how much was looked up for it. */
async function ask(channel: string, ...args: unknown[]): Promise<Seen> {
  const before = { picks: h.picks, lookups: h.courseCalls, edits: h.edits.length };
  const r = await h.handlers.get(channel)({}, ...args);
  expect(r.ok, r.text).toBe(true);
  expect(h.edits.length, "the editing AI was asked").toBeGreaterThan(before.edits);
  return { assignment: String(r.assignment ?? ""), edit: h.edits.slice(before.edits).join("\n"), picks: h.picks - before.picks, lookups: h.courseCalls - before.lookups };
}
/** Pasted into the app: the app's own split makes the title. */
const paste = (paper: string) => {
  const p = splitPasted(`edit my paper:\n${paper}`)!;
  return ask("milo:paper-edit-text", p.ask, p.body, p.title, PORTAL);
};
const file = (f: string) => ask("milo:paper-edit-file", f, "edit my paper", PORTAL);
const gdoc = (id: string) => ask("milo:paper-edit", "edit my paper", id, PORTAL);

/** The assignments whose brief the editing AI was given. */
const given = (s: Seen) => [...new Set([...s.edit.matchAll(/Assignment: (Essay 3|Econ memo)/g)].map((m) => m[1]))];
const isEssay = (s: Seen) => {
  expect(given(s), "the assignment the editing AI was given").toEqual(["Essay 3"]);
  expect(s.edit).toContain("Argue a position on college sports.");
  expect(s.assignment).toContain("Essay 3");
};
const isMemo = (s: Seen) => {
  expect(given(s), "the assignment the editing AI was given").toEqual(["Econ memo"]);
  expect(s.edit).toContain("Explain who pays for a trade policy.");
  expect(s.assignment).toContain("Econ memo");
};
const isNone = (s: Seen) => {
  expect(given(s)).toEqual([]);
  expect(s.assignment).toBe("");
};

let dir = "";
let skip = 0; // minutes the clock is ahead
const later = (minutes: number) => void (skip += minutes);

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-paper-"));
  vi.useFakeTimers(); // main.ts starts its own timers on load: they never fire here
  await import("../src/main/main");
  vi.useRealTimers();
}, 60000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  h.courses = "ok";
  h.pick = "ok";
  h.edits.length = 0;
  skip = 0;
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + skip * 60e3);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const write = (folder: string, name: string, text: string) => {
  fs.mkdirSync(path.join(dir, folder), { recursive: true });
  const f = path.join(dir, folder, name);
  fs.writeFileSync(f, text);
  return f;
};

describe("R1: each pasted paper is matched to its own assignment", () => {
  it("two papers that both start with the student's name", async () => {
    const essay = mla("Jordan Example", "college");
    const memo = mla("Jordan Example", "tariffs");
    isEssay(await paste(essay));
    later(5);
    const second = await paste(memo);
    isMemo(second);
    expect(second.picks).toBe(1);
    // and the first one still has its own
    const again = await paste(essay);
    isEssay(again);
    expect(again.picks).toBe(0);
  });

  it("two papers with no title line", async () => {
    expect(splitPasted(`edit my paper:\n${about("college")}`)?.title).toBe("Your paper");
    isEssay(await paste(about("college")));
    later(5);
    const second = await paste(about("tariffs"));
    isMemo(second);
    expect(second.picks).toBe(1);
  });
});

describe("R2: each file is matched to its own assignment", () => {
  it("two files with the same name in different folders", async () => {
    const essay = write("english", "essay.txt", mla("Riley Example", "college"));
    const memo = write("econ", "essay.txt", mla("Riley Example", "tariffs"));
    isEssay(await file(essay));
    later(5);
    const second = await file(memo);
    isMemo(second);
    expect(second.picks).toBe(1);
    const again = await file(essay);
    isEssay(again);
    expect(again.picks).toBe(0);
  });
});

describe("R3: the same paper asked again within 30 minutes reuses its match", () => {
  const same = async (go: () => Promise<Seen>) => {
    const first = await go();
    isMemo(first);
    expect(first.picks).toBe(1);
    later(29);
    const again = await go();
    isMemo(again);
    expect(again.picks).toBe(0);
    expect(again.lookups).toBe(0);
  };
  it("a pasted paper", () => same(() => paste(mla("Casey Example", "tariffs"))));
  it("a file", async () => {
    const f = write("same", "memo.txt", mla("Casey Example", "tariffs"));
    await same(() => file(f));
  });
  it("a Google Doc", async () => {
    h.docs.set("doc-same", mla("Casey Example", "tariffs"));
    await same(() => gdoc("doc-same"));
  });
});

describe("R4: a lookup that failed is not kept", () => {
  /** The same paper, asked while something is down and again right after it is back. */
  const back = async (name: string) => {
    h.courses = "ok";
    h.pick = "ok";
    const second = await paste(mla(name, "tariffs"));
    expect(second.lookups, "looked again").toBe(1);
    isMemo(second);
  };

  it("the course list could not be read", async () => {
    h.courses = "throws";
    isNone(await paste(mla("Avery Example", "tariffs")));
    await back("Avery Example");
  });

  it("the AI that picks the assignment failed", async () => {
    h.pick = "fails";
    isNone(await paste(mla("Blake Example", "tariffs")));
    await back("Blake Example");
  });

  it("the lookup broke partway", async () => {
    h.pick = "throws";
    isNone(await paste(mla("Drew Example", "tariffs")));
    await back("Drew Example");
  });

  it.each([
    ["D2L never answered", "courses", "Emery Example"],
    ["the AI never answered", "pick", "Finley Example"],
  ] as const)("the lookup ran out of time: %s", async (_why, stuck, name) => {
    h[stuck] = "hangs";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const asked = paste(mla(name, "tariffs"));
    await vi.advanceTimersByTimeAsync(21000);
    isNone(await asked);
    vi.useRealTimers();
    await back(name);
  });
});

describe("R5: a real “nothing matches” is kept", () => {
  it("the classes loaded and the AI answered none: not looked up again within 30 minutes", async () => {
    const paper = mla("Harper Example", "tariffs");
    h.pick = "none";
    const first = await paste(paper);
    isNone(first);
    expect(first.picks).toBe(1);
    later(29);
    const again = await paste(paper);
    isNone(again);
    expect(again.picks).toBe(0);
    expect(again.lookups).toBe(0);
  });
});
