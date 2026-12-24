// S2.md "After CI on 594b8af": a Word file's words are unescaped in one pass, and a file made to be huge is cut where
// it gets too big instead of holding the app. Every .docx is zipped here; no network.
import { describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const h = vi.hoisted(() => ({ dir: "", file: Buffer.alloc(0), asked: 0 }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-docx-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }) };
});
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => [{ id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" }],
  contentTopics: async () => [{ Title: "notes", Url: "/content/enforced/1111/notes.docx", TypeIdentifier: "File", path: "Chapter 6", LastModifiedDate: "2027-02-01T00:00:00.000Z" }],
  fileBase64: async () => (h.asked++, h.file.toString("base64")),
}));

import { docxText } from "../src/main/syllabus";
import { indexClass } from "../src/main/classFiles";

/** A zip of packed files, with its central directory. */
function zip(files: [string, Buffer | string][]): Buffer {
  const out: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, body] of files) {
    const raw = Buffer.from(body);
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
    entry.writeUInt32LE(at, 42);
    out.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, end]);
}
const para = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
const docx = (body: string | Buffer) => zip([["word/document.xml", Buffer.concat([Buffer.from('<?xml version="1.0"?><w:document><w:body>'), Buffer.from(body), Buffer.from("</w:body></w:document>")])]]);
const FIRST = "The first made up line is about inventory.";
const LAST = "zebralastline closes the made up file.";

describe("a Word file's words are unescaped once", () => {
  it("'&amp;lt;b&amp;gt;' reads '&lt;b&gt;'", () => {
    expect(docxText(docx(para("write &amp;lt;b&amp;gt; for bold"))).trim()).toBe("write &lt;b&gt; for bold");
  });

  it("and the ordinary ones still read as their signs", () => {
    expect(docxText(docx(para("if a &lt; b &amp;&amp; c &gt; d say &quot;yes&quot; to R&amp;D"))).trim()).toBe('if a < b && c > d say "yes" to R&D');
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
const fill = (bytes: number, s: string) => Buffer.alloc(bytes, s);

describe("a huge Word file is cut, and doesn't hold the app", () => {
  it.each([
    ["ordinary paragraphs", para("made up words about accrual accounting and inventory")],
    ["nothing but '<'", "<<<<<<<<"],
    ["nothing but '&'", "&&&&&&&&"],
    ["nothing but entities", "&amp;lt;"],
    ["nothing but empty tags", "<w:tab/>"],
    ["nothing but table cells", "</w:tc>"],
    ["nothing but paragraph ends", "</w:p>"],
    ["nothing but spaces and tabs", " \t"],
  ])("100 MB unpacked of %s: under 500 ms, what comes before is kept", (_n, unit) => {
    const buf = docx(Buffer.concat([Buffer.from(para(FIRST)), fill(100e6, unit), Buffer.from(para(LAST))]));
    expect(buf.length).toBeLessThan(12e6);
    const r = timed(buf);
    expect(r.ms, "held for ms").toBeLessThan(500);
    expect(r.text).toContain(FIRST);
    expect(r.text).not.toContain("zebralastline");
    expect(r.text.length).toBeLessThanOrEqual(600000);
  }, 30000);

  it("over 600,000 characters of words, in a small document.xml: cut there", () => {
    const r = timed(docx(para(FIRST) + para("plain words ".repeat(100)).repeat(1500) + para(LAST))); // about 1.8 million
    expect(r.ms).toBeLessThan(500);
    expect(r.text).toContain(FIRST);
    expect(r.text).not.toContain("zebralastline");
    expect(r.text.length).toBeGreaterThan(590000);
    expect(r.text.length).toBeLessThanOrEqual(600000);
  });

  it("just under both limits is read whole", () => {
    const text = docxText(docx(para(FIRST) + para("plain words ".repeat(100)).repeat(450) + para(LAST))); // about 540,000
    expect(text).toContain(FIRST);
    expect(text).toContain(LAST);
  });

  it("in the class's files: the first part is kept, final, not read again", async () => {
    h.file = docx(Buffer.concat([Buffer.from(para(FIRST)), fill(30e6, para("made up words about accrual accounting")), Buffer.from(para(LAST))]));
    const build = async () => {
      const r = await indexClass("https://school.example.invalid/d2l/home", { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353" });
      if (!("index" in r)) throw new Error(JSON.stringify(r));
      return r.index.files.find((f) => f.title === "notes")!;
    };
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [{ id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353" }] }));
    const e = await build();
    const words = e.pieces.map((p) => p.text).join(" ");
    expect([e.status, words.includes(FIRST), words.includes("zebralastline")]).toEqual(["ok", true, false]);
    h.asked = 0;
    await build();
    expect(h.asked).toBe(0);
  }, 30000);
});
