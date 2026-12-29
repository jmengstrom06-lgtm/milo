// Papers, slides and spreadsheets: what they are, changing them, and the real files that come out (opened again here).
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { contrast, layoutSlide, sizeOf, THEME } from "../src/main/deckLayout";
import { before, changeDeck, changeDoc, docCount, docFromWords, noDash, plainMath, readChart, readDeck, readDoc, readSlide, runs, spotsIn, THEMES, tidy, typeOver, undoOnce, type Deck, type Doc } from "../src/main/docShape";
import { chartSvg, docHtml, docPage, lastName, sheetOf, slideHtml } from "../src/main/docHtml";
import { docxBlocks, hunks, patchDocx, patchPara, paraText } from "../src/main/docxPatch";
import { docxFile } from "../src/main/docxFile";
import { pptxFile } from "../src/main/pptxFile";
import { calc, formulaOk, numberIn, readGrid, shown } from "../src/main/sheetMath";
import { csvFile, sheetName, xlsxFile } from "../src/main/xlsxFile";
import { docxText } from "../src/main/syllabus";
import { pptxText } from "../src/main/officeText";

const paper = readDoc({ kind: "paper", look: "MLA", title: "A Title", head: ["Sam Lee", "[YOUR PROFESSOR'S NAME]", "English", "29 December 2026"], blocks: [{ t: "p", text: "First with *lean* words & a <tag>." }, { t: "h1", text: "Part" }, { t: "p", text: "Second one." }], cites: [{ title: "Page", site: "Polygon", date: "2023-05-14", url: "https://x.org/a" }] })!;
const deck = readDeck({ kind: "slides", title: "Deck", theme: "purple", by: "Sam", slides: [{ kind: "title", title: "Deck" }, { kind: "points", title: "Points", items: ["one", "two"], notes: "say it" }, { kind: "chart", title: "Chart", chart: { type: "bar", labels: ["a", "b"], series: [{ name: "n", values: [1, 2] }] } }, { kind: "table", title: "Table", rows: [["A", "B"], ["1", "2"]] }] })!;
const xml = async (b: Buffer, f: string) => (await JSZip.loadAsync(b)).file(f)!.async("string");

describe("what comes in is checked", () => {
  it("nothing in it is nothing", () => { expect(readDoc({ blocks: [] })).toBeNull(); expect(readDoc("x")).toBeNull(); expect(readDeck({ slides: [{}] })).toBeNull(); });
  it("a chart with a hole in it is no chart", () => { expect(readChart({ labels: ["a", "b"], series: [{ name: "n", values: [1] }] })).toBeUndefined(); expect(readChart({ labels: ["a", "b"], series: [{ name: "n", values: [1, "x"] }] })).toBeUndefined(); });
  it("a slide without what its kind needs is shown as what it has", () => { expect(readSlide({ kind: "chart", title: "T", items: ["x"] })!.kind).toBe("points"); expect(readSlide({ kind: "compare", title: "T" })!.kind).toBe("section"); });
  it("the AI's long dashes and LaTeX go; the student's own words are left alone", () => {
    expect(noDash("a — b")).toBe("a, b");
    expect(plainMath("$x^2$ and $\\frac{a+b}{2}$ cost $5 and $6")).toBe("x² and (a+b)/2 cost $5 and $6");
    expect(tidy({ t: "code", text: "a — b" })).toEqual({ t: "code", text: "a — b" });
    expect(readDoc({ blocks: [{ t: "p", text: "mine — kept" }] })!.blocks[0].text).toBe("mine — kept");
  });
  it("a picture is only one the student added", () => { expect(readDoc({ blocks: [{ t: "p", text: "x" }, { t: "pic", text: "", src: "https://evil/x.png" }] })!.blocks).toHaveLength(1); });
  it("words with marks become a document", () => expect(docFromWords("T", "# T\n\nHi **there**\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |")!.blocks.map((b) => b.t)).toEqual(["p", "li", "li", "table"]));
  it("a lone star is a star", () => { expect(runs("2 * 3 * 4")).toEqual([{ text: "2 * 3 * 4" }]); expect(runs("a **b** *c*")).toEqual([{ text: "a " }, { text: "b", b: true }, { text: " " }, { text: "c", i: true }]); });
});
describe("changing", () => {
  it("numbers never shift while he works", () => {
    const d = changeDoc(paper, [{ op: "remove", n: 1 }, { op: "set", n: 3, text: "Third." }, { op: "add", after: 2, blocks: [{ t: "p", text: "New." }] }])!;
    expect(d.blocks.map((b) => b.text)).toEqual(["Part", "New.", "Third."]);
    expect(undoOnce(d)!.blocks).toEqual(paper.blocks);
    expect(undoOnce(undoOnce(d)! as Doc)!.blocks).toEqual(d.blocks); // (and forward again)
  });
  it("a change that changes nothing says so", () => { expect(changeDoc(paper, [{ op: "set", n: 99, text: "x" }])).toBeNull(); expect(changeDeck(deck, [{ op: "theme", theme: "nope" }])).toBeNull(); });
  it("slides: add, move, remove, never all of them", () => {
    const d = changeDeck(deck, [{ op: "add", after: 1, slide: { kind: "points", title: "New", items: ["x"] } }, { op: "remove", n: 4 }, { op: "theme", theme: "ocean" }])!;
    expect(d.slides.map((s) => s.title)).toEqual(["Deck", "New", "Points", "Chart"]);
    expect(d.theme).toBe("ocean");
    expect(changeDeck(deck, [{ op: "remove", n: 1, to: 4 }])).toBeNull();
    expect(changeDeck(deck, [{ op: "set", n: 2, slide: { kind: "points", title: "P", items: ["z"] } }])!.slides[1].notes).toBe("say it");
  });
  it("typed over by hand: a word, two paragraphs, none, and never anything but words", () => {
    expect(typeOver(paper, "blocks.2.text", "Mine.")!.blocks[2].text).toBe("Mine.");
    expect(typeOver(paper, "blocks.2.text", "a\nb")!.blocks.map((b) => b.text)).toEqual([paper.blocks[0].text, "Part", "a", "b"]);
    expect(typeOver(paper, "blocks.1.text", "")!.blocks).toHaveLength(2);
    for (const p of ["__proto__.x", "was.title", "blocks.0.at", "blocks.9.text", "look", "blocks.constructor.name"]) expect(typeOver(paper, p, "x"), p).toBeNull();
    expect((typeOver(deck, "slides.1.items.0.text", "ONE") as Deck).slides[1].items![0].text).toBe("ONE");
  });
  it("shows what changed", () => {
    const d = changeDoc(paper, [{ op: "set", n: 3, text: "Second two." }, { op: "add", after: 3, blocks: [{ t: "p", text: "Brand new line entirely." }] }])!;
    expect(before(paper, d).map((b) => b?.text)).toEqual([paper.blocks[0].text, "Part", "Second one.", undefined]);
    expect(docHtml(d, { was: paper })).toMatch(/<del>one\.<\/del><ins>two\.<\/ins>/);
  });
  it("counts the words a professor counts, and the spots left", () => { expect(docCount(paper)).toBe(9); expect(spotsIn(paper)).toEqual(["[YOUR PROFESSOR'S NAME]"]); });
});
describe("the page", () => {
  it("nothing in a document can act as code", () => {
    const bad = `<img src=x onerror=alert(1)>"'`, d = readDoc({ look: "MLA", title: bad, head: [bad], blocks: [{ t: "p", text: bad }, { t: "table", text: bad, rows: [[bad]] }, { t: "code", text: bad }, { t: "chart", text: bad, chart: { type: "pie", labels: [bad, "b"], series: [{ name: bad, values: [1, 2] }] } }] })!;
    const s = readDeck({ title: bad, by: bad, slides: [{ kind: "points", title: bad, items: [{ head: bad, text: bad }] }, { kind: "table", title: bad, rows: [[bad]] }] })!;
    for (const h of [docPage(d), slideHtml(s, 0, { edit: true }), slideHtml(s, 1)]) expect(h).not.toMatch(/<img src=x|<[a-z]+[^>]*\sonerror=/i);
  });
  it("MLA: the last name on every page, only when it is known", () => { expect(sheetOf(paper).top).toBe("Lee "); expect(lastName(["Sam"])).toBe("[YOUR LAST NAME]"); expect(lastName(["Ann Mary Lee Jr."])).toBe("Lee"); expect(docHtml(paper)).toContain("Work Cited"); });
  it("APA: a title page, the title again, References", () => { const l = sheetOf({ ...paper, look: "APA" }).lines; expect(l.filter((x) => x.runs[0]?.text === "A Title")).toHaveLength(2); expect(l.some((x) => x.runs[0]?.text === "References" && x.breakBefore)).toBe(true); });
});
describe("slides", () => {
  const long = "A long line of words that goes on and on about one thing after another until it is far too much for a slide to hold ".repeat(5);
  it("everything stays on the slide, however much there is", () => {
    const full = readDeck({ slides: [{ kind: "title", title: long, sub: long }, ...["points", "steps", "timeline"].flatMap((kind) => [3, 5, 8].map((n) => ({ kind, title: long, items: Array.from({ length: n }, (_, i) => ({ head: `Head ${i} ${long.slice(0, 80)}`, text: long })) }))), { kind: "compare", title: long, cols: [1, 2, 3].map(() => ({ head: long, points: Array(7).fill(long) })) }, { kind: "table", title: long, rows: Array(12).fill(Array(7).fill(long.slice(0, 90))) }, { kind: "number", title: "N", number: "1,234,567,890,123", sub: long }, { kind: "quote", title: "Q", sub: long, by: long }, { kind: "sources", title: "S", items: Array(14).fill(long.slice(0, 200)) }] })!;
    for (const kind of ["slides", "poster", "flyer"] as const) {
      const d = { ...full, kind }, { w, h } = sizeOf(d);
      for (let i = 0; i < (kind === "slides" ? d.slides.length : 1); i++) for (const s of layoutSlide(d, i).shapes) {
        if (s.k === "oval") continue; // (the round shape runs off the corner on purpose)
        expect(s.x >= 0 && s.y >= 0 && s.x + s.w <= w + 0.01 && s.y + s.h <= h + 0.05, `${kind} ${i} ${s.k} ${JSON.stringify([s.x, s.y, s.w, s.h])}`).toBe(true);
      }
    }
  });
  it("can be read: every theme", () => { for (const t of THEMES) { const c = THEME[t]; for (const [a, b] of [[c.ink, c.bg], [c.soft, c.bg], [c.accent, c.bg], [c.accent, c.panel], [c.ink, c.panel], [c.second, c.panel], [c.onDark, c.dark], [c.softDark, c.dark]]) expect(contrast(a, b), `${t} ${a} on ${b}`).toBeGreaterThanOrEqual(4.5); } });
  it("a chart with nothing odd in it", () => { for (const v of [[0, 0], [-5, 3], [1e9, 2e9], [0.001, 0.002]]) for (const type of ["bar", "line"] as const) expect(chartSvg({ type, labels: ["a", "b"], series: [{ name: "n", values: v }] }, { w: 6, h: 3, size: 10 })).not.toMatch(/NaN|Infinity/); });
});
describe("the files", () => {
  it("Word: the words, the head with a page number, a yellow spot", async () => {
    const b = await docxFile(paper);
    expect(await docxText(b)).toContain("First with lean words & a <tag>.");
    const z = await JSZip.loadAsync(b), head = await z.file(Object.keys(z.files).find((f) => /header\d\.xml$/.test(f))!)!.async("string");
    expect(head).toMatch(/Lee /); expect(head).toMatch(/PAGE/);
    expect(await xml(b, "word/document.xml")).toMatch(/w:highlight w:val="yellow"/);
  });
  it("PowerPoint: titles, notes, a real chart, a real table", async () => {
    const b = await pptxFile(deck), z = await JSZip.loadAsync(b), all = Object.keys(z.files);
    expect(await pptxText(b)).toContain("Points");
    expect(all.some((f) => /charts\/chart\d+\.xml$/.test(f))).toBe(true);
    expect(await xml(b, "ppt/slides/slide4.xml")).toContain("<a:tbl>");
    expect(await xml(b, "ppt/slides/slide2.xml")).toMatch(/type="title"/);
    expect(await xml(b, "ppt/notesSlides/notesSlide2.xml")).toContain("say it");
  });
  it("Excel: the formula and its answer", async () => {
    const g = readGrid({ columns: ["Item", "Cost"], fmt: ["text", "money"], rows: [["Rent & more", 700], ["Food", "$300"], ["Total", "=SUM(B2:B3)"]] })!, s = await xml(await xlsxFile("a/b:c", g), "xl/worksheets/sheet1.xml");
    expect(s).toMatch(/<f>SUM\(B2:B3\)<\/f><v>1000<\/v>/); expect(s).toContain("Rent &amp; more");
    expect(sheetName("a/b:c?")).toBe("a b c");
    expect(csvFile(readGrid({ columns: ["a"], rows: [["=HYPERLINK(1)"], ["+cmd"], ["-5"]] })!).toString()).toContain("'+cmd");
  });
});
describe("the sums", () => {
  const g = (rows: unknown[][], f?: Record<string, string>) => calc({ columns: ["a", "b", "c"], rows: rows as never, f });
  it.each([["1+2*3", 7], ["-2^2", 4], ["(1+2)*3", 9], ["SUM(A2:A4)", 6], ["AVERAGE(A2:A4)", 2], ["MAX(A2:A4)-MIN(A2:A4)", 2], ["IF(A2>0,\"yes\",\"no\")", "yes"], ["ROUND(10/3,2)", 3.33], ["50%*10", 5], ["A2&\"x\"", "1x"], ["STDEV(A2:A4)", 1]])("%s", (f, v) => expect(g([[1, "", ""], [2, "", ""], [3, "", ""]], { "0,1": f }).rows[0][1]).toBe(v));
  it("what can't be worked out is a dash, never a number", () => { for (const f of ["A2/0", "B2", "SUM(", "A2+\"w\""]) expect(g([[1, 0, 0]], { "0,1": f }).rows[0][1], f).toBe("-"); });
  it("nothing that fetches, links or runs is a formula", () => { for (const f of ["WEBSERVICE(\"http://x\")", "HYPERLINK(\"http://x\",1)", "cmd|'/c calc'!A1", "INDIRECT(\"A1\")", "Sheet2!A1"]) expect(formulaOk(f), f).toBe(false); });
  it("money and percents are read and shown", () => { expect(numberIn("$1,240.50")).toBe(1240.5); expect(numberIn("85%")).toBe(0.85); expect(numberIn("a1")).toBeNull(); expect(shown(1240.5, "money")).toBe("$1,240.50"); expect(shown(-3, "money")).toBe("-$3"); expect(shown(0.875, "percent")).toBe("87.5%"); });
});
describe("their own Word file", () => {
  const P = (runsXml: string, ppr = "") => `<w:p w:rsidR="1">${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${runsXml}</w:p>`, R = (t: string, f = "") => `<w:r>${f ? `<w:rPr>${f}</w:rPr>` : ""}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const file = async (body: string) => { const z = new JSZip(); z.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}<w:sectPr><w:pgSz w:w="1"/></w:sectPr></w:body></w:document>`); z.file("word/media/pic.png", "PIC"); return z.generateAsync({ type: "nodebuffer" }); };
  const italic = P(R("The game ") + R("Portal", "<w:i/>") + R(" is realy good.") + '<w:r><w:footnoteReference w:id="2"/></w:r>', '<w:spacing w:line="480"/>');
  it("one word is changed and everything around it stays", () => {
    const p = patchPara(italic, "The game Portal is really good.");
    expect(paraText(p)).toBe("The game Portal is really good.");
    expect(p).toContain("<w:i/>"); expect(p).toContain("footnoteReference"); expect(p).toContain('w:line="480"');
    expect(p.replace("really", "realy")).toBe(italic);
  });
  it("any change gives back exactly the words asked for", () => {
    const words = ["The game Portal is realy good.", "Portal", "The game  is", "", "A Portal game, the best & <newest>!", "The game Portal is realy good. And more."];
    for (const w of words) expect(paraText(patchPara(italic, w)), w).toBe(w);
    let a = "one two three four five";
    for (let i = 0; i < 200; i++) { const w = a.split(" "), k = (i * 7) % w.length; i % 3 ? w.splice(k, 1, `w${i}`) : w.splice(k, i % 2, `n${i}`); const b = w.join(" "); let t = a; for (const h of hunks(a, b).reverse()) t = t.slice(0, h.from) + h.text + t.slice(h.to); expect(t).toBe(b); a = b; }
  });
  it("kept, changed, taken out, put in; the empty lines, tables and page setup stay", async () => {
    const b = await file(P(R("Title", "<w:b/>")) + "<w:p/>" + italic + `<w:tbl><w:tr><w:tc>${P(R("x"))}</w:tc><w:tc>${P(R("y"))}</w:tc></w:tr></w:tbl>` + P(R("Last.")));
    const l = docxBlocks(b)!;
    expect(l.map((x) => [x.t, x.at])).toEqual([["h2", 0], ["p", 2], ["table", 3], ["p", 4]]);
    expect(await xml((await patchDocx(b, l))!, "word/document.xml")).toBe(await xml(b, "word/document.xml"));
    const out = (await patchDocx(b, [l[0], { ...l[1], text: "New words." }, { t: "p", text: "Put in." }, { ...l[2], rows: [["x", "z"]] }]))!, d = await xml(out, "word/document.xml");
    expect(docxBlocks(out)!.map((x) => x.text || x.rows)).toEqual(["Title", "New words.", "Put in.", [["x", "z"]]]);
    expect(d).toMatch(/<w:sectPr><w:pgSz w:w="1"\/><\/w:sectPr><\/w:body>/); expect(d).toContain("<w:p/>"); expect(d).not.toContain("Last.");
    expect(await xml(out, "word/media/pic.png")).toBe("PIC");
  });
  it("something that isn't a Word file is no Word file", () => { expect(docxBlocks(Buffer.from("PK nope"))).toBeNull(); });
});
