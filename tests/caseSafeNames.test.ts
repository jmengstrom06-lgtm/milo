// Macs treat "FirstRun.tsx" and "firstRun.ts" as the same name, so the Mac build
// picks the wrong file. This broke the release build once. Never again.
import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("file names are safe on a Mac", () => {
  it("no two source files differ only by letter case", () => {
    const files = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(Boolean);
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const f of files) {
      // Imports leave off the extension, so "a/Foo.tsx" and "a/foo.ts" clash too.
      const key = f.toLowerCase().replace(/\.(tsx?|jsx?|mjs|cjs)$/, "");
      const prev = seen.get(key);
      if (prev && prev !== f) clashes.push(`${prev} <-> ${f}`);
      else seen.set(key, f);
    }
    expect(clashes).toEqual([]);
  });
});
