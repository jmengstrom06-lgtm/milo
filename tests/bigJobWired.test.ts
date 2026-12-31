// The features that are big jobs, through their real code: which kind and size the server is told, how each one ends, what the student reads when
// there is no room or it failed, and that small things ask nothing. (A whole homework: tests/homeworkWindowMain.test.ts.)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GIVEN_TEXT } from "./helpers/jobsServer";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>(), doors: [] as any[], calls: [] as any[], refuse: null as any, answer: (_b: any): any => ({}) }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wired-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/account", async (orig) => ({
  ...(await orig<object>()), userId: () => "me",
  backend: async (route: string, o: { body: string; job?: string }) => {
    const b = JSON.parse(o.body), month = { percent: 80, level: "warn", resets: "2027-02-01" };
    if (route === "job") {
      h.doors.push(b);
      return new Response(JSON.stringify(b.op === "open" && h.refuse ? { ok: false, why: "room", month, ...h.refuse } : { ok: true, given: b.how === "failed" ? "all" : "none", ...(b.how === "failed" ? { text: GIVEN_TEXT.all } : {}), month }));
    }
    h.calls.push({ ...b, job: o.job });
    const input = h.answer(b);
    if (input instanceof Response) return input;
    if (b.stream) {
      const ev = (e: object) => `data: ${JSON.stringify(e)}\n\n`;
      return new Response(ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", name: b.tools[0].name } }) + ev({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }) + ev({ type: "message_delta", delta: { stop_reason: "tool_use" } }));
    }
    return new Response(JSON.stringify({ content: [{ type: "tool_use", name: b.tools?.[0]?.name, input }], usage: {} }));
  },
}));
vi.stubEnv("ANTHROPIC_API_KEY", "");

import { registerKit } from "../src/main/kitipc";
import { makeThing, type MakeCtx } from "../src/main/maker";
import { readThis } from "../src/main/reading";
import { resumeJob, startJob, type JobDeps } from "../src/main/jobs";

const month = "of this month's AI";
const NO = (fits?: number, unit?: string) => ({ text: `There isn't enough left ${month} for all of that.`, ...(fits ? { fits, unit } : {}) });
const settle = () => new Promise((r) => setTimeout(r, 10));
const ends = () => h.doors.filter((d) => d.op === "end").map((d) => d.how), opens = () => h.doors.filter((d) => d.op === "open").map((d) => [d.kind, d.size]);
beforeEach(() => Object.assign(h, { doors: [], calls: [], refuse: null, answer: () => ({}) }));

describe("slides, papers, documents (maker.ts, on the Mac and the phone)", () => {
  const ctx = (o: Partial<MakeCtx> = {}): MakeCtx => ({ name: "", school: "", facts: "", course: "", files: [], talk: [], signal: new AbortController().signal, step: () => {}, ...o });
  const deck = { what: "slides" as const, kind: "slides", text: "Make 12 slides about my club" };
  it("a deck: its slides are the size; empty comes back as failed, and says it was given back", async () => {
    const r = await makeThing(deck, ctx());
    await settle();
    expect(opens()).toEqual([["deck", 12]]);
    expect(ends()).toEqual(["failed"]);
    expect(new Set(h.calls.map((c) => c.job))).toEqual(new Set([h.doors[0].id]));
    expect(r).toEqual({ ok: false, text: `The slides came back empty. Ask me again. ${GIVEN_TEXT.all}` });
  });
  it("he says kindly why not, or asks something back: that is an answer, no failure", async () => {
    h.answer = () => ({ cant: "That's a test you take alone. I can make practice questions.", slides: [] });
    expect(await makeThing(deck, ctx())).toMatchObject({ ok: false, text: "That's a test you take alone. I can make practice questions." });
    await settle();
    expect(ends()).toEqual(["done"]);
  });
  it("Stop while room is asked for: nothing is made", async () => {
    const c = new AbortController(), r = makeThing(deck, ctx({ signal: c.signal }));
    c.abort();
    expect((await r).ok).toBe(false);
    await settle();
    expect([h.calls.length, ends()]).toEqual([0, ["stopped"]]);
  });
  it("Stop is stopped", async () => {
    const c = new AbortController();
    h.answer = () => (c.abort(), {});
    expect((await makeThing(deck, ctx({ signal: c.signal }))).ok).toBe(false);
    await settle();
    expect(ends()).toEqual(["stopped"]);
  });
  it("no room: not one call, and what fits is said", async () => {
    h.refuse = NO(6, "slides");
    expect(await makeThing(deck, ctx())).toEqual({ ok: false, fits: 6, text: `There isn't enough left ${month} for all of that. There is room for 6 slides right now.` });
    expect(h.calls).toEqual([]);
  });
  it("a paper with sources counts in pages, a long one is another kind; a resume, a letter and a sheet are small", async () => {
    h.refuse = NO();
    await makeThing({ what: "doc", kind: "essay", text: "Write a 3 page essay about the causes of World War 1" }, ctx());
    await makeThing({ what: "doc", kind: "research paper", text: "Write a 15 page research paper about the causes of World War 1" }, ctx());
    expect(opens()).toEqual([["paper", 3], ["long_paper", 15]]);
    for (const a of [{ what: "doc" as const, kind: "resume", text: "make my resume" }, { what: "sheet" as const, kind: "budget", text: "a budget" }, { what: "slides" as const, kind: "poster", text: "a poster for our game" }]) await makeThing(a, ctx());
    expect(h.doors).toHaveLength(2);
  });
});

describe("a reading (reading.ts)", () => {
  const pdf = async (pages: number) => { const d = await PDFDocument.create({ updateMetadata: false }); for (let i = 0; i < pages; i++) d.addPage([200, 200]); d.setTitle(`p${pages}`); return new Uint8Array(await d.save()); };
  const NOTES = { title: "Ch. 7", summary: "s", sections: [{ heading: "h", points: ["p"] }], key_terms: [{ term: "t", definition: "d" }], exam_alerts: ["a"], flashcards: [{ q: "q", a: "a" }], quiz: [{ q: "q", choices: ["a", "b"], correct: 0, why: "w" }] };
  it("a few pages are a small thing; a chapter is a reading; a book is a book", async () => {
    h.refuse = NO(20, "pages");
    h.answer = () => NOTES;
    expect((await readThis({ pdf: await pdf(4) }, "")).ok).toBe(true);
    expect(h.doors).toEqual([]);
    const r = await readThis({ pdf: await pdf(30) }, "");
    await readThis({ pdf: await pdf(130) }, "");
    expect(opens()).toEqual([["reading", 30], ["book", 130]]);
    expect(r).toEqual({ ok: false, text: `There isn't enough left ${month} for all of that.` }); // (part of a chapter is no offer)
  });
  it("read before: no AI at all, and it says that it was free", async () => {
    h.answer = () => NOTES;
    const b = await pdf(31);
    expect(await readThis({ pdf: b }, "")).toMatchObject({ ok: true });
    expect(await readThis({ pdf: b }, "")).toMatchObject({ ok: true, free: true });
    expect(h.calls).toHaveLength(1);
  });
  it("a part of a book that couldn't be read is never left out in silence", async () => {
    let n = 0;
    h.answer = () => (++n === 2 ? new Response("{}", { status: 400 }) : { ...NOTES, title: `part ${n}` });
    expect(await readThis({ pdf: await pdf(200) }, "")).toMatchObject({ ok: true, missed: "91-180" });
  });
});

describe("a job on the Mac (jobs.ts)", () => {
  const deps = (o: Partial<JobDeps> = {}): JobDeps & { shown: string[] } => { const shown: string[] = []; return { shown, doTask: async () => ({ ok: true, status: "done", text: "did it" }), look: async () => ({ pageText: "all good", url: "https://x" }), emit: (j) => void shown.push(j.status), aborted: () => false, resetAbort: () => {}, ...o }; };
  const plan = (b: any) => (b.tools[0].name === "job_plan" ? { steps: [{ do: "Open the page", done_when: "it is open" }] } : b.tools[0].name === "goal_check" ? { complete: true, missing: [], summary: "Done." } : { done: true, evidence: "yes", fix: "" });
  it("one job: the plan, the steps and the checks; done", async () => {
    h.answer = plan;
    const d = deps(), j = await startJob("open the page and then read it", d);
    await settle();
    expect([j.status, d.shown[0]]).toEqual(["done", "planning"]); // (the card is there before room is asked for)
    expect(opens()).toEqual([["mac_job", undefined]]);
    expect(ends()).toEqual(["done"]);
    expect(h.calls.length).toBeGreaterThan(2);
    expect(new Set(h.calls.map((c) => c.job))).toEqual(new Set([h.doors[0].id]));
  });
  it("Stop while room is asked for: stopped, nothing planned. Pressed twice: one job, one plan", async () => {
    h.answer = plan;
    const s = startJob("open the page and then read it", deps({ aborted: () => opens().length > 0 })); // (he presses it the moment room is asked for)
    expect((await s).status).toBe("stopped");
    await settle();
    expect([h.calls.length, ends()]).toEqual([0, ["stopped"]]);
    h.doors.length = 0;
    const d = deps(), two = await Promise.all([startJob("open the page and then read it", d), startJob("open the page and then read it", d)]);
    expect([two[0].id === two[1].id, two[0].status, opens().length]).toEqual([true, "done", 1]);
  });
  it("stuck by itself: failed, and given back in one line", async () => {
    h.answer = (b) => (b.tools[0].name === "step_check" ? { done: false, evidence: "nothing happened", fix: "" } : plan(b));
    const j = await startJob("open the page and then read it", deps());
    expect(j.status).toBe("stuck");
    expect(j.question).toMatch(/^I got stuck on: .*That didn't work out, so it didn't use any of your month\.$/);
    expect(ends()).toEqual(["failed"]);
  });
  it("Keep going on a mail that went out but couldn't be seen: he looks first, and never sends it blind again", async () => {
    let sees = false;
    h.answer = (b) => (b.tools[0].name === "job_plan" ? { steps: [{ do: "Send the email to Prof. Lee", done_when: "it is in Sent" }] } : b.tools[0].name === "step_check" && !sees ? { done: false, evidence: "Sent isn't on the screen", fix: "" } : plan(b));
    const told: boolean[] = [], d = deps({ doTask: async (t: string) => (told.push(/FIRST look/.test(t)), { ok: true, status: "done", text: "x" }) });
    const j = await startJob("write to Prof. Lee and then send the email", d, { approved: true });
    // (three tries, then a new plan with the same step in it, twice: only the very first try is made without looking)
    expect([j.status, told.length, told.filter((t) => !t).length, told[0]]).toEqual(["stuck", 9, 1, false]);
    // the check still can't see it: every try is told to look first
    expect((await resumeJob(j.id, d))!.status).toBe("stuck");
    expect(told.filter((t) => !t)).toHaveLength(1);
    const n = told.length;
    // now it can: it had happened, and nothing is done again
    sees = true;
    expect((await resumeJob(j.id, d))!.status).toBe("done");
    expect(told).toHaveLength(n);
  });
  it("a new plan after three tries: two mails to two people both go out, though the page still says that one was sent", async () => {
    const step = (who: string) => ({ do: `Send the email to ${who}`, done_when: `the mail to ${who} is sent`, proof: { kind: "page_has", value: "Message sent" } });
    let plans = 0, page = "";
    const sent: string[] = [];
    h.answer = (b) => (b.tools[0].name === "job_plan" ? { steps: ++plans === 1 ? [{ do: "Find the addresses", done_when: "they are there" }] : [step("Prof. Lee"), step("Prof. Kim")] } : b.tools[0].name === "step_check" ? { done: false, evidence: "not there", fix: "" } : plan(b));
    const d = deps({ look: async () => ({ pageText: page, url: "https://x" }), doTask: async (t: string) => { const who = /Send the email to (Prof\. \w+)/.exec(t)?.[1]; if (who) (sent.push(who), (page = "Message sent")); return { ok: true, status: "done", text: "x" }; } });
    const j = await startJob("write to both of them and then send the emails", d, { approved: true });
    expect([j.status, sent]).toEqual(["done", ["Prof. Lee", "Prof. Kim"]]);
  });
  it("no room: said on the card, nothing done; one that was stopped keeps its button", async () => {
    h.answer = plan;
    h.refuse = NO(7, "actions");
    let did = 0;
    const d = deps({ doTask: async () => (did++, { ok: true }) }), j = await startJob("open the page and then read it", d);
    expect([j.status, j.question, did, h.calls.length]).toEqual(["failed", `There isn't enough left ${month} for all of that.`, 0, 0]);
    h.refuse = null;
    let stop = false;
    const s = await startJob("open the page and then read it", deps({ aborted: () => stop, doTask: async () => ((stop = true), { ok: true }) }));
    expect(s.status).toBe("stopped");
    await settle();
    expect(ends()).toEqual(["stopped"]);
    h.refuse = NO();
    expect((await resumeJob(s.id, deps()))!.status).toBe("stuck");
  });
});

describe("a study set (kitipc.ts)", () => {
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  const study = (mode: string, n: number) => h.handlers.get("kit:study")!({ sender: { send: () => {} } }, "supply and demand", mode, n) as Promise<any>;
  it("a set and a practice test are big jobs, with how many; a few questions and a worked example are not", async () => {
    h.refuse = NO(6, "items");
    for (const [m, n] of [["cards", 10], ["test", 8], ["practice", 3], ["worked", 1], ["learn", 3]] as const) await study(m, n);
    expect(opens()).toEqual([["study_set", 10], ["practice_exam", 8]]);
    expect(await study("cards", 10)).toEqual({ ok: false, fits: 6, text: `There isn't enough left ${month} for all of that. There is room for 6 flashcards right now.` });
    expect(h.doors.every((d) => d.pages === 0)).toBe(true); // (words only)
    h.refuse = { text: `There isn't enough left ${month} for all of that. There is enough for 6 items, if you want that.`, fits: 6 };
    expect([(await study("cards", 10)).text, (await study("practice", 10)).text].map((t) => t.match(/for (\d+ \w+),/)[1])).toEqual(["6 flashcards", "6 questions"]); // (never "items")
  });
  it("made: done. Nothing came: failed", async () => {
    h.answer = () => ({ title: "S", subject: "x", say: "", items: Array.from({ length: 6 }, (_, i) => ({ kind: "card", skill: "s", prompt: `What is number ${i}?`, answer: `answer ${i}`, hint: "", steps: [], graph: null })) });
    expect((await study("cards", 6)).ok).toBe(true);
    h.answer = () => new Response("{}", { status: 500 });
    expect((await study("cards", 6)).ok).toBe(false);
    await settle();
    expect(ends()).toEqual(["done", "failed"]);
  });
});
