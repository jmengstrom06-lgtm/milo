// The health check of a student's own work (Dec 29 2026): each of these was found by hand, and fails without its fix.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dir: "", on: {} as Record<string, (...a: any[]) => any>, stream: null as any, claude: null as any, tool: null as any, note: null as any }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-health-work-"));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, getAppPath: () => h.dir, isPackaged: false }, ipcMain: { handle: (n: string, f: any) => void (h.on[n] = f), on: () => {} }, shell: {}, clipboard: {}, nativeImage: {}, BrowserWindow: class {}, dialog: {}, safeStorage: { isEncryptionAvailable: () => false }, powerSaveBlocker: { start: () => 1, stop: () => {}, isStarted: () => true } }));
vi.mock("../src/main/toolStream", async (real) => ({ ...(await real<object>()), streamTool: (...a: any[]) => h.stream(...a) }));
vi.mock("../src/main/brain", async (real) => ({ ...(await real<object>()), callClaude: (...a: any[]) => h.claude(...a), callTool: (...a: any[]) => h.tool(...a) }));
vi.mock("../src/main/kitipc", async (real) => { const r = await real<any>(); return { ...r, addNote: (n: any) => (h.note ? h.note(n) : r.addNote(n)) }; });
vi.mock("../src/main/whisper", async (real) => ({ ...(await real<object>()), hearChunk: async () => "the mitochondria makes energy for the cell and ".repeat(10) }));

import { webCites } from "../src/main/citeCheck";
import { chatFiles } from "../src/main/chatFiles";
import { changeDeck, changeDoc, docFromWords, noDash, readDeck, readDoc } from "../src/main/docShape";
import { SAYS } from "../src/main/friends";
import { registerFriends, stopMaking } from "../src/main/friendsIpc";
import { limitText } from "../src/main/gateway";
import * as lib from "../src/main/library";
import * as lecture from "../src/main/lecture";
import { realReset, resetsAt } from "../src/main/limitWords";
import { changeThing, makeThing } from "../src/main/maker";
import { moved, sheetIn } from "../src/main/sheetFile";
import { TOO_LONG } from "../src/main/toolStream";
import { xlsxFile } from "../src/main/xlsxFile";
import { namedIn } from "../src/renderer/makeAsk";

const said = (data: unknown) => async () => ({ ok: true, data });
beforeEach(() => { h.note = null; h.stream = said({}); h.tool = async () => ({ ok: false, text: "no" }); h.claude = async () => ({ ok: false, text: "no" }); });

/** A function of App.tsx or HomeApp.tsx, run with stand-ins for what is around it. */
function lift(file: string, from: string, to: string, name: string, around: Record<string, unknown>): any {
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer", file), "utf8"), a = src.indexOf(from), b = src.indexOf(to, a);
  expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
  const js = ts.transpileModule(src.slice(a, b), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(around), `${js}\nreturn ${name};`)(...Object.values(around));
}

describe("1. make slides from it", () => {
  it("finds the paper by its title, whatever its quotes became", () => {
    const l = [{ id: "a", title: "Sleep" }, { id: "b", title: "Sleep and “Memory”: It’s Real" }];
    expect(namedIn("Make slides from “Sleep”", l)?.id).toBe("a");
    expect(namedIn('Make slides from "Sleep and "Memory": It\'s Real" (for Bio)', l)?.id).toBe("b");
    expect(namedIn("make slides about Sleep", l)).toBeUndefined();
  });
  it("makes them from that paper, and not from other files of the chat", async () => {
    const jobs: any[] = [], { fileAsk } = await import("../src/renderer/makeAsk"), line = "Make slides from “Why Sleep Matters”", c = { id: "c", files: [{ id: "f" }], filesAt: 5, messages: [] };
    const makeFile = lift("App.tsx", "  const makeFile = async (", "  const sameThing = async", "makeFile", { fileAsked: () => {}, chatNow: () => c, madeAt: () => 0, tell: () => {}, whatFor: () => "", namedIn, MY_NOTES: /\bmy notes\b/, madeIn: () => null, lastReply: { current: "" }, sameThing: () => { throw new Error("not this one"); }, runFile: (_l: string, _s: boolean, j: unknown) => jobs.push(j), window: { milo: { lib: { list: async () => [{ id: "d1", app: "doc", title: "Why Sleep Matters" }] } } } });
    await makeFile(fileAsk(line), false, line);
    expect(jobs[0]).toMatchObject({ do: "file_make", what: "slides", from: "d1", ids: [] });
  });
});

describe("2. taken out and put in at the same place", () => {
  const doc = readDoc({ look: "plain", title: "T", blocks: [1, 2, 3].map((i) => ({ t: "p", text: `p${i}` })) })!, deck = readDeck({ title: "D", slides: ["A", "B", "C"].map((title) => ({ kind: "section", title })) })!;
  it("a paragraph, in both orders", () => {
    const rm = { op: "remove", n: 2 }, add = { op: "add", after: 2, blocks: [{ t: "p", text: "x" }, { t: "p", text: "y" }] };
    for (const ops of [[rm, add], [add, rm]]) expect(changeDoc(doc, ops)!.blocks.map((b) => b.text)).toEqual(["p1", "x", "y", "p3"]);
  });
  it("a slide split in two, in both orders", () => {
    const rm = { op: "remove", n: 2 }, one = { op: "add", after: 2, slide: { kind: "section", title: "B1" } }, two = { op: "add", after: 2, slide: { kind: "section", title: "B2" } };
    for (const ops of [[rm, one, two], [one, two, rm]]) expect(changeDeck(deck, ops)!.slides.map((s) => s.title)).toEqual(["A", "B1", "B2", "C"]);
    expect(changeDeck(deck, [{ op: "remove", n: 1, to: 3 }])).toBeNull();
  });
  it("what had no place to go is said", async () => {
    h.stream = said({ ops: [{ op: "set", n: 1, text: "new" }, { op: "add", after: 9, blocks: [{ t: "p", text: "lost" }] }], say: "Done." });
    const r: any = await changeThing("doc", doc, "x", ctx());
    expect(r.say).toMatch(/^Done\. One change had no place to go/);
  });
});
const ctx = (o = {}) => ({ name: "Sam Lee", school: "", facts: "", course: "", files: [], talk: [], signal: new AbortController().signal, step: () => {}, ...o });

it("3. a range of dates or numbers stays one; a dash between words is a comma", () => {
  for (const [a, b] of [["Aug 2023 – May 2024", "Aug 2023 - May 2024"], ["June 2024 — Present", "June 2024 - Present"], ["9 – 4 = 5", "9 - 4 = 5"], ["June – August", "June - August"], ["x – y", "x - y"], ["9 AM – 5 PM", "9 AM - 5 PM"], ["$10 – $20", "$10 - $20"], ["a — b", "a, b"], ["He won — again", "He won, again"], ["Rome – the city – fell", "Rome, the city, fell"]]) expect(noDash(a)).toBe(b);
});

// ---------- spreadsheets ----------
async function book(rows: string, o: { more?: string; styles?: string } = {}): Promise<Buffer> {
  const z = new JSZip();
  z.file("xl/workbook.xml", `<workbook><sheets><sheet name="Budget" sheetId="1" r:id="r1"/>${o.more ? '<sheet name="Other" sheetId="2" r:id="r2"/>' : ""}</sheets></workbook>`);
  z.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>');
  z.file("xl/styles.xml", '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>');
  z.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  if (o.more) z.file("xl/worksheets/sheet2.xml", `<worksheet><sheetData>${o.more}</sheetData></worksheet>`);
  return z.generateAsync({ type: "nodebuffer" });
}
const t = (at: string, v: string) => `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`;
const BUDGET = `<row r="1">${t("A1", "Item")}${t("B1", "Cost")}${t("C1", "With tax")}${t("D1", "Due")}</row><row r="2">${t("A2", "Rent")}<c r="B2" s="1"><v>900</v></c><c r="C2" s="1"><f t="shared" ref="C2:C3" si="0">B2*1.1</f><v>990</v></c><c r="D2" s="2"><v>46385</v></c></row><row r="3">${t("A3", "Food")}<c r="B3" s="1"><v>200</v></c><c r="C3" s="1"><f t="shared" si="0"/><v>220</v></c></row><row r="5">${t("A5", "Total")}<c r="B5" s="1"><f>SUM(B2:B4)</f><v>1100</v></c><c r="C5"><f>VLOOKUP(1,Z1:Z9,1)</f><v>7</v></c></row>`;
describe("4. a spreadsheet they added is a spreadsheet", () => {
  it("values, money, dates and formulas come in, filled down ones too; the rest is said", async () => {
    const s = sheetIn(await book(BUDGET, { more: `<row r="1">${t("A1", "x")}</row>` }))!;
    expect(s.grid.columns).toEqual(["Item", "Cost", "With tax", "Due"]);
    expect(s.grid.rows).toEqual([["Rent", 900, 990, "12/29/2026"], ["Food", 200, 220, ""], ["", "", "", ""], ["Total", 1100, 7, ""]]);
    expect(s.grid.f).toEqual({ "0,2": "B2*1.1", "1,2": "B3*1.1", "3,1": "SUM(B2:B4)" });
    expect(s.grid.fmt![1]).toBe("money");
    expect(s.said).toBe("Your file has 2 sheets, and this is “Budget”. 1 formula came in as the plain number it showed.");
  });
  it("what he makes himself comes back the same", async () => {
    const g = sheetIn(await book(BUDGET))!.grid, back = sheetIn(await xlsxFile("B", g))!;
    expect([back.grid.rows, back.grid.f, back.said]).toEqual([g.rows, g.f, ""]);
  });
  it("a formula with another answer here keeps the number it had", async () => {
    const s = sheetIn(await book(`<row r="1">${t("A1", "a")}</row><row r="2"><c r="A2"><v>5</v></c></row><row r="3"><c r="A3"><f>A2*2</f><v>99</v></c></row><row r="4"><c r="A4"><f>A3+1</f><v>100</v></c></row>`))!;
    expect(s.grid.rows).toEqual([[5], [99], [100]]);
    expect(s.grid.f).toEqual({ "2,0": "A3+1" });
  });
  it("a filled formula moves, and what is fixed stays", () => { expect(moved('B2*$C$1+SUM(A$2:A3)&"B2"', 2, 1)).toBe('C4*$C$1+SUM(B$2:B5)&"B2"'); expect(moved("A1+1", -1, 0)).toBe(""); });
  it("a CSV: nothing is cut below 1,000 rows and 40 columns, and past it that is said", () => {
    const csv = (r: number, c: number) => Buffer.from([Array.from({ length: c }, (_, j) => `C${j}`), ...Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => (j ? i * j : `row ${i}`)))].map((x) => x.join(",")).join("\n"));
    const s = sheetIn(csv(400, 16))!;
    expect([s.grid.rows.length, s.grid.rows[0].length, s.grid.rows[399][15], s.said]).toEqual([400, 16, 5985, ""]);
    expect(sheetIn(csv(3000, 45))!.said).toBe("It has 3,000 rows, and I brought in the first 1,000. It has 45 columns, and I brought in the first 40.");
    expect(sheetIn(Buffer.from('zip,cost,part\n07102,"$1,200",85%\n=1+1,5,x'))!.grid.rows).toEqual([["07102", 1200, 0.85], ["1+1", 5, "x"]]);
  });
  it("a table too big for a document says what it left out", () => {
    const cut: string[] = [], row = `| ${Array(14).fill("x").join(" | ")} |`;
    docFromWords("T", Array(300).fill(row).join("\n"), {}, (x) => cut.push(x));
    expect(cut).toEqual(["a table has 300 rows, and I kept the first 200", "a table has 14 columns, and I kept the first 12"]);
  });
  describe("in the chat", () => {
    const go = (a: object) => h.on["milo:friends"]({}, a), put = async (kind: string, title: string, bytes?: Buffer) => (await go({ do: "file_put", title, kind, parts: [{ label: "", text: "| a |\n| 1 |" }], pics: [], bytes: bytes && new Uint8Array(bytes) })).id;
    beforeEach(() => { registerFriends(() => true, { about: () => ({ strong: [], weak: [] }), classes: () => [], name: () => "Sam", self: () => ({ name: "Sam Lee", school: "", facts: "" }), step: () => {}, held: () => "", addToClass: async () => ({ ok: false, why: "" }) }); });
    it("is changed as a spreadsheet, a new one, with its formulas in front of him", async () => {
      let saw = "";
      h.stream = async (b: any) => { saw = JSON.stringify(b.messages); return { ok: true, data: { title: "Budget", columns: ["Item", "Cost"], formats: ["text", "money"], rows: [["Rent", 900], ["Food", 200], ["Books", 50], ["Total", "=SUM(B2:B4)"]], say: "I added books." } }; };
      const r = await go({ do: "file_change", ids: [await put("sheet", "budget", await book(BUDGET))], text: "add books to my spreadsheet" });
      expect(r).toMatchObject({ ok: true, made: { app: "sheet" } });
      expect(saw).toContain("=SUM(B2:B4)");
      expect(r.say).toBe("I added books. It has 2 columns now. It had 4. This is a new copy. 1 formula came in as the plain number it showed. Your own file hasn't changed.");
      expect((lib.listItems({ app: "sheet" }).find((i) => i.id === r.made.id)!.data as any).rows[3]).toEqual(["Total", 1150]);
    });
    it("too big for him to change: it opens whole, and he says so without asking the AI", async () => {
      h.stream = async () => { throw new Error("never asked"); };
      const r = await go({ do: "file_change", ids: [await put("sheet", "big", Buffer.from(`a,b,c\n${"some words here,1234,5678\n".repeat(900)}`))], text: "add a total row" });
      expect(r.say).toMatch(/too big for me to change by myself \(900 rows\)/);
      expect((lib.listItems({ app: "sheet" }).find((i) => i.id === r.made.id)!.data as any).rows).toHaveLength(900);
    });
    it("a PowerPoint: said plainly, nothing made", async () => {
      const r = await go({ do: "file_change", ids: [await put("slides", "Talk")], text: "make my slides shorter" });
      expect(r).toMatchObject({ ok: false, text: expect.stringMatching(/can't change a PowerPoint file itself yet.*make slides from this file/) });
    });
    it("a question about a file gets all of his thinking: it may be a problem to solve", async () => {
      let sent: any;
      h.claude = async (b: unknown) => ((sent = b), { ok: true, data: [{ type: "text", text: "x = 4" }] });
      expect(await go({ do: "file_ask", ids: [await put("pdf", "Problems")], text: "do number 4" })).toMatchObject({ ok: true });
      expect(sent.max_tokens).toBe(6000);
      expect(sent.effort).toBeUndefined();
    });
    it("5. Stop ends a question about a file", async () => {
      h.claude = (_b: unknown, s: AbortSignal) => new Promise((ok) => s.addEventListener("abort", () => ok({ ok: false, text: "stopped" })));
      const asked = go({ do: "file_ask", ids: [await put("pdf", "Reading")], text: "what is this" });
      await new Promise((r) => setTimeout(r, 20));
      stopMaking();
      expect(await asked).toMatchObject({ ok: false, stopped: true });
    });
  });
  it("the file is kept with the chat, and goes with it", () => {
    const f = chatFiles(() => path.join(h.dir, "cf")), id = f.put({ title: "b", kind: "sheet", parts: [{ label: "", text: "x" }], pics: [], raw: Buffer.from("a,b") })!;
    expect(f.raw(id, "sheet")!.toString()).toBe("a,b");
    f.drop([id]);
    expect(f.raw(id, "sheet")).toBeNull();
  });
});

it("5. the button on Home stops everything, straight, not with a word a lock-in or a waiting email would take", () => {
  const did: string[] = [], filesOn = { current: new Set([1]) };
  const stop = (base: boolean) => lift("home/HomeApp.tsx", "  const stopAll = () => {", "  const openVoice = ", "stopAll", { base, filesOn, finishSteps: (s: string) => did.push(s), M: { jobStop: async () => did.push("job"), home: { action: (x: { kind: string }) => did.push(`does ${x.kind}`) }, stopResearch: () => did.push("old"), stopTask: () => {}, paperStop: async () => {} } })();
  stop(true);
  expect(did).toEqual(["Stopped", "job", "does stop"]);
  expect(filesOn.current.size).toBe(0);
  did.length = 0;
  stop(false);
  expect(did).toContain("old");
});

// ---------- papers ----------
const S = (title: string, author: string, date = "2021", site = "") => ({ title, author, date, site, url: `https://x.edu/${title.replace(/\W/g, "")}`, notes: "n" });
describe("6. only what the paper uses is on its list", () => {
  const web = [S("Climate Change Impacts on Corn Yields", "", "2022", "www.epa.gov"), S("How to Sleep Better in College", "", "2023", "sleepfoundation.org"), S("Unused thing", "Garcia, Ana", "2020", "x.edu")];
  it("cited by a short title, or by an office's whole name: it stays on the list", () => {
    expect(webCites(["Yields fell (“Climate Change”). Rest helps, says “How to Sleep.”"], web, "MLA").cited).toEqual([true, true, false]);
    expect(webCites(['Yields fell ("Climate Change," 2022).'], web, "APA").cited).toEqual([true, false, false]);
    expect(webCites(["Yields fell (Environmental Protection Agency, 2022). The National Sleep Foundation (2023) agrees."], web, "APA").cited).toEqual([true, true, false]);
  });
  it("a citation that fits none of them: nothing is taken off", () => {
    expect(webCites(["Debt rose (Federal Reserve Bank of New York, 2024). Yields fell (EPA, 2022)."], web, "APA").cited).toEqual([true, true, true]);
    expect(webCites(["It is so (“A Page Nobody Listed”)."], web, "MLA").cited).toEqual([true, true, true]);
  });
  it("ordinary brackets and quotes don't keep what isn't used", () => {
    expect(webCites(["The EPA said “it is bad” (and it was). In Fort Worth (Texas) corn fell (Garcia and Lopez 4)."], [...web.slice(0, 2), S("Other", "Young, Bo")], "MLA").cited).toEqual([true, false, false]);
  });
  it("each style, people, offices and their letters", () => {
    const l = [S("Sleep and grades", "Walker, Matthew"), S("Naps", "Centers for Disease Control and Prevention", "2020"), S("Unused thing", "Garcia, Ana"), S("Night owls everywhere", "", "", "Harvard Health")];
    expect(webCites(["Sleep helps (Walker, 2021). The CDC (2020) agrees. So does Harvard Health (2019). Not so (Jones, 2018)."], l, "APA")).toMatchObject({ cited: [true, true, false, true], unknown: [{ raw: "(Jones, 2018)" }] });
    expect(webCites(["Sleep helps (Walker 12). Others disagree (Jones 4)."], l, "MLA")).toMatchObject({ cited: [true, false, false, false], unknown: [{ raw: "(Jones 4)" }] });
  });
  const LONG = "word ".repeat(40);
  const paper = (section: (n: number) => string | null) => {
    let k = 0;
    h.tool = async () => ({ ok: true, data: { title: "Sleep", thesis: "t", searches: [], sections: [1, 2, 3, 4].map((i) => ({ heading: `Part ${i}`, goal: "g", words: 300 })) } });
    vi.stubGlobal("fetch", async () => ({ status: 200 }));
    h.claude = async (b: any) => {
      if (b.tools) return { ok: true, data: [{ type: "tool_use", name: "paper_sources", input: { sources: [S("Sleep and grades", "Walker, Matthew"), S("Unused thing", "Garcia, Ana"), S("Also unused", "Okafor, Ben")] } }] };
      const x = section(Number(/write section (\d)/.exec(b.messages[0].content)![1]));
      return x === null ? { ok: false, text: `down ${++k}` } : { ok: true, data: [{ type: "text", text: x }] };
    };
    return makeThing({ what: "doc", kind: "essay", text: "write a 1200 word essay about sleep and memory" }, ctx()).finally(() => vi.unstubAllGlobals()) as Promise<any>;
  };
  it("one source used, one made up: one on the list, one in yellow", async () => {
    const r = await paper((n) => (n === 2 ? `${LONG} (Walker 3). ${LONG} (Jones 4).` : LONG));
    expect(r.made.data.cites.map((c: any) => c.author)).toEqual(["Walker, Matthew"]);
    expect(r.made.data.blocks.some((b: any) => /\(Jones 4\) \[CHECK: /.test(b.text))).toBe(true);
    expect(r.say).toMatch(/with 1 real source\./);
  });
  it("9. a part that won't come leaves a yellow spot, and the rest is kept", async () => {
    const r = await paper((n) => (n === 3 ? null : `${LONG} ${n}`));
    expect(r.ok).toBe(true);
    expect(r.made.data.blocks.map((b: any) => b.text).filter((x: string) => /^\[MILO DIDN'T WRITE/.test(x))).toEqual(["[MILO DIDN'T WRITE: Part 3]"]);
    expect(r.made.data.blocks.filter((b: any) => /word/.test(b.text))).toHaveLength(3);
    expect(r.say).toMatch(/couldn't write one part: it's marked in yellow/);
  });
  it("9. nothing at all came: no empty paper", async () => expect(await paper(() => null)).toMatchObject({ ok: false }));
});

describe("7. what isn't on the disk isn't said to be saved", () => {
  it("the library says no, and keeps what was there", () => {
    const a = lib.saveItem({ app: "doc", title: "One", data: { v: 1 } })!, tmp = path.join(h.dir, "library.json.tmp");
    fs.mkdirSync(tmp);
    try {
      expect(lib.saveItem({ id: a.id, app: "doc", title: "One", data: { v: 2 } })).toBeNull();
      expect(lib.saveItem({ app: "doc", title: "Two", data: {} })).toBeNull();
    } finally { fs.rmdirSync(tmp); }
    expect(lib.listItems().find((i) => i.id === a.id)!.data).toEqual({ v: 1 });
    expect(lib.listItems().some((i) => i.title === "Two")).toBe(false);
  });
  it("a lecture whose notes couldn't be saved keeps its recording; 10. it is tried again while Milo is open", async () => {
    const id = "lec-test", dir = path.join(h.dir, "lectures", id), wav = path.join(dir, "chunk-000.wav"), meta = () => JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ id, course: "Bio", classId: null, startedAt: 1, endedAt: 60e3, chunks: 1 }));
    fs.writeFileSync(wav, "x");
    h.tool = async () => ({ ok: true, data: { title: "Cells", summary: "s", flashcards: [] } });
    h.note = () => null;
    vi.useFakeTimers();
    try {
      expect(await lecture.finishLecture(id)).toMatchObject({ ok: false, text: expect.stringMatching(/couldn't save them.*kept the recording/) });
      expect([fs.existsSync(wav), meta().done]).toEqual([true, undefined]);
      let notes = 0;
      h.note = () => (notes++, { id: "n1" });
      await vi.advanceTimersByTimeAsync(10 * 60e3 + 1000);
      expect([notes, meta().done, meta().noteId, fs.existsSync(wav)]).toEqual([1, true, "n1", false]);
      await vi.advanceTimersByTimeAsync(5 * 3600e3);
      expect(notes).toBe(1);
    } finally { vi.useRealTimers(); }
  });
});

it("8. a full library lets an old drawing go, never a paper", () => {
  const paper = lib.saveItem({ app: "doc", title: "Term paper", data: {} })!, first = lib.saveItem({ app: "sketch", title: "first", data: {} })!;
  while (lib.listItems().length < 600) lib.saveItem({ app: "sketch", title: "s", data: {} });
  lib.saveItem({ app: "sketch", title: "one more", data: {} });
  const ids = lib.listItems().map((i) => i.id);
  expect([ids.length, ids.includes(paper.id), ids.includes(first.id)]).toEqual([600, true, false]);
});

describe("11. the hour the limit starts over", () => {
  it("is the server's midnight on their clock, summer and winter", () => {
    expect(resetsAt(new Date("2026-12-29T18:00:00Z"), "America/Chicago")).toBe("6 PM");
    expect(resetsAt(new Date("2026-07-01T18:00:00Z"), "America/Chicago")).toBe("7 PM");
    expect(resetsAt(new Date("2026-07-01T18:00:00Z"), "Asia/Kolkata")).toBe("5:30 AM");
  });
  it("is what he says, also when the server's words say midnight", async () => {
    expect(realReset("It resets at midnight.")).toBe(`It resets at ${resetsAt()}.`);
    expect(await limitText(new Response(JSON.stringify({ error: "limit", text: "You've hit today's limit. It resets at midnight." }), { status: 429 }))).toBe(`You've hit today's limit. It resets at ${resetsAt()}.`);
    expect(SAYS.milo_limit).toContain(resetsAt());
  });
});

describe("12. more than he can change in one go", () => {
  const doc = readDoc({ look: "plain", title: "T", blocks: [{ t: "p", text: "p1" }] })!;
  it("is asked once, and the length is the reason", async () => {
    let twice = false;
    h.stream = async () => ({ ok: false, text: TOO_LONG });
    h.tool = async () => ((twice = true), { ok: false, text: "" });
    expect(await changeThing("doc", doc, "fix the grammar", ctx())).toMatchObject({ ok: false, text: expect.stringMatching(/too much to change in one go/) });
    expect(twice).toBe(false);
  });
  it("the real stream knows the difference", async () => {
    const { streamTool } = await vi.importActual<typeof import("../src/main/toolStream")>("../src/main/toolStream");
    const sse = (why: string) => [{ type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "t" } }, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"a": [1,' } }, { type: "message_delta", delta: { stop_reason: why } }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    for (const [why, text] of [["max_tokens", TOO_LONG], ["end_turn", "the answer came back cut off"]]) {
      vi.stubGlobal("fetch", async () => new Response(sse(why)));
      expect(await streamTool({ messages: [] }, "t", () => {})).toEqual({ ok: false, text });
    }
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });
  it("a file he only read part of: said", async () => {
    const long = readDoc({ look: "plain", title: "T", blocks: Array.from({ length: 40 }, () => ({ t: "p", text: "many words ".repeat(900) })) })!;
    h.stream = said({ ops: [{ op: "set", n: 1, text: "new" }], say: "Fixed." });
    expect(((await changeThing("doc", long, "x", ctx())) as any).say).toMatch(/^Fixed\. It's very long, so I only read the first \d\d% of it\.$/);
  });
});

it("13. the kind of file they asked for is saved, and its name is said", async () => {
  const sent: any[] = [], lines: string[] = [];
  const run = (app: string, as: string) => lift("App.tsx", "  const runFile = async (", "  const MY_NOTES = ", "runFile", {
    fileSeq: { current: 1e6 }, chatNow: () => null, fileRuns: { current: new Map() }, progress: { current: { answered: () => {} } }, setChatOpen: () => {}, setMood: () => {}, lastFeature: {}, atAevos: () => true, say: async () => {}, classHere: () => null, nameOf: () => "", localStorage: { getItem: () => "" }, talkOf: () => [], tell: (l: string) => lines.push(l), setMessages: () => {}, lastReply: {}, lastMade: {}, bb: () => {}, homeOpen: { current: true },
    window: { milo: { home: { echo: () => {} }, convo: { note: () => {} }, friends: async (a: any) => (sent.push(a), a.do === "file_save" ? { ok: true, name: `X.${a.as}`, text: "Saved to your Downloads." } : { ok: true, say: "Made it.", made: { id: "m", app, title: "X" } }) } },
  })("make it", false, { do: "file_make", as });
  await run("doc", "docx");
  expect(sent.at(-1)).toMatchObject({ do: "file_save", id: "m", as: "docx" });
  expect(lines.at(-1)).toBe("Made it. X.docx: Saved to your Downloads.");
  await run("doc", "pdf");
  expect(lines.at(-1)).toContain("X.pdf");
  sent.length = 0;
  await run("doc", "pptx"); // (it can't be one)
  await run("doc", "");
  expect(sent.some((a) => a.do === "file_save")).toBe(false);
});
