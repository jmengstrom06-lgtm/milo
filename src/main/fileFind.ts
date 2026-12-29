// Search: the words inside the files Milo keeps on this Mac (class files he has read, and files added to a chat). Only looked
// through here; nothing leaves the Mac. Pure (tests/finder.test.ts).
import type { Piece } from "./materialIndex";

export type FileHit = { key: string; title: string; /** "Slide 12", "page 3", or "" */ where: string; classId: string | null; before: string; hit: string; after: string; /** where it opens: the school's page, or the chat that uses it */ url?: string; chatFile?: string };
type Src = { key: string; title: string; classId: string | null; url?: string; chatFile?: string; parts: { where: string; text: string }[] };

/** The words around the first place a text has what they typed, or null when a word of it is missing. */
export function around(text: string, q: string, before = 34, after = 90): { before: string; hit: string; after: string } | null {
  const flat = text.replace(/\s+/g, " ").trim(), low = flat.toLowerCase();
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const at = (w: string) => {
    for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) if (!i || !/[\p{L}\p{N}]/u.test(low[i - 1])) return i; // (the start of a word)
    return -1;
  };
  const all = words.map((w) => ({ w, i: at(w) }));
  if (!all.length || all.some((x) => x.i < 0)) return null;
  const whole = low.indexOf(words.join(" ")), first = whole >= 0 ? { w: words.join(" "), i: whole } : all.sort((a, b) => a.i - b.i)[0];
  const from = Math.max(0, first.i - before), start = from ? flat.indexOf(" ", from) + 1 || from : 0, cut = Math.min(start, first.i), end = first.i + first.w.length;
  return { before: `${cut ? "…" : ""}${flat.slice(cut, first.i)}`, hit: flat.slice(first.i, end), after: flat.slice(end, end + after) + (flat.length > end + after ? "…" : "") };
}
export const whereOf = (w: Piece["where"]) => (w.kind === "part" ? "" : `${w.kind === "slide" ? "Slide" : "Page"} ${w.n}`);
/** The files that have every word, in one part of them or in their name. The name first. One row for each file. */
export function findFiles(files: Src[], q: string, most = 12): FileHit[] {
  const named: FileHit[] = [], inside: FileHit[] = [];
  for (const f of files) {
    const base = { key: f.key, title: f.title, classId: f.classId, ...(f.url ? { url: f.url } : {}), ...(f.chatFile ? { chatFile: f.chatFile } : {}) };
    let got: FileHit | null = null;
    for (const p of f.parts) {
      const a = around(p.text, q);
      if (a) {
        got = { ...base, where: p.where, ...a };
        break;
      }
    }
    if (around(f.title, q)) named.push(got ?? { ...base, where: "", before: "", hit: "", after: "" });
    else if (got) inside.push(got);
  }
  return [...named, ...inside].slice(0, most);
}
