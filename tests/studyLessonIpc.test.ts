// Spec S6: kit:study-lesson and kit:study-lesson-resume through the real kitipc and stores, and a restart after every
// single point and answer. Only the AI (brain.callTool) is a fake.
//
// The spec names the two channels; their shapes are the test writer's:
//   kit:study-lesson { classId, from: { kind: "topic" | "guide", id, title } }  start  => { ok, item }  (item = the library item, saved)
//   kit:study-lesson { id }                                                     go on  => { ok, item, step }  (step = nextStep's)
//   kit:study-lesson-resume (classId | null)                                    => { ok, lesson: resumeOf(...) | null }
// The window saves the place with lib.save({ id, app: "study", title, data: withProgress(data, progress) }).
import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>(), calls: [] as { params: any; name: string }[], made: 0, hold: null as null | ((body: string) => Promise<void> | null), fail: false }));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
/** An honest writer (quotes the first page it is given), a reader who calls "WRONG" points wrong, a judge who agrees. */
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  callTool: async (params: any, name: string) => {
    h.calls.push({ params, name });
    if (name === "compute") return { ok: true, data: { checkable: false, code: "", parts: [] } };
    const tool = params.tools.find((t: any) => t.name === name) ?? params.tools[0];
    const props = tool.input_schema.properties;
    const body = String(params.messages[0].content);
    if (props.items?.items?.properties?.prompt) {
      if (h.fail) return { ok: false, text: "offline" };
      await h.hold?.(body);
      const page = body.match(/<page tag="(S\d+)"[^>]*>\n([\s\S]*?)\n<\/page>/);
      const said = page ? page[2].split("\n").pop()! : "";
      const src = { source: page ? page[1] : "none", quote: said };
      const about = said.split(" ").slice(0, 3).join(" ") || "the basics";
      const n = String(++h.made).replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
      const items = ["one", "two", "three"].map((k, j) => ({ kind: "card", skill: "Basics", prompt: `What about ${about}, case ${n} ${k}?`, answer: "the oldest ones", hint: "", steps: [{ say: "Think it over.", write: "Think it over." }], ...(j ? {} : { worked: true }), ...src }));
      const point = (say: string) => ({ say, write: say, ...src });
      return { ok: true, data: { title: "Set", subject: "Accounting", say: "", lesson: { points: [point(`LessonPoint first: ${said}`), point("LessonPoint WRONG: costs never move at all."), point(`LessonPoint second: ${said}`), point(`LessonPoint third: ${said}`)] }, items } };
    }
    const [list, schema] = Object.entries<any>(props).find(([, v]) => v.type === "array")!;
    if (schema.items.properties.verdict) return { ok: true, data: { [list]: Array.from({ length: 41 }, (_, n) => ({ n, verdict: "same" })) } };
    const asked = [...body.matchAll(/<question n="(\d+)"[^>]*>\n([\s\S]*?)<\/question>/g)];
    return { ok: true, data: { [list]: asked.map(([, n, q]) => ({ n: Number(n), answer: !q.includes("LessonPoint") ? "the oldest ones" : q.includes("WRONG") ? "wrong" : "supported", quoted: true })) } };
  },
}));

const ACCT = "acct1";
const CLASSES = [{ id: ACCT, name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business", color: "#60a5fa" }];
const TITLES = ["Inventory cost flow", "Bank reconciliations", "Receivables", "Merchandising"];
const PAGES = [
  "Inventory cost flow\nZebracorn inventory costs leave oldest first under FIFO.",
  "Bank reconciliations\nNarwhal reconciliations subtract outstanding checks from the statement.",
  "Receivables\nOkapi receivables are reported net of the allowance.",
  "Merchandising\nQuokka merchandising firms record sales and cost of goods sold.",
];
const GUIDE = `## Inventory cost flow\n- FIFO takes the oldest inventory costs\n\n## Bank reconciliations\n- Subtract outstanding checks from the statement\n\n## Receivables\n- The allowance lowers receivables\n\n## Merchandising\n- Sales and cost of goods sold\n\nSources: Ch 6 Slides`;
const WORDS = /Zebracorn|Narwhal|Okapi|Quokka/;
const FROM_GUIDE = { kind: "guide", id: "g1", title: "Accounting: Exam 2 study guide" };
const FROM_TOPIC = { kind: "topic", id: "inventory cost flow", title: "Inventory cost flow" };

const boot = async () => {
  vi.resetModules();
  h.handlers.clear();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
};
const call = (ch: string, ...a: unknown[]) => {
  const fn = h.handlers.get(ch);
  if (!fn) throw new Error(`no handler for ${ch}`);
  return Promise.resolve(fn({ sender: { send: () => {} } }, ...a)) as Promise<any>;
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 5));
};
const start = async (from: object = FROM_GUIDE) => {
  const r = await call("kit:study-lesson", { classId: ACCT, from });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  await settle();
  return r.item;
};
const goOn = async (id: string) => {
  const r = await call("kit:study-lesson", { id });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  await settle();
  return r;
};
const stored = async (id: string) => (await import("../src/main/library")).listItems({ app: "study" }).find((x) => x.id === id) as any;
/** Milo is closed and opened again: the library is read from its file, nothing is left in memory. */
const restart = async (id: string) => {
  await settle();
  await boot();
  return stored(id);
};
const place = async (id: string, progress: unknown) => {
  const { saveItem } = await import("../src/main/library");
  const { withProgress } = await import("../src/main/studyLesson");
  const it = await stored(id);
  expect(saveItem({ id, app: "study", title: it.title, data: withProgress(it.data, progress as any) }), "the lesson fits the library").not.toBeNull();
};
const ok = { correct: true, answer: "the oldest ones", feedback: "Yes." };
const no = { correct: false, answer: "newest", feedback: "Not quite." };
const prog = (o: object = {}) => ({ i: 0, lesson: -1, results: [] as unknown[], left: null, finished: false, at: Date.now(), ...o });
/** The window after each point and answer of one section (item 0 is the worked example). */
const moments = (points: number) => [
  ...Array.from({ length: points }, (_, k) => prog({ lesson: k + 1 })),
  prog(),
  prog({ i: 1 }),
  prog({ i: 1, results: [null, ok] }),
  prog({ i: 2, results: [null, ok] }),
  prog({ i: 2, results: [null, ok, ok] }),
  prog({ i: 2, results: [null, ok, ok], finished: true }),
];
const answered = (results: unknown[]) => prog({ i: 2, results, finished: true });
const prompts = (d: any) => d.set.items.map((i: any) => i.prompt);
const sentSince = (n: number) => JSON.stringify(h.calls.slice(n).map((c) => c.params));

beforeEach(async () => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-lesson-"));
  h.calls = [];
  h.made = 0;
  h.hold = null;
  h.fail = false;
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: CLASSES, active: ACCT }));
  fs.writeFileSync(path.join(h.dir, "notes.json"), JSON.stringify([{ id: "g1", title: FROM_GUIDE.title, course: CLASSES[0].name, body: GUIDE, created: 1, updated: 1, kind: "guide" }]));
  await boot();
  const cf = await import("../src/main/classFiles");
  const { cutPieces } = await import("../src/main/materialIndex");
  const key = "/content/1/Ch6.pdf";
  const pieces = cutPieces(key, { kind: "pdf", pages: PAGES });
  cf.setClassFiles(ACCT, true);
  cf.saveIndex({ v: 1, classId: ACCT, at: 1, more: 0, files: [{ key, title: "Ch 6 Slides", path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces, units: [], source: "d2l" }] });
  const { saveMap } = await import("../src/main/examMapStore");
  saveMap({ v: 1, classId: ACCT, at: Date.now(), ask: "", files: [key], news: [], newsAt: 0, exam: { name: "Exam 2", date: null, dateFrom: null, weight: null, units: [], unitWord: "Chapter", cumulative: false }, topics: [{ key: FROM_TOPIC.id, name: FROM_TOPIC.title, detail: "FIFO", units: [], said: { from: "syllabus", quote: FROM_TOPIC.title }, covered: true, files: [{ key, title: "Ch 6 Slides", url: key, pieces: [pieces[0].id] }] }] } as any);
});

/** Class points stand in the files or are General, and the planted wrong one is nowhere. */
const honest = async (data: any) => {
  const ix = (await import("../src/main/classFiles")).loadIndex(ACCT);
  const text = new Map((ix?.files ?? []).flatMap((f) => f.pieces).map((p) => [p.id, p.text.replace(/\s+/g, " ").toLowerCase()]));
  expect(JSON.stringify(data)).not.toContain("WRONG");
  const sets = [data.set, ...data.course.sections.map((s: any) => s.set)].filter(Boolean);
  for (const set of sets)
    for (const p of set.lesson?.points ?? []) expect(p.src === null || !!text.get(p.src.piece)?.includes(p.src.quote.replace(/\s+/g, " ").toLowerCase()), JSON.stringify(p)).toBe(true);
};

describe("starting a lesson", () => {
  it("from a study guide: one library item of the class with 4 sections, the first made from its pages", async () => {
    const item = await start();
    expect([item.app, item.classId]).toEqual(["study", ACCT]);
    const d = (await stored(item.id)).data;
    expect([d.mode, d.progress, d.course.v, d.course.i]).toEqual(["learn", null, 1, 0]);
    expect(d.course.from).toMatchObject({ kind: "guide", id: "g1" });
    expect(d.course.sections.map((s: any) => s.title)).toEqual(TITLES);
    expect(d.course.sections.map((s: any) => s.status)).toEqual(["now", "todo", "todo", "todo"]);
    expect(prompts(d)).toEqual(d.course.sections[0].set.items.map((i: any) => i.prompt));
    expect(d.set.lesson.points.length).toBeGreaterThanOrEqual(3);
    expect(d.set.lesson.points.some((p: any) => p.src)).toBe(true);
    await honest(d);
    const first = h.calls.find((c) => String(c.params.messages[0].content).includes(`teach ${TITLES[0]}`))!;
    expect(JSON.stringify(first.params)).toContain("Zebracorn");
    expect(JSON.stringify(first.params)).toContain("FIFO takes the oldest inventory costs");
  });
  it("from an exam topic: its own pages", async () => {
    const d = (await start(FROM_TOPIC)).data;
    expect(d.course.from).toMatchObject({ kind: "topic" });
    expect(sentSince(0)).toContain("Zebracorn");
    expect(d.set.lesson.points.some((p: any) => p.src)).toBe(true);
    await honest(d);
  });
  it("the next section is ready before it is needed: going on does not wait for the writer", async () => {
    const item = await start();
    expect(sentSince(0)).toContain(`teach ${TITLES[1]}`);
    await place(item.id, answered([null, ok, ok]));
    h.hold = () => new Promise(() => {}); // no writer ever answers again
    const r = await Promise.race([call("kit:study-lesson", { id: item.id }), new Promise((res) => setTimeout(() => res("waited"), 1500))]);
    expect(r).toMatchObject({ ok: true, step: "next" });
  });
  it("a place saved while the next section is still being made is not lost when it arrives", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    h.hold = (body) => (body.includes(`teach ${TITLES[1]}`) ? gate : null);
    const item = await start();
    const p = prog({ i: 2, results: [null, ok] });
    await place(item.id, p);
    open();
    const d = (await restart(item.id)).data;
    expect(d.progress).toEqual(p);
    expect(d.course.sections[0].progress).toEqual(p);
  });
  it("files off: a general lesson of one section, and no class words go to the AI", async () => {
    (await import("../src/main/classFiles")).setClassFiles(ACCT, false);
    const d = (await start(FROM_TOPIC)).data;
    expect(sentSince(0)).not.toMatch(WORDS);
    expect(d.course.sections).toHaveLength(1);
    expect(d.set.lesson?.points?.every((p: any) => p.src === null) ?? true).toBe(true);
    expect(d.set.items.every((i: any) => !i.src)).toBe(true);
  });
  it("files turned off after the start: nothing sent from then on holds the pages' words", async () => {
    const item = await start();
    (await import("../src/main/classFiles")).setClassFiles(ACCT, false);
    const n = h.calls.length;
    for (let s = 0; s < 3; s++) {
      await place(item.id, answered([null, ok, ok]));
      await goOn(item.id);
    }
    expect(sentSince(n)).not.toMatch(WORDS);
  });
  it("a class that is not the student's, an unknown guide or lesson, or a dead writer: a plain no, nothing kept", async () => {
    for (const bad of [{ classId: "nope", from: FROM_GUIDE }, { classId: "../x", from: FROM_TOPIC }, { id: "nope" }, null, {}]) {
      const r = await call("kit:study-lesson", bad);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
    }
    expect(h.calls).toEqual([]);
    h.fail = true;
    const r = await call("kit:study-lesson", { classId: ACCT, from: FROM_GUIDE });
    expect(r.ok).toBe(false);
    expect((await import("../src/main/library")).listItems({ app: "study" })).toEqual([]);
  });
});

describe("close Milo anywhere, open it again: the same place", () => {
  it("after every single point and answer of a 4 section lesson", { timeout: 60_000 }, async () => {
    const { cleanProgress } = await import("../src/renderer/kit/studyProgress");
    const { id } = await start();
    let checked = 0;
    for (let s = 0; s < 4; s++) {
      const set = prompts((await stored(id)).data);
      for (const p of moments((await stored(id)).data.set.lesson.points.length)) {
        await place(id, p);
        const it = await restart(id);
        const n = h.calls.length;
        const at = `section ${s + 1}, ${JSON.stringify(p)}`;
        expect([it.data.course.i, it.data.mode], at).toEqual([s, "learn"]);
        expect(it.data.progress, at).toEqual(p);
        expect(it.data.course.sections[s].progress, at).toEqual(p);
        expect(prompts(it.data), at).toEqual(set);
        expect(cleanProgress(it.data.progress, set.length, true), at).toEqual(cleanProgress(p, set.length, true));
        expect(it.data.course.sections.map((x: any) => x.status), at).toEqual(TITLES.map((_, k) => (k < s ? "done" : k === s ? "now" : "todo")));
        const r = await call("kit:study-lesson-resume", ACCT);
        expect(r.lesson, at).toMatchObject({ id, line: `Last time we stopped at ${TITLES[s]}, part ${s + 1} of 4.` });
        expect(h.calls.length, "reading the place back asks no AI").toBe(n);
        checked++;
      }
      const r = await goOn(id);
      expect(r.step).toBe(s < 3 ? "next" : "finished");
    }
    expect(checked).toBeGreaterThanOrEqual(36);
    const d = (await restart(id)).data;
    expect(d.course.sections.map((x: any) => x.status)).toEqual(["done", "done", "done", "done"]);
    expect((await call("kit:study-lesson-resume", ACCT)).lesson).toBeNull();
    expect((await call("kit:study-lesson-resume", null)).lesson).toBeNull();
    await honest(d);
  });
  it("each section done keeps its questions and results", async () => {
    const { id } = await start();
    const first = prompts((await stored(id)).data);
    await place(id, answered([null, ok, ok]));
    await goOn(id);
    const d = (await restart(id)).data;
    expect([d.course.i, d.progress]).toEqual([1, null]);
    expect(d.course.sections[0].set.items.map((i: any) => i.prompt)).toEqual(first);
    expect(d.course.sections[0].progress.results).toEqual([null, ok, ok]);
    expect(prompts(d)).not.toEqual(first);
    expect(d.set.lesson.points.map((p: any) => p.say).join(" ")).toContain("Narwhal");
  });
  it("going on with questions still open changes nothing", async () => {
    const { id } = await start();
    const p = prog({ i: 2, results: [null, no] });
    await place(id, p);
    const before = (await stored(id)).data;
    const r = await goOn(id);
    expect(r.step).toBe("stay");
    const d = (await restart(id)).data;
    expect([d.course.i, d.progress, prompts(d)]).toEqual([0, p, prompts(before)]);
  });
  it("two wrong: told once more with other questions; two wrong again: on to the next", async () => {
    const { id } = await start();
    const first = prompts((await stored(id)).data);
    await place(id, answered([null, no, no]));
    const n = h.calls.length;
    expect((await goOn(id)).step).toBe("again");
    let d = (await restart(id)).data;
    expect([d.course.i, d.progress, d.course.sections[0].retaught]).toEqual([0, null, 1]);
    for (const p of prompts(d)) expect(first).not.toContain(p);
    const again = h.calls.slice(n).map((c) => String(c.params.messages[0].content)).find((b) => b.includes(`teach ${TITLES[0]}`))!;
    expect(again).toMatch(/differen/i);
    for (const p of first) expect(again).toContain(p);
    await place(id, answered([null, no, no]));
    expect((await goOn(id)).step).toBe("next");
    d = (await restart(id)).data;
    expect([d.course.i, d.course.sections[0].status]).toEqual([1, "done"]);
  });
  it("two taps on 'go on' move one section, not two", async () => {
    const { id } = await start();
    await place(id, answered([null, ok, ok]));
    await Promise.all([call("kit:study-lesson", { id }), call("kit:study-lesson", { id })]);
    const d = (await restart(id)).data;
    expect([d.course.i, d.course.sections.map((s: any) => s.status)]).toEqual([1, ["done", "now", "todo", "todo"]]);
  });
  it("the guide note was deleted meanwhile: the lesson still goes on at its place", async () => {
    const { id } = await start();
    fs.writeFileSync(path.join(h.dir, "notes.json"), "[]");
    await restart(id);
    await place(id, answered([null, ok, ok]));
    await goOn(id);
    await place(id, answered([null, ok, ok]));
    await goOn(id);
    const d = (await restart(id)).data;
    expect(d.course.i).toBe(2);
    expect(d.course.sections.map((s: any) => s.title)).toEqual(TITLES);
    expect(d.set.items.length).toBeGreaterThan(0);
  });
});

describe("an older Milo sees the section's set", () => {
  it("the old reopen road: data.set has the items, data.mode and data.progress give the same place", async () => {
    const { cleanProgress } = await import("../src/renderer/kit/studyProgress");
    const { id } = await start();
    await place(id, answered([null, ok, ok]));
    await goOn(id);
    await place(id, prog({ i: 1, results: [null, ok] }));
    const it = await restart(id);
    // what KitHost did before S6: d.set ?? d, then its items; mode; cleanProgress
    const d = it.data;
    const set = d.set ?? d;
    expect(Array.isArray(set.items) && set.items.length > 0).toBe(true);
    for (const x of set.items) expect(typeof x.prompt === "string" && typeof x.answer === "string" && Array.isArray(x.steps)).toBe(true);
    expect(typeof set.title).toBe("string");
    expect(d.mode).toBe("learn");
    expect(cleanProgress(d.progress, set.items.length, !!set.lesson?.points?.length)).toMatchObject({ i: 2, results: [null, ok] });
    expect(JSON.stringify(d).length).toBeLessThan(380_000);
  });
});

describe("the registry", () => {
  it("the study tool owns both channels and has the step teach_lesson right after review_today", async () => {
    const { toolById, toolForChannel } = await import("../src/main/toolRegistry");
    const study = toolById("study")!;
    for (const ch of ["kit:study-lesson", "kit:study-lesson-resume"]) {
      expect(study.run.channels).toContain(ch);
      expect(toolForChannel(ch)).toBe(study);
    }
    const steps = study.steps.map((s) => s.name);
    expect(steps[steps.indexOf("review_today") + 1]).toBe("teach_lesson");
    expect(study.steps).toContainEqual({ name: "teach_lesson", writes: "none", needs: "none" });
  });
});
