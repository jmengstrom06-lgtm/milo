// The plans, whole jobs, and a failed job that costs the student nothing, in the database itself on a real Postgres
// (supabase/migrations/20270103000000_plans_jobs.sql). The rule every test here is about: what one student really costs us in a month
// (billed) is never more than plan + everyday lane + $0.50 + $2, whatever is asked, repeated or lied about.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leftOf } from "../backend/milo/spendCore";
import { pgBin } from "./helpers/roomsPg";
import { EVERYDAY, id, JOBS_SQL, startSpend } from "./helpers/spendPg";
import { startSync } from "./helpers/syncPg";

const MON = "date_trunc('month', now() at time zone 'America/Chicago')::date";
const PLAN = { go: [3_000_000, 750_000, 150_000], pro: [9_000_000, 1_000_000, 200_000], max: [17_000_000, 1_500_000, 300_000] } as const;
const COVER = 500_000, FUND = 2_000_000;
type Books = { month: string; spent: number; held: number; every: number; every_held: number; own: number; fund: number };

describe.runIf(!!pgBin())("plans and jobs, in the database", () => {
  let pg: ReturnType<typeof startSpend>;
  // (the brake on a day outside jobs is off here, or no test could use up a month: it has its own tests below)
  const brake = (on: boolean) => pg.sql(`update public.spend_limits set loose_day_micros = ${on ? "greatest(500000, monthly_micros / 3)" : "0"} where plan in ('go', 'pro', 'beta', 'max')`);
  let asMade = "";
  beforeAll(async () => {
    pg = startSpend("jobs");
    asMade = await pg.sql("select string_agg(plan || '=' || coalesce(loose_day_micros::text, '-'), ' ' order by plan) from public.spend_limits");
    await brake(false);
  }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(async () => void (await pg.clear(), await plan("a", "pro")));
  const plan = (n: string, p: string) => pg.sql(`update public.profiles set plan = '${p}' where id = '${id(n)}'`);
  const hold = (n: string, held: number, job: string | null = null, o = {}) => pg.rpc("spend_hold", { p_user: id(n), p_feature: "claude", p_model: "sonnet", p_held: held, p_small_model: "haiku", p_small_held: Math.min(held, 1000), p_most_open: 1000, p_kind: "claude", p_amount: 1, p_job: job, ...o });
  const small = (n: string, held: number, o = {}) => hold(n, held, null, { p_model: "haiku", p_small_model: null, p_small_held: null, p_every_held: held, p_every_first: true, ...o });
  const settle = (call: string, cost: number, status = "done") => pg.rpc("spend_settle", { p_id: call, p_status: status, p_cost: cost, p_in: 1, p_out: 2, p_read: 3, p_write: 4, p_searches: 0 });
  const open = (n: string, ceiling: number, o: { id?: string; kind?: string; usual?: number; stop?: number } = {}) => { const x = o.id ?? randomUUID(); return pg.rpc("spend_job_open", { p_user: id(n), p_id: x, p_kind: o.kind ?? "homework", p_size: 15, p_usual: o.usual ?? 1, p_room: ceiling, p_stop: o.stop ?? 2 * ceiling }).then((r) => ({ ...r, job: x })); };
  const end = (n: string, job: string, how = "failed") => pg.rpc("spend_job_end", { p_user: id(n), p_id: job, p_how: how });
  const spend = async (n: string, cost: number, job: string | null = null) => { const h = await hold(n, cost, job); expect(h.state).toBe("ok"); await settle(h.id, cost); return h; };
  /** A job that ran and cost this much. */
  const ran = async (n: string, cost: number, kind = "homework") => { const j = await open(n, cost + 1, { kind }); expect(j.state).toBe("ok"); await spend(n, cost, j.job); return j.job; };
  const set = (n: string, spent: number) => pg.sql(`insert into public.spend_months (user_id, month, spent_micros) values ('${id(n)}', ${MON}, ${spent}) on conflict (user_id, month) do update set spent_micros = ${spent}`);
  const books = async (n: string) => JSON.parse(await pg.sql(`select coalesce(json_agg(json_build_object('month', month, 'spent', spent_micros, 'held', held_micros, 'every', every_spent, 'every_held', every_held, 'own', back_own, 'fund', back_fund) order by month), '[]') from public.spend_months where user_id = '${id(n)}'`)) as Books[];
  const now = async (n: string) => (await books(n)).at(-1)!;
  const billed = (b: Books) => b.spent + b.every + b.own + b.fund;
  const fund = () => pg.sql("select coalesce(sum(spent_micros), 0) from public.spend_fund").then(Number);
  /** Each month of each student is the sum of its calls, and the fund is the sum of what it gave. */
  const balanced = async () => {
    expect(await pg.sql(`select count(*) from public.spend_months m, lateral (select coalesce(sum(cost_micros) filter (where bucket = 'month' and status <> 'held'), 0) as cost, coalesce(sum(held_micros) filter (where bucket = 'month' and status = 'held'), 0) as held,
      coalesce(sum(cost_micros) filter (where bucket = 'every' and status <> 'held'), 0) as every, coalesce(sum(back_own), 0) as own, coalesce(sum(back_fund), 0) as fund from public.spend_calls c where c.user_id = m.user_id and c.month = m.month) s
      where (m.spent_micros + m.back_own + m.back_fund, m.held_micros, m.every_spent, m.back_own, m.back_fund) is distinct from (s.cost, s.held, s.every, s.own, s.fund)`)).toBe("0");
    expect(await pg.sql(`select count(*) from public.spend_fund f where f.spent_micros <> (select coalesce(sum(back_fund), 0) from public.spend_calls c where c.month = f.month)`)).toBe("0");
    expect(await pg.sql("select count(*) from public.spend_calls where back_own + back_fund > coalesce(cost_micros, 0)")).toBe("0");
  };
  const midnight = () => pg.sql([1000, -999].map((n) => ["calls", "months", "fund"].map((t) => `update public.spend_${t} set month = month - interval '${n} months';`).join(" ")).join(" ") + "update public.spend_jobs set ended_at = ended_at - interval '32 days'"); // (in two steps: no two rows on one month on the way)
  const quiet = (minutes: number) => pg.sql(`update public.spend_calls set at = at - interval '${minutes} minutes'; update public.spend_jobs set last_at = last_at - interval '${minutes} minutes', opened_at = opened_at - interval '${minutes} minutes'`);

  // ---------- A. plans ----------
  it.each(Object.entries(PLAN))("%s stops exactly at its own limit, also with 60 calls at once; its everyday lane too", async (p, [month, every, day]) => {
    await plan("a", p);
    const piece = month / 40, all = await Promise.all(Array.from({ length: 60 }, () => hold("a", piece, null, { p_small_model: null, p_small_held: null })));
    expect([all.filter((r) => r.state === "ok").length, all.filter((r) => r.state === "busy").length]).toEqual([40, 20]);
    await Promise.all(all.filter((r) => r.id).map((r) => settle(r.id, piece)));
    expect(await now("a")).toMatchObject({ spent: month, held: 0 });
    expect(await hold("a", 1)).toMatchObject({ state: "month_limit", percent: 100, limit: month, every: "on", every_limit: every, day_limit: day });
    // a fifth of the lane a day, all of it a month
    for (let d = 0; d < 7; d++) {
      const start = (await now("a")).every, big = await small("a", 6000);
      if (!big.id || big.bucket !== "every") break;
      await settle(big.id, Math.min(day - 24_000, Math.max(0, every - start - 24_000))); // (most of the day in one go)
      for (;;) {
        const got = (await Promise.all(Array.from({ length: 6 }, () => small("a", 6000)))).filter((r) => r.state === "ok");
        if (!got.length) break;
        expect(got.length).toBeLessThanOrEqual(3);
        await Promise.all(got.map((r) => settle(r.id, 6000)));
      }
      const got = (await now("a")).every - start;
      expect(got).toBeLessThanOrEqual(day);
      if (d < 4) expect(got).toBeGreaterThan(day - 12_000);
      await pg.sql("update public.spend_calls set at = at - interval '1 day' where bucket = 'every'"); // (the next day)
    }
    const { every: used } = await now("a");
    expect(used).toBeLessThanOrEqual(every);
    expect(used).toBeGreaterThan(every - 6001);
    expect((await small("a", 6000)).every).toBe("out");
  }, 300_000);

  it("every plan has every kind of daily count, and the test accounts have Pro's", async () => {
    expect(await pg.sql("select count(*) from (select distinct plan from public.plan_limits where plan <> 'guest') p cross join (select distinct kind from public.plan_limits) k left join public.plan_limits l on l.plan = p.plan and l.kind = k.kind where l.daily_limit is null")).toBe("0");
    expect(await pg.sql("select string_agg(plan || '=' || daily_limit, ' ' order by plan) from public.plan_limits where kind = 'deepgram_token'")).toBe("beta=60 dev=5000 go=60 guest=24 max=60 pro=60");
    const of = (p: string) => pg.sql(`select string_agg(kind || daily_limit, ',' order by kind) || (select monthly_micros || '/' || every_micros || '/' || every_day_micros from public.spend_limits where plan = '${p}') from public.plan_limits where plan = '${p}'`);
    expect(await of("beta")).toBe(await of("pro"));
    for (const p of ["go", "pro", "max", "beta"]) {
      await plan("a", p);
      for (const k of ["claude", "tts_chars", "stt", "deepgram_token", "everyday", "lecture", "job"]) expect(await pg.rpc("bump_usage", { p_user: id("a"), p_kind: k, p_amount: 1 }), `${p} ${k}`).toBe(true);
    }
  });

  it("moving up keeps what was used and adds the new room; moving down never goes over 100% or below nothing", async () => {
    await plan("a", "go");
    await spend("a", 2_700_000);
    expect(await hold("a", 400_000, null, { p_small_model: null, p_small_held: null })).toMatchObject({ state: "month_limit", percent: 90 });
    await plan("a", "pro");
    expect(await hold("a", 400_000)).toMatchObject({ state: "ok", model: "sonnet", percent: 30, spent: 2_700_000, limit: 9_000_000 });
    await plan("a", "max");
    await spend("a", 5_000_000);
    await plan("a", "go");
    const s = await pg.rpc("spend_state", { p_user: id("a") });
    expect(s).toMatchObject({ percent: 100, spent: 7_700_000, limit: 3_000_000 });
    expect(Object.values(leftOf(Math.max(0, s.limit - s.spent))).every((n) => n === 0)).toBe(true);
    expect((await hold("a", 1)).state).toBe("month_limit");
    expect(await open("a", 1)).toMatchObject({ state: "room", free: 0 });
  });

  // ---------- B. room for a whole job ----------
  it("a job keeps its whole ceiling: twenty at once can't start on the same last room, and other calls leave it alone", async () => {
    await set("a", 7_000_000);
    const all = await Promise.all(Array.from({ length: 20 }, () => open("a", 700_000)));
    expect(all.filter((r) => r.state === "ok")).toHaveLength(2);
    expect(all.filter((r) => r.state === "busy")).toHaveLength(18);
    expect(all.find((r) => r.state === "busy")).toMatchObject({ free: 600_000 });
    const [j] = all.filter((r) => r.state === "ok");
    expect(await hold("a", 600_001, null, { p_small_model: null, p_small_held: null })).toMatchObject({ state: "busy", why: "job" });
    expect(await hold("a", 600_001, null, { p_every_held: 5000 })).toMatchObject({ state: "ok", bucket: "every" }); // (a question doesn't wait for a job)
    expect(await hold("a", 600_000)).toMatchObject({ state: "ok", bucket: "month" });
    expect(await hold("a", 700_000, j.job)).toMatchObject({ state: "ok", job: true, model: "sonnet" }); // (what is kept is there)
    await end("a", j.job, "done");
    expect((await open("a", 9_000_001)).state).toBe("room");
  });
  it("the same id again: the same yes, one job, no second room; an id that ended starts nothing", async () => {
    const x = randomUUID(), all = await Promise.all(Array.from({ length: 8 }, () => open("a", 1_000_000, { id: x })));
    expect(new Set(all.map((r) => r.state))).toEqual(new Set(["ok"]));
    expect(await pg.rpc("spend_state", { p_user: id("a") })).toMatchObject({ reserved: 1_000_000 });
    expect(await pg.sql("select amount from public.usage where kind = 'job'")).toBe("1");
    await end("a", x, "done");
    expect((await open("a", 1_000_000, { id: x })).state).toBe("used");
    expect((await open("b", 1_000_000, { id: x })).state).toBe("ok"); // (another student's id: their own job, and nothing is told)
  });
  it("a job runs on the strong model to its end: past 90%, past the daily count, and never in the everyday lane", async () => {
    await set("a", 8_000_000);
    const { job } = await open("a", 1_000_000);
    await pg.sql(`insert into public.usage (user_id, kind, amount) values ('${id("a")}', 'claude', 1500)`);
    for (let i = 0; i < 9; i++) {
      const h = await hold("a", 100_000, job, { p_every_held: 5000, p_every_first: true });
      expect(h).toMatchObject({ state: "ok", model: "sonnet", bucket: "month", job: true });
      await settle(h.id, 100_000);
    }
    expect((await pg.rpc("spend_state", { p_user: id("a") })).percent).toBe(98);
    await end("a", job, "done");
    expect(await hold("a", 1, null)).toMatchObject({ state: "day_limit" });
  });
  it("one call alone always runs, however much it may cost, while the job is under its stop and the month has room", async () => {
    // (quiz prep with two PDFs, one problem of a 36 screen homework: the first call can hold more than the whole job was thought to need)
    const { job } = await open("a", 100_000, { stop: 300_000 }), h = await hold("a", 626_000, job);
    expect(h).toMatchObject({ state: "ok", job: true, model: "sonnet" });
    expect((await hold("a", 1, job)).state).toBe("busy"); // (beside it nothing more)
    await settle(h.id, 299_999);
    const last = await hold("a", 626_000, job);
    expect(last.state).toBe("ok");
    await settle(last.id, 1);
    expect(await hold("a", 1, job)).toMatchObject({ state: "job_limit", job: true });
  });
  it("past its room it goes on with what nobody else keeps, up to its stop; at the very end of the month there is only what it keeps", async () => {
    const { job } = await open("a", 300_000, { stop: 600_000 });
    const five = await Promise.all(Array.from({ length: 5 }, () => hold("a", 200_000, job)));
    expect(five.map((r) => r.state).sort()).toEqual(["busy", "busy", "ok", "ok", "ok"]); // (together no more than its stop)
    for (const r of five.filter((x) => x.id)) await settle(r.id, 150_000);
    const on = await hold("a", 200_000, job);
    expect(on.state).toBe("ok"); // (450,000 spent, 300,000 was its room)
    await settle(on.id, 150_000);
    expect((await hold("a", 1, job)).state).toBe("job_limit");
    await pg.clear();
    await set("a", 1_700_000);
    await plan("a", "go");
    const last = await open("a", 1_000_000), other = await open("a", 300_000);
    expect([last.state, other.state]).toEqual(["ok", "ok"]);
    const h = await hold("a", 900_000, last.job);
    expect((await hold("a", 200_000, last.job)).state).toBe("busy");
    await settle(h.id, 50_000);
    expect((await hold("a", 200_000, last.job)).state).toBe("ok");
    expect((await hold("a", 300_000, other.job)).state).toBe("ok");
  });
  it("a runaway job of 200 calls, 20 at a time: never more than its stop and one call", async () => {
    const { job } = await open("a", 400_000, { stop: 800_000 });
    let ok = 0;
    for (let i = 0; i < 10; i++) {
      const all = (await Promise.all(Array.from({ length: 20 }, () => hold("a", 60_000, job)))).filter((r) => r.id);
      await Promise.all(all.map((r) => settle(r.id, 60_000)));
      ok += all.length;
    }
    expect(ok * 60_000).toBeGreaterThanOrEqual(800_000);
    expect(ok * 60_000).toBeLessThan(860_000);
    expect((await hold("a", 60_000, job)).state).toBe("job_limit");
    expect(await end("a", job)).toMatchObject({ given: "all" });
    expect(await now("a")).toMatchObject({ spent: 0, held: 0 });
    await balanced();
  }, 60_000);
  it("nobody ends it: its room is free again 20 minutes after its last call; it goes on when the room is still there", async () => {
    await set("a", 7_000_000);
    const { job } = await open("a", 1_500_000);
    expect((await open("a", 1_000_000)).state).toBe("busy");
    await quiet(19);
    expect((await open("a", 1_000_000)).state).toBe("busy");
    await quiet(2);
    expect(await pg.rpc("spend_state", { p_user: id("a") })).toMatchObject({ reserved: 0 });
    expect(await hold("a", 10, job)).toMatchObject({ state: "ok", job: true });
    expect(await pg.rpc("spend_state", { p_user: id("a") })).toMatchObject({ reserved: 1_499_990 });
    await quiet(21);
    const next = await open("a", 1_000_000);
    expect(next.state).toBe("ok");
    // the same id asked again: its room is gone, so it isn't a yes; once the other one is over it takes it again
    expect((await open("a", 1_500_000, { id: job })).state).toBe("busy");
    await end("a", next.job, "stopped");
    expect((await open("a", 1_500_000, { id: job })).state).toBe("ok");
    expect(await pg.rpc("spend_state", { p_user: id("a") })).toMatchObject({ reserved: 1_499_990 });
    await quiet(21);
    await set("a", 8_000_000);
    expect((await open("a", 1_500_000, { id: job })).state).toBe("room");
    await set("a", 7_000_010);
    next.job = (await open("a", 1_000_000)).job;
    expect(await hold("a", 10, job)).toMatchObject({ state: "ok", job: true }); // (still its own, but the room is another one's now)
    expect(await hold("a", 1_000_000, next.job)).toMatchObject({ state: "ok" });
    await pg.sql(`update public.spend_jobs set opened_at = now() - interval '25 hours' where id = '${job}'`);
    expect(await hold("a", 10, job)).toMatchObject({ state: "ok", job: false });
    expect(await end("a", job)).toMatchObject({ state: "ended", given: "none" });
  });
  it("a job that isn't there, isn't open or isn't theirs: a call like any other", async () => {
    const theirs = await open("b", 100_000), mine = await open("a", 100_000);
    await end("a", mine.job, "stopped");
    for (const x of [randomUUID(), theirs.job, mine.job]) {
      const h = await hold("a", 1000, x);
      expect(h).toMatchObject({ state: "ok", job: false });
      expect(await pg.sql(`select coalesce(job::text, '-') from public.spend_calls where id = '${h.id}'`)).toBe("-");
    }
    expect(await pg.sql(`select status from public.spend_jobs where user_id = '${id("b")}'`)).toBe("open");
  });
  it("1,000 jobs opened: six keep room at once, 100 a day; quiet ones don't count", async () => {
    const all = await Promise.all(Array.from({ length: 40 }, () => open("a", 1000)));
    expect(all.filter((r) => r.state === "ok")).toHaveLength(6);
    expect(all.find((r) => r.state === "busy")).toMatchObject({ free: 0 });
    // the rest in one go inside the database: 960 more, none ended, each long quiet
    const states = await pg.sql(`do $$ begin for i in 1..960 loop update public.spend_jobs set last_at = now() - interval '1 hour'; perform public.spend_job_open('${id("a")}', gen_random_uuid(), 'deck', 1, 1, 1000, 1000); end loop; end $$; select count(*) from public.spend_jobs`);
    expect(states).toBe("100");
    await pg.sql("update public.spend_jobs set last_at = now() - interval '1 hour'");
    expect((await open("a", 1000)).state).toBe("day");
    expect(await now("a")).toMatchObject({ spent: 0, held: 0 });
    expect((await hold("a", 1000)).state).toBe("ok");
  }, 60_000);
  it("the plan changes while a job runs: down, and it holds nothing the plan doesn't have; up, and it goes on", async () => {
    await spend("a", 2_500_000);
    const { job } = await open("a", 1_000_000);
    const h = await hold("a", 400_000, job);
    await plan("a", "go");
    expect((await hold("a", 200_000, job)).state).toBe("busy");
    await settle(h.id, 400_000);
    expect((await hold("a", 200_000, job)).state).toBe("month_limit");
    expect((await hold("a", 100_000, job)).state).toBe("ok");
    await plan("a", "max");
    expect((await hold("a", 200_000, job)).state).toBe("ok");
    expect((await end("a", job)).given).toBe("all");
  });

  // ---------- C. a failed job ----------
  it("done and stopped pay; failed is given back, once, and what we were billed stays as it was", async () => {
    for (const how of ["done", "stopped"]) expect(await end("a", await ran("a", 100_000), how)).toMatchObject({ state: "ended", how, given: "none" });
    const j = await ran("a", 100_000), before = billed(await now("a"));
    expect(await end("a", j)).toMatchObject({ how: "failed", given: "all", spent: 200_000 });
    expect(await end("a", j)).toMatchObject({ how: "failed", given: "all", spent: 200_000 }); // (asked again: the same words, nothing twice)
    expect(await end("a", j, "done")).toMatchObject({ how: "failed" });
    expect(await now("a")).toMatchObject({ spent: 200_000, own: 100_000, fund: 0 });
    expect(billed(await now("a"))).toBe(before);
    await balanced();
  });
  it("first done, then \"failed\" after all: no", async () => {
    const j = await ran("a", 100_000);
    await end("a", j, "done");
    expect(await end("a", j, "failed")).toMatchObject({ how: "done", given: "none", spent: 100_000 });
  });
  it("20 ends at the same moment, with settles between them: given back once", async () => {
    const { job } = await open("a", 1_000_000), calls = await Promise.all(Array.from({ length: 6 }, () => hold("a", 50_000, job)));
    await Promise.all([...Array.from({ length: 20 }, () => end("a", job)), ...calls.flatMap((c) => [settle(c.id, 50_000), settle(c.id, 50_000)])]);
    expect(await now("a")).toMatchObject({ spent: 0, held: 0, own: 300_000, fund: 0 });
    await balanced();
  }, 30_000);
  it("made-up ids, another student's job, a job without a call: nothing", async () => {
    const theirs = await ran("b", 300_000);
    await spend("a", 200_000);
    expect(await end("a", theirs)).toMatchObject({ state: "unknown", spent: 200_000 });
    expect(await end("a", randomUUID())).toMatchObject({ state: "unknown" });
    expect(await now("b")).toMatchObject({ spent: 300_000, own: 0 });
    expect(await end("a", (await open("a", 100_000)).job)).toMatchObject({ state: "ended" });
    expect(await now("a")).toMatchObject({ spent: 200_000, own: 0, fund: 0 });
    await expect(end("a", theirs, "refund")).rejects.toThrow(/bad_end/);
    await expect(open("a", -1)).rejects.toThrow(/bad_job/);
  });
  it("it ends while calls still run: they are given back as they end, also one nobody came back for, and no new one gets in", async () => {
    const { job } = await open("a", 900_000), [x, y] = [await hold("a", 200_000, job), await hold("a", 200_000, job)];
    await pg.rpc("spend_beat", { p_id: y.id, p_micros: 150_000 });
    expect(await end("a", job)).toMatchObject({ given: "all" });
    expect(await hold("a", 1000, job)).toMatchObject({ job: false });
    await settle(x.id, 120_000);
    expect(await now("a")).toMatchObject({ spent: 0, own: 120_000 });
    await quiet(16);
    await pg.rpc("spend_state", { p_user: id("a") });
    expect(await now("a")).toMatchObject({ spent: 1000, held: 0, own: 270_000 }); // (1,000: the call that wasn't in it)
    // it did come back, and cost less: the cover gets the rest again. And more: that is given back too
    await settle(y.id, 40_000);
    expect(await now("a")).toMatchObject({ spent: 1000, own: 160_000 });
    await balanced();
  });
  it("ended while calls run that the cover can't hold: \"part\", never a promise that isn't kept; asked again it says how it came out", async () => {
    await plan("a", "max");
    await end("a", await ran("a", 2_400_000, "book"));
    const { job } = await open("a", 900_000), x = await hold("a", 300_000, job), y = await hold("a", 300_000, job);
    expect(await end("a", job)).toMatchObject({ given: "part" });
    await settle(x.id, 40_000);
    await settle(y.id, 50_000);
    expect(await end("a", job)).toMatchObject({ given: "all", spent: 0 });
    const last = await open("a", 900_000, { kind: "deck" }), z = await hold("a", 300_000, last.job);
    expect(await end("a", last.job)).toMatchObject({ given: "part" });
    await settle(z.id, 200_000);
    expect(await end("a", last.job)).toMatchObject({ given: "part", spent: 190_000 });
    const none = await open("a", 900_000, { kind: "paper" });
    await hold("a", 300_000, none.job);
    expect(await end("a", none.job)).toMatchObject({ given: "none" });
    await balanced();
  });
  it("an account that is being deleted: what runs is written down, and nothing new starts, also when it all comes at once", async () => {
    const mark = "c".repeat(64), keep = () => pg.asUser("a", `select public.spend_keep('${id("a")}', '${mark}')`, "service_role"), left = () => pg.sql("select spent_micros + every_micros from public.spend_left").then(Number);
    const all = await Promise.all([...Array.from({ length: 15 }, () => hold("a", 100_000)), keep(), ...Array.from({ length: 15 }, (_, i) => (i % 3 ? hold("a", 100_000) : small("a", 5000)))]) as { id?: string }[];
    expect(await left()).toBe(Number(await pg.sql("select sum(held_micros) from public.spend_calls")));
    expect(await pg.sql("select count(*) from public.spend_calls")).toBe(String(all.filter((h) => h?.id).length));
    expect((await hold("a", 1)).state).toBe("closing");
    expect((await small("a", 1)).state).toBe("closing");
    expect((await open("a", 1000)).state).toBe("closing");
    expect((await hold("b", 1)).state).toBe("ok");
    // it wasn't deleted after all: two minutes later it is theirs again
    await pg.sql("update public.spend_months set closing_until = closing_until - interval '2 minutes'");
    expect((await hold("a", 1)).state).toBe("ok");
    // and an account with nothing used yet is closed just the same
    await pg.clear();
    await keep();
    expect((await hold("a", 1)).state).toBe("closing");
  }, 60_000);
  describe("deleting an account, and signing up again", () => {
    const mark = "e".repeat(64), keep = (n = "a") => pg.asUser("a", `select public.spend_keep('${id(n)}', '${mark}')`, "service_role"), take = (n = "a") => pg.asUser("a", `select public.spend_take('${id(n)}', '${mark}')`, "service_role");
    const left = () => pg.sql("select coalesce(sum(spent_micros + back_own + back_fund), 0) from public.spend_left").then(Number), later = () => pg.sql("update public.spend_months set closing_until = closing_until - interval '3 minutes'");
    it("another function asks for the month while it is being deleted: what was written down stays there for the new account", async () => {
      await spend("a", 8_000_000);
      await keep();
      await Promise.all([take(), take()]);
      expect(await left()).toBe(8_000_000);
      expect((await hold("a", 1)).state).toBe("closing");
      await pg.sql(`delete from public.usage where user_id = '${id("a")}'; delete from public.profiles where id = '${id("a")}'; delete from auth.users where id = '${id("a")}'; insert into auth.users (id, email) values ('${id("a")}', 'a@x.edu')`);
      await take();
      expect(await now("a")).toMatchObject({ spent: 8_000_000 });
      expect(await left()).toBe(0);
    });
    it("the delete failed: the account goes on with what it really used, not with what was held; deleted later, that is what is kept", async () => {
      const h = await hold("a", 900_000);
      await keep();
      await settle(h.id, 10_000);
      await later();
      await take();
      expect(await now("a")).toMatchObject({ spent: 10_000 });
      expect(await left()).toBe(0);
      // and when nobody asked in between
      const g = await hold("a", 900_000);
      await keep();
      await settle(g.id, 10_000);
      await later();
      await keep();
      expect(await left()).toBe(20_000);
    });
    it("a new account that is deleted before it was ever asked about keeps the old one's month, not only its own", async () => {
      await spend("a", 5_000_000);
      await keep();
      await pg.sql("update public.spend_months set closing_until = null, spent_micros = 0"); // (stands in for the account made again)
      await spend("a", 1000);
      await keep();
      expect(await left()).toBeGreaterThanOrEqual(5_000_000);
    });
    it.each(["spend_take", "spend_keep"])("%s waits for the month while the account goes: what was written down stays", async (fn) => {
      await spend("a", 2_500_000);
      await keep();
      const month = `select 1 from public.spend_months where user_id = '${id("a")}'`, waits = (n: number) => pg.sql("select count(*) from pg_stat_activity where wait_event_type = 'Lock'").then((x) => Number(x) >= n);
      const until = async (n: number) => { for (let i = 0; i < 100 && !(await waits(n)); i++) await new Promise((r) => setTimeout(r, 50)); expect(await waits(n)).toBe(true); };
      // the month is locked by one, the delete waits for it, and this one waits behind the delete
      const first = pg.sql(`begin; ${month} for update; select pg_sleep(4); commit`);
      await new Promise((r) => setTimeout(r, 500));
      const going = pg.sql(`delete from public.spend_months where user_id = '${id("a")}'`);
      await until(1);
      const late = fn === "spend_take" ? take() : keep();
      await until(2);
      await Promise.all([first, going, late]);
      expect(await pg.sql(`select count(*) from (${month}) x`)).toBe("0");
      expect(await left()).toBe(2_500_000);
    }, 60_000);
    it("keep, take and new calls at the same moment, 200 times over: no deadlock, and never a new month", async () => {
      await spend("a", 3_000_000);
      for (let i = 0; i < 10; i++) {
        await Promise.all(Array.from({ length: 20 }, (_, k) => (k % 4 === 0 ? keep() : k % 4 === 1 ? take() : k % 4 === 2 ? hold("a", 0) : pg.sql("update public.spend_months set closing_until = null where user_id = '" + id("a") + "'"))));
        expect(Math.max(await left(), (await now("a")).spent)).toBeGreaterThanOrEqual(3_000_000);
      }
      expect(await pg.sql("select deadlocks from pg_stat_database where datname = 'postgres'")).toBe("0");
    }, 60_000);
  });
  it("a late lower price takes from the fund's part first, and the fund has it again", async () => {
    const { job } = await open("a", 1_500_000), h = await hold("a", 900_000, job);
    await quiet(16);
    await end("a", job);
    expect(await now("a")).toMatchObject({ spent: 0, own: 500_000, fund: 400_000 });
    await settle(h.id, 600_000);
    expect(await now("a")).toMatchObject({ spent: 0, own: 500_000, fund: 100_000 });
    expect(await fund()).toBe(100_000);
    await balanced();
  });
  it("the cover: 50 cents, then 2 dollars of the fund, then a part, then nothing, and that kind pauses; the rest goes on", async () => {
    await plan("a", "max");
    for (const [cost, own, fnd, given] of [[400_000, 400_000, 0, "all"], [900_000, 500_000, 800_000, "all"], [2_000_000, 500_000, 2_000_000, "part"]] as const) {
      expect((await end("a", await ran("a", cost, "paper"))).given).toBe(given);
      expect(await now("a")).toMatchObject({ own, fund: fnd });
    }
    expect(await now("a")).toMatchObject({ spent: 800_000 });
    const no = await open("a", 1000, { kind: "paper" });
    expect(no).toMatchObject({ state: "paused", again: no.resets });
    expect((await open("a", 1000, { kind: "deck" })).state).toBe("ok");
    expect((await hold("a", 1000)).state).toBe("ok");
    expect((await small("a", 1000)).bucket).toBe("every");
    expect((await end("a", await ran("a", 100_000, "deck"))).given).toBe("none");
    expect((await open("b", 1000, { kind: "paper" })).state).toBe("ok"); // (someone else's paper)
    await midnight();
    expect((await open("a", 1000, { kind: "paper" })).state).toBe("ok");
    await balanced();
  });
  it("the company fund stops at $25, or a quarter for each one who pays once that is more; test accounts don't count", async () => {
    await pg.sql(`insert into public.spend_fund (month, spent_micros) values (${MON}, 24900000)`);
    expect((await end("a", await ran("a", 1_000_000))).given).toBe("part");
    expect(await now("a")).toMatchObject({ spent: 400_000, own: 500_000, fund: 100_000 });
    expect((await open("a", 1000)).state).toBe("paused");
    await pg.sql("update public.spend_fund set each_micros = 12750000"); // (a and b pay: 25.5; c doesn't)
    await plan("b", "go");
    expect(await pg.sql(`select public.spend_fund_left(${MON})`)).toBe("500000");
    expect((await open("a", 1000)).state).toBe("ok");
  });
  it("twenty students at once can't take more than the fund has", async () => {
    const who = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-9000-0000000001${String(i).padStart(2, "0")}`), job = randomUUID();
    await pg.sql(who.map((u) => `insert into auth.users (id) values ('${u}'); insert into public.spend_months (user_id, month, spent_micros) values ('${u}', ${MON}, 2500000); insert into public.spend_jobs (user_id, id, kind, usual_micros, room_micros, stop_micros) values ('${u}', '${job}', 'book', 1, 1, 1); insert into public.spend_calls (user_id, month, feature, model, held_micros, cost_micros, status, job) values ('${u}', ${MON}, 'claude', 's', 1, 2500000, 'done', '${job}');`).join("\n") + `insert into public.spend_fund (month, floor_micros) values (${MON}, 5000000);`);
    await Promise.all(who.map((u) => pg.rpc("spend_job_end", { p_user: u, p_id: job, p_how: "failed" })));
    expect(await fund()).toBe(5_000_000);
    expect(await pg.sql(`select sum(back_own) || '/' || sum(back_fund) || '/' || sum(spent_micros) from public.spend_months`)).toBe("10000000/5000000/35000000");
    await balanced();
    await pg.sql("delete from public.profiles where id::text like '00000000-0000-4000-9000-%'; delete from auth.users where id::text like '00000000-0000-4000-9000-%'");
  }, 60_000);
  it("five a day are given back, also when all end while their calls still run; then that kind waits until tomorrow", async () => {
    const jobs = [];
    for (let i = 0; i < 6; i++) { const j = await open("a", 1000); jobs.push([j.job, (await hold("a", 1000, j.job)).id]); }
    for (const [j] of jobs) await end("a", j);
    for (const [, c] of jobs) await settle(c, 1000);
    expect(await now("a")).toMatchObject({ spent: 1000, own: 5000 });
    const no = await open("a", 1000);
    expect(no.state).toBe("paused");
    expect(no.again).toBe(await pg.sql("select current_date + 1"));
    expect((await open("a", 1000, { kind: "deck" })).state).toBe("ok");
    await pg.sql("update public.spend_jobs set ended_at = ended_at - interval '1 day'");
    expect((await open("a", 1000)).state).toBe("ok");
  });
  it("over midnight on the 1st: each call is given back in its own month, from that month's cover", async () => {
    const { job } = await open("a", 2_000_000), late = (await spend("a", 700_000, job), await hold("a", 300_000, job));
    await midnight();
    expect(await hold("a", 100_000)).toMatchObject({ state: "ok", percent: 0, reserved: 1_000_000 }); // (it keeps the rest in the new month)
    await spend("a", 600_000, job);
    expect((await end("a", job)).given).toBe("all");
    await settle(late.id, 250_000);
    expect(await books("a")).toMatchObject([{ spent: 0, held: 0, own: 500_000, fund: 450_000 }, { spent: 0, held: 100_000, own: 500_000, fund: 100_000 }]);
    expect((await end("a", job)).given).toBe("all");
    await balanced();
  });
  it("deleted and made again, over and over: the cover, the month and the lane go on where they were", async () => {
    const mark = "a".repeat(64), as = (q: string) => pg.asUser("a", q, "service_role");
    let real = 0, who = "a";
    for (let round = 0; round < 6; round++) {
      await plan(who, "pro");
      for (let i = 0; i < 2; i++) {
        const j = await open(who, 700_000, { kind: `k${i}` });
        if (j.state !== "ok") continue;
        const h = await hold(who, 700_000, j.job);
        if (h.id) await settle(h.id, 700_000), real += 700_000;
        await end(who, j.job);
      }
      for (let h; (h = await hold(who, 900_000, null, { p_small_model: null, p_small_held: null })).id; real += 900_000) await settle(h.id, 900_000);
      await as(`select public.spend_keep('${id(who)}', '${mark}')`);
      await pg.sql(`delete from public.usage; delete from public.profiles where id = '${id(who)}'; delete from auth.users where id = '${id(who)}'`);
      who = String.fromCharCode("m".charCodeAt(0) + round);
      await pg.sql(`insert into auth.users (id, email) values ('${id(who)}', 'a@x.edu')`);
      await as(`select public.spend_take('${id(who)}', '${mark}')`);
    }
    expect(real).toBeGreaterThan(9_000_000);
    expect(real).toBeLessThanOrEqual(9_000_000 + COVER + FUND);
    expect(await now(who)).toMatchObject({ own: COVER });
    expect(billed(await now(who))).toBe(real);
    await pg.sql(`delete from public.usage; delete from public.profiles where id = '${id(who)}'; delete from auth.users where id = '${id(who)}'; insert into auth.users (id, email) values ('${id("a")}', 'a@x.edu')`);
  }, 60_000);
  it("a changed app that calls every good job failed: never more than plan + everyday + $0.50 + $2", async () => {
    for (const p of ["go", "pro", "max"] as const) {
      const part = PLAN[p][0] / 10; // (ten calls make a month: three times as many are tried)
      await pg.clear();
      await plan("a", p);
      const [month, every] = PLAN[p];
      await pg.sql(`update public.spend_limits set every_day_micros = every_micros`);
      await settle((await small("a", 6000)).id, every - 60_000); // (most of the lane in one go; the end of it as it comes)
      for (let i = 0, stuck = 0; stuck < 3; i++) {
        await pg.sql("update public.spend_jobs set ended_at = ended_at - interval '1 day'; update public.usage set amount = 0; update public.spend_calls set at = at - interval '2 minutes'"); // (a new day each time)
        const j = await open("a", 2 * part, { kind: `kind ${i}` }), hs = await Promise.all([hold("a", part, j.job), hold("a", part, j.job), small("a", 6000), small("a", 6000), small("a", 6000)]);
        await Promise.all([...hs.filter((h) => h.id).map((h) => settle(h.id, Number(h.bucket === "every" ? 6000 : h.model === "haiku" ? 1000 : part))), end("a", j.job), end("a", j.job)]);
        stuck = hs.some((h) => h.id) ? 0 : stuck + 1;
        if (i > 60) break;
      }
      const b = await now("a");
      expect(billed(b)).toBeLessThanOrEqual(month + every + COVER + FUND);
      expect(b.own + b.fund).toBe(COVER + FUND);
      expect(b.every).toBeGreaterThan(every - 6001);
      expect(b.spent).toBeGreaterThan(month - 2 * part);
      await balanced();
    }
    await pg.sql("update public.spend_limits set every_day_micros = every_micros / 5 where plan in ('go', 'pro', 'beta', 'max')");
  }, 300_000);
  it("what a call costs above its hold is the one way over, by exactly that much (as before)", async () => {
    await set("a", 8_900_000);
    const h = await hold("a", 100_000, null, { p_small_model: null, p_small_held: null });
    await settle(h.id, 130_000);
    expect(await now("a")).toMatchObject({ spent: 9_030_000 });
    expect((await hold("a", 0)).state).toBe("month_limit");
  });
  it("guests: jobs keep room in their small month, and nothing is given back, whatever the table says", async () => {
    await pg.guest("a");
    expect((await open("a", 500_001)).state).toBe("guest");
    const j = await ran("a", 100_000);
    expect(await end("a", j)).toMatchObject({ given: "none" });
    expect(await now("a")).toMatchObject({ spent: 100_000, own: 0, fund: 0 });
    expect((await open("a", 1000)).state).toBe("ok"); // (nothing was promised, so nothing pauses)
    // a job begun as a guest, ended with an email: the pool paid for those calls
    const k = await ran("a", 100_000);
    await pg.guest("a", false);
    expect(await end("a", k)).toMatchObject({ given: "none" });
    expect(await pg.pool()).toMatchObject({ spent: 200_000 });
    await pg.guest("b");
    await pg.sql(`update public.spend_pools set limit_micros = 250000`);
    expect((await open("b", 60_000)).state).toBe("guest");
  });

  it("a student runs none of it and sees none of it; Jake sees billed, used and given back, and the fund", async () => {
    await end("a", await ran("a", 700_000));
    await end("a", await ran("a", 300_000), "done");
    await settle((await small("a", 6000)).id, 6000);
    const no = ["select * from public.spend_jobs", "select * from public.spend_fund", "select * from public.spend_by_job", "select * from public.spend_by_fund", "select * from public.spend_by_student", "select * from public.spend_by_month",
      `select public.spend_job_open('${id("a")}', gen_random_uuid(), 'x', 1, 1, 1, 1)`, `select public.spend_job_end('${id("a")}', gen_random_uuid(), 'failed')`, `select public.spend_give('${id("a")}', gen_random_uuid(), '{}')`,
      "select public.spend_fund_lock('{}')", "select public.spend_fund_left(current_date)", `select public.spend_job_gives('${id("a")}')`, `select public.spend_look('${id("a")}', current_date)`, `select public.spend_keep('${id("a")}', '')`, `select public.spend_take('${id("a")}', '')`, `select public.spend_sweep('${id("a")}')`,
      `select public.spend_hold('${id("a")}', 'x', 'm', 1, null, null, 9, 'claude', 1)`, `select public.spend_settle('${id("a")}', 'done', 0, 0, 0, 0, 0, 0)`, "update public.spend_months set back_own = 0"];
    for (const role of ["authenticated", "anon"]) for (const q of no) await expect(pg.asUser("a", q, role), `${role}: ${q}`).rejects.toThrow(/permission denied/);
    const see = (q: string) => pg.asUser("a", q, "service_role");
    expect(await see("select dollars, dollars_month, dollars_everyday, given_back, from_fund from public.spend_by_student")).toBe("1.01|0.30|0.01|0.50|0.20");
    expect(await see("select dollars_given, dollars_left, students_who_pay from public.spend_by_fund")).toBe("0.20|24.80|1");
    expect(await see("select kind, jobs, done, stopped, failed, not_ended, hit_stop, cents_really, cents_dearest, dollars_given_back from public.spend_by_job")).toBe("homework|2|1|0|1|0|0|50.0|70.0|0.70");
    expect(await see("select dollars, dollars_everyday, dollars_given_back from public.spend_by_month")).toBe("1.01|0.01|0.70");
  }, 60_000);

  // ---------- the brake on a day outside jobs ----------
  describe("a third of the month a day, outside jobs", () => {
    beforeAll(() => brake(true));
    afterAll(() => brake(false));
    const big = (held: number, o = {}) => hold("a", held, null, { p_small_model: null, p_small_held: null, ...o });
    it("the numbers; guests and dev have none", () => expect(asMade).toBe("beta=3000000 dev=- go=1000000 guest=- max=5666666 pro=3000000"));
    it.each(Object.entries(PLAN))("%s: a loop stops at a third of the month, also 60 at once; jobs and quick questions go on, and tomorrow it starts again", async (p, [month]) => {
      await plan("a", p);
      const third = Math.floor(month / 3), piece = Math.ceil(third / 20), all = await Promise.all(Array.from({ length: 60 }, () => big(piece)));
      expect(all.filter((r) => r.state === "ok")).toHaveLength(Math.floor(third / piece));
      expect(all.filter((r) => r.state === "busy")).toHaveLength(60 - Math.floor(third / piece)); // (nothing is spent yet: they wait, nobody is told "tomorrow")
      await Promise.all(all.filter((r) => r.id).map((r) => settle(r.id, piece)));
      if (piece * Math.floor(third / piece) < third) await spend("a", piece); // (the last one, alone)
      const no = await big(piece);
      expect(no).toMatchObject({ state: "day_limit", why: "loose", every: "on" });
      expect((await now("a")).spent).toBeLessThan(third + piece);
      expect(await big(piece, { p_every_held: 5000 })).toMatchObject({ state: "ok", bucket: "every" });
      expect((await small("a", 1000)).bucket).toBe("every");
      expect((await hold("a", 1000, null, { p_feature: "tts", p_kind: "tts_chars" })).state).toBe("ok");
      const { job, state } = await open("a", third);
      expect(state).toBe("ok");
      await spend("a", third - 1, job);
      expect((await big(piece)).why).toBe("loose"); // (what a job costs is not in it, either way)
      await end("a", job, "done");
      await pg.sql("update public.spend_calls set at = at - interval '1 day'");
      expect((await big(piece)).state).toBe("ok");
      await balanced();
    }, 60_000);
    it("what counts is what the day really cost, not the most the next call could: chats on Go go on to the dollar", async () => {
      await plan("a", "go");
      let n = 0;
      for (let h; (h = await big(400_000)).id; n++) await settle(h.id, 50_000);
      expect(n).toBe(20); // (with the hold in it, it would be over at 60 cents)
      expect((await big(1)).why).toBe("loose");
      // what runs now fills it: wait. And alone it goes, one call over at the most
      await pg.clear();
      await plan("a", "go");
      const x = await big(950_000);
      expect((await big(100_000)).state).toBe("busy");
      await settle(x.id, 999_999);
      const last = await big(400_000);
      expect(last.state).toBe("ok");
      await settle(last.id, 400_000);
      expect((await big(1)).why).toBe("loose");
      expect((await now("a")).spent).toBe(1_399_999);
    });
    it("a job's costs don't use it up; a refused call uses up no count; the count itself says its own limit", async () => {
      const { job } = await open("a", 4_000_000);
      await spend("a", 3_500_000, job);
      const h = await big(3_000_000);
      expect(h.state).toBe("ok");
      await settle(h.id, 3_000_000);
      const count = () => pg.sql("select amount from public.usage where kind = 'claude'"), was = await count();
      expect((await big(1)).why).toBe("loose");
      expect(await count()).toBe(was);
      await pg.sql("update public.spend_calls set at = at - interval '1 day'; update public.usage set amount = 1500 where kind = 'claude'");
      const other = await big(1);
      expect([other.state, other.why]).toEqual(["day_limit", undefined]);
    });
    it("off for one plan, for a guest and for dev; someone with a month of their own has a third of that", async () => {
      await pg.sql(`insert into public.spend_overrides (user_id, monthly_micros) values ('${id("a")}', 30000000)`);
      const own = await big(10_000_000);
      expect((await big(1)).state).toBe("busy");
      await settle(own.id, 9_999_999);
      await settle((await big(1)).id, 1);
      expect((await big(1)).why).toBe("loose");
      for (const off of ["0", "null"]) {
        await pg.clear();
        await plan("a", "pro");
        await pg.sql(`update public.spend_limits set loose_day_micros = ${off} where plan = 'pro'`);
        expect((await big(9_000_000)).state).toBe("ok");
      }
      await brake(true);
      await pg.clear();
      await plan("a", "dev");
      expect((await big(50_000_000)).state).toBe("ok");
      await pg.clear();
      await pg.guest("a");
      expect((await big(500_000)).state).toBe("ok");
    });
    it("two hundred thousand old calls don't make it slow: it looks at today's alone", async () => {
      await pg.sql(`insert into public.spend_calls (user_id, month, at, feature, model, held_micros, cost_micros, status) select '${id("a")}', ${MON}, now() - interval '2 days' - n * interval '1 minute', 'claude', 's', 1, 1, 'done' from generate_series(1, 200000) n; analyze public.spend_calls`);
      expect(await pg.sql(`explain select sum(c.cost_micros) from public.spend_calls c where c.user_id = '${id("a")}' and c.at >= current_date and c.bucket = 'month' and c.feature = 'claude' and c.job is null`)).toContain("spend_calls_loose");
    }, 60_000);
  });

  // ---------- D. the books ----------
  it("two hundred things at the same moment, three students: no deadlock, and the books balance", async () => {
    await plan("b", "go");
    await plan("c", "max");
    await pg.sql(`insert into public.spend_fund (month, floor_micros) values (${MON}, 600000)`);
    const jobs = await Promise.all(["a", "b", "c"].flatMap((n) => [1, 2, 3].map(async () => ({ n, ...(await open(n, 500_000, { kind: randomUUID() })) }))));
    const one = async (i: number) => {
      const { n, job } = jobs[i % jobs.length];
      if (i % 11 === 0) return end(n, job);
      if (i % 13 === 0) return open(n, 100_000);
      if (i % 7 === 0) return pg.rpc("spend_state", { p_user: id(n) });
      const h = i % 5 === 0 ? await small(n, 5000) : await hold(n, 90_000, i % 3 ? job : null);
      if (!h.id) return;
      if (i % 17 === 0) await pg.sql(`update public.spend_calls set at = now() - interval '16 minutes' where id = '${h.id}'`);
      await Promise.all([pg.rpc("spend_beat", { p_id: h.id, p_micros: 10 }), settle(h.id, 1000 * (i % 80)), settle(h.id, 1000 * (i % 80)), ...(i % 9 === 0 ? [end(n, job)] : [])]);
    };
    for (let i = 0; i < 200; i += 25) await Promise.all(Array.from({ length: 25 }, (_, k) => one(i + k)));
    for (const j of jobs) await end(j.n, j.job);
    expect(await fund()).toBeLessThanOrEqual(600_000);
    for (const n of ["a", "b", "c"]) expect((await now(n)).held).toBe(0);
    await balanced();
  }, 300_000);

  // A second, simple telling of the same rules, that only keeps lists and adds them up. Everything random is done to both, and after each
  // step they must say the same: the answer, both books of every month, and the fund.
  type C = { id: string; n: string; mon: number; at: number; held: number; run: number | null; cost: number; st: "held" | "expired" | "over"; every: boolean; job: string | null; own: number; fund: number };
  type J = { id: string; n: string; kind: string; ceiling: number; stop: number; usual: number; at: number; last: number; st: string; cover: boolean; mon: number };
  it.each(process.env.SEEDS ? Array.from({ length: Number(process.env.SEEDS) }, (_, i) => i + 100) : [1, 2, 3, 4, 5, 6])("random days, seed %i: the database and a simple model never disagree, and billed stays under the promise", async (seed) => {
    let r = seed * 7919;
    const rnd = () => ((r = (r * 48_271) % 2_147_483_647) / 2_147_483_647), pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], upto = (n: number) => Math.floor(rnd() * n);
    const FLOOR = 1_200_000, calls: C[] = [], jobs: J[] = [], plans: Record<string, keyof typeof PLAN> = { a: "go", b: "pro" }, top: Record<string, [number, number]> = {}, over: Record<string, number> = {};
    let clock = 0, mon = 0;
    await plan("a", "go");
    await plan("b", "pro");
    await pg.sql(`update public.spend_limits set every_day_micros = 9000000; insert into public.spend_fund (month, floor_micros, each_micros) values (${MON}, ${FLOOR}, 0); update public.plan_limits set daily_limit = 9000000 where plan <> 'guest'; alter table public.spend_fund alter column floor_micros set default ${FLOOR}, alter column each_micros set default 0`);
    const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0);
    const m = (n: string, mo = mon) => {
      const l = calls.filter((c) => c.n === n && c.mon === mo), big = l.filter((c) => !c.every), ev = l.filter((c) => c.every);
      const own = sum(l, (c) => c.own), fnd = sum(l, (c) => c.fund), of = (x: C[], held: boolean) => sum(x.filter((c) => (c.st === "held") === held), (c) => (held ? c.held : c.cost));
      return { spent: of(big, false) - own - fnd, held: of(big, true), every: of(ev, false), every_held: of(ev, true), own, fund: fnd };
    };
    const fundLeft = (mo: number) => FLOOR - sum(calls.filter((c) => c.mon === mo), (c) => c.fund);
    const give = (j: J, mo?: number) => {
      if (!j.cover) return;
      for (const c of calls.filter((x) => x.job === j.id && x.st !== "held" && (mo === undefined || x.mon === mo))) {
        const b = m(c.n, c.mon), a = Math.min(c.cost - c.own - c.fund, COVER - b.own), f = Math.min(c.cost - c.own - c.fund - a, FUND - b.fund, fundLeft(c.mon));
        c.own += a;
        c.fund += f;
      }
    };
    const sweep = (n: string) => {
      const old = calls.filter((c) => c.n === n && c.st === "held" && clock - c.at > 15);
      for (const c of old) (c.st = "expired"), (c.cost = Math.min(c.held, c.run ?? c.held));
      for (const x of [...new Set(old.map((c) => c.job))].sort()) for (const j of jobs) if (j.id === x) give(j);
    };
    const cost = (j: J) => sum(calls.filter((c) => c.job === j.id), (c) => (c.st === "held" ? c.held : c.cost));
    const keeps = (j: J) => (j.st === "open" && clock - j.last < 20 ? Math.max(0, j.ceiling - cost(j)) : 0);
    const kept = (n: string) => sum(jobs.filter((j) => j.n === n), keeps);
    const gives = (n: string) => jobs.filter((j) => j.n === n && j.st === "failed" && j.cover && j.mon === mon && calls.some((c) => c.job === j.id && (c.st === "held" || c.own + c.fund > 0))).length;
    const same = async (what: string) => {
      const got = JSON.parse(await pg.sql(`select json_build_object('m', (select coalesce(json_agg(json_build_array(right(user_id::text, 2), month - ${MON}, spent_micros, held_micros, every_spent, every_held, back_own, back_fund) order by user_id, month), '[]') from public.spend_months), 'f', (select coalesce(json_agg(spent_micros order by month), '[]') from public.spend_fund))`)) as { m: number[][]; f: number[] };
      const all = ["a", "b"].flatMap((n) => Array.from({ length: mon + 1 }, (_, i) => ({ n, i })));
      // (a month with nothing in it may have no row)
      const mine = all.map(({ n, i }) => Object.values(m(n, i))).filter((x) => x.some(Boolean)), theirs = got.m.map((x) => x.slice(2)).filter((x) => x.some(Boolean));
      expect(theirs, `${seed}: ${what}`).toEqual(mine);
      expect(sum(got.f, Number), what).toBe(sum(calls, (c) => c.fund));
      for (const { n, i } of all) {
        const b = m(n, i), [t, e] = top[`${n}${i}`] ?? [0, 0];
        expect(b.spent + b.every + b.own + b.fund, what).toBeLessThanOrEqual(t + e + COVER + FUND + (over[`${n}${i}`] ?? 0));
        expect(b.own <= COVER && b.fund <= FUND && b.spent >= 0, what).toBe(true);
        expect(fundLeft(i)).toBeGreaterThanOrEqual(0);
      }
    };
    const told: Record<string, number> = {};
    for (let step = 0; step < 160; step++) {
      const n = pick(["a", "b"]), x = rnd(), [lim, ev] = PLAN[plans[n]], key = `${n}${mon}`, was = (top[key] ??= [0, 0]);
      top[key] = [Math.max(was[0], lim), Math.max(was[1], ev)];
      let what = "", state = "", want = "";
      if (x < 0.14) {
        const kind = pick(["paper", "deck"]), ceiling = 200_000 + upto(1_300_000), stop = Math.round(ceiling * (1 + rnd())), usual = upto(400_000), j = { id: randomUUID(), n, kind, ceiling, stop, usual, at: clock, last: clock, st: "open", cover: false, mon };
        sweep(n);
        const b = m(n), bad = jobs.filter((o) => o.n === n && o.kind === kind && o.st === "failed" && o.mon === mon && calls.some((c) => c.job === o.id && c.st !== "held" && c.cost > 0)), free = lim - b.spent - b.held - kept(n);
        want = bad.length && COVER - b.own + Math.min(FUND - b.fund, fundLeft(mon)) < usual ? "paused" : bad.length && gives(n) >= 5 ? "paused" : b.spent + ceiling > lim ? "room" : jobs.filter((o) => o.n === n && o.st === "open" && clock - o.last < 20).length >= 6 || ceiling > free ? "busy" : "ok";
        if (want === "ok") jobs.push(j);
        state = (await open(n, ceiling, { id: j.id, kind, usual, stop })).state;
        what = `open ${kind} ${ceiling}`;
      } else if (x < 0.55) {
        const j = rnd() < 0.7 ? pick(jobs.filter((o) => o.n === n)) ?? null : null, held = 1000 + upto(400_000), lane = rnd() < 0.2 ? 1000 + upto(5000) : null, first = lane !== null && rnd() < 0.5;
        sweep(n);
        const b = m(n), mine = calls.filter((c) => c.n === n), inJob = j?.st === "open", laneOk = lane !== null && b.every + 6000 <= ev && b.every + b.every_held + lane <= ev && mine.filter((c) => c.every && c.st === "held").length < 3 && mine.filter((c) => c.every && clock - c.at < 1).length < 20;
        const laneBusy = lane !== null && b.every + 6000 <= ev && !laneOk;
        let every = false;
        if (inJob) {
          const had = sum(calls.filter((c) => c.job === j.id && c.st !== "held"), (c) => c.cost), runs = cost(j) - had, rest = keeps(j);
          want = had >= j.stop ? "job_limit" : b.spent + held > lim ? "month_limit" : (runs > 0 && had + runs + held > j.stop) || b.spent + b.held + held > lim || (held > rest && b.spent + b.held + kept(n) - rest + held > lim) ? "busy" : "ok";
          if (want === "ok" && (clock - j.last < 20 || b.spent + b.held + kept(n) + Math.max(held, j.ceiling - had - runs) <= lim)) j.last = clock;
        } else {
          want = b.spent >= lim || b.spent + held > lim ? "month_limit" : b.spent + b.held + held > lim ? "busy" : b.spent + b.held + kept(n) + held > lim ? "kept" : "ok";
          if (laneOk && (first || want === "month_limit" || want === "kept")) (every = true), (want = "ok");
          if (want === "kept" || (want === "month_limit" && laneBusy)) want = "busy";
        }
        const h = await hold(n, held, j?.id ?? null, { p_small_model: null, p_small_held: null, p_every_held: lane, p_every_first: first });
        state = h.state;
        if (h.id) {
          expect([h.bucket === "every", h.job], `${seed}/${step}`).toEqual([every, inJob]);
          calls.push({ id: h.id, n, mon, at: clock, held: every ? (lane as number) : held, run: null, cost: 0, st: "held", every, job: inJob ? j.id : null, own: 0, fund: 0 });
        }
        what = `hold ${held} ${inJob ? "in a job" : ""} ${lane ?? ""}`;
      } else if (x < 0.8) {
        const c = pick(calls.filter((o) => o.n === n && (o.st !== "over" || rnd() < 0.05)));
        if (!c) continue;
        const y = rnd(), price = y < 0.1 ? 0 : y < 0.2 ? c.held + upto(30_000) : upto(c.held);
        want = String(c.st !== "over");
        if (c.st !== "over") {
          const charged = c.st === "expired" ? c.cost : c.held;
          over[`${c.n}${c.mon}`] = (over[`${c.n}${c.mon}`] ?? 0) + Math.max(0, price - charged); // (above the most it could, or later than we waited: the two ways over that were there before)
          c.st = "over";
          c.cost = price;
          const keep = Math.min(c.own, price);
          c.fund = Math.min(c.fund, price - keep);
          c.own = keep;
          for (const j of jobs) if (j.id === c.job) give(j, c.mon);
        }
        state = String(await settle(c.id, price, y < 0.1 ? "released" : "done"));
        what = `settle ${price}`;
      } else if (x < 0.92) {
        const j = pick(jobs.filter((o) => o.n === n && (o.st === "open" || rnd() < 0.2)));
        if (!j) continue;
        const how = rnd() < 0.75 ? "failed" : pick(["done", "stopped"]);
        sweep(n);
        if (j.st === "open") {
          j.cover = how === "failed" && gives(n) < 5;
          j.st = how;
          j.mon = mon;
          give(j);
        }
        const l = calls.filter((c) => c.job === j.id && c.st !== "held"), back = sum(l, (c) => c.own + c.fund), runs = [...new Set(calls.filter((c) => c.job === j.id && c.st === "held").map((c) => c.mon))].map((mo) => ({ held: sum(calls.filter((c) => c.job === j.id && c.st === "held" && c.mon === mo), (c) => c.held), room: COVER - m(n, mo).own + Math.min(FUND - m(n, mo).fund, fundLeft(mo)) }));
        want = `${j.st} ${!j.cover ? "none" : back >= sum(l, (c) => c.cost) && runs.every((o) => o.room >= o.held) ? "all" : back || runs.some((o) => o.room > 0) ? "part" : "none"}`;
        const e = await end(n, j.id, how);
        state = `${e.how} ${e.given}`;
        what = `end ${how}`;
      } else if (x < 0.94) {
        const c = pick(calls.filter((o) => o.st === "held"));
        if (!c) continue;
        c.run = upto(c.held * 1.2);
        await pg.rpc("spend_beat", { p_id: c.id, p_micros: c.run });
        what = "beat";
      } else if (x < 0.965) {
        const by = pick([2, 8, 16, 21]);
        clock += by;
        await quiet(by);
        what = `${by} minutes`;
      } else if (x < 0.985) {
        plans[n] = pick(["go", "pro", "max"]);
        await plan(n, plans[n]);
        what = `plan ${plans[n]}`;
      } else if (mon < 2) {
        mon++;
        await midnight();
        what = "the 1st";
      }
      expect(state, `${seed}/${step}: ${what}`).toBe(want);
      told[`${what.split(" ")[0]} ${want}`] = (told[`${what.split(" ")[0]} ${want}`] ?? 0) + 1;
      await same(`${step}: ${what}`);
    }
    expect(Object.keys(told).length, JSON.stringify(told)).toBeGreaterThan(10); // (it really did meet the interesting answers)
    await balanced();
    await pg.sql("alter table public.spend_fund alter column floor_micros set default 25000000, alter column each_micros set default 250000; update public.spend_limits set every_day_micros = every_micros / 5 where plan in ('go', 'pro', 'beta', 'max')");
  }, 300_000);
});

it.runIf(!!pgBin())("runs after the everyday lane's, not before it; the undo note really undoes it, and it can be put back", async () => {
  const p = await startSync(), text = fs.readFileSync(JOBS_SQL, "utf8"), every = fs.readFileSync(EVERYDAY, "utf8");
  try {
    await expect(p.sql(text)).rejects.toThrow(/run 20270102000000_everyday\.sql first/);
    await p.sql(every);
    const look = "select md5(string_agg(d, '|' order by d)) from (select pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') as d from pg_proc p where pronamespace = 'public'::regnamespace union all select table_name || column_name from information_schema.columns where table_schema = 'public' union all select viewname || definition from pg_views where schemaname = 'public' union all select relname || relacl::text from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') union all select plan || kind || daily_limit from public.plan_limits where plan not in ('go', 'max') union all select plan || monthly_micros || '/' || every_micros || '/' || every_day_micros from public.spend_limits where plan not in ('go', 'max')) x";
    const was = await p.sql(look);
    await p.sql(text);
    expect(await p.sql(look)).not.toBe(was);
    const note = text.split("-- To undo")[1].split("\n\n")[0].split("\n").slice(1).map((x) => x.replace(/^--\s*/, "")).filter((x) => /;$/.test(x)).join("\n");
    const fn = (n: string) => new RegExp(`create (?:or replace )?function public\\.${n}\\([^]*?\\n(?:end )?\\$\\$;`).exec(every)![0].replace(/create (?:or replace )?function/, "create or replace function");
    const rights = /revoke all on function public\.spend_hold[^]*?to service_role;/.exec(every)![0], jake = every.slice(every.indexOf("-- ================= For Jake"));
    await p.sql([note, ...["spend_look", "spend_sweep", "spend_hold", "spend_settle", "spend_keep", "spend_take"].map(fn), rights, jake].join("\n"));
    expect(await p.sql(look)).toBe(was);
    await p.sql(text);
    expect(await p.sql("select count(*) from pg_proc where proname = 'spend_hold'")).toBe("1");
  } finally {
    p.stop();
  }
}, 300_000);
