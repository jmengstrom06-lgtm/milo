// The monthly limit on the server: backend/milo/index.ts itself, on the real rules (a throwaway Postgres). Stand-ins: the AI, the
// sign-in check, Supabase's client (its rpc calls run as the service role). Nothing leaves this computer.
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as reportCore from "../backend/milo/reportCore";
import * as roomBoard from "../backend/milo/roomBoard";
import * as roomMilo from "../backend/milo/roomMilo";
import * as spendCore from "../backend/milo/spendCore";
import { outOfAI } from "../src/main/limitWords";
import * as accountCore from "../backend/milo-account/accountCore";
import { pgBin } from "./helpers/roomsPg";
import { id, startSpend, wav } from "./helpers/spendPg";

const enc = new TextEncoder();
const ev = (e: object) => enc.encode(`event: x\ndata: ${JSON.stringify(e)}\n\n`);
const START = ev({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } });
const WORDS = ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello there" } });
const END = ev({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 200 } });
const tick = (ms = 20) => new Promise((go) => setTimeout(go, ms));

describe.runIf(!!pgBin())("the monthly limit, the server's own code", () => {
  let pg: ReturnType<typeof startSpend>, handler: (r: Request) => Promise<Response>;
  let emails: Record<string, string>, guests: string;
  type Sent = { url: string; body: Record<string, unknown> & { model: string }; signal?: AbortSignal };
  let sent: Sent[], ai: (s: Sent) => Promise<Response> | Response, down: string, asked: [string, Record<string, unknown>][], after: Promise<unknown>[], count: () => Response, voice: { url: string; body: unknown }[], speaks: number;
  const answer = (usage?: object) => () => new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], ...(usage ? { usage } : {}) }), { headers: { "content-type": "application/json" } });
  beforeAll(() => {
    pg = startSpend("jobs, old numbers");
    const src = readFileSync(new URL("../backend/milo/index.ts", import.meta.url), "utf8");
    const js = transformSync(src.replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
    const env: Record<string, string> = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", ANTHROPIC_API_KEY: "test", ELEVENLABS_API_KEY: "test", DEEPGRAM_API_KEY: "test" };
    const eq = { eq: () => eq, then: (ok: (r: unknown) => unknown) => ok({ data: [] }) };
    const createClient = () => ({
      rpc: async (name: string, a: Record<string, unknown>) => {
        asked.push([name, a]);
        if (down && name.startsWith(down)) return { data: null, error: { message: "down" } };
        try {
          return { data: await pg.rpc(name, a), error: null };
        } catch (e) {
          return { data: null, error: { message: (e as Error).message } };
        }
      },
      from: () => ({ select: () => eq }),
      auth: { getUser: async (t: string) => (/^token-[abc]$/.test(t) ? { data: { user: { id: id(t.slice(-1)), email: emails[t.slice(-1)], is_anonymous: guests.includes(t.slice(-1)) } }, error: null } : { data: null, error: { message: "bad" } }) },
    });
    const fetchAi = async (url: string, i: { body: string; signal?: AbortSignal }) => {
      if (/elevenlabs|deepgram/.test(url)) return voice.push({ url, body: typeof i.body === "string" ? JSON.parse(i.body) : null }), new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "hi" }] }] }, access_token: "t" }), { status: speaks });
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
    emails = { a: "a@x.edu", b: "b@x.edu", c: "c@x.edu" };
    guests = "";
    asked = [];
    [sent, down, after, voice, speaks] = [[], "", [], [], 200];
    ai = answer({ input_tokens: 1000, output_tokens: 100 });
    count = () => new Response(JSON.stringify({ input_tokens: 5000 }));
    await pg.clear();
  });
  // an everyday chat for the big model, as the phone sends one, and the small model's own
  const WEB = { type: "web_search_20250305", name: "web_search", max_uses: 4 };
  const chat = (o: object = {}) => ask({ stream: true, max_tokens: 6000, system: "You are Milo.", tools: [WEB, { name: "draw", input_schema: {} }], ...o }), quick = (o: object = {}) => ask({ model: "claude-haiku-5-5", ...o });
  const post = (b: unknown, o: { who?: string; route?: string; signal?: AbortSignal; old?: boolean; what?: string; job?: string } = {}) =>
    handler(new Request(`https://x/functions/v1/milo/${o.route ?? "claude"}`, { method: "POST", signal: o.signal, headers: { Authorization: `Bearer token-${o.who ?? "a"}`, ...(o.old ? {} : { "x-milo-month": "1" }), ...(o.what ? { "x-milo-what": o.what } : {}), ...(o.job ? { "x-milo-job": o.job } : {}) }, body: typeof b === "string" || b instanceof Uint8Array ? (b as BodyInit) : JSON.stringify(b) }));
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

  it("deleted and signed up again with the same email: the month goes on where it was; no email and no words are kept, and nothing after the month", async () => {
    const who = await accountCore.emailMark("service", " A@x.edu "), rows = () => pg.sql("select who, spent_micros from public.spend_left"), keep = (n: string, w: string) => pg.asUser("a", `select public.spend_keep('${id(n)}', '${w}')`, "service_role");
    expect(who).toBe(await spendCore.emailMark("service", "a@x.edu"));
    expect(who).not.toBe(await spendCore.emailMark("another key", "a@x.edu"));
    await spend(5_999_000);
    await keep("a", who);
    expect(await rows()).toBe(`${who}|5999000`);
    expect(who).toMatch(/^[0-9a-f]{64}$/);
    // (c stands in for the new account: another id, the same email)
    emails.c = "A@X.edu";
    const no = await post(ask({ max_tokens: 20000 }), { who: "c" });
    expect([no.status, (await no.json()).why]).toEqual([429, "month_limit"]);
    expect((await pg.month("c"))[0].spent).toBe(5_999_000);
    expect(await rows()).toBe("");
    // the account wasn't deleted after all: nothing is counted twice
    await keep("a", who);
    expect((await post({}, { route: "usage" })).status).toBe(200);
    expect((await pg.month("a"))[0].spent).toBe(5_999_000);
    // another month, or another email: a new start
    await pg.sql(`insert into public.spend_left values ('${await accountCore.emailMark("service", "b@x.edu")}', date '2020-01-01', 5999000), ('${"f".repeat(64)}', date '2020-01-01', 1)`);
    expect((await post(ask(), { who: "b" })).status).toBe(200);
    expect(await pg.sql("select count(*) from public.spend_left where month < date '2026-01-01'")).toBe("0");
    await expect(pg.asUser("a", "select * from public.spend_left")).rejects.toThrow(/permission denied/);
    await expect(pg.asUser("a", `select public.spend_take('${id("a")}', '${who}')`)).rejects.toThrow(/permission denied/);
    // it can't be looked up: he still answers
    down = "spend_take";
    emails.b = "new@x.edu";
    expect((await post(ask(), { who: "b" })).status).toBe(200);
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

  it("the student goes away before the first word of a stream: stopped, and counted for what it can have cost", async () => {
    {
      const streaming = true;
      const gone = new AbortController();
      ai = (s) => new Promise((_, no) => s.signal!.addEventListener("abort", () => no(new Error("aborted"))));
      const res = post(ask({ stream: streaming }), { signal: gone.signal });
      while (!sent.length) await tick();
      gone.abort();
      expect((await res).status).toBe(500);
      const [m] = await settled();
      expect(m.held).toBe(0);
      expect(m.spent).toBeGreaterThan(0);
    }
  });

  it("the student goes away from a whole answer: it is finished, and its true count settled", async () => {
    const gone = new AbortController();
    ai = async () => (await tick(200), answer({ input_tokens: 1000, output_tokens: 900 })());
    void post(ask(), { signal: gone.signal }).catch(() => {});
    while (!sent.length) await tick(5);
    gone.abort();
    expect(sent[0].signal!.aborted).toBe(false);
    await tick(300);
    expect(await settled()).toMatchObject([{ spent: 11_000, held: 0 }]);
    expect(await calls()).toMatchObject([{ status: "done", out_tokens: 900 }]);
  });

  it("a call that is killed: what it can have cost so far is written down from the start", async () => {
    ai = () => new Promise<Response>(() => {});
    void post(ask({ max_tokens: 20_000 }));
    while (!Number((await calls())[0]?.running_micros)) await tick();
    const [c] = await calls();
    expect(Number(c.running_micros)).toBeLessThan(Number(c.held_micros) / 4);
    await pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");
    await post({}, { route: "usage" });
    expect(await pg.month("a")).toMatchObject([{ spent: c.running_micros, held: 0 }]);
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
    down = "spend_settle";
    expect((await post(ask())).status).toBe(200);
    expect((await settled())[0].held).toBeGreaterThan(10_000);
    down = "spend_state";
    expect(await (await post({}, { route: "usage" })).json()).toEqual({ usage: [] });
  }, 15_000);

  it("giant bodies, unknown models, broken requests: refused before anything is held", async () => {
    expect((await post("x".repeat(24_000_001))).status).toBe(413);
    for (const b of ["{", "null", "[]", ask({ model: "claude-opus-5-5" }), ask({ messages: JSON.parse("[".repeat(3000) + "]".repeat(3000)) }), ask({ messages: [] })]) expect((await post(b)).status).toBe(400);
    expect((await post(ask(), { who: "x" })).status).toBe(401);
    expect(sent).toEqual([]);
    expect(await pg.month("a")).toEqual([]);
  });

  it("from 90% the small model runs, at its own price; at 100% no big job does, with words and a date", async () => {
    await spend(5_400_000);
    const res = await post(ask({ temperature: 1, output_config: { effort: "low" }, tool_choice: { type: "any" }, tools: [{ name: "x", input_schema: {} }] }));
    expect(res.headers.get("x-milo-month")).toContain("percent=90; level=small");
    expect(sent[0].body).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" }, tool_choice: { type: "auto" } });
    expect(sent[0].body.temperature).toBeUndefined();
    expect((await settled())[0].spent).toBe(5_400_150);
    await spend(6_000_000);
    const no = await post(ask());
    expect(no.status).toBe(429);
    expect(no.headers.get("x-milo-month")).toContain("percent=100; level=paused");
    expect(await no.json()).toMatchObject({ error: "month_limit", everyday: "on", text: expect.stringMatching(/^You've used this month's AI for big jobs\. Quick questions still work\. Photos, look-ups and big jobs start again \w+ 1\.$/), resets: expect.stringMatching(/-01$/) });
    expect(sent).toHaveLength(1);
  });

  it("40 calls at the same moment: no more than 24 run, and what is held never passes the month", async () => {
    let open = 0, most = 0;
    ai = async () => {
      most = Math.max(most, ++open);
      expect((await pg.month("a"))[0].held).toBeLessThanOrEqual(6_000_000);
      await tick(14_000);
      open--;
      return answer({ input_tokens: 10, output_tokens: 1 })();
    };
    const all = await Promise.all(Array.from({ length: 40 }, () => post(ask({ max_tokens: 20_000 }))));
    expect(most).toBe(24);
    expect(all.filter((r) => r.status === 200)).toHaveLength(24);
    for (const r of all.filter((x) => x.status !== 200)) expect(await r.json()).toMatchObject({ error: "busy" });
    expect((await settled())[0].held).toBe(0);
  }, 40_000);

  it("ten parts side by side at 83%: all on the big model, the last ones after a short wait", async () => {
    await spend(4_980_000);
    const part = ask({ max_tokens: 12_000, system: "word ".repeat(1500) });
    ai = async () => (await tick(1500), answer({ input_tokens: 5000, output_tokens: 3000 })());
    const all = await Promise.all(Array.from({ length: 10 }, () => post(part)));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(new Set(sent.map((s) => s.body.model))).toEqual(new Set(["claude-sonnet-5-5"]));
    expect(await settled()).toMatchObject([{ spent: 5_380_000, held: 0 }]);
  }, 30_000);

  it("pictures stay on the big model from 90%, count, and stop at the end of the month", async () => {
    const pic = ask({ messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }] });
    await spend(5_500_000);
    expect((await post(pic)).status).toBe(200);
    expect(sent[0].body.model).toBe("claude-sonnet-5-5");
    await spend(6_000_000);
    expect((await post(pic)).status).toBe(429);
  });

  it("an app from before all this gets a word it knows, with ours; a refused ask uses up nothing of today", async () => {
    await spend(6_000_000);
    expect(await (await post(ask(), { old: true })).json()).toMatchObject({ error: "limit", text: expect.stringContaining("start again") });
    expect(await pg.sql("select coalesce(sum(amount), 0) from public.usage")).toBe("0");
    await spend(0);
    await post(ask());
    await pg.sql("update public.usage set amount = 400");
    expect(await (await post(ask())).json()).toEqual({ error: "limit", text: "You've hit today's limit. It resets at midnight." });
  });

  it("a guest: half a dollar, then asked to sign in; the app has no say in who is one", async () => {
    await pg.guest("a");
    await spend(500_000);
    const no = await post({ ...ask(), is_anonymous: false, guest: false });
    expect(await no.json()).toMatchObject({ error: "month_limit", text: expect.stringContaining("Sign in with your email") });
    await pg.guest("a", false);
    expect((await post(ask())).status).toBe(200);
  });

  it("speaking and hearing count in the month, with our model and settings; what fails costs nothing", async () => {
    const say = { text: "a".repeat(100), voice: "bIHbv24MWmeRgasZH58o", model_id: "eleven_v3", voice_settings: { speed: 9 } };
    expect((await post(say, { route: "tts" })).status).toBe(200);
    expect(voice[0].body).toMatchObject({ model_id: "eleven_flash_v2_5", voice_settings: { speed: 1.2 } });
    expect(await settled()).toMatchObject([{ spent: 4000, held: 0 }]);
    expect(await (await post(wav(10), { route: "stt" })).json()).toEqual({ ok: true, text: "hi" });
    expect(await settled()).toMatchObject([{ spent: 5200, held: 0 }]);
    speaks = 500;
    expect((await post(say, { route: "tts" })).status).toBe(500);
    expect((await post(wav(10), { route: "stt" })).status).toBe(500);
    expect(await settled()).toMatchObject([{ spent: 5200, held: 0 }]);
    expect((await post(new Uint8Array(9000), { route: "stt" })).status).toBe(400);
    await spend(6_000_000);
    voice = [];
    const no = await post(say, { route: "tts" });
    expect([no.status, (await no.json()).error]).toEqual([403, "limit"]); // (a 429 is asked again four times by the app)
    expect(await (await post(wav(1), { route: "stt" })).json()).toMatchObject({ error: "month_limit" });
    expect(voice).toEqual([]);
  });

  it("a guest's speech is paid by the guests' pool, not by their half dollar, and stops at their day", async () => {
    await pg.guest("a");
    await spend(500_000);
    const say = (n: number) => post({ text: "a".repeat(n) }, { route: "tts" });
    expect((await say(2000)).status).toBe(200);
    expect((await post(wav(10), { route: "stt" })).status).toBe(200);
    expect(await settled()).toMatchObject([{ spent: 500_000, held: 0 }]);
    expect(await pg.pool()).toMatchObject({ spent: 81_200 });
    await pg.sql("update public.usage set amount = 7000 where kind = 'tts_chars'");
    expect((await say(2000)).status).toBe(403);
    await pg.sql("update public.usage set amount = 0; update public.spend_pools set limit_micros = 81200");
    expect((await say(1)).status).toBe(403);
  });

  it("two big requests at once, not three; the place is free again after", async () => {
    let go = () => {};
    const open = new Promise<void>((ok) => (go = ok));
    ai = async () => (await open, answer({ input_tokens: 10, output_tokens: 1 })());
    const big = ask({ messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(4_100_000) } }] }] });
    const two = [post(big), post(big)];
    while (sent.length < 2) await tick();
    const third = await post(big);
    expect([third.status, third.headers.get("retry-after"), (await third.json()).error]).toEqual([429, "10", "busy"]);
    expect((await Promise.race([post(ask()), tick(300)]))).toBeUndefined(); // (a small one is taken: it waits for the AI only)
    expect(sent).toHaveLength(3);
    go();
    await Promise.all(two);
    expect((await post(big)).status).toBe(200);
  });

  it("a PDF is counted exactly first (free); when that fails it is refused, in plain words, and a text goes on", async () => {
    const pdf = ask({ messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "AAAA" } }] }] });
    await post(pdf);
    count = () => new Response("no", { status: 500 });
    const no = await post(pdf);
    expect([no.status, (await no.json()).text]).toEqual([422, "I couldn't read that PDF just now. Try again in a minute, or send me fewer pages."]);
    expect((await post(ask({ system: "word ".repeat(3000), max_tokens: 2000 }))).status).toBe(200);
    await settled();
    const held = (await calls()).map((c) => Number(c.held_micros));
    expect(held).toHaveLength(2);
    expect(held[0]).toBe(5500 * 2 + 10_000);
    expect(held[1]).toBeGreaterThan(20_000);
  });

  describe("the everyday lane", () => {
    const every = async (who = "a") => (await Promise.all(after), (await pg.every(who))[0]);
    it("a small question goes there first, as it was sent, and the month is not touched; its label is kept and never sent on", async () => {
      const res = await post(quick(), { what: "router" });
      expect(res.headers.get("x-milo-everyday")).toBe("on");
      expect(sent[0].body).toEqual({ model: "claude-haiku-5-5", max_tokens: 1000, messages: [{ role: "user", content: "hello" }] });
      expect(await every()).toEqual({ spent: 150, held: 0 });
      expect((await pg.month("a"))[0]).toMatchObject({ spent: 0, held: 0 });
      expect(await calls()).toMatchObject([{ bucket: "every", what: "router", status: "done", cost_micros: 150 }]);
      expect(await pg.sql("select kind || amount from public.usage")).toBe("everyday1");
      await post(ask({ what: "homework" }), { what: "<script>" }); // (a label in the body, from an app in between: dropped)
      await post(ask());
      expect((await calls()).slice(1).map((c) => [c.bucket, c.what])).toEqual([["month", "other"], ["month", null]]);
      expect(JSON.stringify(sent)).not.toMatch(/what|script|homework/);
    });
    it("the month is used up: a chat becomes the small model's, held and paid at that price, and the counts of a stream are its own", async () => {
      await spend(6_000_000);
      ai = stream([START, WORDS, END]);
      const res = await post(chat());
      expect([res.status, res.headers.get("x-milo-everyday"), res.headers.get("x-milo-month")]).toEqual([200, "on", expect.stringContaining("level=paused")]);
      await res.text();
      expect(sent[0].body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 1500, stream: true, tools: [{ name: "draw" }], output_config: { effort: "low" } });
      expect(JSON.stringify(sent[0].body)).not.toContain("web_search");
      expect(await every()).toEqual({ spent: 200, held: 0 });
      const [c] = await calls();
      expect(Number(c.held_micros)).toBeLessThan(1500); // (the big body would hold 60,000 and more)
      expect((await pg.month("a"))[0].spent).toBe(6_000_000);
    });
    it("today's 400 calls are used up: the same", async () => {
      await pg.sql(`insert into public.usage (user_id, kind, amount) values ('${id("a")}', 'claude', 400)`);
      expect((await post(chat())).status).toBe(200);
      expect(sent[0].body.model).toBe("claude-haiku-5-5");
      expect((await post(ask({ max_tokens: 9000 }))).status).toBe(429);
    });
    it("with room in the month a chat stays on the big model, as it is", async () => {
      expect((await post(chat())).status).toBe(200);
      expect(sent[0].body).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 6000, tools: [WEB, { name: "draw" }] });
    });
    it("big jobs, photos and look-ups stop, and say so", async () => {
      await spend(6_000_000);
      const pic = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
      for (const o of [{ messages: [{ role: "user", content: [pic] }] }, { messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [pic] }] }] }, { max_tokens: 6001 }, { tools: [WEB] }, { stream: false }, { tool_choice: { type: "any" } }, { system: "Always respond by calling the plan tool exactly once. Do not reply with plain text." }]) {
        const no = await post(chat(o));
        expect([no.status, (await no.json()).text], JSON.stringify(o)).toEqual([429, expect.stringMatching(/Quick questions still work/)]);
      }
      expect(sent).toEqual([]);
    });
    it("at 100% a job that says so is refused, however much it looks like a chat; a chat, and an app without labels, are answered", async () => {
      await spend(6_000_000);
      for (const what of ["homework", "paper", "files", "nonsense"]) {
        const no = await post(chat(), { what });
        expect([no.status, (await no.json()).error], what).toEqual([429, "month_limit"]);
      }
      expect(sent).toEqual([]);
      expect((await post(chat(), { what: "chat" })).status).toBe(200);
      expect((await post(chat())).status).toBe(200);
      expect((await post(chat({ stream: false }), { what: "chat" })).status).toBe(429); // (the label opens nothing)
    });
    it("a long talk full of math is answered, not refused", async () => {
      await spend(6_000_000);
      const messages = Array.from({ length: 13 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x^2+3x-7=0; ".repeat(500) }));
      expect((await post(chat({ messages }), { what: "chat" })).status).toBe(200);
      expect((sent[0].body.messages as unknown[]).length).toBeLessThan(13);
      expect((await calls())[0]).toMatchObject({ bucket: "every", what: "chat" });
    });
    it("used up for today, or for the month: said in the header and in words", async () => {
      await spend(6_000_000);
      await pg.sql("update public.spend_months set every_spent = 2500000");
      let no = await post(quick());
      expect([no.status, no.headers.get("x-milo-everyday"), (await no.json()).text]).toEqual([429, "out", expect.stringMatching(/^You've used all of this month's AI\. It starts/)]);
      await pg.sql(`update public.spend_months set every_spent = 0; insert into public.usage (user_id, kind, amount) values ('${id("a")}', 'everyday', 400)`);
      no = await post(quick());
      expect([no.status, no.headers.get("x-milo-everyday"), (await no.json()).text]).toEqual([429, "day", expect.stringMatching(/Quick questions start again (today|tomorrow) at [67] PM Texas time\./)]);
      expect(await (await post({}, { route: "usage" })).json()).toMatchObject({ month: { percent: 100, everyday: "day" } });
      await spend(0); // the lane is out, the month is not: a call like any other
      expect((await post(quick())).status).toBe(200);
      expect((await calls()).at(-1)).toMatchObject({ bucket: "month" });
    });
    it("a guest has none", async () => {
      await pg.guest("a");
      const res = await post(quick());
      expect([res.status, res.headers.get("x-milo-everyday")]).toEqual([200, "none"]);
      expect(await calls()).toMatchObject([{ bucket: "month", pool: true }]);
      await Promise.all(after);
      await spend(500_000);
      expect((await post(quick())).status).toBe(429);
    });
    it("switched off for everyone, or for one: as before it", async () => {
      await pg.sql(`insert into public.spend_overrides (user_id, monthly_micros, every_micros) values ('${id("a")}', 6000000, 0)`);
      await spend(6_000_000);
      const no = await post(quick());
      expect([no.status, no.headers.get("x-milo-everyday"), (await no.json()).text]).toEqual([429, "none", expect.stringMatching(/^You've used all of/)]);
    });
    it("deleted in the middle of a question and signed up again: the lane goes on where it was", async () => {
      ai = () => new Promise<Response>(() => {});
      void post(quick());
      while (!sent.length) await tick();
      await pg.sql("update public.spend_months set every_spent = 2490000");
      const held = (await pg.every("a"))[0].held, who = await accountCore.emailMark("service", "a@x.edu");
      expect(held).toBeGreaterThan(400);
      await pg.asUser("a", `select public.spend_keep('${id("a")}', '${who}')`, "service_role");
      emails.c = "a@x.edu";
      expect((await post({}, { route: "usage", who: "c" })).status).toBe(200);
      expect((await pg.every("c"))[0]).toEqual({ spent: 2_490_000 + held, held: 0 });
    });
  });

  describe("a class heard through the server", () => {
    const hear = (seconds: number, who = "a") => post(wav(seconds), { route: "lecture-stt", who });
    it("in paragraphs, counted in the month at its price; what fails costs nothing", async () => {
      expect(await (await hear(120)).json()).toEqual({ ok: true, text: "hi" });
      expect(voice[0].url).toMatch(/paragraphs=true/);
      expect(voice[0].url).not.toMatch(/keyterm/);
      expect(await settled()).toMatchObject([{ spent: 9600, held: 0 }]);
      speaks = 500;
      expect((await hear(120)).status).toBe(502);
      expect(await settled()).toMatchObject([{ spent: 9600, held: 0 }]);
      expect((await hear(301)).status).toBe(413);
      expect((await post(new Uint8Array(9000), { route: "lecture-stt" })).status).toBe(400);
    });
    it("300 minutes a month, also when many pieces come at once; then no more, with words", async () => {
      await hear(1);
      await Promise.all(after);
      await pg.sql(`update public.spend_calls set cost_micros = ${290 * 60 * 80}`);
      const all = await Promise.all(Array.from({ length: 8 }, () => hear(120)));
      expect(all.filter((r) => r.status === 200)).toHaveLength(5);
      const no = all.find((r) => r.status !== 200)!;
      expect([no.status, await no.json()]).toEqual([429, expect.objectContaining({ error: "lecture_limit", text: expect.stringMatching(/this month's AI.*starts again/) })]);
      expect((await post(ask())).status).toBe(200);
    });
    it("no room in the month, and a guest: refused with words, and nothing is asked", async () => {
      await spend(6_000_000);
      expect(await (await hear(10)).json()).toMatchObject({ error: "month_limit", text: expect.any(String) });
      await pg.sql(`insert into public.usage (user_id, kind, amount) values ('${id("b")}', 'lecture', 200)`);
      expect(await (await hear(10, "b")).json()).toMatchObject({ error: "lecture_limit", text: expect.stringMatching(/today/) });
      emails.c = "";
      guests = "c";
      expect(await (await hear(10, "c")).json()).toMatchObject({ error: "lecture_limit", text: expect.stringMatching(/Sign in with your email/) });
      expect(voice).toEqual([]);
    });
  });

  it("a listening pass: none when the month is used up, also for an account that is made again; none when that can't be looked up", async () => {
    const pass = (who = "a") => post("{}", { route: "deepgram-token", who });
    expect(await (await pass()).json()).toEqual({ access_token: "t", expires_in: 600 });
    await spend(6_000_000);
    const no = await pass();
    expect([no.status, await no.json()]).toEqual([429, expect.objectContaining({ error: "month_limit", text: expect.stringMatching(/this month's AI for talking\. Type to me/) })]);
    expect(await pg.sql("select amount from public.usage where kind = 'deepgram_token'")).toBe("1");
    await pg.asUser("a", `select public.spend_keep('${id("a")}', '${await accountCore.emailMark("service", "a@x.edu")}')`, "service_role");
    emails.b = "a@x.edu";
    expect((await pass("b")).status).toBe(429);
    down = "spend_state";
    expect((await pass("c")).status).toBe(500);
    expect(voice).toHaveLength(1);
  });

  describe("big jobs, with today's numbers", () => {
    beforeAll(() => pg.sql("update public.spend_limits set monthly_micros = 9000000, every_micros = 1000000, every_day_micros = 200000, loose_day_micros = 3000000 where plan = 'pro'"));
    beforeEach(() => pg.sql("update public.profiles set plan = 'pro'"));
    const J = "11111111-2222-4333-8444-55555555555", job = async (b: object, who = "a") => { const r = await post(b, { route: "job", who }); return { status: r.status, ...(await r.json()) }; };
    const open = (n: number, o: object = {}, who = "a") => job({ op: "open", id: `${J}${n}`, kind: "homework", size: 20, ...o }, who), end = (n: number, how = "failed", who = "a") => job({ op: "end", id: `${J}${n}`, how }, who);
    it("open, run, fail: the header says it counted, the student has it all back, and we know what it cost", async () => {
      expect(await open(1)).toMatchObject({ status: 200, ok: true, id: `${J}1`, month: { percent: 0, level: "ok" } });
      ai = answer({ input_tokens: 5000, output_tokens: 9000 });
      const res = await post(ask({ max_tokens: 12_000 }), { job: `${J}1`.toUpperCase(), what: "homework" });
      expect([res.status, res.headers.get("x-milo-job")]).toEqual([200, "in"]);
      ai = stream([START, WORDS, END]);
      const s = await post(ask({ stream: true }), { job: `${J}1` });
      expect(s.headers.get("x-milo-job")).toBe("in");
      await s.text();
      expect((await settled())[0].spent).toBe(104_000);
      expect(await end(1)).toMatchObject({ status: 200, ok: true, how: "failed", given: "all", text: expect.stringMatching(/didn't use any of your month/), month: { percent: 0 } });
      expect(await end(1)).toMatchObject({ ok: true, given: "all" });
      expect((await pg.month("a"))[0].spent).toBe(0);
      expect(await pg.sql("select back_own from public.spend_months")).toBe("104000");
      expect((await post(ask(), { job: `${J}1` })).headers.get("x-milo-job")).toBeNull(); // (over: a call like any other)
      expect(await open(1)).toMatchObject({ ok: false, why: "used" });
    });
    it("not enough room: how much of it fits, that much starts, and never a dollar in any answer", async () => {
      await spend(8_670_000);
      const no = await open(1);
      expect(no).toMatchObject({ status: 200, ok: false, why: "room", fits: 12, unit: "problems", text: expect.stringMatching(/the first 12 problems/), resets: expect.stringMatching(/-01$/) });
      expect(await open(2, { size: no.fits })).toMatchObject({ ok: true });
      const busy = await open(3, { size: 1 });
      expect(busy).toMatchObject({ ok: false, why: "busy" });
      expect(busy.fits).toBeUndefined();
      const u = await (await post({}, { route: "usage" })).json();
      expect(u).toMatchObject({ left: { homework: 0, paper: 0 }, month: { percent: 96 } });
      expect(JSON.stringify([no, busy, u, await end(2)])).not.toMatch(/micros|spent|"limit"|held|reserved|cover|fund|usual|room_|stop|free|\$/);
      await spend(0);
      expect((await (await post({}, { route: "usage" })).json()).left).toMatchObject({ homework: 102, paper: 25 });
      // a job that runs keeps its room: that much less is left
      await open(4);
      expect((await (await post({}, { route: "usage" })).json()).left.homework).toBeLessThan(102 - 2);
    });
    it("pages go along: one problem of a homework on 36 screens has room for reading them all, and its first call runs", async () => {
      await spend(8_450_000);
      expect(await open(1, { size: 1, pages: 36 })).toMatchObject({ ok: false, why: "room" });
      expect(await open(2, { size: 1 })).toMatchObject({ ok: true }); // (nobody said how many: then it runs as long as the month has room)
      count = () => new Response(JSON.stringify({ input_tokens: 104_400 }));
      const pic = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" }, cache_control: { type: "ephemeral" } };
      expect((await post(ask({ max_tokens: 12_000, messages: [{ role: "user", content: [pic] }] }), { job: `${J}2` })).status).toBe(200);
    });
    it("an account that is being deleted starts nothing, and hears why", async () => {
      await pg.asUser("a", `select public.spend_keep('${id("a")}', '${"d".repeat(64)}')`, "service_role");
      const no = await post(ask());
      expect([no.status, await no.json()]).toEqual([403, { error: "closing", text: expect.stringMatching(/being deleted/) }]);
      expect(await open(1)).toMatchObject({ ok: false, why: "closing", text: expect.stringMatching(/being deleted/) });
      expect(sent).toEqual([]);
    });
    it("while a job keeps the last room another big call waits, without holding the line; a question is answered at once", async () => {
      await spend(8_520_000);
      expect((await open(1)).ok).toBe(true);
      const from = Date.now(), no = await post(ask({ max_tokens: 12_000 }));
      expect([no.status, no.headers.get("retry-after"), (await no.json()).error]).toEqual([200, null, undefined]); // (the small one, past 90%, still fits)
      expect(sent[0].body.model).toBe("claude-haiku-5-5");
      const pic = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
      const wait = await post(ask({ max_tokens: 12_000, messages: [{ role: "user", content: [pic] }] }));
      expect([wait.status, wait.headers.get("retry-after"), (await wait.json()).error]).toEqual([429, "10", "busy"]);
      expect(Date.now() - from).toBeLessThan(5000);
      ai = stream([START, WORDS, END]);
      expect((await post(quick())).status).toBe(200);
      const res = await post(ask({ max_tokens: 12_000 }), { job: `${J}1` });
      expect([res.status, sent.at(-1)!.body.model]).toEqual([200, "claude-sonnet-5-5"]);
    }, 60_000);
    it("a project day of $1.50 on Pro stays on the strong AI to its end, also from 82% to 99% of the month and past the daily count", async () => {
      ai = answer({ input_tokens: 2500, output_tokens: 2000 }); // 2.5 cents
      for (let i = 0; i < 60; i++) expect((await post(ask({ max_tokens: 6000 }))).status).toBe(200); // (without a job, early in the month)
      expect((await settled())[0].spent).toBe(1_500_000);
      await spend(7_400_000);
      await pg.sql("update public.usage set amount = 1500 where kind = 'claude'");
      for (let n = 1; n <= 5; n++) {
        const o = await open(n, { kind: "deck", size: 10 });
        expect(o.ok, JSON.stringify(o)).toBe(true);
        for (let i = 0; i < 12; i++) expect((await post(ask({ max_tokens: 6000 }), { job: `${J}${n}` })).status).toBe(200);
        await Promise.all(after);
        expect(await end(n, "done")).toMatchObject({ ok: true, given: "none" });
      }
      expect((await settled())[0].spent).toBe(8_900_000);
      expect(sent).toHaveLength(120);
      expect(new Set(sent.map((s) => s.body.model))).toEqual(new Set(["claude-sonnet-5-5"]));
      expect(await pg.sql("select count(*) from public.spend_calls where bucket = 'every'")).toBe("0");
    }, 60_000);
    it("a loop outside a job stops at a third of the month, in clear words of its own; a big job and a question still go", async () => {
      ai = answer({ input_tokens: 10_000, output_tokens: 8000 }); // 10 cents
      let n = 0, last!: Response;
      for (; n < 60; n++) if ((last = await post(ask({ max_tokens: 9000 }), { what: "homework" })).status !== 200) break; else await Promise.all(after);
      expect(n).toBe(30);
      expect((await settled())[0].spent).toBe(3_000_000);
      const said = await last.json();
      expect([last.status, last.headers.get("retry-after"), said]).toEqual([429, null, { error: "limit", why: "day_money", text: expect.stringMatching(/today's limit outside big jobs.*still work, and so do quick questions\. The rest starts again (today|tomorrow) at [67] PM Texas time\.$/) }]);
      expect(outOfAI(said.text)).toBe(true);
      expect((await open(1)).ok).toBe(true);
      expect((await post(ask({ max_tokens: 9000 }), { job: `${J}1` })).status).toBe(200);
      ai = stream([START, WORDS, END]);
      expect((await post(chat())).headers.get("x-milo-everyday")).toBe("on");
      expect(sent.at(-1)!.body.model).toBe("claude-haiku-5-5");
    }, 60_000);
    it("a runaway job is stopped by the server, says so, and costs the student nothing", async () => {
      await open(1);
      ai = answer({ input_tokens: 10_000, output_tokens: 8000 }); // 10 cents
      let last: Response | null = null, n = 0;
      for (; n < 50; n++) if ((last = await post(ask({ max_tokens: 12_000 }), { job: `${J}1` })).status !== 200) break; else await Promise.all(after);
      expect(n).toBe(13); // (a homework of 20 problems is a loop at $1.22)
      expect([last!.status, last!.headers.get("retry-after"), await last!.json()]).toEqual([429, null, { error: "job_limit", text: expect.stringMatching(/bigger than it should have/) }]);
      expect(await end(1)).toMatchObject({ given: "all", month: { percent: 0 } });
      expect((await post(ask({ max_tokens: 1000 }))).status).toBe(200);
    }, 60_000);
    it("a guest is told how; a job that can't be asked for or isn't theirs changes nothing", async () => {
      await pg.guest("c");
      guests = "c";
      expect((await (await post({}, { route: "usage", who: "c" })).json()).left).toMatchObject({ homework: 4, paper: 0 });
      expect(await open(9, { size: 15 }, "c")).toMatchObject({ ok: true }); // (a whole homework can be tried)
      expect(await open(1, { kind: "paper" }, "c")).toMatchObject({ ok: false, why: "guest", text: expect.stringMatching(/Sign in with your email/) });
      for (const b of [{}, { op: "open" }, { op: "open", id: "x", kind: "homework" }, { op: "open", id: `${J}1`, kind: "nonsense" }, { op: "end", id: `${J}1` }, { op: "end", id: `${J}1`, how: "refund" }, { op: "pay", id: `${J}1` }]) expect((await job(b)).status, JSON.stringify(b)).toBe(400);
      expect((await post("{", { route: "job" })).status).toBe(400);
      expect((await post("x".repeat(9000), { route: "job" })).status).toBe(400);
      expect((await post({ op: "open" }, { route: "job", who: "x" })).status).toBe(401);
      await open(2);
      expect(await end(2, "failed", "b")).toMatchObject({ status: 200, ok: false, why: "unknown" });
      expect(await pg.sql(`select status from public.spend_jobs where user_id = '${id("a")}'`)).toBe("open");
    });
    it("an app from before, and a database from before: no word of jobs is said to either", async () => {
      await post(ask());
      await post(ask(), { job: "not-an-id" });
      expect(asked.filter(([n]) => n === "spend_hold").every(([, a]) => !("p_job" in a))).toBe(true);
      down = "spend_job";
      expect(await open(1)).toEqual({ status: 500, error: "limit_check_failed" }); // (the app does the job as it always did)
      expect((await post(ask(), { job: `${J}1` })).status).toBe(200);
    });
    it("an account made again is asked about its month before its first job too", async () => {
      await pg.asUser("a", `insert into public.spend_left (who, month, spent_micros, back_own, back_fund) values ('${await accountCore.emailMark("service", "again@x.edu")}', date_trunc('month', now() at time zone 'America/Chicago')::date, 8990000, 500000, 2000000)`, "service_role");
      emails.b = "again@x.edu";
      expect(await open(1, {}, "b")).toMatchObject({ ok: false, why: "room", month: { percent: 99 } });
    });
  });
});
