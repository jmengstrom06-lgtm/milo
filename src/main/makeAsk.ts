// "Make me a study guide": is this an explicit request to MAKE study material (a study guide, notes, flashcards,
// a practice test), as opposed to a question about something? Pure, no imports: the router (brain.ts steerMake),
// the research answerer (research.ts) and the fake student all use it. Unit tested in tests/studyGuide.test.ts.
//
// Dec 3 2026: with the research box open on a book, "i need a detailed study guide that dives into the book
// chapter by chapter ... go" was taken as a research follow-up, and the research box (one line + a few bullets)
// answered with "a compact chapter map, because the full guide doesn't fit this format". A request to make
// something is never a research question.

export type MakeWhat = "guide" | "notes" | "cards" | "test";
export type MakeAsk = {
  what: MakeWhat;
  /** "detailed", "full", "chapter by chapter", "every character": the student wants the big version */
  detailed: boolean;
  /** it points at material on the screen ("this chapter", "this page"): the reading path, not the guide builder */
  fromScreen: boolean;
};

const norm = (s: string) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The things, most specific first. `notes` is plural only: "make a note that my exam is Friday" is a reminder. */
const THINGS: [MakeWhat, RegExp][] = [
  ["guide", /\b(?:study|review|reading|exam|test|final|midterm|chapter|book|novel|unit)[- ]?(?:guides?|sheets?)\b|\bstudy ?guides?\b|\bcheat ?sheets?\b|\b(?:chapter|section|part)[- ]by[- ](?:chapter|section|part)\b/],
  ["cards", /\bflash ?cards?\b/],
  ["test", /\b(?:practice|mock|sample) (?:tests?|exams?|quiz(?:zes)?|finals?|midterms?)\b/],
  ["notes", /\b(?:study |detailed |full |complete |class |chapter |book )?notes\b/],
];

/** Verbs that only ever mean "make one" (they win over "my": "make my study guide for bio" is still a new one). */
const STRONG = /\b(?:make|making|create|creating|build|building|write|writing|put together|generate|generating|prepare|draft|type up|come up with|whip up|knock out|do me|crank out|turn (?:it|this|that|the book|the reading) into)\b/;
/** Softer ways to ask for one: "i need a study guide", "can i get flashcards", "give me notes on". */
const SOFT = /\b(?:i need|i'?d like|i want|i wanna|need|want|give me|get me|send me|can i (?:get|have)|could i (?:get|have)|let'?s (?:get|have|do)|how about)\b/;
/** Asking ABOUT making one, not asking for one: Milo answers, he doesn't build. */
const ABOUT = /\b(?:whether|if) (?:you|milo|he) (?:could|can|would|are able to|is able to)\b|\b(?:are you able to|do you know how to|is it possible to|how (?:do|would|can|should) (?:i|you|we)|what(?:'s| is| are) (?:a|an|the)? ?(?:good )?(?:study guide|notes|flashcards?|practice test)s?\b|what should (?:my|a|the) (?:study guide|notes)|tips? (?:for|on) (?:making|writing))/;
/** "my study guide", "the study guide", "this study guide" (up to two words between): one that already exists. */
const OWNED = /\b(?:my|our|the|this|that|his|her|their|your)\s+(?:[a-z'-]+\s+){0,2}?(?:study ?guides?|review (?:guides?|sheets?)|study sheets?|cheat ?sheets?|notes|flash ?cards?|practice (?:tests?|exams?|quiz(?:zes)?))\b/;
/** What's on the screen: the reading path reads it ("make notes from this chapter"). */
const SCREEN = /\b(?:this|these|that|the open|the attached) (?:chapter|chapters|reading|readings|article|page|pages|pdf|doc|document|file|slides?|lecture|lectures|section|screen|worksheet|handout|packet|tab|video|text)\b|\bon (?:my|the) screen\b|\bwhat'?s (?:open|on (?:my|the) screen)\b|\b(?:from|on|of|about) (?:this|here)$/;
const DETAILED = /\b(?:detailed|in[- ]depth|thorough|full|complete|comprehensive|everything|all (?:the|of the) (?:characters|people|events|chapters|sections|themes)|every (?:chapter|character|event|section)|chapter[- ]by[- ]chapter|section[- ]by[- ]section|dives? into|deep dive|long|big)\b/;
/** "a study guide for X", "study guide that dives into the book chapter by chapter ... go": the noun phrase IS the ask. */
const BARE = (thing: RegExp) => new RegExp(String.raw`^(?:(?:ok(?:ay)?|so|now|alright|all right|yeah|yes|cool|great|perfect|and|then|please|hey milo|milo)[ ,.!]+)*(?:a |an |one |some )?(?:(?:detailed|full|complete|thorough|in[- ]depth|big|long|good|new|quick|short)[ ,]+){0,3}(?:${thing.source})`);
/** "a study guide", "a detailed chapter-by-chapter study guide": a new one is being asked for, whatever else follows
 *  ("this study guide should teach me..." later in the same breath is the same new one). */
const NEW = (thing: RegExp) => new RegExp(String.raw`\b(?:a|an|one|some|new)\s+(?:[a-z'-]+[ ,]+){0,4}?(?:${thing.source})`);
/** A question, not a request: "what did I write in my notes", "did you make the flashcards". */
const QUESTION = /^(?:(?:so|and|wait|um|uh|ok(?:ay)?)[ ,]+)*(?:what|when|where|which|who|why|did|does|do i|do you have|have you|has|is|are|was|were)\b/;
const GO = /\b(?:go|go ahead|do it|start|please)[.!]*$/;

/** The explicit "make me one" ask in what the student said, or null. (pure) */
export function makeAsk(said: string): MakeAsk | null {
  const t = norm(said);
  if (!t || ABOUT.test(t) || QUESTION.test(t)) return null;
  for (const [what, re] of THINGS) {
    if (!re.test(t)) continue;
    const strong = STRONG.test(t);
    const soft = SOFT.test(t);
    const bare = BARE(re).test(t) || (GO.test(t) && /\bthat (?:dives|goes|covers|teaches|walks|breaks)\b/.test(t));
    if (!strong && !soft && !bare) continue;
    // "fill in my study guide", "teach me lab 2 on my study guide", "i need help with my notes": one that exists
    const fresh = NEW(re).test(t) || bare;
    if (OWNED.test(t) && !strong && !fresh) continue;
    if (/\b(?:fill (?:in|out)|finish|complete|answer|solve|do|check|grade|go through|teach me|quiz me|open|read|study|review) (?:the |my |this |that |our |all (?:of )?(?:the |my )?)?(?:[a-z'-]+ ){0,2}?(?:study guide|review sheet|notes|flashcards?|practice test)/.test(t) && !strong) continue;
    if (/\bhelp (?:me )?with (?:my|the|this)\b/.test(t) && !strong) continue;
    return { what, detailed: DETAILED.test(t), fromScreen: SCREEN.test(t) };
  }
  return null;
}

/** After Milo said he could build one ("Yes, I can build a detailed study guide..."): "ok do it", "make it",
 *  "go ahead", "yes build it". Only counts when what's in play is a study guide. (pure) */
export function goAhead(said: string): boolean {
  const t = norm(said).replace(/[.!?]+$/, "");
  return /^(?:(?:ok(?:ay)?|yes|yeah|yep|sure|alright|all right|cool|great|perfect|please|then)[ ,.!]+)*(?:do it|make it|build it|create it|write it|go ahead|go for it|let'?s do it|let'?s go|please do|make that|build that|do that|yes please|go|start it|make one|build one|make me one|build me one)(?: (?:now|then|please|for me|thanks))*$/.test(t);
}

/** The research box answered a "make me a big thing" ask with a cut-down version ("a compact chapter map, because
 *  the full guide doesn't fit this format"). Never shown as the answer: Milo offers the real builder. (pure) */
export function cutDown(answer: string): boolean {
  const t = norm(answer);
  return /\b(?:doesn'?t|does not|won'?t|will not|can'?t|cannot|wouldn'?t|would not) (?:really )?fit (?:in(?:to)? )?(?:this|the|a|my) (?:format|box|space|answer|card|panel|reply)\b|\btoo (?:long|big|detailed) (?:for|to fit (?:in)?) (?:this|the|a) (?:format|box|answer|card|panel|reply)\b|\b(?:a |this )?compact (?:chapter |section )?(?:map|version|outline|overview) (?:of|because|since)\b|\bbeyond (?:the scope of )?(?:this|the) format\b/.test(t);
}

/** The student's own class material: a study guide for THAT is Milo's Notes / Study apps or the reading path, never
 *  the book builder (it researches published works on the web). (pure) */
const OWN = /\b(?:upload(?:ed|s)?|my (?:own )?(?:[a-z]+ ){0,2}?(?:slides?|notes|lectures?|class(?:es)?|course|syllabus|textbook|readings?|homework|professor'?s?|prof'?s?|teacher'?s?|powerpoints?|handouts?|labs?|study guide)|syllabus|this (?:unit|module|week|class|course|lecture|semester)|unit \d+|module \d+|week \d+|lectures?|(?:for|in|from) (?:my |the |this |our )?(?:[a-z]+ )?(?:class|course)\b|exam|final|midterm|quiz|quizzes|test(?! by)|powerpoint|ppt|textbook|chapter \d+ (?:of|in|from) (?:my|the|our) (?:notes|textbook|slides|reading)|d2l|canvas|blackboard)\b/;
export function ownMaterial(said: string): boolean {
  const t = norm(said).replace(/\bpractice (?:tests?|exams?|quiz(?:zes)?|finals?|midterms?)\b/g, " ");
  return OWN.test(t);
}

/** School subjects: a study guide "for Organic Chemistry" is class material, not a book (no question asked). */
const SUBJECT_WORDS = new Set("intro introduction to biology bio cell cellular molecular organic inorganic chemistry chem physics statistics stats statistical analysis psychology psych social cognitive developmental abnormal calculus calc algebra linear geometry trigonometry precalculus history economics econ micro macro microeconomics macroeconomics accounting finance marketing management organizational behavior strategy geology earth understanding criminal justice sociology philosophy english composition spanish french german government political science computer nursing anatomy physiology art music religion ethics lab general principles of and the i ii iii iv 101 102 201 exam final midterm chapter unit module week quiz test lecture notes study guide review sheet class course genetics ecology evolution microbiology biochemistry".split(" "));

const PRONOUN_OBJ = /^(?:it|this|that|them|these|those|this one|that one|the (?:same|whole) (?:thing|one))$/;
/** "for my stamp collection", "for our lab": the student's own things, never a title. */
const MINE = /^(?:my|our|your|his|her|their)\b/;
/** Where the object phrase of "a study guide for <X>" ends. */
const OBJ_END = /\s*(?:[,.!?;]|\s-\s|-\s|\s(?:covering|that|which|so (?:that|i)|and (?:whether|tell|then|also|make|go)|chapter[- ]by[- ]chapter|section[- ]by[- ]section|every (?:chapter|section)|each (?:chapter|section)|in detail|please|for me|go$|by (?:next|this|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|the end|end|noon|midnight|\d))).*$/i;

/** "by Toni Morrison", "by toni morrison": a plausible person, not "by next friday", "by tomorrow", "by the end". */
const NOT_NAME = new Set("next this that the a an tomorrow tonight today now then monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december week weekend month end noon midnight morning afternoon evening night hand myself yourself himself herself email text phone topic chapter section unit class lecture date deadline time default far all heart".split(" "));
const BY_NAME = /\bby\s+([A-Za-z][a-z'.-]+(?:\s+[A-Za-z][a-z'.-]+){1,3})/g;
export function byName(said: string): string | null {
  for (const m of String(said ?? "").matchAll(BY_NAME)) {
    const words = m[1].split(/\s+/).filter((w) => !/^(?:and|whether|covering|for|to|so|then|please|go)$/i.test(w));
    const name = [];
    for (const w of words) {
      if (/^(?:and|whether|covering|for|to|so|then|please|go|in|on|at|with)$/i.test(w)) break;
      name.push(w);
    }
    if (name.length < 2 || name.length > 4) continue;
    if (name.some((w) => NOT_NAME.has(w.toLowerCase().replace(/[^a-z]/g, "")) || w.length < 2)) continue;
    return name.join(" ");
  }
  return null;
}

const QUOTED = /["“]([^"”]{2,80})["”]/;
const BOOK_WORD = /\b(?:books?|novels?|novella|plays?|poems?|poetry|memoirs?|short stor(?:y|ies)|graphic novel|epic poem)\b/;

/**
 * The work a request names: a quoted title, "<Title> by <Author>" or "<Title>: <Subtitle>" at the start (how the
 * router writes a research topic), or the object of "a study guide for <X>". Any capitalization. Null for a pronoun
 * ("for it"), the student's own stuff ("for my notes"), or nothing. (pure)
 */
export function workTitle(said: string): string | null {
  const s = String(said ?? "").replace(/[“”]/g, '"').trim();
  const q = s.match(/"([^"]{2,80})"/);
  if (q) return q[1].trim();
  const clean = (x: string) => x.replace(OBJ_END, "").replace(/\s+(?:book|novel|play|poem)$/i, "").trim();
  // "Citizen: An American Lyric by Claudia Rankine, and whether..." / "Citizen: An American Lyric- do some research"
  const lead = s.match(/^([A-Z0-9][^,;!?]*?)(?=\s*(?:-|,|\band whether\b|\band tell\b|$))/);
  if (lead && (/:/.test(lead[1]) || byName(lead[1])) && lead[1].split(/\s+/).length <= 14) return lead[1].trim();
  const after = s.match(/\b(?:study ?guides?|review (?:guides?|sheets?)|study sheets?|cheat ?sheets?|(?:chapter|section)[- ]by[- ](?:chapter|section) (?:guide|breakdown|summary)|breakdown|notes|flash ?cards?|practice (?:tests?|exams?))\s+(?:that \w+ (?:into|through) )?(?:for|on|of|about|covering)\s+(.+)$/i);
  if (!after) return null;
  let x = clean(after[1]);
  // "for the book 1984", "for the novel Beloved": the title after the book word
  x = x.replace(/^(?:the|a|this)\s+(?:book|novel|play|poem|memoir)\s+(?=\S)/i, "");
  const low = x.toLowerCase();
  if (!x || PRONOUN_OBJ.test(low) || MINE.test(low) || x.split(/\s+/).length > 10) return null;
  return x;
}

/** How sure Milo is that a study guide is for a BOOK. strong: run the book builder. weak: a bare title-like phrase,
 *  so ask with one tap ("Is Hamlet a book?"). none: Milo's existing Notes / Study feature. `topic` = the open research
 *  box's topic: it counts only if it passes the same test as strong. (pure) */
export type BookSignal = { level: "strong" | "weak" | "none"; title: string | null };
export function bookSignal(said: string, topic?: string): BookSignal {
  const none: BookSignal = { level: "none", title: null };
  if (ownMaterial(said)) return none;
  const t = norm(said);
  const title = workTitle(said);
  if (BOOK_WORD.test(t) || byName(said) || QUOTED.test(String(said ?? ""))) return { level: "strong", title };
  const topicSig = topic ? bookSignal(topic) : none;
  const topicTitle = topic ? workTitle(topic) : null;
  if (!title) return topicSig.level === "strong" ? { level: "strong", title: topicTitle } : none;
  const words = flatWords(title).filter((w) => !/^(?:the|a|an|of|and)$/.test(w));
  if (!words.length || words.every((w) => SUBJECT_WORDS.has(w))) return none;
  // the book in the research box, named again ("a study guide for Citizen" while researching Citizen)
  if (topicSig.level === "strong" && topicTitle && words.every((w) => flatWords(topicTitle).includes(w))) return { level: "strong", title: topicTitle };
  return { level: "weak", title };
}
const flatWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

/** The one-tap question for a weak signal. Only shown: nothing runs until the student taps. The book button's words
 *  are a strong signal ("the book"); the other is the student's own class material. (pure) */
export function bookChoice(title: string): { question: string; choices: { label: string; say: string }[] } {
  return {
    question: `Is ${title} a book?`,
    choices: [
      { label: "Chapter-by-chapter book guide", say: `make me a chapter by chapter study guide for the book ${title}` },
      { label: "Study guide from my class stuff", say: `make me a study guide for ${title} from my class notes` },
    ],
  };
}
