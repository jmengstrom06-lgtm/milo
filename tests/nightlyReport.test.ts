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
