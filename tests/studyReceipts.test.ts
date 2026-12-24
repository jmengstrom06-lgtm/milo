// Spec S4: which pieces go to the writer (pickMaterial) and when a receipt may be given (receiptFor). A receipt says
// "this is from your class", so it is checked here by a finder of the test's own, not by the code under test.
import { describe, expect, it } from "vitest";
import { pickMaterial, receiptFor } from "../src/main/studyItems";
import { cutPieces, whereLabel, type ClassIndex, type FileEntry } from "../src/main/materialIndex";

/** The spec's tidying, written again here. */
const tidy = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\u00ad/g, "")
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/-[ \t]*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
/** The piece's own words (case and signs as they are), only line breaks smoothed. */
const own = (s: string) => s.replace(/\u00ad/g, "").replace(/-[ \t]*\n\s*/g, "").replace(/\s+/g, " ").trim();

const entry = (key: string, title: string, pages: string[], source: FileEntry["source"] = "d2l"): FileEntry => ({
  key,
  title,
  path: "",
  url: key,
  stamp: "s",
  at: 1,
  status: "ok",
  why: "",
  pieces: cutPieces(key, { kind: "pdf", pages }),
  units: [],
  source,
});
const index = (...files: FileEntry[]): ClassIndex => ({ v: 1, classId: "acct1", at: 1, more: 0, files });

const PAGE1 = "Chapter six is about stock.\nThe perpetual system updates the inven-\ntory account after every single sale.";
const PAGE2 = "Under FIFO the “oldest” costs — the first ones in — go to cost of goods sold.\nA ﬁne point: the manager’s estimate is not   deductible until paid.";
const BANK = "Outstanding checks are subtracted from the bank side of the reconciliation.";
const IX = index(entry("/a.pdf", "Ch 6 Slides", [PAGE1, PAGE2]), entry("/b.pdf", "Ch 7 Slides", [BANK]));
const material = () => IX.files.flatMap((f) => f.pieces).map((piece, i) => ({ tag: `S${i + 1}`, piece, label: whereLabel(IX, piece.id)! }));
const [P1, P2, P3] = IX.files.flatMap((f) => f.pieces);

const real = (said: { source?: string | null; quote?: string | null }, piece: { id: string; text: string }) => {
  const r = receiptFor(IX, material(), said);
  expect(r, String(said.quote)).not.toBeNull();
  expect(r!.piece).toBe(piece.id);
  expect(r!.label).toBe(whereLabel(IX, piece.id));
  expect(own(piece.text), "the quote is the piece's own words").toContain(own(r!.quote));
  expect(tidy(r!.quote), "and they are the words that were said").toBe(tidy(said.quote!));
  return r!;
};

describe("receiptFor", () => {
  it("words that stand in the tagged piece: that page, with the piece's own words", () => {
    const r = real({ source: "S3", quote: "outstanding checks are subtracted from the bank side" }, P3);
    expect(r.quote).toContain("Outstanding checks");
    expect(r.label).toBe("Ch 7 Slides, page 1");
  });
  it("curly quotes, long dashes, ligatures and runs of space are the same words", () => {
    const a = real({ source: "S2", quote: 'the "oldest" costs - the first ones in - go to cost of goods sold' }, P2);
    expect(a.quote).toContain("“oldest”");
    const b = real({ source: "S2", quote: "A fine point: the manager's estimate is not deductible until paid." }, P2);
    expect(b.quote).toContain("manager’s");
  });
  it("a word cut at the end of a line is one word", () => {
    real({ source: "S1", quote: "updates the inventory account after every single sale" }, P1);
  });
  it("a soft hyphen in the page does not hide the words", () => {
    const ix = index(entry("/s.pdf", "Soft", ["The allow\u00adance method matches bad debts with sales."]));
    const piece = ix.files[0].pieces[0];
    const r = receiptFor(ix, [{ tag: "S1", piece, label: whereLabel(ix, piece.id)! }], { source: "S1", quote: "the allowance method matches bad debts" });
    expect(r?.piece).toBe(piece.id);
  });
  it("a quote from another page than the tag says, or a tag that does not exist: the page that really holds it", () => {
    real({ source: "S1", quote: "checks are subtracted from the bank side" }, P3);
    real({ source: "S99", quote: "checks are subtracted from the bank side" }, P3);
    real({ source: null, quote: "checks are subtracted from the bank side" }, P3);
  });
  it("words that are nowhere: no receipt, whatever the tag", () => {
    for (const quote of [
      "Outstanding checks are added to the bank side", // one word changed
      "the manager's estimate is deductible until paid", // the "not" left out
      "Outstanding checks ... of the reconciliation", // stitched
      "Deposits in transit are added to the bank side",
      "",
      null,
    ])
      expect(receiptFor(IX, material(), { source: "S3", quote }), String(quote)).toBeNull();
    expect(receiptFor(IX, material(), {})).toBeNull();
    expect(receiptFor(IX, [], { source: "S1", quote: "Outstanding checks are subtracted" })).toBeNull();
  });
  it("only pieces that were handed to the writer can be a source", () => {
    expect(receiptFor(IX, material().slice(0, 2), { source: "S1", quote: "checks are subtracted from the bank side" })).toBeNull();
  });
  it("12 to 300 characters and at least 3 words", () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
    const ix = index(entry("/l.pdf", "Long", [`${long}\nincomprehensibilities notwithstanding\nab cd efgh ij\nab cd efghij`]));
    const m = ix.files[0].pieces.map((piece) => ({ tag: "S1", piece, label: "x" }));
    const at = (quote: string) => receiptFor(ix, m, { source: "S1", quote });
    expect(at("ab cd efghij")).not.toBeNull(); // 12
    expect(at("cd efgh ij")).toBeNull(); // 10
    expect(at("ab cd efgh ")).toBeNull(); // 10 after tidying
    expect(at("incomprehensibilities notwithstanding")).toBeNull(); // 2 words
    expect(long.length).toBeGreaterThan(301);
    expect(at(long.slice(0, 300))).not.toBeNull();
    expect(at(long.slice(0, 301))).toBeNull();
  });
  it("letters the reader could not make out (U+FFFD) are never quoted", () => {
    const ix = index(entry("/u.pdf", "Unclear", ["The estimate is \ufffd deductible in the year it is made."]));
    const m = ix.files[0].pieces.map((piece) => ({ tag: "S1", piece, label: "x" }));
    expect(receiptFor(ix, m, { source: "S1", quote: "The estimate is \ufffd deductible in the year" })).toBeNull();
  });
});

describe("pickMaterial", () => {
  const SYL = entry("syllabus", "Syllabus", ["Exam 2 covers inventory cost flow and bank reconciliations. Grading is by exams."], "syllabus");
  const inv = entry("/inv.pdf", "Inventory", [
    "Inventory cost flow: FIFO sends the oldest costs out first.",
    "Inventory cost flow: LIFO sends the newest costs out first.",
    "Inventory cost flow: the weighted average divides total cost by total units.",
  ]);
  const bank = entry("/bank.pdf", "Cash", ["Bank reconciliation adds deposits in transit.", "Bank reconciliation subtracts outstanding checks."]);
  const ix = index(SYL, inv, bank);
  const [i1, i2, i3] = inv.pieces.map((p) => p.id);
  const [b1, b2] = bank.pieces.map((p) => p.id);
  const topic = (name: string, pieces: string[]) => ({ name, detail: "", pieces });
  const ids = (m: { piece: { id: string } }[]) => m.map((x) => x.piece.id);
  const shape = (m: ReturnType<typeof pickMaterial>, from: ClassIndex) => {
    expect(new Set(m.map((x) => x.tag)).size).toBe(m.length);
    expect(new Set(ids(m)).size).toBe(m.length);
    m.forEach((x, i) => {
      expect(x.tag).toBe(`S${i + 1}`);
      expect(x.label).toBe(whereLabel(from, x.piece.id));
      expect(from.files.find((f) => f.key === x.piece.file)!.source).not.toBe("syllabus");
      expect(x.piece.text).toBe(from.files.flatMap((f) => f.pieces).find((p) => p.id === x.piece.id)!.text);
    });
  };

  it("with topics: each topic's own pieces, turn by turn, no piece twice, never the syllabus", () => {
    const m = pickMaterial(ix, { request: "my exam", topics: [topic("Inventory cost flow", [i3, i2]), topic("Bank reconciliation", [b2, i3, b1])], count: 8 });
    shape(m, ix);
    expect(ids(m).slice(0, 2)).toEqual([i3, b2]);
    expect(ids(m)).toContain(i2);
    expect(ids(m)).toContain(b1);
    expect(ids(m)).toContain(i1); // found by the topic's words, after its own pages
  });
  it("without topics: the pieces the request is about", () => {
    const m = pickMaterial(ix, { request: "make me flashcards about bank reconciliation", topics: [], count: 5 });
    shape(m, ix);
    expect(ids(m).sort()).toEqual([b1, b2].sort());
  });
  it("nothing found: nothing", () => {
    expect(pickMaterial(ix, { request: "quiz me on photosynthesis", topics: [], count: 5 })).toEqual([]);
    expect(pickMaterial(index(SYL), { request: "inventory cost flow", topics: [topic("Inventory cost flow", [])], count: 5 })).toEqual([]);
  });
  it("at most 14 pieces", () => {
    const many = entry("/m.pdf", "Many", Array.from({ length: 30 }, (_, i) => `Depreciation note number ${i + 1} about straight line depreciation.`));
    const from = index(many);
    const m = pickMaterial(from, { request: "depreciation", topics: [topic("Depreciation", many.pieces.map((p) => p.id))], count: 20 });
    shape(m, from);
    expect(m.length).toBe(14);
  });
  it("at most 20,000 characters, in whole pieces", () => {
    const big = entry("/big.pdf", "Big", Array.from({ length: 14 }, (_, i) => `Depreciation page ${i + 1}. ${"salvage value matters here. ".repeat(62)}`));
    const from = index(big);
    expect(big.pieces.length).toBe(14);
    const m = pickMaterial(from, { request: "depreciation", topics: [topic("Depreciation", big.pieces.map((p) => p.id))], count: 20 });
    shape(m, from);
    const chars = m.reduce((n, x) => n + x.piece.text.length, 0);
    expect(chars).toBeLessThanOrEqual(20000);
    expect(chars).toBeGreaterThan(17000);
  });
});
