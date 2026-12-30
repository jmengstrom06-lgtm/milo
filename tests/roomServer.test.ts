// Milo's part of a study room on the server: backend/milo/index.ts itself, run here on the real rules (a throwaway Postgres).
// Stand-ins: the AI, the sign-in check, and Supabase's client (each call becomes the SQL it stands for, with the caller's own
// role, so row-level security and the column rights are the real ones). Nothing leaves this computer.
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as roomBoard from "../backend/milo/roomBoard";
import * as roomMilo from "../backend/milo/roomMilo";
import * as spendCore from "../backend/milo/spendCore";
import type { Friends, RoomView } from "../src/main/friends";
import { pgBin, startRooms, uid } from "./helpers/roomsPg";

const has = !!pgBin();
type Res = { data: unknown; error: { message: string } | null };
const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`);

describe.runIf(has)("Milo in a room, the server's own code", () => {
  let pg: ReturnType<typeof startRooms>, ann: Friends, ben: Friends, room = "", handler: (r: Request) => Promise<Response>;
  let ai: { status: number; body: unknown; during?: () => Promise<unknown> }, sentToAi: { body: Record<string, unknown> }[], allowed: boolean, used: unknown[], holds: Record<string, unknown>[], settled: Record<string, unknown>[], left: "ok" | "month_limit";

  /** The few calls index.ts makes on Supabase's client. */
  const client = (role: string, who: string) => {
    const query = (t: string) => {
      let sql = "", one = false, ins = false;
      const where: string[] = [], tail: string[] = [];
      const run = async (): Promise<Res> => {
        try {
          const out = await pg.asUser(who, ins ? sql : `select coalesce(json_agg(x), '[]') from (${sql}${where.length ? ` where ${where.join(" and ")}` : ""} ${tail.join(" ")}) x`, role);
          const rows = ins ? null : JSON.parse(out);
          return one ? (rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: "no row" } }) : { data: rows, error: null };
        } catch (e) {
          return { data: null, error: { message: (e as { code?: string }).code ?? "failed" } };
        }
      };
      const q = {
        select: (cols: string) => ((sql = `select ${cols} from public.${t}`), q),
        eq: (c: string, v: string) => (where.push(`${c} = ${lit(v)}`), q),
        order: (c: string, o: { ascending: boolean }) => (tail.push(`order by ${c} ${o.ascending ? "asc" : "desc"}`), q),
        limit: (n: number) => (tail.push(`limit ${n}`), q),
        single: () => ((one = true), q),
        insert: (r: Record<string, unknown> | Record<string, unknown>[]) => {
          const l = Array.isArray(r) ? r : [r];
          (ins = true), (sql = `insert into public.${t} (${Object.keys(l[0]).join(",")}) values ${l.map((x) => `(${Object.values(x).map(lit).join(",")})`).join(",")}`);
          return q;
        },
        then: (ok: (r: Res) => unknown, no?: (e: unknown) => unknown) => run().then(ok, no),
      };
      return q;
    };
    return {
      from: query,
      rpc: async (name: string, a: unknown) => {
        const m = { percent: left === "ok" ? 42 : 100, resets: "2027-01-01" }, x = a as Record<string, unknown>; // (the real ones: tests/spendServer.test.ts)
        if (name === "spend_hold") return holds.push(x), used.push([x.p_user, x.p_kind, x.p_amount]), { data: { ...m, state: allowed ? left : "day_limit", id: "call-1", model: x.p_model }, error: null };
        if (name === "spend_beat") return { data: null, error: null };
        if (name === "spend_settle") return settled.push(x), { data: true, error: null };
        return { data: null, error: { message: "no" } };
      },
      auth: { getUser: async (t: string) => (/^token-[abc]$/.test(t) ? { data: { user: { id: uid(t.slice(-1)) } }, error: null } : { data: null, error: { message: "bad" } }) },
    };
  };
  beforeAll(async () => {
    pg = startRooms();
    const src = readFileSync(new URL("../backend/milo/index.ts", import.meta.url), "utf8");
    const js = transformSync(src.replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
    const env: Record<string, string> = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", ANTHROPIC_API_KEY: "test" };
    const Deno = { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => void (handler = h) };
    const createClient = (_u: string, key: string, o: { global?: { headers: { Authorization: string } } }) => (key === "service" ? client("service_role", "a") : client("authenticated", o.global!.headers.Authorization.slice(-1)));
    const fetchAi = async (u: string, i: { body: string }) => {
      expect(u).toBe("https://api.anthropic.com/v1/messages");
      sentToAi.push({ body: JSON.parse(i.body) });
      await ai.during?.();
      return new Response(JSON.stringify(ai.body), { status: ai.status });
    };
    new Function("Deno", "createClient", "fetch", "console", ...Object.keys(roomMilo), ...Object.keys(roomBoard), ...Object.keys(spendCore), "rateDecision", "readCapped", "REPORT_MAX_BYTES", "validateReportBody", js)(Deno, createClient, fetchAi, { error: () => {} }, ...Object.values(roomMilo), ...Object.values(roomBoard), ...Object.values(spendCore), null, null, 0, null);
    [ann, ben] = [pg.friends("a"), pg.friends("b")];
  }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(async () => {
    [holds, settled, left] = [[], [], "ok"];
    [ai, sentToAi, allowed, used] = [{ status: 200, body: { content: [{ type: "text", text: "Think of price as a signal." }] } }, [], true, []];
    await pg.sql("delete from public.study_rooms; delete from public.study_room_code_tries");
    room = ((await ann.create("Micro", "Supply", "Ann")) as { id: string } & { ok: true }).id;
    const { code } = (await ann.invite(room)) as { code: string } & { ok: true };
    await ben.join(code, "Ben", { className: "", topic: "", friend: "" });
    await ann.letIn(room, uid("b"), true);
  });
  const ask = async (who: string, b: object) => {
    const r = await handler(new Request("https://x/functions/v1/milo/room", { method: "POST", headers: { Authorization: `Bearer token-${who}`, "x-milo-month": "1" }, body: JSON.stringify({ room_id: room, how: "ask", ...b }) }));
    return { status: r.status, ...(await r.json()) } as { status: number; ok?: boolean; error?: string };
  };
  const see = async (f: Friends) => ((await f.room(room)) as { room: RoomView } & { ok: true }).room;

  it("answers as Milo, once, for both; told what is in the room, in order; and it counts for the one who asked", async () => {
    await ann.say(room, "what is a shortage?");
    await ben.say(room, "Milo, help");
    await ann.put(room, "guide", "Part one", { piece: true, text: "Demand", n: 1 });
    expect(await ask("b", {})).toEqual({ status: 200, ok: true });
    for (const f of [ann, ben]) expect((await see(f)).lines.at(-1)).toMatchObject({ who: "milo", name: "Milo", body: "Think of price as a signal." });
    const { body } = sentToAi[0] as { body: { model: string; max_tokens: number; output_config: unknown; system: string; messages: { content: string }[] } };
    expect(body).toMatchObject({ model: "claude-sonnet-5-5", output_config: { effort: "low" } });
    const c = body.messages[0].content;
    expect(c).toContain('<room class="Micro" topic="Supply" asked_by="Ben">');
    expect(c.indexOf("what is a shortage?")).toBeLessThan(c.indexOf("Milo, help"));
    expect(c).toContain("Part one");
    expect(used).toEqual([[uid("b"), "claude", 1]]);
  });
  it("shows things on the open screen as Milo, for both, off the students' work, and reads the screen first", async () => {
    await ann.board(room, 0, [{ id: "n1", data: { t: "note", x: 60, y: 100, w: 200, h: 140, c: 2, text: "Demand slopes up" } }]);
    ai.body = { content: [{ type: "tool_use", name: "board", input: { say: "Look at the arrow.", show: [{ do: "mark", on: "s1", how: "look", text: "Which way?" }, { who: "a", do: "write", text: "Price up, buy less" }] } }] };
    expect(await ask("b", { how: "duet", view: { x: 0, y: 0, w: 1300, h: 800 }, picture: `data:image/jpeg;base64,${"A".repeat(200)}` })).toEqual({ status: 200, ok: true });
    const content = (sentToAi[0].body.messages as { content: { type: string; text?: string }[] }[])[0].content;
    expect(content.map((c) => c.type)).toEqual(["image", "text"]);
    expect(content[1].text).toContain('<screen id="s1" kind="sticky note" by="Ann">Demand slopes up</screen>');
    for (const f of [ann, ben]) {
      const { things } = (await f.board(room, 0, [])) as { ok: true; things: { who: string; data: { t: string }; m?: { a: number } }[] };
      expect(things.filter((t) => t.who === "milo").map((t) => [t.data.t, t.m?.a])).toEqual([["oval", 1], ["text", 1], ["text", 0]]);
      expect((await see(f)).lines.at(-1)).toMatchObject({ who: "milo", body: "Look at the arrow." });
    }
    await ask("b", { picture: "https://x.com/a.png" }); // not a picture of the screen: left out
    expect(typeof (sentToAi[1].body.messages as { content: unknown }[])[0].content).toBe("string");
  });
  it("someone outside, someone waiting, someone signed out: nothing, and no AI call", async () => {
    expect(await ask("c", {})).toMatchObject({ status: 403, error: "not_in_room" });
    expect(await ask("x", {})).toMatchObject({ status: 401 });
    for (const bad of [{ room_id: "1' or true" }, { how: "obey" }, { how: "over" }, { item_id: "x" }]) expect(await ask("a", bad)).toMatchObject({ status: 400 });
    expect(sentToAi).toEqual([]);
  });
  it("going over a quiz: only once both have answered, and then with both answers", async () => {
    await ann.put(room, "quiz", "Q", { questions: [{ q: "a", options: ["1", "2"] }] });
    const item = (await see(ann)).things[0].id;
    await ann.answer(item, { picks: [1] });
    expect(await ask("b", { how: "over", item_id: item })).toMatchObject({ status: 409, error: "not_ready" });
    expect(sentToAi).toEqual([]);
    await ben.answer(item, { picks: [0] });
    expect(await ask("b", { how: "over", item_id: item })).toMatchObject({ status: 200 });
    const c = (sentToAi[0].body.messages as { content: string }[])[0].content;
    expect(c).toContain('<answer by="Ann">{"picks":[1]}');
    expect(c).toContain('<answer by="Ben">{"picks":[0]}');
  });
  it("out of answers for today, the AI down, an empty answer: said, and nothing written", async () => {
    allowed = false;
    expect(await ask("a", {})).toMatchObject({ status: 429, error: "limit" });
    allowed = true;
    ai = { status: 529, body: {} };
    expect(await ask("a", {})).toMatchObject({ status: 502, error: "ai_failed" });
    ai = { status: 200, body: { content: [{ type: "thinking", thinking: "x" }] } };
    expect(await ask("a", {})).toMatchObject({ status: 502 });
    expect((await see(ann)).lines).toEqual([]);
  });
  it("each answer is held before and settled after at what it cost; none left this month: said, and no AI call", async () => {
    ai.body = { content: [{ type: "text", text: "Yes." }], usage: { input_tokens: 1000, output_tokens: 100 } };
    await ask("b", {});
    expect(holds).toMatchObject([{ p_user: uid("b"), p_feature: "room", p_model: "claude-sonnet-5-5", p_small_model: "claude-haiku-5-5" }]);
    expect(settled).toMatchObject([{ p_id: "call-1", p_status: "done", p_cost: 3000 }]);
    ai = { status: 529, body: {} };
    await ask("b", {});
    expect(settled[1]).toMatchObject({ p_status: "released", p_cost: 0 });
    left = "month_limit";
    expect(await ask("b", {})).toMatchObject({ status: 429, error: "month_limit", resets: "2027-01-01" });
    expect(sentToAi).toHaveLength(2);
  });
  it("they left while he was thinking: his answer is not written", async () => {
    ai.during = () => ben.leave(room);
    expect(await ask("b", {})).toMatchObject({ status: 403, error: "not_in_room" });
    expect((await see(ann)).lines).toEqual([]);
  });
});
