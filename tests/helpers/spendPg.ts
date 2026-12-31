// The spending rules on a throwaway Postgres, on top of the real accounts tables (baseline, policies). Never touches any Supabase project.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pgBin } from "./roomsPg";

export const id = (n: string) => `00000000-0000-4000-8000-0000000000${n.charCodeAt(0).toString(16)}`;
/** The migration of the everyday lane, and the one part of the phone's that it changes. */
export const EVERYDAY = path.join(__dirname, "../../supabase/migrations/20270102000000_everyday.sql");
/** The three plans, jobs, and what a failed one gives back. */
export const JOBS_SQL = path.join(__dirname, "../../supabase/migrations/20270103000000_plans_jobs.sql");
/** The rules of today with the numbers of the everyday lane's own time, so its tests (and those before it) hold for today's rules too. */
const OLD_NUMBERS = `update public.spend_limits set monthly_micros = 6000000, every_micros = 2500000, every_day_micros = 300000, loose_day_micros = 0 where plan in ('beta', 'pro');
update public.plan_limits set daily_limit = 400 where plan = 'beta' and kind = 'claude'; update public.plan_limits set daily_limit = 40000 where plan = 'beta' and kind = 'tts_chars';`;
/** false: as it was before the everyday lane. true: with it. jobs: as it is now. */
export type Rules = boolean | "jobs" | "jobs, old numbers";
export function startSpend(everyday: Rules = false) {
  const bin = pgBin()!, dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-pg-spend-")), root = process.getuid?.() === 0;
  if (root) execFileSync("chown", ["postgres", dir]);
  const as = (cmd: string, args: string[]) => (root ? ["runuser", ["-u", "postgres", "--", path.join(bin, cmd), ...args]] : [path.join(bin, cmd), args]) as [string, string[]];
  const run = (cmd: string, args: string[], input?: string) => execFileSync(...as(cmd, args), { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], cwd: dir });
  const port = String(57000 + Math.floor(Math.random() * 900)), data = path.join(dir, "data");
  run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-instructions"]);
  run("pg_ctl", ["-D", data, "-w", "-o", `-k ${dir} -p ${port} -c listen_addresses='' -c max_connections=120`, "-l", path.join(dir, "log"), "start"]);
  const PSQL = ["-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"];
  const read = (f: string) => fs.readFileSync(path.join(__dirname, "../..", f), "utf8");
  run("psql", PSQL, [
    read("supabase/tests/supabase-shim.sql"),
    "alter table auth.users add column is_anonymous boolean not null default false;", // (as Supabase has it)
    "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;",
    read("supabase/migrations/20261130000000_baseline.sql").replace(/^create extension.*$/m, ""), // (pg_net: only on Supabase)
    read("supabase/migrations/20261130000100_policies_functions.sql"),
    read("supabase/migrations/20261230000000_spend_limits.sql"),
    ...(everyday ? [/-- >>> spend_left[^]*?-- <<< spend_left/.exec(read("supabase/migrations/20270101000000_phone.sql"))![0], fs.readFileSync(EVERYDAY, "utf8")] : []),
    ...(typeof everyday === "string" ? [fs.readFileSync(JOBS_SQL, "utf8")] : []),
    everyday === "jobs, old numbers" ? OLD_NUMBERS : "",
    ...["a", "b", "c"].map((n) => `insert into auth.users (id, email) values ('${id(n)}', '${n}@x.edu');`),
  ].join("\n"));
  const sql = (q: string) =>
    new Promise<string>((ok, no) => {
      const [c, a] = as("psql", PSQL);
      const p = execFile(c, a, { encoding: "utf8", cwd: dir, maxBuffer: 1e8 }, (e, out, err) => (e ? no(new Error(err.trim() || e.message)) : ok(out.trim())));
      p.stdin!.end(q);
    });
  const asUser = (n: string, q: string, role = "authenticated") => sql(`set role ${role}; set request.jwt.claims = '${JSON.stringify({ sub: id(n), role })}'; ${q};`);
  const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);
  /** As the server's own client runs one. */
  const rpc = async (name: string, a: Record<string, unknown>) => JSON.parse((await asUser("a", `select to_json(public.${name}(${Object.entries(a).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")}))`, "service_role")) || "null");
  const month = async (n: string) => JSON.parse(await sql(`select coalesce(json_agg(json_build_object('month', month, 'spent', spent_micros, 'held', held_micros) order by month), '[]') from public.spend_months where user_id = '${id(n)}'`)) as { month: string; spent: number; held: number }[];
  const every = async (n: string) => JSON.parse(await sql(`select coalesce(json_agg(json_build_object('spent', every_spent, 'held', every_held) order by month), '[]') from public.spend_months where user_id = '${id(n)}'`)) as { spent: number; held: number }[];
  const guest = (n: string, on = true) => sql(`update auth.users set is_anonymous = ${on} where id = '${id(n)}'`);
  const pool = async () => JSON.parse((await sql("select json_build_object('spent', spent_micros, 'limit', limit_micros) from public.spend_pools")) || "null") as { spent: number; limit: number } | null;
  return {
    guest, pool, sql, asUser, rpc, month, every,
    clear: () => sql((typeof everyday === "string" ? "delete from public.spend_jobs; delete from public.spend_fund; delete from public.spend_left; " : "") + "delete from public.spend_calls; delete from public.spend_months; delete from public.spend_pools; update auth.users set is_anonymous = false; delete from public.spend_overrides; delete from public.usage; update public.profiles set plan = 'beta'"),
    stop: () => {
      try {
        run("pg_ctl", ["-D", data, "-m", "immediate", "stop"]);
      } catch {
        /* already down */
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Sound as the app sends it: 16 kHz, one channel, 16 bit. */
export function wav(seconds: number): Uint8Array {
  const b = Buffer.alloc(44 + Math.round(seconds * 32_000));
  b.write("RIFF", 0), b.writeUInt32LE(b.length - 8, 4), b.write("WAVEfmt ", 8), b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16_000, 24), b.writeUInt32LE(32_000, 28), b.writeUInt16LE(2, 32), b.writeUInt16LE(16, 34), b.write("data", 36), b.writeUInt32LE(b.length - 44, 40);
  return new Uint8Array(b);
}
