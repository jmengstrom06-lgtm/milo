// Milo never states what the student did, read, chose, felt or learned unless the student said it. Two layers, both
// plain code (no AI call):
//  1. A part that asks how the student worked is never handed to the writer: asksOwnProcess finds it, ownProcessSpec
//     adds the question, processSpot is what goes in the paper when they skip it. A part that asks for real content
//     too is split (foldedNote): the content is written as usual, only the note is theirs.
//  2. In every other part, an "I did" / "we did" sentence with no answer behind it is highlighted (madeUpOwn).
// Sentence splitting, research steps and the highlight itself live in researchProcess.ts.

import { CITE, everyday, hasTool, highlight, isProcess, OTHER_DOER, THIRD_PARTY, unhighlightProcess, unsaid, withoutQuotes } from "./researchProcess";

type PartLike = { heading: string; goal: string; components: string[]; words: number; sources: number; experience: boolean };
type Asks = Pick<PartLike, "heading" | "goal" | "components">;

// ---- 1. the part about the student's own process ----

// "how you found and checked your sources", "the databases and keywords you used", "your revision process"
const WORKED = String.raw`(?:f[io]u?nd|search(?:ed)?|locate[sd]?|cho(?:o?se|sen)|select(?:ed)?|pick(?:ed)?|check(?:ed)?|verif(?:y|ied)|evaluated?|vet(?:ted)?|gather(?:ed)?|collect(?:ed)?|research(?:ed)?|revised?|edit(?:ed)?|draft(?:ed)?|wr(?:ote|ite)|cited?)`;
const PAPER = String.raw`(?:sources?|references|articles|studies|citations?|databases?|keywords|search terms|drafts?|(?:this|the|your) (?:paper|essay|assignment|journal|report|research))`;
const AI = String.raw`(?:AI|ChatGPT|Grammarly|generative AI|artificial intelligence)`;
const ASK = [
  String.raw`\b(?:how|why|where|which) (?:\w+ ){0,3}?(?:did )?you (?:\w+ ){0,2}?${WORKED}\b[^.;]{0,50}?\b${PAPER}\b`,
  String.raw`\b(?:sources|references|articles)\b[^;]{0,60}?\bhow you (?:found|located|chose|selected|checked|verified|evaluated) (?:them|these|each(?: one)?)\b`,
  String.raw`\b(?:databases?|keywords|search terms|search engines)\b[^.;]{0,30}?\byou (?:used|searched|chose)\b`,
  String.raw`\byour (?:own )?(?:(?:re)?search|writing|revision|editing|drafting) (?:process|strategy|steps)\b`,
  String.raw`\bwhat you (?:did|learned|changed)\b[^.;]{0,40}?\b(?:while|when|during|after|for) (?:\w+ )?(?:research(?:ing)?|writing|drafting|revis(?:ing|ion)|peer review|this (?:paper|essay|assignment|journal))\b`,
  String.raw`\b(?:how|whether|where|if) (?:and \w+ )?you used (?:\w+ ){0,3}?${AI}\b`,
  String.raw`\b(?:disclose|acknowledge|declare|document) (?:any |all |your )*(?:use of )?${AI}\b(?: (?:use|usage|tools?|assistance))?`,
  String.raw`\bhow (?:the |your )?(?:sources|references) were (?:\w+ly )?(?:found|located|chosen|selected|checked|verified|evaluated)\b`,
].map((x) => new RegExp(x, "i"));
const asks = (x: string) => ASK.some((r) => r.test(x));
// a heading that can only be that part ("Research process note", "AI use statement")
const OWN_HEADING = /^(?:(?:a|my|your|short|brief) )*(?:(?:research|search|writing|revision|drafting) process (?:note|memo|reflection|statement|log|narrative)|(?:generative )?AI (?:use |usage |tools? |disclosure )*(?:statement|disclosure|note|log|acknowledge?ment))s?$/i;
const PROCEDURE = /^(?:lab |experimental )?(?:procedures?|methods?|materials and methods)$/i;
const YOU_DID = /\b(?:what you (?:actually )?did|how you (?:did|set up|ran|carried out|performed|measured)|the steps you (?:took|followed))\b/i;
// "Nota sobre el proceso de investigación", "Note sur le processus de recherche", "Déclaration d'utilisation de l'IA"
const OWN_HEADING_ES_FR = new RegExp(
  [
    String.raw`^(?:(?:breve|una?|la|mi)\s+)*(?:(?:nota|memo|reflexión|declaración|informe|registro)\s+(?:breve\s+)?(?:sobre|de|del)\s+(?:(?:el|la|mi|tu|su)\s+)?|(?:mi|tu|su)\s+)(?:proceso|estrategia)\s+de\s+(?:investigación|búsqueda|escritura|redacción|revisión)$|^(?:proceso de investigación|processus de recherche)$`,
    String.raw`^(?:(?:brève|courte|une?|la|ma)\s+)*(?:(?:note|mémo|réflexion|déclaration|journal)\s+(?:sur|de|du)\s+(?:(?:le|la|mon|ma|ton|ta|votre)\s+)?|(?:mon|ma|ton|ta|votre)\s+)(?:processus|démarche|stratégie)\s+de\s+(?:recherche|rédaction|révision|documentation)$`,
    String.raw`^declaración\s+(?:de|del|sobre el)\s+uso\s+de\s+(?:la\s+)?(?:IA|inteligencia artificial)$`,
    String.raw`^déclaration\s+(?:d'utilisation|sur l'utilisation|d'usage)\s+de\s+l'(?:IA|intelligence artificielle)$`,
  ].join("|"),
  "iu"
);

// ---- one goal, cut into its jobs ----
const NOTE_NOUN = "(?:note|statement|memo|reflection|paragraph|account|log|section|description|explanation|summary|comparison|analysis|discussion|overview|list|sentence)s?";
const JOB = String.raw`(?:(?:briefly|finally|also|then|next)\s+)*(?:(?:summari[sz]e|synthesi[sz]e|explain|argue|recommend|analy[sz]e|compare|contrast|apply|connect|discuss|evaluate|assess|describe|identify|define|propose|plan|outline|include|add|write|give|provide|state|note|reflect|tell|show|list|cover|present|critique|interpret|relate|frame|report|close|end|conclude|finish|disclose|document|attach|cite)\b|(?:an?|your|one)\s+(?:[\w-]+\s+){0,3}?${NOTE_NOUN}\b)`;
const JOIN = new RegExp(
  String.raw`[.;:!?]\s+(?:(?:and|then|also|finally|next),?\s+)*|(?:,?\s+|\s*(?=&))(?:(?:&|and|then|also|plus|ending with|ending in|ending on|with|as well as|along with|together with|followed by|including|before|after|while)\s+)+(?=${JOB})|,\s+(?=${JOB})`,
  "gi"
);
const blank = (m: string) => "x".repeat(m.length);
const maskAsks = (x: string, by: (m: string) => string) => ASK.reduce((t, r) => t.replace(new RegExp(r.source, "gi"), by), x);
/** The jobs in a goal: "Summarize the topics and add a note on your search" is two. An ask is never cut in half. (pure) */
function jobsOf(goal: string): string[] {
  const masked = maskAsks(goal.replace(/\([^()]*\)/g, blank), blank);
  const out: string[] = [];
  let at = 0;
  for (const m of masked.matchAll(JOIN)) {
    out.push(goal.slice(at, m.index));
    at = (m.index ?? 0) + m[0].length;
  }
  out.push(goal.slice(at));
  return out.map((x) => x.replace(/^[\s,;:.]+|[\s,;:.]+$/g, "")).filter((x) => /[\p{L}\d]/u.test(x));
}
// more of the same ask: "why you chose them", "what you left out", "then verify them"
const MORE_OF_IT = /^(?:(?:and|then|also|briefly|explain|describe|discuss|note|say|tell|state|show)\s+)*(?:(?:how|why|what|where|which|when) you (?:did )?(?:[\w-]+ ){0,2}?(?:chose|choose|picked|used|kept|excluded|left out|changed|did|searched|checked|verified|revised|would (?:do|change))(?: (?:them|these|those|it|each(?: one)?|differently|next time))?|(?:check|verify|evaluate|choose) them)$/i;
// says how to write it, not what to write
const FORM = new RegExp(String.raw`^(?:(?:write|include|add|give|provide|attach)(?: (?:an?|your|one|short|brief|honest|closing|final))* (?:note|memo)|(?:use|write in|in) (?:first person|your own words|APA|MLA|Chicago)(?: style| format)?|(?:be|keep it) (?:honest|specific|brief|short|concise)|(?:step by step)|(?:(?:about|around|approximately|at least|at most|no more than|up to|write|keep it (?:under|to)|under)\s+)*(?:\d[\d,-]*|one|two|half an?|an?)(?: (?:to|or) \d+)? (?:words?|pages?|sentences?|paragraphs?)(?: (?:max(?:imum)?|long|each))?)$`, "i");
// "Close the journal with a short note on ...": closing it IS the note. "Conclude the paper and ..." is its own job.
const CLOSE_WITH = /^(?:close|end|finish|conclude)(?: (?:the|this|your))? [\w-]+(?=$|,? (?:with|by)\b)/i;
// everything else an ask can hold; any other word means the job is about more than how they worked
const ASK_WORDS = new Set(
  "a an the this that these those your you my own each every all any both of on in for to from with by about as at it its them they and or also then briefly clearly honestly short brief closing final personal one two three four few paragraph paragraphs page pages word words sentence sentences note statement memo reflection reflect account log describe explain discuss outline identify tell say show state list write include give provide add document disclose acknowledge declare use used using how why what where which when whether did do made make chose choose chosen choice choices credible credibility reliable reliability relevant relevance quality trustworthy scholarly peer reviewed academic sources source articles references citations databases database keywords search searches searched terms research researching paper essay assignment journal found find checked check verified verify evaluated evaluate located selected revised revision writing process steps step strategy tools tool ai help helped learned changed peer review draft drafts while during after before close end finish conclude were was cited accurate accuracy across entry entries part section including there out step specific".split(" ")
);
const EXPLAIN = String.raw`(?:explain|describe|discuss|outline|identify|document|show|state|list|tell|note|summari[sz]e|evaluate|assess)`;
const GOVERNED = new RegExp(String.raw`\b(?:${EXPLAIN}\s+|(?:an?|your)\s+(?:[\w-]+\s+){0,3}?${NOTE_NOUN}\s+(?:of|on|about)\s+)(?:(?:briefly|clearly|honestly|the|your|both|all|any|in|detail|on|exactly)\s+)*(?=¤|how\b|why\b|what\b|where\b|which\b|when\b|whether\b)`, "gi");
const LEFT_EXPLAIN = new RegExp(String.raw`\b${EXPLAIN}\b`, "i");
/** What a job asks for besides the student's own process. (pure) */
const besides = (job: string) => maskAsks(job.replace(/\([^()]*\)/g, " "), () => "¤").replace(GOVERNED, " ");
const crossed = new RegExp(String.raw`\b(?:and|then|also|plus)\s+(?=${JOB})`, "i"); // one ask that ran over a second job
const onlyAsk = (job: string) => {
  const x = besides(job);
  return !LEFT_EXPLAIN.test(x) && (x.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).every((w) => ASK_WORDS.has(w) || /^\d+$/.test(w)) && !ASK.some((r) => crossed.test(job.match(r)?.[0] ?? ""));
};
// under a heading that is that part by name, only a clear second job is content
const SECOND_JOB = /\b(?:summari[sz]e|synthesi[sz]e|analy[sz]e|argue|recommend|compare|contrast|apply|connect|discuss|critique|propose|define|interpret|relate)\b(?!\s+(?:\w+\s+){0,3}?(?:process|search(?:es)?|steps|strategy|tools?|approach|methods?|(?:how|why|what|where|which) (?:you|(?:the |your )?sources))\b)/i;
// "explain how companies disclose AI use": someone else's doings
const OTHERS_DO = /\b(?:how|why|whether) (?!(?:you|the|your|sources?|it|they|AI|to|and|much|many|often|well|or)\b)\w+/i;
// (a second job in Spanish or French can't be cut out surely: the part is written, and the spot added)
const SECOND_ES_FR = /(?<!\p{L})(?:resum(?:e|a|ir)|sintetiz\p{L}+|analiz\p{L}+|compar\p{L}+|argument(?:a|e|er|ar)|recom(?:ienda|mand\p{L}+)|discut\p{L}+|résum\p{L}+|synthétis\p{L}+|analys\p{L}+|aplic\p{L}+|appliqu\p{L}+)(?!\p{L})/iu;
const SOFT_JOB = /\b(?:explain|describe|identify|outline|evaluate|assess|cover|present)\b/i;
const ABOUT_PROCESS = new RegExp(String.raw`\b(?:you|your|${PAPER}|search\w*|process|steps?|tools?|AI|methods?|methodology|approach|strategy|revis\w+)\b`, "i");

type Split = { own: boolean; content: string; components: string[]; note: string } | null;
/** What a part asks of the student's own process: nothing (null), only that (own), or a note inside a part with other
 *  content. `content` is empty when the two can't be told apart surely. (pure) */
function readPart(p: Asks): Split {
  const you = (x: string) => x.normalize("NFC").replace(/[‘’]/g, "'").replace(/\bmy\b/gi, "your").replace(/\bI\b/g, "you");
  const raw = p.heading.normalize("NFC").replace(/[‘’]/g, "'").replace(/^(?:part|section)?\s*\d*\s*[:.)-]\s*/i, "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const heading = you(raw);
  const goal = you(p.goal).trim();
  const lab = PROCEDURE.test(heading.split(":")[0].trim()) && YOU_DID.test(`${heading} ${goal}`);
  const named = OWN_HEADING.test(heading) || OWN_HEADING_ES_FR.test(raw) || asks(heading) || lab;
  const askComps = p.components.filter((c) => asks(you(c)));
  if (!named && !asks(goal) && !askComps.length) return null;

  const content: string[] = [];
  const note: string[] = [];
  let sure = true;
  if (named && SECOND_ES_FR.test(goal) && OWN_HEADING_ES_FR.test(raw)) {
    content.push(goal);
    sure = false;
  }
  for (const [k, job] of jobsOf(goal).entries()) {
    if (named) {
      const second = SECOND_JOB.test(besides(job)) || (SOFT_JOB.test(job) && !OWN_HEADING_ES_FR.test(raw) && (!ABOUT_PROCESS.test(job) || OTHERS_DO.test(job)));
      if (second && asks(job)) sure = false;
      (second ? content : note).push(job);
    } else if (asks(job)) {
      note.push(job);
      if (!onlyAsk(job)) sure = false;
    } else if (MORE_OF_IT.test(job)) note.push(job);
    else if (!FORM.test(job) && !(k === 0 && CLOSE_WITH.test(job) && CLOSE_WITH.test(goal.replace(/[.\s]*$/, "")))) content.push(job);
  }
  const components = p.components.filter((c) => !askComps.includes(c));
  // (a required piece that asks for more than the note stays with the content, whole)
  const mixed = askComps.filter((c) => !onlyAsk(you(c)));
  const more = named ? [] : components.filter((c) => !FORM.test(c.trim()) && !MORE_OF_IT.test(you(c).trim()));
  if (sure && !content.length && !mixed.length && !more.length) return { own: true, content: "", components: p.components, note: "" };
  const asked = [...(named && !asks(goal) && !lab ? [heading] : sure ? note : ASK.map((r) => goal.match(r)?.[0] ?? "")), ...askComps.map((c) => (mixed.includes(c) ? ASK.map((r) => you(c).match(r)?.[0] ?? "").find(Boolean) ?? c : c))];
  return { own: false, content: sure ? content.join(". ") : "", components: [...components, ...mixed], note: [...new Set(asked.filter(Boolean))].join("; ") };
}
/** Does this part ask ONLY how the student worked? When unsure it's an ordinary part (the net below still reads it). (pure) */
export const asksOwnProcess = (p: Asks): boolean => !!readPart(p)?.own;
/** The process note asked for inside a part with other content, or null. `content` is the rest of the goal, empty
 *  when the two can't be split surely (then the part is written to its whole goal). (pure) */
export function foldedNote(p: Asks): { content: string; components: string[]; note: string } | null {
  const r = readPart(p);
  return r && !r.own ? { content: r.content, components: r.components, note: r.note } : null;
}

type Question = { id: string; question: string; hint: string; part: string };
const OWN_ID = "own_process_";
/** The spec with every such part set right, whatever the model returned: it needs the student, needs no sources, and
 *  has its question. A part with other content keeps everything and only gains the question. (pure) */
export function ownProcessSpec<S extends { parts: PartLike[]; questions: Question[] }>(spec: S): S {
  if (!spec.parts.some((p) => readPart(p))) return spec;
  // (a question about it that the model labeled "Part 8" is that part's)
  const questions = spec.questions.map((q) => {
    const i = /^(?:part|section)?\s*#?(\d+)$/i.exec(q.part.trim())?.[1];
    const own = i ? spec.parts[Number(i) - 1] : undefined;
    return own && readPart(own) && (readPart(own)!.own || asks(q.question)) ? { ...q, part: own.heading } : q;
  });
  const parts = spec.parts.map((p, i) => {
    const r = readPart(p);
    if (!r) return p;
    if (!questions.some((q) => (r.own ? forPart(q, p) : noteQuestion(q, p)))) {
      const sources = /\b(?:sources?|references|articles|databases|(?:re)?search|investigación|búsqueda|recherche)(?!\p{L})/iu.test(r.own ? `${p.heading} ${p.goal} ${p.components.join(" ")}` : r.note);
      questions.push({
        id: `${OWN_ID}${i}`,
        question: sources ? "How did you find and check your sources?" : `What did you do for "${p.heading}"? Tell it in your own words.`,
        hint: "Only you know this, so Milo won't write it for you. Skip it and it stays a marked spot.",
        part: p.heading,
      });
    }
    return r.own ? { ...p, experience: true, sources: 0 } : p;
  });
  return { ...spec, parts, questions };
}
/** Is this question about that process part? A general one ("all") is about something else. (pure) */
export const forPart = (q: Pick<Question, "part">, p: Pick<PartLike, "heading">) => q.part.trim().toLowerCase() === p.heading.trim().toLowerCase();

/** Is this the question about the process note inside that part (not one about the part's other content)? (pure) */
export const noteQuestion = (q: Pick<Question, "id" | "question" | "part">, p: Pick<PartLike, "heading">) => forPart(q, p) && (isNoteQuestion(q) || asks(q.question));
/** A question Milo added for a process part: it never counts as an answer for another part. (pure) */
export const isNoteQuestion = (q: Pick<Question, "id">) => q.id.startsWith(OWN_ID);

/** How many sources to find for a part: none for the student's own process. (pure) */
export const needsSources = (p: PartLike, perPart: number): number => (asksOwnProcess(p) ? 0 : Math.max(p.sources, perPart));

const plainSpot = (x: string) => x.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
const didMilo = (milo?: { searches: string[]; kept: number }) =>
  milo?.searches.length ? ` For reference, here is what Milo did, not what you did: Milo searched scholarly databases for ${[...new Set(milo.searches.map((s) => s.trim()))].map((s) => `"${plainSpot(s)}"`).join("; ")}${milo.kept ? `, kept ${milo.kept} source${milo.kept === 1 ? "" : "s"} that fit` : ""} and drafted the other parts. Use it only if it matches how you worked, and say so if your course allows AI for that.` : "";
/** What goes in the paper instead of that part: one yellow spot, with what MILO did, labeled as Milo's. (pure) */
export function processSpot(p: Pick<PartLike, "heading" | "goal">, milo?: { searches: string[]; kept: number }): string {
  const goal = plainSpot(p.goal).replace(/[.\s]*$/, "");
  const ask = goal ? `It asks for: ${goal}.` : `The assignment asks for a part called "${plainSpot(p.heading)}".`;
  return `[YOUR EXAMPLE: This part is yours to write, in your own words, because only you know how you worked. ${ask}${didMilo(milo)}]`;
}
const NOTE_SPOT = "[YOUR EXAMPLE: This note is yours to write";
/** The same spot for a note inside a bigger part: it goes at the end of what Milo wrote. (pure) */
export const noteSpot = (note: string, milo?: { searches: string[]; kept: number }): string =>
  `${NOTE_SPOT}, in your own words, because only you know how you worked. It asks for: ${plainSpot(note).replace(/[.\s]*$/, "")}.${didMilo(milo)}]`;
/** The part's text without that spot: what Milo wrote. (pure) */
export const withoutNoteSpot = (t: string): string => {
  const at = t.indexOf(NOTE_SPOT);
  return at < 0 ? t : `${t.slice(0, at)}${t.slice(at).replace(/^[^\]]*\]/, "")}`.trim();
};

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
const FOLLOWED_PEOPLE = /\bfollowed (?:about |over |nearly |more than )?\d/i; // "The research followed 500 nurses"
// the student's process told with nobody in it: "The first draft leaned on one source", "It took three drafts",
// "A search of PsycINFO returned 40 articles"
const TOLD_DRAFT = re(String.raw`\b(?:(?:the|an?|each|every|my|this)\s+(?:very\s+)?(?:first|second|third|fourth|early|earlier|earliest|later|next|initial|rough|final|last)\s+(?:drafts?|revisions?|outlines?)|(?:early|earlier|initial|rough|later)\s+drafts)\s+(?!of\b)${LY}${PAST}\b`);
const TOOK_DRAFTS = re(String.raw`\b(?:it|this (?:paper|essay|entry|note|journal|report|section))\s+(?:took|went through|needed)\s+(?:[\p{L}\d-]+\s+){0,3}?(?:drafts?|revisions?|rewrites?|rounds of (?:revision|editing|edits|feedback))\b`);
const SEARCH_GAVE = re(String.raw`\b(?:the|an?|each|every|this|that|one|another|initial|early|first)?\s*(?:[\p{L}-]+\s+){0,2}?search(?:es|ing)?\b(?!\s+(?:engines?|committees?|teams?|part(?:y|ies)|warrants?|costs?)\b)[^.;]{0,80}?\s(?:returned|yielded|turned up|brought up|produced|gave|found|surfaced|uncovered|revealed|led to|narrowed)\b`);
const PAPER_REVISED = /\bthis (?:paper|essay|entry|note|journal|report|brief|assignment|reflection) (?:was|has been|had been|went) (?:\w+ly )?(?:revised|edited|drafted|redrafted|proofread|rewritten|checked)\b/i;
const TOOL_GAVE = /\b(?:Google Scholar|JSTOR|EBSCO(?:host)?|ProQuest|PubMed|PsycINFO|Web of Science|Scopus) (?:returned|yielded|turned up|gave|produced)\b/i;
const SEARCH_IN = /\bsearch(?:es|ing)? (?:of|in|on|through|across|using|with)\b/i;
const told = (x: string, theirs: boolean) => !theirs && !/\b1[5-9]\d\d\b/.test(x) && (TOLD_DRAFT.test(x) || TOOK_DRAFTS.test(x) || (SEARCH_GAVE.test(x) && (hasTool(x) || (SEARCH_IN.test(x) && ABOUT_SOURCES.test(x)) || /\b\d+ (?:results|hits)\b/i.test(x))) || TOOL_GAVE.test(x) || PAPER_REVISED.test(x));

// Spanish and French: the plain first person past
const L = "(?<!\\p{L})";
const R = "(?!\\p{L})";
const ES_FR = re(
  [
    `${L}(?:busqué|leí|releí|revisé|encontré|consulté|utilicé|usé|elegí|escogí|seleccioné|verifiqué|comprobé|comparé|investigué|analicé|escribí|redacté|corregí|empecé|comencé|hice|tomé|descarté|hallé|localicé|examiné|exploré|anoté|resumí|descargué|filtré|aprendí|sentí|pregunté|entrevisté|medí|trabajé|decidí|descubrí|leímos|encontramos|buscamos|consultamos|hicimos|medimos|entrevistamos)${R}`,
    `${L}(?:mis?|nuestras?|nuestros?)\\s+(?:búsquedas?|investigación|proceso)\\s+(?:comenzó|empezó|comenzaron|siguió|incluyó|arrojó|consistió)${R}`,
    `${L}(?:mes|ma|mon|nos|notre)\\s+(?:recherches?|démarche|processus)\\s+(?:a|ont)\\s+(?:commencé|débuté|suivi|inclus|consisté|donné)${R}`,
    `${L}(?:he|hemos|había|habíamos)\\s+(?:buscado|leído|revisado|encontrado|consultado|utilizado|usado|elegido|seleccionado|verificado|comprobado|comparado|investigado|analizado|escrito|redactado|empezado|hecho|tomado|aprendido)${R}`,
    `${L}(?:j'(?:ai|avais)|nous\\s+(?:avons|avions)|je\\s+n'ai\\s+pas)\\s+(?:(?:d'abord|ensuite|aussi|également|puis|enfin|toujours|\\p{L}+ment)\\s+)*(?:cherché|recherché|lu|relu|vérifié|trouvé|consulté|utilisé|choisi|comparé|sélectionné|commencé|examiné|analysé|écrit|rédigé|corrigé|révisé|pris|fait|exploré|parcouru|téléchargé|noté|retenu|écarté|identifié|appris|découvert|mesuré|interrogé|travaillé|décidé)${R}`,
  ].join("|")
);
const ES_FR_SOURCES = re(`${L}(?:fuentes?|artículos?|estudios?|referencias?|citas|bases de datos|bibliotecas?|resúmenes|borrador(?:es)?|articles?|études?|références?|citations?|bases de données|bibliothèques?|résumés?|brouillons?)${R}`);

// what was done for THIS work, in a lab, methods or project part: "The pH was measured three times."
const DONE_HERE = re(
  String.raw`\b(?:was|were|(?:has|have|had)\s+been)\s+(?:not\s+)?${LY}(?:measured|weighed|titrated|collected|recorded|run|surveyed|interviewed|heated|cooled|boiled|frozen|mixed|combined|added|poured|stirred|observed|repeated|replicated|calculated|averaged|tested|timed|sampled|counted|calibrated|filtered|rinsed|washed|dried|diluted|dissolved|transferred|placed|prepared|conducted|performed|carried out|administered|distributed|sent out|handed out|gathered|obtained|taken|recruited|selected|chosen|assigned|divided|split|analy[sz]ed|coded|transcribed|monitored|logged|noted|photographed|incubated|centrifuged|set up|built|assembled|asked|polled|questioned|filled|used|completed|immersed|submerged|sealed|labeled)\b`
);
const LAB_HEADING = /\b(?:lab(?:oratory)?|experiment(?:al)?|procedures?|methods?|methodology|materials|data collection|fieldwork|field (?:notes|work)|observations?|project|survey|interviews?|results|trials?)\b/i;
const LAB_GOAL = /\b(?:this|your|the|our) (?:\w+ )?(?:experiment|lab|titration|survey|interviews?|project|fieldwork|data collection|trials?|observations?)\b/i;
const OTHERS_WORK = /\b(?:literature|(?:the|both|these|those|each|two|three|cited|reviewed|published|existing|prior|previous) (?:\w+ )?(?:studies|articles|papers|authors|researchers)|studies reviewed|propos\w+|theor(?:y|ies))\b/i;
/** Is this part about work the student did themselves (a lab, a survey, a project)? There a passive hides an "I". (pure) */
export const ownWork = (p: Asks): boolean => {
  const all = `${p.heading} ${p.goal} ${p.components.join(" ")}`;
  return (LAB_HEADING.test(p.heading) || LAB_GOAL.test(all)) && !OTHERS_WORK.test(all);
};
const BY_HOW = /\bby (?:hand|weight|volume|mass|eye|email|e-mail|phone|mail|text)\b/gi; // not a doer
/** A passive about what was done for this work, with nobody else named. (pure) */
const doneHere = (s: string, prev: string) => {
  const x = withoutQuotes(s).replace(/\[[^\]]*\]/g, " ").replace(BY_HOW, " ");
  return DONE_HERE.test(x) && !CITE.test(x) && !THIRD_PARTY.test(x) && !OTHER_DOER.test(x) && !CITE.test(prev) && !HYPOTHETICAL.test(x.trim()) && !/\b(?:if|would|1[5-9]\d\d|200\d)\b/i.test(x);
};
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
  const said = (t: string) => withoutQuotes(t).replace(/\[[^\]]*\]/g, " ").normalize("NFC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  let x = said(sentence);
  if (!x || HYPOTHETICAL.test(x)) return false;
  const cited = CITE.test(x) || THIRD_PARTY.test(x);
  for (const r of NOT_DONE) x = x.replace(r, " ");
  if (cited) x = x.replace(REPORTED_WE, " ");
  if (isProcess(x, prev)) return true;
  // "I did a job" right after "Suppose I ran a warehouse." is still the made-up example
  if (HYPOTHETICAL.test(said(prev))) return false;
  const theirs = cited || OTHER_DOER.test(x) || CITE.test(prev);
  return OWN.some((r) => r.test(x) && !(r === RESEARCH_START && (theirs || FOLLOWED_PEOPLE.test(x)))) || told(x, theirs) || ES_FR.test(x);
}

// in a part the student answered, "I did" is their story; a sentence about the paper's own sources needs their word
const ABOUT_SOURCES = /\b(?:(?:sources?|references|articles|studies|citations?|abstracts?|meta-analys[ie]s|literature)(?!\s+of\b|['’]s\b)|textbooks?|librarians?|page numbers|(?:this|these|the|each|every)\s+(?:\w+\s+)?entr(?:y|ies)(?!-|\s+(?:fee|level|point|door)))\b/i;
const aboutSources = (x: string) => ABOUT_SOURCES.test(x) || (ES_FR.test(x) && (hasTool(x) || ES_FR_SOURCES.test(x)));
const sourceClaim = (s: string, prev: string) => isProcess(s, prev) || (ownClaim(s, prev) && aboutSources(s.normalize("NFC").replace(/[‘’]/g, "'")) && !everyday(s));

/** The sentences nothing stands behind. `said` is only the student's own words for this part (never the assignment's
 *  text); `elsewhere` is everything they told Milo, so their story retold in another part stays theirs; `lab` is a part
 *  about work they did themselves (ownWork). (pure) */
const nothingBehind = (text: string, said: string, elsewhere: string, lab: boolean) =>
  unsaid(text, elsewhere, said.trim() ? sourceClaim : (s, prev) => ownClaim(s, prev) || (lab && doneHere(s, prev)));
export const madeUpOwn = (text: string, said = "", elsewhere = said, lab = false): string[] => nothingBehind(text, said, elsewhere, lab).map((u) => u.text);
/** Each of them in a yellow [CHECK: ...] highlight, word for word. (pure) */
export const leaveOwnForStudent = (text: string, said = "", elsewhere = said, lab = false): string => highlight(text, nothingBehind(text, said, elsewhere, lab));
export const unmarkOwn = unhighlightProcess;
