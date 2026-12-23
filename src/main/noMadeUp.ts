// Milo never states what the student did, read, chose, felt or learned unless the student said it. Two layers, both
// plain code (no AI call):
//  1. A part that asks how the student worked is never handed to the writer: asksOwnProcess finds it, ownProcessSpec
//     adds the question, processSpot is what goes in the paper when they skip it.
//  2. In every other part, an "I did" / "we did" sentence with no answer behind it is highlighted (madeUpOwn).
// Sentence splitting, research steps and the highlight itself live in researchProcess.ts.

import { CITE, everyday, highlight, isProcess, OTHER_DOER, THIRD_PARTY, unhighlightProcess, unsaid, withoutQuotes } from "./researchProcess";

type PartLike = { heading: string; goal: string; components: string[]; words: number; sources: number; experience: boolean };
type Asks = Pick<PartLike, "heading" | "goal" | "components">;

// ---- 1. the part about the student's own process ----

// "how you found and checked your sources", "the databases and keywords you used", "your revision process"
const WORKED = String.raw`(?:f[io]u?nd|search(?:ed)?|locate[sd]?|cho(?:o?se|sen)|select(?:ed)?|pick(?:ed)?|check(?:ed)?|verif(?:y|ied)|evaluated?|vet(?:ted)?|gather(?:ed)?|collect(?:ed)?|research(?:ed)?|revised?|edit(?:ed)?|draft(?:ed)?|wr(?:ote|ite)|cited?)`;
const PAPER = String.raw`(?:sources?|references|articles|studies|citations?|databases?|keywords|search terms|drafts?|(?:this|the|your) (?:paper|essay|assignment|journal|report|research))`;
const AI = String.raw`(?:AI|ChatGPT|Grammarly|generative AI|artificial intelligence)`;
const ASK = [
  String.raw`\b(?:how|why|where|which) (?:\w+ ){0,3}?(?:did )?you (?:\w+ ){0,2}?${WORKED}\b[^.;]{0,50}?\b${PAPER}\b`,
  String.raw`\b(?:databases?|keywords|search terms|search engines)\b[^.;]{0,30}?\byou (?:used|searched|chose)\b`,
  String.raw`\byour (?:own )?(?:(?:re)?search|writing|revision|editing|drafting) (?:process|strategy|steps)\b`,
  String.raw`\bwhat you (?:did|learned|changed)\b[^.;]{0,40}?\b(?:while|when|during|after|for) (?:\w+ )?(?:research(?:ing)?|writing|drafting|revis(?:ing|ion)|peer review|this (?:paper|essay|assignment|journal))\b`,
  String.raw`\b(?:how|whether|where|if) (?:and \w+ )?you used (?:\w+ ){0,3}?${AI}\b`,
  String.raw`\b(?:disclose|acknowledge|declare|document) (?:any |all |your )*(?:use of )?${AI}\b`,
  String.raw`\bhow (?:the |your )?(?:sources|references) were (?:\w+ly )?(?:found|located|chosen|selected|checked|verified|evaluated)\b`,
].map((x) => new RegExp(x, "i"));
const asks = (x: string) => ASK.some((r) => r.test(x));
// a heading that can only be that part ("Research process note", "AI use statement")
const OWN_HEADING = /^(?:(?:a|my|your|short|brief) )*(?:(?:research|search|writing|revision|drafting) process (?:note|memo|reflection|statement|log|narrative)|(?:generative )?AI (?:use |usage |tools? |disclosure )*(?:statement|disclosure|note|log|acknowledge?ment))s?$/i;
const PROCEDURE = /^(?:lab |experimental )?(?:procedures?|methods?|materials and methods)$/i;
const YOU_DID = /\b(?:what you (?:actually )?did|how you (?:did|set up|ran|carried out|performed|measured)|the steps you (?:took|followed))\b/i;
// a goal with a second job in it ("... and summarize the six topics") is an ordinary part
const TASKS = /[.;]\s+|,?\s+(?:and|then|also)\s+(?=(?:then |also )?(?:summari|synthesi|explain|argue|recommend|analy[sz]|compare|apply|connect|discuss|evaluate |describe|identify|define|propose|plan )\w*)/i;
const MORE_OF_IT = /\b(?:why|what|how|where|which) (?:\w+ )?you\b|\bthem\b/i;

/** Does this part ask how the STUDENT worked? When unsure it's an ordinary part (the net below still reads it). (pure) */
export function asksOwnProcess(p: Asks): boolean {
  const you = (x: string) => x.replace(/\bmy\b/gi, "your").replace(/\bI\b/g, "you");
  const heading = you(p.heading).replace(/^(?:part|section)?\s*\d*\s*[:.)-]\s*/i, "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (OWN_HEADING.test(heading) || asks(heading)) return true;
  const goal = you(p.goal);
  if (PROCEDURE.test(heading.split(":")[0].trim()) && YOU_DID.test(`${heading} ${goal}`)) return true;
  const tasks = goal.split(TASKS).filter((x) => x.trim());
  if (tasks.length && asks(tasks[0]) && tasks.every((x) => asks(x) || MORE_OF_IT.test(x))) return true;
  // the ask is in the required structure: only when that's all (or most of) what the part is
  return p.components.filter((c) => asks(you(c))).length * 2 > p.components.length;
}

type Question = { id: string; question: string; hint: string; part: string };
/** The spec with every such part set right, whatever the model returned: it needs the student, needs no sources, and
 *  has its question. (pure) */
export function ownProcessSpec<S extends { parts: PartLike[]; questions: Question[] }>(spec: S): S {
  if (!spec.parts.some(asksOwnProcess)) return spec;
  const questions = [...spec.questions];
  const parts = spec.parts.map((p, i) => {
    if (!asksOwnProcess(p)) return p;
    if (!questions.some((q) => forPart(q, p))) {
      const sources = /\b(?:sources?|references|articles|databases|(?:re)?search)\b/i.test(`${p.heading} ${p.goal} ${p.components.join(" ")}`);
      questions.push({
        id: `own_process_${i}`,
        question: sources ? "How did you find and check your sources?" : `What did you do for "${p.heading}"? Tell it in your own words.`,
        hint: "Only you know this, so Milo won't write it for you. Skip it and it stays a marked spot.",
        part: p.heading,
      });
    }
    return { ...p, experience: true, sources: 0 };
  });
  return { ...spec, parts, questions };
}
/** Is this question about that process part? A general one ("all") is about something else. (pure) */
export const forPart = (q: Pick<Question, "part">, p: Pick<PartLike, "heading">) => q.part.trim().toLowerCase() === p.heading.trim().toLowerCase();

/** How many sources to find for a part: none for the student's own process. (pure) */
export const needsSources = (p: PartLike, perPart: number): number => (asksOwnProcess(p) ? 0 : Math.max(p.sources, perPart));

/** What goes in the paper instead of that part: one yellow spot, with what MILO did, labeled as Milo's. (pure) */
export function processSpot(p: Pick<PartLike, "heading" | "goal">, milo?: { searches: string[]; kept: number }): string {
  const plain = (x: string) => x.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
  const ask = plain(p.goal || p.heading).replace(/[.\s]*$/, ".");
  const did = milo?.searches.length ? ` For reference, here is what Milo did, not what you did: Milo searched scholarly databases for ${milo.searches.map((s) => `"${plain(s)}"`).join("; ")}${milo.kept ? `, kept ${milo.kept} source${milo.kept === 1 ? "" : "s"} that fit` : ""} and drafted the other parts. Use it only if it matches how you worked, and say so if your course allows AI for that.` : "";
  return `[YOUR EXAMPLE: This part is yours to write, in your own words, because only you know how you worked. It asks for: ${ask}${did}]`;
}

// ---- 2. the net: what the student did, stated as fact ----

const ED = String.raw`(?!(?:need|proceed|succeed|exceed|indeed|heed|feed|speed|breed|embed|hundred|shed)\b)\p{L}+ed`;
const IRREGULAR = "was|were|had|did|didn't|went|began|came|became|saw|took|got|made|found|kept|chose|wrote|spent|met|felt|thought|knew|learnt|brought|bought|built|caught|dealt|drew|drove|fell|fought|gave|grew|held|heard|laid|led|left|lent|lost|meant|paid|ran|rewrote|rode|rose|said|sat|sent|shot|slept|sold|sought|spoke|stood|stuck|swam|swept|taught|told|threw|tore|understood|woke|won|wore|broke|split|couldn't find|could not find";
const DONE = "been|done|gone|come|seen|taken|gotten|chosen|written|given|grown|known|driven|spoken|fallen|always|never|read|put|set";
const PAST = `(?:${ED}|${IRREGULAR})`;
const LY = String.raw`(?:(?:\p{L}+ly|also|then|first|next|later|once|often|always|never|just|still|even|soon|again|almost|both|all|each|myself|ourselves|too)\s+){0,3}`;
const ASIDE = String.raw`(?:,[^,]{1,40},)?`;
const re = (x: string, f = "iu") => new RegExp(x, f);
const OWN = [
  // I began, we measured, I've struggled, my partner and I built, "Only then did I realize"
  re(String.raw`\b(?:I|we)${ASIDE}(?:'ve|'d|\s+(?:have|had)(?:n't|\s+not)?)?\s+${LY}${PAST}\b`),
  re(String.raw`\b(?:I|we)(?:'ve|\s+have(?:n't|\s+not)?)\s+${LY}(?:${DONE})\b`),
  re(String.raw`\bI\s+${LY}(?:read|put|set|cut|hit|quit|let)\b`),
  re(String.raw`\bdid\s+I\b`),
  // my search turned up, my first drafts leaned, our group met
  re(String.raw`\bmy\s+(?!(?:\p{L}+\s+)?(?:argument|claim|thesis|point|recommendation|view|opinion)\b)(?:[\p{L}'-]+\s+){1,3}?${LY}${PAST}\b`),
  re(String.raw`\bour\s+(?:[\p{L}'-]+\s+){0,2}?(?:groups?|teams?|class|lab|research|search(?:es)?|process|sources|notes|drafts?|experiment|data|samples?|trials?|survey|results|measurements|project|partner|approach|method|meetings?)\s+${LY}${PAST}\b`),
  // the research followed three stages
  re(String.raw`\bthe (?:re)?search(?: process)?\s+${LY}(?:followed|began|started|involved|included|consisted|relied)\b(?!.*\b(?:1[89]|20)\d\d)`),
  // surprised me, took me, the hardest part for me was
  re(String.raw`\b${PAST}\s+(?:to\s+|with\s+)?me\b`),
  re(String.raw`\bfor me\b.*\b(?:was|were)\b`),
];
const RESEARCH_START = OWN[6];
const HYPOTHETICAL = /^(?:(?:now|but|and|so|then|next),?\s+)?(?:let(?:'s| us)\s+)?(?:suppose|imagine|picture|consider|assume|pretend|say)\b(?!\w)/i;
// clauses where "I" or "we" did nothing for real: if I led, as we saw above, what we covered in class, we used to
const PAPER_VERB = "(?:saw|seen|argued|noted|discussed|showed|shown|mentioned|described|explained|established|suggested|defined|outlined|compared|proposed|recommended|examined|explored|reviewed|considered|introduced)";
const IN_PAPER = String.raw`(?:above|earlier|so far|(?:in|throughout) (?:this|the) (?:(?:previous|prior|preceding|last|first|second) )?(?:section|entry|part|paragraph|paper|essay|brief|report))`;
const NOT_DONE = [
  re(String.raw`\b(?:if|unless|as though|suppose|supposing|imagine|whether)\s+(?:I|we)\b[^,;.]*`, "giu"),
  re(String.raw`\bas\s+(?:I|we)(?:'ve|\s+have)?\s+${LY}${PAPER_VERB}\b`, "giu"),
  re(String.raw`\b${IN_PAPER},?\s+(?:I|we)(?:'ve|\s+have)?\s+${LY}${PAPER_VERB}\b`, "giu"),
  re(String.raw`\b(?:I|we)(?:'ve|\s+have)?\s+${LY}${PAPER_VERB}\b(?=[^.;]{0,40}\b${IN_PAPER}\b)`, "giu"),
  re(String.raw`\b(?:I|we)\s+have\s+${LY}(?:argued|shown|outlined)\b`, "giu"),
  re(String.raw`\bwe\s+(?:have\s+)?(?:covered|discussed|studied|learned|read|saw|talked about)\b(?=(?:\s+\p{L}+){0,4}?\s+(?:in|during|from|this) (?:this |our |the )?(?:class|course|lectures?|readings?|textbook|semester|week|unit|module)\b)`, "giu"),
  re(String.raw`\bwe\s+(?:used to\b|once\s+|have\s+${LY}(?:long|known|come|become|reached|seen|learned|grown|moved|evolved|limited)\b)`, "giu"),
  re(String.raw`\bas (?:a|an) (?:society|nation|species|country|people|culture|civilization|field),?\s+we\b`, "giu"),
  // World War I ended, Phase I trials showed
  /\b(?:War|Phase|Type|Title|Class|Stage|Level|Section|Chapter|Article|Part|Division|Topic|Study|Experiment|Group|Model|Table|Figure|Appendix|Volume|Tier|Schedule|Elizabeth|Charles|James|Francis|Napoleon|Richard|Henry) I\b/g,
];
// "Buehler et al. (1994) showed that we underestimated": everyone, not the student
const REPORTED_WE = re(String.raw`\b(?:that|how|why|when|what|where)\s+we\b[^,;.]*`, "giu");

/** Does this sentence state as fact what the student did, searched, read, chose, felt or learned? `prev` is the
 *  sentence before it in the same paragraph. (pure) */
export function ownClaim(sentence: string, prev = ""): boolean {
  const said = (t: string) => withoutQuotes(t).replace(/\[[^\]]*\]/g, " ").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  let x = said(sentence);
  if (!x || HYPOTHETICAL.test(x)) return false;
  const cited = CITE.test(x) || THIRD_PARTY.test(x);
  for (const r of NOT_DONE) x = x.replace(r, " ");
  if (cited) x = x.replace(REPORTED_WE, " ");
  if (isProcess(x, prev)) return true;
  // "I did a job" right after "Suppose I ran a warehouse." is still the made-up example
  if (HYPOTHETICAL.test(said(prev))) return false;
  const theirs = cited || OTHER_DOER.test(x) || CITE.test(prev);
  return OWN.some((r) => r.test(x) && !(r === RESEARCH_START && theirs));
}

// in a part the student answered, "I did" is their story; a sentence about the paper's own sources needs their word
const ABOUT_SOURCES = /\b(?:(?:sources?|references|articles|studies|citations?|abstracts?|meta-analys[ie]s|literature)(?!\s+of\b|['’]s\b)|textbooks?|librarians?|page numbers|(?:this|these|the|each|every)\s+(?:\w+\s+)?entr(?:y|ies)(?!-|\s+(?:fee|level|point|door)))\b/i;
const sourceClaim = (s: string, prev: string) => isProcess(s, prev) || (ownClaim(s, prev) && ABOUT_SOURCES.test(s) && !everyday(s));

/** The sentences nothing stands behind. `said` is only the student's own words for this part (never the assignment's
 *  text); `elsewhere` is everything they told Milo, so their story retold in another part stays theirs. (pure) */
const nothingBehind = (text: string, said: string, elsewhere: string) => unsaid(text, elsewhere, said.trim() ? sourceClaim : ownClaim);
export const madeUpOwn = (text: string, said = "", elsewhere = said): string[] => nothingBehind(text, said, elsewhere).map((u) => u.text);
/** Each of them in a yellow [CHECK: ...] highlight, word for word. (pure) */
export const leaveOwnForStudent = (text: string, said = "", elsewhere = said): string => highlight(text, nothingBehind(text, said, elsewhere));
export const unmarkOwn = unhighlightProcess;
