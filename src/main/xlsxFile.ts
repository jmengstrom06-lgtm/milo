// A table as a real Excel file: formulas that work, money as money, a header that stays put. Written by hand (five small
// files in a zip), so nothing in it can surprise Excel, Numbers or Google Sheets. (tests/xlsxFile.test.ts)
import JSZip from "jszip";
import { colName, shown, type Fmt, type Grid } from "./sheetMath";

const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** A sheet's name: Excel refuses some signs and more than 31 letters. */
export const sheetName = (t: string) => t.replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").replace(/\s+/g, " ").trim().slice(0, 31).trim() || "Sheet1";
const STYLE: Record<Fmt, number> = { text: 0, number: 2, money: 3, percent: 4, date: 0 };
export function sheetXml(g: Grid): string {
  const cell = (r: number, c: number, v: string | number, fmt: Fmt, f?: string, last = false) => {
    const at = `${colName(c)}${r}`, s = STYLE[fmt] + (last ? 4 : 0) + (last && !STYLE[fmt] ? 1 : 0), st = s ? ` s="${s}"` : "";
    if (f !== undefined) return typeof v === "number" ? `<c r="${at}"${st}><f>${x(f)}</f><v>${v}</v></c>` : `<c r="${at}"${st} t="str"><f>${x(f)}</f><v>${x(v)}</v></c>`;
    if (typeof v === "number") return `<c r="${at}"${st}><v>${v}</v></c>`;
    return v === "" ? `<c r="${at}"${st}/>` : `<c r="${at}"${st} t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  };
  const fmt = (j: number): Fmt => g.fmt?.[j] ?? "text";
  // a last row of sums is the total
  const total = g.rows.length > 1 && /^(?:grand |sub)?totals?\b|^sum\b|^average\b|^balance\b/i.test(String(g.rows.at(-1)![0] ?? "")) ? g.rows.length - 1 : -1;
  const rows = g.rows.map((r, i) => `<row r="${i + 2}">${g.columns.map((_, j) => cell(i + 2, j, r[j] ?? "", g.cf?.[`${i},${j}`] ?? fmt(j), g.f?.[`${i},${j}`], i === total)).join("")}</row>`);
  const wide = g.columns.map((c, j) => Math.min(48, Math.max(9, c.length + 3, ...g.rows.slice(0, 300).map((r) => shown(r[j], fmt(j)).length + 2))));
  const last = `${colName(g.columns.length - 1)}${g.rows.length + 1}`;
  return `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>${wide.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData><row r="1">${g.columns.map((c, j) => `<c r="${colName(j)}1" s="1" t="inlineStr"><is><t xml:space="preserve">${x(c)}</t></is></c>`).join("")}</row>${rows.join("")}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}
const STYLES = `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14213D"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F4F9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF14213D"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9">${["", "h", "0", "164", "10"].map((n) => (n === "h" ? '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' : `<xf numFmtId="${n || 0}" fontId="0" fillId="0" borderId="0" xfId="0"${n ? ' applyNumberFormat="1"' : ""}/>`)).join("")}${["0", "0", "164", "10"].map((n) => `<xf numFmtId="${n}" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/>`).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
export async function xlsxFile(title: string, g: Grid): Promise<Buffer> {
  const z = new JSZip();
  z.file("[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  z.file("_rels/.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file("xl/workbook.xml", `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x(sheetName(title))}" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file("xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  z.file("xl/worksheets/sheet1.xml", sheetXml(g));
  z.file("xl/styles.xml", STYLES);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
/** As CSV. A cell that would act as a formula when it is opened is kept as words. */
export function csvFile(g: Grid): Buffer {
  const c = (v: string | number) => { const s = typeof v === "number" ? String(v) : /^[=+@\t]/.test(v) || (v[0] === "-" && !/^-[\d.,]+%?$/.test(v)) ? `'${v}` : v; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return Buffer.from(`\ufeff${[g.columns, ...g.rows].map((r) => r.map(c).join(",")).join("\r\n")}\r\n`, "utf8");
}
