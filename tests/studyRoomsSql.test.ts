// Row-level security and limits of the study rooms, on a real (throwaway) Postgres: initdb in a temp folder,
// Supabase's roles and auth.uid() from supabase/tests/supabase-shim.sql, then the migration, then
// supabase/tests/study_rooms.test.sql (every check raises on failure). Never touches any Supabase project.
// GitHub's ubuntu runners have PostgreSQL installed (not running); this starts its own on a private socket.
// Without Postgres binaries it fails in CI (CI must prove it) and is skipped on a laptop that has none.
import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const MIGRATION = path.join(ROOT, "supabase/migrations/20261226000000_study_rooms.sql");

function pgBin(): string | null {
  const fromPath = spawnSync("sh", ["-c", "command -v initdb"], { encoding: "utf8" }).stdout.trim();
  if (fromPath) return path.dirname(fromPath);
  const base = "/usr/lib/postgresql";
  if (!fs.existsSync(base)) return null;
  const versions = fs.readdirSync(base).filter((v) => fs.existsSync(path.join(base, v, "bin", "initdb"))).sort((a, b) => Number(b) - Number(a));
  return versions.length ? path.join(base, versions[0], "bin") : null;
}

const bin = pgBin();
const root = typeof process.getuid === "function" && process.getuid() === 0;
const need = !!process.env.CI;

describe("study rooms (SQL, row-level security)", () => {
  it.runIf(!bin && need)("has Postgres in CI", () => {
    expect(bin, "no initdb found: CI must run the SQL tests").toBeTruthy();
  });

  it.runIf(!!bin)(
    "two members share a room; third users, waiting users, leavers and anon get nothing; codes, answers, caps and races hold",
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-pg-rooms-"));
      // initdb refuses to run as root: run the server as the postgres user then
      const as = (cmd: string, args: string[]) => (root ? ["runuser", ["-u", "postgres", "--", cmd, ...args]] : [cmd, args]) as [string, string[]];
      if (root) execFileSync("chown", ["postgres", dir]);
      const data = path.join(dir, "data");
      const run = (cmd: string, args: string[], input?: string) => {
        const [c, a] = as(path.join(bin!, cmd), args);
        return execFileSync(c, a, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], cwd: dir });
      };
      const port = String(55000 + Math.floor(Math.random() * 900));
      run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-instructions"]);
      run("pg_ctl", ["-D", data, "-w", "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "-l", path.join(dir, "log"), "start"]);
      try {
        const sql = [
          fs.readFileSync(path.join(ROOT, "supabase/tests/supabase-shim.sql"), "utf8"),
          // a real Supabase project also lets every role run new functions by default: the migration must take that back
          "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;",
          fs.readFileSync(MIGRATION, "utf8"),
          fs.readFileSync(path.join(ROOT, "supabase/tests/study_rooms.test.sql"), "utf8"),
        ].join("\n");
        let out = "";
        try {
          out = run("psql", ["-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"], sql);
        } catch (e) {
          const err = e as { stdout?: string; stderr?: string };
          throw new Error(`SQL test failed:\n${err.stderr || ""}\n${(err.stdout || "").slice(-2000)}`);
        }
        expect(out).toContain("ALL STUDY_ROOMS SQL TESTS PASSED");
      } finally {
        try {
          run("pg_ctl", ["-D", data, "-m", "immediate", "stop"]);
        } catch {
          /* already down */
        }
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000
  );
});
