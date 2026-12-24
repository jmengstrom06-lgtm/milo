// S4.md "Fixes after review round 1", the two blockers and the waiting, through the real kit:study with a fake AI
// (brain.callTool, told apart by the shape of its tool): what words reach the writer, when the screen is looked at, and
// the first questions coming while the rest are still being checked.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>(), calls: [] as { params: any; name: string }[], shots: 0, made: 0, sent: [] as { ch: string; data: any }[], hold: null as null | Promise<void>, failLate: false }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r1s4-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callTool: async (params: any, name: string) => {
    h.calls.push({ params, name });
    if (name === "compute") return { ok: true, data: { checkable: false, code: "", parts: [] } };
    const tool = params.tools.find((t: any) => t.name === name) ?? params.tools[0];
    const props = tool.input_schema.properties;
    const said = JSON.stringify(params.messages);
    if (props.items?.items?.properties?.prompt) {
      const count = Number(/Make (\d+) item/.exec(said)?.[1] ?? 2);
      const items = Array.from({ length: count }, () => {
        const n = ++h.made;
        // (the first two are quick to check, every later one is held back by the reader)
        return { kind: "card", skill: "Basics", prompt: `${n <= 2 ? "Early" : "Later"} question number ${"i".repeat(n)}: which costs leave first?`, answer: "the oldest ones", hint: "", steps: [], source: "S1", quote: "FIFO sends the oldest costs out first." };
      });
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "Here.", items } };
    }
    const [list, schema] = Object.entries<any>(props).find(([, v]) => v.type === "array")!;
    const judge = !!schema.items.properties.verdict;
    const later = said.includes("Later question");
    if (later && h.hold) await h.hold;
    const line = judge ? { verdict: "same" } : later && h.failLate ? { answer: "", unclear: true } : { answer: "the oldest ones", unclear: false };
    return { ok: true, data: { [list]: Array.from({ length: 41 }, (_, n) => ({ n, ...line })) } };
  },
}));

import { registerKit } from "../src/main/kitipc";
import * as cf from "../src/main/classFiles";
import { saveMap } from "../src/main/examMapStore";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { topicKey } from "../src/main/topicKey";

const ACCT = "acct1";
const CLASSES = [{ id: ACCT, name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" }];
const entry = (key: string, title: string, pages: string[], o: Partial<FileEntry> = {}): FileEntry => ({ key, title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages }), units: [], source: "d2l", ...o });
const SYL = entry("/syl.pdf", "Syllabus", ["Exam 2 covers Chapter 8 (plasmid cloning and gel electrophoresis)."], { source: "syllabus" });
const CH6 = entry("/content/1/Ch6.pdf", "Ch 6 Slides", ["Zebracorn inventory cost flow: FIFO sends the oldest costs out first."], { units: [6] });
const DETAIL = "plasmid cloning and gel electrophoresis";
const SHOT = "U0hPVEJZVEVT";

const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: (c: string, data: unknown) => void h.sent.push({ ch: c, data }) } }, ...a)) as Promise<any>;
const study = (request: string, count = 2, extra?: { topics?: string[] }) => call("kit:study", request, "practice", count, undefined, ...(extra ? [extra] : []));
/** What the writer was told (every writer). */
const writer = () => h.calls.filter((c) => (c.params.tools[0].input_schema.properties.items?.items?.properties?.prompt ? true : false)).map((c) => JSON.stringify(c.params.messages)).join("\n");
const index = (files: FileEntry[]) => cf.saveIndex({ v: 1, classId: ACCT, at: 1, more: 0, files } as ClassIndex);
function map(...topics: [name: string, detail?: string][]) {
  saveMap({
    v: 1, classId: ACCT, confirmed: true, at: Date.now(), ask: "", files: [], news: [], newsAt: 0,
    exam: { name: "Exam 2", date: null, dateFrom: null, weight: null, units: [], unitWord: "Chapter", cumulative: false },
    topics: topics.map(([name, detail = ""]) => ({ key: topicKey(name), name, detail, units: [], said: { from: "syllabus", quote: name }, files: [], covered: false })),
  });
}
const tap = (name: string) => study(`practice problems: ${name}`, 2, { topics: [topicKey(name)] });

beforeAll(() => registerKit({ captureJpeg: async () => (h.shots++, SHOT), frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} }));
beforeEach(() => {
  for (const f of ["material-index", "exam-map", "class-files.json", "study-v2.json", "study-memory.json"]) fs.rmSync(path.join(h.dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: ACCT }));
  cf.setClassFiles(ACCT, true);
  Object.assign(h, { calls: [], shots: 0, made: 0, sent: [], hold: null, failLate: false });
});

describe("1. a topic never goes to the writer as a bare name", () => {
  const places: [string, FileEntry[] | null][] = [["no index", null], ["only the syllabus", [SYL]], ["files, none on the topic", [SYL, CH6]]];
  it.each(places)("a tapped topic with a detail (%s): name, detail and exam reach the writer, and no other page", async (_n, files) => {
    if (files) index(files);
    map(["Chapter 8", DETAIL]);
    const r = await tap("Chapter 8");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(writer()).toContain(`Chapter 8: ${DETAIL}`);
    expect(writer()).toContain("Exam 2");
    expect(writer()).not.toContain("Zebracorn");
    expect(h.shots).toBe(0);
  });
  it.each(places)("a place with no detail and no pages (%s): no set is made up, and he says so", async (_n, files) => {
    if (files) index(files);
    for (const name of ["Chapter 8", "Unit 3", "Week 5"]) {
      h.calls = [];
      map([name]);
      expect(await tap(name), name).toEqual({ ok: false, text: `I don't know what ${name} is about yet. Add a file, or tell me the topic.` });
      expect(h.calls).toEqual([]);
    }
  });
  it("a name that says something, with no detail and no pages: it goes out with the exam's name", async () => {
    index([SYL]);
    map(["Gene cloning"]);
    expect((await tap("Gene cloning")).ok).toBe(true);
    expect(writer()).toContain("Gene cloning");
    expect(writer()).toContain("Exam 2");
  });
  it("a place with no detail but with its own pages is made from them", async () => {
    index([SYL, CH6]);
    map(["Chapter 6"]);
    const r = await tap("Chapter 6");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(writer()).toContain("Zebracorn");
  });
});

describe("2. the class's files have nothing on it and the words mean the screen", () => {
  const asks = ["make practice problems from that video", "quiz me on that assignment", "practice on that graph"];
  it.each(asks)("'%s': today's road with the screen, as before", async (request) => {
    index([SYL, CH6]);
    for (const withMap of [false, true]) {
      if (withMap) map(["Chapter 8", DETAIL]);
      h.calls = [];
      h.shots = 0;
      const r = await study(request);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(h.shots).toBe(1);
      expect(writer()).toContain(SHOT);
      expect(writer()).not.toContain("Zebracorn");
    }
  });
  it("a request the class's pages answer does not look at the screen", async () => {
    index([SYL, CH6]);
    await study("practice problems on zebracorn inventory cost flow");
    expect(h.shots).toBe(0);
    expect(writer()).toContain("Zebracorn");
  });
});

describe("10. the first questions come while the rest are still being checked", () => {
  const COUNT = 8;
  const start = async () => {
    index([CH6]);
    let free!: () => void;
    h.hold = new Promise<void>((r) => (free = r));
    const first = study("practice problems on zebracorn inventory cost flow", COUNT);
    const r = await Promise.race([first, new Promise<null>((no) => setTimeout(() => no(null), 3000))]);
    expect(r, "nothing was shown while the reader was slow").not.toBeNull();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return { r, free };
  };
  const more = () => h.sent.filter((s) => s.ch === "kit:study-more").map((s) => s.data);
  const done = () => vi.waitFor(() => expect(more().at(-1)?.done).toBe(true), { timeout: 3000 });

  it("2 checked items at once, the others added later, and progress is said in words", async () => {
    const { r, free } = await start();
    expect(r.data.growing).toBe(true);
    expect(r.data.items.map((i: any) => [i.prompt.startsWith("Early"), i.checked])).toEqual([[true, "source"], [true, "source"]]);
    free();
    await done();
    const all = [...r.data.items, ...more().flatMap((m) => m.items)];
    expect(all.length).toBe(COUNT);
    expect(new Set(all.map((i: any) => i.id)).size).toBe(COUNT);
    expect(more().every((m) => m.id === r.data.id)).toBe(true);
    expect(more().at(-1).note).toBe("");
    const steps = h.sent.filter((s) => s.ch === "kit:study-progress").map((s) => s.data);
    for (const line of ["Reading your pages", "Writing questions", "Checking the answers"]) expect(steps).toContain(line);
  });
  it("the set never shrinks: when everything later fails, the 2 stay and the note says so", async () => {
    h.failLate = true;
    const { r, free } = await start();
    free();
    await done();
    expect(r.data.items.length).toBe(2);
    expect(more().flatMap((m) => m.items)).toEqual([]);
    expect(more().at(-1).note).toBe("That's all I could check. 2 questions.");
  });
});
