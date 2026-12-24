// S4.md "Fixes after review round 2", through the real kit:study with a fake AI (brain.callTool, told apart by the shape of
// its tool): what goes to the screen (1), the worked example (2), a set left or cut short (3), the progress lines (8),
// what the reader is told (9), no calls for what was left (10), and how many calls a set takes (11).
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

type Ask = { params: any; name: string; role: "write" | "read" | "judge" | "math"; said: string };
const h = vi.hoisted(() => ({
  dir: "", handlers: new Map<string, (...a: any[]) => any>(), calls: [] as any[], shots: 0, made: 0, sent: [] as { ch: string; data: any; more: any[] }[],
  hold: null as null | ((c: any) => Promise<void> | void),
  write: null as null | ((c: any, n: number) => any),
  unclear: null as null | ((c: any) => boolean),
  closed: false,
}));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r2s4-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
/** `n`: a number no other item of this test has, spelled so no two questions read alike. */
const item = (n: number, o: Record<string, unknown> = {}) => ({ kind: "card", skill: "Basics", prompt: `${n <= 2 ? "Early" : "Later"} entry ${"abcdefghij"[Math.floor(n / 10)]}${"klmnopqrst"[n % 10]}x: which costs leave first?`, answer: "the oldest ones", hint: "", steps: [], source: "S1", quote: "FIFO sends the oldest costs out first.", ...o });
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callTool: async (params: any, name: string) => {
    const said = JSON.stringify(params.messages);
    const tool = params.tools.find((t: any) => t.name === name) ?? params.tools[0];
    const props = tool.input_schema.properties;
    const writes = !!props.items?.items?.properties?.prompt;
    const list = name === "compute" ? null : writes ? null : Object.entries<any>(props).find(([, v]) => v.type === "array")!;
    const role = name === "compute" ? "math" : writes ? "write" : list![1].items.properties.verdict ? "judge" : "read";
    const c = { params, name, role, said };
    h.calls.push(c);
    await h.hold?.(c);
    if (role === "math") return { ok: true, data: { checkable: false, code: "", parts: [] } };
    if (role === "write") {
      const given = h.write?.(c, h.calls.filter((x: Ask) => x.role === "write").length);
      if (given) return given;
      const count = Number(/Make (\d+) item/.exec(said)?.[1] ?? 2);
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "Here.", items: Array.from({ length: count }, () => item(++h.made)) } };
    }
    const line = role === "judge" ? { verdict: "same" } : h.unclear?.(c) ? { answer: "", unclear: true } : { answer: "the oldest ones", unclear: false, quoted: true };
    return { ok: true, data: { [list![0]]: Array.from({ length: 41 }, (_, n) => ({ n, ...line })) } };
  },
}));

import { registerKit } from "../src/main/kitipc";
import * as cf from "../src/main/classFiles";
import { saveMap } from "../src/main/examMapStore";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { topicKey } from "../src/main/topicKey";

const ACCT = "acct1";
const CLASSES = [{ id: ACCT, name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" }];
const entry = (key: string, title: string, pages: string[], units: number[]): FileEntry => ({ key, title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages }), units, source: "d2l" });
/** Full of the words a request may point with. */
const WORDS = "See the graph, the video, the assignment, the table, the diagram, the example, the lecture, the notes, the page, the slide, the homework, the question, the problems, the formula, the quiz and the concept.";
const CH6 = entry("/content/1/Ch6.pdf", "Ch 6 Slides", [`Zebracorn inventory cost flow: FIFO sends the oldest costs out first. ${WORDS}`, `Zebracorn inventory cost flow, the graph and the video of this assignment table. FIFO sends the oldest costs out first.`], [6]);
const CH7 = entry("/content/1/Ch7.pdf", "Ch 7 Slides", ["Quillfish receivables and bad debts: the allowance method estimates bad debts before they happen."], [7]);
const SHOT = "U0hPVEJZVEVT";

const sender = { send: (c: string, data: unknown, ...more: unknown[]) => void h.sent.push({ ch: c, data: JSON.parse(JSON.stringify(data)), more }), isDestroyed: () => h.closed };
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender }, ...a)) as Promise<any>;
const study = (request: string, count = 2, mode = "practice", extra?: Record<string, unknown>) => call("kit:study", request, mode, count, undefined, ...(extra ? [extra] : []));
const by = (role: Ask["role"]) => (h.calls as Ask[]).filter((c) => c.role === role);
const writer = () => by("write").map((c) => c.said).join("\n");
const more = () => h.sent.filter((s) => s.ch === "kit:study-more").map((s) => s.data);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const done = async () => {
  for (let i = 0; i < 400 && !more().some((m) => m.done); i++) await sleep(5);
};
function gate() {
  let free!: () => void;
  const held = new Promise<void>((r) => (free = r));
  return { held, free };
}
/** `confirmed`: the student said yes to what is on the exam. null: the map says nothing about it. */
const map = (confirmed: boolean | null = true) =>
  saveMap({
    v: 1, classId: ACCT, ...(confirmed === null ? {} : { confirmed }), at: Date.now(), ask: "", files: [], news: [], newsAt: 0,
    exam: { name: "Exam 2", date: null, dateFrom: null, weight: null, units: [], unitWord: "Chapter", cumulative: false },
    topics: [["Inventory cost flow", CH6], ["Bad debts", CH7]].map(([name, f]: any) => ({ key: topicKey(name), name, detail: "", units: [], said: { from: "syllabus", quote: name }, files: [{ key: f.key, title: f.title, url: f.url, label: f.title, pieces: f.pieces.map((p: any) => p.id) }], covered: true })) as any,
  });

beforeAll(() => registerKit({ captureJpeg: async () => (h.shots++, SHOT), frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} }));
beforeEach(() => {
  for (const f of ["material-index", "exam-map", "class-files.json", "study-v2.json", "study-memory.json"]) fs.rmSync(path.join(h.dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: ACCT }));
  cf.setClassFiles(ACCT, true);
  cf.saveIndex({ v: 1, classId: ACCT, at: 1, more: 0, files: [CH6, CH7] } as ClassIndex);
  Object.assign(h, { calls: [], shots: 0, made: 0, sent: [], hold: null, write: null, unclear: null, closed: false });
});

const SCREEN = [
  "quiz me on that", "quiz me on this", "quiz me on these", "that graph", "this one",
  "practice problems from that assignment", "practice problems from this assignment", "quiz me on that video", "practice problems on this video",
  "make flashcards from that", "quiz me on that graph", "practice problems on these graphs", "quiz me on that table", "make practice problems from this table",
  "quiz me on that diagram", "quiz me on that example", "quiz me on that lecture", "make flashcards from these notes", "quiz me on this page",
  "quiz me on this slide", "practice problems like that one", "more practice like this one", "quiz me on that formula", "quiz me on that quiz",
  "quiz me on those problems", "practice problems from this homework", "quiz me on this question", "teach me that concept", "quiz me on my screen",
  "quiz me on that chapter",
];
const CLASS = [
  "quiz me on this exam", "practice problems for that exam", "quiz me on this next exam", "quiz me on this class", "practice problems for this class",
  "quiz me on this week", "quiz me on this chapter 6", "practice problems from that chapter 7", "quiz me on inventory cost flow",
  "practice problems on that inventory cost flow", "quiz me on these bad debts", "practice problems on FIFO", "practice problems that cover FIFO",
  "quiz me on inventory cost flow for that exam",
];
describe("1. what goes to the screen, whatever the class's files hold", () => {
  it(`${SCREEN.length} requests about what is in front of the student: the screen, and no class page`, async () => {
    expect(SCREEN.length + CLASS.length).toBeGreaterThanOrEqual(40);
    map();
    const wrong: string[] = [];
    for (const request of SCREEN) {
      Object.assign(h, { calls: [], shots: 0 });
      await study(request);
      if (h.shots !== 1 || !writer().includes(SHOT) || /Zebracorn|Quillfish/.test(writer())) wrong.push(request);
    }
    expect(wrong).toEqual([]);
  });
  it(`${CLASS.length} requests that name the exam, class, week, chapter or a topic: the class's files, no screen`, async () => {
    map();
    const wrong: string[] = [];
    for (const request of CLASS) {
      Object.assign(h, { calls: [], shots: 0 });
      await study(request);
      if (h.shots !== 0 || !/Zebracorn|Quillfish/.test(writer())) wrong.push(request);
    }
    expect(wrong).toEqual([]);
  });
});

describe("2. the worked example is the lead writer's first item and no other", () => {
  const isLead = (c: Ask) => /FIRST item is a worked example/.test(c.said);
  const solved = [{ say: "do it", write: "so: the oldest ones" }];
  const set = (items: object[]) => ({ ok: true, data: { title: "Set", subject: "Accounting", say: "Here.", items } });
  const claim = () => item(++h.made, { worked: true, steps: solved });
  const learn = () => study("teach me inventory cost flow", 8, "learn");
  async function run(lead: (mine: () => object[]) => any, lateLead = true) {
    const others = gate();
    h.write = (c: Ask) => {
      if (isLead(c)) return lead(() => [claim(), claim(), claim(), claim()]);
      return set([claim(), claim(), claim(), claim()]);
    };
    // the other writers answer first
    if (lateLead) h.hold = (c: Ask) => (c.role === "write" && isLead(c) ? sleep(30) : undefined);
    others.free();
    const r = await learn();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(by("write").length).toBeGreaterThanOrEqual(2);
    return r.data.items as { prompt: string; worked?: boolean }[];
  }
  it("the lead comes last and every item claims to be worked: only the lead's first is", async () => {
    let first = "";
    const items = await run((mine) => {
      const list = mine() as { prompt: string }[];
      first = list[0].prompt;
      return set(list);
    });
    expect(items.filter((i) => i.worked).map((i) => i.prompt)).toEqual([first]);
    expect(items[0].prompt).toBe(first);
  });
  it("the lead fails: no item is the worked one", async () => {
    const items = await run(() => ({ ok: false, text: "You've hit today's limit." }));
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((i) => i.worked)).toEqual([]);
  });
  it("the lead's first item is dropped: none takes its place", async () => {
    let first = "";
    const items = await run((mine) => {
      const list = mine() as Record<string, unknown>[];
      // its steps end on another number than its answer
      Object.assign(list[0], { prompt: "What is the total of 3 units at $2?", answer: "$6", steps: [{ say: "add", write: "= 9" }] });
      first = list[0].prompt as string;
      return set(list);
    }, false);
    expect(items.map((i) => i.prompt)).not.toContain(first);
    expect(items.filter((i) => i.worked)).toEqual([]);
  });
});

describe("3. cut short while it is open: one quiet line, and it says what is there", () => {
  const LINE = "That's all I could check. 2 questions.";
  async function opened() {
    const g = gate();
    h.hold = (c: Ask) => (c.role !== "write" && c.said.includes("Later entry") ? g.held : undefined);
    const r = await study("practice problems on inventory cost flow FIFO", 10);
    expect([r.data.growing, r.data.items.length]).toEqual([true, 2]);
    return { r, free: g.free };
  }
  const ends = () => {
    const last = more().at(-1);
    expect([last.done, last.items.length, last.note]).toEqual([true, 0, LINE]);
    expect(last.say).toMatch(/^Here are 2[ .]/);
    expect(last.say).not.toContain("More are coming");
    expect(more().filter((m) => m.note).length).toBe(1);
  };
  it("the class's files are switched off", async () => {
    const { free } = await opened();
    cf.setClassFiles(ACCT, false);
    free();
    await done();
    ends();
  });
  it("everything later is dropped by the check, and the writer then hits the limit", async () => {
    h.unclear = (c: Ask) => c.said.includes("Later entry");
    h.write = (_c: Ask, n: number) => (n > 2 ? { ok: false, text: "You've hit today's limit." } : null);
    const { free } = await opened();
    free();
    await done();
    ends();
  });
});

describe("8. progress lines carry the set's id", () => {
  it("every line, the window's id", async () => {
    const r = await study("practice problems on inventory cost flow FIFO", 5, "practice", { id: "set-77" });
    await done();
    const lines = h.sent.filter((s) => s.ch === "kit:study-progress");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.map((s) => s.more[0])).toEqual(lines.map(() => "set-77"));
    expect(r.data.id).toBe("set-77");
  });
});

describe("9. the reader is told what each item is", () => {
  it("a card is a term and its meaning; a problem is a problem", async () => {
    await study("flashcards on inventory cost flow FIFO", 3, "cards");
    expect(by("read").length).toBeGreaterThan(0);
    for (const c of by("read")) {
      expect(c.said).toMatch(/card/i);
      expect(String(c.params.system)).toMatch(/card[^.]*term|term[^.]*card/i);
    }
    h.calls = [];
    await study("practice problems on inventory cost flow FIFO", 3);
    await done();
    for (const c of by("read")) {
      expect(c.said).toMatch(/problem/i);
      expect(c.said).not.toMatch(/\bcard\b/i);
    }
  });
});

describe("10. a request the student left gets no further call", () => {
  const A = "practice problems on inventory cost flow FIFO";
  const B = "practice problems on receivables bad debts allowance";
  const mine = (mark: string) => (h.calls as Ask[]).filter((c) => c.said.includes(mark));
  const leave = {
    "stopped before it was on screen": async () => void (await study("", 0, "practice", { stop: "set-a" })),
    "another set is started": async () => void (await study(B, 2)),
    "the app is closed": async () => void (h.closed = true),
  };
  for (const [how, go] of Object.entries(leave))
    for (const at of ["write", "read"] as const)
      it(`${how}, while the ${at === "write" ? "writers" : "reader"} of set A is out`, async () => {
        const g = gate();
        h.hold = (c: Ask) => (c.role === at && c.said.includes("inventory cost flow") && c.said.includes("Zebracorn") ? g.held : undefined);
        const first = study(A, 10, "test", { id: "set-a" });
        for (let i = 0; i < 100 && !mine("Zebracorn").some((c) => c.role === at); i++) await sleep(2);
        await sleep(20);
        await go();
        const before = mine("Zebracorn").length;
        expect(before).toBeGreaterThan(0);
        g.free();
        await first;
        await sleep(40);
        expect(mine("Zebracorn").length).toBe(before);
      });
  it("a set already on screen is finished, though another one is started", async () => {
    const g = gate();
    h.hold = (c: Ask) => (c.role !== "write" && c.said.includes("Later entry") && c.said.includes("Zebracorn") ? g.held : undefined);
    const r = await study(A, 10);
    expect(r.data.growing).toBe(true);
    await study(B, 2);
    g.free();
    await done();
    expect(r.data.items.length + more().flatMap((m) => m.items).length).toBe(10);
  });
});

describe("11. how many calls a set takes", () => {
  it.each([[1, 1], [5, 1], [6, 1], [7, 2], [12, 2], [13, 2], [16, 2], [17, 3], [20, 3]])("%i questions: %i writers", async (count, writers) => {
    const r = await study("practice test on inventory cost flow FIFO", count, "test");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.items.length).toBe(count);
    expect(by("write").length).toBe(writers);
    expect(by("write").reduce((n, c) => n + Number(/Make (\d+) item/.exec(c.said)![1]), 0)).toBe(count);
  });
  it("5 questions with nothing wrong: one write, one read, one judge", async () => {
    await study("practice test on inventory cost flow FIFO", 5, "test");
    expect([by("write").length, by("read").length, by("judge").length, h.calls.length]).toEqual([1, 1, 1, 3]);
  });
});

describe("an exam map the student hasn't said yes to", () => {
  const CHECK = "Check what's on your exam first.";
  const maps: [string, boolean | null][] = [["confirmed: false", false], ["no confirmed at all", null]];
  it.each(maps)("%s: asking for the whole exam gets the question, and no AI call", async (_n, confirmed) => {
    map(confirmed);
    for (const request of ["practice test", "my exam", "practice test for Exam 2"]) {
      h.calls = [];
      expect(await study(request, 8, "test"), request).toEqual({ ok: false, text: CHECK });
      expect(h.calls, request).toEqual([]);
    }
  });
  it.each(maps)("%s: a topic he taps or names goes ahead, from its pages", async (_n, confirmed) => {
    map(confirmed);
    for (const [request, extra] of [["practice problems: Bad debts", { topics: [topicKey("Bad debts")] }], ["quiz me on bad debts", undefined]] as const) {
      h.calls = [];
      const r = await study(request, 2, "practice", extra);
      expect(r.ok, `${request} ${JSON.stringify(r)}`).toBe(true);
      expect(writer(), request).toContain("Quillfish");
      expect(writer(), request).not.toContain("Zebracorn");
    }
  });
  it("once he has said yes, the whole exam goes ahead", async () => {
    map(true);
    expect((await study("practice test for Exam 2", 8, "test")).ok).toBe(true);
    expect(writer()).toContain("Zebracorn");
    expect(writer()).toContain("Quillfish");
  });
});

// S4.md "Small fixes after the OK of 4b22390". The map is Exam 2: inventory cost flow (Ch 6) and bad debts (Ch 7).
const TOPICS = /Inventory cost flow|Bad debts/;
/** One request on its own: what came back, what the writer was told, the calls, the screen. */
async function fresh(request: string) {
  Object.assign(h, { calls: [], shots: 0, sent: [] });
  const r = await study(request);
  return { r, told: writer(), calls: h.calls.length, shots: h.shots };
}
/** The requests that don't hold, each with what happened instead. */
async function wrongOf<T extends string>(requests: readonly T[], holds: (x: Awaited<ReturnType<typeof fresh>>, request: T) => boolean) {
  const wrong: string[] = [];
  for (const request of requests) {
    const x = await fresh(request);
    if (!holds(x, request)) wrong.push(`${request} => ${x.r.ok ? "a set" : x.r.text} (calls ${x.calls}, screen ${x.shots})`);
  }
  return wrong;
}

describe("small fix 1. another exam never gets this exam's topics", () => {
  const OTHER: Record<string, string> = {
    "practice test for exam 3": "Exam 3", "quiz me for exam 3": "Exam 3", "quiz me on exam 3": "Exam 3", "practice problems for exam 1": "Exam 1",
    "exam 1 review": "Exam 1", "study for exam 4": "Exam 4", "practice test for the final": "final", "quiz me for the final": "final",
    "final exam review": "final", "practice problems for the midterm": "midterm",
  };
  const THIS = ["practice test for exam 2", "quiz me for exam 2", "exam 2 review", "practice problems for exam 2", "my exam", "practice test", "quiz me for my exam", "practice test for the exam", "study for this exam"];
  it("with no pages for it: he says what he has, and no AI call", async () => {
    map();
    const wrong = await wrongOf(Object.keys(OTHER), (x, request) => {
      const what = OTHER[request];
      const said = String(x.r.text);
      return !x.r.ok && x.calls === 0 && (what.startsWith("Exam") ? said === `I only have Exam 2 mapped. What's on ${what}?` : new RegExp(`^I only have Exam 2 mapped\\. What's on .*${what}.*\\?$`, "i").test(said));
    });
    expect(wrong).toEqual([]);
  });
  it("this exam, by name or not: its topics' pages", async () => {
    map();
    expect(await wrongOf(THIS, (x) => x.r.ok && /Zebracorn|Quillfish/.test(x.told) && x.shots === 0)).toEqual([]);
  });
  it("with pages for the other exam: those, and none of this one's", async () => {
    const review = entry("/content/1/Exam3.pdf", "Exam 3 Review", ["Exam 3 review. Wombatly leases: a finance lease puts the asset on the books of the lessee."], [9]);
    cf.saveIndex({ v: 1, classId: ACCT, at: 1, more: 0, files: [CH6, CH7, review] } as ClassIndex);
    map();
    const wrong = await wrongOf(["practice test for exam 3", "quiz me for exam 3", "exam 3 review"], (x) => x.r.ok && x.told.includes("Wombatly") && !/Zebracorn|Quillfish/.test(x.told) && !TOPICS.test(x.told));
    expect(wrong).toEqual([]);
  });
});

describe("small fix 2. a test that is a subject is not the exam", () => {
  const SUBJECT = [
    "quiz me on the t test", "practice problems on a t test", "flashcards on the t test", "quiz me on the chi-square test", "practice problems on the chi square test",
    "practice problems on the ratio test", "flashcards on the ratio test", "quiz me on the acid test", "practice problems on the acid test ratio", "test the theorem",
    "practice problems on how to test the theorem", "quiz me on a test cross", "practice problems on the test cross", "quiz me on the blood test", "practice problems on a blood test",
  ];
  const EXAM_SAID = [
    "practice test", "quiz me for my test", "quiz me for the test", "quiz me for this test", "quiz me for the next test", "help me prep for the upcoming test", "give me my practice test",
    "make the practice test", "quiz me for test 2", "study for the test on friday", "quiz me, test on monday", "practice test for Exam 2", "practice test on Exam 2", "review for my test", "quiz me for the upcoming practice test",
  ];
  // the map is not confirmed, so anything taken for the exam is asked about first
  it(`${SUBJECT.length} subjects go straight ahead, with no exam topic`, async () => {
    map(false);
    expect(await wrongOf(SUBJECT, (x) => x.r.ok && x.calls > 0 && !TOPICS.test(x.told))).toEqual([]);
  });
  it(`${EXAM_SAID.length} ways to say the exam get the question, and no AI call`, async () => {
    map(false);
    expect(await wrongOf(EXAM_SAID, (x) => !x.r.ok && x.r.text === "Check what's on your exam first." && x.calls === 0)).toEqual([]);
  });
});

describe("small fix 3. words that only sound like pointing at the screen", () => {
  const NOT_SCREEN = [
    "make sure that I know inventory cost flow", "make sure that you quiz me on FIFO", "I think that I need practice on bad debts", "I think that FIFO is hard, quiz me on it",
    "quiz me on FIFO so that I can pass", "practice problems on inventory cost flow so that it sticks", "make sure that the questions on FIFO are hard",
    // (nothing in the class's files on these: the second gate)
    "make sure that I understand photosynthesis", "I think that we covered mitosis, quiz me on mitosis", "quiz me on supply and demand so that the idea sticks",
    "quiz me on the big picture", "practice problems on the open market", "quiz me on open market operations", "flashcards on open source software",
    "quiz me on page rank", "practice problems on canvas painting", "quiz me on the big picture of inventory cost flow",
  ];
  const SCREEN_SAID = [
    "quiz me on that", "quiz me on this graph", "make sure you quiz me on this", "so quiz me on that video", "I think you should quiz me on that", "quiz me on this picture",
    "quiz me on the picture I copied", "practice problems from what's open", "quiz me on my screen", "quiz me from this page", "practice problems from the page I have open",
    "quiz me on my canvas page", "quiz me on what I'm looking at", "flashcards from my clipboard", "make sure the questions come from that slide",
  ];
  it(`${NOT_SCREEN.length} requests: the screen is left alone`, async () => {
    map();
    expect(await wrongOf(NOT_SCREEN, (x) => x.r.ok && x.shots === 0 && !x.told.includes(SHOT))).toEqual([]);
  });
  it(`${SCREEN_SAID.length} requests that do point: the screen`, async () => {
    map();
    expect(await wrongOf(SCREEN_SAID, (x) => x.shots === 1 && x.told.includes(SHOT))).toEqual([]);
  });
});
