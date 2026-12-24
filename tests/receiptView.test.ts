// Spec S4: the chip and the passage panel (src/renderer/kit/Receipt.tsx), drawn to static markup.
// Contract: default <Receipt item={{ src, checked }} classId answered />: the chip, closed. Named
// <ReceiptPanel page={{ title, label, text, url }} quote onClose />: the passage, opened.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Receipt, { ReceiptPanel } from "../src/renderer/kit/Receipt";

const QUOTE = "FIFO sends the oldest costs out first";
const SRC = { piece: "/a.pdf#p2", quote: QUOTE, label: "Ch 6 Slides, page 2" };
const chip = (item: unknown, answered = false) => renderToStaticMarkup(createElement(Receipt as any, { item, answered, classId: "acct1" }));
const panel = (text: string, quote = QUOTE, o: { title?: string; label?: string } = {}) =>
  renderToStaticMarkup(createElement(ReceiptPanel as any, { page: { title: o.title ?? "Ch 6 Slides", label: o.label ?? SRC.label, text, url: "/a.pdf" }, quote, onClose: () => {} }));
const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const marked = (html: string) => [...html.matchAll(/<mark[^>]*>([\s\S]*?)<\/mark>/g)].map((m) => words(m[1]).replace(/\s+/g, " "));

describe("the chip", () => {
  it("says where the question is from, and before answering never what the page says", () => {
    const html = chip({ src: SRC, checked: "source" });
    expect(words(html)).toContain("Ch 6 Slides, page 2");
    expect(html).not.toContain("oldest");
    expect(words(html)).not.toContain("Not double-checked");
    expect(words(chip({ src: SRC, checked: "source" }, true))).toContain("Ch 6 Slides, page 2");
  });
  it("no class source: says so", () => {
    expect(words(chip({ src: null, checked: "second" }))).toContain("General, not from your class files");
  });
  it("never checked: says so", () => {
    expect(words(chip({ src: SRC, checked: "none" }))).toContain("Not double-checked");
    const general = words(chip({ src: null, checked: "none" }));
    expect(general).toContain("Not double-checked");
    expect(general).toContain("General, not from your class files");
  });
  it("a set made before receipts (no 'checked') shows no chip", () => {
    expect(chip({ prompt: "old" })).toBe("");
  });
  it("a file's name is text, never markup", () => {
    const html = chip({ src: { ...SRC, label: '<img src=x onerror="alert(1)">, page 1' }, checked: "source" });
    expect(html).not.toContain("<img");
    expect(words(html)).toContain("&lt;img");
  });
});

describe("the passage", () => {
  it("shows the page with the quoted fact marked, and offers the file", () => {
    const html = panel(`Costs move through stock. ${QUOTE}. LIFO does the reverse.`);
    expect(marked(html)).toEqual([QUOTE]);
    expect(words(html)).toContain("Costs move through stock.");
    expect(words(html)).toContain("LIFO does the reverse.");
    expect(words(html)).toContain("Open the file");
  });
  it("marks the first match, after the same tidying as the receipt", () => {
    const html = panel("The “first in” costs — fifo sends the OLDEST costs\nout first. Again: FIFO sends the oldest costs out first.");
    expect(marked(html)).toEqual(["fifo sends the OLDEST costs out first"]);
    expect(marked(panel("The inven-\ntory account is updated.", "The inventory account is updated")).length).toBe(1);
  });
  it("words that are not on the page (the file changed): nothing is marked, the kept quote stands above it", () => {
    const html = panel("This page was replaced by a new one.");
    expect(marked(html)).toEqual([]);
    expect(words(html)).toContain("This page was replaced");
    expect(words(html)).toContain("These are the words I used");
    expect(words(html)).toContain(QUOTE);
    expect(words(panel(`Still here: ${QUOTE}.`))).not.toContain("These are the words I used");
  });
  it("nothing in a file becomes markup", () => {
    const evil = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    const html = panel(`${evil} ${QUOTE} </mark><b>bold</b> $<i>x</i>$ **<u>y</u>**`, QUOTE, { title: evil, label: evil });
    for (const tag of ["<script", "<img", "<b>", "<i>", "<u>"]) expect(html).not.toContain(tag);
    expect(marked(html)).toEqual([QUOTE]);
    expect(marked(panel(`See ${evil} here today.`, `${evil} here today`))).toHaveLength(1);
  });
});
