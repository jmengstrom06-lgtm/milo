// Big jobs END TO END: the app's own code (main.ts, homework, paper, research, a Mac job, bigJob.ts, gateway.ts, account.ts) against the
// server's own code (backend/milo/index.ts) on the real rules (a throwaway Postgres). Stand-ins: the AI, the screen, D2L, Google Docs, and
// the network between them (fetch goes straight to the server's handler). Nothing leaves this computer. Skipped where there is no Postgres.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as reportCore from "../backend/milo/reportCore";
import * as roomBoard from "../backend/milo/roomBoard";
import * as roomMilo from "../backend/milo/roomMilo";
import * as spendCore from "../backend/milo/spendCore";
import { homeworkDocx } from "../evals/wholeHomework";
import { pgBin } from "./helpers/roomsPg";
import { id, startSpend } from "./helpers/spendPg";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, any>(), listeners: new Map<string, any[]>(), ticks: [] as (() => unknown)[], url: "", files: {} as Record<string, Buffer>, docs: [] as unknown[], told: [] as [string, any][], google: true, signedOut: false }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-e2e-"));

const BOX = { x: 0, y: 30, width: 800, height: 570 };
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron"), noop = stub.default;
  const image = (w: number, hh: number): any => ({
    isEmpty: () => false, getSize: () => ({ width: w, height: hh }), resize: (o: any) => image(o.width, o.height ?? Math.round((hh * o.width) / w)), crop: (r: any) => image(r.width, r.height),
    toBitmap: () => Buffer.alloc(w * hh * 4, 255), toJPEG: () => Buffer.from("jpeg"), toPNG: () => Buffer.from("png"),
  });
  const display = () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea: { x: 0, y: 24, width: 800, height: 576 }, scaleFactor: 1, size: { width: 800, height: 600 } });
  return {
    ...stub,
    app: new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => h.dir : k === "isPackaged" ? false : noop) }),
    nativeImage: { createFromBuffer: () => image(1100, 700), createFromBitmap: (_b: Buffer, o: any) => image(o.width, o.height) },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ x: 795, y: 595 }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(800, 600) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  };
});
vi.mock("../src/main/hands", async (orig) => ({ ...(await orig<object>()), scrollAt: async () => true, pressKeys: async () => {}, click: async () => {}, typeText: async () => {}, frontApp: async () => "Google Chrome" }));
vi.mock("../src/main/focus", async (orig) => ({
  ...(await orig<object>()),
  frontWindow: async () => ({ app: "Google Chrome", title: "t", frame: { x: 0, y: 30, w: 800, h: 570 } }),
  activeTab: async () => ({ url: h.url, title: "" }),
  windowsOnScreen: async () => [{ id: 1, app: "Google Chrome", title: "t", box: { ...BOX } }],
}));
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/d2l", async (orig) => ({
  ...(await orig<object>()),
  fileBase64: async (_p: string, url: string) => h.files[decodeURIComponent(new URL(url).pathname)]?.toString("base64") ?? null,
  contentTopics: async () => [],
  courses: async () => [],
  d2lOptional: async (_o: string, p: string) => (/content\/topics\/9$/.test(p) ? { Title: "Homework", Url: "/content/enforced/1-X/Homework.docx" } : null),
}));
vi.mock("../src/main/google", async (orig) => ({
  ...(await orig<object>()),
  googleStatus: () => ({ connected: h.google, email: "" }),
  docsNew: async () => {
    if (h.signedOut) throw new ((await orig<any>()).GoogleNotConnected)();
    return { id: "doc", url: "https://docs.google.com/document/d/doc" };
  },
  docsBatch: async (_id: string, r: unknown[]) => void h.docs.push(...r),
}));

const TAB = "https://tcu.brightspace.com/d2l/le/lessons/7/topics/9", FILE = "/d2l/api/le/1.100/7/content/topics/9/file";
const tick = (ms = 20) => new Promise((go) => setTimeout(go, ms));
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
type Body = { model: string; system: unknown; stream?: boolean; max_tokens: number; messages: { content: any }[]; tools?: { name: string }[] };
type Reply = { tool?: string; input?: unknown; text?: string; more?: unknown[]; usage?: object } | Response;
const lastWords = (b: Body) => { const c = b.messages.at(-1)!.content; return typeof c === "string" ? c : String(c.at(-1).text); };

describe.runIf(!!pgBin())("big jobs, the app's code on the server's code", () => {
  let pg: ReturnType<typeof startSpend>, handler: (r: Request) => Promise<Response>;
  let after: Promise<unknown>[], net: (route: string, body: any) => void | Promise<void>, ai: (b: Body) => Reply | Promise<Reply>, tokens: number, lag = 0; // (lag: how long the server takes to write down what a call cost)
  type Call = { route: string; body: any; job: string | null; who: string; status: number; in: boolean; answer: any };
  let sent: Call[];
  const questions = Array.from({ length: 8 }, (_, i) => ({ section: "", problem: String(i + 1), part: "", extra: "", asks: `q ${i + 1}`, files: [] as string[] }));
  /** The AI, when all goes well. */
  const good = (b: Body): Reply => {
    const t = b.tools?.map((x) => x.name) ?? [], said = lastWords(b);
    if (t.includes("homework")) return /^Give the LIST/.test(said) ? { tool: "homework", input: { questions } } : { tool: "homework", input: { answers: [...said.matchAll(/^id (\d+): /gm)].map((m) => ({ id: Number(m[1]), calc: [], work: "w", answer: "42", missing: "" })) } };
    if (t.includes("pick")) return { tool: "pick", input: { why: "", ids: [1, 2, 3], ask: "" } };
    if (t.includes("worksheet")) return { tool: "worksheet", input: { more_below: false, questions: [1, 2, 3].map((n) => ({ label: String(n), box: { x: 20, y: 100 * n, width: 300, height: 30 }, work: "w", answer: "42", input: { kind: "type", x: 40, y: 100 * n + 20 } })) } };
    if (t.includes("paper_plan")) return { tool: "paper_plan", input: { title: "Causes", thesis: "T", searches: ["a"], sections: ["Intro", "Body", "End"].map((x) => ({ heading: x, goal: "g", words: 300 })) } };
    if (t.includes("paper_sources")) return { tool: "paper_sources", input: { sources: [{ title: "A book", author: "Ann Lee", url: "https://lib.example/a", notes: "a fact" }] } };
    if (t.includes("research_plan")) return { tool: "research_plan", input: { title: "Report", questions: [{ ask: "x", search: "x" }] } };
    if (t.includes("report_sources")) return { tool: "report_sources", input: { sources: [{ title: "A page", url: "https://lib.example/b", notes: "a fact" }] }, more: [{ type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url: "https://lib.example/b", title: "A page" }] }] };
    if (t.includes("report")) return { tool: "report", input: { title: "Report", answer: "Yes [1].", report: `### One\n${words(80)} [1].` } };
    if (t.includes("job_plan")) return { tool: "job_plan", input: { steps: [{ do: "Open the page", done_when: "it is open" }] } };
    if (t.includes("step_check")) return { tool: "step_check", input: { done: true, evidence: "yes", fix: "" } };
    if (t.includes("goal_check")) return { tool: "goal_check", input: { complete: true, missing: [], summary: "Done." } };
    return { text: words(200) };
  };
  /** The AI service, over the network: what the server gets back. */
  const service = async (url: string, i: { body: string }) => {
    if (url.endsWith("/count_tokens")) return Response.json({ input_tokens: tokens });
    const b = JSON.parse(i.body) as Body, r = await ai(b);
    if (r instanceof Response) return r;
    return Response.json({ content: [...(r.more ?? []), ...(r.tool ? [{ type: "tool_use", id: "t", name: r.tool, input: r.input }] : [{ type: "text", text: r.text ?? "ok" }])], stop_reason: r.tool ? "tool_use" : "end_turn", usage: r.usage ?? { input_tokens: 2000, output_tokens: 500 } });
  };

  const signIn = (n: string) => fs.writeFileSync(path.join(h.dir, "account-test.json"), JSON.stringify({ access_token: `token-${n}`, refresh_token: `r-${n}`, expires_at: Date.now() / 1000 + 3600, email: `${n}@x.edu`, user_id: id(n) }));
  const onDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(h.dir, "open-jobs.json"), "utf8")) as { id: string; who: string; how: string }[]; } catch { return []; } };
  const jobs = async (n = "a") => JSON.parse(await pg.sql(`select coalesce(json_agg(json_build_object('id', j.id, 'kind', j.kind, 'size', j.size, 'status', j.status, 'calls', (select count(*) from public.spend_calls c where c.job = j.id and c.user_id = j.user_id), 'cost', (select coalesce(sum(cost_micros), 0) from public.spend_calls c where c.job = j.id), 'back', (select coalesce(sum(back_own + back_fund), 0) from public.spend_calls c where c.job = j.id)) order by j.opened_at), '[]') from public.spend_jobs j where j.user_id = '${id(n)}'`)) as { id: string; kind: string; size: number; status: string; calls: number; cost: number; back: number }[];
  const settled = async (n = "a") => { for (let k = 0; k < 3; k++) (await Promise.all(after), await tick(10)); return (await pg.month(n))[0] ?? { spent: 0, held: 0 }; };
  const spent = (micros: number, n = "a") => pg.sql(`insert into public.spend_months (user_id, month, spent_micros, held_micros) values ('${id(n)}', date_trunc('month', now() at time zone 'America/Chicago')::date, ${micros}, 0) on conflict (user_id, month) do update set spent_micros = ${micros}`);
  const plan = (p: string) => pg.sql(`update public.profiles set plan = '${p}'`);
  const calls = () => sent.filter((s) => s.route === "claude"), doors = () => sent.filter((s) => s.route === "job").map((s) => s.body);
  /** Everything has been said to the server and written down there. */
  const quiet = async (n: number, op = "end") => { await vi.waitFor(() => expect(sent.filter((s) => s.route === "job" && s.body.op === op && s.status)).toHaveLength(n), { timeout: 15_000 }); await settled(); };

  beforeAll(() => {
    pg = startSpend("jobs");
    const js = transformSync(fs.readFileSync(new URL("../backend/milo/index.ts", import.meta.url), "utf8").replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
    const env: Record<string, string> = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", ANTHROPIC_API_KEY: "test" }, eq = { eq: () => eq, then: (ok: (r: unknown) => unknown) => ok({ data: [] }) };
    const createClient = () => ({
      rpc: async (name: string, a: Record<string, unknown>) => (name === "spend_settle" && lag ? tick(lag) : Promise.resolve()).then(() => pg.rpc(name, a)).then((data) => ({ data, error: null }), (e: Error) => ({ data: null, error: { message: e.message } })),
      from: () => ({ select: () => eq }),
      auth: { getUser: async (t: string) => (/^token-[abc]$/.test(t) ? { data: { user: { id: id(t.slice(-1)), email: `${t.slice(-1)}@x.edu`, is_anonymous: false } }, error: null } : { data: null, error: { message: "bad" } }) },
    });
    const libs = { ...reportCore, ...roomBoard, ...roomMilo, ...spendCore };
    new Function("Deno", "createClient", "fetch", "console", "EdgeRuntime", ...Object.keys(libs), js)({ env: { get: (k: string) => env[k] }, serve: (f: typeof handler) => void (handler = f) }, createClient, service, { error: () => {} }, { waitUntil: (p: Promise<unknown>) => void after.push(p) }, ...Object.values(libs));
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubGlobal("fetch", async (u: string | URL, i: RequestInit = {}) => {
      const url = String(u), route = url.match(/\/functions\/v1\/milo\/([\w-]+)$/)?.[1];
      if (!route) {
        if (/^https:\/\/lib\.example\//.test(url)) return new Response(`<html><body><p>${words(400)}</p></body></html>`, { headers: { "content-type": "text/html" } });
        if (/auth\/v1\/token/.test(url)) return new Response("{}", { status: 500 });
        throw new TypeError("fetch failed");
      }
      const head = new Headers(i.headers), body = JSON.parse(String(i.body)), s: Call = { route, body, job: head.get("x-milo-job"), who: head.get("authorization")!.slice(-1), status: 0, in: false, answer: null };
      sent.push(s);
      await net(route, body); // (throws: no connection)
      // (as a real fetch: gone the moment the app stops waiting, while the server goes on)
      const gone = new Promise<never>((_, no) => i.signal?.addEventListener("abort", () => no(i.signal!.reason)));
      const res = await Promise.race([handler(new Request(url, { method: "POST", headers: head, body: String(i.body), signal: i.signal })), gone]);
      if (route === "job") s.answer = await res.clone().json();
      [s.in, s.status] = [res.headers.get("x-milo-job") === "in", res.status];
      return res;
    });
  }, 60_000);
  afterAll(() => { pg?.stop(); vi.unstubAllGlobals(); fs.rmSync(h.dir, { recursive: true, force: true }); });
  beforeEach(async () => {
    [sent, after, net, ai, tokens, lag] = [[], [], () => {}, good, 5000, 0];
    Object.assign(h, { url: "", files: {}, docs: [], told: [], google: true, signedOut: false });
    await pg.clear();
    fs.rmSync(path.join(h.dir, "open-jobs.json"), { force: true });
    fs.rmSync(path.join(h.dir, "month.json"), { force: true });
    signIn("a");
  });

  // ---- the app: main.ts itself, started once ----
  const app = async () => {
    if (!h.handlers.has("milo:sweep-plan")) {
      vi.useFakeTimers();
      const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((f: () => unknown, ms: number) => (ms === 3000 && h.ticks.push(f), { ref() {}, unref() {} })) as never);
      await import("../src/main/main");
      spy.mockRestore();
      vi.useRealTimers();
    }
    fire("milo:sweep-drop");
    const m = { ...(await import("../src/main/homeworkAsk")), ...(await import("../src/main/account")), ...(await import("../src/main/bigJob")), ...(await import("../src/main/gateway")) };
    m.forgetList();
    for (const t of h.ticks) await t();
    return m;
  };
  const sender = { send: (c: string, x: unknown) => void h.told.push([c, x]) };
  const call = (c: string, ...a: unknown[]) => h.handlers.get(c)!({ sender }, ...a);
  const fire = (c: string, ...a: unknown[]) => (h.listeners.get(c) ?? []).forEach((f) => f({}, ...a));
  let runs = 0;
  const openFile = () => { h.url = TAB; h.files[FILE] = homeworkDocx(); };
  const whole = (said = "do it") => call("milo:sweep-plan", [], said, "Jake", { run: `e2e ${++runs}`, show: true, whole: "file" });
  const page = (said = "do it") => call("milo:sweep-plan", [], said, "Jake", { run: `e2e ${++runs}`, show: false, whole: true });
  const read = (g: number) => call("milo:sweep-read", g, "do it", "Jake");

  describe("a whole homework", () => {
    it("room for exactly these questions, every answer in the job, done, charged once, nothing kept", async () => {
      await app();
      openFile();
      const r = await whole();
      expect(r.whole.groups.length).toBeGreaterThan(1);
      const got = await Promise.all(r.whole.groups.map((_: unknown, g: number) => read(g)));
      expect(got.flatMap((x: any) => x.answers)).toHaveLength(8);
      await quiet(1);
      const [j] = await jobs();
      expect(j).toMatchObject({ kind: "homework", size: 8, status: "done", calls: got.length, back: 0 });
      expect(calls().map((c) => [c.job, c.in])).toEqual([[null, false], ...got.map(() => [j.id, true])]); // (the list is what says how big it is)
      expect((await settled()).held).toBe(0);
      expect(onDisk()).toEqual([]);
    }, 60_000);

    it("asked again when the AI has forgotten the pages: the first group goes alone. Right after the list: all at once", async () => {
      await app();
      openFile();
      expect((await whole()).whole.cold).toBeUndefined();
      vi.useFakeTimers({ now: Date.now() + 6 * 60_000, toFake: ["Date"] });
      try {
        const r = await whole();
        expect([r.whole.cold, calls().length]).toEqual([true, 1]);
        await read(0);
        expect((await whole()).whole.cold).toBeUndefined();
      } finally {
        vi.useRealTimers();
        fire("milo:sweep-drop");
        await quiet(3);
      }
    }, 60_000);

    it("not one answer: failed, given back whole, and he says so with the last group", async () => {
      await app();
      openFile();
      const r = await whole();
      ai = (b) => (b.tools?.[0].name === "homework" ? { tool: "homework", input: { answers: [] } } : good(b));
      const before = (await settled()).spent, got = [];
      for (let g = 0; g < r.whole.groups.length; g++) got.push(await read(g));
      expect(got.at(-1).back).toBe(spendCore.GIVEN_TEXT.all);
      expect(got.slice(0, -1).every((x) => !x.back)).toBe(true);
      const [j] = await jobs();
      expect(j.status).toBe("failed");
      expect(j.back).toBe(j.cost);
      expect(j.cost).toBeGreaterThan(0);
      expect((await settled()).spent).toBe(before);
    }, 60_000);

    it("no room: nothing is answered, what fits is said in his problems, and asking for that starts", async () => {
      await app();
      openFile();
      await plan("go");
      const roomOf = (n: number) => spendCore.jobOf("homework", n, 6)!.room; // (the 6 pictures in the file go along with every call)
      await spent(3_000_000 - roomOf(8) + 60_000);
      const no = await whole();
      expect(no).toMatchObject({ ok: false, ask: true });
      expect(no.fits).toBeGreaterThan(2);
      expect(no.text).toMatch(new RegExp(`There is enough for the first ${no.fits} problems, if you want that\\. It starts again`));
      expect(await jobs()).toEqual([]);
      const yes = await whole("do the first 3 problems");
      expect(yes.whole.lines).toHaveLength(3);
      expect((await read(0)).answers).toHaveLength(3);
      await quiet(1);
      expect(await jobs()).toMatchObject([{ size: 3, status: "done" }]);
      expect(doors()[0]).toMatchObject({ size: 8, pages: 6 });
      expect(doors().find((d) => d.size === 3)).toMatchObject({ pages: 6 }); // (also when only some of it is asked for)
    }, 60_000);

    it("Stop with an answer on its way: stopped, nothing given back, its late answer still counts in the job", async () => {
      await app();
      openFile();
      const r = await whole();
      let go = () => {};
      ai = async (b) => (await new Promise<void>((ok) => (go = ok)), good(b));
      const one = read(0);
      await vi.waitFor(async () => expect(await pg.sql("select count(*) from public.spend_calls where status = 'held'")).toBe("1"), { timeout: 10_000 });
      fire("milo:sweep-drop");
      expect(await one).toMatchObject({ ok: false });
      await vi.waitFor(async () => expect((await jobs())[0].status).toBe("stopped"), { timeout: 10_000 });
      go(); // (the server lets a whole answer finish, and counts it)
      await tick(50);
      const m = await settled();
      const [j] = await jobs();
      expect([j.status, j.back, m.held]).toEqual(["stopped", 0, 0]);
      expect(j.cost).toBeGreaterThan(0);
      expect(r.whole.groups.length).toBeGreaterThan(1);
    }, 60_000);

    // ---- a page he fills in, screen by screen ----
    /** The page: these questions on this screen, and more of it further down. */
    const shows = (labels: (string | number)[], more = false) => void (ai = (b) => (b.tools?.[0].name === "worksheet" ? { tool: "worksheet", input: { more_below: more, questions: labels.map((l, i) => ({ label: String(l), box: { x: 20, y: 100 * (i + 1), width: 300, height: 30 }, work: "w", answer: "42", input: { kind: "type", x: 40, y: 100 * (i + 1) + 20 } })) } } : good(b)));
    const next = (run: string, said = "do it") => call("milo:sweep-plan", ["1", "2", "3"], said, "Jake", { run, show: false, whole: true });

    it("a page he fills in with more below: one job from the first look on, of the usual size, ended by what the window says", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      shows([1, 2, 3], true);
      expect((await page()).items).toHaveLength(3);
      await next(`e2e ${runs}`);
      fire("milo:sweep-drop", undefined, "done");
      await quiet(1);
      expect(doors()).toHaveLength(2);
      expect(await jobs()).toMatchObject([{ kind: "fill", size: 15, status: "done", calls: 1, back: 0 }]); // (the look that says how much there is was a small thing)
    }, 60_000);

    it("nothing more on the page, or all he asked for is on the screen: no big job at all. Asked for a part: that is the size", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      expect((await page()).items).toHaveLength(3);
      shows([1, 2, 3], true);
      expect((await page("do the first 3 problems")).items).toHaveLength(3);
      expect(doors()).toEqual([]);
      await page("do 1 through 10");
      expect(doors()).toMatchObject([{ op: "open", kind: "fill", size: 10, pages: 4 }]);
    }, 60_000);

    it("no room for the whole page: the answers he has read already still go in, he says so once, and asks no more. All he named is there: no word of it", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      await plan("go");
      await spent(3_000_000 - spendCore.jobOf("fill", 8, 3)!.room);
      shows([1, 2, 3], true);
      const r = await page();
      expect(r).toMatchObject({ ok: true, items: [{ label: "1" }, { label: "2" }, { label: "3" }], short: expect.stringMatching(/^There isn't enough left of this month's AI for all of the rest\. It starts again [A-Z][a-z]+ 1\.$/) });
      expect((await next(`e2e ${runs}`)).short).toBe(r.short); // (the look that checks what he typed)
      expect(doors().filter((d) => d.op === "open")).toHaveLength(1);
      expect((await page("do the first 3 problems")).short).toBeUndefined();
      expect(doors().filter((d) => d.op === "open")).toHaveLength(1);
    }, 60_000);

    it("one problem is one; 'problem 2 and then everything after it' is all of it", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      shows([1, 2, 3], true);
      for (const said of ["do problem 2", "please just answer question 3"]) await page(said);
      expect(doors()).toEqual([]);
      await page("do problem 2 and then everything after it");
      expect(doors()).toMatchObject([{ op: "open", kind: "fill" }]);
      expect(doors()[0].size).toBeUndefined();
    }, 60_000);

    it("the look or the list just before still holds its money for a moment: the job that fits starts all the same, within the second he waits", async () => {
      const m = await app(), go = async (kind: "fill" | "homework", need: number, run: () => Promise<any>) => {
        await settled();
        await pg.clear();
        await plan("go");
        await spent(3_000_000 - need - 40_000);
        [lag, sent] = [300, []];
        const r = await run();
        expect(sent.filter((x) => x.route === "job" && x.body.op === "open").map((x) => [x.body.kind, x.answer.ok])).toEqual([[kind, true]]);
        fire("milo:sweep-drop");
        await quiet(1);
        lag = 0;
        return r;
      };
      h.url = "https://quiz.example/hw";
      shows([1, 2, 3], true);
      expect((await go("fill", spendCore.jobOf("fill")!.room, () => page())).short).toBeUndefined();
      ai = good;
      openFile();
      m.forgetList();
      expect(await go("homework", spendCore.jobOf("homework", 8, 6)!.room, () => whole())).toMatchObject({ ok: true });
    }, 60_000);

    it("too much for the month, and the list just before still holds its money: he is still told how much of it fits", async () => {
      const m = await app();
      openFile();
      await plan("go");
      m.forgetList();
      await spent(3_000_000 - spendCore.jobOf("homework", 8, 6)!.room + 60_000);
      lag = 300;
      const no = await whole().finally(() => (lag = 0));
      expect(no.fits).toBeGreaterThan(2);
      expect(no.text).toContain(`There is enough for the first ${no.fits} problems`);
    }, 60_000);

    it("one question on each page, shown on the card: the second page makes it a big job, and with no room he stops there, and offers nothing", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      shows([1, 2]);
      const was = ai;
      ai = (b) => { const r = was(b) as any; if (r.tool === "worksheet") r.input.next_button = { x: 700, y: 500 }; return r; };
      const show = () => call("milo:sweep-plan", [], "do it", "Jake", { run: `e2e ${++runs}`, show: true });
      let r = await show();
      expect([r.items.length, doors().length]).toEqual([2, 0]);
      await Promise.all([read(r.look + 1), read(r.look + 2)]); // (he reads on while the first is on its way: room is asked for once)
      expect(doors()).toMatchObject([{ op: "open", kind: "fill" }]);
      fire("milo:sweep-drop", undefined, "done");
      await quiet(1);
      sent = [];
      await plan("go");
      await spent(3_000_000 - spendCore.jobOf("fill", 8, 3)!.room);
      r = await show();
      expect(await read(r.look)).toEqual({ ok: false, limit: true, text: expect.stringMatching(/for all of the rest\. It starts again/) });
    }, 60_000);

    it("five pages without a question are no failed jobs: homework goes on", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      shows([]);
      for (let i = 0; i < 6; i++) (await page(), fire("milo:sweep-drop", undefined, "done"));
      expect(doors()).toEqual([]);
      ai = good;
      openFile();
      expect(await whole()).toMatchObject({ ok: true });
      fire("milo:sweep-drop");
      await quiet(1);
    }, 60_000);

    it("filling in takes longer than 2 minutes: the job is open while he types. Left alone with answers there, it is done", async () => {
      await app();
      h.url = "https://quiz.example/hw";
      shows([1, 2, 3], true);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        let r: any;
        const p = page().then((x: any) => (r = x));
        for (let k = 0; k < 300 && !r; k++) (await vi.advanceTimersByTimeAsync(20), await new Promise((go) => setImmediate(go)), await pg.sql("select 1"));
        await p;
        expect(r.ok).toBe(true);
        for (let i = 0; i < 14; i++) {
          const f = call("milo:sweep-fill", { kind: "type", screen: { x: 40, y: 120 }, answer: "a" });
          await vi.advanceTimersByTimeAsync(10_000);
          await f;
        }
        expect(doors().map((d) => d.op)).toEqual(["open"]);
        await vi.advanceTimersByTimeAsync(121_000);
      } finally {
        vi.useRealTimers();
      }
      await quiet(1);
      expect(doors().at(-1)).toMatchObject({ op: "end", how: "done" });
    }, 60_000);
  });

  describe("a paper into a Google Doc", () => {
    const write = () => call("milo:paper", "write a 3 page paper on the causes of World War 1", "Jake");
    it("the plan, the search and every part in one job; done", async () => {
      await app();
      expect(await write()).toMatchObject({ ok: true, link: "https://docs.google.com/document/d/doc" });
      await quiet(1);
      const [j] = await jobs();
      expect(j).toMatchObject({ kind: "paper", size: 3, status: "done", back: 0, calls: calls().length });
      expect(calls().every((c) => c.in && c.job === j.id)).toBe(true);
      expect(calls().length).toBeGreaterThan(4);
    }, 60_000);

    it("Stop while room is asked for: stopped, not one AI call. Pressed twice: one job", async () => {
      await app();
      net = (r, b) => (r === "job" && b.op === "open" ? (tick(400) as Promise<void>) : undefined);
      const p = write();
      await tick(100);
      expect(await write()).toMatchObject({ ok: false, text: expect.stringContaining("already writing") });
      await call("milo:paper-stop");
      expect(await p).toEqual({ ok: false, stopped: true, text: "Stopped." });
      await quiet(1);
      expect([calls().length, (await jobs()).map((j) => j.status)]).toEqual([0, ["stopped"]]);
      net = () => {};
      expect(await write()).toMatchObject({ ok: true }); // (and the next one isn't held up by it)
    }, 60_000);

    describe("an assignment, written to its own rules", () => {
      const PART = { heading: "Intro", goal: "g", words: 300, sources: 0 };
      const keep = async (texts: string[] | null, key = "k", parts = [PART]) => {
        await app();
        const w = await import("../src/main/writeSave");
        w.saveDir(h.dir);
        w.savePaper({ key, a: { name: "Essay", text: "Write it", course: { id: 1, name: "English", short: "ENG" }, url: "", pdfs: [] }, spec: { parts, totalWords: 300, minWords: 300, sourceRule: { minTotal: 0, perPart: 0, scholarly: false }, choices: [], questions: [], checks: [], style: "APA", aiPolicy: "" }, answers: { q1: "my dog" }, studentName: "Jake", state: texts && { plan: { title: "T", parts }, srcs: parts.map(() => []), researched: parts.map(() => true), texts } } as never);
        return w;
      };
      it("no room: what the student answered is kept, and he can go on with it later", async () => {
        const w = await keep(null);
        await spent(8_950_000);
        const r = await call("milo:assignment-resume");
        expect(r).toMatchObject({ ok: false, resumable: true, noRoom: true, text: expect.stringMatching(/^There isn't enough left of this month's AI.*I kept your answers\. Say “finish my paper” when there's room\.$/) });
        expect(w.loadPaper()).toMatchObject({ answers: { q1: "my dog" } });
        expect(calls()).toEqual([]);
      }, 60_000);
      const THREE = ["One", "Two", "Three"].map((heading) => ({ ...PART, heading })), HALF = [words(300), words(300), ""];
      it("half written, and written afresh: with no room, or stopped before it began, what is there stays, with his new answers", async () => {
        const w = await keep(HALF, "k", THREE);
        await spent(8_950_000);
        await call("milo:assignment-resume");
        const again = () => call("milo:assignment-write", "Jake", { q1: "my cat" });
        expect(await again()).toMatchObject({ resumable: true, noRoom: true, text: expect.stringContaining("I kept what's written, and your answers.") });
        expect([w.pendingOf(w.loadPaper())!.done, w.loadPaper()!.answers]).toEqual([2, { q1: "my cat" }]);
        await spent(0);
        net = (r, b) => (r === "job" && b.op === "open" ? (tick(400) as Promise<void>) : undefined);
        const p = again();
        await tick(100);
        await call("milo:paper-stop");
        expect(await p).toMatchObject({ stopped: true, resumable: true });
        expect(w.pendingOf(w.loadPaper())!.done).toBe(2);
        await quiet(1);
      }, 60_000);
      it("another paper is half written: stopped, or no room, and that one is still there", async () => {
        await keep(null);
        await spent(8_950_000);
        await call("milo:assignment-resume"); // (this one is opened now)
        const w = await keep(HALF, "other", THREE), write1 = () => call("milo:assignment-write", "Jake", { q1: "my cat" });
        expect((await write1()).noRoom).toBeUndefined();
        expect(w.loadPaper()).toMatchObject({ key: "other", answers: { q1: "my dog" } });
        await spent(0);
        net = (r, b) => (r === "job" && b.op === "open" ? (tick(400) as Promise<void>) : undefined);
        const p = write1();
        await tick(100);
        await call("milo:paper-stop");
        expect(await p).toEqual({ ok: false, stopped: true, text: "Stopped." });
        expect([w.loadPaper()!.key, w.pendingOf(w.loadPaper())!.done]).toEqual(["other", 2]);
        await quiet(1);
      }, 60_000);
      it.each(["k", "other"])("written afresh, and stopped before there is anything new: what was half written (%s) is still there", async (disk) => {
        await keep(null);
        await spent(8_950_000);
        await call("milo:assignment-resume"); // (k is opened now)
        const w = await keep(HALF, disk, THREE);
        await spent(0);
        ai = async (b) => (await call("milo:paper-stop"), good(b));
        expect(await call("milo:assignment-write", "Jake", { q1: "my cat" })).toMatchObject({ stopped: true });
        expect(w.loadPaper()).toMatchObject({ key: disk, answers: { q1: disk === "k" ? "my cat" : "my dog" } });
        expect(w.pendingOf(w.loadPaper())!.done).toBe(2);
        await quiet(1);
      }, 60_000);
      it("Stop while room is asked for: stopped, nothing written, still there", async () => {
        const w = await keep(null);
        net = (r, b) => (r === "job" && b.op === "open" ? (tick(400) as Promise<void>) : undefined);
        const p = call("milo:assignment-resume");
        await tick(100);
        await call("milo:paper-stop");
        expect(await p).toMatchObject({ ok: false, stopped: true, resumable: true });
        await quiet(1);
        expect([calls().length, (await jobs())[0].status, !!w.loadPaper()]).toEqual([0, "stopped", true]);
      }, 60_000);
      it("every part written, and Google wants a new sign-in at the end: it was no failure", async () => {
        await keep([words(300)]);
        h.signedOut = true;
        const r = await call("milo:assignment-resume");
        expect(r).toMatchObject({ ok: false, connect: true, resumable: true });
        await quiet(1);
        expect((await jobs())[0]).toMatchObject({ status: "done", back: 0 });
      }, 60_000);
    });

    it("at its ceiling: job_limit once, nothing asked after it, failed, given back as far as the cover goes, and he says why", async () => {
      await app();
      let n = 0;
      ai = (b) => ({ ...(good(b) as object), usage: ++n > 2 ? { input_tokens: 1000, output_tokens: 300_000 } : undefined });
      const r = await write();
      expect(r.ok).toBe(false);
      expect(r.text).toContain(spendCore.JOB_LIMIT_TEXT.slice(0, 60));
      expect(calls().filter((c) => c.status === 429)).toHaveLength(1);
      await quiet(1);
      const [j] = await jobs();
      expect(j.status).toBe("failed");
      expect(j.back).toBe(Math.min(j.cost, 2_500_000));
      expect(r.text).toMatch(/gave you back a part|didn't use any of your month/);
    }, 60_000);

    it("no room: not one AI call", async () => {
      await app();
      await spent(8_900_000);
      const r = await write();
      expect(r).toMatchObject({ ok: false, text: expect.stringMatching(/^There isn't enough left of this month's AI for all of that\..*It starts again/) });
      expect([calls().length, await jobs()]).toEqual([0, []]);
    }, 60_000);
  });

  describe("research", () => {
    const ask = () => call("milo:research", "are college athletes employees", [], { report: true });
    it("done, and all of it in the job", async () => {
      await app();
      await ask();
      await quiet(1);
      expect(await jobs()).toMatchObject([{ kind: "research", status: "done", calls: 3, back: 0 }]);
    }, 60_000);
    it("no sources: failed, given back", async () => {
      await app();
      ai = (b) => (b.tools?.some((t) => t.name === "report_sources") ? { tool: "report_sources", input: { sources: [] } } : good(b));
      await ask();
      await quiet(1);
      const [j] = await jobs();
      expect(j.status).toBe("failed");
      expect(j.back).toBe(j.cost);
    }, 60_000);
    it("Stop: stopped", async () => {
      await app();
      ai = (b) => { if (b.tools?.some((t) => t.name === "report_sources")) fire("milo:research-stop"); return good(b); };
      await ask();
      await quiet(1);
      expect(await jobs()).toMatchObject([{ status: "stopped", back: 0 }]);
    }, 60_000);
  });

  describe("a job on the Mac", () => {
    const deps = (o: object = {}) => ({ doTask: async () => ({ ok: true, status: "done", text: "did it" }), look: async () => ({ pageText: "all good", url: "https://x" }), emit: () => {}, aborted: () => false, resetAbort: () => {}, ...o }) as never;
    it("the plan, the steps and the checks in one job", async () => {
      await app();
      const j = await (await import("../src/main/jobs")).startJob("open the page and then read it", deps());
      expect(j.status).toBe("done");
      await quiet(1);
      expect(await jobs()).toMatchObject([{ kind: "mac_job", size: 30, status: "done", calls: calls().length, back: 0 }]);
    }, 60_000);
    it("asked for while another one works, which is over before this plan is there: its work is a job of its own", async () => {
      await app();
      const J = await import("../src/main/jobs");
      let letA = () => {}, letB = () => {}, working = false;
      const a = J.startJob("open the first page and then read it", deps({ doTask: async () => (await new Promise<void>((g) => ((letA = g), (working = true))), { ok: true, status: "done", text: "x" }) }));
      await vi.waitFor(() => expect(working).toBe(true), { timeout: 5000 });
      ai = async (b) => { if (b.tools?.[0].name === "job_plan") await new Promise<void>((g) => (letB = g)); return good(b); };
      const b = J.startJob("open the second page and then read it", deps());
      await tick(300);
      letA();
      await a;
      await tick(300); // (the server has heard that it is over)
      letB();
      expect((await b).status).toBe("done");
      await quiet(2);
      expect((await jobs()).map((j) => [j.kind, j.status, j.calls > 1])).toEqual([["mac_job", "done", true], ["mac_job", "done", true]]);
      expect(calls().filter((c) => !c.in)).toHaveLength(1); // (only its plan)
    }, 60_000);
    it("Keep going pressed the moment it got stuck: it goes on, once the server knows of the first", async () => {
      await app();
      const J = await import("../src/main/jobs");
      net = (r, b) => (r === "job" && b.op === "end" ? (tick(600) as Promise<void>) : undefined);
      let bad = true, press: Promise<any> | null = null;
      ai = (b) => (b.tools?.[0].name === "step_check" && bad ? { tool: "step_check", input: { done: false, evidence: "nothing", fix: "" } } : good(b));
      await J.startJob("open the page and then read it", deps({ emit: (x: any) => { if (x.status === "stuck" && !press) (bad = false), (press = tick(100).then(() => J.resumeJob(x.id, deps()))); } }));
      expect((await press as any).status).toBe("done");
      await quiet(2);
      expect((await jobs()).map((j) => j.status)).toEqual(["failed", "done"]);
    }, 60_000);
    it("stuck by itself: failed, given back, said on the card", async () => {
      await app();
      ai = (b) => (b.tools?.[0].name === "step_check" ? { tool: "step_check", input: { done: false, evidence: "nothing", fix: "" } } : good(b));
      const j = await (await import("../src/main/jobs")).startJob("open the page and then read it", deps());
      expect(j.status).toBe("stuck");
      expect(j.question).toContain(spendCore.GIVEN_TEXT.all);
      const [k] = (await quiet(1), await jobs());
      expect([k.status, k.back]).toEqual(["failed", k.cost]);
    }, 60_000);
  });

  describe("nothing usable came out: failed, and given back", () => {
    const set = (items: unknown[]) => void (ai = (b) => (b.tools?.[0].name === "practice_exam" ? { tool: "practice_exam", input: { topic: "t", questions: items } } : { tool: "study_set", input: { title: "S", subject: "x", say: "", items } }));
    it("a study set with nothing in it, a practice test without a question", async () => {
      await app();
      set([]);
      expect(await call("kit:study", "supply and demand", "cards", 10)).toEqual({ ok: false, text: `It came back empty. Ask me again. ${spendCore.GIVEN_TEXT.all}` });
      const [one, two] = await Promise.all([call("milo:exam", { course: "Bio" }), call("milo:exam", { course: "Bio" })]); // (pressed twice: one job)
      expect(two).toEqual(one);
      expect(one).toEqual({ ok: false, text: `The practice test came back empty. Ask me again. ${spendCore.GIVEN_TEXT.all}` });
      await quiet(2);
      expect((await jobs()).map((j) => [j.kind, j.status, j.back === j.cost])).toEqual([["study_set", "failed", true], ["practice_exam", "failed", true]]);
      expect(doors().filter((d) => d.op === "open").map((d) => d.pages)).toEqual([0, 0]); // (words only)
    }, 60_000);
  });

  // ---- what goes wrong around a job: a fresh app each time (bigJob.ts, gateway.ts, account.ts as they start) ----
  describe("crash, net, sign-in", () => {
    const start = async () => { vi.resetModules(); return { ...(await import("../src/main/bigJob")), ...(await import("../src/main/gateway")), account: await import("../src/main/account") }; };
    type App = Awaited<ReturnType<typeof start>>;
    const one = (m: App, say = "hi") => m.anthropic({ what: "paper", max_tokens: 1000, messages: [{ role: "user", content: say }] });
    const open = async (m: App, kind: "paper" | "deck" = "paper") => { const o = await m.openJob(kind, 5); if (!o.ok) throw new Error(o.refused.text); return o.job; };

    it("a crash in the middle: at the next start it is ended as failed and given back; another student's waits for them", async () => {
      const m = await start(), j = await open(m);
      await j.in(() => one(m));
      expect((await settled()).spent).toBe(9000);
      signIn("b");
      await (await start()).sweep();
      expect((await jobs())[0].status).toBe("open");
      expect(onDisk()).toMatchObject([{ who: id("a"), how: "failed" }]);
      signIn("a");
      await (await start()).sweep();
      expect(await jobs()).toMatchObject([{ status: "failed", cost: 9000, back: 9000 }]);
      expect((await settled()).spent).toBe(0);
      expect(onDisk()).toEqual([]);
    }, 60_000);

    it("quit in the middle: a Stop, nothing is given back", async () => {
      const m = await start(), j = await open(m);
      await j.in(() => one(m));
      m.quitJobs();
      await (await start()).sweep();
      expect(await jobs()).toMatchObject([{ status: "stopped", back: 0 }]);
    }, 60_000);

    it("no net at the end: kept, told at the next job, once", async () => {
      const m = await start(), j = await open(m);
      await j.in(() => one(m));
      net = (r, b) => { if (r === "job" && b.op === "end") throw new TypeError("fetch failed"); };
      expect(await j.end("failed")).toBe("");
      expect(onDisk()).toMatchObject([{ how: "failed" }]);
      net = () => {};
      await (await open(m, "deck")).end("done");
      await vi.waitFor(async () => expect((await jobs()).map((x) => [x.kind, x.status, x.back])).toEqual([["paper", "failed", 9000], ["deck", "done", 0]]), { timeout: 10_000 });
    }, 60_000);

    it("no pass for a moment at the next start (the sign-in server is down): kept, and given back once there is one", async () => {
      const m = await start(), j = await open(m);
      await j.in(() => one(m));
      await settled();
      const f = path.join(h.dir, "account-test.json"), was = JSON.parse(fs.readFileSync(f, "utf8"));
      fs.writeFileSync(f, JSON.stringify({ ...was, expires_at: 1 }));
      await (await start()).sweep();
      expect(onDisk()).toMatchObject([{ how: "failed" }]);
      signIn("a");
      await (await start()).sweep();
      expect(await jobs()).toMatchObject([{ status: "failed", back: 9000 }]);
      expect(onDisk()).toEqual([]);
    }, 60_000);

    it("the last answer comes after the end: a failed job's is given back when it is in", async () => {
      const m = await start(), j = await open(m);
      let go = () => {};
      ai = async (b) => (await new Promise<void>((ok) => (go = ok)), good(b));
      const late = j.in(() => one(m));
      await vi.waitFor(async () => expect(await pg.sql("select count(*) from public.spend_calls where status = 'held'")).toBe("1"), { timeout: 10_000 });
      await j.end("failed");
      go();
      expect((await late).status).toBe(200);
      expect(await settled()).toMatchObject({ spent: 0, held: 0 });
      expect(await jobs()).toMatchObject([{ status: "failed", cost: 9000, back: 9000 }]);
    }, 60_000);

    it("signed out in the middle, and somebody else signs in: their month never pays into, or ends, a job of the first", async () => {
      const m = await start(), j = await open(m);
      await j.in(() => one(m));
      signIn("b");
      const b = await start();
      await b.sweep();
      await (await open(b, "deck")).end("done");
      await b.anthropic({ what: "chat", messages: [{ role: "user", content: "hello" }] });
      await settled("b");
      expect(await jobs("b")).toMatchObject([{ kind: "deck" }]);
      expect(await jobs("a")).toMatchObject([{ kind: "paper", status: "open", calls: 1 }]);
    }, 60_000);

    it("the last room: a chat goes on beside the job that keeps it, and a second job hears that it is busy", async () => {
      const m = await start();
      await spent(9_000_000 - 1_120_000);
      const j = await open(m), two = await m.openJob("paper", 5);
      expect(two).toMatchObject({ ok: false, refused: { why: "busy", text: expect.stringContaining("The job I'm on needs what's left") } });
      expect((await j.in(() => one(m))).status).toBe(200);
      expect((await m.anthropic({ what: "chat", stream: true, max_tokens: 1000, messages: [{ role: "user", content: "hello" }] })).status).toBe(200);
      await j.end("done");
      await quiet(1); // (a good end isn't waited for: the room is free a moment later)
      expect((await m.openJob("study_set", 5)).ok).toBe(true);
    }, 60_000);
  });
});
