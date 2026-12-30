// What he made, as a real file on the phone: Word, PowerPoint, Excel and CSV with the Mac's own builders, a PDF printed by the phone.
import { disk } from "../mac/disk";
import fs from "../mac/fs";
import { log } from "../mac/blackbox";
import { native } from "../mac/native";
import { sizeOf } from "../../../src/main/deckLayout";
import { readDeck, readDoc } from "../../../src/main/docShape";
import { docxFile } from "../../../src/main/docxFile";
import { pptxFile } from "../../../src/main/pptxFile";
import { readGrid } from "../../../src/main/sheetMath";
import { csvFile, xlsxFile } from "../../../src/main/xlsxFile";
import type { LibItem } from "./api";
import { pageOf } from "./page";

const nameOf = (t: string) => t.replace(/[/\\:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^\.+/, "").trim().slice(0, 80) || "From Milo";
type Out = { ok: true; uri: string; name: string } | { ok: false; text: string };
/** Kept for a moment under its own name, for the share sheet. The ones before go. */
function give(name: string, b: Uint8Array): Out {
  const dir = "/data/tmp/share";
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/${name}`, b);
  return { ok: true, uri: disk.uri(`${dir}/${name}`), name };
}
export async function fileOf(it: LibItem | undefined, as: "pdf" | "docx" | "pptx" | "xlsx" | "csv"): Promise<Out> {
  const no = (text: string): Out => ({ ok: false, text });
  if (!it) return no("That one isn't here any more.");
  const name = nameOf(it.title);
  try {
    if (as === "pdf") {
      const p = native.print;
      if (!p) return no("PDFs are made on the iPhone itself. This is the web page of Aevos.");
      const deck = it.app === "slides" ? readDeck(it.data) : null, size = deck ? sizeOf(deck) : { w: 8.5, h: 11 }, k = Math.min(1, 14.4 / Math.max(size.w, size.h)); // (iOS prints 200 inches at most; a poster is drawn smaller, it is all lines)
      const r = await p.printToFileAsync({ html: pageOf(it, true), width: Math.round(size.w * 72 * k), height: Math.round(size.h * 72 * k), ...(deck ? { margins: { top: 0, right: 0, bottom: 0, left: 0 } } : { margins: { top: 72, right: 72, bottom: 72, left: 72 } }) });
      const f = native.files;
      return f ? give(`${name}.pdf`, new f.File(r.uri).bytesSync()) : { ok: true, uri: r.uri, name: `${name}.pdf` };
    }
    if (as === "docx") {
      const d = it.app === "doc" ? readDoc(it.data) : null;
      return d ? give(`${name}.docx`, await docxFile(d)) : no("Only papers and documents can be a Word file.");
    }
    if (as === "pptx") {
      const d = it.app === "slides" ? readDeck(it.data) : null;
      return d ? give(`${name}.pptx`, await pptxFile(d)) : no("Only slides can be a PowerPoint file.");
    }
    const g = it.app === "sheet" ? readGrid(it.data) : null;
    if (!g) return no("Only spreadsheets can be saved like that.");
    return as === "csv" ? give(`${name}.csv`, csvFile(g)) : give(`${name}.xlsx`, await xlsxFile(it.title, g));
  } catch (e) {
    log("made", "file_failed", { as, error: (e as Error).message });
    return no("I couldn't make that file. Try again, or open it in Aevos on your Mac.");
  }
}
