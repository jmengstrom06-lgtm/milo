// The nightly gate: a scheduled start skips when an earlier nightly on main already ran that night.
// Found Dec 6 2026 (supervisor): GitHub's crons didn't skip, they came about 9 hours late (08:13 UTC fired at
// ~17:00, 09:47 at ~18:25). The gate only looked back 5 hours, so the late 08:13 start ran a SECOND nightly at
// ~11am Chicago on Dec 3, 4 and 5 after the supervisor had already started one at ~09:50 UTC. On a paid night
// that spends the samples twice (or reports BLOCKED failures on a full night), and every duplicate adds an
// extra line to the scorecard, so "vs last night" compares a night with itself.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const gate = require("../tools/nightly-gate.cjs") as { since: (now: number) => string; chicagoMidnight: (now: number) => number };
const at = (iso: string) => Date.parse(iso);

describe("nightly gate: one nightly per Chicago day", () => {
  it("a late 08:13 cron at 17:00 UTC sees the nightly started at 09:51 UTC the same day (Dec 6 2026)", () => {
    const since = gate.since(at("2026-12-06T17:00:00Z"));
    expect(since <= "2026-12-06T09:51:42Z").toBe(true);
    // ...but not yesterday's run
    expect(since > "2026-12-05T18:26:15Z").toBe(true);
    expect(since).toBe("2026-12-06T06:00:00Z"); // midnight CST
  });

  it("keeps the old 5-hour look-back right after midnight (a run at 11:30pm still counts at 2:13am)", () => {
    expect(gate.since(at("2026-12-06T08:13:00Z"))).toBe("2026-12-06T03:13:00Z");
  });

  it("midnight is right on both sides of daylight saving", () => {
    expect(new Date(gate.chicagoMidnight(at("2026-07-01T15:00:00Z"))).toISOString()).toBe("2026-07-01T05:00:00.000Z"); // CDT
    expect(new Date(gate.chicagoMidnight(at("2026-03-08T12:00:00Z"))).toISOString()).toBe("2026-03-08T06:00:00.000Z"); // spring forward day starts in CST
    expect(new Date(gate.chicagoMidnight(at("2026-11-01T12:00:00Z"))).toISOString()).toBe("2026-11-01T05:00:00.000Z"); // fall back day starts in CDT
    // 1am UTC is still the previous day in Chicago
    expect(new Date(gate.chicagoMidnight(at("2026-12-07T01:00:00Z"))).toISOString()).toBe("2026-12-06T06:00:00.000Z");
  });

  it("nightly.yml's gate uses it (checked out before the check), and still runs if it fails", () => {
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const gateJob = yml.slice(yml.indexOf("  gate:"), yml.indexOf("\n  test:"));
    expect(gateJob).toContain("node tools/nightly-gate.cjs since");
    expect(gateJob.indexOf("actions/checkout")).toBeGreaterThan(-1);
    expect(gateJob.indexOf("actions/checkout")).toBeLessThan(gateJob.indexOf("id: check"));
    // the old 5-hour window stays as the fallback, so an error never means a missed night
    expect(gateJob).toContain("date -u -d '5 hours ago'");
  });

  it("a GitHub blip while checking an earlier run is retried, not read as 'it never ran' (Dec 8 2026)", () => {
    // Dec 8: the late 08:13 cron (21:35 UTC) got an HTTP 502 checking run 48033743037's jobs; `|| n=0` read that as
    // "didn't run", so a second nightly ran the same Chicago day (on a paid night that spends the samples twice).
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const gateJob = yml.slice(yml.indexOf("  gate:"), yml.indexOf("\n  test:"));
    expect(gateJob).toMatch(/api\(\) \{[^}]*for i in 1 2 3/);
    expect(gateJob).toContain('n=$(api "$R/actions/runs/$id/jobs');
    expect(gateJob).toContain('st=$(api "$R/actions/runs/$id"');
    expect(gateJob).toContain('ids=$(api "$R/actions/workflows/nightly.yml/runs');
    expect(gateJob).not.toMatch(/\$\(gh api "\$R\/actions\/runs\/\$id/);
  });
});

