// What the student means while studying a document section by section. Pure, so it's tested.
// "move on", "next lab", "lab three", "go back", "teach me lab 2 on my study guide".

export type StudyThread = { section: string; next: string | null; prev: string | null; headings: string[]; notes: string; at: number };
export type Nav = { kind: "next" } | { kind: "prev" } | { kind: "go"; name: string };

const N = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)";
const KINDS = "lab|chapter|ch|unit|section|module|part|lecture|week|topic|lesson|exercise|activity";
const SECTION = new RegExp(`\\b(${KINDS})s?\\s+(?:number\\s+)?${N}\\b`);
const clean = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^(hey |ok(ay)? |alright |all right |so |now |and )*(milo[,.!]?\s*)?/, "")
    .replace(/^(ok(ay)?|alright|all right|cool|nice|great|got it|perfect|thanks|thank you)[,.!]?\s*/, "")
    .replace(/^(now|so|and|then)\s+/, "")
    .replace(/[.!?]+$/, "")
    .trim();
/** Things to DO with a section ("quiz me on lab 2", "sketch it") are follow-ups, not moving to it. */
const FOLLOW_UP = /\b(quiz|flashcards?|sketch|draw|graph|diagram|practice (test|problems?)|test me|summar|notes on)\b/;

/** "Lab three" -> "lab 3". (pure) */
export function sectionRef(text: string): string | null {
  const m = clean(text).match(SECTION);
  if (!m) return null;
  const w: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
  const n = /^\d+$/.test(m[2]) ? Number(m[2]) : w[m[2]];
  return `${m[1] === "ch" ? "chapter" : m[1]} ${n}`;
}

const NAV_VERB = /\b(move on|move to|move ahead|go to|go on to|go over to|skip (ahead )?to|jump (ahead )?to|on to|onto|next|teach|go through|walk me through|explain|cover|study|review|read|take me to|let'?s (do|go to|look at))\b/;
const NOT_A_SECTION = /\b(homework|hw|report|assignment|quiz|worksheet|due|grade|grades|exam|test|essay|paper|write ?up|lab report)\b/;

/** While studying: next / back / a named section. Null when it's about something else. anchorKind = the kind of
 *  section they're on ("lab"), so "next week" or "next lecture" only count when that's what they're studying. (pure) */
export function parseStudyNav(raw: string, anchorKind: string | null = null): Nav | null {
  const t = clean(raw);
  if (!t || FOLLOW_UP.test(t)) return null;
  if (new RegExp(`\\b(go back|back up|previous|the last|prior|go to the last)\\s+(${KINDS}|one)\\b|^(go back|back)$`).test(t)) return { kind: "prev" };
  const named = sectionRef(t);
  if (named) {
    if (NOT_A_SECTION.test(t)) return null; // "start lab 3 homework", "when is my lab 3 report due"
    const bare = new RegExp(`^(now |let'?s do |do |on to |onto |and )?(${KINDS})s?\\s+(number\\s+)?${N}( now| please| next)?$`).test(t);
    const startish = /^(open|start|do|begin)\b/.test(t) && t.split(/\s+/).length <= 4;
    if (bare || NAV_VERB.test(t) || startish) return { kind: "go", name: named };
    return null;
  }
  if (new RegExp(`^(move on|next|go on|keep going|continue|onward|next one|let'?s (keep going|move on|go on|do the next( one)?)|on to the next( one)?|go to the next( one)?|(move|go) on to the next( one)?)$`).test(t)) return { kind: "next" };
  const nk = t.match(new RegExp(`\\b(?:next|following)\\s+(${KINDS})\\b`));
  if (nk && (!anchorKind || (nk[1] === "ch" ? "chapter" : nk[1]) === anchorKind) && /^(ok |now |let'?s |go to |move on to |on to |onto |do |the )*(the )?(next|following)\s+\w+( one| please)?$/.test(t)) return { kind: "next" };
  return null;
}

/** "teach me lab one on my study guide", "go through lab 2, it's on my screen": a section of what's open.
 *  Only real sections (labs, chapters, units...), so "explain part 2" stays a homework question. (pure) */
export function sectionAsk(raw: string): string | null {
  const t = clean(raw);
  if (FOLLOW_UP.test(t) || NOT_A_SECTION.test(t)) return null;
  const name = sectionRef(t);
  if (!name || !/^(lab|chapter|unit|module|lecture|week|section)\b/.test(name)) return null;
  return /\b(teach|go through|walk me through|cover|study|review|go over|help me (understand|learn|study)|everything|the whole|all of)\b/.test(t) ? name : null;
}

/** They're pointing at something on their screen (not asking Milo to teach from his own knowledge). (pure) */
export const onScreen = (raw: string) => /\b(on (my|the) screen|screen|study guide|my (notes|handout|guide|doc|document|pdf|packet|slides|lab manual|lab guide|syllabus|textbook)|that'?s open|it'?s open|is open|this (doc|page|guide|pdf|packet))\b/.test(clean(raw));

/** A follow-up about the section just taught ("sketch it from memory", "quiz me on this lab"). (pure) */
export const aboutSection = (raw: string, th: StudyThread) => {
  const t = clean(raw);
  const own = sectionRef(t);
  if (own && sectionRef(th.section) && own !== sectionRef(th.section)) return false;
  return /\b(this|that|it|the lab|this lab|that lab|the section|this section|the chapter|this chapter|from memory|what it asks|the guide|study guide|on the screen|what we (just )?(did|went over|covered))\b/.test(t) || (!!own && own === sectionRef(th.section));
};

/** "Lab 3   Igneous rocks" -> "Lab 3, Igneous rocks" (how Milo says it). (pure) */
export const sayHeading = (h: string) => h.replace(/\s{2,}|\s+[-–:|]\s+/g, ", ").replace(/\s+/g, " ").trim();
