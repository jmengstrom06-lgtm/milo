// Row-level security and limits of the wrong_reports table, on a real (throwaway) Postgres: initdb in a temp folder,
// Supabase's roles and auth.uid() from supabase/tests/supabase-shim.sql, then the migration, then
// supabase/tests/wrong_reports.test.sql (every check raises on failure). Never touches any Supabase project.
// GitHub's ubuntu runners have PostgreSQL installed (not running); this starts its own on a private socket.
// Without Postgres binaries it fails in CI (CI must prove it) and is skipped on a laptop that has none.
import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const MIGRATION = path.join(ROOT, "supabase/migrations/20261202000000_wrong_reports.sql");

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

describe("wrong_reports table (SQL, row-level security)", () => {
  it.runIf(!bin && need)("has Postgres in CI", () => {
    expect(bin, "no initdb found: CI must run the SQL tests").toBeTruthy();
  });

  it.runIf(!!bin)(
    "students add/read/delete only their own rows, anon gets nothing, service role reads all, limits hold",
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-pg-"));
      // initdb refuses to run as root: run the server as the postgres user then
      const as = (cmd: string, args: string[]) => (root ? ["runuser", ["-u", "postgres", "--", cmd, ...args]] : [cmd, args]) as [string, string[]];
      if (root) execFileSync("chown", ["postgres", dir]);
      const data = path.join(dir, "data");
      const run = (cmd: string, args: string[], input?: string) => {
        const [c, a] = as(path.join(bin!, cmd), args);
        return execFileSync(c, a, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], cwd: dir });
      };
      const port = String(54000 + Math.floor(Math.random() * 900));
      run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-instructions"]);
      run("pg_ctl", ["-D", data, "-w", "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "-l", path.join(dir, "log"), "start"]);
      try {
        const sql = [
          fs.readFileSync(path.join(ROOT, "supabase/tests/supabase-shim.sql"), "utf8"),
          fs.readFileSync(MIGRATION, "utf8"),
          fs.readFileSync(path.join(ROOT, "supabase/tests/wrong_reports.test.sql"), "utf8"),
        ].join("\n");
        let out = "";
        try {
          out = run("psql", ["-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"], sql);
        } catch (e) {
          const err = e as { stdout?: string; stderr?: string };
          throw new Error(`SQL test failed:\n${err.stderr || ""}\n${(err.stdout || "").slice(-2000)}`);
        }
        expect(out).toContain("ALL WRONG_REPORTS SQL TESTS PASSED");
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
