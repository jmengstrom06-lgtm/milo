// D and B5: the card is there from the first answer, says it is still working, can be copied, and only says
// "On the page" about a line whose tag is up.
import fs from "node:fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SweepSummary } from "../src/renderer/Sweep";

const results = (n: number, filled = 0) => Array.from({ length: n }, (_, i) => ({ label: String(i + 1), answer: `answer ${i + 1}`, filled: i < filled }));
const html = (status: string, n: number, filled = 0, tags: string[] = []) =>
  renderToStaticMarkup(createElement(SweepSummary as unknown as ComponentType<Record<string, unknown>>, { s: { items: [], index: -1, status, results: results(n, filled), fill: false }, tags, style: {}, onClose: () => {}, hover: () => {} }));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the card", () => {
  it.each(["scanning", "scrolling"])("while he works (%s): \"Working on it · 9 answers so far\", every line, Copy", (status) => {
    const t = text(html(status, 9));
    expect(t).toContain("Working on it · 9 answers so far");
    expect(t).not.toContain("Worksheet complete");
    for (let i = 1; i <= 9; i++) expect(t).toContain(`answer ${i}`);
    expect(t).toContain("Copy all answers");
  });
  it("one answer is one answer", () => expect(text(html("scanning", 1))).toContain("Working on it · 1 answer so far"));
  it("done: as now", () => {
    const t = text(html("done", 9));
    expect(t).toContain("Worksheet complete");
    expect(t).not.toContain("Working on it");
  });
  it("no tag is up: the line says nothing about the screen", () => {
    for (const s of ["scanning", "done", "stopped"]) {
      const t = text(html(s, 3, 1));
      expect(t).not.toMatch(/On screen/);
      expect(t).not.toMatch(/On the page/);
      expect(t).toContain("Filled in");
      expect(t).not.toContain("—");
    }
  });
  it("\"On the page\" only beside the lines whose tag is up", () => {
    const t = text(html("done", 3, 0, ["2"]));
    expect(t.match(/On the page/g)).toHaveLength(1);
    expect(t).toMatch(/answer 2 On the page/);
  });
  it("the progress words", () => {
    const src = fs.readFileSync("src/renderer/Sweep.tsx", "utf8") + fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(src).toMatch(/Reading page /);
    expect(src).toContain("Checking the last answers");
  });
});
