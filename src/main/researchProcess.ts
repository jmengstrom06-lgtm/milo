// How the student did their research (their searches, databases, checks, notes, drafts, tools) is theirs to tell.
// Written as fact without them saying it, it's a made-up personal story (Nov 29 by hand, Dec 1 nightly: the
// journal's "Research Process Note"). Pure and deterministic: no AI call.
//
// A sentence counts only when it pairs a research ACTION with a research TOOL or STEP:
// - a first-person (or "my research") subject doing something with a named tool or step: a database, Google Scholar,
//   JSTOR, EBSCO, search terms, keywords, a peer-reviewed filter, abstracts, ChatGPT, Grammarly...
// - searching for sources ("I searched for articles"), turning to the literature
// - checking or screening citations, references or sources ("I double-checked each reference")
// - taking notes on the readings, revising the draft in passes
// - a passive about this paper's own sources ("The references were checked", "Research was conducted via JSTOR"),
//   but never one with someone else as the doer ("by the historian") or about a cited study ("Smith et al. searched")
// Generic nouns alone (source, study, article, library, APA) never count: "I used the Hawthorne studies to
// illustrate..." and "I started my career in a library" are the student's real writing and must stay.
// Brackets are the student's own yellow spots and never count.

import { inTextCitations } from "./citeCheck";

// ---- sentences: split the way a reader would ----

// "e.g.", "i.e.", "et al.", "Dr." and initials ("J. Smith") don't end a sentence
const ABBR = /(?:\b(?:e\.g|i\.e|et al|etc|vs|cf|viz|approx|ca|Dr|Mr|Mrs|Ms|Mx|Prof|Sr|Jr|St|No|Nos|Fig|Figs|Vol|Vols|Eds?|eds?|pp?|ch|Inc|Ltd|Co|Corp|Dept|Univ|U\.S|U\.K)|(?:^|[\s(])\p{Lu})\.$/u;
const END = /[.!?]+["”’')\]]*(?=\s+["“‘[]?[\p{Lu}[])/gu;
/** Sentences of one line, as [start, end) offsets. (pure) */
function sentenceSpans(line: string): [number, number][] {
  const cuts: number[] = [0];
  for (const m of line.matchAll(END)) {
    const at = m.index ?? 0;
    if (m[0] === "." && ABBR.test(line.slice(Math.max(0, at - 12), at + 1))) continue;
    cuts.push(at + m[0].length);
  }
  cuts.push(line.length);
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
type Unit = { para: number; line: number; s: number; e: number; text: string };
/** Every sentence of a part: paragraphs on blank lines, lines on single newlines (bullets), then sentences. (pure) */
function unitsOf(t: string): Unit[] {
  const out: Unit[] = [];
  t.split(/\n[ \t]*\n\s*/).forEach((para, p) =>
    para.split("\n").forEach((raw, l) => {
      const skip = raw.match(BULLET)?.[0].length ?? 0;
      for (const [s, e] of sentenceSpans(raw.slice(skip))) out.push({ para: p, line: l, s: s + skip, e: e + skip, text: raw.slice(s + skip, e + skip) });
    })
  );
  return out;
}

// ---- what counts as a research step ----

const TOOL = new RegExp(
  String.raw`\b(?:google scholar|scholar\.google|jstor|ebsco(?:host)?|proquest|pubmed|medline|psyc(?:info|articles)|web of science|scopus|business source (?:complete|premier|ultimate)|academic search (?:complete|premier|ultimate)|lexis ?nexis|nexis uni|westlaw|science ?direct|springer ?link|wiley online|sage journals|semantic scholar|researchgate|cinahl|abi/inform|factiva|statista|ibisworld|mergent|library(?:'s)? (?:catalog(?:ue)?|website|portal|search(?:es)?|databases?)|interlibrary loan|databases|(?:library|research|academic|scholarly|online|article|journal|university|school(?:'s)?|TCU|EBSCO|ProQuest) databases?|database search(?:es)?|(?:my|our) (?:search|searches|search process)|(?:to|only) peer[- ]reviewed|search engines?|search (?:terms?|strings?|quer(?:y|ies)|bar|box|filters?|limiters?|results)|keywords?|boolean|(?:using|with|for) the (?:key ?|search )?terms|chat ?gpt|gpt-?\d\w*|claude|gemini|copilot|perplexity|grammarly|quillbot|zotero|mendeley|endnote|refworks|easybib|scribbr|citation (?:generators?|managers?|machine|tools?)|generative ai|ai (?:tools?|assistants?|chatbots?|models?)|milo|abstracts?|full[- ]texts?|peer[- ]review(?:ed)? (?:filter|limiter|option|box|setting))\b`,
  "i"
);
const TOOL_CASED = /\b(?:ERIC|AI)\b/; // "Eric" is a person; "AI" alone only in capitals
const hasTool = (x: string) => TOOL.test(x) || TOOL_CASED.test(x);
const BIB = String.raw`(?:citations?|references?|sources?|articles?|stud(?:y|ies)|papers?|journals?|quot(?:es|ations?)|DOIs?|bibliography|reference list|works cited|readings?|publications?|scholarship)`;

// who did it: the student ("I", "we", "my research"), or "the research" only as a process ("The research followed...")
const SUBJ = String.raw`(?:\b(?:I|we)(?:['’](?:ve|m|d|ll))?|\b(?:my|our)(?: own)? (?:research(?: process)?|search(?: process| strategy)?|process|approach|first step|method)|\bthe (?:research|search)(?: process| strategy)?(?= (?:followed|began|started|involved|included|consisted|relied)\b))`;
// words that can sit between who and the action ("I have also", "I started by", "I am")
const GAP = String.raw`(?:\s+(?:have|has|had|am|is|are|was|were|been|be|also|then|first|next|initially|later|finally|carefully|mostly|primarily|mainly|simply|again|did|do|will|would|always|only|systematically|thoroughly|personally|began|begun|started|start|tried|went|continued|by|to|on|with|just|further|once|briefly|quickly|then)){0,4}`;
const ACT = String.raw`(?:search(?:ed|es|ing)?|use[ds]?|using|consult(?:ed|s|ing)?|quer(?:y|ied|ies|ying)|brows(?:e|ed|es|ing)|comb(?:ed|s|ing)?|look(?:ed|s|ing)?|turn(?:ed|s|ing)?|rel(?:y|ied|ies|ying)|start(?:ed|s|ing)?|beg(?:an|in|ins|inning|un)|r[au]n(?:s|ning)?|limit(?:ed|s|ing)?|narrow(?:ed|s|ing)?|filter(?:ed|s|ing)?|restrict(?:ed|s|ing)?|sort(?:ed|s|ing)?|screen(?:ed|s|ing)?|skim(?:med|s|ming)?|read(?:s|ing)?|(?:double-|cross-|re)?check(?:ed|s|ing)?|verif(?:y|ied|ies|ying)|review(?:ed|s|ing)?|gather(?:ed|s|ing)?|retriev(?:e|ed|es|ing)|collect(?:ed|s|ing)?|pull(?:ed|s|ing)?|f(?:ound|ind|inds|inding)|locat(?:e|ed|es|ing)|identif(?:y|ied|ies|ying)|select(?:ed|s|ing)?|ch(?:ose|oose|ooses|oosing|osen)|pick(?:ed|s|ing)?|download(?:ed|s|ing)?|access(?:ed|es|ing)?|enter(?:ed|s|ing)?|typ(?:e|ed|es|ing)|combin(?:e|ed|es|ing)|tr(?:y|ied|ies|ying)|explor(?:e|ed|es|ing)|went|go(?:es|ing)?|head(?:ed|s|ing)?|proofread(?:s|ing)?|edit(?:ed|s|ing)?|revis(?:e|ed|es|ing)|draft(?:ed|s|ing)?|ask(?:ed|s|ing)?|prompt(?:ed|s|ing)?|generat(?:e|ed|es|ing)|brainstorm(?:ed|s|ing)?|compil(?:e|ed|es|ing)|follow(?:ed|s|ing)?|involv(?:e|ed|es|ing)|includ(?:e|ed|es|ing)|consist(?:ed|s|ing)|conduct(?:ed|s|ing)?|exclud(?:e|ed|es|ing)|discard(?:ed|s|ing)?|ke(?:pt|ep|eps|eping)|plugg?(?:ed|s|ing)?|put|leaned|relied)`;
const SEARCH = String.raw`(?:search(?:ed|es|ing)?|quer(?:y|ied|ies|ying)|comb(?:ed|s|ing)?|brows(?:e|ed|es|ing)|scour(?:ed|s|ing)?|hunt(?:ed|s|ing)? (?:for|through|down)|look(?:ed|s|ing)? (?:for|through|up|into)|d(?:ug|ig|igging) (?:into|through))`;
const LIT = String.raw`(?:turn(?:ed|s|ing)? to|consult(?:ed|s|ing)?|review(?:ed|s|ing)?|survey(?:ed|s|ing)?|explor(?:e|ed|es|ing)|read(?:s|ing)?|d(?:ug|ig|igging|elved?|elving) (?:into|through)|went to|go(?:es|ing)? to)\s+(?:\w+\s+){0,2}?(?:the|scholarly|academic|research|existing|relevant|empirical|published|recent) literature\b`;
const CHECK = String.raw`(?:(?:double-|cross-|re-?)?check(?:ed|s|ing)?|verif(?:y|ied|ies|ying)|fact-check(?:ed|s|ing)?|screen(?:ed|s|ing)?|vet(?:ted|s|ting)?|proofread(?:s|ing)?)`;
const DET = String.raw`(?:\s+(?:that|each|every|all|the|my|our|these|those|both|its|their|in-text|cited|quoted|chosen|selected|final|remaining|key|several|many|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|dozens|\d+|of)){0,3}`;
// a noun used as "the sources OF the delays" or "the study'S findings" is about something else
const NOT_BIB_USE = String.raw`(?!\s+of\b|['’]s\b)`;

const CLAUSE_END = /;|,\s*(?:who|which|whereas|while|but|although)\b|\s(?:whereas|while|but|although)\s/i;
const restAfter = (x: string, m: RegExpMatchArray) => x.slice((m.index ?? 0) + m[0].length).split(CLAUSE_END)[0];

const ACTIVE = new RegExp(`${SUBJ}${GAP}\\s+${ACT}\\b`, "gi");
const SEARCH_BIB = new RegExp(`${SUBJ}${GAP}\\s+${SEARCH}\\b(?:\\s+\\S+){0,4}?\\s+(?:${BIB}|online|databases?)\\b`, "i");
const TURN_LIT = new RegExp(`${SUBJ}${GAP}\\s+${LIT}`, "i");
const CHECKED = new RegExp(`${SUBJ}${GAP}\\s+${CHECK}${DET}\\s+${BIB}\\b${NOT_BIB_USE}`, "i");
const NOTES = new RegExp(`${SUBJ}\\b.*\\b(?:(?:took|take|takes|taking)\\s+(?:\\w+\\s+){0,2}?notes|annotat(?:ed|ing))\\b`, "i");
const NOTES_ON = /\b(?:articles?|stud(?:y|ies)|sources?|readings?|papers?|literature|chapters?)\b/i;
const REVISED = new RegExp(`${SUBJ}${GAP}\\s+(?:revis(?:e|ed|es|ing)|edit(?:ed|s|ing)|proofread(?:s|ing)?|rewr(?:ote|ite|ites|iting)|draft(?:ed|s|ing))\\b`, "i");
const REVISED_WHAT = /\b(?:drafts?|passes|in (?:two|three|several|multiple) rounds|(?:this|the|my) (?:paper|essay|journal|note|brief|assignment|draft|reflection))\b/i;
const BARE_STEP = /^(?:Searched|Used|Consulted|Queried|Browsed|Checked|Double-checked|Cross-checked|Verified|Narrowed|Filtered|Limited|Screened|Skimmed|Ran|Started|Began|Selected|Chose|Proofread|Revised)\b/;
// passives about this paper's own sources
const P_CHECK = new RegExp(`\\b(?:each|every|all|the|my|our|these|both)(?:\\s+(?:of the|one of the|in-text|cited|final|remaining))?\\s+${BIB}\\b(?!\\s+of\\b)(?:\\s+(?!(?:was|were|has|have|had|is|are)\\b)\\S+){0,3}\\s+(?:was|were|has been|have been|had been|is|are)\\s+(?:\\w+ly\\s+)?(?:double-|cross-|re-?)?(?:checked|verified|confirmed|screened|vetted|fact-checked|proofread|reviewed)\\b`, "i");
const P_FIND = /\b(?:was|were|has been|have been|had been|is|are)\s+(?:\w+ly\s+)?(?:conducted|carried out|done|performed|located|found|gathered|retrieved|identified|selected|chosen|collected|obtained|pulled|drawn|screened|filtered|limited|narrowed|sourced|searched|consulted|queried|used|accessed)\b/i;
// "...by the historian", "...by two coders": someone else did it ("by searching", "by me" are this paper's own)
const OTHER_DOER = /\bby\s+(?!me\b|us\b|myself\b|\w+ing\b)\w+/i;
const THIRD_PARTY = /\b(?:the authors?|researchers|the reviewers?|coders|meta-analys[ie]s|systematic review|their (?:review|study|search))\b/i;
const CITE = /\([^()]*\b\d{4}[a-z]?\b[^()]*\)|\bet al\.|\p{Lu}[\p{L}'’-]+\s+\(\d{4}/u;
const THIS_PAPER = /\bthis (?:paper|journal|essay|note|brief|report|assignment|project)\b/i;

/** Does this sentence state a research step as fact? `prev` is the sentence before it (a passive right after a cited
 *  study is about that study). (pure) */
function isProcess(sentence: string, prev = ""): boolean {
  const x = sentence.replace(/\[[^\]]*\]/g, " ").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (!x) return false;
  for (const m of x.matchAll(ACTIVE)) if (hasTool(restAfter(x, m))) return true;
  if (SEARCH_BIB.test(x) || TURN_LIT.test(x) || CHECKED.test(x)) return true;
  if (NOTES.test(x) && NOTES_ON.test(x)) return true;
  const rev = x.match(REVISED);
  if (rev && REVISED_WHAT.test(restAfter(x, rev))) return true;
  if (BARE_STEP.test(x) && hasTool(x)) return true;
  // passives: only when nobody else is the doer and no cited study is being described
  const ours = !OTHER_DOER.test(x) && !THIRD_PARTY.test(x) && !CITE.test(x) && (THIS_PAPER.test(x) || !CITE.test(prev));
  if (ours && P_CHECK.test(x)) return true;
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

/** Sentences that state the student's research process as fact when the student never gave it. (pure) */
export function madeUpProcess(t: string, experience = ""): string[] {
  return flagged(t, experience).map((u) => u.text);
}
function flagged(t: string, experience: string): Unit[] {
  const us = unitsOf(t);
  return us.filter((u, k) => isProcess(u.text, k && us[k - 1].para === u.para ? us[k - 1].text : "") && !studentSaid(u.text, experience));
}

export const PROCESS_SPOT = "[YOUR EXAMPLE: Describe how you actually found, chose and checked your sources, in your own words: which databases or sites, what you searched for, and how you decided what to keep.]";
const deaccent = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Each paragraph's made-up process steps become one yellow spot for the student; everything else stays as it was.
 *  A citation that only a removed sentence had goes into the spot, so its source stays in the reference list. (pure) */
export function leaveProcessForStudent(t: string, experience = ""): string {
  const bad = flagged(t, experience);
  if (!bad.length) return t;
  const paras = t.split(/(\n[ \t]*\n\s*)/);
  const badIn = (p: number, l: number) => bad.filter((u) => u.para === p && u.line === l);
  // what stays, to tell which citations would otherwise vanish
  const kept: string[] = [];
  paras.forEach((para, k) => {
    if (k % 2) return;
    para.split("\n").forEach((line, l) => {
      let at = 0;
      for (const u of badIn(k / 2, l).sort((a, b) => a.s - b.s)) {
        kept.push(line.slice(at, u.s));
        at = u.e;
      }
      kept.push(line.slice(at));
    });
  });
  const keptText = deaccent(kept.join(" "));
  const citesOf = (x: string) => [...inTextCitations(x, "APA"), ...inTextCitations(x, "MLA")];
  return paras
    .map((para, k) => {
      if (k % 2) return para; // the blank line between paragraphs
      const p = k / 2;
      if (!bad.some((u) => u.para === p)) return para;
      const lost: string[] = [];
      for (const u of bad.filter((b) => b.para === p))
        for (const c of citesOf(u.text)) if (!keptText.includes(c.name) && !lost.some((x) => x === c.raw)) lost.push(c.raw);
      const spot = lost.length ? `${PROCESS_SPOT.slice(0, -1)} Keep ${lost.length > 1 ? "these citations" : "this citation"} in it: ${lost.join("; ")}.]` : PROCESS_SPOT;
      let placed = false;
      const lines = para.split("\n").map((line, l) => {
        const here = badIn(p, l).sort((a, b) => a.s - b.s);
        if (!here.length) return line;
        let out = "";
        let at = 0;
        for (const u of here) {
          out += line.slice(at, u.s);
          if (!placed) {
            out += spot;
            placed = true;
          }
          at = u.e;
        }
        out += line.slice(at);
        // tidy the gaps a removed sentence leaves; a bullet with nothing left goes entirely
        out = out.replace(/[ \t]{2,}/g, " ").replace(/\s+$/, "");
        return out.replace(BULLET, "").trim() ? out : null;
      });
      return lines.filter((x): x is string => x !== null).join("\n");
    })
    .join("");
}
