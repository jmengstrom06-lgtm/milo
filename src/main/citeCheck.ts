// Do the in-text citations and the reference list match? Every reference should be cited in the text, and every
// in-text citation should point to a reference. A citation to something not in the list is highlighted for the
// student to check (it may be invented); a reference never cited is left out of the list. Pure (tested).

import { split, type Source } from "./citations";
import { unhighlightProcess } from "./researchProcess";

type Style = "APA" | "MLA";
export type Found = { part: number; raw: string; name: string; year?: string; end: number };

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019`]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/'s$/, "").toLowerCase();
/** The word a citation is matched on: the last word of the last name ("De Dreu" -> "Dreu", "King Jr." -> "King"). */
export const lastOf = (n: string) => split(n).last.split(" ").pop() || n;
/** The name a source is cited by: its first author's last name, as citeAs writes it. */
export const citeName = (s: Pick<Source, "authors">) => norm(lastOf(s.authors[0] ?? "Anonymous"));

// Capitalized words that sit before a year in parentheses without being an author.
const NOT_NAMES = new Set(
  "in by from since until during before after the a an around about circa fall spring summer winter january february march april may june july august september october november december see also cf e.g i.e est founded".split(" "),
);
// (\b only knows A-Z, so name edges use \p{L} instead.)
// A name starts with any capital letter, not just A-Z: "Ćećez-Kecmanović", "Álvarez", "Østergaard", "Ünal".
const NAME = "\\p{Lu}[\\p{L}'’\\u2010-\\u2015-]+";
const WHO = `(${NAME})(?:\\s+(?:&|and)\\s+${NAME}|\\s+et al\\.)?`;
// "(de Wit et al., 2012)", "(van der Berg, 2019)": lowercase particles before the name inside parentheses
const PARTICLES = "(?:(?:de|del|della|der|den|di|da|du|dos|das|la|le|van|von|ter|ten)\\s+)*";
const YEAR = "(\\d{4}[a-z]?|n\\.d\\.)";

/** Every in-text citation in one part's text. (pure) */
export function inTextCitations(text: string, style: Style, part = 0): Found[] {
  const out: Found[] = [];
  const ok = (name: string) => !NOT_NAMES.has(norm(name));
  if (style === "APA") {
    // (Locke & Latham, 2002; Deci et al., 2017, p. 4)
    for (const m of text.matchAll(/\(([^()]*?\b(?:\d{4}[a-z]?|n\.d\.)[^()]*)\)/g)) {
      for (const seg of m[1].split(";")) {
        // "Nikkel et al., 2019, as cited in Vader et al., 2025": APA lists only the source that was read (Vader)
        const s = (seg.split(/,?\s+as cited in\s+/i).pop() ?? seg).trim().replace(/^(?:e\.g\.,?|see(?: also)?|cf\.)\s+/i, "").match(new RegExp(`^${PARTICLES}${WHO},?\\s+${YEAR}`, "u"));
        if (s && ok(s[1])) out.push({ part, raw: m[0], name: norm(s[1]), year: s[2], end: (m.index ?? 0) + m[0].length });
      }
    }
    // Locke and Latham (2002) found...
    for (const m of text.matchAll(new RegExp(`(?<![\\p{L}'’-])${WHO}\\s+\\(${YEAR}(?:,[^)]*)?\\)`, "gu"))) {
      // "Nikkel et al. (2019, as cited in Vader et al., 2025)": the read source is picked up in the parentheses above
      if (ok(m[1]) && !/\bas cited in\b/i.test(m[0])) out.push({ part, raw: m[0], name: norm(m[1]), year: m[2], end: (m.index ?? 0) + m[0].length });
    }
  } else {
    // (Locke and Latham 705), (Deci et al.), (Smith 12-14): a bare "(Smith)" only counts when it is a known name
    for (const m of text.matchAll(new RegExp(`\\(${WHO}(\\s+\\d+(?:[-–]\\d+)?)?\\)`, "gu"))) {
      if (ok(m[1])) out.push({ part, raw: m[0], name: norm(m[1]), year: m[2] ? "page" : undefined, end: (m.index ?? 0) + m[0].length });
    }
  }
  return out;
}

/** Which sources are cited, and which citations match no source. (pure) */
export function checkCitations(texts: string[], srcs: Pick<Source, "authors" | "year">[], style: Style): { cited: boolean[]; unknown: Found[] } {
  const all = texts.map(unhighlightProcess).join("\n"); // Milo's highlight notes aren't citations
  // generous on purpose: a source is kept if its name shows up at all, so a citation the parser misses never costs a real reference
  const cited = srcs.map((s) => new RegExp(`(?<!\\p{L})${citeName(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "iu").test(norm(all)));
  const known = (f: Found) =>
    srcs.some((s) => {
      // any author's name counts: "Deci, Olafsen, and Ryan (2017)" is read as Ryan (2017)
      if (citeName(s) !== f.name && !s.authors.some((a) => norm(lastOf(a)) === f.name)) return false;
      if (style === "MLA" || !f.year) return true;
      return f.year === "n.d." ? !s.year : String(s.year ?? "") === f.year.replace(/[a-z]$/, "");
    });
  // a repair note ("[CHECK: was (Soma, 2022); matched to ...]") names the old citation for the student; it isn't one
  const found = texts.flatMap((t, i) => inTextCitations(t.replace(REPAIR_NOTE, (m) => " ".repeat(m.length)), style, i));
  // MLA: a lone capitalized word in parentheses is often not a citation ("(ASME)"); only flag ones that look like one
  const unknown = found.filter((f) => !known(f) && (style === "APA" || f.year === "page" || /et al\.| and /.test(f.raw)));
  return { cited, unknown };
}

export const CHECK_NOTE = "[CHECK: this source isn't in your reference list]";
/** The note after a citation Milo re-pointed at a listed source (citeRepair.ts): never a silent swap. */
export const REPAIR_NOTE = /\[CHECK: was [^\]]*\]/g;
/** The text with a highlighted note after each citation that matches no source. (pure) */
export function markUnknown(text: string, unknown: Found[]): string {
  // a citation inside a highlighted [...] spot gets its note just after that spot, never nested inside it
  const spots = [...text.matchAll(/\[[^[\]]*\]/g)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const after = (e: number) => spots.find(([s, end]) => e > s && e < end)?.[1] ?? e;
  const ends = [...new Set(unknown.map((u) => after(u.end)))].sort((a, b) => b - a);
  let t = text;
  for (const e of ends) t = `${t.slice(0, e)} ${CHECK_NOTE}${t.slice(e)}`;
  return t;
}

/** Two or more capitalized words, with the small ones between them: how an office or a group is named. */
const OFFICE = /\p{Lu}[\p{L}.'’-]*(?: (?:(?:of|for|and|the|on|in|&) )*\p{Lu}[\p{L}.'’-]*)+/gu;
const plain = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(?:the|an?) /, "");
/** Is this office's own site the one named? "Environmental Protection Agency" and epa.gov, "National Sleep Foundation" and
 *  sleepfoundation.org. */
function isSite(office: string, site: string): boolean {
  const w = plain(office).split(" ").filter((x) => !/^(?:of|for|and|the|on|in)$/.test(x)), all = w.join(""), first = w.map((x) => x[0]).join("");
  return site.toLowerCase().replace(/^https?:\/\//, "").split("/")[0].split(".").slice(0, -1).some((l) => l.length > 2 && l !== "www" && (l === first || l === first.replace(/^us/, "") || (l.length > 4 && all.includes(l.replace(/-/g, "")))));
}
type WebSource = { title: string; author?: string; site?: string; date?: string };
/** The names a web source can go by in the text: its people, its office (and the office's letters), its site, its title. */
function namesOf(s: WebSource): string[] {
  const people = (s.author ?? "").replace(/\s*\([^)]*\)/g, "").split(/\s*;\s*/).filter(Boolean).map((a) => (/^[^,]+, [^,]+$/.test(a) ? a.split(", ").reverse().join(" ") : a));
  const site = (s.site ?? "").replace(/\s*\([^)]*\)/g, "").replace(/^www\./, "").replace(/\.(?:com|org|gov|edu|net)$/i, "").trim();
  const letters = [...people, site].flatMap((x) => { const l = (x.match(/\b\p{Lu}/gu) ?? []).join(""); return x.split(/\s+/).length > 2 && l.length > 1 ? [l, ...(l.length > 3 ? [l.slice(0, -1)] : [])] : []; }); // (CDC leaves out the P)
  return [...people, site, ...letters].filter(Boolean);
}
/** A paper on web pages: which of its sources the text uses, and which citations match none. Generous, as above: a source goes
 *  only when no name of it is anywhere in the text. (pure) */
export function webCites(texts: string[], sources: WebSource[], style: "MLA" | "APA" | "Chicago"): { cited: boolean[]; unknown: Found[] } {
  const all = norm(texts.join("\n")), raw = texts.join("\n"), year = (s: WebSource) => Number(/\b(?:1[5-9]|20)\d{2}\b/.exec(s.date ?? "")?.[0]) || undefined;
  const has = (w: string, exact: boolean) => new RegExp(`(?<!\\p{L})${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "u").test(exact ? raw : all);
  // By title ("Climate Change" for "Climate Change Impacts on Corn Yields"), as MLA has it with no author, or by the office's
  // whole name ("Environmental Protection Agency" for epa.gov)
  const titles = [...raw.matchAll(/[“"]([^“”"\n]{4,120}?)[,.]?[”"]/g)].map((m) => plain(m[1])).filter((t) => t.includes(" ") || t.length > 5);
  const offices = [...new Set([...raw.matchAll(OFFICE)].map((m) => m[0]))];
  const byTitle = (s: WebSource, t: string) => plain(s.title) === t || plain(s.title).startsWith(`${t} `);
  const cited = sources.map((s) => {
    if (titles.some((t) => byTitle(s, t)) || offices.some((o) => isSite(o, s.site ?? ""))) return true;
    const short = s.title.split(/[:?.]/)[0].split(/\s+/).slice(0, 3).join(" ");
    return (short.length > 5 && has(norm(short), false)) || namesOf(s).some((n) => (/^\p{Lu}+$/u.test(n) ? has(n, true) : has(norm(n), false) || has(lastOf(n), true)));
  });
  const srcs = sources.map((s) => ({ authors: [...namesOf(s), s.title.split(/[:?.]/)[0]], year: year(s) }));
  // (a page with no date is cited with the year they gave it: its name is enough)
  const unknown = checkCitations(texts, srcs, style === "MLA" ? "MLA" : "APA").unknown.filter((f) => !srcs.some((s) => !s.year && s.authors.some((a) => norm(lastOf(a)) === f.name)));
  // one that is cited in a way none of this can place: it may be any of them, so none is taken off the list
  const lost =
    [...raw.matchAll(/\([“"]([^“”"\n]{4,120}?)[,.]?[”"](?:,? (?:\d+|n\.d\.)[^()]{0,12})?\)/g)].some((m) => !sources.some((s) => byTitle(s, plain(m[1])))) ||
    [...raw.matchAll(new RegExp(`\\((${OFFICE.source})(?:,? (?:\\d{1,4}[a-z]?|n\\.d\\.))?\\)|(${OFFICE.source}) \\((?:\\d{4}[a-z]?|n\\.d\\.)\\)`, "gu"))].some((m) => {
      const o = m[1] ?? m[2];
      if (/ (?:&|and) \p{Lu}[\p{L}'’-]+$/u.test(o)) return false; // (two people: checked above)
      return !sources.some((s) => isSite(o, s.site ?? "") || namesOf(s).some((n) => norm(n).includes(norm(o)) || norm(o).includes(norm(n))));
    });
  return { cited: lost ? sources.map(() => true) : cited, unknown };
}
