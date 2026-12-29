// "Make me a slideshow on ...", "write a research article in MLA on ...", "turn this into a Word file", "make it shorter": what a
// student wants made, turned into something else, or changed, in Aevos. Read here, on this Mac, before anything that would take
// it for a page in Chrome. (Dec 29 2026: "create me a google doc ... i want a research article in mla format on why fortnite is
// the best game ever made" was read as "edit the paper that is open", and nothing was made.) Pure (tests/makeAsk.test.ts).
import { stripFiller } from "./decide";

export type FileAsk = {
  what: "doc" | "slides" | "sheet" | "code";
  /** what it is, in a word or two: "research article", "resume", "poster". "" when they only said "a document" */
  kind: string;
  /** the whole ask, as they said it */
  text: string;
  /** they want it in Google */
  google: boolean;
  /** the kind of file they named */
  as: "" | "docx" | "pdf" | "pptx" | "xlsx" | "csv";
  /** no topic yet: he asks once */
  bare: boolean;
  /** only "a file": he asks what kind too */
  open: boolean;
  /** made from what is there: their file, the last thing he made, or his last answer */
  from: boolean;
};

const SLIDES = "(?:slide ?shows?|slide ?decks?|power ?points?(?: presentations?| slides?| decks?)?|pptx?|google slides|slides|presentations?|keynotes?(?: presentation)?|pitch decks?)";
const POSTER = "(?:(?:research |science |academic |class )?posters?|flyers?|fliers?|brochures?|infographics?)";
const SHEET = "(?:spread ?sheets?|excel(?: (?:file|sheet|spreadsheet|doc(?:ument)?|workbook))?s?|google sheets?|xlsx|csv(?: file)?|workbooks?|(?:monthly |weekly |semester |college |student |personal |spring |fall |dorm )*budget(?: (?:sheet|tracker|spreadsheet|template))?|(?:gpa|grade|expense|spending|habit|workout|hours?) (?:tracker|calculator|log|sheet)(?= (?:in|as|spread|excel|sheet)))";
const PAPER = "(?:(?:[a-z]+ )?research (?:papers?|articles?|essays?|reports?)|term papers?|(?:argumentative|persuasive|expository|narrative|analytical|compare and contrast|comparison|cause and effect|rhetorical analysis|literary analysis|synthesis|critical|reflective|five paragraph|5 paragraph|college|scholarship|admissions?|history|english|short|long|full|mla|apa|chicago) (?:papers?|essays?|articles?)|papers?|essays?|articles?|lit(?:erature)? reviews?|annotated bibliograph(?:y|ies))";
const DOC = `(?:${PAPER}|resumes?|résumés?|c\\.?v\\.?|curriculum vitae|cover letters?|letters? of (?:recommendation|intent|interest|resignation)|recommendation letters?|thank.?you letters?|letters?|lab reports?|lab write.?ups?|book reports?|(?:business|progress|field|case|technical|incident|formal|group|project|research|market(?:ing)?|financial|company|summary) reports?|reports?|(?:project |research |business |grant )?proposals?|business plans?|marketing plans?|lesson plans?|(?:project |group |team )?(?:contracts?|charters?)|memos?|case stud(?:y|ies)|swot analys[ie]s|executive summar(?:y|ies)|one.?pagers?|fact sheets?|handouts?|work ?sheets?|speech(?:es)?|scripts?|personal statements?|statements? of purpose|reflections?|journal entr(?:y|ies)|abstracts?|(?:essay |paper |speech |research )?outlines?|press releases?|blog posts?|agendas?|meeting minutes|position papers?|policy briefs?|briefs?(?=\\s*(?:on|about|for|of)\\b|\\s*[.!?]|\\s*$)|(?:professional|short|speaker|author|linkedin|artist) bios?|(?:movie|film|book|article|peer) reviews?|critiques?|short stor(?:y|ies)|poems?|syllabus|instructions|user manuals?|manuals?|rubrics?)`;
const PLAIN_DOC = "(?:google docs?|(?:ms |microsoft )?word (?:docs?|documents?|files?)|docx?(?: files?)?|documents?|docs?|pdfs?(?: files?)?|text files?)";
const CODE = "(?:(?:python|java ?script|java|c\\+\\+|c#|c|r|sql|html|css|type ?script|swift|matlab|bash|shell|php|ruby|go|rust|kotlin) (?:files?|scripts?|programs?|code|class|functions?)|\\.?(?:py|js|java|cpp|html|css|sql|r) files?|code files?)";
const MAKE = "(?:make|create|write|draft|generate|build|prepare|put together|type up|type|design|produce|start|whip up|give|get|do|compose|develop|craft|print out|cook up)";
const LEAD = "(?:(?:please|can you|could you|would you|will you|can u|could u|pls|help me(?: to)?|go ahead and|i (?:want|need|would like|'d like) you to|i'?d like you to|let'?s|now|then|also|just|actually|instead|try to|you can)[\\s,]+)*";
const FOR_ME = "(?:\\s+(?:me|us))?";
const DET = "(?:\\s+(?:up))?(?:\\s+(?:a|an|the|my|our|some|one|another|this|new|real|actual|full|complete|quick|nice|good|great|simple|short|long|detailed|professional|proper|basic|clean|small|big|whole|sample|blank|working|well written|(?:\\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)(?:\\s*(?:-|to)\\s*\\d{1,4})?[\\s-]*(?:pages?|words?|slides?|minutes?|mins?|paragraphs?|full)?|double.spaced|mla|apa|chicago(?: style)?|formatted|format|formal|class|school|college|group|final))*";
const WANT = "(?:i (?:want|need|have to (?:make|write|do|create)|gotta (?:make|write)|must (?:make|write)|need to (?:make|write|create|do)|would like|'d like)|i'?d like|need|want|looking for)";
const re = (noun: string) => new RegExp(`^${LEAD}(?:${MAKE}${FOR_ME}|${WANT})${DET}\\s+(${noun})\\b`, "i");
/** "a slideshow about X", with no verb at all. */
const bareNoun = (noun: string) => new RegExp(`^(?:a|an|another|one more|\\d{1,2}[\\s-](?:slide|page|minute))${DET}\\s+(${noun})\\b(?=.*\\b(?:on|about|for|of|over|explaining|comparing|arguing)\\b)`, "i");
/** "my biology presentation", "a marketing pitch deck": up to three words in front of it. */
const loose = (noun: string) => new RegExp(`^${LEAD}(?:${MAKE}${FOR_ME}|${WANT})${DET}\\s+(?:(?!(?:about|on|of|for|from|with|to|that|which|in|my|your|and|or|list|summary|picture|image|drawing|diagram|graph|chart|table|note|notes|quiz|flash|cards|question|questions|title|titles|topic|topics|idea|ideas|name|names|sentence|paragraph|copy|version|outline|calendar|reminder|email|plan|word|slide|page|folder|link|search|list)\\b)[\\w'&+.-]+\\s+){1,3}(${noun})\\b`, "i");

// never something to make here: questions about how, things other parts of him do, or a line that says not to
const HOW = /^(?:(?:hey|ok(?:ay)?|so|milo)[\s,]+)*(?:how|what|why|when|where|who|which|should|is|are|was|were|does|did|do i|do you|am i|can i|could i|have|has|explain|tell me|show me how|teach|define|whats|what's)\b/i;
const NOT = /^(?:don'?t|do not|never|stop|no\b)/i;
const ELSEWHERE = /\b(?:e-?mail|text message|discussion (?:post|board|reply)|post (?:it )?(?:on|to) d2l|calendar|reminder|alarm|timer|tweet|instagram|tik ?tok|in chrome|on (?:the )?(?:web|website)|website|web ?page|app|game)\b/i;
const STUDY = /\b(?:flash ?cards?|quiz(?:zes)?|practice (?:test|exam|problems|questions)|study guide|review sheet|cheat ?sheet|study notes|notes)\b/i;
const EDITING = /^(?:(?:please|can you|could you|will you|would you|help me|i (?:want|need) you to)[\s,]+)*(?:fix|edit|proof ?read|revise|improve|polish|correct|check|grade|review|rewrite|reword|rephrase|shorten|cut|trim|expand|lengthen|format|reformat|tighten|clean up|finish|continue|add|insert|remove|delete|replace|change|update|swap|move|simplify|strengthen|critique|humanize|paraphrase|translate)\b/i;
const FROM = /\b(?:(?:from|of|out of|based on|using|with) (?:this|that|these|those|it|them|what (?:you|i) (?:just )?(?:said|wrote|made|told me|have|sent)|the (?:file|files|pdf|reading|article|chapter|notes?|doc|document|paper|essay|slides?|chat|above|attached|attachment|assignment|rubric|answer|summary|table|spreadsheet|outline)|my (?:file|files|notes?|pdf|slides|outline|draft|paper|essay|lecture|document|doc|reading|resume|data))|(?:this|that|these|the attached|the above|my) (?:files?|pdf|readings?|chapter|assignment|notes|outline|rubric|prompt)|(?:this|that) (?:article|document|doc|paper|essay)|attached|above)\b/i;
const TURN = new RegExp(`^${LEAD}(?:turn|convert|change|make|put|export|save|transform|get|give me|send me|download)\\s+(?:me\\s+)?(?:this|that|it|these|those|them|the (?:\\w+ ){0,3}\\w+|my (?:\\w+ ){0,3}\\w+)(?: up)?\\s+(?:in|into|to|as|in the form of)\\s+(?:a |an |some |the )?(?:\\w+ ){0,2}?(${SLIDES}|${POSTER}|${SHEET}|${DOC}|${PLAIN_DOC})\\b`, "i");
/** "make it a powerpoint", "make that a one pager" */
const MAKE_IT = new RegExp(`^${LEAD}(?:make|do) (?:it|this|that|these|those) (?:a |an |some )(?:\\w+ ){0,2}?(${SLIDES}|${POSTER}|${SHEET}|${DOC}|${PLAIN_DOC})(?=[\\s.!?]*$| (?:instead|please|now|for)\\b)`, "i");
/** "make my paper better" is a change to it. */
const BETTER = new RegExp(`^${LEAD}make (?:my|the|this|that|it)\\b.*\\b(?:better|short(?:er)?|long(?:er)?|strong(?:er)?|sound|flow|read|look|more|less|clear(?:er)?|clean(?:er)?|fit|simpler|nicer|perfect|good|great|formal|bold|\\d+ (?:pages?|words?))\\b`, "i");
const TOPIC = /\b(?:about|on|over|regarding|discussing|explaining|arguing|analy[sz]ing|comparing|titled|called|covering|why|how|whether|that [a-z]+s|applying|to (?:my|the|a|an|track|calculate|figure|help|plan|manage|keep|persuade|convince|explain|show|print|sort|find|read|count)|of (?!it\b|paper\b)|for (?!me\b|us\b|(?:my |the |a )?(?:class|school|college|homework|tomorrow|today|tonight|later|now|monday|tuesday|wednesday|thursday|friday)\b)|with (?!sources|citations|works cited|references|me\b))\b\s*:?\s*\S/i;
/** Where it should be made is not what it is about. */
const PLACE = /[\s,]*\b(?:(?:right )?(?:here|inside|in|within|into)(?: of)? (?:this|the|our|my) (?:chat|app|conversation|window|thread|system)|in here|right here|here in (?:the|this) chat|in aevos)\b(?: so (?:that )?(?:i|we) can (?:access|see|open|find|get|use|edit|read) (?:it|to it|that)(?: (?:from )?here| later| easily| in here)?)?/gi;
const ACCESS = /[\s,]*\bso (?:that )?(?:i|we) can (?:access|see|open|find|get to|use|edit|read|download) (?:it|that)(?: (?:from )?here| later| easily| in here)?/gi;
const GOOGLE = /\bgoogle (?:docs?|slides?|sheets?|drive|documents?)\b/i;

const clean = (raw: string) => stripFiller(raw).replace(/\s*\(for [^()]+\)\s*$/, "").replace(/[“”]/g, '"').replace(/’/g, "'").replace(/\s+/g, " ").trim();
/** The ask without its small talk, and without where it should be made. */
export const askOnly = (raw: string) => clean(raw).replace(ACCESS, "").replace(PLACE, "").replace(/\s+([,.?!])/g, "$1").replace(/\s+/g, " ").trim();

const one = (noun: string): string => noun.toLowerCase().replace(/^(?:mla|apa|chicago|short|long|full)\s+/, "").replace(/\bres(?:u|ú)m(?:e|é)s?\b/, "resume").replace(/résumés?/, "resume").replace(/^(?:english|history|college|full|class|my) (?=\w)/, "").replace(/ies$/, "y").replace(/(?<=[a-rt-z])(?<!si|u)s$/, "").replace(/^(?:c\.?v\.?|curriculum vitae)$/, "resume").trim();
const asOf = (t: string): FileAsk["as"] => (/\bpdfs?\b/i.test(t) ? "pdf" : /\bcsv\b/i.test(t) ? "csv" : /\b(?:excel|xlsx)\b/i.test(t) ? "xlsx" : /\b(?:power ?points?|pptx?)\b/i.test(t) ? "pptx" : /\b(?:word (?:docs?|documents?|files?)|docx?(?= files?\b)|docx)\b/i.test(t) ? "docx" : "");
function build(what: FileAsk["what"], kind: string, t: string, o: Partial<FileAsk> = {}): FileAsk {
  return { what, kind, text: t, google: GOOGLE.test(t), as: asOf(t), bare: false, open: false, from: FROM.test(t), ...o };
}
/** The kind of thing their words name, best guess first: a poster is slides, a "google doc with a resume in it" is a resume. */
function nounIn(t: string, m: RegExpMatchArray): string {
  // "a google doc ... inside the doc i want a research article": the kind of paper beats the kind of file
  const rest = t.slice(m.index! + m[0].length), better = rest.match(new RegExp(`\\b(?:i (?:want|need)|with|for|containing|that (?:has|is|contains)|of|to be|write|make it|should be|put)\\s+(?:me\\s+)?(?:a|an|my|the)?(?:\\s+(?:\\d+|one|two|three|four|five|short|long|full))?(?:[\\s-]+(?:page|word))?\\s*(${DOC})\\b`, "i"));
  return better?.[1] ?? "";
}
/** "I have to write a paper on X" is an ask here; "what is a paper" isn't. */
export function fileAsk(raw: string): FileAsk | null {
  if (raw.length > 6000) return null;
  const t = askOnly(raw);
  if (!t || NOT.test(t) || (HOW.test(t) && !/^(?:can|could|would|will) you\b/i.test(t))) return null;
  // "summarize this in a word doc", "read this and make a slideshow", "here's my prompt, write me an essay"
  const into = t.match(INTO_FILE);
  if (into) return build(kindOf(into[1]), new RegExp(`^(?:${PLAIN_DOC}|${SLIDES}|${SHEET})$`, "i").test(into[1]) ? (kindOf(into[1]) === "slides" ? "slides" : kindOf(into[1]) === "sheet" ? "spreadsheet" : "summary") : one(into[1]), t, { from: true });
  const second = GIVEN.test(t) ? t.match(THEN_MAKE)?.[1] : undefined, then = second ? fileAsk(second) : null;
  if (then) return { ...then, text: t, from: true, bare: false };
  if (THEIRS.test(t) && !TOPIC.test(t.replace(THEIRS, ""))) return null;
  if (HAVE_IT.test(t) || LOOKING.test(t)) return null;
  // turned into something else
  const turn = t.match(TURN) ?? t.match(MAKE_IT);
  if (turn && !STUDY.test(turn[1])) {
    const n = turn[1];
    // "make it a paragraph", "make the intro a quote" is a change, not another file
    if (new RegExp(`^${SLIDES}$`, "i").test(n)) return build("slides", "slides", t, { from: true });
    if (new RegExp(`^${POSTER}$`, "i").test(n)) return build("slides", one(n), t, { from: true });
    if (new RegExp(`^${SHEET}$`, "i").test(n)) return build("sheet", "spreadsheet", t, { from: true });
    return build("doc", new RegExp(`^${PLAIN_DOC}$`, "i").test(n) ? "" : one(n), t, { from: true });
  }
  if (EDITING.test(t) || (BETTER.test(t) && !TURN.test(t))) return null;
  const hit = (noun: string, far = true) => t.match(re(noun)) ?? t.match(bareNoun(noun)) ?? (far ? t.match(loose(noun)) : null);
  const head = t.slice(0, 160);
  let m: RegExpMatchArray | null;
  const topical = (after: string, all = t) => TOPIC.test(after) || TOPIC.test(all.replace(/^.*?\b(?:slides?|deck|presentation|paper|essay|article|report|doc|document|file)\b/i, ""));
  const finish = (a: FileAsk, at: RegExpMatchArray): FileAsk => {
    const after = t.slice(at.index! + at[0].length), before = at[0].slice(0, at[0].length - at[1].length);
    // "a biology presentation" names a subject, "a presentation" doesn't
    const named = before.match(new RegExp(`\\b(?!(?:a|an|the|my|our|me|us|some|new|quick|short|long|nice|good|great|simple|full|google|word|excel|power|point|class|school|college|group|final|page|slide|minute|mla|apa|chicago|style|format|formatted|want|need|make|create|write|draft|generate|build|give|do|get|prepare|design|please|can|could|you|would|like|for|have|to|this|that|up|one|another|help|let'?s|now|just|real|start|type|put|together|research|five|paragraph)\\b)[a-z]{4,}\\b(?=[\\w\\s'-]*$)`, "i"));
    const own = /\b(?:budget|gpa|grade|expense|syllabus|group contract)\b/i.test(at[1]);
    const has = a.from || own || topical(after) || after.replace(/^[\s,.:?!]+|(?:please|for me|thanks|thank you|pls)[\s.!?]*$/gi, "").split(/\s+/).filter((w) => w.length > 2 && !/^(?:for|class|my|the|and|with|sources|citations|pages?|words?|slides?|long|format|mla|apa|chicago|style|due|tomorrow|today|tonight|school|google|doc|docs|word|pdf|file|please|here|chat|this|that|can|you|make|want|need|it|in|english|history|homework|college)$/i.test(w)).length > 1 || (!!named && a.what === "slides" && before.split(/\s+/).length > 3);
    return { ...a, bare: !has || (a.kind === "resume" && !a.from && !topical(after)) };
  };
  if (ELSEWHERE.test(head) && !/\b(?:resume|cover letter|paper|essay|article|report|slides?|slide ?show|presentation|power ?point|poster|flyer|word doc|google doc|pdf|spreadsheet|excel|html|javascript)\b/i.test(head)) return null;
  if (/\bdiscussion (?:post|board|reply|response)\b/i.test(t) || /^(?:.{0,30})\b(?:e-?mail|text)\b (?:to|my)\b/i.test(t)) return null;
  // a study tool stays a study tool, unless it has to be a file
  const file = new RegExp(`\\b(?:${PLAIN_DOC}|word|pdf|printable|power ?point)\\b`, "i").test(t);
  if (STUDY.test(head) && !new RegExp(`\\b${SLIDES}\\b|\\b(?:paper|essay|article|report|resume)\\b`, "i").test(head)) return file && /\b(?:study guide|review sheet|cheat ?sheet|practice (?:test|exam))\b/i.test(head) && MAKES.test(t) ? build("doc", head.match(/study guide|review sheet|cheat ?sheet|practice (?:test|exam)/i)![0].toLowerCase(), t) : hit(PLAIN_DOC, false) && FROM.test(t) ? build("doc", "", t) : null;
  // "do my paper", "start my essay": the one that is due, which another part of him works on
  if (new RegExp(`^${LEAD}(?:do|start) my\\b`, "i").test(t) && !TOPIC.test(t)) return null;
  for (const n of [SLIDES, POSTER, SHEET, DOC]) if ((m = hit(n)) && ABOUT_IT.test(t.slice(m.index! + m[0].length))) return null; // ("give me essay topics")
  if ((m = hit(CODE))) return finish(build("code", "code", t), m);
  if ((m = hit(SLIDES))) return finish(build("slides", "slides", t), m);
  if ((m = hit(POSTER))) return finish(build("slides", one(m[1].replace(/^(?:science|academic|class) /i, "")), t), m);
  if ((m = hit(SHEET))) return finish(build("sheet", "spreadsheet", t), m);
  if ((m = hit(DOC))) return finish(build("doc", one(m[1]), t), m);
  if ((m = hit(PLAIN_DOC, false))) {
    const better = nounIn(t, m);
    return finish(build("doc", better ? one(better) : "", t), m);
  }
  if ((m = t.match(re("files?(?! (?:cabinet|folder))")))) return { ...finish(build("doc", nounIn(t, m) ? one(nounIn(t, m)) : "", t), m), open: true };
  return null;
}
const kindOf = (n: string): FileAsk["what"] => (new RegExp(`^(?:${SLIDES}|${POSTER})$`, "i").test(n) ? "slides" : new RegExp(`^${SHEET}$`, "i").test(n) ? "sheet" : "doc");
const INTO_FILE = new RegExp(`^${LEAD}(?:summari[sz]e|outline|organi[sz]e|compile|explain|list|translate|write up|sum up)\\b.{0,120}?\\b(?:in|into|as|on)\\s+(?:a |an |one )?(?:\\w+ )?(${SLIDES}|${POSTER}|${SHEET}|${PLAIN_DOC})\\b`, "i");
/** They hand something over first, and then ask. */
const GIVEN = new RegExp(`^${LEAD}(?:read|look (?:at|over)|go (?:through|over)|use|take|open|here'?s|here is|here are|heres|this is|these are|attached|i (?:attached|uploaded|added)|based on|using|from|with)\\b`, "i");
const THEN_MAKE = new RegExp(`(?:\\b(?:and|then|to|so)\\s+(?:then\\s+)?|[,.;:!-]\\s*|\\b(?:prompt|rubric|assignment|notes|file|pdf|this|these|it|them)\\s+)((?:(?:please|can you|could you|now|just|i need you to|i want you to)\\s+)*${MAKE}\\s.{3,})$`, "i");
/** "do the worksheet", "get my syllabus", "i need my slides from class": something that is there already. */
const THEIRS = new RegExp(`^${LEAD}(?:(?:do|get|finish|complete|give me|show me|open|answer|fill out|help me with)\\s+(?:the|my|this|that|our)\\s+(?!.*\\b(?:into|in|as|to)\\s+(?:a |an )?(?:${PLAIN_DOC}|${SLIDES}|${SHEET})\\b)|${WANT}\\s+(?:the|my|our)\\s+(?:\\w+ ){0,2}(?:syllabus|agenda|slides|worksheet|rubric|instructions|manual)\\b)`, "i");
/** "i want my paper to sound better", "i need my resume reviewed", "answers to the worksheet" */
const HAVE_IT = new RegExp(`^${LEAD}(?:${WANT}|get|have)\\s+(?:my|the|this|our)\\s+(?:[\\w'-]+ ){0,4}?(?:to (?:be|sound|look|read|flow|have|feel|get)\\b|(?:reviewed|checked|edited|graded|proof ?read|fixed|corrected|done|finished|formatted|better|shorter|longer)\\b)|\\banswers?(?: key)? (?:to|for|of|on)\\b`, "i");
/** Sources to read are looked for, not written: "i need 5 scholarly articles on sleep". */
const LOOKING = new RegExp(`^${LEAD}(?:${WANT}|give(?: me)?|get(?: me)?|find(?: me)?)\\s+(?:me\\s+)?(?:(?:some|a few|a couple(?: of)?|more|\\d{1,2}|two|three|four|five|six|seven|eight|ten)\\s+(?:[\\w-]+ ){0,3}?(?:articles|papers|reports|case studies|essays|sources|studies)\\b|(?:[\\w-]+ ){0,3}?(?:scholarly|peer.?reviewed|academic|journal|news)\\s+(?:[\\w-]+ )?(?:articles?|papers?|sources?|stud(?:y|ies))\\b)`, "i");
/** Something about one, not one. */
const ABOUT_IT = /^['’]?s?\s+(?:due dates?|deadlines?|topics?|prompts?|rubrics?|questions?|ideas?|titles?|grades?|scores?|feedback|tips|help|advice|names?|requirements?|examples?)\b/i;
const MAKES = new RegExp(`^${LEAD}(?:${MAKE}|${WANT})\\b`, "i");

// ---------- his one question, and what comes back ----------
export type Wait = { ask: FileAsk; at: number; /** the chat it was asked in */ chat?: string };
export const WAIT_MS = 10 * 60e3;
/** What he asks when the ask has no topic. One question, never two. */
export function whatFor(a: FileAsk): string {
  if (a.open) return "Sure. What should it be, and what about? A paper, slides, a spreadsheet, a resume, anything for school.";
  if (a.what === "slides" && a.kind === "slides") return "Sure. What are the slides about, and how many do you need?";
  if (a.what === "slides") return `Sure. What is the ${a.kind} for, and what should it say?`;
  if (a.what === "sheet") return "Sure. What should the spreadsheet keep track of?";
  if (a.what === "code") return "Sure. What should the code do?";
  if (/resume/.test(a.kind)) return "Sure. Tell me your school, your jobs, clubs and skills. I'll leave a yellow spot for anything missing.";
  if (/letter/.test(a.kind)) return `Sure. Who is the ${a.kind} to, and what is it for?`;
  return `Sure. What is the ${a.kind || "document"} about? Say how long and which format if it matters.`;
}
const DROP = /^(?:(?:oh|ok(?:ay)?|actually|um+|wait|no)[\s,]+)*(?:no|nope|nah|never ?mind|nvm|cancel(?: (?:it|that))?|stop|forget (?:about )?(?:it|that)|not (?:now|anymore|any more)|nothing|no thanks?(?: you)?|skip it|don'?t worry(?: about it)?|i'?m good|leave it)(?:[\s,]+(?:milo|thanks?|thank you|please|about (?:it|that)))*[\s.!]*$/i;
/** Said, but it isn't a topic. */
const FILLER = /^(?:ok(?:ay)?|k|yes|yeah|yep|yup|sure|please|thanks?|thank you|ty|cool|great|good|hi|hey|hello|hmm+|um+|idk|i do(?:n'?t| not) know|not sure|whatever|anything|any|you (?:pick|choose|decide)|surprise me|lol|perfect|do it|go ahead|sounds good)(?:[\s,]+(?:please|milo|yet|thanks|sure))*[\s.!?]*$/i;
const ORDER = /^(?:(?:please|can you|could you|now|milo|just)[\s,]+)*(?:(?:open|close|check|search|start|play|set|add|delete|schedule|cancel|text|call|email|solve|find|look up|summari[sz]e|translate|explain|turn|switch|put|pause|resume|join|graph|draw)\s+(?:my|the|a|an|it|this|that|me|us|some|up|for|in|on|off|to|d2l|chrome|notes|out|and|x|y|\d+)\b|(?:go to|take me|show me|quiz me|quiz|teach me|remind me|help me (?:study|with)|tell me|log|sign)\b)/i;
const OWN_QUESTION = /^(?:what|why|how|when|where|who|which|whose|is|are|was|does|did|do|am|can|could|should|will|would|have|has)\b/i;
/** Does a line that starts like a question name a topic ("why rome fell", "should college be free"), or ask him something? */
const isTopic = (t: string, q: boolean): boolean => {
  if (/\b(?:i|i'm|my|me|you|your|we|our)\b/i.test(t) || /\b(?:time|weather|due|today|tomorrow|tonight|this week|date|capital of|homework)\b/i.test(t) || t.split(/\s+/).length < 3) return false;
  return !q || (/^(?:is|are|does|do|should|can|could|will|has)\b/i.test(t) && t.split(/\s+/).length > 3 && !/^\w+ (?:it|this|that|there|he|she)\b/i.test(t));
};
/** The line after his question. null: something else, the question is over. `again`: they only said where it should be made. */
export function answerTo(w: Wait, raw: string, now = Date.now()): { ask: FileAsk } | { again: string } | { drop: true } | null {
  if (now - w.at > WAIT_MS) return null;
  const said = clean(raw), t = askOnly(raw), ask = w.ask.open ? "What should I make, and what about?" : whatFor(w.ask).replace(/^Sure\. /, "");
  if (DROP.test(said)) return { drop: true };
  if (FILLER.test(said)) return { again: ask };
  const fresh = fileAsk(raw);
  if (fresh?.from && t.match(MAKE_IT)) return { ask: { ...fresh, from: false, bare: true } }; // ("make it a paper instead": still no topic)
  if (fresh && !fresh.bare) return { ask: { ...fresh, google: fresh.google || w.ask.google, as: fresh.as || w.ask.as, open: false } };
  // "i want it made inside the chat": that is where it is made anyway
  if (/\b(?:chat|here|in aevos|this app)\b/i.test(said) && /^(?:i (?:want|need|would like)|i'?d like|make|put|do|can you|please|just|it|in|inside|here|right|no,?)\b/i.test(said) && (t.split(/\s+/).length < 7 || /^(?:i (?:want|need) it|make it|put it|just)\b[\s\w]*$/i.test(t)) && !TOPIC.test(t)) return { again: `It will be right here in the chat. ${ask}` };
  // another kind and still no topic: "slides", "a paper please"
  const named = fresh ?? fileAsk(`make a ${said.replace(/^(?:a|an|the|some|just|maybe|like)\s+/i, "")}`);
  if (named?.bare && !named.open && said.split(/\s+/).length < 8) return { ask: named };
  if (named && !named.bare && !named.open && w.ask.open) return { ask: { ...named, text: said, google: named.google || w.ask.google } };
  // "why rome fell" and "is social media bad for teens" are topics; "how do i study better?" is a question of its own
  if (OWN_QUESTION.test(said) && !isTopic(said, raw.trim().endsWith("?"))) return null;
  if (ORDER.test(said) || /^[\d\s+*/().=^x-]+$/i.test(said)) return null;
  if (said.length < 2) return null;
  return { ask: { ...w.ask, text: `${w.ask.text.replace(/[\s?.!]+$/, "")}: ${said}`, bare: false, open: false, google: w.ask.google || GOOGLE.test(said), as: w.ask.as || asOf(said) } };
}

// ---------- changing what is there ----------
/** What a paper, slides or a sheet is made of. */
const PARTS = "(?:paper|essay|article|report|document|doc|letter|cover letter|resume|intro(?:duction)?|conclusion|thesis(?: statement)?|headings?|subheadings?|sections?|paragraphs?|sentences?|body|sources?|citations?|works cited|references|bibliography|slides?|deck|presentation|slide ?show|notes on (?:it|slide)|colou?rs?|theme|background|table|chart|graph|bullets?|bullet points?|columns?|rows?|cells?|totals?|spread ?sheet|budget|poster|flyer|tone|format(?:ting)?|font|spacing|margins?|grammar|spelling|punctuation|wording|quotes?|examples?|details?|evidence|statistics|transitions?|words?|pages?|text|title page|code|script|comments|speaker notes)";
/** Only when it is what the verb is about: "change the title", "change my name". */
const NEAR = "(?:title|name|professor|date|first|second|third|fourth|fifth|last|middle|end|ending|beginning|start|whole thing|everything|part|line|one)";
/** Other parts of the app, and of a student's day. "Rename this chat" is not about the paper in it. */
const NOT_IT = "(?:chats?|tabs?|windows?|class(?:es)?|courses?|schedule|exams?|quiz(?:zes)?|tests?|rooms?|settings?|app|volume|voice|music|song|timer|screen|homework|flash ?cards?|expressions?|equations?|fractions?|integrals?|polynomials?|inequalit(?:y|ies)|problems?|password|account|friends?|files?|folder|project|mode|event|meeting|task|deadline|grade)";
const EDIT = "(?:make|turn|set|keep|add|include|insert|put|change|fix|edit|proof ?read|revise|improve|polish|correct|rewrite|reword|rephrase|redo|shorten|cut|trim|expand|lengthen|extend|format|reformat|tighten|clean up|simplify|strengthen|remove|delete|drop|take out|take off|get rid of|replace|swap|move|rename|update|merge|split|combine|sort|reorder|humanize|paraphrase|translate|bold|cite|double.?space|use|switch|give|develop|finish|continue|fill in)";
const AFTER = new RegExp(`^${LEAD}${EDIT}(?: (?:in|out|up|back))?\\s+(.*)$`, "i");
const DETS = "(?:(?:me|a|an|the|my|our|this|that|these|those|its|his|her|each|every|all|of|some|more|another|one more|one|two|three|four|five|few|couple|any|new|\\d+(?:st|nd|rd|th)?)\\s+)*";
const JUST = /^(?:(?:a (?:little|bit)|much|way|even|make|now|and|but|can you|please)\s+)*(?:shorter|longer|simpler|more (?:formal|casual|detail(?:ed|s)?|sources|professional|persuasive|examples|colou?rful|slides|pages|serious|fun)|less (?:formal|wordy|text|words)|fewer (?:words|slides|bullets)|too (?:long|short|formal|wordy|casual|much text)|in (?:mla|apa|chicago)(?: format| style)?|darker|brighter)\b/i;
const ASK_IT = /^(?:how (?:many (?:words?|pages?|slides?|paragraphs?|sources?|citations?)|long) (?:is|are|does|do|did) (?:it|this|that|(?:my|the) (?:paper|essay|article|report|doc(?:ument)?|intro|conclusion|slides?|deck|presentation|speech|letter|resume))\b(?! (?:to|until|before))|(?:is|does|do|are|did) (?:it|this|my|the)\b.{0,60}\b(?:good|strong|clear|enough|long|short|too|okay|ok|right|correct|make sense|flow|mla|apa|chicago|double.?spaced|formal|cited|persuasive|convincing|answer the prompt|work)\b|what(?:'s| is) (?:the|my) (?:thesis|word count|page count|total|average|main (?:point|argument)|weakest|strongest))/i;
/** Does this line change (or ask about) the document, the slides or the sheet that is in the chat? */
export function changesIt(raw: string): boolean {
  const t = clean(raw);
  if (!t || t.length > 3000 || NOT.test(t) && !/^don'?t (?:use|say|mention|include|make it)\b/i.test(t)) return false;
  if (/\b(?:e-?mail|calendar|reminders?|chrome|d2l|flash ?cards?|quiz me|on my (?:screen|board)|study room|to (?:my )?notes|library)\b/i.test(t)) return false;
  if (JUST.test(t) || /^don'?t (?:use|say|mention|include|make it)\b/i.test(t) || new RegExp(`^${LEAD}(?:put|get) (?:it|this|that|them) (?:in|into) (?:mla|apa|chicago)|^${LEAD}(?:sort|reorder|undo|double.?space)\\b`, "i").test(t)) return true;
  const f = fileAsk(raw);
  if (f && (f.from || !f.bare)) return false; // (another thing, or this one turned into something else)
  return editing(t);
}
/** An edit verb, and right after it something a document has, or "it". */
function editing(t: string): boolean {
  // a sentence or a problem they pasted to have fixed is that, not the paper
  if (/https?:\/\/|\bwww\./i.test(t) || /\b(?:this|these|the following|following) (?:\w+ ){0,2}(?:sentences?|paragraphs?|text|email|message|code|expression|equation|problem)s?\s*:/i.test(t)) return false;
  const rest = t.match(AFTER)?.[1];
  if (/^(?:proof ?read|shorten|humanize|paraphrase|double.?space|polish|translate (?:in)?to \w+)[\s.!]*$/i.test(t.replace(new RegExp(`^${LEAD}`, "i"), ""))) return true;
  if (!rest || /^give me\b/i.test(t.replace(new RegExp(`^${LEAD}`, "i"), ""))) return false;
  if (/^(?:it|that|this|them|the \w+) (?:on|off|up|down)[\s.!]*$/i.test(rest) || /^(?:add|put|give)\b.*\b(?:to|in|on|into) (?:my|the) (?:calendar|notes|to.?do|list|planner|google doc)\b/i.test(t)) return false;
  if (/\b(?:delete|remove|drop)\s+(?:it|this|that|them|(?:this|that|the|my) (?:paper|essay|document|doc|report|file|presentation|deck|slide ?show|spread ?sheet))[\s.!]*$/i.test(t)) return false; // (throwing it away is never guessed)
  const obj = rest.match(new RegExp(`^${DETS}(?:(?!(?:in|on|to|for|with|of|from|about|as|so|and|into|by|like)\\b)[\\w'&/-]+\\s+){0,3}?(${PARTS}|${NOT_IT})\\b`, "i"))?.[1];
  if (obj) return new RegExp(`^${PARTS}$`, "i").test(obj);
  return new RegExp(`^${DETS}${NEAR}\\b`, "i").test(rest) || /^(?:it|this|that|these|those|them)\b/i.test(rest) || (/^(?:sure|every|all)\b/i.test(rest) && new RegExp(`\\b${PARTS}\\b`, "i").test(rest));
}
/** A question about it ("how many words is it?", "is my thesis strong?"). */
export const asksIt = (raw: string): boolean => { const t = clean(raw); return t.length < 200 && ASK_IT.test(t) && !/\b(?:due|grade|exam|class|weather|time|homework|answer to)\b/i.test(t); };
export const undoesIt = (raw: string): boolean => /^(?:(?:please|can you|no|wait|actually|nah)[\s,]+)*(?:undo(?: (?:it|that|this|the (?:last )?changes?|the last one|what you (?:just )?(?:did|changed)))?|(?:put|change|bring|turn) (?:it|that|them) back(?: (?:how|the way|to how) it was)?|go back to (?:the (?:last|old|first) (?:one|version)|how it was)|revert(?: (?:it|that))?)[\s.!]*$/i.test(clean(raw));
/** "Make another one about dogs": the same kind of thing again. The new topic, or null. */
export const anotherOne = (raw: string): string | null => clean(raw).match(new RegExp(`^${LEAD}(?:make|write|do|create|give|i want|i need)(?: me)? (?:(?:another|a second|a new|a different) (?:one|version)|one more)\\b(?! \\w+ (?:slide|paragraph|page|section|row|column|source))\\s*(.{3,})$`, "i"))?.[1] ?? null;
/** In a chat with files in it, does this line go to the one who makes and changes things, and not to the one who reads the files? */
export function forMaker(raw: string, c: { id: string; filesAt?: number; messages: { at: number; made?: { app: string } }[] } | undefined, busy: boolean): boolean {
  if (fileAsk(raw) || changesFile(raw)) return true;
  if (!c) return false;
  if (busy && DROP.test(clean(raw))) return true;
  try {
    const w = JSON.parse(localStorage.getItem("milo.fileAsked") || "null") as { chat?: string; at?: number } | null;
    if (w?.chat === c.id && Date.now() - Number(w.at) < WAIT_MS) return true; // (his question is open: this is the answer)
  } catch {
    /* no question */
  }
  const made = c.messages.filter((m) => m.made && ["doc", "slides", "sheet"].includes(m.made.app)).at(-1);
  return !!made && made.at > (c.filesAt ?? 0) && (undoesIt(raw) || changesIt(raw) || asksIt(raw) || !!anotherOne(raw));
}
/** With files in the chat: do they want one changed, and not just asked about? */
export function changesFile(raw: string): boolean {
  const t = clean(raw);
  if (!t || t.length > 3000 || HOW.test(t) || NOT.test(t)) return false;
  if (/^(?:(?:please|can you|could you|will you|would you|help me|i (?:want|need) you to|go ahead and)[\s,]+)*(?:check|review|grade|critique|read|look at|summari[sz]e|explain|cite)\b/i.test(t) && !/\b(?:and|then) (?:fix|correct|edit|rewrite|change|improve)\b/i.test(t)) return false;
  if (/^(?:\S+ ){0,3}?turn (?:it|this|that|these|them) in\b(?!to)/i.test(t) || STUDY.test(t) || fileAsk(raw)) return false;
  if (/^(?:(?:please|can you|could you|help me)\s+)*(?:write|give|use|start)\b/i.test(t)) return false;
  if (JUST.test(t)) return true;
  const and = t.match(/\b(?:and|then) (?=(?:fix|correct|edit|rewrite|change|improve)\b)/i), does = and && /^(?:\S+ ){0,3}?(?:check|review|read|look|go)\b/i.test(t) ? t.slice(and.index! + and[0].length) : t;
  return editing(does) || BETTER.test(does) || new RegExp(`^${LEAD}(?:fix|correct|edit|find and fix)\\b.*\\b(?:mistakes?|errors?|typos?|draft|file)\\b`, "i").test(does);
}
