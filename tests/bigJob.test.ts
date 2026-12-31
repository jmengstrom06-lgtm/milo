// A big job, from the app's side: room is asked for before it starts, every call of it carries its id, and it is ended by how it went,
// also after a crash. With an older server or no internet it works as it always did. (docs/jobs-and-budgets.md)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GIVEN_TEXT, JOB_LIMIT_TEXT, JOBS, jobOf, jobText } from "./helpers/jobsServer";

type Sent = { route: string; body: any; job?: string; what?: string };
const h = vi.hoisted(() => ({ dir: "", who: "me" as string | null, sent: [] as Sent[], door: (_b: any): Response | Promise<Response> => new Response("", { status: 404 }), ai: (_s: any): Response | Promise<Response> => new Response("{}") }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, getVersion: () => "0", isPackaged: false, getAppPath: () => "/tmp" } }));
vi.mock("../src/main/account", () => ({
  userId: () => h.who, OFFLINE: "offline", noPassText: () => "sign in",
  backend: async (route: string, i: { body: string; what?: string; job?: string }) => {
    const s = { route, body: JSON.parse(i.body), what: i.what, ...(i.job ? { job: i.job } : {}) };
    h.sent.push(s);
    const res = await (route === "job" ? h.door(s.body) : h.ai(s));
    (await import("../src/main/monthLimit")).noteMonth(h.who, res.headers.get("x-milo-month"));
    return res;
  },
}));
const load = async () => ({ ...(await import("../src/main/bigJob")), ...(await import("../src/main/gateway")), ...(await import("../src/main/usage")), limits: await import("../src/main/monthLimit") });
const json = (d: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(d), { status, headers });
const month = { percent: 10, level: "ok", resets: "2027-02-01" }, head = (p = 10, l = "ok") => ({ "x-milo-month": `percent=${p}; level=${l}; resets=2027-02-01` });
const said = (text: string, usage = { input_tokens: 10, output_tokens: 10 }) => json({ content: [{ type: "text", text }], usage }, 200, head());
const calls = () => h.sent.filter((s) => s.route === "claude"), told = () => h.sent.filter((s) => s.route === "job").map((s) => s.body);
const onDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(h.dir, "open-jobs.json"), "utf8")) as { id: string; who: string; at: number; how: string }[]; } catch { return []; } };
/** A server that has room for everything. */
const yes = (b: any) => (b.op === "open" ? json({ ok: true, id: b.id, month }) : json({ ok: true, how: b.how, given: b.how === "failed" ? "all" : "none", ...(b.how === "failed" ? { text: GIVEN_TEXT.all } : {}), month }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("MILO_DEV", "");
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-job-"));
  Object.assign(h, { who: "me", sent: [], door: yes, ai: () => said("ok") });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await new Promise((r) => setTimeout(r, 5));
  fs.rmSync(h.dir, { recursive: true, force: true });
});
const ask = (m: Awaited<ReturnType<typeof load>>, words = "hi", what = "paper") => m.anthropic({ what, messages: [{ role: "user", content: words }] });

describe("one job", () => {
  it("room first, the id on every call it makes (side calls too), nothing after its end, and done is told", async () => {
    const m = await load();
    const r = await m.bigJob("paper", 5, async () => {
      await ask(m);
      await Promise.all([ask(m, "side 1"), new Promise((go) => setTimeout(go, 5)).then(() => ask(m, "side 2", "lookup"))]);
      setTimeout(() => void ask(m, "left running"), 30);
      return "paper";
    }, () => "done");
    expect(r).toMatchObject({ ok: true, value: "paper", note: "", free: false });
    await new Promise((go) => setTimeout(go, 60));
    await ask(m, "a chat after it", "chat");
    const [open, end] = told();
    expect(open).toEqual({ op: "open", id: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: "paper", size: 5 });
    expect(end).toEqual({ op: "end", id: open.id, how: "done" });
    expect(h.sent[0].route).toBe("job");
    expect(calls().map((c) => c.job)).toEqual([open.id, open.id, open.id, undefined, undefined]);
    expect(onDisk()).toEqual([]);
  });
  it("two at once and a chat beside them never mix", async () => {
    const m = await load(), one = (n: string) => m.bigJob("deck", 10, async () => { for (let i = 0; i < 3; i++) (await ask(m, n), await new Promise((go) => setTimeout(go, 1))); return 0; }, () => "done");
    await Promise.all([one("A"), one("B"), ask(m, "chat", "chat")]);
    const of = (n: string) => new Set(calls().filter((c) => c.body.messages[0].content === n).map((c) => c.job));
    expect([of("A").size, of("B").size]).toEqual([1, 1]);
    expect([...of("A")][0]).not.toBe([...of("B")][0]);
    expect([...of("chat")]).toEqual([undefined]);
  });
  it("a job inside a job counts once: a paper that makes slides is one", async () => {
    const m = await load();
    const r = await m.bigJob("paper", 5, async () => (await m.asJob("deck", 10, async () => (await ask(m), { ok: false, text: "no slides" }))), () => "done");
    expect(r).toMatchObject({ value: { text: "no slides" } });
    expect(told().map((b) => [b.op, b.kind ?? b.how])).toEqual([["open", "paper"], ["end", "done"]]);
    expect(calls()[0].job).toBe(told()[0].id);
  });
  it("no AI call at all: it was free", async () => {
    const m = await load();
    expect(await m.bigJob("reading", 40, async () => 1, () => "done")).toMatchObject({ free: true });
  });
});

describe("the start costs one short round trip, never more", () => {
  it("no answer within a second: he begins, the calls carry the id, and the late yes is ended", async () => {
    vi.useFakeTimers();
    const m = await load();
    let go = (_: Response) => {};
    h.door = (b) => (b.op === "open" ? new Promise<Response>((r) => (go = r)) : yes(b));
    let begun = 0;
    const from = Date.now(), done = m.bigJob("homework", 12, async () => { begun = Date.now() - from; await ask(m); go(json({ ok: true, month })); await vi.advanceTimersByTimeAsync(1); await ask(m); return 0; }, () => "done");
    await vi.advanceTimersByTimeAsync(m.OPEN_MS);
    await done;
    await vi.advanceTimersByTimeAsync(10);
    expect(begun).toBe(1000);
    expect(calls().map((c) => c.job)).toEqual([told()[0].id, told()[0].id]);
    expect(told().at(-1)).toMatchObject({ op: "end", how: "done" });
  });
  it("a no that comes late stops nothing: he goes on with ordinary calls, and there is nothing to end", async () => {
    vi.useFakeTimers();
    const m = await load();
    let go = (_: Response) => {};
    h.door = () => new Promise<Response>((r) => (go = r));
    const done = m.bigJob("homework", 12, async () => { go(json({ ok: false, why: "room", text: "x", month })); await vi.advanceTimersByTimeAsync(1); await ask(m); return "answers"; }, () => "done");
    await vi.advanceTimersByTimeAsync(m.OPEN_MS);
    expect(await done).toMatchObject({ ok: true, value: "answers" });
    await vi.advanceTimersByTimeAsync(10);
    expect(calls()[0].job).toBeUndefined();
    expect(told()).toHaveLength(1);
    expect(onDisk()).toEqual([]);
  });
  it("over before the server answered: ended all the same, once it does", async () => {
    vi.useFakeTimers();
    const m = await load();
    let go = (_: Response) => {};
    h.door = (b) => (b.op === "open" ? new Promise<Response>((r) => (go = r)) : yes(b));
    const done = m.bigJob("deck", 5, async () => 0, () => "done");
    await vi.advanceTimersByTimeAsync(m.OPEN_MS);
    await done;
    expect(told()).toHaveLength(1);
    go(json({ ok: true, month }));
    await vi.advanceTimersByTimeAsync(5);
    expect(told()[1]).toMatchObject({ op: "end", id: told()[0].id });
  });
});

describe("the door for jobs doesn't work", () => {
  it.each([["an older server", () => new Response("", { status: 404 }), 1], ["a server in trouble", () => json({ error: "limit_check_failed" }, 500), 2], ["no internet", () => Promise.reject(new TypeError("fetch failed")), 2]])("%s: the job is done as before", async (_n, door, asked) => {
    h.door = door as () => Response;
    const m = await load();
    const r = await m.asJob("paper", 5, async () => (await ask(m), { ok: true, text: "done" }));
    expect(r).toEqual({ ok: true, text: "done" });
    await new Promise((go) => setTimeout(go, 5));
    expect(calls()).toHaveLength(1);
    expect(told()).toHaveLength(asked);
    // (a 404 knows no jobs. Else nobody knows if it is open: it stays written down, and is ended at the next start)
    expect(onDisk().map((k) => k.how)).toEqual(asked === 1 ? [] : ["done"]);
    if (asked === 1) expect(calls()[0].job).toBeUndefined();
  });
});

it("pages go along when they are known, 0 too; not known, nothing is said", async () => {
  const m = await load();
  for (const p of [20, 0, undefined, NaN]) { const o = await m.openJob("homework", 1, p); if (o.ok) await o.job.end("done"); }
  expect(told().filter((b) => b.op === "open").map((b) => ["pages" in b, b.pages])).toEqual([[true, 20], [true, 0], [false, undefined], [false, undefined]]);
});
it("the account is being deleted: he says so in the server's words, with a job (which ends, and asks for nothing more) and without", async () => {
  const text = "This account is being deleted, so I'm not starting anything new. If it's still here in two minutes, ask me again.";
  h.ai = () => json({ error: "closing", text }, 403);
  const m = await load();
  expect(await m.limitText(await ask(m))).toBe(text);
  const r = await m.asJob("paper", 5, async () => (await ask(m), { ok: false, text: (await m.limitText(await ask(m)))! }));
  expect(r).toMatchObject({ ok: false, text: expect.stringContaining(text) });
  expect(calls()).toHaveLength(2); // (one without, one of the job)
  h.door = () => json({ ok: false, why: "closing", text, resets: month.resets, month });
  expect(await m.asJob("paper", 5, async () => ({ ok: true }))).toEqual({ ok: false, text });
});

describe("no room", () => {
  it("nothing is asked of the AI, and the server's line says what fits", async () => {
    const m = await load(), j = jobOf("homework", 15)!;
    h.door = () => json({ ok: false, why: "room", text: jobText("room", month as never, j, 5), fits: 5, unit: "problems", resets: month.resets, month });
    let ran = false;
    const r = await m.asJob("homework", 15, async () => ((ran = true), { ok: true }));
    expect(ran).toBe(false);
    expect(calls()).toEqual([]);
    expect(r).toEqual({ ok: false, fits: 5, text: "There isn't enough left of this month's AI for all of that. There is enough for the first 5 problems, if you want that. It starts again February 1." });
    expect(onDisk()).toEqual([]);
  });
  it("a line that doesn't say it gets it added, in words for that kind", async () => {
    const m = await load(), text = "Not enough left.";
    expect(m.refusedText("deck", { why: "room", text, fits: 6 })).toBe("Not enough left. There is room for 6 slides right now.");
    expect(m.refusedText("paper", { why: "room", text, fits: 2 })).toBe("Not enough left. There is room for a 2 page paper right now.");
    expect(m.refusedText("mac_job", { why: "room", text, fits: 7 })).toBe(text);
    expect(m.refusedText("homework", { why: "room", text: "x There is enough for the first problem, if you want that.", fits: 1 })).not.toMatch(/right now/);
  });
});

describe("how it ended", () => {
  it("failed: given back, and said in one line", async () => {
    const m = await load();
    expect(await m.asJob("deck", 10, async () => (await ask(m), { ok: false, text: "The slides came back empty" }))).toEqual({ ok: false, text: "The slides came back empty. That didn't work out, so it didn't use any of your month." });
    expect(told().at(-1)).toMatchObject({ how: "failed" });
  });
  it("not all he hoped for, but the student has it; or he only asks something back: done", async () => {
    const m = await load();
    for (const x of [{ useful: true }, { cant: true }]) {
      expect(await m.asJob("paper", 5, async () => (await ask(m), { ok: false, text: "It's a bit short.", ...x }))).toMatchObject({ text: "It's a bit short." });
      await new Promise((go) => setTimeout(go, 5));
      expect(told().at(-1)).toMatchObject({ op: "end", how: "done" });
    }
  });
  it("the student pressed Stop: stopped, and nothing is said about the month", async () => {
    const m = await load();
    expect(await m.asJob("deck", 10, async () => (await ask(m), { ok: false, text: "Okay, I stopped." }), () => true)).toEqual({ ok: false, text: "Okay, I stopped." });
    expect(told().at(-1)).toMatchObject({ how: "stopped" });
  });
  it("it broke: failed, and the error goes on", async () => {
    const m = await load();
    await expect(m.bigJob("paper", 5, async () => { throw new Error("boom"); }, () => "done")).rejects.toThrow("boom");
    await new Promise((go) => setTimeout(go, 5));
    expect(told().at(-1)).toMatchObject({ how: "failed" });
  });
  it("its ceiling: the server is not asked again, and it ends as failed", async () => {
    const m = await load();
    h.ai = () => (calls().length < 2 ? said("part 1") : json({ error: "job_limit", text: JOB_LIMIT_TEXT }, 429, head()));
    const r = await m.asJob("paper", 5, async () => {
      await ask(m);
      const no = await ask(m);
      for (let i = 0; i < 3; i++) await ask(m, `again ${i}`);
      return { ok: true, text: (await m.limitText(no))! };
    });
    expect(r.text).toBe(JOB_LIMIT_TEXT);
    expect(calls()).toHaveLength(2);
    expect(told().at(-1)).toMatchObject({ how: "failed" });
    expect((await import("../src/main/limitWords")).outOfAI(JOB_LIMIT_TEXT)).toBe(true); // (a long job that keeps what it has stops there)
    expect((await ask(m, "a chat after it", "chat")).ok === false).toBe(true); // (this fake says no to everything now, and it was asked)
    expect(calls()).toHaveLength(3);
  });
  it("a month that is used up holds back ordinary calls, never a job that has its room", async () => {
    const m = await load();
    h.ai = (s) => (s.job ? json({ content: [] }, 200, head(100, "paused")) : json({ error: "month_limit", text: "You've used all of this month's AI.", resets: "2027-02-01" }, 429, head(100, "paused")));
    expect((await ask(m)).status).toBe(429);
    const n = calls().length;
    expect((await ask(m, "other words")).status).toBe(429);
    expect(calls()).toHaveLength(n); // (not even sent)
    await m.bigJob("paper", 5, async () => expect((await ask(m)).status).toBe(200), () => "done");
  });
  it("a failure waits a moment for the server's word, and no longer", async () => {
    vi.useFakeTimers();
    const m = await load();
    h.door = (b) => (b.op === "open" ? yes(b) : new Promise(() => {}));
    let r: unknown;
    void m.asJob("deck", 10, async () => (await ask(m), { ok: false, text: "No." })).then((x) => (r = x));
    await vi.advanceTimersByTimeAsync(m.END_MS - 100);
    expect(r).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(r).toEqual({ ok: false, text: "No." });
  });
});

describe("a crash", () => {
  it("what was open is ended at the next start, as failed; another student's is left alone; an old one is forgotten", async () => {
    fs.writeFileSync(path.join(h.dir, "open-jobs.json"), JSON.stringify([
      { id: "a", who: "me", at: Date.now() - 3600e3, how: "failed" }, { id: "b", who: "other", at: Date.now(), how: "failed" }, { id: "c", who: "me", at: Date.now() - 25 * 3600e3, how: "failed" }, { id: "d", who: "me", at: Date.now(), how: "done" },
    ]));
    const m = await load();
    await m.sweep();
    expect(told()).toEqual([{ op: "end", id: "a", how: "failed" }, { op: "end", id: "d", how: "done" }]);
    expect(onDisk().map((k) => k.id)).toEqual(["b"]);
  });
  it("no internet at the start: kept for later. While it runs it is on the disk as failed; quitting makes it stopped", async () => {
    const m = await load();
    let mid: string[] = [];
    await m.bigJob("paper", 5, async () => { mid.push(onDisk()[0].how); m.quitJobs(); mid.push(onDisk()[0].how); await m.sweep(); return 0; }, () => "done");
    expect(mid).toEqual(["failed", "stopped"]);
    expect(told().filter((b) => b.op === "end")).toHaveLength(1); // (one that runs is never swept away)
    fs.writeFileSync(path.join(h.dir, "open-jobs.json"), JSON.stringify([{ id: "a", who: "me", at: Date.now(), how: "failed" }]));
    h.door = () => Promise.reject(new TypeError("fetch failed"));
    await m.sweep();
    expect(onDisk()).toHaveLength(1);
  });
});

describe("the iPhone, which can't carry a job through its waits", () => {
  it("a call belongs to the one job of its kind, a chat never does; while two of a kind run, their calls are ordinary ones", async () => {
    const m = await load();
    m.jobsByLabel();
    // (as there: nothing is carried)
    const { AsyncLocalStorage } = await import("node:async_hooks"), run = vi.spyOn(AsyncLocalStorage.prototype, "run").mockImplementation((_s: unknown, f: any) => f());
    try {
      const o = await m.openJob("deck", 10);
      if (!o.ok) throw new Error();
      await o.job.in(() => ask(m, "slides", "make"));
      const two = await m.openJob("paper", 5);
      if (!two.ok) throw new Error();
      await ask(m, "chat", "chat");
      await ask(m, "whose is it", "make");
      await two.job.end("done");
      await two.job.end("done");
      await ask(m, "slides again", "make");
      await o.job.end("done");
      await ask(m, "after", "make");
      expect(told().filter((b) => b.op === "open")).toHaveLength(1);
      expect(calls().map((c) => !!c.job)).toEqual([true, false, false, true, false]);
    } finally {
      run.mockRestore();
    }
  });
});

// ---------- the daily limit on this Mac (Jake, Dec 31: gone) ----------
describe("a project day", () => {
  // about 9 cents a call on the strong model
  const DEAR = { input_tokens: 5000, output_tokens: 8000 };
  const day = async (m: Awaited<ReturnType<typeof load>>, n: number) => {
    const models: string[] = [];
    h.ai = (s) => (models.push(s.body.model), json({ content: [{ type: "text", text: "ok" }], usage: DEAR }, 200, counted ? head(20) : {}));
    const got: number[] = [];
    for (let i = 0; i < n; i++) (got.push((await m.anthropic({ what: "paper", tools: [{ name: "x" }], messages: [{ role: "user", content: `part ${i}` }] })).status), await new Promise((go) => setTimeout(go, 1)));
    return { models, got };
  };
  let counted = true;
  it("of more than $1.50 on Pro runs to its end, every call on the strong model", async () => {
    counted = true;
    const m = await load();
    let r = { models: [] as string[], got: [] as number[] };
    await m.bigJob("long_paper", 20, async () => { r = await day(m, 25); return 0; }, () => "done");
    expect(m.spentToday()).toBeGreaterThan(2);
    expect(new Set(r.got)).toEqual(new Set([200]));
    expect(new Set(r.models)).toEqual(new Set([m.models.smart()]));
    expect(m.budget()).toBe("ok");
    // and a new one on that same day, and an ordinary call
    expect((await day(m, 2)).models).toEqual([m.models.smart(), m.models.smart()]);
  });
  it("also on the 1st, before the new month's first answer: the server still counts", async () => {
    counted = true;
    const m = await load();
    await day(m, 20);
    m.limits.noteMonth("me", "percent=99; level=small; resets=2026-12-01"); // (what it said last was about a month that is over)
    expect(m.limits.monthNow("me")).toBeNull();
    expect(m.budget()).toBe("ok");
  });
  it("a guest whose month the server counts: the server's limit, no second one here", async () => {
    counted = true;
    h.who = "guest-1";
    const m = await load();
    expect(new Set((await day(m, 20)).models)).toEqual(new Set([m.models.smart()]));
  });
  it("an older server counts nothing: today's limit stands, as before", async () => {
    counted = false;
    const m = await load(), r = await day(m, 25);
    expect(r.models).toContain(m.models.fast());
    expect(m.budget()).not.toBe("ok");
  });
});

describe("work made before anyone asked", () => {
  it("only below 75% of the month, and a few pieces a day; asked for, it is always made", async () => {
    const m = await load();
    m.limits.noteMonth("me", "percent=74; level=ok; resets=2099-01-01");
    for (let i = 0; i < m.AHEAD_A_DAY; i++) (expect(m.roomAhead()).toBe(true), m.workedAhead(0));
    expect(m.roomAhead()).toBe(false);
    expect(m.budget()).toBe("ok");
    vi.useFakeTimers({ now: Date.now() + 24 * 3600e3, toFake: ["Date"] });
    expect(m.roomAhead()).toBe(true);
    m.limits.noteMonth("me", "percent=75; level=warn; resets=2099-01-01");
    expect(m.roomAhead()).toBe(false);
  });
  it("and about 10% of the month on every plan, also the small one: 6 a day would eat it", async () => {
    // what is there in a month, and what a usual study set and a dear one cost (backend/milo/spendCore.ts)
    const { jobOf: of, leftOf } = await import("../backend/milo/spendCore"), set = of("study_set")!.usual;
    for (const [i, all] of [3e6, 9e6, 17e6].entries()) {
      vi.resetModules();
      h.who = `student-${i}`;
      const m = await load();
      m.limits.noteUsage(h.who, { percent: 0, level: "ok", resets: "2099-01-01" }, leftOf(all));
      let made = 0;
      vi.useFakeTimers({ now: new Date("2027-03-02T12:00:00Z"), toFake: ["Date"] });
      for (let day = 2; day < 30; day++) {
        vi.setSystemTime(new Date(`2027-03-${String(day).padStart(2, "0")}T12:00:00Z`));
        for (let k = 0; k < 10 && m.roomAhead(1); k++) (m.workedAhead(1), made++);
      }
      expect(made, String(all)).toBeGreaterThan(0);
      expect((made * set) / all, String(all)).toBeLessThanOrEqual(0.105);
      vi.setSystemTime(new Date("2027-04-02T12:00:00Z")); // (a new month)
      expect(m.roomAhead(1)).toBe(true);
      vi.useRealTimers();
    }
    // the plan isn't known yet: as on the smallest
    h.who = "new";
    vi.resetModules();
    const m = await load();
    m.limits.noteMonth("new", "percent=0; level=ok; resets=2099-01-01");
    m.workedAhead(1);
    expect(m.roomAhead(1)).toBe(false);
  });
  it("an older server: today's soft limit decides, as before", async () => expect((await load()).roomAhead()).toBe(true));
});

it("the app and the contract know the same kinds", async () => {
  const { JOB_KINDS } = await import("../src/main/monthWords");
  expect([...JOB_KINDS].sort()).toEqual(Object.keys(JOBS).sort());
});
