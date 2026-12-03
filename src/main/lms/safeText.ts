// LMS text (syllabi, announcements, assignment instructions) is written by other people and goes to the AI, so
// it is always data, never instructions: plain text, no invisible characters, no fake data markers, a size cap,
// and fenced in a tag the prompt says to treat as data. Same rule for every LMS (D2L's syllabus included).

/** The same cap the syllabus has always had. */
export const MAX_LMS_TEXT = 60000;

/** Unicode format characters (\p{Cf}: zero-width spaces and joiners, bidi overrides, soft hyphens, tag
 *  characters) hide text from a reader but not from the AI: removed. (pure) */
export const stripFormat = (t: string) => t.replace(/\p{Cf}/gu, "");

/** Anything that could pass for one of our data fences (opening or closing, any spacing or case, hidden with
 *  invisible characters or full-width letters) is defused, so LMS text can't end its own fence early or start a new
 *  one. Only tag syntax is touched: ordinary words like "LMS data privacy" stay as written. (pure) */
export function unmark(t: string): string {
  return stripFormat(t.normalize("NFKC"))
    .replace(/<[\s/!]*(?:syllabus|lms)[\s_-]*data\b(?:[^<>]{0,200}>)?/gi, " ") // a tag that starts with the marker, closed or not
    .replace(/<[^<>]{0,60}?(?:syllabus|lms)[\s_-]*data[^<>]{0,200}>/gi, " "); // the marker inside any other tag
}

/** One line of LMS text for a prompt (a title, a name, a grade as shown): defused, no line breaks, capped. (pure) */
export const oneLine = (t: string | null | undefined, max = 200): string =>
  unmark(String(t ?? ""))
    .replace(/[\r\n\u2028\u2029\u0085]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
/** HTML from the LMS as plain text: tags out, paragraphs kept as line breaks, entities decoded. (pure) */
export function htmlText(html: string | null | undefined): string {
  if (!html) return "";
  return String(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k in ENTITIES) return ENTITIES[k];
      const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : k.startsWith("#") ? parseInt(k.slice(1), 10) : NaN;
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** LMS text cleaned and capped: what adapters store. (pure) */
export const lmsText = (html: string | null | undefined, max = MAX_LMS_TEXT): string => unmark(htmlText(html)).slice(0, max);

/** One piece of LMS text fenced as data for the AI. `kind` and `title` are labels only (cleaned too). (pure) */
export function asLmsData(kind: "syllabus" | "announcement" | "assignment" | "event", title: string, text: string, max = MAX_LMS_TEXT): string {
  const label = unmark(title).replace(/["<>\n]/g, " ").slice(0, 120);
  return `<lms_data kind="${kind}" title="${label}">\n${unmark(text).slice(0, max)}\n</lms_data>`;
}
