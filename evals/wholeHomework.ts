// A made-up homework in the shape of the one that failed on Dec 24: a Word file, problems in the order 37, 38, 17, 8.A1 to
// 8.A5, six of them pictures, an extra task in the captions, text boxes that stand in the file twice, and five data files in
// the class beside somebody's answers. Words, numbers and pictures are our own.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/** A zip, as Word writes it. */
export function zip(files: Record<string, string | Buffer>): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const heads: Buffer[] = [], body: Buffer[] = [];
  let at = 0;
  for (const [name, what] of Object.entries(files)) {
    const raw = Buffer.from(what), data = zlib.deflateRawSync(raw), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), sum = crc(raw);
    h.writeUInt32LE(0x04034b50), h.writeUInt16LE(20, 4), h.writeUInt16LE(8, 8), h.writeUInt32LE(sum, 14), h.writeUInt32LE(data.length, 18), h.writeUInt32LE(raw.length, 22), h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50), c.writeUInt16LE(20, 6), c.writeUInt16LE(8, 10), c.writeUInt32LE(sum, 16), c.writeUInt32LE(data.length, 20), c.writeUInt32LE(raw.length, 24), c.writeUInt16LE(n.length, 28), c.writeUInt32LE(at, 42);
    body.push(h, n, data), heads.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(heads), end = Buffer.alloc(22), n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50), end.writeUInt16LE(n, 8), end.writeUInt16LE(n, 10), end.writeUInt32LE(dir.length, 12), end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const p = (text: string, list?: number) => `<w:p>${list === undefined ? "" : `<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list}"/></w:numPr></w:pPr>`}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
export const drawing = (id: string, o: { crop?: string; size?: number; turned?: boolean } = {}) => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${o.size ?? 5000000}" cy="${o.size ?? 2000000}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"><a:extLst/></a:blip>${o.crop ? `<a:srcRect ${o.crop}/>` : "<a:srcRect/>"}</pic:blipFill><pic:spPr><a:xfrm${o.turned ? ' rot="5400000"' : ""}><a:off x="0" y="0"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
/** A text box, as Word writes it: once new, once for old Words. */
export const box = (inside: string) => `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="5000000" cy="900000"/><wps:wsp><wps:txbx><w:txbxContent>${inside}</w:txbxContent></wps:txbx></wps:wsp></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${inside}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
export const NUMBERING = `<w:numbering><w:abstractNum w:abstractNumId="3"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="17"><w:abstractNumId w:val="3"/></w:num><w:num w:numId="18"><w:abstractNumId w:val="3"/></w:num></w:numbering>`;
export const word = (body: string, pictures: Record<string, Buffer> = {}, more: Record<string, string | Buffer> = {}) =>
  zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`,
    "word/numbering.xml": NUMBERING,
    "word/_rels/document.xml.rels": `<Relationships>${Object.keys(pictures).map((id) => `<Relationship Id="${id}" Type="image" Target="media/${id}.png"/>`).join("")}</Relationships>`,
    ...Object.fromEntries(Object.entries(pictures).map(([id, b]) => [`word/media/${id}.png`, b])),
    ...more,
  });

const DIR = path.join(process.cwd(), "evals/fixtures/whole-homework");
export const picture = (n: number) => fs.readFileSync(path.join(DIR, `pic${n}.png`));
export const homeworkDocx = () =>
  word(
    [
      p("CH08 Practice Set"),
      p("TownPlan, #37, page 412, sample of n = 1012, also develop an 80% CI."),
      drawing("rId1"),
      p("BikeShops, #38, page 412. Also develop an 82% CI."),
      drawing("rId2"),
      p("Harbor, #17, page 401, sample of n = 44. Also, develop an 80% CI."),
      drawing("rId3"),
      box(p("8.A1") + p("A researcher takes a random sample of 36 households from a population of 1 million. The mean amount spent on streaming per year is $640 with a sample standard deviation of $150. Determine a 99% interval estimate for the mean amount spent in the population and interpret it. If the interval is too wide to be useful, what could she do to get a narrower one?")),
      box(p("8.A2") + p("Using the data in the Excel file Clinic Staff.xls, find and interpret 95% and 90% confidence intervals for:") + p("Mean years of service", 17) + p("Proportion of employees who have a graduate degree", 17)),
      p("8.A3"),
      drawing("rId4"),
      p("8.A4"),
      drawing("rId5"),
      p("8.A5"),
      drawing("rId6"),
    ].join(""),
    Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`rId${n}`, picture(n)])),
  );

export function sheet(rows: (string | number)[][]): Buffer {
  const words = [...new Set(rows.flat().filter((c): c is string => typeof c === "string"))], col = (i: number) => String.fromCharCode(65 + i);
  return zip({
    "xl/workbook.xml": `<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst>${words.map((w) => `<si><t>${esc(w)}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => (typeof c === "number" ? `<c r="${col(x)}${y + 1}"><v>${c}</v></c>` : `<c r="${col(x)}${y + 1}" t="s"><v>${words.indexOf(c)}</v></c>`)).join("")}</row>`).join("")}</sheetData></worksheet>`,
  });
}
const many = (n: number, x: string) => Array.from({ length: n }, () => x);
const HARBOR = [7, 4, 9, 2, 6, 10, 3, 8, 5, 7, 2, 9, 4, 6, 3, 10, 8, 2, 5, 7, 6, 3, 9, 4, 8, 2, 7, 5, 10, 3, 6, 4, 9, 2, 8, 5, 3, 7, 6, 2, 4, 10, 5, 3];
const COVER = [1890, 1722, 2140, 1655, 1987, 2210, 1540, 1833, 1764, 2025, 1910, 1688, 2302, 1475, 1856, 1799, 2064, 1931, 1620, 1745, 2177, 1882, 1590, 2008];
const YEARS = [3, 12, 25, 8, 17, 30, 1, 22, 9, 14, 28, 5, 19, 11, 26, 7, 16, 2, 24, 13, 29, 6, 20, 10, 27, 4, 18, 15, 23, 21, 12];
export const DATA: Record<string, (string | number)[][]> = {
  TownPlan: [["Resident", "Support?"], ...[...many(417, "Yes"), ...many(498, "No"), ...many(97, "Unsure")].map((v, i) => [i + 1, v])],
  BikeShops: [["ID", "$40,000 or more?"], ...[...many(68, "Yes"), ...many(92, "No")].map((v, i) => [i + 1, v])],
  Harbor: [["Traveler", "Rating"], ...HARBOR.map((v, i) => [i + 1, v])],
  HomeCover: [["Customer", "Annual Premium"], ...COVER.map((v, i) => [i + 1, v])],
  "Clinic Staff": [["Clinic Staff Survey"], ["Employee", "Years of Service", "Graduate Degree?"], ...YEARS.map((v, i) => [i + 1, v, i % 31 < 12 ? "Y" : "N"])],
};
/** What the class holds: also the traps. */
export const CLASS = [...Object.keys(DATA).map((t) => ({ Title: t, Url: `/content/enforced/1-X/${encodeURIComponent(t)}.xlsx` })), { Title: "CH08_HomeworkAnswers", Url: "/content/enforced/1-X/CH08_HomeworkAnswers.docx" }, { Title: "Harbor_Answers", Url: "/content/enforced/1-X/Harbor_Answers.xlsx" }, { Title: "CH08 slides", Url: "/content/enforced/1-X/CH08.pptx" }];

/** The other homework (Dec 25): long lists with groups, two problems with a number and two without. */
const wave = (n: number, mid: number, by: number) => Array.from({ length: n }, (_, i) => Math.round((mid + by * Math.sin(i * 2.4) * (1 + (i % 3) / 4)) * 10) / 10);
const ROASTS = { Dark: wave(18, 412, 38), Light: wave(14, 376, 34) }, BUSES = { North: wave(26, 31, 9), South: wave(22, 33, 8) }, BREAKS = { Yes: wave(200, 5, 1), No: wave(200, 7.6, 2.3) }, SHOPS = { A: wave(80, 47, 9), B: wave(50, 41, 12) };
const long = (g: Record<string, number[]>, names: string[], more?: (g: string, i: number) => string) => [names, ...Object.entries(g).flatMap(([k, xs]) => xs.map((x, i) => [k, x, ...(more ? [more(k, i)] : [])])).map((r, i) => [i + 1, ...r])];
const snack = (g: string, i: number) => (g === "A" ? i % 4 : i % 2) ? "Yes" : "No";
export const DATA2: Record<string, (string | number)[][]> = {
  RoastSales: long(ROASTS, ["Day", "Roast", "Cups"]),
  LateBuses: long(BUSES, ["Bus", "Line", "Minutes_Late"]),
  BreakTime: long(BREAKS, ["Worker", "Successful?", "Hours_Lost"]),
  Shop_Layouts: long(SHOPS, ["ID", "Layout", "Amt", "Snack"], snack),
};
export const CLASS2 = Object.keys(DATA2).map((t) => ({ Title: t, Url: `/content/enforced/1-X/${t}.xlsx` }));
export const groupsDocx = () =>
  word(
    [
      p("CH10 Practice: Two Groups"),
      p("16. [DATA file: RoastSales] Coffee Roasts. A cafe wants to know whether it sells more cups on days with a dark roast special than on days with a light roast special."),
      ...["Formulate the hypotheses to test whether the population mean number of cups is higher on dark roast days.", "What is the point estimate of the difference between the two means?", "Compute the p-value for the hypothesis test.", "At a .05 level of significance, what is your conclusion?"].map((t) => p(t, 17)),
      p("18. [DATA file: LateBuses] Bus Delays. The file holds how many minutes late delayed buses of the North and the South line were."),
      ...["Formulate the hypotheses to test for a difference between the population means of the two lines.", "What is the sample mean number of minutes late for each line?", "At a .05 level of significance, what is the p-value and what is your conclusion?"].map((t) => p(t, 18)),
      p("BreakTime. A consultant recorded the hours lost per week by 200 workers of successful companies and 200 workers of unsuccessful companies. Do these data provide enough evidence to infer that successful companies lose less time than unsuccessful ones?"),
      p("Example Application: use the file Shop_Layouts, a random sample of 130 shoppers in stores with layout A or B, with the amount each one spent (Amt) and whether a snack was bought (Snack)."),
      p("Is there enough evidence that the mean amount spent is more for layout A than for layout B? Develop a conclusion with supporting analysis."),
      p("Is there enough evidence that the proportion of shoppers who buy a snack is greater for layout A than for layout B? Develop a conclusion with supporting analysis."),
    ].join(""),
  );
const avg = (x: number[]) => x.reduce((a, b) => a + b) / x.length;
/** in the order of the page: the numbers each answer must hold */
/** The test statistic of two groups (the same with equal or unequal variances here: both groups have 200 rows). */
const tOf = (a: number[], b: number[]) => { const v = (x: number[]) => x.reduce((s, y) => s + (y - avg(x)) ** 2, 0) / (x.length - 1) / x.length; return (avg(a) - avg(b)) / Math.sqrt(v(a) + v(b)); };
export const KEY2: { numbers: number[]; words?: RegExp }[] = [
  { numbers: [], words: /[<>≤≥]|greater|higher/ },
  { numbers: [avg(ROASTS.Dark) - avg(ROASTS.Light)] },
  { numbers: [], words: /\d/ },
  { numbers: [], words: /reject|evidence|support/i },
  { numbers: [], words: /[=≠]|differ/ },
  { numbers: [avg(BUSES.North), avg(BUSES.South)] },
  { numbers: [], words: /reject|evidence/i },
  // (the problem asks for the conclusion: the difference and t prove he used the file by group; writing out both means is not asked)
  { numbers: [avg(BREAKS.No) - avg(BREAKS.Yes), tOf(BREAKS.No, BREAKS.Yes)], words: /evidence|reject|less/i },
  { numbers: [], words: /evidence|reject/i },
  { numbers: [], words: /evidence|reject/i },
];

const z = (c: number) => ({ 0.95: 1.959963985, 0.9: 1.644853627, 0.8: 1.281551566, 0.82: 1.340755034 })[c]!;
const share = (k: number, n: number, c: number) => { const q = k / n, m = z(c) * Math.sqrt((q * (1 - q)) / n); return [q - m, q + m]; };
const stat = (x: number[]) => { const m = x.reduce((a, b) => a + b) / x.length; return { n: x.length, m, s: Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)) }; };
const mean = (x: { n: number; m: number; s: number }, t: number) => { const e = (t * x.s) / Math.sqrt(x.n); return [x.m - e, x.m + e]; };
/** Every question, in order: how its name begins, and the numbers its answer must hold. */
export const KEY: { name: RegExp; numbers: number[]; words?: RegExp }[] = [
  { name: /^37a$/, numbers: [417 / 1012] },
  { name: /^37b$/, numbers: [z(0.95) * Math.sqrt(((417 / 1012) * (595 / 1012)) / 1012)] },
  { name: /^37c$/, numbers: share(417, 1012, 0.95) },
  { name: /^37d$/, numbers: share(498, 1012, 0.95) },
  { name: /^37e$/, numbers: [], words: /\(?\bc\b\)?|support/i },
  { name: /^37 80%/, numbers: share(417, 1012, 0.8) },
  { name: /^38a$/, numbers: [0.575] },
  { name: /^38b$/, numbers: share(92, 160, 0.95) },
  { name: /^38c$/, numbers: [587] },
  { name: /^38 82%/, numbers: share(92, 160, 0.82) },
  { name: /^17( 95%.*)?$/, numbers: mean(stat(HARBOR), 2.016692199) },
  { name: /^17 80%/, numbers: mean(stat(HARBOR), 1.301552) },
  { name: /^8\.A1( 99%.*)?$/, numbers: mean({ n: 36, m: 640, s: 150 }, 2.723805592) },
  { name: /^8\.A2a 95%/, numbers: mean(stat(YEARS), 2.042272456) },
  { name: /^8\.A2a 90%/, numbers: mean(stat(YEARS), 1.697260887) },
  { name: /^8\.A2b 95%/, numbers: share(12, 31, 0.95) },
  { name: /^8\.A2b 90%/, numbers: share(12, 31, 0.9) },
  { name: /^8\.A3a$/, numbers: [stat(COVER).m] },
  { name: /^8\.A3b$/, numbers: mean(stat(COVER), 2.06865761) },
  { name: /^8\.A4( 90%.*)?$/, numbers: share(224, 350, 0.9) },
  { name: /^8\.A5( 95%.*)?$/, numbers: share(65, 500, 0.95) },
];
/** Are these numbers in the text? A share may stand as a percentage; rounded is fine (to 1 in 150, or half of the last digit). */
export function holds(text: string, want: number[]): boolean {
  const got = [...text.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/\d+(?:\.(\d+))?/g)].map((m) => ({ v: Number(m[0]), half: 0.51 * 10 ** -(m[1]?.length ?? 0) }));
  return want.every((w) => got.some(({ v, half }) => [w, ...(w < 1 ? [100 * w] : [])].some((x) => Math.abs(v - x) <= Math.max(half, 0.0005 * x) && half <= Math.max(0.011 * x, 0.51))));
}
