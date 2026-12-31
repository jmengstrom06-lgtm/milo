// The everyday lane in the database itself, on a real Postgres (supabase/migrations/20270102000000_everyday.sql).
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgBin } from "./helpers/roomsPg";
import { EVERYDAY, id, startSpend, type Rules } from "./helpers/spendPg";
import { startSync } from "./helpers/syncPg";

const NINE = { p_feature: "claude", p_model: "sonnet", p_held: 60_000, p_small_model: "haiku", p_small_held: 3000, p_most_open: 24, p_kind: "claude", p_amount: 1 };

// twice: as it was made, and with everything that came after it (its numbers, today's rules)
describe.runIf(!!pgBin()).each<[string, Rules]>([["", true], [", with jobs", "jobs, old numbers"]])("the everyday lane, in the database%s", (_, rules) => {
  let pg: ReturnType<typeof startSpend>;
  beforeAll(() => void (pg = startSpend(rules)), 60_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.clear());
  const first = (n = "a", held = 5000, o = {}) => pg.rpc("spend_hold", { p_user: id(n), ...NINE, p_model: "haiku", p_held: held, p_small_model: null, p_small_held: null, p_every_held: held, p_every_first: true, p_what: "chat", ...o });
  const chat = (n = "a", o = {}) => pg.rpc("spend_hold", { p_user: id(n), ...NINE, p_every_held: 5000, ...o });
  const settle = (call: string, cost: number, status = "done") => pg.rpc("spend_settle", { p_id: call, p_status: status, p_cost: cost, p_in: 1, p_out: 2, p_read: 3, p_write: 4, p_searches: 0 });
  const set = (n: string, o: { month?: number; every?: number }) => pg.sql(`insert into public.spend_months (user_id, month, spent_micros, every_spent) values ('${id(n)}', date_trunc('month', now() at time zone 'America/Chicago')::date, ${o.month ?? 0}, ${o.every ?? 0}) on conflict (user_id, month) do update set spent_micros = excluded.spent_micros, every_spent = excluded.every_spent`);
  const old = () => pg.sql("update public.spend_calls set at = now() - interval '16 minutes'");

  it("first: never looks at the month, never touches it, and leaves percent alone", async () => {
    await set("a", { month: 6_000_000 });
    const h = await first();
    expect(h).toMatchObject({ state: "ok", bucket: "every", model: "haiku", percent: 100, every: "on" });
    expect(await pg.every("a")).toEqual([{ spent: 0, held: 5000 }]);
    await settle(h.id, 700);
    expect(await settle(h.id, 700)).toBe(false);
    expect(await pg.every("a")).toEqual([{ spent: 700, held: 0 }]);
    expect(await pg.month("a")).toMatchObject([{ spent: 6_000_000, held: 0 }]);
  });
  it("a chat goes there on month_limit and day_limit, never on busy", async () => {
    expect(await chat()).toMatchObject({ state: "ok", bucket: "month", model: "sonnet" });
    expect(await chat("a", { p_most_open: 1 })).toMatchObject({ state: "busy" });
    await pg.sql("update public.usage set amount = 400 where kind = 'claude'");
    expect(await chat()).toMatchObject({ state: "ok", bucket: "every", model: "haiku" });
    await set("b", { month: 6_000_000 });
    expect(await chat("b")).toMatchObject({ state: "ok", bucket: "every" });
    expect(await chat("b", { p_every_held: null })).toMatchObject({ state: "month_limit", every: "on" });
    await set("c", { month: 5_990_000 }); // (held by a call that runs: it waits)
    await chat("c", { p_held: 8000, p_small_held: 8000 });
    expect(await chat("c")).toMatchObject({ state: "busy" });
  });
  it("50 at the same moment: 3 there, the rest in the month; with no month left the rest wait", async () => {
    const all = await Promise.all(Array.from({ length: 50 }, () => first("a", 1000, { p_most_open: 100 })));
    expect(all.filter((r) => r.bucket === "every")).toHaveLength(3);
    expect(all.filter((r) => r.bucket === "month")).toHaveLength(47);
    expect(await pg.every("a")).toEqual([{ spent: 0, held: 3000 }]);
    await set("b", { month: 6_000_000 });
    const none = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? first("b") : chat("b"))));
    expect(none.filter((r) => r.state === "ok")).toHaveLength(3);
    expect(none.filter((r) => r.state === "busy")).toHaveLength(47); // (never "wait until next month")
  }, 60_000);
  it("20 in a minute", async () => {
    await set("a", { month: 6_000_000 });
    for (let i = 0; i < 20; i++) await settle((await first("a", 10)).id, 1);
    expect(await first("a", 10)).toMatchObject({ state: "busy", every: "on" });
    await pg.sql("update public.spend_calls set at = at - interval '61 seconds'");
    expect((await first("a", 10)).state).toBe("ok");
  }, 60_000);
  it("30 cents and 400 questions a day, 2.50 a month: what it holds never passes them, and the state says which", async () => {
    await set("a", { month: 6_000_000 });
    await settle((await first()).id, 290_001);
    const two = [await first(), await first()];
    expect(two.map((r) => r.state)).toEqual(["ok", "busy"]);
    await settle(two[0].id, 5000);
    expect(await first()).toMatchObject({ state: "month_limit", every: "day" });
    await pg.sql("update public.spend_calls set at = at - interval '1 day'"); // (the next day)
    expect(await first()).toMatchObject({ state: "ok" });
    await pg.sql("update public.usage set amount = 400 where kind = 'everyday'");
    expect(await first()).toMatchObject({ state: "month_limit", every: "day" });
    await set("b", { every: 2_494_001 });
    expect(await first("b")).toMatchObject({ state: "ok", bucket: "month", every: "out" });
    await set("b", { every: 2_494_000 });
    expect(await first("b")).toMatchObject({ bucket: "every" });
    expect(await pg.sql("select 'on' = (public.spend_look('" + id("c") + "', current_date) ->> 'every')")).toBe("t");
  });
  it("one that nobody came back for is swept into the lane, one from each bucket at once; a late true cost corrects it there", async () => {
    const e = await first(), m = await chat();
    await pg.rpc("spend_beat", { p_id: e.id, p_micros: 900 });
    await old();
    await pg.rpc("spend_state", { p_user: id("a") });
    expect([await pg.every("a"), await pg.month("a")]).toMatchObject([[{ spent: 900, held: 0 }], [{ spent: 60_000, held: 0 }]]);
    await settle(e.id, 300);
    await settle(m.id, 10);
    expect([await pg.every("a"), await pg.month("a")]).toMatchObject([[{ spent: 300, held: 0 }], [{ spent: 10, held: 0 }]]);
  });
  it("the month turns over while one runs: it is paid by the old one", async () => {
    const e = await first();
    await pg.sql("update public.spend_calls set month = month - interval '1 month'; update public.spend_months set month = month - interval '1 month'");
    expect(await first()).toMatchObject({ state: "ok" });
    await settle(e.id, 77);
    expect(await pg.every("a")).toEqual([{ spent: 77, held: 0 }, { spent: 0, held: 5000 }]);
  });
  it("holding, settling, beating and sweeping at the same moment: nothing is stuck and the sums are right", async () => {
    await pg.sql("update public.spend_limits set every_day_micros = 9000000, every_micros = 9000000");
    const go = async (i: number) => {
      const h = await (i % 2 ? first("a", 1000) : chat("a", { p_held: 1000 }));
      if (!h.id) return;
      await Promise.all([pg.rpc("spend_beat", { p_id: h.id, p_micros: 10 }), pg.rpc("spend_state", { p_user: id("a") }), settle(h.id, 100), settle(h.id, 100)]);
    };
    await Promise.all(Array.from({ length: 24 }, (_, i) => go(i)));
    const sums = JSON.parse(await pg.sql("select json_object_agg(bucket, n) from (select bucket, sum(cost_micros) as n from public.spend_calls group by 1) x"));
    expect(await pg.every("a")).toEqual([{ spent: sums.every, held: 0 }]);
    expect(await pg.month("a")).toMatchObject([{ spent: sums.month, held: 0 }]);
    await pg.sql("update public.spend_limits set every_day_micros = 300000, every_micros = 2500000 where plan <> 'guest'; update public.spend_limits set every_day_micros = 0, every_micros = 0 where plan = 'guest'");
  }, 60_000);
  it("guests have none, whatever the table or their own row says", async () => {
    await pg.guest("a");
    await pg.sql(`update public.spend_limits set every_micros = 9000000, every_day_micros = 9000000 where plan = 'guest'; insert into public.spend_overrides (user_id, monthly_micros, every_micros) values ('${id("a")}', 500000, 9000000)`);
    expect(await first()).toMatchObject({ bucket: "month", every: "none" });
    await pg.sql("update public.spend_limits set every_micros = 0, every_day_micros = 0 where plan = 'guest'");
  });
  it("switched off (0), and a question dearer than any that may go there: the month", async () => {
    expect(await first("a", 6001)).toMatchObject({ bucket: "month", every: "on" });
    await pg.sql("update public.spend_limits set every_micros = 0");
    expect(await first()).toMatchObject({ bucket: "month", every: "none" });
    await pg.sql("update public.spend_limits set every_micros = 2500000 where plan <> 'guest'");
    await expect(first("a", -1)).rejects.toThrow(/bad_hold/);
    await expect(chat("a", { p_every_held: -1 })).rejects.toThrow(/bad_hold/);
  });
  it("one function, and the server's code from before calls it as it did", async () => {
    expect(await pg.sql("select count(*) from pg_proc where proname = 'spend_hold'")).toBe("1");
    await set("a", { month: 6_000_000 });
    expect(await pg.rpc("spend_hold", { p_user: id("a"), ...NINE })).toMatchObject({ state: "month_limit", why: "month" });
    expect(await pg.rpc("spend_hold", { p_user: id("b"), ...NINE })).toMatchObject({ state: "ok", model: "sonnet" });
    expect(await pg.sql("select bucket || coalesce(what, '-') from public.spend_calls")).toBe("month-");
  });
  it("a student runs none of it and sees neither Jake's lists nor the calls; Jake's lists add up", async () => {
    await settle((await first()).id, 5000);
    await settle((await chat("b", { p_what: "homework" })).id, 1_234_567);
    const types = "uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text" + (rules === true ? "" : ", uuid");
    for (const role of ["anon", "authenticated"]) {
      expect(await pg.sql(`select has_function_privilege('${role}', 'public.spend_hold(${types})', 'execute')`)).toBe("f");
      for (const q of ["select * from public.spend_by_month", "select * from public.spend_by_student", "select * from public.spend_calls", "select * from public.spend_limits", `select public.spend_hold('${id("a")}', 'x', 'm', 1, null, null, 9, 'claude', 1)`, `select public.spend_look('${id("b")}', current_date)`, `select public.spend_sweep('${id("b")}')`, `select public.spend_settle('${id("a")}', 'done', 0, 0, 0, 0, 0, 0)`]) await expect(pg.asUser("a", q, role), `${role}: ${q}`).rejects.toThrow(/permission denied/);
    }
    expect(await pg.asUser("a", "select what_for, calls, dollars, dollars_everyday, cents_per_call from public.spend_by_month", "service_role")).toBe("homework|1|1.23|0.00|123.46\nchat|1|0.01|0.01|0.50");
    expect(await pg.asUser("a", "select student, dollars, dollars_month, dollars_everyday, calls from public.spend_by_student", "service_role")).toBe("b@x.edu|1.23|1.23|0.00|1\na@x.edu|0.01|0.00|0.01|1");
  });
});

it.runIf(!!pgBin())("runs after the phone's, not before it; the undo note really undoes it, and it can be put back", async () => {
  const p = await startSync(), text = fs.readFileSync(EVERYDAY, "utf8"), read = (f: string) => fs.readFileSync(path.join(__dirname, "../supabase/migrations", f), "utf8");
  try {
    const look = "select md5(string_agg(d, '|' order by d)) from (select pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') as d from pg_proc p where pronamespace = 'public'::regnamespace union all select table_name || column_name from information_schema.columns where table_schema = 'public' union all select plan || kind || daily_limit from public.plan_limits) x";
    const was = await p.sql(look);
    await p.sql(text);
    expect(await p.sql(look)).not.toBe(was);
    const note = text.split("-- To undo")[1].split("\n\n")[0].split("\n").slice(1).map((x) => x.replace(/^--\s*/, "")).filter((x) => /;$/.test(x)).join("\n");
    const limits = read("20261230000000_spend_limits.sql"), phone = read("20270101000000_phone.sql");
    const fn = (from: string, n: string) => new RegExp(`create function public\\.${n}\\([^]*?\\n(?:end )?\\$\\$;`).exec(from)![0].replace("create function", "create or replace function");
    const rights = /revoke all on function public\.is_guest[^]*?to service_role;/.exec(limits)![0];
    await p.sql([note, ...["spend_look", "spend_sweep", "spend_hold", "spend_settle"].map((n) => fn(limits, n)), rights, fn(phone, "spend_keep"), fn(phone, "spend_take")].join("\n"));
    expect(await p.sql(look)).toBe(was);
    await p.sql(text);
  } finally {
    p.stop();
  }
  const early = startSpend();
  try {
    await expect(early.sql(text)).rejects.toThrow(/run 20270101000000_phone\.sql first/);
  } finally {
    early.stop();
  }
}, 120_000);
