// The monthly limit on the server: backend/milo/index.ts itself, on the real rules (a throwaway Postgres). Stand-ins: the AI, the
// sign-in check, Supabase's client (its rpc calls run as the service role). Nothing leaves this computer.
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as reportCore from "../backend/milo/reportCore";
import * as roomBoard from "../backend/milo/roomBoard";
import * as roomMilo from "../backend/milo/roomMilo";
import * as spendCore from "../backend/milo/spendCore";
import { pgBin } from "./helpers/roomsPg";
import { id, startSpend } from "./helpers/spendPg";

const enc = new TextEncoder();
const ev = (e: object) => enc.encode(`event: x\ndata: ${JSON.stringify(e)}\n\n`);
const START = ev({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } });
const WORDS = ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello there" } });
const END = ev({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 200 } });
const tick = (ms = 20) => new Promise((go) => setTimeout(go, ms));

describe.runIf(!!pgBin())("the monthly limit, the server's own code", () => {
  let pg: ReturnType<typeof startSpend>, handler: (r: Request) => Promise<Response>;
  type Sent = { url: string; body: Record<string, unknown> & { model: string }; signal?: AbortSignal };
  let sent: Sent[], ai: (s: Sent) => Promise<Response> | Response, down: string, after: Promise<unknown>[], count: () => Response;
  const answer = (usage?: object) => () => new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], ...(usage ? { usage } : {}) }), { headers: { "content-type": "application/json" } });
  beforeAll(() => {
    pg = startSpend();
    const src = readFileSync(new URL("../backend/milo/index.ts", import.meta.url), "utf8");
    const js = transformSync(src.replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
    const env: Record<string, string> = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", ANTHROPIC_API_KEY: "test" };
    const eq = { eq: () => eq, then: (ok: (r: unknown) => unknown) => ok({ data: [] }) };
    const createClient = () => ({
      rpc: async (name: string, a: Record<string, unknown>) => {
        if (down && name.startsWith(down)) return { data: null, error: { message: "down" } };
        try {
          return { data: await pg.rpc(name, a), error: null };
        } catch (e) {
          return { data: null, error: { message: (e as Error).message } };
        }
      },
      from: () => ({ select: () => eq }),
      auth: { getUser: async (t: string) => (/^token-[abc]$/.test(t) ? { data: { user: { id: id(t.slice(-1)) } }, error: null } : { data: null, error: { message: "bad" } }) },
    });
    const fetchAi = async (url: string, i: { body: string; signal?: AbortSignal }) => {
      const s = { url, body: JSON.parse(i.body), signal: i.signal };
      if (url.endsWith("/count_tokens")) return count();
      sent.push(s);
      return ai(s);
    };
    const libs = { ...reportCore, ...roomBoard, ...roomMilo, ...spendCore };
    new Function("Deno", "createClient", "fetch", "console", "EdgeRuntime", ...Object.keys(libs), js)({ env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => void (handler = h) }, createClient, fetchAi, { error: () => {} }, { waitUntil: (p: Promise<unknown>) => void after.push(p) }, ...Object.values(libs));
  }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(async () => {
    [sent, down, after] = [[], "", []];
    ai = answer({ input_tokens: 1000, output_tokens: 100 });
    count = () => new Response(JSON.stringify({ input_tokens: 5000 }));
    await pg.clear();
  });
  const post = (b: unknown, o: { who?: string; route?: string; signal?: AbortSignal } = {}) =>
    handler(new Request(`https://x/functions/v1/milo/${o.route ?? "claude"}`, { method: "POST", signal: o.signal, headers: { Authorization: `Bearer token-${o.who ?? "a"}` }, body: typeof b === "string" ? b : JSON.stringify(b) }));
  const ask = (o: object = {}) => ({ model: "claude-sonnet-5-5", max_tokens: 1000, messages: [{ role: "user", content: "hello" }], ...o });
  const settled = async () => (await Promise.all(after), await pg.month("a"));
  const calls = async () => JSON.parse(await pg.sql("select coalesce(json_agg(c order by at), '[]') from public.spend_calls c")) as Record<string, unknown>[];
  const spend = async (micros: number) => pg.sql(`insert into public.spend_months values ('${id("a")}', date_trunc('month', now() at time zone 'America/Chicago')::date, ${micros}, 0) on conflict (user_id, month) do update set spent_micros = ${micros}`);
  const stream = (pieces: (Uint8Array | "wait" | "break")[]) => (s: Sent) => {
    let i = 0;
    return new Response(new ReadableStream<Uint8Array>({
      pull: (c) => {
        const p = pieces[i++];
        if (p === undefined) return c.close();
        if (p === "break") return c.error(new Error("connection lost"));
        if (p !== "wait") return c.enqueue(p);
        return new Promise<void>((_, no) => s.signal?.addEventListener("abort", () => no(new Error("aborted"))));
      },
    }, { highWaterMark: 0 }), { headers: { "content-type": "text/event-stream" } });
  };

  it("a whole answer: passed on, its true cost counted, the month in the header and in /usage", async () => {
    const res = await post(ask());
    expect(await res.json()).toMatchObject({ content: [{ text: "ok" }] });
    expect(res.headers.get("x-milo-month")).toMatch(/^percent=0; level=ok; resets=\d{4}-\d\d-01$/);
    expect(await settled()).toMatchObject([{ spent: 3000, held: 0 }]);
    expect(await calls()).toMatchObject([{ status: "done", feature: "claude", model: "claude-sonnet-5-5", in_tokens: 1000, out_tokens: 100 }]);
    await spend(4_800_000);
    expect(await (await post({}, { route: "usage" })).json()).toMatchObject({ month: { percent: 80, level: "warn" } });
  });

  it("a stream goes through byte for byte, each piece at once, and is counted after", async () => {
    ai = stream([START, WORDS, "wait"]);
    const stop = await post(ask({ stream: true }));
    const r = stop.body!.getReader();
    expect((await r.read()).value).toEqual(START); // (while the rest is still being written)
    expect((await r.read()).value).toEqual(WORDS);
    await r.cancel();
    expect(sent[0].signal!.aborted).toBe(true); // the AI stops too
    const [m] = await settled();
    expect(m.held).toBe(0);
    expect(m.spent).toBeGreaterThanOrEqual(2000);
    expect(m.spent).toBeLessThan(12_100);
    expect(await calls()).toMatchObject([{ status: "cut", in_tokens: 1000 }]);
    after = [];
    ai = stream([START, WORDS, END]);
    const whole = new Uint8Array(await (await post(ask({ stream: true }))).arrayBuffer());
    expect(whole).toEqual(new Uint8Array([...START, ...WORDS, ...END]));
    expect((await settled())[0].spent - m.spent).toBe(4000);
  });

  it("the student goes away before the first word, and during a whole answer: stopped, and counted for what it can have cost", async () => {
    for (const streaming of [true, false]) {
      await pg.clear();
      after = [];
      const gone = new AbortController();
      ai = (s) => new Promise((_, no) => s.signal!.addEventListener("abort", () => no(new Error("aborted"))));
      const res = post(ask({ stream: streaming }), { signal: gone.signal });
      while (!sent.length) await tick();
      gone.abort();
      expect((await res).status).toBe(500);
      const [m] = await settled();
      expect(m.held).toBe(0);
      expect(m.spent).toBeGreaterThan(0);
      sent = [];
    }
  });

  it("the AI says no, can't be reached, or drops it before a word: nothing is charged; a drop after words is", async () => {
    ai = () => new Response('{"error":{"type":"overloaded_error"}}', { status: 529 });
    const no = await post(ask());
    expect([no.status, await no.text()]).toEqual([529, '{"error":{"type":"overloaded_error"}}']);
    ai = () => Promise.reject(new Error("no network"));
    expect((await post(ask())).status).toBe(500);
    ai = stream(["break"]);
    await expect((await post(ask({ stream: true }))).text()).rejects.toThrow();
    ai = stream([ev({ type: "error", error: { type: "overloaded_error" } })]);
    await (await post(ask({ stream: true }))).text();
    expect(await settled()).toMatchObject([{ spent: 0, held: 0 }]);
    ai = stream([START, WORDS, "break"]);
    await expect((await post(ask({ stream: true }))).text()).rejects.toThrow();
    expect((await settled())[0].spent).toBeGreaterThan(2000);
  });

  it("no count in the answer: all that was held", async () => {
    ai = answer();
    await post(ask());
    const [m] = await settled();
    expect(m.spent).toBeGreaterThan(10_000);
    expect((await calls())[0].cost_micros).toBe((await calls())[0].held_micros);
  });

  it("the limits can't be checked: no AI call. The count can't be written down: held, and charged in full later", async () => {
    down = "spend_hold";
    const res = await post(ask());
    expect([res.status, (await res.json()).error]).toEqual([500, "limit_check_failed"]);
    down = "bump";
    expect((await post(ask())).status).toBe(429);
    expect(sent).toEqual([]);
    down = "spend_settle";
    expect((await post(ask())).status).toBe(200);
    expect((await settled())[0].held).toBeGreaterThan(10_000);
    down = "spend_state";
    expect(await (await post({}, { route: "usage" })).json()).toEqual({ usage: [] });
  }, 15_000);

  it("giant bodies, unknown models, broken requests: refused before anything is held", async () => {
    expect((await post("x".repeat(33_000_000))).status).toBe(413);
    for (const b of ["{", "null", "[]", ask({ model: "claude-opus-9" }), ask({ messages: [] })]) expect((await post(b)).status).toBe(400);
    expect((await post(ask(), { who: "x" })).status).toBe(401);
    expect(sent).toEqual([]);
    expect(await pg.month("a")).toEqual([]);
  });

  it("from 90% the small model runs, at its own price; at 100% nothing does, with words and a date", async () => {
    await spend(5_400_000);
    const res = await post(ask({ temperature: 1, output_config: { effort: "low" } }));
    expect(res.headers.get("x-milo-month")).toContain("percent=90; level=small");
    expect(sent[0].body).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
    expect(sent[0].body.temperature).toBeUndefined();
    expect((await settled())[0].spent).toBe(5_400_150);
    await spend(6_000_000);
    const no = await post(ask({ model: "claude-haiku-5-5" }));
    expect(no.status).toBe(429);
    expect(no.headers.get("x-milo-month")).toContain("percent=100; level=paused");
    expect(await no.json()).toMatchObject({ error: "month_limit", text: expect.stringMatching(/^You've used all of this month's AI\. It starts again \w+ 1\.$/), resets: expect.stringMatching(/-01$/) });
    expect(sent).toHaveLength(1);
  });

  it("40 calls at the same moment: no more than 24 run, and what is held never passes the month", async () => {
    let open = 0, most = 0;
    ai = async () => {
      most = Math.max(most, ++open);
      expect((await pg.month("a"))[0].held).toBeLessThanOrEqual(6_000_000);
      await tick(9000);
      open--;
      return answer({ input_tokens: 10, output_tokens: 1 })();
    };
    const all = await Promise.all(Array.from({ length: 40 }, () => post(ask({ max_tokens: 20_000 }))));
    expect(most).toBe(24);
    expect(all.filter((r) => r.status === 200)).toHaveLength(24);
    for (const r of all.filter((x) => x.status !== 200)) expect(await r.json()).toMatchObject({ error: "busy" });
    expect((await settled())[0].held).toBe(0);
  }, 40_000);

  it("a PDF is counted exactly first (free); when that fails it is held as a long one, and still goes", async () => {
    const pdf = ask({ messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "AAAA" } }] }] });
    await post(pdf);
    count = () => new Response("no", { status: 500 });
    await post(pdf);
    await settled();
    const [a, b] = (await calls()).map((c) => Number(c.held_micros));
    expect(a).toBe(5500 * 2 + 10_000);
    expect(b).toBeGreaterThan(500_000);
  });
});
