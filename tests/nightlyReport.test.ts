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

  it("says all green when nothing failed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-"));
    fs.mkdirSync(path.join(dir, "a", "status"), { recursive: true });
    fs.writeFileSync(path.join(dir, "a", "status", "unit.json"), JSON.stringify({ suite: "unit", ok: true, seconds: 1, score: "", fails: [], tail: "" }));
    expect(build(dir)).toContain("all green");
  });
});
