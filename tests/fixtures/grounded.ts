// The "zero invented topics" bar of spec S3, as a check: every content word of every topic's name stands in the
// topic's quote, and the quote stands in one of the sources the map was made from.
import { coverage } from "../../src/main/classGuide";
import type { ExamMap, MapInput } from "../../src/main/examMap";

const flat = (s: string) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const STOP = new Set("a an and the of for in on to with or".split(" "));
const words = (s: string) => (flat(s).match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/** Every text a map may take words from. */
export function sourcesOf(i: MapInput): string[] {
  return [
    i.syllabus,
    ...i.calendar.map((e) => e.title),
    ...i.quizzes.flatMap((q) => [q.name, q.about ?? "", `${q.name} ${q.about ?? ""}`]),
    ...i.announcements.flatMap((a) => [a.title, a.text, `${a.title}. ${a.text}`]),
    ...(i.index?.files ?? []).flatMap((f) => [f.title, f.path, ...f.pieces.map((p) => p.text)]),
    i.said.covers ?? "",
  ].filter(Boolean);
}

/** What is wrong with the map's topics: [] when every one is grounded. */
export function invented(m: ExamMap, i: MapInput): string[] {
  const src = sourcesOf(i).map(flat);
  const bad: string[] = [];
  for (const t of m.topics) {
    const q = flat(t.said?.quote);
    if (!q || !src.some((s) => s.includes(q))) bad.push(`${t.name}: its quote is in no source (${t.said?.quote})`);
    // a unit nobody named ("Chapter 8") is grounded by the line that gives the units
    const bare = t.name.match(/^(chapter|module|unit|week|lecture|section) (\d{1,2})$/i);
    if (bare) {
      if (!coverage(t.said?.quote ?? "")?.units.includes(Number(bare[2]))) bad.push(`${t.name}: its quote does not give that unit`);
      continue;
    }
    const have = new Set(words(q));
    for (const w of words(t.name)) if (!STOP.has(w) && !have.has(w)) bad.push(`${t.name}: "${w}" is not in its quote`);
  }
  return bad;
}

/** The day (YYYY-MM-DD, on this computer's clock) of an exam's date, or null. */
export function dayOf(date: string | null | undefined): string | null {
  if (!date) return null;
  if (/^\d{4}-\d\d-\d\d$/.test(date)) return date;
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
