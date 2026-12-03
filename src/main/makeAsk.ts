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

/** Words that make an ordinary subject look like a title: never a book on their own ("Organizational Behavior"). */
const SUBJECTS = /^(?:intro(?:duction)?|to|biology|bio|chemistry|chem|physics|statistics|stats|statistical|analysis|psychology|psych|calculus|calc|algebra|geometry|history|economics|econ|accounting|finance|marketing|management|organizational|behavior|strategy|geology|earth|understanding|the|criminal|justice|sociology|philosophy|english|writers|american|composition|spanish|french|government|political|science|computer|nursing|anatomy|physiology|art|music|religion|ethics|lab|general|principles|of|and|i|ii|iii|101|exam|final|midterm|chapter|unit|module|week|quiz|test|lecture|notes|study|guide|review|sheet|class|course)$/i;
/** A title the student typed: in quotes, or two+ Title-Case words after "for / on / of / about" that aren't just a
 *  subject name. Voice-to-text often loses the capitals: then "the book" / "novel" / "by <author>" decide. (pure) */
export function workTitle(said: string): string | null {
  const s = String(said ?? "").replace(/[“”]/g, '"');
  const q = s.match(/"([^"]{2,80})"/);
  if (q) return q[1].trim();
  const by = s.match(/^\s*([A-Z0-9][^,.!?]{1,80}?\sby\s[A-Z][\w.'-]+(?:\s[A-Z][\w.'-]+){0,3})/);
  if (by) return by[1].trim();
  const m = s.match(/\b(?:for|on|of|about)\s+((?:[A-Z0-9][\w'’:-]*|of|and|the|a|an|in|to|for|on|at)(?:\s+(?:[A-Z0-9][\w'’:-]*|of|and|the|a|an|in|to|for|on|at)){0,9})/);
  if (!m) return null;
  const words = m[1].replace(/\s+(?:of|and|the|a|an|in|to|for|on|at)$/i, "").split(/\s+/);
  // a title starts with a capital ("The Great Gatsby"); "the French Revolution" is a topic
  if (!/^[A-Z0-9]/.test(words[0])) return null;
  const caps = words.filter((w) => /^[A-Z0-9]/.test(w));
  if (caps.length < 2 && !(caps.length === 1 && /^\d{3,4}$/.test(caps[0]))) return null;
  if (caps.every((w) => SUBJECTS.test(w.replace(/[^\w]/g, "")))) return null;
  return words.join(" ");
}

const WORK = /\b(?:the book|this book|that book|a book|books?|novels?|novella|the play|a play|plays? by|poems?|poetry|poetry collection|collection|memoir|epic|short stor(?:y|ies)|graphic novel|autobiography|biography of)\b|\bby [a-z]+ [a-z]+\b/;
/** A study guide for a BOOK (a published work), so the builder researches it: a book word, a title, or an author.
 *  Class material never counts. (pure) */
export function bookAsk(said: string): boolean {
  if (ownMaterial(said)) return false;
  return WORK.test(norm(said)) || workTitle(said) != null;
}
