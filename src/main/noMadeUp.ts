// Milo never states what the student did, read, chose, felt or learned unless the student said it. Two layers, both
// plain code (no AI call):
//  1. A part that asks how the student worked is never handed to the writer: asksOwnProcess finds it, ownProcessSpec
//     adds the question, processSpot is what goes in the paper when they skip it. A part that asks for real content
//     too (foldedNote) is written as usual, its goal whole, with one spot for the note at its end.
//  2. In every other part, an "I did" / "we did" sentence with no answer behind it is highlighted (madeUpOwn).
// Sentence splitting, research steps and the highlight itself live in researchProcess.ts.

import { CITE, everyday, hasTool, highlight, isProcess, OTHER_DOER, THIRD_PARTY, unhighlightProcess, unsaid, withoutBrackets, withoutQuotes } from "./researchProcess";

type PartLike = { heading: string; goal: string; components: string[]; words: number; sources: number; experience: boolean };
type Asks = Pick<PartLike, "heading" | "goal" | "components">;

// ---- 1. the part about the student's own process ----
//
// Narrow on purpose: only a sure case is taken from the writer, because layer 2 reads every part Milo does write.
// An ask is a direct "you / your / my" doing with a research, writing, lab or AI verb and its object (ASK). The asks,
// how long and in what tone they want it (FORM) and the words that lead into them (LEAD) are taken out of the text:
//   nothing left       -> the part is only that, and is left to the student
//   anything left      -> an ordinary part, with one spot for the process at its end
//   no ask at all      -> not Milo's business: the part is untouched
// Text is matched in lower case with the accents off (plain), so one \b works in all three languages.

const any = (...x: string[]) => `(?:${x.join("|")})`;
const AND = "(?:, and then |, and |, or |, | and then | and | or | then | y | o | et | ou | puis )";
const chain = (v: string, before = "") => `${v}(?:${AND}${before}${v}){0,5}`;
const ADV = "(?:(?:actually|first|also|then|personally|initially|carefully|later) )?";
const YOU = `(?:did |do )?you (?:have )?${ADV}`;
const QW = "(?:how|why|where|when|which|whether|if)(?:(?:, and | and |, | or )(?:how|why|where|when|whether|if)){0,3}";
const FOUND = "(?:found|searched|located|chose|selected|picked|checked|double-checked|cross-checked|verified|evaluated|vetted|gathered|collected|screened|read|researched|organi[sz]ed|narrowed|cited|paraphrased|made sure)";
const FIND = "(?:find|search|locate|choose|select|pick|check|verify|evaluate|vet|gather|collect|screen|read|research|organi[sz]e|narrow|cite)";
const WROTE = "(?:researched|research|planned|plan|outlined|drafted|draft|wrote|write|revised|revise|edited|edit|proofread)";
const DET = "(?:(?:for|in|through|the|your|own|each|every|all|any|both|these|those|this|of|two|three|four|five|six|most|main|final|scholarly|academic|peer-reviewed|credible|reliable|relevant|outside|primary|secondary|credibility|reliability|quality|accuracy|relevance) ){0,7}";
// ("the sources of revenue", "the source code": not a paper's sources)
const SOURCES = "(?:sources|references|articles|studies|citations|quotes|quotations|databases|literature|abstracts|keywords|search terms|search results|(?:each|every) (?:source|article|study|reference|citation))\\b(?! (?:of|for (?!this|the|your|scholarly|peer|articles|sources|studies))\\b|'s\\b)";
const PAPER = "(?:drafts?|paper|essay|assignment|journal|report|topic)\\b(?! of\\b|'s\\b)";
const THEM = "(?:them|these|those|each one|each of them|each)";
const WORK = "(?:paper|essay|assignment|journal|report|project|research|entry|reflection)";
const LAB = "(?:lab|laboratory|experiment|titration|dissection|fieldwork|procedure)";
const AI = "(?:(?:generative )?ai|artificial intelligence|chatgpt|grammarly|copilot)";
const AI_TOOLS = `${AI}(?: (?:tools?|assistance|help|software|assistants?|chatbots?))?`;
const TERMS = "(?:(?:library |scholarly |research |online )?databases|key ?words|search terms|search engines|search strings)";
const PROCESS = "(?:(?:re)?search|writing|revision|editing|drafting)";

const ES_FOUND = "(?:(?:busc|encontr|hall|localiz|seleccion|verific|comprob|evalu|revis|consult|investig)aste|(?:eleg|escog|le)iste|busque|encontre|elegi|escogi|seleccione|verifique|revise|consulte)";
const ES_SOURCES = "(?:(?:cada|todas|una|de|en|tus|mis|las|los) ){0,3}(?:fuentes?|articulos?|referencias|estudios|citas|bases de datos)\\b(?! de\\b)";
const FR_FOUND = "(?:cherche|recherche|trouve|choisi|selectionne|verifie|evalue|consulte|lu|cite)";
const FR_YOU = "(?:tu as|vous avez|j'ai|as-tu|avez-vous)";
const FR_SOURCES = "(?:(?:chaque|toutes|dans|tes|vos|mes|les|des) ){0,3}(?:sources?|articles?|references|etudes|citations)\\b(?! de\\b| d')";

/** The direct asks. `np` needs a verb or a "note on" in front ("improve your writing process" asks for no account of
 *  it); `them` needs sources named before it; `terms` needs a search to be about; `more` only adds to another ask. */
const ASK = new RegExp(
  [
    `(?<sure>\\b${any(
      `${QW} ${YOU}${chain(any(FOUND, FIND), `(?:(?:how|why|where) )?(?:you )?${ADV}`)},? ${DET}${SOURCES}`,
      `${QW} ${YOU}${chain(WROTE, "(?:you )?")} (?:the|this|your|each|every)(?: (?:final|first|own|research|term))? ${PAPER}`,
      `(?:what (?:did )?you (?:actually )?(?:did|do)|(?:the|what|which) (?:process|steps|tools|methods) you (?:used|took|followed)) to ${chain(FIND)} ${DET}${SOURCES}`,
      `what (?:did )?you (?:actually )?(?:did|do)(?: and (?:what )?(?:you )?(?:saw|observed|learned|found))? (?:in|during|for|at) (?:the|this|your|each) (?:[a-z]+ )?${LAB}\\b`,
      `what (?:did )?you (?:did|do|learned|learn|changed|change)(?: and (?:what |how |why )?(?:you )?(?:did|learned|changed))? (?:(?:while|when|during|after) (?:you (?:were )?)?(?:the |your )?(?:researching|research|writing|drafting|revising|revision|peer review)\\b(?: (?:the|this|your) ${WORK})?|(?:for|in|on) (?:the|this|your) (?:research|revision|${WORK})\\b)`,
      `(?:how ${YOU}|the steps you )(?:set up|ran|run|carried out|performed|conducted|completed|measured|collected|prepared|took|followed)(?: and [a-z]+ed)? (?:(?:the|your|this|each|in|during) ){1,2}(?:${LAB}|data|samples?|measurements?|survey|interviews|trials?|observations)\\b`,
      `${QW} ${YOU}use[d]? (?:any |the )?${AI_TOOLS}\\b`,
      `(?:(?:the|any|all|which|what|every) ){0,2}${AI_TOOLS}(?:, if any,| that)? you (?:have )?used\\b`,
      `(?:como|por que|donde)(?: y (?:como|por que|donde))? ${chain(ES_FOUND, "(?:como |por que )?")} ${ES_SOURCES}`,
      `como (?:usaste|utilizaste|use|utilice) (?:la )?(?:ia|inteligencia artificial|chatgpt)\\b`,
      `(?:que|cuales|las) herramientas de ia (?:que )?(?:usaste|utilizaste)\\b`,
      `(?:lo )?que hiciste (?:en|durante) (?:el|tu|este) (?:laboratorio|experimento)\\b`,
      `(?:comment|pourquoi|ou)(?: et (?:comment|pourquoi|ou))? ${FR_YOU} ${chain(FR_FOUND, `(?:(?:comment|pourquoi) )?(?:${FR_YOU} )?`)} ${FR_SOURCES}`,
      `comment ${FR_YOU} utilise (?:l'ia|l'intelligence artificielle|chatgpt)\\b`,
      `quels outils d'ia ${FR_YOU} utilises\\b`,
      `ce que ${FR_YOU} fait (?:au|en|dans le|pendant le) (?:laboratoire|labo)\\b`
    )})`,
    `(?<np>\\b${any(
      `your (?:own )?${PROCESS}(?: and ${PROCESS})? (?:process|strategy|steps)`,
      `your (?:own )?(?:use of ${AI_TOOLS}|${AI_TOOLS} use)`,
      `(?:tu|mi) (?:propio |propia )?(?:proceso|estrategia) de (?:investigacion|busqueda|escritura|redaccion|revision)`,
      `(?:ton|ta|votre|mon|ma) (?:processus|demarche|strategie) de (?:recherche|redaction|revision|documentation)`
    )}\\b)(?! (?:[a-z]+ )?(?:would|could|should|might|will|can|may)\\b)`,
    `(?<them>\\b${any(`${QW} ${YOU}${chain(any(FOUND, FIND), `(?:(?:how|why|where) )?(?:you )?${ADV}`)} ${THEM}`, `(?:como|por que) (?:las|los) ${ES_FOUND}`, `(?:comment|pourquoi) (?:tu les as|vous les avez|je les ai) ${FR_FOUND}e?s?`)}\\b)`,
    `(?<terms>\\b(?:(?:the|which|what|any|all) )?${TERMS}(?:(?:, and |, | and | or )(?:the )?${TERMS}){0,3} (?:that )?you (?:used|searched|chose|tried)\\b)`,
    `(?<more>\\b${any(
      `(?:how|why|what|where|when|which(?: ones)?) you (?:would )?${ADV}(?:did|do|learned|changed|change|kept|left out|excluded|rejected|${WROTE})(?: (?:them|it|out|differently|next time|along the way)){0,3}`,
      `(?:(?:the|any) )?(?:challenges|problems|difficulties|obstacles) you (?:faced|had|met|ran into)`,
      `(?:and|then) ${ADV}${FOUND} ${THEM}`
    )}\\b)`,
  ].join("|"),
  "g"
);

// what leads into an ask: "briefly describe", "a short note on"
const TELL = any(
  "explain|describe|discuss|outline|identify|tell|say|show|state|list|note|give|share|report|reflect|disclose|acknowledge|declare|document|summari[sz]e|evaluate|assess|analy[sz]e|cover|address|include|add|write|provide|account for|explaining|describing|what (?:is|was)",
  "describe|describa|explica|explique|cuenta|cuente|indica|indique|comenta|comente|reflexiona|reflexione|di|diga|escribe|escriba",
  "decris|decrivez|expliquez|raconte|racontez|indiquez|dis|dites|presente|presentez|precise|precisez"
);
const FILL = "(?:briefly|honestly|clearly|specifically|exactly|in detail|also|both|us|me|the reader|your reader|about|on|the|sobre|sur|brevemente|brievement)";
const NOTE = any("note|memo|reflection|statement|paragraph|account|log|section|description|explanation|summary", "nota|reflexion|parrafo", "paragraphe");
const NOTE_ON = `(?:(?:an?|one|your|the|una?|une) )?(?:(?:short|brief|final|closing|honest|personal|reflective|breve|corta|courte|\\d{1,5}[- ]word|one-paragraph) ){0,3}${NOTE} (?:of|on|about|describing|explaining|sobre|de|sur)`;
const LEADS = `(?:\\b${TELL}(?: ${FILL}){0,3}|\\b(?:(?:with|by|con|avec|par) )?${NOTE_ON}(?: ${FILL}){0,2})`;
const LEAD = new RegExp(`(?:\\byou (?:should|must|need to|have to) )?(?:\\b${TELL}(?: ${FILL}){0,3} )?(?:\\b(?:with|by|con|avec|par) )?(?:\\b${NOTE_ON}(?: ${FILL}){0,2} )?(?:\\b(?:on|about|sobre|sur) )?¤`, "g");
const GOVERNS = new RegExp(`(?:^|[.;:(?!] ?|${LEADS} |¤,? (?:and|y|et|as well as) (?:${LEADS} )?)$`);
const WOULD_TELL = /\bhow [a-z]{1,20} (?:would|could|should|might|will|can|may|must) [a-z ]{1,40}$/;
const NOT_ASKED = /\b(?:not(?! (?:only|just))|don't|never|without|avoid|skip|instead of|rather than|no (?:need|[a-z]+[ae]s)|sin|sans|ne)\b[^.;:,¤]*$|\bn'[^.;:,¤]*$/;

// how to write it, not what to write
const NUM = "(?:\\d[\\d,]{0,6}|one|two|three|four|five|half an?|an?|una?|une|dos|tres|deux|trois)";
const LONG = "(?:honest|specific|brief|short|concise|clear|direct|detailed|personal|formal|informal|professional|conversational|academic|reflective|thorough|truthful|simple|honesto|honesta|breve|claro|clara|honnete|bref|breve|precis)";
const FORM = new RegExp(
  any(
    `\\b(?:(?:in|write|use|about|around|approximately|roughly|at least|at most|no more than|up to|under|less than|keep it|keep this|to|of|maximum|max|en|unas|environ) ){0,4}${NUM}(?:(?: to | or |-| - )${NUM})?[ -](?:(?:short|brief|full|single|double-spaced|single-spaced) ){0,2}(?:words?|pages?|sentences?|paragraphs?|palabras|paginas?|parrafos?|oraciones|frases?|mots|phrases?|paragraphes?)\\b(?: (?:or (?:less|fewer|more|so)|max(?:imum)?|minimum|long|total)\\b)?`,
    `\\b(?:be|keep it|keep this|stay|se|sea|sois|soyez) (?:(?:as|very|fully) )?${LONG}(?:(?:, and |, | and | y | et )${LONG}){0,3}\\b`,
    `\\b(?:(?:use|in|with|keep) )?(?:(?:an?|your|the|un|une) )?${LONG}(?:(?:, and |, | and )${LONG}){0,3} (?:tone|voice|style|language|tono|ton)\\b`,
    `\\b(?:(?:write|use|using|in|en|a) ){0,3}(?:(?:the|la) )?(?:first[- ]person(?: voice)?|your own words|primera persona|premiere personne|tus propias palabras|(?:tes|vos) propres mots|(?:apa|mla|chicago) (?:style|format))\\b`,
    `\\b(?:write (?:it|this) )?(?:step by step|paso a paso|etape par etape|in (?:full|complete) sentences|in detail|honestly|briefly|clearly|please|if any|double-spaced|single-spaced)\\b`,
    `(?:^|[.;:] ?)(?:write|add|include|attach) (?:an?|one|your) (?:(?:short|brief|final|closing|honest|personal) ){0,3}(?:note|memo|paragraph) ?(?=$|[.;:(])`,
    // "Close the journal with a short note on ...": closing it is the note. "Conclude the paper and ..." is its own job
    `(?:^|[.;:] ?)(?:close|end|finish|conclude) (?:(?:the|this|your) )?(?:[a-z]{1,20})?(?= ?(?:with|by) | ?$| ?[.;:])`
  ),
  "g"
);
const GOOD = "credible|reliable|relevant|trustworthy|scholarly|accurate|peer-reviewed|recent|current";
// ... for this paper; ... and why; ..., as Smith (2019) describes it
const TAIL = new RegExp(
  `¤\\)?(?:,? (?:${any(
    `for ${DET}${SOURCES}`,
    `(?:for|in|on|during|throughout|to (?:write|complete)|while (?:writing|researching)) (?:this|the|your|each) (?:(?:final|research|term) )?${WORK}`,
    `(?:para|en) (?:este|esta|tu|el|la) (?:ensayo|trabajo|tarea|informe)|(?:pour|dans) (?:ce|cette|ton|votre|le) (?:travail|devoir|dissertation|essai|rapport)`,
    `(?:that )?(?:were|was|are|is) (?:${GOOD})(?: (?:and|or) (?:${GOOD}))?`,
    "and (?:how|why|when|where)(?= ?(?:$|[.;,)]))",
    "as [^.;¤]{1,100}? describes? it"
  )})\\b){1,3}`,
  "g"
);
const JOINS = /\b(?:and|then|also|or|with|including|finally|next|plus|as well as|y|et|puis|luego|tambien|aussi)\b/g;

// a heading that names such a part without saying whose it is ("Research process note", "AI use statement")
const NAMED = new RegExp(
  `^(?:(?:an?|the|your|short|brief) ){0,3}${any(
    `${PROCESS} process (?:note|memo|reflection|statement|log|narrative)`,
    `(?:generative )?ai (?:(?:use|usage|tools?|disclosure) ){0,2}(?:statement|disclosure|note|log|acknowledge?ment)`,
    "(?:literature |re)?search strategy",
    `(?:(?:una?|la|breve) ){0,2}(?:(?:nota|memo|reflexion|declaracion|informe) (?:breve )?(?:sobre|de|del) (?:(?:el|la|su) )?)?(?:proceso|estrategia) de (?:investigacion|busqueda|escritura|redaccion|revision)`,
    `(?:(?:une?|la|breve|courte) ){0,2}(?:(?:note|memo|reflexion|journal) (?:sur|de|du) (?:(?:le|la) )?)?(?:processus|demarche|strategie) de (?:recherche|redaction|revision|documentation)`,
    "declaracion (?:de|del|sobre el) uso de (?:la )?(?:ia|inteligencia artificial)",
    "declaration (?:d'utilisation|sur l'utilisation|d'usage) de l'(?:ia|intelligence artificielle)"
  )}$`
);
// under such a heading these words only name the same process again; any other word is a topic, or about others
const SAME = new Set(
  "a an the this that these it its any all each your you own how what which where why when who whether of on for to in was were is are did do used use using explain describe discuss outline identify tell say show state list note write give include disclose document reflect summarize process processes step steps strategy method methods tool tools ai generative assistance database databases keyword keywords search searches searched searching term terms research researching researched source sources found find checked check verified evaluated selected chosen chose located learned statement memo reflection s student revise revised revision draft drafted edit edited wrote changed".split(" ")
);
const PROCEDURE = /^(?:lab |experimental )?(?:procedures?|methods?|materials and methods)$/;
const DID_IT = /\b(?:what you (?:actually )?did|how you did it|the steps you (?:took|followed))\b/g;

/** Same length, lower case, no accents: what is found here is cut from the original. (pure) */
const plain = (x: string) =>
  x.replace(/[^\0-\x7f]/g, (c) => {
    const d = /[–—]/.test(c) ? "-" : c.normalize("NFD")[0].toLowerCase();
    return d.length === c.length ? d : "x";
  }).toLowerCase();
/** The student's own voice and the teacher's read the same: "my process" is "your process". (pure) */
const toYou = (x: string) => x.normalize("NFC").replace(/[‘’]/g, "'").replace(/\bmy\b/gi, "your").replace(/\bI\b/g, "you").replace(/ *\n\s*/g, "; ").replace(/\s+/g, " ").replace(/¤/g, " ").trim();
const SEARCHED = /\b(?:search\w*|sources|articles|research|scholarly)\b/;
const NAMES_SOURCES = new RegExp(`\\b${SOURCES}`);

type Read = { asks: string[]; rest: string };
/** The asks about the student's own process in a text, and what it says besides them and their form. (pure) */
function read(text: string, around = "", already = false, lab = false): Read {
  const t = toYou(text);
  const p = plain(t);
  const asks: string[] = [];
  let out = "";
  let at = 0;
  const take = (from: number, len: number) => {
    asks.push(t.slice(from, from + len));
    out += "¤";
    at = from + len;
  };
  for (const m of p.matchAll(ASK)) {
    out += p.slice(at, m.index);
    at = m.index;
    const g = m.groups!;
    const before = out.slice(-160);
    const asked =
      g.more ? already || asks.length > 0
      : g.np ? GOVERNS.test(before) && !WOULD_TELL.test(before)
      : g.them ? already || asks.length > 0 || NAMES_SOURCES.test(p.slice(Math.max(0, m.index - 400), m.index))
      : g.terms ? SEARCHED.test(`${around} ${p.slice(Math.max(0, m.index - 200), m.index + m[0].length)}`)
      : true;
    if (asked && !NOT_ASKED.test(before)) take(m.index, m[0].length);
  }
  out += p.slice(at);
  if (lab)
    out = out.replace(DID_IT, (x) => {
      asks.push(x);
      return "¤";
    });
  const rest = out.replace(TAIL, "¤").replace(FORM, " ").replace(/[ ,]{2,}/g, " ").replace(LEAD, "¤").replace(/(^|[ .;:])\(?(?:\d|[a-z])\)/g, "$1").replace(JOINS, " ").replace(/[^\p{L}\d]+/gu, " ").trim();
  return { asks, rest };
}
const asks = (x: string) => read(x, "", false).asks.length > 0;

type Split = { own: boolean; note: string; components: string[] } | null;
/** What a part asks of the student's own process: nothing (null), only that (own), or that beside something else. (pure) */
function readPart(p: Asks): Split {
  const heading = toYou(p.heading).replace(/^(?:part|section)?\s?\d*\s?[:.)-]\s?/i, "").replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim();
  const h = read(heading, "search");
  const bare = NAMED.test(plain(heading));
  const lab = PROCEDURE.test(plain(heading.split(":")[0].trim()));
  const inHeading = h.asks.length > 0 || (lab && plain(heading).search(DID_IT) >= 0);
  const goal = read(p.goal, plain(heading), inHeading, lab);
  const comps = p.components.map((c) => ({ c, ...read(c, plain(`${heading} ${p.goal}`), inHeading || goal.asks.length > 0) }));
  // (under a heading that is that part by name, its own words say nothing new)
  const nothingElse = (rest: string) => !rest || ((bare || inHeading) && rest.split(" ").every((w) => SAME.has(w)));
  const only = nothingElse(goal.rest) && comps.every((x) => nothingElse(x.rest)) && !(h.asks.length && /\b(?:and|y|et)\b|&/.test(plain(heading).replace(plain(h.asks.join(" ")), "")));
  const said = [...goal.asks, ...comps.flatMap((x) => x.asks)];
  if (!inHeading && !said.length && !(bare && only)) return null;
  return { own: only, note: [...new Set(said.length ? said : [heading])].join("; "), components: comps.filter((x) => !x.asks.length || !nothingElse(x.rest)).map((x) => x.c) };
}
/** Does this part ask ONLY how the student worked? When unsure it's an ordinary part (the net below still reads it). (pure) */
export const asksOwnProcess = (p: Asks): boolean => !!readPart(p)?.own;
/** The process note asked for inside a part with other content, or null. The goal is kept whole, so nothing the
 *  assignment asks for is ever dropped; a required piece that is only the note is the student's. (pure) */
export function foldedNote(p: Asks): { content: string; components: string[]; note: string } | null {
  const r = readPart(p);
  return r && !r.own ? { content: p.goal, components: r.components, note: r.note } : null;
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
  const x = withoutBrackets(withoutQuotes(s)).replace(BY_HOW, " ");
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
  const said = (t: string) => withoutBrackets(withoutQuotes(t)).normalize("NFC").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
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
