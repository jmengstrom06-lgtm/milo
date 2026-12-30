// A Word file made of tags that give no text walks every one of them on the app's main thread: 20 MB of "<>" is
// 10 million tags from a 0.44 MB file. The rule: docxText walks at most 1,000,000 tags of document.xml; what it read
// up to there comes back, the rest is cut. Every .docx is zipped here; no network.
import { describe, expect, it } from "vitest";
import zlib from "node:zlib";
import { docxText } from "../src/main/syllabus";

/** A zip holding one packed file, word/document.xml, with its central directory. */
function zip(name: string, raw: Buffer): Buffer {
  const data = zlib.deflateRawSync(raw, { level: 1 });
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(20, 6);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt32LE(raw.length, 24);
  entry.writeUInt16LE(name.length, 28);
  const dir = Buffer.concat([entry, Buffer.from(name)]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, dir, end]);
}
const docx = (...body: (string | Buffer)[]) =>
  zip("word/document.xml", Buffer.concat(['<?xml version="1.0"?><w:document><w:body>', ...body, "</w:body></w:document>"].map((b) => Buffer.from(b))));
const para = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
/** `n` copies of one tag that gives no text. */
const tags = (n: number, tag: string) => Buffer.alloc(n * tag.length, tag);

const FIRST = "The first made up line is about inventory.";
const MIDDLE = "quaggamiddleline sits well before the cap.";
const LAST = "zebralastline closes the made up file.";

describe("a Word file is walked for at most 1,000,000 tags", () => {
  // The markers stand at about 500,000 and 1,500,000 tags, far from the border on either side.
  it.each([
    ["self-closing empty tags", "<w:br/>"],
    ["'<>'", "<>"],
  ])("of %s: the text before the cap is kept, the text after it is cut", (_n, tag) => {
    const text = docxText(docx(para(FIRST), tags(500_000, tag), para(MIDDLE), tags(1_000_000, tag), para(LAST)));
    expect(text).toContain(FIRST);
    expect(text).toContain(MIDDLE);
    expect(text).not.toContain("zebralastline");
    expect(text.trim()).toBe(`${FIRST}\n${MIDDLE}`); // no raw markup from past the cap either
  }, 30000);
});

describe("and a real file reads as before", () => {
  it("a line after about 900,000 tags is kept", () => {
    const text = docxText(docx(para(FIRST), tags(900_000, "<w:br/>"), para(LAST)));
    expect(text.trim()).toBe(`${FIRST}\n${LAST}`);
  }, 30000);

  it("an ordinary long document comes back whole, up to its 600,000 characters", () => {
    const words = "the made up ledger shows accrual accounting and inventory for the term ".repeat(3).trim();
    const lines = Array.from({ length: 3200 }, (_, i) => (i === 2700 ? "okapinearend marks a line near the end." : `${i + 1}. ${words}`));
    const xml = lines
      .map((s) => `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`)
      .join("");
    expect(xml.split("<").length - 1).toBeLessThan(50_000); // tags: nowhere near the cap
    const text = docxText(docx(xml));
    // Measured on 0adb25a: 600,000 characters come back, the near-end line starting at character 590,193.
    expect(text.length).toBe(600_000);
    expect(text.indexOf("okapinearend")).toBe(590_193);
    expect(text).toBe(lines.join("\n").slice(0, 600_000));
  });
});

/** The quickest of three readings, so a busy machine isn't taken for a slow reader. */
function timed(buf: Buffer) {
  let ms = Infinity;
  let text = "";
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    text = docxText(buf);
    ms = Math.min(ms, performance.now() - t0);
  }
  return { text, ms };
}

describe("a file of only tags doesn't hold the app", () => {
  it("a 0.44 MB file of '<>' (20 MB of it is read): under 250 ms", () => {
    const buf = docx(para(FIRST), Buffer.alloc(100e6, "<>"), para(LAST));
    expect(buf.length).toBeLessThan(500_000);
    const r = timed(buf);
    expect(r.ms, "held for ms").toBeLessThan(250);
    expect(r.text).toContain(FIRST);
    expect(r.text).not.toContain("zebralastline");
  }, 30000);
});
