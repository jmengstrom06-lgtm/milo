import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { build } = require("../tools/nightly-report.cjs") as { build: (dir: string) => string };

describe("nightly report", () => {
  it("lists failures first with their details", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    for (const [name, s] of Object.entries({
      "nightly-unit": { suite: "unit", ok: true, seconds: 60, score: "Tests 1100 passed", fails: [], tail: "" },
      "nightly-guide": { suite: "guide", ok: false, seconds: 300, score: "Guide: 9/11", fails: ["FAIL lab 2 next"], tail: "boom" },
    })) {
      fs.mkdirSync(path.join(dir, name, "status"), { recursive: true });
      fs.writeFileSync(path.join(dir, name, "status", `${s.suite}.json`), JSON.stringify(s));
    }
    const md = build(dir);
    expect(md).toContain("# Milo nightly: 1 failing");
    expect(md.indexOf("| guide")).toBeLessThan(md.indexOf("| unit"));
    expect(md).toContain("- FAIL lab 2 next");
    expect(md).toContain("1 of 2 passed");
  });

  it("finds status files at the top of an artifact (the Mac job uploads status/ alone)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    fs.mkdirSync(path.join(dir, "nightly-mac"), { recursive: true });
    fs.writeFileSync(path.join(dir, "nightly-mac", "mac.json"), JSON.stringify({ suite: "mac-build", ok: true, seconds: 300, score: "", fails: [], tail: "" }));
    fs.writeFileSync(path.join(dir, "nightly-mac", "mac-smoke.json"), JSON.stringify({ suite: "mac-smoke", ok: false, seconds: 90, score: "7/11 flows", fails: ["FAIL chat: no reply"], tail: "" }));
    fs.mkdirSync(path.join(dir, "nightly-doc", "evals", "results"), { recursive: true });
    fs.writeFileSync(path.join(dir, "nightly-doc", "evals", "results", "x.json"), JSON.stringify({ not: "a status" }));
    const md = build(dir);
    expect(md).toContain("| mac-build | pass");
    expect(md).toContain("| mac-smoke | **FAIL** | 7/11 flows");
    expect(md).toContain("- FAIL chat: no reply");
    expect(md).toContain("1 of 2 passed");
  });

  it("says all green when nothing failed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    fs.mkdirSync(path.join(dir, "a", "status"), { recursive: true });
    fs.writeFileSync(path.join(dir, "a", "status", "unit.json"), JSON.stringify({ suite: "unit", ok: true, seconds: 1, score: "", fails: [], tail: "" }));
    expect(build(dir)).toContain("all green");
  });
});

describe("nightly report: the week's AI cost line", () => {
  const { weekLine } = require("../tools/nightly-report.cjs") as { weekLine: (rows: unknown[], history: unknown[], now?: number) => string };
  const now = Date.parse("2026-12-09T08:40:00Z");
  const night = (date: string, usd: number, stream = 0) => ({ date, suites: [{ suite: "classes", ok: true, cost_usd: usd, ...(stream ? { stream_usd: stream } : {}) }] });
  it("adds tonight and the 6 nights before it (streamed calls too), and says what a month at that rate costs", () => {
    const history = [night("2026-12-01T08:30:00Z", 100), night("2026-12-03T08:30:00Z", 2, 1), night("2026-12-08T08:30:00Z", 4)];
    const line = weekLine([{ suite: "classes", cost_usd: 3, stream_usd: 0 }], history, now);
    // Dec 1 is more than 6 days back: not counted. 3 + (2 + 1) + 4 = $10 over 3 nights
    expect(line).toBe("Last 7 days, nightly only: $10.00 over 3 nights (about $100.00 a month at that rate). PR runs are not counted here.");
  });
  it("with no history it is tonight alone", () => {
    expect(weekLine([{ suite: "router", cost_usd: 0.5 }], [], now)).toMatch(/^Last 7 days, nightly only: \$0\.50 over 1 night \(about \$15\.00 a month/);
  });
});

describe("nightly report: off nights are not passes", () => {
  const { build: buildWith, compare } = require("../tools/nightly-report.cjs") as {
    build: (dir: string, prev?: unknown, expected?: string[], history?: unknown[]) => string;
    compare: (prev: unknown, cur: unknown) => string[];
  };
  const write = (dir: string, s: Record<string, unknown>) => {
    fs.mkdirSync(path.join(dir, `nightly-${s.suite}`, "status"), { recursive: true });
    fs.writeFileSync(path.join(dir, `nightly-${s.suite}`, "status", `${s.suite}.json`), JSON.stringify(s));
  };
  const offNight = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    write(dir, { suite: "unit", ok: true, seconds: 60, score: "Tests 2966 passed", fails: [], tail: "", mode: "full", cost_usd: 0 });
    write(dir, { suite: "classes", ok: true, seconds: 0, score: "", fails: [], tail: "", mode: "off", cost_usd: 0 });
    write(dir, { suite: "router", ok: true, seconds: 0, score: "", fails: [], tail: "", mode: "off", cost_usd: 0 });
    write(dir, { suite: "doc", ok: false, seconds: 0, score: "", fails: ["FAIL BLOCKED"], tail: "", mode: "blocked", cost_usd: 0 });
    return dir;
  };

  it("never says every suite ran in full when some were off or blocked (Dec 4: 11 suites off, report said all ran in full)", () => {
    const md = buildWith(offNight(), null, [], []);
    expect(md).not.toContain("Every suite ran in full tonight.");
    expect(md).toContain("Off night, not run (nothing paid): classes, router.");
    expect(md).toContain("Blocked by the budget (counted as failing): doc.");
  });

  it("the headline counts only suites that ran; a budget-blocked suite still counts as failing", () => {
    const md = buildWith(offNight(), null, [], []);
    expect(md).toContain("# Milo nightly: 1 failing");
    expect(md).toContain("1 of 2 run passed; 2 off tonight (not run).");
    expect(md).not.toContain("of 4 passed");
  });

  it("a budget-blocked suite after a pass is still WORSE (it fails on purpose)", () => {
    const prev = { suites: [{ suite: "doc", ok: true, pass: 39, total: 39, mode: "full" }] };
    const cur = { suites: [{ suite: "doc", ok: false, mode: "blocked" }] };
    expect(compare(prev, cur)).toEqual(["- doc: WORSE (was passing)"]);
  });

  it("still says every suite ran in full on a full night", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    write(dir, { suite: "unit", ok: true, seconds: 60, score: "", fails: [], tail: "", mode: "full", cost_usd: 0 });
    write(dir, { suite: "classes", ok: true, seconds: 60, score: "40/40", fails: [], tail: "", mode: "full", cost_usd: 1 });
    const md = buildWith(dir, null, [], []);
    expect(md).toContain("Every suite ran in full tonight.");
    expect(md).toContain("2 of 2 passed.");
  });

  it("an off night is never 'better (now passing)' after a failure", () => {
    const prev = { suites: [{ suite: "classes", ok: false, pass: 30, total: 40, mode: "full" }, { suite: "unit", ok: true, mode: "full" }] };
    const cur = { suites: [{ suite: "classes", ok: true, mode: "off" }, { suite: "unit", ok: true, mode: "full" }] };
    const lines = compare(prev, cur);
    expect(lines.join("\n")).not.toContain("classes: better");
    expect(lines).toContain("- classes: not run tonight (off night); still failing from its last run");
  });

  it("the table never says 'pass' for a suite that did not run (Dec 5: 11 off-night suites listed as pass)", () => {
    const md = buildWith(offNight(), null, [], []);
    const row = (suite: string) => md.split("\n").find((l) => l.startsWith(`| ${suite} |`)) || "";
    expect(row("classes")).toMatch(/^\| classes \| not run \|/);
    expect(row("router")).toMatch(/^\| router \| not run \|/);
    expect(row("unit")).toMatch(/^\| unit \| pass \|/);
    expect(row("doc")).toMatch(/^\| doc \| \*\*FAIL\*\* \|/);
  });

  it("an off night that follows a pass is not a change", () => {
    const prev = { suites: [{ suite: "classes", ok: true, pass: 40, total: 40, mode: "full" }] };
    const cur = { suites: [{ suite: "classes", ok: true, mode: "off" }] };
    expect(compare(prev, cur)).toEqual(["No change in any suite."]);
  });

  it("all suites off is never 'all green'", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    write(dir, { suite: "classes", ok: true, seconds: 0, score: "", fails: [], tail: "", mode: "off", cost_usd: 0 });
    const md = buildWith(dir, null, [], []);
    expect(md).toContain("# Milo nightly: nothing ran (all off)");
    expect(md).not.toContain("all green");
  });

  it("a failure after an off night never says 'was passing'", () => {
    const prev = { suites: [{ suite: "classes", ok: true, mode: "off" }] };
    const cur = { suites: [{ suite: "classes", ok: false, pass: 30, total: 40, mode: "sample" }] };
    expect(compare(prev, cur)).toEqual(["- classes: FAILING (last night was an off night)"]);
  });

  // Dec 8: Monday Dec 7's 11 real-AI suites were blocked by the daily budget (JAK-26), then Tuesday was an off night.
  // The report said "still failing from its last run" for all 11, but none had failed a test: they never started.
  it("an off night after a budget-blocked night says blocked, not 'still failing' (Dec 8)", () => {
    const prev = { suites: [{ suite: "router", ok: false, mode: "blocked" }] };
    const cur = { suites: [{ suite: "router", ok: true, mode: "off" }] };
    const lines = compare(prev, cur);
    expect(lines).toEqual(["- router: not run tonight (off night); its last run was blocked by the budget (no test result)"]);
    expect(lines.join("\n")).not.toContain("still failing");
  });

  it("a real failure after a budget-blocked night is never silent (Dec 8: it fell through to 'No change')", () => {
    const prev = { suites: [{ suite: "classes", ok: false, mode: "blocked" }] };
    const cur = { suites: [{ suite: "classes", ok: false, pass: 30, total: 40, mode: "sample" }] };
    expect(compare(prev, cur)).toEqual(["- classes: FAILING (last night was blocked by the budget)"]);
  });

  it("blocked two nights running says so", () => {
    const prev = { suites: [{ suite: "doc", ok: false, mode: "blocked" }] };
    const cur = { suites: [{ suite: "doc", ok: false, mode: "blocked" }] };
    expect(compare(prev, cur)).toEqual(["- doc: BLOCKED by the budget again (no test result)"]);
  });

  it("a pass after a budget-blocked night is passing, not 'better' (nothing failed before)", () => {
    const prev = { suites: [{ suite: "doc", ok: false, mode: "blocked" }] };
    const cur = { suites: [{ suite: "doc", ok: true, pass: 39, total: 39, mode: "full" }] };
    expect(compare(prev, cur)).toEqual(["- doc: passing (last night was blocked by the budget)"]);
  });

  it("an off night after a real failure still says still failing", () => {
    const prev = { suites: [{ suite: "assignments", ok: false, pass: 10, total: 12, mode: "full" }] };
    const cur = { suites: [{ suite: "assignments", ok: true, mode: "off" }] };
    expect(compare(prev, cur)).toEqual(["- assignments: not run tonight (off night); still failing from its last run"]);
  });

  it("an off row that says it failed is still a failure, not 'off'", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    write(dir, { suite: "unit", ok: true, seconds: 1, score: "", fails: [], tail: "", mode: "full", cost_usd: 0 });
    write(dir, { suite: "classes", ok: false, seconds: 0, score: "", fails: ["boom"], tail: "", mode: "off", cost_usd: 0 });
    const md = buildWith(dir, null, [], []);
    expect(md).toContain("# Milo nightly: 1 failing");
    expect(md).toContain("1 of 2 passed.");
  });
});
