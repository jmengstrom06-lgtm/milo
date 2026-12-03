import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { PaperPanel, paperScrollTop, type PaperState } from "../src/renderer/PaperPanel";

// Jake's Dec 2 screen: the white paper card was drawn over the "0/1 requirements met" line. The panel's header,
// the scrolling middle (summary, requirements, paper, notes) and the buttons must each get their own space.

const rows: MiloPaperRow[] = [
  { kind: "same", text: "Intrinsic motivation comes from the satisfaction a person gets out of doing something.", style: "NORMAL_TEXT", tags: [], groups: [] },
  { kind: "changed", text: "", segs: [{ t: "an added benefit", op: "-" }, { t: "a bonus", op: "+" }], style: "NORMAL_TEXT", tags: [], groups: [1] },
  { kind: "same", text: "Rumelt, R. P. (1991). How much does industry matter? Strategic Management Journal, 12(3), 167-185.", style: "NORMAL_TEXT", tags: [], groups: [] },
];
const view: MiloPaperView = {
  id: "p1", title: "final ob and strat PAPER", source: "gdoc", summary: "I read the body sections and made eight small edits.", cant: "", missing: "",
  notes: ["I left the cover page and References alone, as you asked.", "Read the closing paragraphs once more."], rows,
  groups: [{ id: 1, why: "generic wording", kind: "flow" }], wordsBefore: 6448, wordsAfter: 6411,
  requirements: [{ req: "1,500 words", met: true }], assignment: "Journaling/Research Assignment · Organizational Behavior and Strategy", answer: "",
};
const p: PaperState = { phase: "review", title: view.title, source: "gdoc", rows, view };
const html = renderToStaticMarkup(createElement(PaperPanel, { p, rejected: new Set<number>(), style: { left: 400, top: 16, width: 420, height: 580 }, hover: () => {}, onToggle: () => {}, onAccept: () => {}, onExport: () => {}, onClose: () => {} }));

/** The class names of an element's direct children, read from static markup. */
function childrenOf(markup: string, cls: string): string[] {
  const start = markup.search(new RegExp(`<div class="[^"]*\\b${cls}\\b[^"]*"`));
  expect(start).toBeGreaterThanOrEqual(0);
  const tag = /<(\/?)([a-z]+)([^>]*?)(\/?)>/g;
  tag.lastIndex = start;
  const VOID = new Set(["br", "img", "input", "hr"]);
  let depth = 0;
  const out: string[] = [];
  for (let m = tag.exec(markup); m; m = tag.exec(markup)) {
    const [, close, name, attrs, self] = m;
    if (VOID.has(name) || self) {
      if (depth === 1) out.push(/class="([^"]*)"/.exec(attrs)?.[1] ?? name);
      continue;
    }
    if (close) {
      depth--;
      if (depth === 0) break;
    } else {
      if (depth === 1) out.push(/class="([^"]*)"/.exec(attrs)?.[1] ?? name);
      depth++;
    }
  }
  return out;
}

const css = fs.readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
const rule = (sel: string) => {
  const i = css.indexOf(`\n${sel} {`);
  expect(i, `no CSS rule for ${sel}`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf("}", i));
};

describe("the paper review panel's own layout", () => {
  it("is header, one scrolling middle, buttons: in that order and nothing else", () => {
    expect(childrenOf(html, "pp")).toEqual(["wc__head", "pp__mid", "wc__foot"]);
  });
  it("the middle holds the summary, requirements, the paper and the notes, each its own block", () => {
    expect(childrenOf(html, "pp__mid")).toEqual(["wc__sum", "pp__req", "pp__paper", "wc__notes"]);
  });
  it("header and buttons never shrink; the middle scrolls; nothing in the middle shrinks under its text", () => {
    expect(rule(".pp > .wc__head, .pp > .wc__foot")).toMatch(/flex:\s*none/);
    const mid = rule(".pp__mid");
    expect(mid).toMatch(/min-height:\s*0/);
    expect(mid).toMatch(/overflow-y:\s*auto/);
    expect(mid).toMatch(/flex-direction:\s*column/);
    expect(rule(".pp__mid > *")).toMatch(/flex:\s*none/);
    expect(rule(".pp__mid > .pp__paper")).toMatch(/flex:\s*1 0 \d+px/);
    // the panel itself never scrolls (that would carry the header and buttons out of view)
    expect(rule(".pp")).toMatch(/overflow:\s*hidden/);
  });
  it("gliding to the first change scrolls the paper only, centered, never past the top", () => {
    expect(paperScrollTop(900, 40, 400)).toBe(720);
    expect(paperScrollTop(30, 40, 400)).toBe(0);
    expect(fs.readFileSync(new URL("../src/renderer/PaperPanel.tsx", import.meta.url), "utf8")).not.toMatch(/\.scrollIntoView\(/);
  });
});
