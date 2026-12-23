// materialIndex.ts (spec S2): a class's files cut into pieces that each know their file and page, kept and reused,
// and searched with BM25. Everything here is made up and handed in: no D2L, no disk, no real clock.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { buildIndex, cutPieces, findPieces, pieceById, whereLabel, type ClassIndex, type FileEntry, type IndexDeps, type Piece } from "../src/main/materialIndex";

const DAY = 86400e3;
const T0 = Date.UTC(2027, 1, 22, 18);
const FIX = path.join(__dirname, "fixtures", "pdf");

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const wordsOf = (s: string) => flat(s).split(" ").filter(Boolean);
const joined = (p: Piece[]) => wordsOf(p.map((x) => x.text).join(" "));
const n3 = (i: number) => String(i).padStart(3, "0");
/** A line of exactly 99 characters. */
const line99 = (i: number) => `row ${n3(i)} ${"abcd ".repeat(30)}`.slice(0, 99).trimEnd().padEnd(99, "x");

async function pdfOfPages(pages: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const p = doc.addPage([612, 792]);
    text.split("\n").forEach((l, i) => l && p.drawText(l, { x: 54, y: 740 - 16 * i, size: 11, font }));
  }
  return Buffer.from(await doc.save());
}

// ======================================================================================================================
describe("cutPieces: a page or a slide is a piece", () => {
  it("pdf: one piece per page, numbered from 1, with its id", () => {
    const p = cutPieces("/c/notes.pdf", { kind: "pdf", pages: ["adjusting entries come first", "", "too short", "closing entries come last"] });
    expect(p.map((x) => [x.id, x.file, x.where, x.text])).toEqual([
      ["/c/notes.pdf#p1", "/c/notes.pdf", { kind: "page", n: 1 }, "adjusting entries come first"],
      ["/c/notes.pdf#p4", "/c/notes.pdf", { kind: "page", n: 4 }, "closing entries come last"],
    ]);
  });

  it("three words is enough, two are dropped", () => {
    expect(cutPieces("f", { kind: "pdf", pages: ["one two", "one two three"] }).map((x) => x.where.n)).toEqual([2]);
  });

  it("white space is tidied: runs of spaces to one, at most one empty line", () => {
    const [p] = cutPieces("f", { kind: "pdf", pages: ["first    line   here\n\n\n\n\nsecond line here"] });
    expect(p.text).toBe("first line here\n\nsecond line here");
  });

  it("a page over 1,800 characters is cut at line ends into pieces with the same page", () => {
    const lines = Array.from({ length: 50 }, (_, i) => line99(i));
    const p = cutPieces("f", { kind: "pdf", pages: ["a short first page here", lines.join("\n")] });
    const two = p.filter((x) => x.where.n === 2);
    expect(two.every((x) => x.where.kind === "page")).toBe(true);
    expect(two.map((x) => x.id)).toEqual(["f#p2", "f#p2.2", "f#p2.3"]);
    for (const x of two) {
      expect(x.text.length).toBeLessThanOrEqual(1800);
      for (const l of x.text.split("\n")) expect(lines).toContain(l);
    }
    expect(joined(two)).toEqual(wordsOf(lines.join(" ")));
    expect(p[0].text).toBe("a short first page here");
  });

  it("a page of 1,800 characters or less stays whole", () => {
    const page = `${Array.from({ length: 17 }, (_, i) => line99(i)).join("\n")}\n${line99(17).slice(0, 80)}`;
    expect(page.length).toBeLessThanOrEqual(1800);
    expect(cutPieces("f", { kind: "pdf", pages: [page] })).toHaveLength(1);
  });

  // a cut never leaves a tail of under 3 words, which would then be dropped
  it("cutting never loses a two word tail", () => {
    const page = `${Array.from({ length: 18 }, (_, i) => line99(i)).join("\n")}\nthe end`;
    expect(page.length).toBeGreaterThan(1800);
    const p = cutPieces("f", { kind: "pdf", pages: [page] });
    expect(joined(p)).toEqual(wordsOf(page));
    expect(p.every((x) => x.text.length <= 1800)).toBe(true);
  });
});

describe("cutPieces: slides", () => {
  const deck = [
    "Slide 1: Cash controls\nBank side and book side\nNotes: remind them about checks",
    "Slide 2: Reconciliation steps\nSlide 4: is where the example is\nadd deposits in transit",
    "Slide 5: Receivables\nthe allowance method",
  ].join("\n\n");

  it("one piece per slide with its own number; its notes belong to it; 'Slide 4:' inside a slide starts nothing", () => {
    const p = cutPieces("d", { kind: "pptx", text: deck });
    expect(p.map((x) => [x.id, x.where.kind, x.where.n])).toEqual([["d#s1", "slide", 1], ["d#s2", "slide", 2], ["d#s5", "slide", 5]]);
    expect(p[0].text).toContain("remind them about checks");
    expect(p[1].text).toContain("is where the example is");
    expect(p[1].text).toContain("add deposits in transit");
    expect(p[1].text).not.toContain("allowance");
    expect(p[2].text).toContain("the allowance method");
    expect(p[2].text).not.toContain("deposits");
  });

  it("only numbers that go up start a slide", () => {
    const p = cutPieces("d", { kind: "pptx", text: "Slide 3: merchandising sales returns\n\nSlide 1: was the title slide of last week" });
    expect(p.map((x) => x.where.n)).toEqual([3]);
    expect(p[0].text).toContain("was the title slide of last week");
  });

  it("a long slide is cut into pieces of the same slide", () => {
    const body = Array.from({ length: 30 }, (_, i) => line99(i)).join("\n");
    const p = cutPieces("d", { kind: "pptx", text: `Slide 7: ${body}` });
    expect(p.length).toBeGreaterThan(1);
    expect(p.every((x) => x.where.kind === "slide" && x.where.n === 7 && x.text.length <= 1800)).toBe(true);
    expect(p[1].id).toBe("d#s7.2");
  });
});

describe("cutPieces: everything else is parts of at most 1,200 characters", () => {
  const check = (text: string, kind = "text") => {
    const p = cutPieces("t", { kind, text });
    expect(p.map((x) => x.where)).toEqual(p.map((_, i) => ({ kind: "part", n: i + 1 })));
    expect(p.map((x) => x.id)).toEqual(p.map((_, i) => `t#p${i + 1}`));
    expect(p.every((x) => x.text.length <= 1200)).toBe(true);
    expect(joined(p)).toEqual(wordsOf(text));
    return p;
  };

  it.each(["docx", "text", "syllabus", "note"])("%s: cut at a line end", (kind) => {
    const lines = Array.from({ length: 30 }, (_, i) => line99(i));
    const p = check(lines.join("\n"), kind);
    expect(p.length).toBeGreaterThanOrEqual(3);
    expect(p.length).toBeLessThanOrEqual(5);
    for (const x of p) for (const l of x.text.split("\n")) expect(lines).toContain(l);
  });

  it("no line ends: cut at a sentence end", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${n3(i)} talks about the accounting cycle.`).join(" ");
    const p = check(text);
    expect(p.length).toBeLessThanOrEqual(5);
    for (const x of p) expect(x.text.endsWith(".")).toBe(true);
  });

  it("no sentence ends either: cut at a space, never inside a word", () => {
    const p = check(Array.from({ length: 700 }, (_, i) => `w${n3(i)}`).join(" "));
    expect(p.length).toBeLessThanOrEqual(5);
  });

  // The cut order: an empty line, else a line end that ends a sentence, else a sentence end, else any line end, else
  // a space. In each text the better place comes first and the worse ones follow, still inside the 1,200.
  const plain = (i: number) => line99(i);
  const closed = (i: number) => `${line99(i).slice(0, 98)}.`;
  /** A line with a sentence end in its middle and none at its end. */
  const middle = (i: number) => `${line99(i).slice(0, 45)}. Then ${line99(i)}`.slice(0, 99);
  const many = (f: (i: number) => string, from: number, n: number) => Array.from({ length: n }, (_, k) => f(from + k));

  it("an empty line comes before a later line that ends a sentence", () => {
    const first = many(closed, 0, 9).join("\n");
    const p = check(`${first}\n\n${many(closed, 9, 9).join("\n")}`);
    expect(p[0].text).toBe(first);
  });

  it("a line end that ends a sentence comes before a later sentence end and a later line end", () => {
    const first = [...many(plain, 0, 8), closed(8)].join("\n");
    const p = check(`${first}\n${many(middle, 9, 3).join("\n")}\n${many(plain, 12, 6).join("\n")}`);
    expect(p[0].text).toBe(first);
  });

  it("a sentence end comes before a later line end that ends no sentence", () => {
    const head = many(plain, 0, 9).join("\n");
    const p = check(`${head}\n${middle(9)}\n${many(plain, 10, 8).join("\n")}`);
    expect(p[0].text).toBe(`${head}\n${middle(9).slice(0, 46)}`);
  });

  it("a cut never leaves a tail of under 3 words", () => {
    const text = `${many(plain, 0, 12).join("\n")}\nthe end`;
    expect(text.length).toBeGreaterThan(1200);
    check(text);
  });

  it("nothing to say: no pieces", () => {
    expect(cutPieces("t", { kind: "text", text: "" })).toEqual([]);
    expect(cutPieces("t", { kind: "text", text: "  \n\n  " })).toEqual([]);
    expect(cutPieces("t", { kind: "pdf", pages: [] })).toEqual([]);
  });
});

// ======================================================================================================================
type Got = Awaited<ReturnType<IndexDeps["readFile"]>>;
type Topic = { Title: string; Url: string; path: string; LastModifiedDate?: string };
const STAMP = "2027-02-01T12:00:00.000Z";
const topic = (name: string, o: Partial<Topic> = {}): Topic => ({ Title: name, Url: `/content/enforced/1-X/${name.replace(/ /g, "_")}.txt`, path: "Unit", LastModifiedDate: STAMP, ...o });
const textOf = (name: string): Got => ({ kind: "text", text: `The words of ${name} are about ledgers and journals.` });
const keyOf = (t: { Url: string }) => t.Url.replace(/[?#].*$/, "").toLowerCase();

/** A whole fake class: what D2L lists, what each file holds, and the kept index. */
function world() {
  const w = {
    now: T0,
    topics: [] as Topic[],
    down: false,
    files: new Map<string, () => Got | Promise<Got>>(),
    syllabus: null as { title: string; text: string } | null,
    notes: [] as { id: string; title: string; body: string; updated: number }[],
    kept: new Map<string, string>(),
    asked: 0, // times the syllabus was asked for
    reads: [] as string[],
    saves: [] as ClassIndex[],
    logs: [] as { ev: string; data: Record<string, unknown> }[],
    running: 0,
    most: 0,
    stopped: undefined as (() => boolean) | undefined,
    add(...names: string[]) {
      for (const n of names) w.topics.push(topic(n));
      return w;
    },
    deps(): IndexDeps {
      return {
        now: () => w.now,
        topics: async () => {
          if (w.down) throw new Error("D2L is not answering");
          return w.topics.map((t) => ({ ...t }));
        },
        readFile: async (t) => {
          w.reads.push(t.Title);
          w.most = Math.max(w.most, ++w.running);
          for (let i = 0; i < 3; i++) await new Promise<void>((r) => setImmediate(r));
          w.running--;
          const f = w.files.get(t.Title);
          return f ? f() : textOf(t.Title);
        },
        syllabus: async () => (w.asked++, w.syllabus),
        notes: () => w.notes,
        load: (id) => (w.kept.has(id) ? (JSON.parse(w.kept.get(id)!) as ClassIndex) : null),
        save: (ix) => {
          w.kept.set(ix.classId, JSON.stringify(ix));
          w.saves.push(JSON.parse(JSON.stringify(ix)) as ClassIndex);
        },
        log: (ev, data) => void w.logs.push({ ev, data }),
        stopped: w.stopped,
      };
    },
    /** One build; `reads` then holds only what this build downloaded. */
    build(o?: { files?: number }, classId = "c1") {
      w.reads.length = 0;
      return buildIndex(classId, w.deps(), o);
    },
  };
  return w;
}
const entry = (ix: ClassIndex, title: string) => ix.files.find((f) => f.title === title)!;
const titles = (ix: ClassIndex) => ix.files.map((f) => f.title);
const allText = (f: FileEntry) => f.pieces.map((p) => p.text).join(" ");

describe("buildIndex: what goes in", () => {
  it("the class's files in course order, each with key, stamp, time, pieces and source; the index is saved", async () => {
    const w = world();
    w.topics.push(topic("Zeta reading", { Url: "/content/enforced/1-X/Zeta.TXT?ou=1#page=2" }), topic("Alpha reading", { LastModifiedDate: undefined }));
    const r = await w.build();
    expect(r.reached).toBe(true);
    expect(r.index).toMatchObject({ v: 1, classId: "c1", at: T0, more: 0 });
    expect(titles(r.index)).toEqual(["Zeta reading", "Alpha reading"]);
    expect(r.index.files[0]).toMatchObject({ key: "/content/enforced/1-x/zeta.txt", url: "/content/enforced/1-X/Zeta.TXT?ou=1#page=2", path: "Unit", stamp: STAMP, at: T0, status: "ok", why: "", source: "d2l", units: [] });
    expect(r.index.files[1].stamp).toBe("");
    expect(r.index.files[0].pieces[0]).toMatchObject({ id: "/content/enforced/1-x/zeta.txt#p1", file: "/content/enforced/1-x/zeta.txt", where: { kind: "part", n: 1 } });
    expect(r.added).toEqual(["Zeta reading", "Alpha reading"]);
    expect([r.changed, r.removed]).toEqual([[], []]);
    expect(JSON.parse(w.kept.get("c1")!).files).toHaveLength(2);
  });

  it("housekeeping (the ADMIN rule, by title or folder) and links to other sites are left out", async () => {
    const w = world().add("Chapter reading");
    for (const n of ["Course Syllabus", "Essay Rubric", "Class Schedule", "Exam Calendar", "Welcome", "Course Policies", "Getting Started", "Orientation"]) w.topics.push(topic(n));
    w.topics.push(topic("Handout", { path: "Start Here" }), topic("A video", { Url: "https://www.youtube.com/watch?v=madeup" }), topic("A publisher", { Url: "http://example.org/book.pdf" }));
    const r = await w.build();
    expect(titles(r.index)).toEqual(["Chapter reading"]);
    expect(w.reads).toEqual(["Chapter reading"]);
    expect(r.index.more).toBe(0);
  });

  it("at most 80 files by default, the first ones in course order; the rest are counted", async () => {
    const w = world();
    for (let i = 1; i <= 83; i++) w.topics.push(topic(`Reading ${n3(i)}`));
    const r = await w.build();
    expect(titles(r.index)).toHaveLength(80);
    expect(titles(r.index)[79]).toBe("Reading 080");
    expect(r.index.more).toBe(3);
    expect(w.reads).toHaveLength(80);
    const small = await world().add("a one", "b two", "c three").build({ files: 2 });
    expect([titles(small.index), small.index.more]).toEqual([["a one", "b two"], 1]);
  });

  it("units come from the title, else from the folder", async () => {
    const w = world();
    w.topics.push(topic("Ch 6 Slides", { path: "Chapter 2" }), topic("Cash slides", { path: "Chapter 7: Cash" }), topic("A handout"));
    const r = await w.build();
    expect(r.index.files.map((f) => f.units)).toEqual([[6], [7], []]);
  });

  it("pdf pages become page pieces; a picture-only, locked or broken PDF, an empty file and an unknown kind are said", async () => {
    const w = world().add("Deck", "Scan", "Locked", "Broken", "Empty", "Zip");
    const buf = await pdfOfPages(["Page one explains revenue recognition carefully", "Page two explains expense matching carefully"]);
    w.files.set("Deck", () => ({ kind: "pdf", pdf: buf }));
    w.files.set("Scan", () => ({ kind: "pdf", pdf: fs.readFileSync(path.join(FIX, "picture.pdf")) }));
    w.files.set("Locked", () => ({ kind: "pdf", pdf: fs.readFileSync(path.join(FIX, "locked.pdf")) }));
    w.files.set("Broken", () => ({ kind: "pdf", pdf: Buffer.from("not really a pdf") }));
    w.files.set("Empty", () => ({ kind: "text", text: "" }));
    w.files.set("Zip", () => ({ kind: "other" }));
    const r = await w.build();
    expect(entry(r.index, "Deck").pieces.map((p) => [p.where, flat(p.text)])).toEqual([
      [{ kind: "page", n: 1 }, "Page one explains revenue recognition carefully"],
      [{ kind: "page", n: 2 }, "Page two explains expense matching carefully"],
    ]);
    const said = r.index.files.map((f) => [f.title, f.status, f.why]);
    expect(said).toEqual([["Deck", "ok", ""], ["Scan", "unreadable", "scanned"], ["Locked", "unreadable", "locked"], ["Broken", "unreadable", "broken"], ["Empty", "unreadable", "empty"], ["Zip", "unreadable", "kind"]]);
  });

  it("the syllabus and each note are entries; they are not in added, changed or removed", async () => {
    const w = world();
    w.syllabus = { title: "ACCT Syllabus", text: "Exam two covers chapters five to eight." };
    w.notes = [{ id: "n1", title: "Chapter 6 lecture", body: "FIFO puts the oldest costs first.", updated: 111 }, { id: "n2", title: "Tips", body: "Bring a calculator to class.", updated: 222 }];
    const r = await w.build();
    expect(r.index.files.map((f) => [f.key, f.title, f.source, f.stamp === "" ? "" : "stamped"])).toEqual(expect.arrayContaining([["note:n1", "Chapter 6 lecture", "note", "stamped"], ["note:n2", "Tips", "note", "stamped"]]));
    const syl = r.index.files.find((f) => f.key === "syllabus")!;
    expect([syl.title, syl.source, syl.status]).toEqual(["ACCT Syllabus", "syllabus", "ok"]);
    expect(syl.pieces[0].where).toEqual({ kind: "part", n: 1 });
    expect(r.index.files.find((f) => f.key === "note:n1")!.stamp).toBe("111");
    expect([r.added, r.changed, r.removed]).toEqual([[], [], []]);

    w.syllabus = { title: "ACCT Syllabus", text: "Exam two was moved and now covers chapters six to nine." };
    w.notes = [{ id: "n1", title: "Chapter 6 lecture", body: "LIFO puts the newest costs first.", updated: 333 }];
    const again = await w.build();
    expect(allText(again.index.files.find((f) => f.key === "syllabus")!)).toContain("chapters six to nine");
    expect(allText(again.index.files.find((f) => f.key === "note:n1")!)).toContain("newest costs");
    expect(again.index.files.some((f) => f.key === "note:n2")).toBe(false);
    expect(again.index.files.filter((f) => f.source === "syllabus")).toHaveLength(1);
    expect([again.added, again.changed, again.removed]).toEqual([[], [], []]);
  });
});

describe("buildIndex: what is read again", () => {
  it("a second build with nothing changed downloads nothing and keeps everything", async () => {
    const w = world().add("One", "Two", "Three");
    const a = await w.build();
    w.now += DAY;
    const b = await w.build();
    expect(w.reads).toEqual([]);
    expect(b.index.files.map((f) => f.pieces)).toEqual(a.index.files.map((f) => f.pieces));
    expect([b.added, b.changed, b.removed]).toEqual([[], [], []]);
  });

  it("one new deck: only it is read; a changed one is read; a gone one is removed", async () => {
    const w = world().add("One", "Two", "Three");
    await w.build();
    w.add("Four");
    const b = await w.build();
    expect(w.reads).toEqual(["Four"]);
    expect(b.added).toEqual(["Four"]);
    w.topics[1].LastModifiedDate = "2027-02-10T00:00:00.000Z";
    w.files.set("Two", () => ({ kind: "text", text: "A new version of the second reading." }));
    w.topics.splice(0, 1);
    const c = await w.build();
    expect(w.reads).toEqual(["Two"]);
    expect([c.added, c.changed, c.removed]).toEqual([[], ["Two"], ["One"]]);
    expect(titles(c.index)).toEqual(["Two", "Three", "Four"]);
    expect(allText(entry(c.index, "Two"))).toContain("new version");
  });

  it("a title or folder change on the same file updates the entry without reading it", async () => {
    const w = world().add("Old name");
    await w.build();
    w.topics[0] = { ...w.topics[0], Title: "Ch 9 New name", path: "Moved here", Url: `${w.topics[0].Url}?v=2` };
    const r = await w.build();
    expect(w.reads).toEqual([]);
    expect(r.index.files).toHaveLength(1);
    expect(r.index.files[0]).toMatchObject({ key: keyOf(w.topics[0]), title: "Ch 9 New name", path: "Moved here", units: [9] });
    expect(r.index.files[0].pieces).toHaveLength(1);
  });

  it("no date from D2L: reused for 7 days, then read again", async () => {
    const w = world();
    w.topics.push(topic("Undated", { LastModifiedDate: undefined }));
    await w.build();
    w.now = T0 + 4 * DAY;
    await w.build();
    expect(w.reads).toEqual([]);
    w.now = T0 + 7 * DAY - 60e3;
    await w.build();
    expect(w.reads).toEqual([]);
    w.now = T0 + 7 * DAY + 60e3; // 7 days from when it was read, not from when it was last looked at
    await w.build();
    expect(w.reads).toEqual(["Undated"]);
  });

  it("no syllabus is remembered, and asked for again after 24 hours", async () => {
    const hour = 3600e3;
    const w = world().add("One");
    const a = await w.build();
    expect(w.asked).toBe(1);
    expect((a.index as ClassIndex & { syllabusAt?: number }).syllabusAt).toBe(T0);
    for (const h of [1, 23]) {
      w.now = T0 + h * hour;
      await w.build();
    }
    expect(w.asked).toBe(1);
    w.now = T0 + 24 * hour + 60e3; // 24 hours from when it was asked, not from the last build
    await w.build();
    expect(w.asked).toBe(2);
    w.now = T0 + 30 * hour; // still none: remembered again
    await w.build();
    expect(w.asked).toBe(2);
    w.syllabus = { title: "Syllabus", text: "Posted late: exam two covers chapter six." };
    w.now = T0 + 49 * hour;
    const late = await w.build();
    expect(w.asked).toBe(3);
    expect(late.index.files.filter((f) => f.source === "syllabus").map((f) => f.title)).toEqual(["Syllabus"]);
  });

  it("locked, scanned, unknown kind and empty are not tried again; a failed download and a broken file are", async () => {
    const w = world().add("Scan", "Locked", "Zip", "Empty", "Failed", "Throws", "Broken");
    w.files.set("Scan", () => ({ kind: "pdf", pdf: fs.readFileSync(path.join(FIX, "picture.pdf")) }));
    w.files.set("Locked", () => ({ kind: "pdf", pdf: fs.readFileSync(path.join(FIX, "locked.pdf")) }));
    w.files.set("Zip", () => ({ kind: "other" }));
    w.files.set("Empty", () => ({ kind: "docx", text: "  " }));
    w.files.set("Failed", () => null);
    w.files.set("Throws", () => Promise.reject(new Error("cut off")));
    w.files.set("Broken", () => ({ kind: "pdf", pdf: Buffer.from("junk") }));
    const a = await w.build();
    expect(entry(a.index, "Failed")).toMatchObject({ status: "unreadable", why: "failed" });
    expect(entry(a.index, "Throws")).toMatchObject({ status: "unreadable", why: "failed" });
    await w.build();
    expect([...w.reads].sort()).toEqual(["Broken", "Failed", "Throws"]);
    w.files.delete("Failed");
    const c = await w.build();
    expect(entry(c.index, "Failed")).toMatchObject({ status: "ok", why: "" });
  });

  it("a file that was fine and now fails keeps its old words, and is tried again", async () => {
    const w = world().add("Keep");
    await w.build();
    w.topics[0].LastModifiedDate = "2027-02-20T00:00:00.000Z";
    w.files.set("Keep", () => null);
    const b = await w.build();
    expect(entry(b.index, "Keep")).toMatchObject({ status: "ok" });
    expect(allText(entry(b.index, "Keep"))).toContain("The words of Keep");
    w.files.set("Keep", () => ({ kind: "text", text: "The newer words arrived at last." }));
    const c = await w.build();
    expect(w.reads).toEqual(["Keep"]);
    expect(allText(entry(c.index, "Keep"))).toContain("newer words");
  });

  it("D2L can't be reached: nothing is read or removed, syllabus and notes stay as they were", async () => {
    const w = world().add("One", "Two");
    w.syllabus = { title: "Syllabus", text: "The first version of the syllabus." };
    w.notes = [{ id: "n1", title: "Note", body: "A note about the ledger.", updated: 1 }];
    const a = await w.build();
    w.down = true;
    w.syllabus = { title: "Syllabus", text: "A different syllabus text entirely." };
    w.notes = [];
    const b = await w.build();
    expect([b.reached, w.reads, b.added, b.changed, b.removed]).toEqual([false, [], [], [], []]);
    expect(b.index.files).toEqual(a.index.files);
    expect(JSON.parse(w.kept.get("c1")!).files).toEqual(a.index.files);

    const empty = world();
    empty.down = true;
    const c = await empty.build();
    expect(c.reached).toBe(false);
    expect(c.index).toMatchObject({ v: 1, classId: "c1", files: [], more: 0 });
  });
});

describe("buildIndex: downloads, saving, stopping", () => {
  const eight = () => world().add("f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8");

  it("at most 2 downloads at a time", async () => {
    const w = eight();
    await w.build();
    expect(w.reads).toHaveLength(8);
    expect(w.most).toBeLessThanOrEqual(2);
  });

  it("saved after every file, so what was read is kept", async () => {
    const w = eight();
    await w.build();
    expect(w.saves.length).toBeGreaterThanOrEqual(8);
    const counts = w.saves.map((s) => s.files.filter((f) => f.pieces.length).length);
    expect(counts[0]).toBeLessThanOrEqual(2);
    expect(counts.some((c) => c > 2 && c < 6)).toBe(true);
    expect(counts.at(-1)).toBe(8);
  });

  it("stopped: no next file, and entries it did not reach stay", async () => {
    const w = eight();
    await w.build();
    for (const t of w.topics) t.LastModifiedDate = "2027-02-21T00:00:00.000Z";
    w.stopped = () => w.reads.length >= 1;
    const r = await w.build();
    expect(w.reads.length).toBeLessThanOrEqual(2);
    expect(titles(r.index)).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8"]);
    expect(r.index.files.every((f) => f.status === "ok" && f.pieces.length === 1)).toBe(true);
    expect(r.removed).toEqual([]);
    expect(JSON.parse(w.kept.get("c1")!).files).toHaveLength(8);

    const fresh = eight();
    fresh.stopped = () => true;
    await fresh.build();
    expect(fresh.reads).toEqual([]);
  });

  it("two builds of one class at once are one build; another class has its own", async () => {
    const w = world().add("One", "Two");
    const d = w.deps();
    const other = world().add("Never");
    const [a, b, c] = await Promise.all([buildIndex("same", d), buildIndex("same", other.deps()), buildIndex("different", world().add("Three").deps())]);
    expect(b).toBe(a);
    expect(w.reads).toEqual(["One", "Two"]);
    expect(other.reads).toEqual([]);
    expect(titles(c.index)).toEqual(["Three"]);
    // and once it is done, the next one is a new build
    w.add("Later");
    expect(titles((await buildIndex("same", w.deps())).index)).toContain("Later");
  });

  it("logs hold counts, kinds and titles cut to 60: never a file's words", async () => {
    const long = `A very long made up title ${"z".repeat(100)}`;
    const w = world().add(long, "Short");
    w.files.set(long, () => ({ kind: "text", text: "zanzibar quokka marmalade telescope" }));
    w.files.set("Short", () => null);
    w.notes = [{ id: "n1", title: "Note", body: "xylophone pineapple lantern words", updated: 1 }];
    await w.build();
    const said = JSON.stringify(w.logs);
    for (const secret of ["quokka", "xylophone", "z".repeat(60)]) expect(said).not.toContain(secret);
  });
});

// ======================================================================================================================
type F = { key: string; title?: string; path?: string; source?: FileEntry["source"]; units?: number[]; pages: string[]; kind?: "page" | "slide" | "part" };
function index(files: F[]): ClassIndex {
  return {
    v: 1,
    classId: "c",
    at: T0,
    more: 0,
    files: files.map((f) => {
      const kind = f.kind ?? "page";
      return { key: f.key, title: f.title ?? "Reading", path: f.path ?? "Unit", url: `/x/${f.key}`, stamp: "s", at: T0, status: "ok", why: "", source: f.source ?? "d2l", units: f.units ?? [], pieces: f.pages.map((text, i) => ({ id: `${f.key}#${kind[0]}${i + 1}`, file: f.key, where: { kind, n: i + 1 }, text })) };
    }),
  };
}
const ids = (r: { piece: Piece }[]) => r.map((x) => x.piece.id);

describe("findPieces", () => {
  const ix = index([
    { key: "a", pages: ["The ledger lists every account balance", "Depreciation spreads cost over useful life in the ledger", "A ledger is closed each year end"] },
    { key: "b", pages: ["Each journal entry goes to the ledger", "Boxes of invoices were adjusted and filed for the fiscal year"] },
  ]);

  it("a rare word counts for more than a common one", () => {
    expect(ids(findPieces(ix, "ledger depreciation"))[0]).toBe("a#p2");
    expect(findPieces(ix, "ledger depreciation")).toHaveLength(4);
  });

  it("only pieces that score, best first, with their scores", () => {
    const r = findPieces(ix, "depreciation");
    expect(ids(r)).toEqual(["a#p2"]);
    expect(r[0].score).toBeGreaterThan(0);
    const all = findPieces(ix, "ledger journal");
    expect(all.map((x) => x.score)).toEqual(all.map((x) => x.score).sort((p, q) => q - p));
    expect(findPieces(ix, "photosynthesis")).toEqual([]);
  });

  it("case, plurals, -ed and -ing, and ligatures don't matter", () => {
    expect(ids(findPieces(ix, "LEDGERS"))).toContain("a#p1");
    for (const q of ["box", "invoice adjusting", "adjust", "filing boxes", "ﬁscal"]) expect(ids(findPieces(ix, q)), q).toContain("b#p2");
  });

  it("no words in the question (nothing, stop words, one letter, punctuation): nothing", () => {
    for (const q of ["", "   ", "the of and a to is", "a I 6 ?", "?!..."]) expect(findPieces(ix, q), q).toEqual([]);
  });

  it("the title and the folder count as words of each piece, at half weight", () => {
    const t = index([
      { key: "title", title: "Photosynthesis", pages: ["cells make sugar slowly"] },
      { key: "body", title: "Handout", pages: ["photosynthesis makes sugar slowly"] },
      { key: "folder", title: "Handout", path: "Mitochondria", pages: ["energy is released here"] },
    ]);
    expect(ids(findPieces(t, "photosynthesis"))).toEqual(["body#p1", "title#p1"]);
    expect(ids(findPieces(t, "mitochondria"))).toEqual(["folder#p1"]);
  });

  it("8 by default, or n", () => {
    const many = index([{ key: "m", pages: Array.from({ length: 12 }, () => "inventory turnover ratio") }]);
    expect(findPieces(many, "inventory")).toHaveLength(8);
    expect(findPieces(many, "inventory", { n: 3 })).toHaveLength(3);
    expect(findPieces(many, "inventory", { n: 20 })).toHaveLength(12);
  });

  it("ties: file order, then place; the same question gives the same list", () => {
    const same = "inventory turnover ratio";
    const t = index([{ key: "z", pages: [same, same] }, { key: "a", pages: [same, same] }]);
    expect(ids(findPieces(t, "inventory"))).toEqual(["z#p1", "z#p2", "a#p1", "a#p2"]);
    expect(findPieces(t, "inventory")).toEqual(findPieces(t, "inventory"));
  });

  const scoped = index([
    { key: "six", units: [6], pages: ["inventory methods explained"] },
    { key: "seven", units: [7], pages: ["inventory and cash explained"] },
    { key: "nounit", units: [], pages: ["inventory handout explained"] },
    { key: "syllabus", source: "syllabus", units: [2], kind: "part", pages: ["inventory is on the exam"] },
    { key: "note:1", source: "note", units: [3], kind: "part", pages: ["inventory note from class"] },
  ]);

  it("units: files of those units, files with no unit, the syllabus and notes", () => {
    expect(ids(findPieces(scoped, "inventory", { units: [6] })).sort()).toEqual(["note:1#p1", "nounit#p1", "six#p1", "syllabus#p1"]);
    expect(ids(findPieces(scoped, "inventory", { units: [6, 7] }))).toContain("seven#p1");
  });

  it("files: only those keys", () => {
    expect(ids(findPieces(scoped, "inventory", { files: ["seven", "note:1"] })).sort()).toEqual(["note:1#p1", "seven#p1"]);
    expect(findPieces(scoped, "inventory", { files: [] })).toEqual([]);
  });
});

describe("whereLabel and pieceById", () => {
  const ix = index([
    { key: "d", title: "Ch 6 Slides: Cost Flow Assumptions", pages: ["one two three", "four five six"] },
    { key: "s", title: "Week 2 deck", kind: "slide", pages: ["one two three"] },
    { key: "syllabus", title: "ACCT Syllabus", source: "syllabus", kind: "part", pages: ["one two three", "four five six"] },
  ]);
  ix.files[0].pieces.push({ id: "d#p2.2", file: "d", where: { kind: "page", n: 2 }, text: "the rest of page two" });

  it("says the file and the page, slide or part", () => {
    expect(whereLabel(ix, "d#p2")).toBe("Ch 6 Slides: Cost Flow Assumptions, page 2");
    expect(whereLabel(ix, "d#p2.2")).toBe("Ch 6 Slides: Cost Flow Assumptions, page 2");
    expect(whereLabel(ix, "s#s1")).toBe("Week 2 deck, slide 1");
    expect(whereLabel(ix, "syllabus#p2")).toBe("ACCT Syllabus, part 2");
  });

  it("finds a piece and its file; an unknown id is null", () => {
    expect(pieceById(ix, "d#p2.2")?.piece.text).toBe("the rest of page two");
    expect(pieceById(ix, "d#p2.2")?.file.title).toBe("Ch 6 Slides: Cost Flow Assumptions");
    for (const bad of ["d#p9", "nothing#p1", ""]) expect([pieceById(ix, bad), whereLabel(ix, bad)]).toEqual([null, null]);
  });
});
