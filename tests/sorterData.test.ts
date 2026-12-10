// The sorter's practice lines (tools/sorter): checks the file is what the sorter needs. (Dec 9)
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const file = "tools/sorter/lines.jsonl";
const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { text: string; label: string; subject: string; kind: string });

describe("sorter practice lines", () => {
  it("the file is exactly what the generator writes (no hand edits)", () => {
    const before = fs.readFileSync(file, "utf8");
    execFileSync(process.execPath, ["tools/sorter/makeData.mjs"]);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });
  it("every line has a label, and there are plenty of both", () => {
    for (const r of rows) expect(["lesson", "room"]).toContain(r.label);
    expect(rows.filter((r) => r.label === "lesson").length).toBeGreaterThan(800);
    expect(rows.filter((r) => r.label === "room").length).toBeGreaterThan(600);
    expect(new Set(rows.map((r) => r.text.toLowerCase())).size).toBe(rows.length);
  });
  it("the lines the reviews found are in it, as room talk", () => {
    const room = new Set(rows.filter((r) => r.label === "room").map((r) => r.text));
    for (const s of ["why did the bank debit me twice", "where's my debit card", "how much did my car depreciate this year", "what's unearned income", "there's no part C", "skip that one", "why is it twenty dollars"]) expect(room.has(s), s).toBe(true);
  });
  it("the class questions they look like are in it, as lesson talk", () => {
    const lesson = new Set(rows.filter((r) => r.label === "lesson").map((r) => r.text));
    for (const s of ["why do we use debit here", "how do you find depreciation", "what's FIFO again", "why is it only nine months", "slow down"]) expect(lesson.has(s), s).toBe(true);
  });
});
