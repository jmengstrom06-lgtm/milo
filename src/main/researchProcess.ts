// How the student did their research (their searches, databases, checks, notes, drafts, tools) is theirs to tell.
// Written as fact without them saying it, it's a made-up personal story (Nov 29 by hand, Dec 1 nightly: the
// journal's "Research Process Note"). Pure and deterministic: no AI call.
//
// NEVER DELETE. A sentence that looks like a made-up research step stays exactly as written, wrapped in a yellow
// [CHECK: ...] highlight that tells the student to keep it only if it's true. Nothing the writer wrote is lost: no
// citation, no claim, no word. A wrong guess only highlights a real sentence, so detection can be generous.
// This file knows sentences, research steps and the highlight. The rule itself (what counts as made up, and which
// parts Milo never writes) is in noMadeUp.ts.
// Brackets are the student's own spots (and Milo's own notes) and never count.

// ---- sentences: split the way a reader would ----

// "e.g.", "i.e.", "et al.", "Dr." and initials ("J. Smith") don't end a sentence
const ABBR = /(?:\b(?:e\.g|i\.e|et al|etc|vs|cf|viz|approx|ca|Dr|Mr|Mrs|Ms|Mx|Prof|Sr|Jr|St|No|Nos|Fig|Figs|Vol|Vols|Eds?|eds?|pp?|ch|Inc|Ltd|Co|Corp|Dept|Univ|U\.S|U\.K)|(?:^|[\s(])\p{Lu})\.$/u;
// a sentence ends at . ! ? (or a closing bracket) before a capital, with or without a space ("JSTOR.Real")
const END = /(?:[.!?]+["”’')\]]*|\])(?:\s+(?=["“‘[]?[\p{Lu}[])|(?=\p{Lu}\p{Ll}))/gu;
// (defined with the highlight text below; function hoisting isn't enough for consts, so this is a getter)
const OWN = () => [PROCESS_CHECKED.source, PROCESS_NOTE_BEFORE.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")];
let OWN_MARKS_RE: RegExp | null = null;
const ownMarks = () => (OWN_MARKS_RE ??= new RegExp(OWN().join("|"), "g"));
/** Sentences of one line, as [start, end) offsets. Text inside [brackets] never splits. (pure) */
function sentenceSpans(line: string): [number, number][] {
  const masked = line.replace(/\[[^[\]]*\]/g, (m) => `[${"x".repeat(m.length - 2)}]`);
  const cuts: number[] = [0];
  for (const m of masked.matchAll(END)) {
    const at = m.index ?? 0;
    if (/^\.\s*$/.test(m[0]) && ABBR.test(masked.slice(Math.max(0, at - 12), at + 1))) continue;
    cuts.push(at + m[0].length);
  }
  // Milo's own highlights are always their own units, whatever comes before or after them
  for (const m of line.matchAll(ownMarks())) cuts.push(m.index ?? 0, (m.index ?? 0) + m[0].length);
  cuts.push(line.length);
  cuts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    let s = cuts[k], e = cuts[k + 1];
    while (s < e && /\s/.test(line[s])) s++;
    while (e > s && /\s/.test(line[e - 1])) e--;
    if (e > s) out.push([s, e]);
  }
  return out;
}
// a bullet or list marker starts its own sentence and isn't part of it
const BULLET = /^\s*(?:[-*•▪◦–]|\d{1,2}[.)]|[a-z][.)])\s+/;
type Unit = { at: number; end: number; text: string; prev: string };
/** Every sentence of a part with its offsets in the whole text: paragraphs, lines (bullets), then sentences. (pure) */
function unitsOf(t: string): Unit[] {
  const out: Unit[] = [];
  let lineAt = 0;
  let prev = "";
  for (const raw of t.split("\n")) {
    if (!raw.trim()) prev = ""; // a new paragraph: the sentence before is in another paragraph
    const skip = raw.match(BULLET)?.[0].length ?? 0;
    for (const [s, e] of sentenceSpans(raw.slice(skip))) {
      const text = raw.slice(s + skip, e + skip);
      out.push({ at: lineAt + s + skip, end: lineAt + e + skip, text, prev });
      prev = text;
    }
    lineAt += raw.length + 1;
  }
  return out;
}

// ---- what counts as a research step ----

const TOOL = new RegExp(
  String.raw`\b(?:google scholar|scholar\.google|jstor|ebsco(?:host)?|proquest|pubmed|medline|psyc(?:info|articles)|web of science|scopus|business source (?:complete|premier|ultimate)|academic search (?:complete|premier|ultimate)|lexis ?nexis|nexis uni|westlaw|science ?direct|springer ?link|wiley online|sage journals|semantic scholar|researchgate|cinahl|abi/inform|factiva|statista|ibisworld|mergent|library(?:'s)? (?:catalog(?:ue)?|website|portal|search(?:es)?|databases?)|(?:university|school's|school|campus|college|TCU|online|public) library|librarians?|reference desk|research guides?|libguides?|interlibrary loan|databases|(?:library|research|academic|scholarly|online|article|journal|university|school(?:'s)?|TCU|EBSCO|ProQuest) databases?|database search(?:es)?|(?:my|our) (?:search|searches|search process)|search (?:terms?|strings?|quer(?:y|ies)|bar|box|filters?|limiters?|results)|keywords?|boolean|(?:using|with|for) the (?:key ?|search )?terms|chat ?gpt|gpt-?\d\w*|claude|gemini|copilot|perplexity|grammarly|quillbot|zotero|mendeley|endnote|refworks|easybib|scribbr|citation (?:generators?|managers?|machine|tools?)|generative ai|ai (?:tools?|assistants?|chatbots?|models?)|milo|abstracts?|full[- ]texts?|peer[- ]review(?:ed)?|(?:journal|scholarly|academic|empirical|research) (?:articles?|sources?|journals?|studies)|annotated bibliography|(?:course|assigned|class) textbooks?|textbook(?:['’]s)? (?:chapters?|framing)|original (?:articles?|sources?|stud(?:y|ies)|papers?)|(?:literature|synthesis|source) matrix|spreadsheets? of (?:sources|articles|studies|references)|(?:a |my |our )?list of (?:sources|articles|studies|references)|by (?:theme|topic|relevance))\b`,
  "i"
);
const TOOL_CASED = /\b(?:ERIC|AI)\b/; // "Eric" is a person; "AI" alone only in capitals
export const hasTool = (x: string) => TOOL.test(x) || TOOL_CASED.test(x);
const BIB = String.raw`(?:citations?|references?|sources?|articles?|stud(?:y|ies)|papers?|journals?|quot(?:es|ations?)|DOIs?|bibliography|reference list|works cited|readings?|publications?|scholarship)`;
const BIB_WORD = new RegExp(`\\b${BIB}\\b`, "i");
// "the sources OF the delays", "the study'S findings": about something else
const NOT_BIB_USE = String.raw`(?!\s+of\b|['’]s\b)`;
// everyday life, not research for this paper: in a part the student answered, a work story stays theirs. It never
// excuses a sentence that names scholarly work ("peer-reviewed articles on motivation, which we covered in lectures")
const EVERYDAY = /\b(?:flights?|hotels?|trips?|vacation|airfare|r[eé]sum[eé]s?|cover letters?|customers?|clients?|(?:customer|purchase|sales) orders?|tickets?|inventory|warehouse|shipments?|suppliers?|vendors?|invoices?|at work|at my job|for the job|for my job|on the job|for work|coworkers?|my boss|internship|patents?|steel|cheap(?:er|est)?|prices?|apartments?|recipes?|in class|during class|lectures?|exams?|quizz?(?:es)?|emails?|SKUs?)\b/i;

const SCHOLARLY = /\b(?:peer[- ]review\w*|scholar\w*|jstor|ebsco\w*|proquest|psycinfo|pubmed|library databases?|studies|articles)\b/i;
export const everyday = (x: string) => EVERYDAY.test(x) && !SCHOLARLY.test(x);

// who did it: the student ("I", "we", "my research"), or "the research" only as a process ("The research followed...")
const SUBJ = String.raw`(?:\b(?:I|we)(?:['’](?:ve|m|d|ll))?|\b(?:my|our)(?: own)? (?:research(?: process)?|search(?: process| strategy)?|process|approach|first step|method)|\bthe (?:research|search)(?: process| strategy)?(?= (?:followed|began|started|involved|included|consisted|relied)\b))`;
const STRONG_SUBJ = /\b(?:my|our)(?: own)? (?:research(?: process)?|search(?: process| strategy)?)\s+(?:\w+\s+){0,2}?(?:involved|included|consisted|began|started|meant|relied|focused|was|followed)\b/i;
// words that can sit between who and the action ("I have also", "I started by", "I am", "I worked with")
const GAP = String.raw`(?:\s+(?:have|has|had|am|is|are|was|were|been|be|also|then|first|next|initially|later|finally|carefully|mostly|primarily|mainly|simply|again|did|do|will|would|always|only|systematically|thoroughly|personally|began|begun|started|start|tried|went|continued|by|to|on|with|just|further|once|briefly|quickly)){0,4}`;
const ACT = String.raw`(?:search(?:ed|es|ing)?|use[ds]?|using|consult(?:ed|s|ing)?|quer(?:y|ied|ies|ying)|brows(?:e|ed|es|ing)|comb(?:ed|s|ing)?|look(?:ed|s|ing)?|turn(?:ed|s|ing)?|rel(?:y|ied|ies|ying)|start(?:ed|s|ing)?|beg(?:an|in|ins|inning|un)|r[au]n(?:s|ning)?|limit(?:ed|s|ing)?|narrow(?:ed|s|ing)?|filter(?:ed|s|ing)?|restrict(?:ed|s|ing)?|sort(?:ed|s|ing)?|screen(?:ed|s|ing)?|skim(?:med|s|ming)?|read(?:s|ing)?|(?:double-|cross-|re)?check(?:ed|s|ing)?|verif(?:y|ied|ies|ying)|review(?:ed|s|ing)?|gather(?:ed|s|ing)?|retriev(?:e|ed|es|ing)|collect(?:ed|s|ing)?|pull(?:ed|s|ing)?|f(?:ound|ind|inds|inding)|locat(?:e|ed|es|ing)|identif(?:y|ied|ies|ying)|select(?:ed|s|ing)?|ch(?:ose|oose|ooses|oosing|osen)|pick(?:ed|s|ing)?|download(?:ed|s|ing)?|access(?:ed|es|ing)?|enter(?:ed|s|ing)?|typ(?:e|ed|es|ing)|combin(?:e|ed|es|ing)|tr(?:y|ied|ies|ying)|explor(?:e|ed|es|ing)|went|go(?:es|ing)?|head(?:ed|s|ing)?|proofread(?:s|ing)?|edit(?:ed|s|ing)?|revis(?:e|ed|es|ing)|draft(?:ed|s|ing)?|ask(?:ed|s|ing)?|prompt(?:ed|s|ing)?|generat(?:e|ed|es|ing)|brainstorm(?:ed|s|ing)?|compil(?:e|ed|es|ing)|follow(?:ed|s|ing)?|involv(?:e|ed|es|ing)|includ(?:e|ed|es|ing)|consist(?:ed|s|ing)|conduct(?:ed|s|ing)?|exclud(?:e|ed|es|ing)|discard(?:ed|s|ing)?|ke(?:pt|ep|eps|eping)|plugg?(?:ed|s|ing)?|put|leaned|relied|work(?:ed|s|ing)?|organi[sz](?:e|ed|es|ing)|made sure|ma(?:ke|kes|king) sure|ensur(?:e|ed|es|ing)|confirm(?:ed|s|ing)?|got|get|obtain(?:ed|s|ing)?|built|buil(?:d|ds|ding)|creat(?:e|ed|es|ing)|record(?:ed|s|ing)?|track(?:ed|s|ing)?|cod(?:e|ed|es|ing)|group(?:ed|s|ing)?)`;
const SEARCH = String.raw`(?:search(?:ed|es|ing)?|quer(?:y|ied|ies|ying)|comb(?:ed|s|ing)?|brows(?:e|ed|es|ing)|scour(?:ed|s|ing)?|hunt(?:ed|s|ing)? (?:for|through|down)|look(?:ed|s|ing)? (?:for|through|up|into)|d(?:ug|ig|igging) (?:into|through))`;
const LIT = String.raw`(?:turn(?:ed|s|ing)? to|consult(?:ed|s|ing)?|review(?:ed|s|ing)?|survey(?:ed|s|ing)?|explor(?:e|ed|es|ing)|read(?:s|ing)?|d(?:ug|ig|igging|elved?|elving) (?:into|through)|went to|go(?:es|ing)? to)\s+(?:\w+\s+){0,2}?(?:the|scholarly|academic|research|existing|relevant|empirical|published|recent) literature\b`;
const CHECK = String.raw`(?:(?:double-|cross-|re-?)?check(?:ed|s|ing)?|verif(?:y|ied|ies|ying)|fact-check(?:ed|s|ing)?|screen(?:ed|s|ing)?|vet(?:ted|s|ting)?|proofread(?:s|ing)?|made sure|ensur(?:e|ed|es|ing))`;
const PICK = String.raw`(?:select(?:ed|s|ing)?|ch(?:ose|oose|ooses|oosing|osen)|pick(?:ed|s|ing)?|kept|ke(?:ep|eps|eping)|f(?:ound|ind|inds|inding)|locat(?:e|ed|es|ing)|gather(?:ed|s|ing)?|collect(?:ed|s|ing)?|compil(?:e|ed|es|ing)|organi[sz](?:e|ed|es|ing)|pull(?:ed|s|ing)?|got|obtain(?:ed|s|ing)?)`;
const DET = String.raw`(?:\s+(?:that|each|every|all|the|my|our|these|those|both|its|their|in-text|cited|quoted|chosen|selected|final|remaining|key|several|many|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|dozens|\d+|of)){0,3}`;

const CLAUSE_END = /;|,\s*(?:who|which|whereas|while|but|although)\b|\s(?:whereas|while|but|although)\s/i;
const restAfter = (x: string, m: RegExpMatchArray) => x.slice((m.index ?? 0) + m[0].length).split(CLAUSE_END)[0];

const ACTIVE = new RegExp(`${SUBJ}${GAP}\\s+${ACT}\\b`, "gi");
const SEARCH_BIB = new RegExp(`${SUBJ}${GAP}\\s+${SEARCH}\\b(?:\\s+\\S+){0,4}?\\s+(?:${BIB}${NOT_BIB_USE}|online|databases?)\\b`, "i");
const TURN_LIT = new RegExp(`${SUBJ}${GAP}\\s+${LIT}`, "i");
const CHECKED = new RegExp(`${SUBJ}${GAP}\\s+${CHECK}${DET}\\s+${BIB}\\b${NOT_BIB_USE}`, "i");
// "I found my sources", "I picked sources that were recent and credible"
const MY_SOURCES = new RegExp(`${SUBJ}${GAP}\\s+${PICK}\\s+(?:my|our|the) (?:sources|articles|studies|references|research)\\b${NOT_BIB_USE}`, "i");
const PICKED_BY = new RegExp(`${SUBJ}${GAP}\\s+${PICK}${DET}\\s+${BIB}\\b${NOT_BIB_USE}.*\\b(?:recent|credible|relevant|reliable|reputable|current|scholarly|authoritative|up-to-date|trustworthy)\\b`, "i");
const WHO = new RegExp(`${SUBJ}\\b`, "i");
const NOTES = new RegExp(`\\b(?:(?:took|take|takes|taking|organi[sz]ed|kept|compiled|sorted|coded|typed up)\\s+(?:\\w+\\s+){0,2}?notes|annotat(?:ed|ing))\\b`, "i");
const NARROWED = new RegExp(`${SUBJ}${GAP}\\s+(?:narrow|limit|filter|restrict|sort)(?:ed|s|ing)?\\s+(?:the |my |our )?(?:results|search(?:es)?|sources|articles|studies|list|it|them)\\b`, "i");
const REVISED = new RegExp(`${SUBJ}${GAP}\\s+(?:revis(?:e|ed|es|ing)|edit(?:ed|s|ing)|proofread(?:s|ing)?|rewr(?:ote|ite|ites|iting)|draft(?:ed|s|ing))\\b`, "i");
const REVISED_WHAT = /\b(?:drafts?|passes|in (?:two|three|several|multiple) rounds|(?:this|the|my|each|every) (?:paper|essay|journal|note|brief|assignment|draft|reflection|entry|entries))\b/i;
const BARE_STEP = /^(?:Searched|Used|Consulted|Queried|Browsed|Checked|Double-checked|Cross-checked|Verified|Narrowed|Filtered|Limited|Screened|Skimmed|Ran|Started|Began|Selected|Chose|Proofread|Revised|Compiled|Organized|Gathered)\b/;
// "Using Google Scholar, I found...", "Through JSTOR, I located...", "After reading several abstracts, I chose..."
const TOOL_FIRST = /^(?:Using|Through|With|Via|On|In|From|After|Before|Starting with|Beginning with|To find)\b([^,]{0,90}),\s*(?:I|we)\b/i;
// "My search terms were...", "Search terms included...", "Google Scholar was my main tool"
const TERMS = /\bsearch (?:terms?|strings?|quer(?:y|ies)|phrases?|keywords?)\s+(?:were|was|included|consisted|used|like|such as|:)/i;
const MY_TOOL = /\b(?:was|were|became|served as|remained)\s+(?:my|our)\s+(?:\w+\s+){0,2}?(?:tool|source|database|resource|starting point|search engine|go-to|first stop)\b/i;
// passives about this paper's own sources
const P_CHECK = new RegExp(`\\b(?:each|every|all|the|my|our|these|both)(?:\\s+(?:of the|one of the|in-text|cited|final|remaining))?\\s+${BIB}\\b(?!\\s+of\\b)(?:\\s+(?!(?:was|were|has|have|had|is|are)\\b)\\S+){0,3}\\s+(?:was|were|has been|have been|had been|is|are)\\s+(?:\\w+ly\\s+)?(?:double-|cross-|re-?)?(?:checked|verified|confirmed|screened|vetted|fact-checked|proofread|reviewed|read|matched)\\b`, "i");
const P_PICK = new RegExp(`(?:^|\\b(?:the|my|our|these|all|each|every|most|both)\\s+)(?:(?:final|remaining|chosen|selected|scholarly|academic)\\s+)?(?:sources|articles|studies|references|readings)\\s+(?:were|was|have been|had been)\\s+(?:\\w+ly\\s+)?(?:selected|chosen|picked|gathered|found|located|evaluated|screened|identified|collected|compiled|organized|kept|retained|included|excluded)\\b`, "i");
const P_FIND = /\b(?:was|were|has been|have been|had been|is|are)\s+(?:\w+ly\s+)?(?:conducted|carried out|done|performed|located|found|gathered|retrieved|identified|selected|chosen|collected|obtained|pulled|drawn|screened|filtered|limited|narrowed|sourced|searched|consulted|queried|used|accessed)\b/i;
// "...by the historian", "...by two coders": someone else did it ("by searching", "by me" are this paper's own)
export const OTHER_DOER = /\bby\s+(?!me\b|us\b|myself\b|\w+ing\b|relevance\b|recency\b|date\b|theme\b|topic\b)\w+/i;
export const THIRD_PARTY = /\b(?:the authors?|researchers|the reviewers?|coders|participants|meta-analys[ie]s|systematic review|their (?:review|study|search))\b/i;
export const CITE = /\((?=[^()]*\))[^()]*\b\d{4}[a-z]?\b|\bet al\.|\p{Lu}[\p{L}'’-]{1,60}\s{1,9}\(\d{4}/u;
const THIS_PAPER = /\bthis (?:paper|journal|essay|note|brief|report|assignment|project)\b/i;

/** The text without its [bracketed] spots: from each "[" to the next "]". (A loop: a regex tries again from every "[".) (pure) */
export function withoutBrackets(t: string): string {
  let out = "";
  let at = 0;
  for (let open = t.indexOf("["); open >= 0; open = t.indexOf("[", at)) {
    const close = t.indexOf("]", open);
    if (close < 0) break;
    out += `${t.slice(at, open)} `;
    at = close + 1;
  }
  return out + t.slice(at);
}

/** Does this sentence state a research step as fact? `prev` is the sentence before it in the same paragraph (a
 *  passive right after a cited study is about that study). (pure) */
export function isProcess(sentence: string, prev = ""): boolean {
  const x = withoutBrackets(sentence).replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (!x || everyday(x)) return false;
  for (const m of x.matchAll(ACTIVE)) if (hasTool(restAfter(x, m))) return true;
  const who = x.search(WHO); // (anything after the first "I" counts)
  if (SEARCH_BIB.test(x) || TURN_LIT.test(x) || CHECKED.test(x) || MY_SOURCES.test(x) || PICKED_BY.test(x) || NARROWED.test(x) || (who >= 0 && NOTES.test(x.slice(who)))) return true;
  if (STRONG_SUBJ.test(x) && (hasTool(x) || BIB_WORD.test(x))) return true;
  const rev = x.match(REVISED);
  if (rev && REVISED_WHAT.test(restAfter(x, rev))) return true;
  const first = x.match(TOOL_FIRST);
  if (first && hasTool(first[1])) return true;
  if (BARE_STEP.test(x) && hasTool(x)) return true;
  if (TERMS.test(x) || (MY_TOOL.test(x) && hasTool(x))) return true;
  // passives: only when nobody else is the doer and no cited study is being described
  const ours = !OTHER_DOER.test(x) && !THIRD_PARTY.test(x) && !CITE.test(x) && (THIS_PAPER.test(x) || !CITE.test(prev));
  if (ours && (P_CHECK.test(x) || P_PICK.test(x))) return true;
  if (ours && P_FIND.test(x) && hasTool(x)) return true;
  return false;
}

// ---- what the student told Milo ----

const STOP = new Set("the and for with from that this then than into onto over after before about also have has had was were are been being which who whom what when where while their them they our ours your yours his her its not but all any each every some most more very just only such".split(" "));
const words = (x: string) => (x.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
/** The sentence says what the student said: most of its words are in one of their sentences, and every tool it names
 *  is one they named. Only that sentence is theirs; a made-up one beside it is still made up. (pure) */
function studentSaid(sentence: string, experience: string): boolean {
  if (!experience.trim()) return false;
  const exp = experience.toLowerCase();
  const tools = [...sentence.matchAll(new RegExp(TOOL.source, "gi"))].map((m) => m[0].toLowerCase());
  if (tools.some((t) => !exp.includes(t))) return false;
  const mine = words(sentence);
  if (!mine.length) return false;
  return unitsOf(experience).some((u) => {
    const theirs = new Set(words(u.text));
    return mine.filter((w) => theirs.has(w)).length / mine.length >= 0.6;
  });
}

/** The text with a source's quoted words blanked out, every other character where it was: "I searched for months" in
 *  a quote is the speaker's, not the student's. (pure) */
export const withoutQuotes = (t: string) => t.replace(/(?<!\d)"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, (m) => `"${"-".repeat(m.length - 2)}"`);
type Claim = (sentence: string, prev: string) => boolean;
/** The sentences `claim` says are the student's own doings and the student never said. (pure) */
export function unsaid(t: string, said: string, claim: Claim): Unit[] {
  const bare = withoutQuotes(t);
  let prev = "";
  return unitsOf(t).filter((u) => {
    const before = u.prev && prev;
    prev = bare.slice(u.at, u.end);
    // (a sentence already marked with the note before it is left alone)
    return !t.slice(0, u.at).endsWith(PROCESS_NOTE_BEFORE) && !u.text.startsWith(PROCESS_NOTE_BEFORE.trim()) && claim(prev, before) && !studentSaid(u.text, said);
  });
}
/** Sentences that state a research step as fact when the student never gave it. (pure) */
export const madeUpProcess = (t: string, experience = ""): string[] => unsaid(t, experience, isProcess).map((u) => u.text);

/** The yellow highlight around a research step Milo can't know. Starts with "[CHECK:" so the doc highlights the whole
 *  thing (paperFormat MARKER), and it counts as a spot the student must look at. */
export const PROCESS_CHECK = "[CHECK: Milo can't know how you did your research. Keep this only if it's true, or replace it with what you actually did: ";
/** Every highlighted research step in a text; group 1 is the sentence exactly as written. */
export const PROCESS_CHECKED = /\[CHECK: Milo can't know how you did your research\. Keep this only if it's true, or replace it with what you actually did: ([^\]]*)\]/g;
// a sentence that has its own brackets can't go inside one: the note goes just before it instead
export const PROCESS_NOTE_BEFORE = "[CHECK: Milo can't know how you did your research. Keep the next sentence only if it's true, or replace it with what you actually did.] ";
/** How many research steps are highlighted for the student. (pure) */
export const processChecks = (t: string) => (t.match(PROCESS_CHECKED) ?? []).length + t.split(PROCESS_NOTE_BEFORE).length - 1;
/** The text a reader should still treat as stated fact: every real highlight (exactly one sentence inside a
 *  wrapper, or the one sentence right after a note) is taken out; a wrapper that hides more than one sentence is
 *  opened up so what it hides still counts. For the bench. (pure) */
export function asStatedFact(t: string): string {
  let out = t.replace(PROCESS_CHECKED, (_m, inner: string) => (unitsOf(inner).length === 1 ? " " : ` ${inner} `));
  for (let at = out.indexOf(PROCESS_NOTE_BEFORE); at >= 0; at = out.indexOf(PROCESS_NOTE_BEFORE)) {
    const rest = out.slice(at + PROCESS_NOTE_BEFORE.length);
    const next = unitsOf(rest)[0];
    out = `${out.slice(0, at)} ${next ? rest.slice(next.end) : rest}`;
  }
  return out;
}
/** The text with the highlights taken off: exactly what the writer wrote. (pure) */
export const unhighlightProcess = (t: string) => t.replace(PROCESS_CHECKED, "$1").split(PROCESS_NOTE_BEFORE).join("");

/** Each of these sentences gets a yellow [CHECK: ...] highlight around it, kept word for word. Nothing is ever
 *  removed or reworded, so every citation and claim stays. (pure) */
export function highlight(t: string, units: Unit[]): string {
  let out = t;
  for (const u of [...units].sort((a, b) => b.at - a.at)) {
    const s = out.slice(u.at, u.end);
    out = /[[\]]/.test(s) ? `${out.slice(0, u.at)}${PROCESS_NOTE_BEFORE}${s}${out.slice(u.end)}` : `${out.slice(0, u.at)}${PROCESS_CHECK}${s}]${out.slice(u.end)}`;
  }
  return out;
}
export const leaveProcessForStudent = (t: string, experience = ""): string => highlight(t, unsaid(t, experience, isProcess));

/** What Milo tells the student about highlighted research steps (separate from their own-example spots). (pure) */
export const stepsLine = (n = 0) => (n ? ` ${n === 1 ? "One research step is" : `${n} research steps are`} highlighted in yellow: keep each only if it's true, or replace it with what you actually did.` : "");
