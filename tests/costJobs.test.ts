// The big jobs cost less and are no worse (docs/cost-plan.md, part 3): what is really sent to the AI, with each switch on and off.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dir: "", sent: [] as any[], answer: (_b: any): any => ({}), pdf: "", text: "" }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-cost-jobs-"));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, isPackaged: false }, ipcMain: { handle: () => {}, on: () => {} }, shell: {}, clipboard: {}, nativeImage: {}, BrowserWindow: class {}, dialog: {}, safeStorage: {}, net: {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<object>()), userId: () => null, backend: async (f: string, o: { body: string }) => { if (f === "job") return new Response("", { status: 404 }); /* (the door for big jobs, not the AI: this server has none) */ const b = JSON.parse(o.body); h.sent.push(b); return h.answer(b); } }));
vi.mock("../src/main/d2l", async (orig) => ({
  ...(await orig<object>()),
  courses: async () => [{ id: 1, name: "Organizational Behavior", short: "ORGB", code: "ORGB 30353" }],
  assignmentsFor: async () => [{ id: 5, name: "Journaling Assignment", instructions: "See the syllabus.", rubric: "", attachments: [], due: null }],
  contentTopics: async () => [],
}));

import { openAssignment } from "../src/main/assignmentOpen";
import { writePartFull } from "../src/main/assignmentWriter";
import { forgetClassContext } from "../src/main/classPick";
import { WHATS } from "../src/main/costPlan";
import { makeExam } from "../src/main/exam";
import { pick, toQuestions } from "../src/main/homeworkAsk";
import { makeNote, makePlan, makeStudySet, makeTable } from "../src/main/kit";
import { changeThing, makeThing, type MakeAsk, type MakeCtx } from "../src/main/maker";
import { writePaper } from "../src/main/paper";
import { readThis } from "../src/main/reading";
import { saveSyllabus } from "../src/main/syllabusStore";
import { readAsk, sameAsk, writeAsk } from "../src/main/studyPrompts";
import { changed, GAP_MS, RESTLESS_MS, WatchGate } from "../src/main/watchGate";

const reply = (content: unknown[], stop = "end_turn") => new Response(JSON.stringify({ content, stop_reason: stop, usage: {} }), { status: 200, headers: { "content-type": "application/json" } });
const words = (text: string, stop?: string) => reply([{ type: "text", text }], stop);
/** An answer through the tool the request brings. */
const tool = (b: any, input: unknown, stop?: string) => reply([{ type: "tool_use", id: "t", name: b.tools[0].name, input }], stop);
const effort = () => h.sent.map((b) => b.output_config?.effort ?? "full");
const sys = (b: any): string => b.system.map((x: any) => x.text).join("");
beforeEach(() => { h.sent = []; h.answer = (b) => tool(b, {}); forgetClassContext(); });
afterEach(() => vi.unstubAllEnvs());

describe("what every call is for", () => {
  // files without a call of their own
  const LATER: Record<string, string> = {
    "toolStream.ts": "passes on its caller's request", "gateway.ts": "the door itself", "stream.ts": "passes on its caller's request",
  };
  const PASSED: Record<string, string> = { // the request is made a few lines above, or by the caller; and the chat's own calls
    "brain.ts callClaude": "caller's", "brain.ts callTool": "caller's", "brain.ts askMilo": "chat", "brain.ts askMiloStream": "chat",
    "brain.ts classify": "body", "brain.ts webActions": "body", "docWork.ts docWork": "body", "friendsIpc.ts alone": "filesPrompt's", "maker.ts write": "caller's", "classSet.ts send": "studyPrompts.ts", "assignmentOpen.ts said": "caller's", "reading.ts notesFrom": "body",
  };
  const DOORS = /^(?:callClaude|callTool|anthropic|streamTool|streamText|streamTurn|stream)$/;
  it("has a label the server knows, or a reason", () => {
    const bare: string[] = [], used = new Set<string>();
    let seen = 0;
    for (const dir of ["../src/main", "../mobile/src/core"]) for (const f of fs.readdirSync(path.join(__dirname, dir))) {
      if (!f.endsWith(".ts") || LATER[f]) continue;
      const sf = ts.createSourceFile(f, fs.readFileSync(path.join(__dirname, dir, f), "utf8"), ts.ScriptTarget.Latest, true);
      const walk = (n: ts.Node, name: string): void => {
        if ((ts.isFunctionDeclaration(n) || (ts.isVariableDeclaration(n) && n.initializer && ts.isArrowFunction(n.initializer))) && n.name) name = n.name.getText();
        if (ts.isCallExpression(n) && DOORS.test(n.expression.getText()) && n.arguments.length) {
          seen++;
          const a = n.arguments[0], w = ts.isObjectLiteralExpression(a) ? a.properties.find((p) => p.name?.getText() === "what") : undefined;
          const v = w && ts.isPropertyAssignment(w) ? w.initializer : undefined;
          const ok = w && (ts.isShorthandPropertyAssignment(w) || (v && ts.isStringLiteral(v) && (WHATS as readonly string[]).includes(v.text)));
          if (!ok) PASSED[`${f} ${name}`] ? used.add(`${f} ${name}`) : bare.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} (${name})`);
        }
        n.forEachChild((c) => walk(c, name));
      };
      walk(sf, "");
    }
    expect(seen).toBeGreaterThan(80);
    expect(bare).toEqual([]);
    expect(Object.keys(PASSED).filter((k) => !used.has(k))).toEqual([]); // (none on the list that isn't needed)
    // the ones made a few lines above
    const src = (f: string) => fs.readFileSync(path.join(__dirname, "../src/main", f), "utf8");
    expect(src("brain.ts").match(/const body = \{\s*what: "(?:router|screen)"/g)).toHaveLength(2);
    expect(src("docWork.ts")).toMatch(/const body = \{ what: "paper"/);
    expect(src("maker.ts").match(/\{\s*what: "make", model/g)).toHaveLength(5);
  });
});

describe("REUSE: the same file is read once", () => {
  const open = () => openAssignment("https://d2l.tcu.edu", { title: "Journaling Assignment", course: "ORGB 30353" });
  const SAYS = "Six entries, three pages each, twelve sources.";
  beforeEach(() => { h.answer = () => words(SAYS); saveSyllabus(1, { title: "Syllabus", text: "The syllabus. ".repeat(50), from: "d2l" }); });
  it("opened, then done for them: the syllabus is asked once, and it says the same", async () => {
    const a = await open(), b = await open();
    expect(h.sent).toHaveLength(1);
    expect(a!.text).toContain(SAYS);
    expect(b!.text).toBe(a!.text);
  });
  it("still known after a restart, never by the next student", async () => {
    await open();
    vi.resetModules();
    const again = await import("../src/main/assignmentOpen");
    await again.openAssignment("https://d2l.tcu.edu", { title: "Journaling Assignment", course: "ORGB 30353" });
    expect(h.sent).toHaveLength(1);
    (await import("../src/main/classPick")).forgetClassContext();
    expect(fs.existsSync(path.join(h.dir, "read-once.json"))).toBe(false);
    await again.openAssignment("https://d2l.tcu.edu", { title: "Journaling Assignment", course: "ORGB 30353" });
    expect(h.sent).toHaveLength(2);
  });
  it("gone with every way out: signed out, deleted, run out, in as someone else, and at a start that changes students", async () => {
    vi.resetModules();
    const real = await vi.importActual<typeof import("../src/main/account")>("../src/main/account"), owner = await import("../src/main/owner"), { readOnce } = await import("../src/main/readOnce");
    const at = path.join(h.dir, "read-once.json"), net = vi.spyOn(globalThis, "fetch");
    const J = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    const pass = (id: string, email: string) => ({ access_token: `a-${id}`, refresh_token: `r-${id}`, expires_in: 3600, user: { id, email } });
    const signIn = async (id: string) => { net.mockImplementation(async () => J(pass(id, `${id}@tcu.edu`))); expect((await real.verifyCode(`${id}@tcu.edu`, "123456")).ok).toBe(true); };
    const fill = async () => { await readOnce({ q: 1 }, async () => ({ v: "x", good: true })); expect(fs.existsSync(at)).toBe(true); };
    const again = async () => { let n = 0; await readOnce({ q: 1 }, async () => (n++, { v: "", good: false })); return n; };
    try {
      await fill(); await signIn("one"); // in as someone
      expect([fs.existsSync(at), await again()]).toEqual([false, 1]);
      await fill(); expect(real.signOut()).toBe(true);
      expect([fs.existsSync(at), await again()]).toEqual([false, 1]);
      await signIn("two"); await fill(); // the pass is refused
      net.mockImplementation(async () => J({}, 400));
      await real.passRefused("a-two");
      expect([fs.existsSync(at), await again()]).toEqual([false, 1]);
      await signIn("three"); await fill();
      // (the server couldn't: its own line, and nothing on this Mac is touched. Pressed again, it goes)
      const { SAID } = await import("../backend/milo-account/accountCore");
      net.mockImplementation(async () => J({ ok: false, step: "account", text: SAID.account }, 503));
      expect(await real.deleteAccount("DELETE", async () => { throw new Error("nothing may be cleared"); })).toEqual({ ok: false, text: SAID.account });
      expect([real.account().signedIn, fs.existsSync(at)]).toEqual([true, true]);
      net.mockImplementation(async () => J({ ok: true }));
      expect((await real.deleteAccount("DELETE", async () => {})).ok).toBe(true);
      expect([fs.existsSync(at), await again()]).toEqual([false, 1]);
      // read while he signed out: that answer isn't written down afterwards
      await signIn("four");
      await readOnce({ q: 2 }, async () => (real.signOut(), { v: "x", good: true }));
      expect(fs.existsSync(at)).toBe(false);
    } finally { net.mockRestore(); }
    // left behind by a crash, and someone else is signed in at the next start
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-owner-"));
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ id: "a", guest: false }));
    for (const n of ["read-once.json", "read-once.json.bad", "notes.json"]) fs.writeFileSync(path.join(dir, n), "{}");
    expect(owner.settleOwner(dir, { id: "b", guest: false })).toBe("switched");
    expect(fs.readdirSync(path.join(dir, "students", "a"))).toEqual(["notes.json"]);
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("read-once"))).toEqual([]);
  });
  it("one letter of it changed: read again", async () => {
    await open();
    saveSyllabus(1, { title: "Syllabus", text: "The syllabus. ".repeat(50) + "!", from: "d2l" });
    h.answer = () => words("Eight entries.");
    expect((await open())!.text).toContain("Eight entries.");
  });
  it.each([["nothing", () => words("nothing")], ["empty", () => words("")], ["cut off", () => words("Six ent", "max_tokens")], ["failed", () => new Response("{}", { status: 500 })]])("%s is not kept", async (_n, bad) => {
    h.answer = bad;
    await open();
    h.answer = () => words(SAYS);
    expect((await open())!.text).toContain(SAYS);
    expect(h.sent).toHaveLength(2);
  });
  it("a week later, and with the switch off: read again", async () => {
    await open();
    const t = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 8 * 24 * 3600_000);
    await open();
    t.mockRestore();
    expect(h.sent).toHaveLength(2);
    vi.stubEnv("MILO_SAVE_REUSE", "0");
    await open();
    await open();
    expect(h.sent).toHaveLength(4);
  });
  const NOTES = { title: "Ch. 7", summary: "s", sections: [{ heading: "h", points: ["p"] }], key_terms: [{ term: "t", definition: "d" }], exam_alerts: ["a"], flashcards: [{ q: "q", a: "a" }], quiz: [{ q: "q", choices: ["a", "b"], correct: 0, why: "w" }] };
  const book = async (n: number) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([200, 200]); return d.save(); };
  it("a reading: the same pages once, a long one part by part, and other pages or another ask again", async () => {
    h.answer = (b) => tool(b, NOTES);
    const pdf = await book(100), now = Date.now();
    expect(await readThis({ pdf }, "read this")).toMatchObject({ ok: true, title: "Ch. 7" });
    expect(h.sent).toHaveLength(2);
    const t = vi.spyOn(Date, "now").mockReturnValue(now + 60_000); // (the parts have no time of day in them)
    vi.useFakeTimers({ now: now + 60_000, toFake: ["Date"] });
    expect(await readThis({ pdf }, "read this")).toMatchObject({ ok: true, title: "Ch. 7", cards: 2 });
    vi.useRealTimers();
    t.mockRestore();
    expect(h.sent).toHaveLength(2);
    await readThis({ pdf }, "read this, only the dates");
    expect(h.sent).toHaveLength(4);
    await readThis({ pdf: await book(3) }, "read this");
    expect(h.sent).toHaveLength(5);
  });
  it("notes that came back cut off are not kept", async () => {
    h.answer = (b) => tool(b, NOTES, "max_tokens");
    const pdf = await book(2);
    await readThis({ pdf }, "read this");
    await readThis({ pdf }, "read this");
    expect(h.sent).toHaveLength(2);
  });
});

describe("SORT: which problems", () => {
  const list = toQuestions(["3", "4", "5", "6"].map((problem) => ({ section: "", problem, part: "", extra: "", asks: `asks ${problem}`, files: [] })));
  const small = /haiku/;
  it("a plain choice: the small model, once", async () => {
    h.answer = (b) => tool(b, { why: "", ids: [1, 2], ask: "" });
    expect(await pick(list, "do 3 and 4")).toEqual({ ok: true, data: { ids: [1, 2], ask: "" } });
    expect(h.sent.map((b) => small.test(b.model))).toEqual([true]);
  });
  it.each([
    ["an id that isn't on the list", (b: any) => tool(b, { ids: [1, 9], ask: "" })],
    ["nothing", (b: any) => tool(b, { ids: [], ask: "" })],
    ["a question", (b: any) => tool(b, { ids: [1], ask: "Which one?" })],
    ["everything", (b: any) => tool(b, { ids: [1, 2, 3, 4], ask: "" })],
    ["no list at all", (b: any) => tool(b, { why: "x" })],
    ["no tool", () => words("I think 3")],
    ["an error", () => new Response("{}", { status: 500 })],
  ])("%s from it: the big one chooses, after one try", async (_n, bad) => {
    h.answer = (b) => (small.test(b.model) ? bad(b) : tool(b, { ids: [2], ask: "" }));
    expect(await pick(list, "do 4")).toEqual({ ok: true, data: { ids: [2], ask: "" } });
    expect(h.sent.map((b) => small.test(b.model))).toEqual([true, false]);
  });
  it("stopped: the big one isn't asked", async () => {
    const c = new AbortController();
    h.answer = (b) => (c.abort(), tool(b, {}));
    expect(await pick(list, "do 4", null, undefined, c.signal)).toMatchObject({ ok: false });
    expect(h.sent).toHaveLength(1);
  });
  it("switched off: the big one, as before", async () => {
    vi.stubEnv("MILO_SAVE_SORT", "0");
    h.answer = (b) => tool(b, { ids: [2], ask: "" });
    await pick(list, "do 4");
    expect(h.sent.map((b) => [small.test(b.model), b.output_config])).toEqual([[false, undefined]]);
  });
});

const ctx = (): MakeCtx => ({ name: "", school: "", facts: "", course: "", files: [], talk: [], signal: new AbortController().signal, step: () => {} });
const make = async (a: MakeAsk) => { h.sent = []; await makeThing(a, ctx()); return effort()[0]; };
describe("EFFORT: making is medium, thinking is not touched", () => {
  it.each<[MakeAsk["what"], string, string]>([
    ["doc", "document", "a study sheet on mitosis"], ["doc", "document", "a schedule of my week"], ["doc", "checklist", "a checklist for moving in"], ["doc", "document", "an agenda for tonight"], ["doc", "notes", "notes for me about the call"],
    ["sheet", "spreadsheet", "a budget for me"], ["sheet", "spreadsheet", "my monthly budget"], ["slides", "slides", "slides about my trip, no sources"], ["slides", "flyer", "a flyer for our club"],
  ])("plainly not handed in, medium: %s, %s, %s", async (what, kind, text) => expect(await make({ what, kind, text })).toBe("medium"));
  it.each<[MakeAsk["what"], string, string]>([
    ...["book report", "case study", "business plan", "memo", "speech", "annotated bibliography", "thesis", "critical analysis", "case brief", "lab report", "reflection", "personal statement", "resume", "document"].map((k) => ["doc", k, `write a ${k} for me`] as ["doc", string, string]),
    ["doc", "report", "a report on bees"], ["doc", "document", "a checklist for my case study"], ["doc", "document", "a study sheet with the answers to my homework"], ["doc", "document", "a study sheet in MLA"],
    ["sheet", "spreadsheet", "an amortization schedule"], ["sheet", "spreadsheet", "a budget for a family of four"], ["sheet", "spreadsheet", "solve problem 4 with a table"],
    ["slides", "slides", "slides on bees, no sources"], ["slides", "slides", "a class presentation on my trip to Rome, no sources"], ["slides", "poster", "a poster on enzymes, no sources"], ["code", "code", "a word counter"],
  ])("all of his thinking: %s, %s, %s", async (what, kind, text) => expect(await make({ what, kind, text })).toBe("full"));
  it("changes go by the same rule", async () => {
    const doc = (look: string, title: string) => ({ look, kind: "document", title, head: [], blocks: [{ t: "p", text: "One." }] }), deck = (title: string) => ({ title, slides: [{ kind: "section", title: "A" }] });
    for (const [app, data, want] of [["doc", doc("plain", "Packing list"), "medium"], ["doc", doc("plain", "Bees"), "full"], ["doc", doc("own", "Packing list"), "full"], ["slides", deck("Our trip"), "medium"], ["slides", deck("Bees"), "full"], ["sheet", { title: "My monthly budget", columns: ["a"], rows: [["1"]] }, "medium"], ["sheet", { title: "Loan", columns: ["a"], rows: [["1"]] }, "full"]] as const) {
      h.sent = [];
      await changeThing(app, data, "make it shorter", ctx());
      expect(effort()[0], data.title).toBe(want);
    }
  });
  it("study sets, tables, notes, plans, practice exams: medium. From a photo: as it was", async () => {
    const o = { mode: "practice" as const, count: 3, weak: [] };
    h.answer = (b) => tool(b, { items: [] });
    await makeStudySet("chain rule", o);
    await makeTable("a table");
    await makeNote("a note", { existingCourses: [] });
    await makePlan("a plan", "today", []);
    await makeExam("Bio", "exam", "");
    expect(effort()).toEqual(Array(5).fill("medium"));
    h.sent = [];
    await makeStudySet("this page", { ...o, jpeg: "/9j/x" });
    await makeNote("this page", { existingCourses: [], jpeg: "/9j/x" });
    expect(effort()).toEqual(["full", "full"]);
  });
  it("a class's questions are written on medium; the reader and the judge who check them are not", () => {
    const w = writeAsk({ request: "r", mode: "practice", count: 2, material: [], topics: [], weak: [], avoid: [] } as never, "Milo");
    expect([w.body.effort, readAsk([]).body.effort, sameAsk([]).body.effort]).toEqual(["medium", undefined, undefined]);
  });
  it("switched off: nothing of it is sent", async () => {
    vi.stubEnv("MILO_SAVE_EFFORT", "0");
    await makeTable("a table");
    expect(await make({ what: "doc", kind: "document", text: "a study sheet on mitosis" })).toBe("full");
    expect(JSON.stringify(h.sent)).not.toContain("effort");
  });
});

describe("paid once", () => {
  it("a stream that fails is tried once more, not twice", async () => {
    h.answer = (b) => (b.stream ? new Response("{}", { status: 500 }) : words("no tool"));
    expect(await makeThing({ what: "slides", kind: "slides", text: "slides on bees, no sources" }, ctx())).toMatchObject({ ok: false });
    expect(h.sent.map((b) => !!b.stream)).toEqual([true, false]);
  });
  const PLAN = { title: "Bees", thesis: "They matter.", searches: [], sections: [{ heading: "A", goal: "a", words: 100 }, { heading: "B", goal: "b", words: 300 }] };
  const sections = async () => {
    h.sent = [];
    h.answer = (b) => (b.tools ? tool(b, structuredClone(PLAN)) : words("word ".repeat(60)));
    await writePaper({ topic: "bees", words: 400, style: "MLA", kind: "essay", mode: "full", noSources: true, material: "What I know of bees." } as never, { here: true, emit: () => {} });
    return h.sent.filter((b) => !b.tools);
  };
  it("a paper: every section starts with the same words, only the length behind them is its own", async () => {
    const on = await sections();
    expect(on).toHaveLength(2);
    expect(on.map((b) => b.system.length)).toEqual([2, 2]);
    expect(on[0].system[0]).toEqual(on[1].system[0]);
    expect(on[0].system[0].cache_control).toBeTruthy();
    expect(on.map((b) => b.system[1].cache_control)).toEqual([undefined, undefined]);
    expect(on.map((b) => b.system[1].text.trim())).toEqual(["Length: 90 to 110 words. Stay inside that range.", "Length: 270 to 330 words. Stay inside that range."]);
    vi.stubEnv("MILO_SAVE_CACHE", "0");
    const off = await sections(), all = (b: any) => sys(b).split(/\s+/).sort().join(" ");
    expect(off.map((b) => b.system.length)).toEqual([1, 1]);
    expect(off.map(all)).toEqual(on.map(all)); // (the same words)
    expect(sys(off[0])).toContain("separated by blank lines. Length: 90 to 110 words. Stay inside that range.\nUse the sources");
  });
  it("an assignment's part: the same words in the same order, cached up to where they differ", async () => {
    const p = (words: number) => ({ heading: "A", goal: "a", words, components: ["x"], sources: 0, experience: false }), spec = { style: "APA", parts: [p(20), p(30)], voice: "" };
    h.answer = () => words("word ".repeat(60));
    const part = async (i: number) => { h.sent = []; await writePartFull("brief", spec as never, spec.parts[i] as never, i, [], "", ""); return h.sent[0]; };
    const a = await part(0), b = await part(1);
    expect(a.system).toHaveLength(2);
    expect(a.system[0]).toEqual(b.system[0]);
    vi.stubEnv("MILO_SAVE_CACHE", "0");
    const off = await part(0);
    expect(off.system).toHaveLength(1);
    expect(sys(off)).toBe(sys(a));
  });
});

describe("WATCH: when he looks again", () => {
  const screen = (v: number) => Buffer.alloc(64 * 40 * 4, v);
  it("the first look at once, the next when it changed and stood still, half a minute on", () => {
    const g = new WatchGate();
    expect(g.look(screen(10), false, 0)).toBe(true);
    expect(g.look(screen(10), false, 60_000)).toBe(false); // nothing changed
    const w = new WatchGate();
    w.look(screen(10), false, 0);
    expect([6, 12, 18, 24].map((s) => w.look(screen(50), false, s * 1000))).toEqual([false, false, false, false]); // too soon
    expect(w.look(screen(50), false, GAP_MS)).toBe(true);
    expect(w.look(screen(90), false, 2 * GAP_MS)).toBe(false); // it changed just now
    expect(w.look(screen(90), false, 2 * GAP_MS + 6000)).toBe(true); // it stood still
  });
  it("asked: at once, and the half minute starts there", () => {
    const g = new WatchGate();
    g.look(screen(10), false, 0);
    expect(g.look(screen(10), true, 1000)).toBe(true);
    expect(g.look(screen(50), true, 2000)).toBe(true);
    g.look(screen(90), false, 8000);
    expect(g.look(screen(90), false, 31_000)).toBe(false);
    expect(g.look(screen(90), false, 32_000)).toBe(true);
  });
  it("a screen that never stands still is looked at about once a minute; turned on again: at once", () => {
    const g = new WatchGate(), looks: number[] = [];
    for (let s = 0; s <= 300; s += 6) if (g.look(screen(s % 12 ? 10 : 90), false, s * 1000)) looks.push(s * 1000);
    expect(RESTLESS_MS).toBe(60_000);
    expect(looks).toEqual([0, 66_000, 132_000, 198_000, 264_000]);
    g.reset();
    expect(g.look(screen(10), false, 301_000)).toBe(true);
  });
  it("switched off: at every change, as before", () => {
    vi.stubEnv("MILO_SAVE_WATCH", "0");
    const g = new WatchGate();
    expect([10, 90, 90, 10].map((v, i) => g.look(screen(v), false, i * 6000))).toEqual([true, true, false, true]);
    expect(changed(screen(10), screen(12))).toBe(true);
    expect(changed(screen(10), screen(10))).toBe(false);
  });
});
