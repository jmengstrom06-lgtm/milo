// The monthly spending limit in the database itself, on a real Postgres.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgBin } from "./helpers/roomsPg";
import { id, startSpend, type Rules } from "./helpers/spendPg";

// twice: as it was made, and with everything that came after it (its numbers, today's rules)
describe.runIf(!!pgBin()).each<[string, Rules]>([["", true], [", with jobs", "jobs, old numbers"]])("the monthly limit, in the database%s", (_, rules) => {
  let pg: ReturnType<typeof startSpend>;
  beforeAll(() => void (pg = startSpend(rules)), 60_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.clear());
  const hold = (n: string, held: number, small: number | null = null, most = 1000) => pg.rpc("spend_hold", { p_user: id(n), p_feature: "claude", p_model: small === null ? "haiku" : "sonnet", p_held: held, p_small_model: small === null ? null : "haiku", p_small_held: small, p_most_open: most, p_kind: "claude", p_amount: 1 });
  const settle = (call: string, cost: number, status = "done") => pg.rpc("spend_settle", { p_id: call, p_status: status, p_cost: cost, p_in: 1, p_out: 2, p_read: 3, p_write: 4, p_searches: 0 });
  const spend = async (n: string, cost: number) => settle((await hold(n, 0)).id, cost);

  it("50 calls at once never hold more than the month", async () => {
    const all = await Promise.all(Array.from({ length: 50 }, () => hold("a", 500_000)));
    expect(all.filter((r) => r.state === "ok")).toHaveLength(12);
    expect(all.filter((r) => r.state === "busy")).toHaveLength(38); // (nothing is spent yet: never "wait until next month")
    expect(await pg.month("a")).toMatchObject([{ spent: 0, held: 6_000_000 }]);
    await Promise.all(all.filter((r) => r.id).map((r) => settle(r.id, 400_000)));
    expect(await pg.month("a")).toMatchObject([{ spent: 4_800_000, held: 0 }]);
  }, 60_000);

  it("at most so many calls at once; one that ends makes room", async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => hold("a", 1, null, 4)));
    const on = all.filter((r) => r.state === "ok");
    expect(on).toHaveLength(4);
    await settle(on[0].id, 1);
    expect((await hold("a", 1, null, 4)).state).toBe("ok");
  });

  it("settling twice, also at the same moment, counts once; above the hold counts in full; released costs nothing", async () => {
    const h = await hold("a", 1000);
    expect((await Promise.all(Array.from({ length: 8 }, () => settle(h.id, 5000)))).filter(Boolean)).toHaveLength(1);
    expect(await pg.month("a")).toMatchObject([{ spent: 5000, held: 0 }]);
    expect(await settle(h.id, 0, "released")).toBe(false);
    await settle((await hold("a", 1000)).id, 0, "released");
    expect(await pg.month("a")).toMatchObject([{ spent: 5000, held: 0 }]);
    await expect(settle((await hold("a", 1)).id, -5)).rejects.toThrow(/bad_settle/);
  });

  it("a call nobody came back for is charged in full after 15 minutes, not before; its true cost still counts later", async () => {
    const h = await hold("a", 3_000_000);
    await pg.sql("update public.spend_calls set at = now() - interval '14 minutes'");
    await hold("a", 1);
    expect(await pg.month("a")).toMatchObject([{ spent: 0, held: 3_000_001 }]);
    await pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");
    expect(await pg.rpc("spend_state", { p_user: id("a") })).toMatchObject({ percent: 50, spent: 3_000_001, held: 0 });
    expect(await settle(h.id, 10)).toBe(true);
    expect(await pg.month("a")).toMatchObject([{ spent: 11, held: 0 }]);
  });

  it("from 90%, and when the big one does not fit, the small one; then nothing until next month", async () => {
    expect(await hold("a", 100_000, 1000)).toMatchObject({ state: "ok", model: "sonnet", percent: 0 });
    await spend("a", 5_300_000);
    expect(await hold("a", 750_000, 1000)).toMatchObject({ state: "ok", model: "haiku", percent: 88 }); // (more than what is really left)
    expect(await hold("a", 650_000, 1000)).toMatchObject({ state: "busy" }); // (fits once the open ones are done: it waits for the big one)
    await spend("a", 100_000);
    expect(await hold("a", 10, 1)).toMatchObject({ state: "ok", model: "haiku", percent: 90 });
    expect(await hold("a", 900_000, 700_000)).toMatchObject({ state: "month_limit", percent: 90 });
    await spend("a", 600_000);
    const no = await hold("a", 10, 0);
    expect(no).toMatchObject({ state: "month_limit", percent: 100 });
    expect(no.id).toBeUndefined();
    expect(no.resets).toMatch(/^\d{4}-\d\d-01$/);
    expect((await hold("b", 10, 1)).model).toBe("sonnet"); // (someone else's month is their own)
  });

  it("open calls never make the model smaller: at 83%, ten parts side by side run on the big one or wait", async () => {
    await spend("a", 4_980_000);
    const all = await Promise.all(Array.from({ length: 10 }, () => hold("a", 142_600, 7_100)));
    expect(all.filter((r) => r.state === "ok").map((r) => r.model)).toEqual(Array(7).fill("sonnet"));
    expect(all.filter((r) => r.state === "busy")).toHaveLength(3);
    await Promise.all(all.filter((r) => r.id).map((r) => settle(r.id, 40_000)));
    for (let i = 0; i < 3; i++) expect(await hold("a", 142_600, 7_100)).toMatchObject({ state: "ok", model: "sonnet" });
  });

  it("only a call that runs uses up today's count; a day that is used up holds nothing", async () => {
    const used = () => pg.sql("select coalesce(sum(amount), 0) from public.usage");
    expect((await hold("a", 7_000_000)).state).toBe("month_limit");
    expect((await hold("a", 1, null, 0)).state).toBe("busy");
    expect(await used()).toBe("0");
    await hold("a", 1);
    expect(await used()).toBe("1");
    await pg.sql("update public.usage set amount = 400");
    expect((await hold("a", 1)).state).toBe("day_limit");
    expect((await pg.month("a"))[0].held).toBe(1);
  });

  it("a killed call is charged what it can have cost by then, not all that was held", async () => {
    const h = await hold("a", 400_000), other = await hold("a", 1000);
    await pg.rpc("spend_beat", { p_id: h.id, p_micros: 50_000 });
    await pg.rpc("spend_beat", { p_id: other.id, p_micros: 9_000_000 });
    await pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");
    await pg.rpc("spend_state", { p_user: id("a") });
    expect(await pg.month("a")).toMatchObject([{ spent: 51_000, held: 0 }]);
    await pg.rpc("spend_beat", { p_id: h.id, p_micros: 1 }); // (too late: changes nothing)
    await settle(h.id, 60_000);
    expect(await pg.month("a")).toMatchObject([{ spent: 61_000, held: 0 }]);
  });

  describe("guests", () => {
    it("have half a dollar each, whatever their plan, and know why it stopped", async () => {
      await pg.guest("a");
      await pg.sql("update public.profiles set plan = 'pro'");
      expect(await hold("a", 500_001)).toMatchObject({ state: "month_limit", why: "guest", limit: 500_000 });
      await spend("a", 500_000);
      expect(await hold("a", 1)).toMatchObject({ state: "month_limit", why: "guest", percent: 100 });
      expect(await pg.pool()).toEqual({ spent: 500_000, limit: 50_000_000 });
      expect((await hold("b", 1)).state).toBe("ok");
    });
    it("share one pool: many at the same moment never hold more than it has, and others are not stopped by it", async () => {
      const ids = Array.from({ length: 30 }, (_, i) => `00000000-0000-4000-9000-0000000000${String(i + 10)}`);
      await pg.sql(ids.map((g) => `insert into auth.users (id, is_anonymous) values ('${g}', true) on conflict do nothing;`).join("\n"));
      const as = (g: string, held: number) => pg.rpc("spend_hold", { p_user: g, p_feature: "claude", p_model: "haiku", p_held: held, p_small_model: null, p_small_held: null, p_most_open: 24, p_kind: "claude", p_amount: 1 });
      await as(ids[0], 0);
      await pg.sql("update public.spend_pools set limit_micros = 1000000");
      const all = await Promise.all(ids.map((g) => as(g, 100_000)));
      expect(all.filter((r) => r.state === "ok")).toHaveLength(10);
      expect(all.filter((r) => r.state === "busy")).toHaveLength(20);
      await Promise.all(all.filter((r) => r.id).map((r) => settle(r.id, 100_000)));
      expect(await pg.pool()).toMatchObject({ spent: 1_000_000 });
      expect(await as(ids[29], 1)).toMatchObject({ state: "month_limit", why: "guest" });
      expect((await hold("a", 100_000)).state).toBe("ok");
      // deleted and made again: the pool remembers, also for a call that was still running
      await pg.sql("update public.spend_pools set limit_micros = 2000000");
      await as(ids[29], 300_000);
      await pg.sql(`delete from public.usage; delete from public.profiles where id::text like '00000000-0000-4000-9000-%'; delete from auth.users where id::text like '00000000-0000-4000-9000-%'`);
      expect(await pg.pool()).toMatchObject({ spent: 1_300_000 });
    }, 60_000);
    it("a guest who never comes back does not keep a part of the pool; settle and leftovers move it by the same", async () => {
      await pg.guest("a");
      await pg.guest("b");
      const h = await hold("a", 400_000);
      await pg.rpc("spend_beat", { p_id: h.id, p_micros: 10_000 });
      await pg.sql("update public.spend_pools set limit_micros = 420000");
      expect((await hold("b", 200_000)).state).toBe("busy");
      await pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");
      const b = await hold("b", 200_000);
      expect(b.state).toBe("ok");
      await settle(b.id, 5000);
      await pg.rpc("spend_state", { p_user: id("a") });
      expect(await pg.pool()).toMatchObject({ spent: 15_000 });
      await settle(h.id, 1000);
      expect(await pg.pool()).toMatchObject({ spent: 6000 });
    });
    it("who adds an email keeps what they spent, gets an account's month, and leaves the pool from then on", async () => {
      await pg.guest("a");
      await spend("a", 300_000);
      const open = await hold("a", 100_000);
      await pg.guest("a", false);
      expect(await hold("a", 5_000_000)).toMatchObject({ state: "ok", spent: 300_000, limit: 6_000_000 });
      await settle(open.id, 50_000); // (made as a guest: the pool's)
      await spend("a", 200_000);
      expect(await pg.pool()).toMatchObject({ spent: 350_000 });
      expect((await pg.month("a"))[0].spent).toBe(550_000);
    });
    it("speech that was never settled goes to the pool too, and leaves their own month alone", async () => {
      await pg.guest("a");
      await pg.rpc("spend_hold", { p_user: id("a"), p_feature: "tts", p_model: "tts", p_held: 9000, p_small_model: null, p_small_held: null, p_most_open: 24, p_kind: "tts_chars", p_amount: 225 });
      expect(await pg.month("a")).toMatchObject([{ spent: 0, held: 0 }]);
      await pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");
      await pg.rpc("spend_state", { p_user: id("a") });
      expect(await pg.month("a")).toMatchObject([{ spent: 0, held: 0 }]);
      expect(await pg.pool()).toMatchObject({ spent: 9000 });
    });
    it("have a guest's day for voice", async () => {
      await pg.guest("a");
      const say = (n: string, k: string, v: number) => pg.rpc("bump_usage", { p_user: id(n), p_kind: k, p_amount: v });
      expect([await say("a", "tts_chars", 8000), await say("a", "tts_chars", 1), await say("b", "tts_chars", 40_000)]).toEqual([true, false, true]);
      expect([await say("a", "deepgram_token", 24), await say("a", "deepgram_token", 1), await say("a", "stt", 201)]).toEqual([true, false, false]);
    });
  });

  it("listening passes: 60 a day", async () => {
    const pass = (n: number) => pg.rpc("bump_usage", { p_user: id("a"), p_kind: "deepgram_token", p_amount: n });
    expect([await pass(60), await pass(1)]).toEqual([true, false]);
  });

  it("a new month starts empty, and a call from the old one stays in the old one", async () => {
    const h = await hold("a", 6_000_000);
    await pg.sql("update public.spend_calls set month = month - interval '1 month'; update public.spend_months set month = month - interval '1 month'");
    expect(await hold("a", 6_000_000)).toMatchObject({ state: "ok", percent: 0 });
    await settle(h.id, 777);
    expect(await pg.month("a")).toMatchObject([{ spent: 777, held: 0 }, { spent: 0, held: 6_000_000 }]);
    const chicago = await pg.sql("select date_trunc('month', now() at time zone 'America/Chicago')::date");
    expect((await pg.month("a"))[1].month).toBe(chicago);
  });

  it("an account's own limit goes before its plan's; no known plan is refused", async () => {
    await pg.sql(`insert into public.spend_overrides values ('${id("a")}', 100)`);
    expect((await hold("a", 101)).state).toBe("month_limit");
    await pg.sql(`update public.spend_overrides set monthly_micros = 50000000`);
    expect((await hold("a", 20_000_000)).state).toBe("ok");
    await pg.sql(`update public.profiles set plan = 'dev' where id = '${id("b")}'`);
    expect((await hold("b", 7_000_000)).state).toBe("ok");
    await pg.sql(`update public.profiles set plan = 'odd' where id = '${id("c")}'`);
    await expect(hold("c", 1)).rejects.toThrow(/no_limit_for_user/);
  });

  it("a student reads only their own month, writes nothing and runs nothing", async () => {
    await spend("a", 10);
    await spend("b", 20);
    expect(await pg.asUser("a", "select spent_micros from public.spend_months")).toBe("10");
    const no = [
      "select * from public.spend_calls", "select * from public.spend_overrides", "select * from public.spend_limits", "select * from public.spend_pools", "update public.spend_pools set limit_micros = 1", "truncate public.profiles cascade", "truncate public.usage", "truncate public.plan_limits",
      "update auth.users set is_anonymous = false", `select public.is_guest('${id("b")}')`, `select public.spend_beat('${id("a")}', 0)`,
      "update public.spend_months set spent_micros = 0", "delete from public.spend_months", "truncate public.spend_months",
      `insert into public.spend_overrides values ('${id("a")}', 999999999)`, "update public.spend_limits set monthly_micros = 999999999",
      "update public.profiles set plan = 'dev'", `insert into public.profiles (id, plan) values ('${id("a")}', 'dev') on conflict (id) do update set plan = 'dev'`,
      `select public.spend_hold('${id("a")}', 'x', 'm', 1, null, null, 9, 'claude', 1)`, `select public.spend_settle('${id("a")}', 'done', 0, 0, 0, 0, 0, 0)`,
      `select public.spend_state('${id("b")}')`, `select public.spend_look('${id("b")}', current_date)`, `select public.spend_sweep('${id("b")}')`,
      `select public.bump_usage('${id("b")}', 'claude', 400)`, `select public.bump_usage('${id("a")}', 'claude', -400)`,
    ];
    for (const role of ["authenticated", "anon"]) for (const q of no) await expect(pg.asUser("a", q, role), `${role}: ${q}`).rejects.toThrow(/permission denied/);
    await expect(pg.asUser("a", "select * from public.spend_months", "anon")).rejects.toThrow(/permission denied/);
    // deleting their profile (which would drop the plan) does nothing either
    await pg.asUser("a", "delete from public.profiles");
    expect(await pg.sql("select count(*) from public.profiles")).toBe("3");
    expect(await pg.rpc("bump_usage", { p_user: id("a"), p_kind: "claude", p_amount: 1 })).toBe(true); // (the server still can)
  }, 60_000);

  it("deleting an account takes its spending rows along", async () => {
    await pg.sql(`insert into auth.users (id) values ('${id("z")}')`);
    await spend("z", 10);
    await pg.sql(`insert into public.spend_overrides values ('${id("z")}', 5); delete from public.usage; delete from public.profiles where id = '${id("z")}'; delete from auth.users where id = '${id("z")}'`);
    expect(await pg.sql(`select (select count(*) from public.spend_months where user_id = '${id("z")}') + (select count(*) from public.spend_calls where user_id = '${id("z")}')`)).toBe("0");
  });
});
