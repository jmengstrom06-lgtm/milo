// What big jobs really cost, measured with real AI on Jan 1 2027 (backend/milo/spendCore.ts, JOBS). Only the usual cost changed (a deck's went up): every other kind's room and stop are what they were, written out by hand here. The last part is about guests, whose room is
// twice the usual: it must still let the first call of a job through. The server's own code on a throwaway Postgres (skipped where there is none).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as reportCore from "../backend/milo/reportCore";
import * as roomBoard from "../backend/milo/roomBoard";
import * as roomMilo from "../backend/milo/roomMilo";
import * as spendCore from "../backend/milo/spendCore";
import { LAST } from "../src/main/monthWords";
import { pgBin } from "./helpers/roomsPg";
import { id, startSpend } from "./helpers/spendPg";

const { jobOf, roomOf, worst } = spendCore;

/** kind, size, pages, room, stop, usual before, usual now (micro-dollars). Room and stop as they were, a deck's too. */
const TABLE: [string, number, number, number, number, number, number][] = [
  ["homework", 1, 0, 140000, 420000, 15000, 11500],
  ["homework", 1, 1, 152500, 457500, 21000, 16500],
  ["homework", 1, 40, 640000, 1920000, 255000, 211500],
  ["homework", 6, 3, 177500, 532500, 58000, 44000],
  ["homework", 15, 0, 230000, 690000, 85000, 60500],
  ["homework", 15, 5, 357500, 1072500, 115000, 85500],
  ["homework", 15, 20, 740000, 2220000, 205000, 160500],
  ["homework", 30, 5, 452500, 1357500, 190000, 138000],
  ["homework", 60, 40, 1705000, 4205000, 550000, 418000],
  ["fill", 1, 1, 105000, 315000, 24000, 24000],
  ["fill", 15, 5, 345000, 1035000, 200000, 200000],
  ["fill", 30, 30, 975000, 2925000, 720000, 720000],
  ["paper", 1, 0, 702000, 2106000, 305000, 210000],
  ["paper", 5, 0, 950000, 2850000, 485000, 330000],
  ["paper", 12, 0, 1384000, 3884000, 800000, 540000],
  ["long_paper", 13, 0, 1705000, 4205000, 1116000, 1116000],
  ["long_paper", 20, 0, 2230000, 4730000, 1550000, 1550000],
  ["long_paper", 30, 0, 2980000, 5480000, 2170000, 2170000],
  ["study_set", 5, 0, 355000, 1065000, 102500, 37500],
  ["study_set", 12, 0, 558000, 1674000, 190000, 62000],
  ["study_set", 40, 10, 1470000, 3970000, 610000, 230000],
  ["practice_exam", 8, 0, 450000, 1350000, 144000, 48000],
  ["practice_exam", 10, 0, 510000, 1530000, 170000, 55000],
  ["practice_exam", 20, 0, 810000, 2430000, 300000, 90000],
  ["practice_exam", 8, 80, 1250000, 3750000, 704000, 608000],
  ["study_guide", 1, 0, 560000, 1680000, 180000, 100000],
  ["study_guide", 1, 20, 760000, 2280000, 320000, 240000],
  ["reading", 5, 0, 214500, 643500, 66000, 66000],
  ["reading", 40, 0, 596000, 1788000, 248000, 248000],
  ["reading", 100, 0, 1250000, 3750000, 560000, 560000],
  ["book", 100, 0, 1250000, 3750000, 560000, 560000],
  ["book", 300, 0, 3430000, 5930000, 1600000, 1600000],
  ["deck", 1, 0, 264000, 792000, 37000, 73000],
  ["deck", 5, 0, 320000, 960000, 65000, 125000],
  ["deck", 8, 0, 362000, 1086000, 86000, 164000],
  ["deck", 10, 0, 390000, 1170000, 100000, 190000],
  ["deck", 30, 0, 670000, 2010000, 240000, 450000],
  ["research", 1, 0, 780000, 2340000, 400000, 230000],
  ["mac_job", 8, 0, 254000, 762000, 76000, 76000],
  ["mac_job", 30, 0, 760000, 2280000, 230000, 230000],
  ["other", 1, 0, 400000, 1200000, 100000, 100000],
];
/** A deck's usual one went up, its room did not: size, room, stop. */
const DECK: [number, number, number][] = [
  [1, 264000, 792000],
  [5, 320000, 960000],
  [8, 362000, 1086000],
  [10, 390000, 1170000],
  [30, 670000, 2010000],
];
const job = (k: string, n: number, p: number) => jobOf(k, n, p)!;
const named = ([k, n, p]: [string, number, number, ...number[]]) => `${k} ${n} (${p} pages)`;

describe("the table after the measurements", () => {
  it("room and stop of every kind but a deck are what they were", () => {
    for (const r of TABLE) if (r[0] !== "deck") expect([job(r[0], r[1], r[2]).room, job(r[0], r[1], r[2]).stop], named(r)).toEqual([r[3], r[4]]);
  });
  it("a deck's room and stop are what they were, though its usual cost went up", () => {
    for (const [n, room, stop] of DECK) expect([job("deck", n, 0).room, job("deck", n, 0).stop], `deck ${n}`).toEqual([room, stop]);
  });
  it("what was not measured costs the usual it did", () => {
    for (const r of TABLE) if (["fill", "long_paper", "reading", "book", "mac_job", "other"].includes(r[0])) expect(job(r[0], r[1], r[2]).usual, named(r)).toBe(r[6]);
  });
  it.each(["homework", "paper", "study_set", "practice_exam", "study_guide", "deck", "research"])("%s: the new usual", (kind) => {
    for (const r of TABLE) if (r[0] === kind) expect(job(r[0], r[1], r[2]).usual, named(r)).toBe(r[6]);
  });
  // (homework: about 14 problems, pages not said, so the server's own guess of 5)
  it.each([
    ["homework of 14 problems", jobOf("homework", 14), 70_200],
    ["paper of 5 pages", jobOf("paper", 5), 310_000],
    ["deck of 8 slides", jobOf("deck", 8), 160_000],
    ["research report", jobOf("research"), 190_000],
    ["study guide", jobOf("study_guide"), 67_000],
    ["study set of 12", jobOf("study_set", 12), 36_000],
    ["practice exam of 10", jobOf("practice_exam", 10), 29_000],
  ] as const)("%s: what was measured is at or under the usual, and not under a third of it", (_n, j, measured) => {
    expect(j!.usual).toBeGreaterThanOrEqual(measured);
    expect(j!.usual / 3).toBeLessThanOrEqual(measured);
  });
  it("the app's copy of room by usual, one decimal", () => {
    expect(LAST).toEqual({ homework: 4.2, paper: 2.9, long_paper: 1.4, study_set: 9, practice_exam: 9, study_guide: 5.6, reading: 2.4, book: 2.1, deck: 2.1, research: 3.4, mac_job: 3.3 });
  });
});

// ---- guests ----
const S = "claude-sonnet-5-5", HALF = 500_000; // (all a guest has)
/** The most the first call of a job can hold, by the server's own price for a call of about the size the app makes (tests/jobRuns.test.ts). */
const first = (kind: string, n: number, pages: number): number => {
  const call = (base: number, maxTokens: number, searches = 0, cache: "" | "5m" = "") => worst(S, { base, cache, searches, maxTokens });
  if (kind === "homework") return call(3000 + 4784 * pages, 12_000, 0, pages ? "5m" : ""); // a group of answers, all the screens
  if (kind === "fill") return call(7000, 6000);
  if (kind === "paper" || kind === "long_paper") return call(4500, 3000); // its plan
  if (kind === "study_set" || kind === "practice_exam") return call(15_500, 6500); // one writer
  if (kind === "study_guide") return call(40_500, 8000);
  if (kind === "deck") return call(15_500, 14_000);
  if (kind === "research") return call(3500, 5000, 5);
  if (kind === "reading" || kind === "book") return call(Math.min(90, n) * 3500 + 3000, 12_000);
  if (kind === "mac_job") return call(5500, 2500);
  return call(6500, 12_000);
};

describe("a guest's room is still enough for the first call", () => {
  // Their month can have exactly the room left: then the job starts, and its first call must not be refused. Sizes where that was so already
  // before (a homework of one problem) are left out: they are not made worse by this.
  it("no kind or size that starts and gets through today is refused after it", () => {
    const refused = TABLE.flatMap((r) => {
      const [kind, n, pages, room, , before] = r, hold = first(kind, n, pages), now = roomOf(job(kind, n, pages), true), was = Math.min(room, 2 * before);
      return now > HALF || hold <= now || (was <= HALF && hold > was) ? [] : [`${named(r)}: room ${now}, first call ${hold}`];
    });
    expect(refused).toEqual([]);
  });

  describe.runIf(!!pgBin())("on the server's own code", () => {
    let pg: ReturnType<typeof startSpend>, handler: (r: Request) => Promise<Response>;
    const after: Promise<unknown>[] = [], TOKENS = 2500 + 5 * 4784;
    beforeAll(() => {
      pg = startSpend("jobs");
      const js = transformSync(readFileSync(new URL("../backend/milo/index.ts", import.meta.url), "utf8").replace(/^import [^\n]*\n/gm, ""), { loader: "ts" }).code;
      const env: Record<string, string> = { SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", ANTHROPIC_API_KEY: "test" }, eq = { eq: () => eq, then: (ok: (r: unknown) => unknown) => ok({ data: [] }) };
      const createClient = () => ({
        rpc: async (name: string, a: Record<string, unknown>) => pg.rpc(name, a).then((data) => ({ data, error: null }), (e: Error) => ({ data: null, error: { message: e.message } })),
        from: () => ({ select: () => eq }),
        auth: { getUser: async () => ({ data: { user: { id: id("a"), email: "", is_anonymous: true } }, error: null }) },
      });
      const ai = async (url: string) => Response.json(url.endsWith("/count_tokens") ? { input_tokens: TOKENS } : { content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1000, output_tokens: 500 } });
      const libs = { ...reportCore, ...roomBoard, ...roomMilo, ...spendCore };
      new Function("Deno", "createClient", "fetch", "console", "EdgeRuntime", ...Object.keys(libs), js)({ env: { get: (k: string) => env[k] }, serve: (f: typeof handler) => void (handler = f) }, createClient, ai, { error: () => {} }, { waitUntil: (p: Promise<unknown>) => void after.push(p) }, ...Object.values(libs));
    }, 60_000);
    afterAll(() => pg?.stop());
    const post = (route: string, body: unknown, job?: string) => handler(new Request(`https://x/functions/v1/milo/${route}`, { method: "POST", headers: { authorization: "Bearer token-a", "x-milo-month": "1", ...(job ? { "x-milo-job": job } : {}) }, body: JSON.stringify(body) }));

    it("a homework of 15 problems on 5 screens, with just its room left: it starts, and its first group is answered", async () => {
      await pg.clear();
      await pg.guest("a");
      const need = roomOf(jobOf("homework", 15, 5)!, true), J = randomUUID();
      await pg.sql(`insert into public.spend_months (user_id, month, spent_micros) values ('${id("a")}', date_trunc('month', now() at time zone 'America/Chicago')::date, ${HALF - need})`);
      expect(await (await post("job", { op: "open", id: J, kind: "homework", size: 15, pages: 5 })).json()).toMatchObject({ ok: true });
      const screen = { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "aGk=" } };
      const res = await post("claude", { model: S, max_tokens: 12_000, messages: [{ role: "user", content: [...Array.from({ length: 5 }, (_, i) => (i === 4 ? { ...screen, cache_control: { type: "ephemeral" } } : screen)), { type: "text", text: "Answer these 6." }] }] }, J);
      expect([res.status, res.headers.get("x-milo-job")], await res.clone().text()).toEqual([200, "in"]);
      await Promise.all(after);
    });
  });
});
