// Pure (no Electron, no network): what a paper looks like in Google Docs. Unit-tested.
// Turns paragraphs into Docs "batchUpdate" requests: Times New Roman 12, double spaced, MLA/APA layout.

export type Style = "MLA" | "APA" | "Chicago";
export type Para = { text: string; role: "header" | "title" | "heading" | "body" | "cited_title" | "cited" };

/** "write a 5 page paper", "1500 words", "a short essay": a word target. ~300 words per double-spaced page. */
export function wordsFrom(text: string): number {
  const t = text.toLowerCase().replace(/(\d),(\d{3})/g, "$1$2"); // "2,000 words"
  const w = t.match(/(\d{2,5})\s*(?:-|\s)?\s*words?/);
  if (w) return Math.min(6000, Math.max(150, Number(w[1])));
  const nums: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12, fifteen: 15 };
  const p = t.match(/(\d{1,2}(?:\.5)?|one|two|three|four|five|six|seven|eight|ten|twelve|fifteen)\s*(?:-|\s)?\s*(?:full\s+)?pages?/);
  if (p) return Math.min(6000, Math.round((nums[p[1]] ?? Number(p[1])) * 300));
  if (/\b(short|brief|quick)\b/.test(t)) return 600;
  if (/\b(long|in-?depth|research paper)\b/.test(t)) return 2000;
  return 1200;
}
export function styleFrom(text: string): Style {
  if (/\bapa\b/i.test(text)) return "APA";
  if (/\b(chicago|turabian)\b/i.test(text)) return "Chicago";
  return "MLA";
}
export type PaperAsk = { topic: string; words: number; style: Style; kind: "paper" | "essay" | "report"; mode: "full" | "outline"; brief?: string; noSources?: boolean; /** what the student added to work from (their files, the chat) */ material?: string };
/** "write a 5 page paper on the causes of WW1 in APA" -> the ask. Null if it isn't a request to write a paper. (pure) */
export function parsePaperAsk(raw: string): PaperAsk | null {
  const t = raw.trim().replace(/[.!?]+$/, "");
  const m = t.match(/\b(?:write|draft|make|do|type|create|start)\b.{0,60}?\b(research paper|paper|essay|report)\b(.*)$/i);
  if (!m || /\b(email|message|text|poem|song|story|code|program)\b/i.test(t.slice(0, m.index ?? 0) + m[0].slice(0, 30))) return null;
  const kind = /essay/i.test(m[1]) ? "essay" : /report/i.test(m[1]) ? "report" : "paper";
  let topic = (m[2] || "")
    .replace(/^\s*(?:for me|for my \w+(?: class)?)?\s*/i, "")
    .replace(/^\s*(?:on|about|over|regarding|discussing|explaining|arguing(?: that)?|that)\s+/i, "")
    .replace(/\s+(?:in|using)\s+(?:mla|apa|chicago)(?:\s+(?:format|style))?/i, "")
    .replace(/,?\s*(?:\d+|one|two|three|four|five|six|seven|eight|ten)\s*(?:-|\s)?(?:pages?|words?)\s*(?:long)?/i, "")
    .replace(/\s+(?:in|into|on)\s+(?:a\s+)?(?:my\s+)?google docs?$/i, "")
    .replace(/\s+for me$/i, "")
    .trim();
  if (/^(on|about)$/i.test(topic)) topic = "";
  const outline = /\b(help me|with me|together|outline|start on)\b/i.test(t);
  return { topic, words: wordsFrom(t), style: styleFrom(t), kind, mode: outline ? "outline" : "full" };
}

/** The MLA date: "22 November 2026". */
export const mlaDate = (d = new Date()) => `${d.getDate()} ${d.toLocaleString("en-US", { month: "long" })} ${d.getFullYear()}`;

/** Docs batchUpdate requests that insert `paras` at `start` and style them. Returns the requests and the next index. (pure) */
/** A spot in the work the student must deal with themselves. (exported for tests) */
export const MARKER = /\[(?:YOUR EXAMPLE|CHECK|ADD|MILO DIDN'T WRITE)[^\]]*\]/g;
/** How the two lines start that stand over work the after-writing check could not clear (assignmentWork.ts checkPersonal). */
export const UNCHECKED = "Milo couldn't double-check this", UNPLACED = "Milo may have written something about you";
/** How the mark around one sentence starts (assignmentWork.ts MADE_UP_CHECK). */
export const UNKNOWN = "Milo can't know this about you";
// Milo's words as they may look after the student touched them: any capitals, curly quotes, any run of spaces or one line break
const typed = (t: string) => t.replace(/[a-z]|['"]| |[().]/gi, (c) => (c === " " ? "\\s+" : c === "'" ? "['\u2019]" : c === '"' ? '["\u201c\u201d]' : /[().]/.test(c) ? `\\${c}` : `[${c.toUpperCase()}${c.toLowerCase()}]`));
const NOT_KNOWN = typed(UNKNOWN), WHOLE_LINE = `(?:${typed(UNCHECKED)}|${typed(UNPLACED)})`;
// What is left when the beginning is cut off, as far in as no student would write it. (Not "Keep it only if it's true." alone)
const IF_TRUE = typed("keep it only if it's true"), COUNT = `(?:${typed("one")}|\\d+)\\s+${typed("sentence")}[Ss]?,\\s*${typed('starting "')}`;
const OWN = `${typed("replace it with your own")}\\s*:`;
// (cut as far as "replace it with your own:", only the mark's own last bracket tells it from a student's sentence)
const CUT_MARK = `(?:(?:(?:${typed("keep it")}\\s+)?${typed("only")}\\s+)?${typed("if it's true, or")}\\s+${OWN}|(?:${typed("or")}\\s+)?${OWN}(?=[^[\\]]*\\]))`;
const CUT_LINE = `(?:${typed("not from you")}\\s*:\\s*${IF_TRUE}|${typed("from you (")}${COUNT}|${typed('").')}\\s*${IF_TRUE})`;
const NOT_CLEARED = `(?:${WHOLE_LINE}|${CUT_LINE})`;
/** Does it still carry one of those two lines (its brackets or its beginning may be gone)? Then nothing in it was ever cleared. (pure) */
export const notCleared = (t: string) => new RegExp(NOT_CLEARED).test(t);
/** Does it carry any of Milo's CHECK marks, a line or one around a sentence (the brackets or the beginning may be gone)? (pure) */
export const hasCheckMark = (t: string) => new RegExp(`${NOT_CLEARED}|${NOT_KNOWN}|${CUT_MARK}`).test(t);
// how a spot starts: "YOUR ..." in capitals, or "your ...:", "check:", "add:" in any, or Milo's own words. (Not "[ADD] button" or "[check out this link]")
const SPOT_START = `\\s*(?:YOUR\\b|[Yy][Oo][Uu][Rr]\\b[^\\]}:\\n]*:|[Cc][Hh][Ee][Cc][Kk]\\s*:|[Aa][Dd][Dd]\\s*:|${NOT_KNOWN})`;
/** A whole spot in the work, brackets and all, written in any capitals: nothing is ever put around or inside it. */
export const WHOLE_SPOT = new RegExp(`${MARKER.source}|\\[${SPOT_START}[^\\]]*\\]|\\{${SPOT_START}[^}]*\\}`, "g");
// the same with the brackets taken off: only what Milo writes himself. It runs to the end of its line, a bracket, or the next one
const BARE_SPOT = `(?:CHECK:\\s*)?${NOT_KNOWN}(?:\\.?\\s*${CUT_MARK})?|${CUT_MARK}|\\bYOUR EXAMPLE\\s*:`;
const UNTIL_NEXT = (stop: string) => `(?:(?!${WHOLE_LINE}|${BARE_SPOT})[^\\n[{${stop}])*`;
// a whole line, or a cut one, with its own end, over a line break too: one spot, not two. (At most 240 characters, so long text stays quick)
const BARE_LINE = `${NOT_CLEARED}(?:(?:(?!${WHOLE_LINE}|${BARE_SPOT})[^[{]){0,240}?${IF_TRUE})?`;
/** A spot in a discussion draft that is still open, in [] or {}. (Its last bracket may be gone: the student deleted only that.)
 *  Milo's own warning words with the brackets or their beginning taken off are one too: they must never go up with the post. */
export const OPEN_SPOT = new RegExp(`\\[${SPOT_START}[^\\]]*\\]?|\\{${SPOT_START}[^}]*\\}?|${BARE_LINE}${UNTIL_NEXT("")}|(?:${BARE_SPOT})${UNTIL_NEXT("\\]")}\\]?`, "g");
/** How many spots only the student can fill are still open, in the post and the replies. (pure) */
export const openSpots = (d: { body: string; replies: { body: string }[] }): number => [d.body, ...d.replies.map((r) => r.body)].reduce((n, t) => n + (t.match(OPEN_SPOT) ?? []).length, 0);
/** The words that are written: what stands in an open spot is not. (pure) */
export const wordsWritten = (t: string) => (t.replace(OPEN_SPOT, " ").match(/\b[\w'’-]+\b/g) ?? []).length;
export function docRequests(paras: Para[], start: number, style: Style): { requests: unknown[]; next: number } {
  const requests: unknown[] = [];
  let i = start;
  const all = paras.filter((p) => p.text.trim()).map((p) => ({ ...p, text: p.text.replace(/\r?\n+/g, " ").trim() + "\n" }));
  const text = all.map((p) => p.text).join("");
  if (!text) return { requests, next: start };
  requests.push({ insertText: { location: { index: start }, text } });
  for (const p of all) {
    const range = { startIndex: i, endIndex: i + p.text.length };
    const center = p.role === "title" || p.role === "cited_title" || (p.role === "heading" && style === "APA");
    const ps: Record<string, unknown> = {
      lineSpacing: 200,
      spaceAbove: { magnitude: 0, unit: "PT" },
      spaceBelow: { magnitude: 0, unit: "PT" },
      alignment: center ? "CENTER" : "START",
      indentFirstLine: { magnitude: p.role === "body" ? 36 : p.role === "cited" ? 0 : 0, unit: "PT" },
      indentStart: { magnitude: p.role === "cited" ? 36 : 0, unit: "PT" },
    };
    if (p.role === "cited_title") ps.pageBreakBefore = true;
    requests.push({ updateParagraphStyle: { range, paragraphStyle: ps, fields: Object.keys(ps).join(",") } });
    requests.push({
      updateTextStyle: {
        range: { startIndex: range.startIndex, endIndex: range.endIndex - 1 },
        textStyle: { weightedFontFamily: { fontFamily: "Times New Roman" }, fontSize: { magnitude: 12, unit: "PT" }, bold: p.role === "heading" || (style === "APA" && p.role === "title") },
        fields: "weightedFontFamily,fontSize,bold",
      },
    });
    // spots the student has to look at ([YOUR EXAMPLE: ...], [CHECK: ...], [MILO DIDN'T WRITE ...]): bright and bold
    for (const m of p.text.matchAll(MARKER)) {
      const s = i + (m.index ?? 0);
      requests.push({ updateTextStyle: { range: { startIndex: s, endIndex: s + m[0].length }, textStyle: { bold: true, backgroundColor: { color: { rgbColor: { red: 1, green: 0.9, blue: 0.2 } } } }, fields: "bold,backgroundColor" } });
    }
    i += p.text.length;
  }
  // (a Works Cited hanging indent = indentStart 0.5" with indentFirstLine 0: the first line hangs out to the margin)
  return { requests, next: i };
}

export type CiteSource = { title: string; author?: string; site?: string; date?: string; url: string };
const MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function parts(date?: string): { y?: number; m?: number; d?: number } {
  // "May 14, 2023", "14 May 2023"
  const w = (date ?? "").match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/i), y = (date ?? "").match(/\b(1[5-9]|20)\d{2}\b/);
  if (w && y) { const d = (date ?? "").replace(y[0], "").match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/); return { y: Number(y[0]), m: "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(w[1].toLowerCase()) / 3 + 1, ...(d && Number(d[1]) > 0 && Number(d[1]) < 32 ? { d: Number(d[1]) } : {}) }; }
  const m = (date ?? "").match(/(\d{4})(?:-(0?[1-9]|1[0-2])(?!\d)(?:-(0?[1-9]|[12]\d|3[01])(?!\d))?)?/);
  return m ? { y: Number(m[1]), m: m[2] ? Number(m[2]) : undefined, d: m[3] ? Number(m[3]) : undefined } : {};
}
// "Stickgold, R. (Neuron review)" -> "Stickgold, R."; "cdc.gov (Preventing Chronic Disease)" -> "cdc.gov"
const clean = (s?: string) => (s ?? "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim().replace(/[.,]$/, "");
/** Not a person, comma or not: "University of California, Berkeley". */
const OFFICE = /\b(?:universit(?:y|ies)|college|school|institutes?|departments?|dept|ministry|office|bureau|agency|association|society|committee|commission|council|foundation|cent(?:er|re)s?|library|museum|hospital|clinic|press|inc|llc|ltd|corp|company|group|staff|editors?|board|bank|times|news|national|united|state|states)\b/i;
/** People given as "Last, First M.; Last, First" the way each style writes them. Anything else (an office, a newspaper) stays as it is. */
export function namesIn(author: string, style: Style): string {
  const l = author.split(/\s*;\s*/).filter(Boolean), one = l.map((a) => (OFFICE.test(a) ? null : a.match(/^((?:(?:van|von|de|del|della|der|den|di|da|la|le|du|bin|al|el|ter|ten|dos)[ -])*\p{Lu}[\p{L}'’ -]+), (\p{Lu}[\p{L}.'’ -]*)$/u)));
  if (!l.length || one.some((m) => !m)) return l.length > 1 ? l.join(", ") : author;
  const last = (i: number) => one[i]![1], first = (i: number) => one[i]![2], turned = (i: number) => `${first(i)} ${last(i)}`;
  if (style === "APA") { const a = one.map((_, i) => `${last(i)}, ${first(i).split(/[\s.]+/).filter(Boolean).map((x) => x.split("-").map((y) => `${y[0]}.`).join("-")).join(" ")}`); return a.length > 1 ? `${a.slice(0, -1).join(", ")}, & ${a.at(-1)}` : a[0]; }
  if (l.length === 1) return l[0];
  if (style === "MLA") return l.length === 2 ? `${l[0]}, and ${turned(1)}` : `${l[0]}, et al`;
  return `${l[0]}, ${one.slice(1, -1).map((_, i) => `${turned(i + 1)}, `).join("")}and ${turned(l.length - 1)}`;
}
/** One Works Cited / References entry for a web source. Leaves out what's missing; never a placeholder. (pure) */
export function citeEntry(s: CiteSource, style: Style, accessed = new Date()): string {
  const author = clean(s.author);
  const title = (s.title ?? "").replace(/\s+/g, " ").trim().replace(/[.,]$/, ""), dot = /[?!]$/.test(title) ? "" : ".";
  const site = clean(s.site) || (() => { try { return new URL(s.url).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const p = parts(s.date);
  if (style === "APA") {
    const when = p.y ? `(${p.y}${p.m ? `, ${FULL[p.m - 1]}${p.d ? ` ${p.d}` : ""}` : ""})` : "(n.d.)";
    const who = namesIn(author, "APA") || site;
    return `${who.replace(/\.$/, "")}. ${when}. ${title}${dot}${site && site !== who ? ` ${site}.` : ""} ${s.url}`.replace(/\.\./g, ".");
  }
  const quoted = `"${title.replace(/[“”"]([^“”"]*)[“”"]/g, "'$1'")}${dot}"`, by = namesIn(author, style).replace(/\.$/, "");
  if (style === "Chicago") {
    // author and date, the way the paper cites it: (Author Year)
    const day = p.m ? `${FULL[p.m - 1]}${p.d ? ` ${p.d}` : ""}, ${p.y}.` : p.y ? "" : `Accessed ${FULL[accessed.getMonth()]} ${accessed.getDate()}, ${accessed.getFullYear()}.`;
    return [`${by || site}.`, `${p.y ?? "n.d."}${p.y ? "." : ""}`, quoted, site && site !== by && by ? `${site}.` : "", day, `${s.url}.`].filter(Boolean).join(" ");
  }
  const when = p.y ? `${p.d ? `${p.d} ` : ""}${p.m ? `${MONTHS[p.m - 1]} ` : ""}${p.y}` : "";
  const acc = `${accessed.getDate()} ${MONTHS[accessed.getMonth()]} ${accessed.getFullYear()}`;
  const bits = [by && author !== site ? `${by}.` : "", quoted, [site, when, s.url.replace(/^https?:\/\//, "")].filter(Boolean).join(", ") + ".", p.y ? "" : `Accessed ${acc}.`];
  return bits.filter(Boolean).join(" ").replace(/\.\./g, ".");
}
/** Where an entry stands in the list: "The Apple" stands under A. */
const byWord = (s: string) => s.replace(/^["“']+/, "").replace(/^(?:a|an|the)\s+/i, "");
/** All entries, alphabetical, no duplicates. (pure) */
export function citeList(sources: CiteSource[], style: Style, accessed = new Date()): string[] {
  const seen = new Set<string>();
  return sources
    .filter((s) => s.url && !seen.has(s.url) && seen.add(s.url))
    .map((s) => citeEntry(s, style, accessed))
    .sort((a, b) => byWord(a).localeCompare(byWord(b), "en", { sensitivity: "base" }));
}

export const countWords = (s: string) => (s.match(/\b[\w'’-]+\b/g) ?? []).length;
