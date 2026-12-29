// Papers, slides and spreadsheets: what they are, changing them, and the real files that come out (opened again here).
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { contrast, layoutSlide, sizeOf, THEME } from "../src/main/deckLayout";
import { before, changeDeck, changeDoc, docCount, docFromWords, noDash, plainMath, readChart, readDeck, readDoc, gone, lastName, readSlide, runs, settle, spotsIn, THEMES, tidy, typeOver, undoOnce, type Deck, type Doc } from "../src/main/docShape";
import { chartSvg, docHtml, docPage, sheetOf, slideHtml, spotName } from "../src/main/docHtml";
import { docxBlocks, hunks, patchDocx, patchPara, paraText, wellFormed } from "../src/main/docxPatch";
import { docxFile } from "../src/main/docxFile";
import { pptxFile } from "../src/main/pptxFile";
import { calc, formulaOk, loops, numberIn, readGrid, shiftRows, shown } from "../src/main/sheetMath";
import { csvFile, sheetName, xlsxFile } from "../src/main/xlsxFile";
import { fileMeant, notesFor, untouched } from "../src/main/maker";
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
    // nothing moves while they type; stepping out makes two of one, and none of an empty one
    const two = typeOver(paper, "blocks.2.text", "a\u2029b")!, none = typeOver(paper, "blocks.1.text", "")!;
    expect(two.blocks).toHaveLength(3); expect(settle(two).blocks.map((b) => b.text)).toEqual([paper.blocks[0].text, "Part", "a", "b"]);
    expect(none.blocks).toHaveLength(3); expect(settle(typeOver(none, "blocks.2.text", "Right one.")!).blocks.map((b) => b.text)).toEqual([paper.blocks[0].text, "Right one."]);
    expect(settle(typeOver(paper, "head.0", "")!).head).toEqual(paper.head.slice(1));
    for (const p of ["__proto__.x", "was.title", "blocks.0.at", "blocks.9.text", "look", "blocks.constructor.name"]) expect(typeOver(paper, p, "x"), p).toBeNull();
    expect((typeOver(deck, "slides.1.items.0.text", "ONE") as Deck).slides[1].items![0].text).toBe("ONE");
  });
  it("typed over: a bullet emptied never moves the next one, a slide never goes with its title", () => {
    const d = typeOver(typeOver(deck, "slides.1.items.0.text", "")!, "slides.1.items.1.text", "SHIFT")!;
    expect(settle(d).slides[1].items!.map((x) => x.text)).toEqual(["SHIFT"]);
    const only = readDeck({ slides: [{ kind: "section", title: "S" }, { kind: "section", title: "T" }] })!;
    expect(settle(typeOver(only, "slides.0.title", "")!).slides).toHaveLength(2);
    expect(settle(typeOver(readDoc({ blocks: [{ t: "p", text: "x" }] })!, "blocks.0.text", "")!).blocks).toHaveLength(1);
  });
  it("typed by hand is remembered, until the next change of his", () => {
    const d = typeOver(paper, "blocks.2.text", "Mine.")!;
    expect(d.hand).toBe(true); expect(readDoc(d)!.hand).toBe(true); expect(changeDoc(d, [{ op: "set", n: 1, text: "x" }])!.hand).toBeUndefined();
  });
  it("shows what was taken out, in its place, and a new title or cell", () => {
    const d = changeDoc(paper, [{ op: "remove", n: 2 }, { op: "title", text: "B Title" }])!, h = docHtml(d, { was: paper });
    expect(gone(paper, d).get(1)!.map((b) => b.text)).toEqual(["Part"]);
    expect(h).toMatch(/<del>Part<\/del>[\s\S]*Second one\./); expect(h).toMatch(/<del>A ?<\/del><ins>B ?<\/ins>/);
    const t = readDoc({ blocks: [{ t: "table", text: "", rows: [["Item", "Cost"], ["Rent", "2"]] }] })!;
    expect(docHtml(changeDoc(t, [{ op: "set", n: 1, block: { t: "table", text: "", rows: [["Item", "Cost"], ["Rent", "3"]] } }])!, { was: t })).toMatch(/<del>2<\/del><ins>3<\/ins>/);
  });
  it("shows what changed", () => {
    const d = changeDoc(paper, [{ op: "set", n: 3, text: "Second two." }, { op: "add", after: 3, blocks: [{ t: "p", text: "Brand new line entirely." }] }])!;
    expect(before(paper, d).map((b) => b?.text)).toEqual([paper.blocks[0].text, "Part", "Second one.", undefined]);
    expect(docHtml(d, { was: paper })).toMatch(/<del>one\.<\/del><ins>two\.<\/ins>/);
  });
  it("counts the words a professor counts, and the spots left", () => { expect(docCount(paper)).toBe(9); expect(spotsIn(paper)).toEqual(["[YOUR PROFESSOR'S NAME]"]); expect(spotsIn({ ...paper, head: ["Sam"] })).toContain("[YOUR LAST NAME]"); });
});
describe("the page", () => {
  it("nothing in a document can act as code", () => {
    const bad = `<img src=x onerror=alert(1)>"'`, d = readDoc({ look: "MLA", title: bad, head: [bad], blocks: [{ t: "p", text: bad }, { t: "table", text: bad, rows: [[bad]] }, { t: "code", text: bad }, { t: "chart", text: bad, chart: { type: "pie", labels: [bad, "b"], series: [{ name: bad, values: [1, 2] }] } }] })!;
    const s = readDeck({ title: bad, by: bad, slides: [{ kind: "points", title: bad, items: [{ head: bad, text: bad }] }, { kind: "table", title: bad, rows: [[bad]] }] })!;
    for (const h of [docPage(d), slideHtml(s, 0, { edit: true }), slideHtml(s, 1)]) expect(h).not.toMatch(/<img src=x|<[a-z]+[^>]*\sonerror=/i);
  });
  it("MLA: the last name on every page, only when it is known", () => { expect(sheetOf(paper).top).toBe("Lee "); expect(lastName(["Sam"])).toBe("[YOUR LAST NAME]"); expect(lastName(["Ann Mary Lee Jr."])).toBe("Lee"); expect(docHtml(paper)).toContain("Work Cited"); });
  it("every yellow spot of a resume can be typed in, and every spot has a name", () => {
    const h = docHtml(readDoc({ look: "resume", title: "Sam", head: ["[YOUR EMAIL]", "[YOUR PHONE]"], blocks: [{ t: "p", text: "x" }] })!, { edit: true });
    expect(h).toContain('data-p="head.0"'); expect(h).toContain('data-p="head.1"'); expect(h).toContain('aria-label="Name line 2"');
    expect(spotName("slides.1.items.2.head")).toBe("Slide 2, point 3, heading"); expect(spotName("blocks.4.rows.1.2")).toBe("Paragraph 5".replace("Paragraph 5", "Table, row 2, column 3"));
  });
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
  it("what doesn't fit is in the notes, never lost, and can't be typed over half hidden", () => {
    const d = readDeck({ slides: [{ kind: "points", title: "T", items: Array.from({ length: 8 }, (_, i) => `ENDMARK${i} ${long} LAST${i}`) }, { kind: "points", title: "Short", items: ["a"] }] })!, l = layoutSlide(d, 0);
    expect(l.cut).toBe(true); for (let i = 0; i < 8; i++) expect(l.notes).toContain(`LAST${i}`);
    for (const s of l.shapes) if (s.k === "text") for (const p of s.paras) if (/…$/.test(p.runs.map((r) => r.text).join(""))) expect(p.path).toBeUndefined();
    expect(layoutSlide(d, 1).cut).toBeUndefined();
  });
  it("a point with a bold head: both parts can be typed in", () => { for (const kind of ["points", "steps", "timeline"]) { const h = slideHtml(readDeck({ slides: [{ kind, title: "T", items: [{ head: "H1", text: "one" }, { head: "H2", text: "two" }, { head: "H3", text: "three" }] }] })!, 0, { edit: true }); for (const p of ["items.1.head", "items.1.text"]) expect(h, kind + p).toContain(`data-p="slides.0.${p}"`); } });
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
    const csv = csvFile(readGrid({ columns: ["a"], rows: [["=HYPERLINK(1)"], ["+cmd"], ["-5"], ["-2+3+cmd|x"]] })!).toString(); expect(csv).toContain("'+cmd"); expect(csv).toContain("'-2+3"); expect(csv).not.toContain("'-5");
  });
});
describe("the sums, as Excel does them", () => {
  it.each(["SUM(B2:B6", ")", "====", "5 5", "IF(B2)", "A0+1", "", "FOO(1)", "B2+", "HYPERLINK(1)", "ROUND(1,2,3)", "ROUND(1)"])("not a formula: %s", (f) => expect(formulaOk(f)).toBe(false));
  it.each(["SUM(B2:B6)", "1/0", "IF(B2>1,\"a\",\"b\")", "ROUND(AVERAGE(B2:B3),1)", "-B2^2", "$B$2*10%", "SQRT(B2)"])("a formula: %s", (f) => expect(formulaOk(f)).toBe(true));
  it("a number written as words counts, and stays money where it was", () => { const g = readGrid({ columns: ["a", "b"], rows: [["x", "$1,200"], ["y", "300"], ["Total", "=SUM(B2:B3)"]] })!; expect(g.rows.map((r) => r[1])).toEqual([1200, 300, 1500]); expect(g.cf).toEqual({ "0,1": "money" }); expect(readGrid({ columns: ["a", "b"], rows: [["x", "$1,200"], ["y", "$300"], ["Total", "=SUM(B2:B3)"]] })!.fmt![1]).toBe("money"); });
  it("as Excel: the side of an IF not taken, words in a sum, a blank is 0, ROUND with one", () => {
    const v = (f: string, r: unknown[]) => readGrid({ columns: ["a", "b", "c", "d"], rows: [r, ["", "", "", f]] })!.rows[1][3];
    expect(v("=IF(B2=0,0,C2/B2)", ["x", 0, 5, ""])).toBe(0); expect(v("=SUM(B2,C2)", ["x", 4, "n/a", ""])).toBe(4); expect(v("=IF(B2>=0,1,2)", ["x", "", 5, ""])).toBe(1); expect(v("=IF(B2=0,1,2)", ["x", "", 5, ""])).toBe(1);
    expect(v("=ROUND(B2/3)", ["x", 10, 5, ""])).toBe(3); expect(readGrid({ columns: ["a"], rows: [["=ROUND(SUM(A3,1))"], [2]] })!.f!["0,0"]).toBe("ROUND(SUM(A3,1),0)"); expect(v("=IF(B2>99,5)", ["x", 1, 5, ""])).toBe("FALSE");
  });
  it("a test in another cell, a side not taken that can't be worked out, and an old ROUND", () => {
    const g = readGrid({ columns: ["a", "b", "c", "d"], rows: [["x", 1, 0, "=B2>5"], ["y", "=IF(D2,\"yes\",\"no\")", "=IF(C2=0,0,D3)", "=B2/C2"]] })!;
    expect(g.rows[0][3]).toBe("FALSE"); expect(g.rows[1].slice(1)).toEqual(["no", 0, "-"]);
    expect(readGrid({ columns: ["a"], rows: [[3], [2]], f: { "1,0": "ROUND(A2/2)" } })!.f).toEqual({ "1,0": "ROUND(A2/2,0)" });
    expect(shiftRows({ "3,1": "SUM(B3:B3)" }, 1, -1)).toEqual({});
  });
  it("one 8% among plain numbers is only itself", async () => {
    const g = readGrid({ columns: ["a", "b"], rows: [["Price", 100], ["Tax rate", "8%"], ["Tax", "=B2*B3"]] })!;
    expect(g.rows.map((r) => r[1])).toEqual([100, 0.08, 8]); expect(g.fmt![1]).toBe("text"); expect(g.cf).toEqual({ "1,1": "percent" }); expect(readGrid(g)!.cf).toEqual(g.cf);
    expect(await xml(await xlsxFile("t", g), "xl/worksheets/sheet1.xml")).toMatch(/<c r="B3" s="4"><v>0.08/);
  });
  it("a row put in or taken out moves the formulas", () => {
    expect(shiftRows({ "3,1": "SUM(B2:B4)", "3,2": "B4/$B$5" }, 1, 1)).toEqual({ "4,1": "SUM(B2:B5)", "4,2": "B5/$B$6" });
    expect(shiftRows({ "3,1": "SUM(B2:B4)", "3,2": "B4*2", "0,2": "B3" }, 1, -1)).toEqual({ "2,1": "SUM(B2:B3)", "2,2": "B3*2" });
  });
  it("a formula that counts itself is caught", () => { const g = readGrid({ columns: ["a", "b"], rows: [[1, "=B3"], [2, "=B2"], [3, "=A2"]] })!; expect(loops(g, 0, 1)).toBe(true); expect(loops(g, 2, 1)).toBe(false); });
});
describe("the sums", () => {
  const g = (rows: unknown[][], f?: Record<string, string>) => calc({ columns: ["a", "b", "c"], rows: rows as never, f });
  it.each([["1+2*3", 7], ["-2^2", 4], ["(1+2)*3", 9], ["SUM(A2:A4)", 6], ["AVERAGE(A2:A4)", 2], ["MAX(A2:A4)-MIN(A2:A4)", 2], ["IF(A2>0,\"yes\",\"no\")", "yes"], ["ROUND(10/3,2)", 3.33], ["50%*10", 5], ["A2&\"x\"", "1x"], ["STDEV(A2:A4)", 1]])("%s", (f, v) => expect(g([[1, "", ""], [2, "", ""], [3, "", ""]], { "0,1": f }).rows[0][1]).toBe(v));
  it("what can't be worked out is a dash, never a number", () => { for (const f of ["A2/0", "B2", "SUM(", "A2+\"w\""]) expect(g([[1, 0, 0]], { "0,1": f }).rows[0][1], f).toBe("-"); });
  it("nothing that fetches, links or runs is a formula", () => { for (const f of ["WEBSERVICE(\"http://x\")", "HYPERLINK(\"http://x\",1)", "cmd|'/c calc'!A1", "INDIRECT(\"A1\")", "Sheet2!A1"]) expect(formulaOk(f), f).toBe(false); });
  it("money and percents are read and shown", () => { expect(numberIn("$1,240.50")).toBe(1240.5); expect(numberIn("85%")).toBe(0.85); expect(numberIn("a1")).toBeNull(); expect(shown(1240.5, "money")).toBe("$1,240.50"); expect(shown(-3, "money")).toBe("-$3"); expect(shown(0.875, "percent")).toBe("87.5%"); });
});
describe("their own Word file", () => {
  const well = (x: string) => { const st: string[] = []; for (const m of x.matchAll(/<(\/?)([\w:]+)(?:"[^"]*"|[^>"])*?(\/?)>/g)) { if (m[3] || m[0][1] === "?") continue; if (m[1]) { if (st.pop() !== m[2]) return false; } else st.push(m[2]); } return !st.length; };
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
describe("their own Word file", () => {
  const well = (x: string) => { const st: string[] = []; for (const m of x.matchAll(/<(\/?)([\w:]+)(?:"[^"]*"|[^>"])*?(\/?)>/g)) { if (m[3] || m[0][1] === "?") continue; if (m[1]) { if (st.pop() !== m[2]) return false; } else st.push(m[2]); } return !st.length; };
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const file = async (body: string) => { const z = new JSZip(); z.file("word/document.xml", `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`); return z.generateAsync({ type: "nodebuffer" }); };
  const p = (t: string, ppr = "") => `<w:p>${ppr}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`;
  const body = `${p("Two  spaces  here")}<w:p><w:r><w:t>Tab</w:t><w:tab/><w:t>stop</w:t></w:r></w:p><w:tbl><w:tblPr><w:tblStyle w:val="Mine"/></w:tblPr><w:tr>${cell("a")}${cell("b")}</w:tr><w:tr>${cell("")}${cell("")}</w:tr></w:tbl>${p("Last  one")}`;
  const own = async (buf: Buffer) => readDoc({ look: "own", title: "T", blocks: docxBlocks(buf)! })!;
  it("one word changed, everything else to the letter", async () => {
    const buf = await file(body), d = await own(buf), next = changeDoc(d, [{ op: "set", n: d.blocks.length, text: "New one" }])!;
    const out = await xml(await patchDocx(buf, next.blocks) as Buffer, "word/document.xml"), was = await xml(buf, "word/document.xml");
    expect(out.slice(0, out.indexOf("Two  spaces  here"))).toBe(was.slice(0, was.indexOf("Two  spaces  here")));
    expect(out).toContain(body.slice(0, body.indexOf("</w:tbl>") + 8));
    expect(out).toContain("New one");
  });
  it("a long file loses nothing", async () => {
    const buf = await file(Array.from({ length: 2000 }, (_, i) => p(`Line ${i} ${i === 5 ? "x".repeat(15_000) : ""}`)).join("")), d = await own(buf), out = await xml(await patchDocx(buf, changeDoc(d, [{ op: "set", n: 1, text: "First" }])!.blocks) as Buffer, "word/document.xml");
    expect(out).toContain("Line 1999"); expect(out).toContain("x".repeat(15_000)); expect(out).not.toContain("Line 0 ");
  });
  it("the end of a section and half a field stay when their paragraph goes", async () => {
    const buf = await file(`${p("One")}${p("Two", "<w:pPr><w:sectPr><w:cols w:num=\"2\"/></w:sectPr></w:pPr>")}<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:t>Three</w:t></w:r></w:p><w:p><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>Four</w:t></w:r></w:p>`), d = await own(buf);
    const out = await xml(await patchDocx(buf, changeDoc(d, [{ op: "remove", n: 2, to: 3 }])!.blocks) as Buffer, "word/document.xml");
    expect(out).toContain('w:num="2"'); expect(out).toContain('"begin"'); expect(out).not.toMatch(/Two|Three/); expect(out).toContain("Four");
  });
  it("Enter in the middle: each half keeps its bold, its link and its footnote", async () => {
    const buf = await file(`<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:t xml:space="preserve">One </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>bold one.</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:t xml:space="preserve"> Two </w:t></w:r><w:hyperlink w:anchor="x"><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>link here</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t></w:r></w:p>`), d = await own(buf);
    const cut = settle(typeOver(d, "blocks.0.text", "One bold one.\u2029Two link here.")!), out = await xml(await patchDocx(buf, cut.blocks) as Buffer, "word/document.xml"), ps = out.match(/<w:p[ >][\s\S]*?<\/w:p>/g)!;
    expect(ps.map(paraText)).toEqual(["One bold one.", "Two link here."]);
    expect(ps[0]).toMatch(/<w:b\/>[\s\S]*footnoteReference/); expect(ps[1]).toMatch(/<w:jc w:val="both"\/>[\s\S]*<w:hyperlink[\s\S]*link here[\s\S]*<\/w:hyperlink>/); expect(well(out)).toBe(true);
    const in2 = settle(typeOver(d, "blocks.0.text", "One bold one. Two link\u2029here.")!), out2 = await xml(await patchDocx(buf, in2.blocks) as Buffer, "word/document.xml");
    expect(out2.match(/<w:p[ >][\s\S]*?<\/w:p>/g)!.map(paraText)).toEqual(["One bold one. Two link", "here."]); expect(well(out2)).toBe(true);
  });
  it("a line break that was there is no new paragraph", async () => {
    const d = await own(await file(`<w:p><w:r><w:t>Jane</w:t><w:br/><w:t>English</w:t></w:r></w:p>`));
    expect(settle(typeOver(d, "blocks.0.text", "Jane D\nEnglish")!).blocks).toHaveLength(1);
  });
  it("a table: another cell, a row more, a column more, and it is still theirs", async () => {
    const long = "y".repeat(999), row = (...c: string[]) => `<w:tr><w:trPr><w:trHeight w:val="300"/></w:trPr>${c.map((x) => `<w:tc><w:tcPr><w:shd w:fill="EEE"/></w:tcPr>${x.split("|").map((q) => p(q)).join("")}</w:tc>`).join("")}</w:tr>`;
    const buf = await file(`<w:tbl><w:tblPr><w:tblStyle w:val="Mine"/></w:tblPr><w:tblGrid><w:gridCol w:w="100"/><w:gridCol w:w="100"/></w:tblGrid>${row("Item", "Cost")}${row("", "")}${row("Rent", long)}${row("a|b", "7")}</w:tbl>`), d = await own(buf), rows = d.blocks[0].rows!;
    const go = async (r: unknown[][]) => xml(await patchDocx(buf, changeDoc(d, [{ op: "set", n: 1, block: { t: "table", text: "", rows: r } }])!.blocks) as Buffer, "word/document.xml");
    const one = await go(rows.map((r, i) => (i === 3 ? [r[0], "8"] : r)));
    expect(one).toContain(long); expect(one.match(/<w:tr>/g)).toHaveLength(4); expect(one).toContain('xml:space="preserve">a</w:t>'); expect(one).toContain('xml:space="preserve">b</w:t>'); expect(one).toContain("Mine");
    const more = await go([...rows, ["Gas", "9"]]);
    expect(more.match(/<w:trHeight/g)).toHaveLength(5); expect(more).toContain("Gas"); expect(more).toContain(long); expect(well(more)).toBe(true);
    const wide = await go(rows.map((r, i) => [...r, i ? "" : "Note"]));
    expect(wide).toContain("Note"); expect(wide).toContain("Mine"); expect(wide.match(/<w:gridCol /g)).toHaveLength(3); expect(wide.match(/w:fill="EEE"/g)).toHaveLength(12); expect(well(wide)).toBe(true);
  });
  it("merged cells: only what is really there can be typed in", async () => {
    const buf = await file(`<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p("Wide")}</w:tc></w:tr><w:tr>${cell("a")}${cell("b")}</w:tr></w:tbl>`), d = await own(buf), h = docHtml(d, { edit: true });
    expect(d.blocks[0].spans).toEqual([[2], [1, 1]]); expect(h).toContain('colspan="2"'); expect(h).not.toContain('data-p="blocks.0.rows.0.1"'); expect(h).toContain('data-p="blocks.0.rows.1.1"');
  });
  it("moving the end of a section leaves the section where it was", async () => {
    const buf = await file(`${p("A")}${p("B")}${p("C", "<w:pPr><w:sectPr><w:cols w:num=\"2\"/></w:sectPr></w:pPr>")}${p("D")}`), d = await own(buf), out = await xml(await patchDocx(buf, changeDoc(d, [{ op: "move", n: 3, after: 0 }])!.blocks) as Buffer, "word/document.xml");
    expect(out.match(/w:num="2"/g)).toHaveLength(1); expect(out.indexOf('w:num="2"')).toBeGreaterThan(out.indexOf(">B<")); expect(out.indexOf('w:num="2"')).toBeLessThan(out.indexOf(">D<")); expect(out.indexOf(">C<")).toBeLessThan(out.indexOf(">A<"));
  });
  it("words after a link are not part of it, and a star is a star", async () => {
    const buf = await file(`<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r><w:hyperlink w:anchor="x"><w:r><w:t>here</w:t></w:r></w:hyperlink></w:p>${p("a *this* b")}`), d = await own(buf), two = typeOver(typeOver(d, "blocks.0.text", "See here now")!, "blocks.1.text", "a *this* c")!, out = await xml(await patchDocx(buf, two.blocks) as Buffer, "word/document.xml");
    expect(out).toMatch(/<\/w:hyperlink><w:r><w:t xml:space="preserve"> now/); expect(out).toContain("*this*"); expect(well(out)).toBe(true);
  });
  it("tracked changes to the look: a half and a new paragraph copy the look, not its history", async () => {
    const buf = await file(`<w:p><w:pPr><w:jc w:val="center"/><w:pPrChange w:id="1" w:author="a"><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange></w:pPr><w:r><w:rPr><w:b/><w:rPrChange w:id="2" w:author="a"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>One two three.</w:t></w:r></w:p>${p("Next")}`), d = await own(buf);
    const cut = await xml(await patchDocx(buf, settle(typeOver(d, "blocks.0.text", "One two\u2029three.")!).blocks) as Buffer, "word/document.xml"), add = await xml(await patchDocx(buf, changeDoc(d, [{ op: "add", after: 1, blocks: [{ t: "center", text: "New" }] }])!.blocks) as Buffer, "word/document.xml");
    for (const x of [cut, add]) { expect(well(x)).toBe(true); expect(x.match(/pPrChange w:id/g)).toHaveLength(1); }
    expect(cut.match(/<w:jc w:val="center"\/>/g)).toHaveLength(2); expect(wellFormed("<a><b></a>")).toBe(false);
  });
  it("a chart or a picture can't be put in it", async () => { const d = await own(await file(p("One"))); expect(changeDoc(d, [{ op: "add", after: 1, blocks: [{ t: "chart", text: "c", chart: { type: "bar", labels: ["a", "b"], series: [{ name: "n", values: [1, 2] }] } }] }])).toBeNull(); });
});
describe("which one they mean", () => {
  const f = (title: string, kind = "word") => ({ title, kind });
  it("the file: named, else their writing and not the rubric", () => {
    expect(fileMeant([f("Essay draft.docx"), f("Rubric.pdf", "pdf")], "fix the grammar")!.title).toBe("Essay draft.docx");
    expect(fileMeant([f("Rome.docx"), f("Greece.docx")], "shorten the rome one")!.title).toBe("Rome.docx");
    expect(fileMeant([f("assignment_sheet.docx"), f("paper.pdf", "pdf")], "make it better")!.title).toBe("paper.pdf");
    expect(fileMeant([], "x")).toBeNull();
  });
  const n = (title: string, course: string, created: number) => ({ title, course, body: "words", created }), now = new Date(2026, 11, 29, 12), today = now.getTime() - 3600e3, l = [n("Cells", "Biology", today), n("Mitosis", "Biology", 5), n("Rome", "World History", 9)];
  it("my notes: the class they name, the class they're in, today's, or he asks", () => {
    expect(notesFor("turn my biology notes into slides", "", l, [], now)).toMatchObject({ notes: [{ title: "Cells" }, { title: "Mitosis" }] });
    expect(notesFor("make slides from my notes", "World History", l, [], now)).toMatchObject({ notes: [{ title: "Rome" }] });
    expect(notesFor("make slides from my notes from today", "Biology", l, [], now)).toMatchObject({ notes: [{ title: "Cells" }] });
    expect(notesFor("make slides from my rome notes", "", l, [], now)).toMatchObject({ notes: [{ title: "Rome" }] });
    for (const [t, c] of [["make slides from my notes", ""], ["make slides from my chemistry notes", ""]]) expect(notesFor(t, c, l, ["Chemistry 101"], now), t).toHaveProperty("ask");
    expect(notesFor("my notes", "", [], [], now)).toHaveProperty("ask");
  });
});
describe("his change, when they typed meanwhile", () => {
  it("goes on top when what it touches was left alone", () => { expect(untouched(["a", "b"], ["a", "c"], [{ n: 1 }])).toBe(true); expect(untouched(["a", "b"], ["a", "c"], [{ n: 1, to: 2 }])).toBe(false); expect(untouched(["a"], ["a", "b"], [])).toBe(false); });
});
