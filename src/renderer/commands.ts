import { EMAIL_NOUN, parseAnswer, parseGoogle } from "./decide";
import { isBareSpeed, talkSpeedAsked } from "../main/talkSpeed";
export { talkSpeedAsked };
import { WEEK_ASK } from "./home/weekFix";
import { afterLead, askedNumbers, hasStopWord, spokenAnswer, workQuestion } from "../main/lessonDecider";
// Turns what the student says into something Milo does. Fast, local, no AI call needed.

export type Intent =
  | { kind: "goto"; request: string; mode?: MiloMode } // "number 3", "this one", "the one about variance"
  | { kind: "mode"; mode: MiloMode } // "do it for me", "teach me", "hint"
  | { kind: "answer"; text: string } // "I got 0.69"
  | { kind: "show" }
  | { kind: "copy" }
  | { kind: "practice" }
  | { kind: "skip" }
  | { kind: "repeat" }
  | { kind: "talk_speed"; dir: -1 | 0 | 1 } // "slow down", "talk faster", "normal speed": how fast he talks
  | { kind: "close" }
  | { kind: "hush" }
  | { kind: "look"; mode: MiloMode; request: string } // start helping with something on screen
  | { kind: "task"; task: string } // do something on the computer: open, click, type…
  | { kind: "research"; question: string } // look something up live (research panel)
  | { kind: "sweep"; show?: boolean; fill?: boolean } // do every question on the page (show = just show me, fill = type them in)
  | { kind: "build"; request: string } // make a small working app
  | { kind: "watch"; on: boolean } // watch me work (spot mistakes as I go)
  | { kind: "checkwork" } // one-time look for mistakes
  | { kind: "quiz"; focus: string } // quiz me on what's on screen
  | { kind: "brief" } // what's due (reads D2L)
  | { kind: "resume" } // pick up where Milo was interrupted
  | { kind: "chain"; steps: Intent[] } // "open chrome, find a worksheet, and complete it": do in order
  | { kind: "activity" } // "what did you do?": open the timeline
  | { kind: "d2lclass"; course: string; page: string } // "open my stats class on D2L", "show my bio grades"
  | { kind: "handle" } // "handle this", "help with this": look at the screen and offer 2-3 things to do
  | { kind: "week" } // "what's next?", "fix my week": the week planner in Home base
  | { kind: "home" } // "open home", "show my home base": open the Home base window
  | { kind: "undo" } // "undo that": take back the newest thing
  | { kind: "feedback"; text: string } // "report a problem", "tell Jake that…"
  | { kind: "paper"; text: string } // "write a 5 page paper on…": written live into a Google Doc
  | { kind: "edit_paper"; text: string } // "edit my paper", "proofread my essay", "cut it to 800 words": their open Google Doc, in place
  | { kind: "cite"; text: string } // "find 5 sources for my paper", "add a works cited": real sources into their doc
  | { kind: "cite_page"; text: string } // "cite this in APA": the page open in Chrome
  | { kind: "discussion"; text: string } // "do my discussion post for bio": drafted from the real D2L prompt
  | { kind: "classes"; text: string } // "did I turn in the lab", "what did I get on exam 2": answered from real D2L data
  | { kind: "reading"; text: string } // "read this chapter": notes, flashcards and a quiz
  | { kind: "fill" } // type the lesson's answer into the blank
  | { kind: "yes" }
  | { kind: "no" }
  | { kind: "chat"; text: string };

// What "Milo" turns into when it's mis-heard at the start: "myelone", "my lo", "mylow", "milo's", or just "My..." cut off.
const WAKE = /^\s*(?:(?:hey|hi|okay|ok|yo|so)\s*,?\s+)?(?:(?:milo|mylo|my low|mila|miilo|myelone|my lone|my lo|mylow|mi lo|meelo|mylo's|milo's)\b|my\s*(?:\.\.\.|…)(?=\s+\w))[\s,.!?:-]*/i;

const WAKE_ANYWHERE = /\b(?:(?:hey|hi|okay|ok|yo)\s*,?\s+)?(?:milo|mylo|my low|mila|miilo)\b[\s,.!?:-]*/i;

/** Does this line start with "Milo"? Returns the rest of the line.
 *  anywhere=true (hands-free in a noisy room): find "Milo" anywhere and keep what comes after it. */
export function stripWake(text: string, anywhere = false): { woke: boolean; rest: string } {
  const m = text.match(WAKE);
  if (m) return { woke: true, rest: text.slice(m[0].length).trim() };
  if (anywhere) {
    const a = WAKE_ANYWHERE.exec(text);
    if (a) return { woke: true, rest: text.slice(a.index + a[0].length).trim() };
  }
  return { woke: false, rest: text.trim() };
}

export function modeFrom(t: string): MiloMode | undefined {
  if (/(do it|for me|just (do|solve|answer|finish)|\b(solve|complete|finish|answer|do) (it|this|that|the|my|all|number|question|problem)|work it out)/.test(t)) return "do";
  if (/(hint|nudge|i'?m stuck|little help)/.test(t)) return "help";
  if (/(teach|explain|walk me|show me how|how do (i|you)|step by step|break it down)/.test(t)) return "teach";
  return undefined;
}

const GOTO =
  /(\b(number|question|problem|part|exercise|#|q)\s*(\d+|[a-z]\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)|(\b(this|that|the other|the next|the previous|the last|the first|the second|the third|the bottom|the top) (one|question|problem)\b)|(\bthe one (about|with|on|at|where|that)\b)|(\b(go|jump|move|switch|skip) to (number|question|problem|part|#|the next|the other|the last|the first)\b)|(\bnext (question|problem)\b)|(\bthis one\b|\bthat one\b|\bover here\b|\bright here\b)/;

// Things that mean "look it up": people, weather, news, prices, facts that change.
const RESEARCH =
  /^(look up|research|find out|tell me (more |some )?(about|info|information|more|the (news|story|details))|(find|get|give) me (some )?(info|information|details|the latest)|what about|how about|why (is|was|did|does)|who did|search( the web| online)?( for)?|google|who('s| is| was| are| were)|what('s| is| was) the (weather|temperature|forecast|score|price|news|population|latest)|weather|forecast|news (on|about)|latest (news|on)|how (much|many|old|tall|far|long) (is|are|was|does|did)|when (is|was|did|does|are)|where (is|was|are)|is it going to (rain|snow)|what happened)\b/;
const NOT_RESEARCH = /\b(youtube|amazon|spotify|my (doc|email|gmail|screen|homework)|on (my|the) screen|number \d+|question \d+)\b/;

// Things that mean "use the computer": open apps, click, type into something.
const TASK =
  /\b(type|typing|click|press|open( up)?|launch|paste|search|google|fill (in|out)|enter (my|the|this|it|in)|go (in|on)to|navigate|scroll|select all)\b|\b(write|put|add) .*\b(in|into|on|inside) (my|the|a|this)\b|\b(in|into|on) (my|the) (google doc|doc|document|notes|word|chrome|safari|browser|email|gmail|claude|chatgpt|search bar|spreadsheet|sheet)\b|\b(go to|pull up|bring up|switch to|take me to|new tab|new window|close (this |the )?tab|next tab|previous tab|go back|go forward|refresh|reload|look up|make a new|create a new|new google|play)\b/;

/** "open my statistical analysis class on d2l", "pull up my stats assignments", "show me my bio grades in d2l". (pure) */
export function parseD2lClass(t: string): { kind: "d2lclass"; course: string; page: string } | null {
  const m = t
    .replace(/^(?:milo,?\s*)?(?:can you |please )?/, "")
    .match(/^(?:open|go to|pull up|bring up|take me to|show me|show)\s+(?:my\s+|the\s+)?(.+?)\s+(class|course|grades|assignments|dropbox|quizzes|discussions?|announcements|content|calendar)(?:\s+page)?(?:\s+(?:on|in)\s+d2l)?[\s.!?]*$/);
  if (!m) return null;
  const course = m[1].replace(/\s+(class|course)$/, "").trim();
  if (!course || /^(chrome|google|safari|the|a|my)$/.test(course) || course.split(" ").length > 6) return null;
  const word = m[2];
  const page = word === "class" || word === "course" ? "home" : word === "dropbox" ? "assignments" : word === "discussion" ? "discussions" : word;
  // only when it's clearly about school: "on d2l", or a class word
  if (!/\b(on|in) d2l\b/.test(t) && !/\b(class|course|grades|assignments|quizzes|discussions?|announcements)\b/.test(word)) return null;
  return { kind: "d2lclass", course, page };
}

/** Vague "do something with this" asks: Milo looks and offers choices instead of guessing. */
export const HANDLE = /^(?:milo,?\s*)?(handle (this|that|it)|help( me)? (with )?(this|that)|what can you do (here|with (this|that))|do something with (this|that)|deal with (this|that)|take care of (this|that)|help me (here|out here)|what (do|should) i do (here|with (this|that)))[\s.!?]*$/;

/** Worksheet, but the student wants to type the answers themselves. */
export const SHOW_ONLY =
  /\b(show me (the|all the|each) answers?|tell me (the|all the) answers?|just show me|walk me through (this|the|my) (worksheet|assignment|homework|page|problems)|i'?ll type (them|it|the answers)( in)?|don'?t (fill|type) (it|them|anything)( in)?)\b/;
/** Worksheet, and type the answers in (overrides a show-only default). */
export const FILL_IN = /\b(fill (it|them|this|everything) in|type (them|it|the answers) in|put the answers in)\b/;

const COUNT = "(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?)";
const NAMED = new RegExp(`\\b(?:problems?|questions?|numbers?|exercises?|#)\\s*(?:number\\s*)?${COUNT}|\\b(?:do|answer|solve|finish|complete|skip)\\s+(?:just\\s+|only\\s+)?(?:#\\s*)?${COUNT}\\s*[a-h]?\\b(?!\\s*(?:more|minutes?|times?|hours?|steps?|things?|practice|examples?))|\\b(?:first|second|third|last|next|other)\\s+(?:${COUNT}\\s+)?(?:problems?|questions?|ones?)\\b|\\bparts?\\s+(?:${COUNT}|[a-h])\\b`, "i");
/** He wants to learn it, or to be checked: a lesson, never the answers on a card. */
const TO_LEARN = /\b(?:teach|explain|learn|understand|study|guide|quiz|practi[cs]e|hint|check|help me|walk me|show me how|how (?:to|do|can|would|should|did))\b/i;
/** Does it name problems of a homework ("problem sixteen", "do 16 and 18", "the last question", "part b")? Not "this one", and not "teach me number 4". */
export const namesProblem = (text: string) => NAMED.test(text) && !TO_LEARN.test(text);

/** Just "fill it in" / "type them in", nothing else: the worksheet on screen, answers typed in. */
const FILL_ONLY = /^(?:just |go ahead and |can you |please )?(?:fill (?:it|them|this|everything) in|type (?:them|it|the answers) in|put the answers in)(?: for me)?$/;

/** Writing help on their own work. Exported for tests. */
export const EDIT_PAPER =
  /^(?:can you |could you |please |help me |go ahead and |i need you to |i want you to )?(?:edit|proofread|proof read|revise|polish|improve|tighten(?: up)?|clean up|smooth out|fix(?: up)?(?: the (?:grammar|spelling|flow|wording|typos)(?: in| of| on)?)?|rework|reword|shorten|cut|trim|make)\s+(?:my|this|the)\s+(?:[a-z]+\s+)?(?:paper|essay|draft|doc|document|intro(?:duction)?|conclusion|thesis|report|writing|response|personal statement)\b/;
/** Said the long way: "I have a paper open… there are grammar mistakes… fix all of it". A paper/essay/draft
 *  plus a fixing word, in one request (new papers were already caught above). */
export const EDIT_PAPER_TALK =
  /\b(?:my|this|the|a)\s+(?:[\w'’]+\s+){0,7}(?:paper|essay|draft|personal statement|google doc|doc)\b(?=[\s\S]*\b(?:fix|correct|proofread|proof read|edit|revise|polish|grammar|spelling|typos|mistakes|errors|run.?on|wording|flow|add|insert|write|put|include|expand|extend|lengthen|shorten|cut|trim|delete|remove|move|swap|reorder|rearrange|reorganize|split|combine|merge|format|heading|headings|title|bold|section|paragraph|conclusion|intro|introduction|thesis|counterargument|sentence)\b)|\b(?:fix|correct|proofread|edit|revise|polish|add|insert|write|put|delete|remove|move|reorganize|format)\b[^.?!]{0,60}\b(?:my|this|the)\s+(?:[\w'’]+\s+){0,5}(?:paper|essay|draft|doc)\b/;
/** Writing work on a document. Never done by clicking around the screen (Google Docs is a canvas: menus and
 *  clicks there are slow and fragile): it always goes to the doc agent. */
export const WRITING_WORK = /\b(?:paper|essay|draft|google doc|doc|document|personal statement)\b/;
export const WRITING_VERB = /\b(?:grammar|spelling|typos?|proofread|fix|correct|edit|revise|rewrite|reword|polish|sound better|look better|wording|add|insert|write|cite|citations?|sources|works cited|format|mla|apa|double.?space|shorten|cut|expand|lengthen|conclusion|intro|thesis|paragraph|heading)\b/;
/** A question about their own open paper: the doc agent reads it and answers. */
export const ASK_PAPER = /^(?:what(?:'s| is| are)|how (?:many|long|good)|is|does|do|can you (?:read|tell me|summarize)|read|summarize|tell me)\b[^.?!]{0,60}\b(?:my|this)\s+(?:[a-z]+\s+)?(?:paper|essay|draft)\b/;
export const CITE_PAPER =
  /\b(?:find|get|add|give me|look up|search for)\b[^.]{0,20}\b(?:sources|citations|references|articles|scholarly|research)\b[^.]{0,25}\b(?:for|to|in|on|into)\s+(?:my|this|the)\s+(?:[a-z]+\s+){0,2}(?:paper|essay|doc|document|report|draft|project)\b|^(?:cite|add citations to|add in.?text citations to)\s+(?:my|this|the)\s+(?:paper|essay|doc|draft|report)\b|^(?:add|make)\s+(?:a |the |my )?(?:works cited|references|reference list|bibliography)(?: page| list)?\b/;
export const CITE_PAGE = /^(?:cite|make (?:me )?a citation for|give me (?:a |the )?citation for)\s+(?:this|this page|this article|this website|this site|that)\b/;
/** A question about their own class data (grades, scores, feedback, quizzes, discussions, turn-ins). Not
 *  "what do I need on the final" (exact-math forecaster), not "what's due" (the brief), not a question to solve. */
export const CLASSES_Q =
  /^(?:(?:hey |ok |okay )?milo,?\s*)?(?:did|have|has|when|when's|whens|what|what's|whats|how|how's|which|any|am|is|are|was|were|tell me|can you (?:tell me|see|look up|check)|do i have)\b/;
export const CLASSES_ABOUT = /\b(?:grades?|graded|scores?|scored|feedback|comments?|quiz(?:zes)?|exams?|midterms?|tests?|discussions?|posts?|posted|replied|repl(?:y|ies)|assignments?|dropbox|turn(?:ed)? (?:it )?in|submit(?:ted)?|missing|attempts?|time limit|professor|prof|passing|failing|doing|behind|worst|lowest|best class|highest)\b/;
/** "finish my paper", "keep writing my essay", "resume the assignment" */
export const isFinishPaper = (t: string) =>
  /^(?:(?:can you|could you|please|milo,?)\s+)?(?:finish|resume|continue|keep writing|pick up)\s+(?:writing\s+)?(?:my|the)\s+(?:paper|essay|assignment|journal|report|writing)(?:\s+(?:where you left off|you were writing))?$/i.test(t.trim().replace(/[.!?]+$/, ""));
export const isClassesQ = (t: string) =>
  CLASSES_Q.test(t) &&
  CLASSES_ABOUT.test(t) &&
  /\b(?:my|i|i'm|im|me|mine)\b/.test(t) &&
  !/\bwhat (?:do|would|will|should) i need\b|\bneed (?:to get|on)\b/.test(t) && // forecaster
  !/^(?:(?:hey |ok |okay )?milo,?\s*)?what(?:'s| is)? due\b|^what do i have due\b/.test(t) && // the brief
  !/\b(?:answer|solve|question \d+|this (?:quiz|test|question|problem|page)|quiz me|study for|practice)\b/.test(t);
export const DISCUSSION = /\b(?:discussion|disc)\s+(?:post|posts|board|response|reply|replies|question|forum|assignment)s?\b|\b(?:reply|respond)\s+to\s+(?:my |two |three |a )?(?:classmates?|peers|the discussion)\b/;
export const READING =
  /^(?:can you |could you |please |help me )?(?:read|summarize|study|go through|take notes on|make (?:me )?(?:notes|flashcards|a quiz) (?:on|from|for)|break down|outline|quiz me on)\s+(?:this|the|my)\s+(?:chapter|reading|readings|article|pdf|textbook|text|section|document|file|book chapter|case study|lecture slides|slides)\b|^(?:read|summarize) (?:this|it)$/;

const SWEEP =
  /\b(do|finish|complete|answer|solve|fill (out|in))\b.*\b(whole|entire|all|every|everything)\b.*\b(worksheet|assignment|homework|page|quiz|questions|problems|them|these|it)?|\b(do|finish|complete|fill out|fill in|fill|answer|solve) (out |in )?(this|the|my|that) (worksheet|assignment|homework|problem set|practice set|form|quiz|sheet)\b|\bworksheet sweep\b/;
/** "Put the answers in the boxes", "fill these in", "type them into the boxes": the worksheet, answers typed in. */
const FILL_BOXES =
  /\b(fill|filled|type|typed|put|enter|entered|write|written)\b.{0,30}\b(in(to)?|on) (the |these |those |all the |each )?(boxes|blanks|fields|form|worksheet|page)\b|\b(fill|type) (these|those|them|the answers|all of them|everything) (in|out)\b|\bfill (it|this|the worksheet|the form) (in|out)\b/;

const BUILD =
  /^(?:can you |could you |please )?(make|build|create|code|design|whip up|throw together) (me )?(a|an|my|some)?\s*.*\b(calculator|tool|app|tracker|timer|planner|converter|generator|flash ?cards?|game|dashboard|widget|checklist|budget|countdown|stopwatch|scheduler|organizer|randomizer|visualizer|simulator|grapher|graphing)\b/;

type Ctx = {
  inLesson: boolean;
  awaitingAnswer: boolean;
  pendingAsk?: boolean;
  /** his check question and the lesson's answer, while he waits on it: an answer then needs a real signal (W2 round 2) */
  answerKey?: string;
  /** the open problem's printed text (its words count as a signal for an answer) */
  problemText?: string;
  /** the line is surely the student's: typed, clicked, push-to-talk or "Milo" heard (App passes sureTurn). Absent =
   *  not trusted. A trusted question about the work with a stop word in it is not hushed while he waits (W2 round 8) */
  trusted?: boolean;
  /** (set by parse: a trusted question about the work, read from the line as said, with its "?") */
  sureQuestion?: boolean;
};

const SCREEN_KINDS = new Set(["sweep", "quiz", "look", "checkwork", "watch"]);
const COMPUTER =
  /\b(open|launch|find|search|google|go to|go on|pull up|bring up|navigate|download|look up|get me|browse|visit|chrome|safari|youtube|website|online|on the internet|tab)\b/;

/**
 * Multi-step commands: "open chrome and find a simple math worksheet and complete the whole thing".
 * Everything before the screen job (find/open stuff) becomes one computer task; the screen job runs after it.
 */
function splitChain(text: string, ctx: Ctx): Intent | null {
  if (ctx.inLesson || ctx.pendingAsk) return null;
  const clauses = text
    .split(/\s*,?\s*\b(?:and then|after that|then|and)\b\s*/i)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length < 2) return null;
  let j = -1;
  for (let k = clauses.length - 1; k > 0; k--) {
    if (SCREEN_KINDS.has(parseSingle(clauses[k], ctx).kind)) {
      j = k;
      break;
    }
  }
  if (j < 1) return null;
  const before = clauses.slice(0, j).join(" and ");
  if (!COMPUTER.test(before.toLowerCase())) return null;
  const screenJob = parseSingle(clauses.slice(j).join(" and "), ctx);
  return {
    kind: "chain",
    steps: [{ kind: "task", task: `${before}. Stop as soon as it's open on screen; the next step happens after.` }, screenJob],
  };
}

/** The copy command (W2 round 9): "copy", "copy that / it / this / the answer", with a polite lead or end. */
const COPY_CMD = /^(?:(?:ok|okay|so|now|please|just|um+|uh+|hey|yo|wait|hold on|hang on|hm+|oh|yeah|yes|no|dude|bro|actually|honestly|and|then|can you|could you|will you|would you|go ahead and) )*copy(?: (?:that|it|this|the answer|that answer|this answer|the work|my answer|my work))?(?: (?:down|over))?(?: (?:please|for me|now|lol|real quick|again))*$/;
/** Is `w` a word of the lesson's answer (after his check question's "?")? */
const answerWord = (answerKey: string, w: string) => {
  const k = String(answerKey ?? "");
  const ans = k.includes("?") ? k.slice(k.lastIndexOf("?") + 1) : "";
  return new RegExp(`\\b${w}\\b`, "i").test(ans);
};
/** What spokenAnswer reads an answer against (nothing when no check question is known: as before). */
const key = (ctx: Ctx) => ({ answerKey: ctx.answerKey, problemText: ctx.problemText, trusted: !!ctx.trusted });

export function parse(raw: string, ctx: Ctx): Intent {
  const text = raw.trim().replace(/[.!?]+$/, "");
  if (!text) return { kind: "chat", text };
  const c: Ctx = { ...ctx, sureQuestion: !!ctx.trusted && workQuestion(raw.trim()) };
  return splitChain(text, c) ?? parseSingle(text, c);
}
/** Words a line of only lead and stop or hush words is made of ("hold on, be quiet", "oh wait, no, stop", "hmm, shh"). */
const HUSH_PHRASES = new Set(["hold on", "hang on", "hold up", "stop it", "stop talking", "be quiet", "shut up"]);
const HUSH_WORDS = /^(?:oh|um|uh|ok|okay|so|well|please|wait|hm+|no|stop|shh+|shush|hush|quiet|pause)$/;
/** The whole line is lead and stop or hush words, read word by word (W2 round 8: one regex with overlapping repeats,
 *  "hmm+|hm+" inside "(...[\s,.!]*)+", took hours on a long line of "hmm"). (pure) */
function onlyHushWords(t: string): boolean {
  if (/[^a-z\s,.!]/.test(t) || /^[\s,.!]/.test(t)) return false;
  const w = t.split(/[\s,.!]+/).filter(Boolean);
  if (!w.length) return false;
  for (let i = 0; i < w.length; ) {
    if (i + 1 < w.length && HUSH_PHRASES.has(`${w[i]} ${w[i + 1]}`)) i += 2;
    else if (HUSH_WORDS.test(w[i])) i++;
    else return false;
  }
  return true;
}

/** "Say that again" as the whole line (outside a lesson, parse's own repeat). */
const REPEAT_WHOLE = /^(?:repeat(?: that| it| what you said)?|say (?:that|it) again|come again|what did you (?:just )?say|one more time)$/;
/** The WHOLE line asks him to say his last line again: REPEAT_WHOLE, with a lead-in ("can you", "please") and a
 *  "please" at the end allowed. Never a line that only has a repeat word in it ("email my professor one more time",
 *  "what did you say to mom"): in a lesson parse reads those as repeat too (W2 round 16). (pure) */
export function wholeRepeat(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  const m = /^(?:(?:can|could|would) you (?:please )?|please )?(.+?)(?: please)?$/.exec(t);
  return !!m && REPEAT_WHOLE.test(m[1]);
}

function parseSingle(raw: string, ctx: Ctx): Intent {
  const text = raw.trim().replace(/[.!?]+$/, "");
  const t = text.toLowerCase();
  if (!t) return { kind: "chat", text };
  // How fast he TALKS, anywhere (Dec 9). In a lesson "go faster" / "speed it up" stay what they were: skip ahead.
  const speed = talkSpeedAsked(t);
  // (a bare "slower" / "too fast" while he waits for an answer may BE the answer: "faster or slower?". With his
  // question known, only when it is one: spokenAnswer reads the word against it)
  if (speed !== null && !(ctx.awaitingAnswer && isBareSpeed(t) && spokenAnswer(text, key(ctx)) !== null)) return { kind: "talk_speed", dir: speed };
  if (/^(keep going|continue|go on|resume|carry on|where were we|pick up where you left off|finish what you were (doing|saying)|ok(ay)? continue)$/.test(t))
    return { kind: "resume" };
  // "write (me) a 5 page paper on…", "draft an essay about…", "help me write a research paper on…"
  if (/^(?:can you |could you |please |help me |i need (?:you )?to |i have to )?(?:write|draft|type up|start)\b(?! (?:an? |the |my )?(?:email|message|text|poem|song|story|code|program))[^.?!]{0,60}?\b(?:research paper|paper|essay|report)\b/.test(t) && !/\b(read|grade|check|proofread|edit|fix)\b.{0,20}\b(paper|essay)\b/.test(t) && !/\b(?:in|to|into|inside|at the (?:end|start|top|bottom) of)\s+(?:my|this|the)\s+(?:[a-z]+\s+)?(?:paper|essay|doc|draft)\b/.test(t))
    return { kind: "paper", text };
  if (!ctx.inLesson) {
    if (CITE_PAGE.test(t)) return { kind: "cite_page", text };
    if (CITE_PAPER.test(t)) return { kind: "cite", text };
    if (EDIT_PAPER.test(t) && !/\b(write|start)\b/.test(t.split(" ")[0])) return { kind: "edit_paper", text };
    if (EDIT_PAPER_TALK.test(t) && !/\b(?:undo|revert|reverse|back (?:to )?how it was|put (?:it|my \w+|the \w+) back)\b/.test(t) && !/\b(write|draft|start|outline)\s+(?:me\s+)?(?:a|an)\s+(?:\d+|one|two|three|four|five|short|long|new)?\s*(?:page\s+|word\s+)?(?:paper|essay|report)\b/.test(t) && !/\b(?:sources?|citations?|works cited|references|bibliography)\b/.test(t)) return { kind: "edit_paper", text };
    if (ASK_PAPER.test(t) && !/\b(?:due|grade|graded|deadline|submit)\b/.test(t)) return { kind: "edit_paper", text };
    if (isClassesQ(t)) return { kind: "classes", text };
    if (DISCUSSION.test(t)) return { kind: "discussion", text };
    if (READING.test(t)) return { kind: "reading", text };
  }
  {
    const fb = t.match(/^(send feedback|give feedback|report (a |this )?(bug|problem|issue)|tell jake|that'?s a bug|feedback)\b[\s:,-]*(that )?/);
    if (fb) return { kind: "feedback", text: text.slice(fb[0].length).trim() };
  }
  if (/^(undo( that| it| this| the last (thing|one))?|take (that|it) back|reverse that|cancel what you (just )?did)$/.test(t)) return { kind: "undo" };
  // "undo the changes you just made to my paper", "put my essay back", "take out the citations you added"
  if (/^(?:can you |could you |please |go ahead and )?(?:undo|reverse|revert|take back|get rid of|remove|take out)\s+(?:all\s+)?(?:of\s+)?(?:the|those|these|that|your|my|all)?\s*(?:changes|edits|fixes|citations|sources|works cited|stuff|things)\b.*\b(?:you|milo)\b.*\b(?:made|did|added|put)\b|^(?:can you |please )?(?:undo|revert|reverse)\s+(?:all\s+)?(?:the|your|those)\s+(?:changes|edits|fixes)\b|^(?:put|change)\s+(?:my|the)\s+(?:paper|essay|doc|draft)\s+back\b/.test(t)) return { kind: "undo" };
  if (/^(?:(?:can you |please )?(?:open|show|pull up|bring up|go to)(?: me)? (?:my |the )?(?:home|home base|homebase|dashboard|milo app)|(?:take me )?home base)\b/.test(t)) return { kind: "home" };
  if (/^(what (did|have) you (do|done)|what('?d| did) you (just )?do|show me what you (did|done)|what milo did|what you did|your (activity|history)|what happened while i was (gone|away|out))\b/.test(t)) return { kind: "activity" };
  if (/^(stop watching|stop checking|you can stop watching|quit watching)\b/.test(t)) return { kind: "watch", on: false };
  if (/^(watch me|watch my (work|screen)|keep an eye on (me|my work|this)|watch me work|check my work as i go|watch while i work)\b/.test(t))
    return { kind: "watch", on: true };
  const dc = parseD2lClass(t);
  if (dc) return dc;
  if (WEEK_ASK.test(t)) return { kind: "week" };
  if (HANDLE.test(t)) return { kind: "handle" };
  if (/^(check (my|this) work|is (this|my work) right|did i (do this|get this) right|any mistakes)\b/.test(t)) return { kind: "checkwork" };
  if (/^(?:milo,?\s*)?(check (this|it)( (before|so) i (submit|turn (it|this) in))?|check (this|it|my work|my paper|my essay) against the rubric|preflight( this)?|does this meet the rubric)$/.test(t)) return { kind: "checkwork" };
  if (/^(what'?s due|what is due|what do i have (due|to do|today|tomorrow|this week)|daily brief|morning brief|my brief|brief me|what'?s on my plate|anything due)\b/.test(t)) return { kind: "brief" };
  if (/^(quiz me|test me|give me a (quiz|test|practice test)|make (me )?a (quiz|practice test)|study mode|quiz mode)\b/.test(t)) return { kind: "quiz", focus: text };
  if (!ctx.inLesson && SHOW_ONLY.test(t)) return { kind: "sweep", show: true };
  // "fill it in" / "type them in" on its own: do the worksheet on screen and type the answers in
  if (!ctx.inLesson && FILL_ONLY.test(t)) return { kind: "sweep", fill: true };
  // in a lesson, plain "fill it in" types that one answer; boxes / these / the worksheet = the whole sheet
  if (FILL_BOXES.test(t) && !SHOW_ONLY.test(t) && (!ctx.inLesson || /\b(boxes|blanks|fields|form|worksheet|these|those|them|all)\b/.test(t))) return { kind: "sweep", fill: true };
  if (SWEEP.test(t)) return { kind: "sweep", ...(FILL_IN.test(t) || /\bfill\b/.test(t) ? { fill: true } : {}) };
  if (BUILD.test(t) && !/\b(google (doc|sheet|slide)s?|new (tab|window|doc|sheet)|folder|spreadsheet in|document)\b/.test(t)) return { kind: "build", request: text };

  if (ctx.pendingAsk) {
    // A bare yes/no answers his question. "No, close the whole thing" is a NEW command, not a "no".
    const short = t.replace(/[^a-z' ]+/g, " ").trim().split(/\s+/).length <= 4;
    if (short && /^(yes|yeah|yep|yup|sure|go ahead|do it|ok|okay|send it|please do|go for it|confirm)\b/.test(t) && parseAnswer(text) === "yes") return { kind: "yes" };
    if (short && /^(no|nope|nah|don'?t|cancel|stop|never ?mind|wait)\b/.test(t)) return { kind: "no" };
  }

  // While he waits on the answer, a line that starts with a thinking lead ("wait", "hold on", "hmm", "oh wait") is
  // read strictly (lessonDecider.afterLead, W2 round 7): a stop or hush word anywhere in it is a hush; the answer
  // after it ("hold on, twelve", "hold on please, 2850", "wait, b") is the answer; room talk after it ("wait, door",
  // "wait, two minutes", "hmm, pizza's here") is a hush. Nothing else after a lead is an answer: a question or a
  // request after it goes the usual way.
  const lead = ctx.inLesson && ctx.awaitingAnswer ? afterLead(text, ctx.answerKey ?? "") : null;
  // (W2 round 8: a trusted question about the work, "Milo, wait, why does depreciation stop in December?", is answered)
  if ((lead === "stop" && !ctx.sureQuestion) || lead === "hush") return { kind: "hush" };
  if (lead === "answer") {
    const a = spokenAnswer(text, key(ctx));
    return a !== null ? { kind: "answer", text: a } : { kind: "hush" };
  }
  // (W2 round 8: while he waits, a stop or hush word with NO lead hushes him too, on this Mac: "can you be quiet", "shh
  // I'm on the phone", "just stop", and a no-name question with one in it. Only a trusted question about the work
  // goes on. Not waiting: as before)
  if (ctx.inLesson && ctx.awaitingAnswer && !ctx.sureQuestion && hasStopWord(text, ctx.answerKey ?? "")) return { kind: "hush" };
  if (/^(stop|shh+|quiet|be quiet|pause|hold on|wait)\b/.test(t) && t.split(/\s+/).length <= 3) return { kind: "hush" };
  // (a lead and only stop or hush words, at any length: "hold on, be quiet", "oh wait, no, stop", "hmm, shh")
  if (onlyHushWords(t) && /\b(?:stop|shh+|shush|hush|quiet|pause|shut up)\b|\bno,? wait\b/.test(t)) return { kind: "hush" };

  if (ctx.inLesson) {
    if (/^(close|done|that'?s (all|it)|thanks|thank you|go away|bye|never ?mind|i'?m good|all good|got it)\b/.test(t))
      return { kind: "close" };

    if (/(type it|type the answer|fill (it|that|the blank) in|fill in the (blank|answer)|fill it out|put (it|that|the answer) in|enter (it|that|the answer)|write it in)/.test(t))
      return { kind: "fill" };
    // (W2: "the second one" / "I think it's the first one" while he waits on his check question answers it; it is
    // not a look at another problem)
    if (ctx.awaitingAnswer && GOTO.test(t) && !/\b(?:number|question|problem|part|exercise|q|this|that|next|previous|other|here)\b|#/.test(t)) {
      const a = spokenAnswer(text, key(ctx));
      if (a !== null) return { kind: "answer", text: a };
    }
    if (GOTO.test(t) && !/\b(type|click|open|launch)\b/.test(t)) return { kind: "goto", request: text, mode: modeFrom(t) };
    if (/^(look up|research|find out|google|search( the web| online)? for)\b/.test(t) && !NOT_RESEARCH.test(t)) return { kind: "research", question: text };
    // "let's go to 77", "do 77": another problem asked for by its number. The lesson door reads it (it knows what is
    // printed and what he worked out), never a computer task (W2 round 2)
    if (askedNumbers(text)) return { kind: "chat", text };
    if (TASK.test(t)) return { kind: "task", task: text };

    if (/(more like (this|that)|practice|another one like|more problems|quiz me|give me (some )?more)/.test(t)) return { kind: "practice" };
    // (W2 round 9: only a line that asks to copy, "copy", "copy that", "copy the answer", "can you copy it"; never "a
    // copy of the statement". And "copy" is the answer itself when the lesson's answer is "copy": a copywriting lesson)
    const tc = t.replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
    if (COPY_CMD.test(tc) && !(ctx.awaitingAnswer && tc === "copy" && answerWord(ctx.answerKey ?? "", "copy"))) return { kind: "copy" };
    if (/((show|tell|give) me the answer|what'?s the answer|reveal|just the answer)/.test(t) || /^(?:(?:ok|okay|so|please|um|uh|hmm+|oh|wait|hold on|hang on)[\s,]+)*just (?:tell|give) me(?: it| that| already)?(?:[\s,]+(?:please|bro|dude|man))?$/.test(t)) return { kind: "show" }; // ("just tell me": as "just tell me the answer", W2 round 6. Never graded, and with no name App shows nothing: round 7)
    if (/(repeat|say (that|it) again|come again|what did you say|one more time)/.test(t)) return { kind: "repeat" };
    if (/(^skip|next step|go faster|hurry|speed (it )?up|keep going)/.test(t)) return { kind: "skip" };

    const mode = modeFrom(t);
    if (mode) return { kind: "mode", mode };

    if (ctx.awaitingAnswer) {
      // what he says back to the check question: "mafic", "point six nine", "C", "I got 0.69". Never a question
      // ("is it mafic?" asks), a control or a nod (src/main/lessonDecider.ts spokenAnswer; W2, Dec 12)
      const a = spokenAnswer(text, key(ctx));
      if (a !== null) return { kind: "answer", text: a };
    }
    return { kind: "chat", text };
  }

  // "Say that again": his last line, instantly (Dec 4: it went to the AI router first).
  if (REPEAT_WHOLE.test(t)) return { kind: "repeat" };
  // Not in a lesson: live research, then computer actions, then anything about the screen / homework starts a lesson.
  if (RESEARCH.test(t) && !NOT_RESEARCH.test(t)) return { kind: "research", question: text };
  if (TASK.test(t)) return { kind: "task", task: text };
  const mode = modeFrom(t);
  if (mode || GOTO.test(t) || /\b(this|screen|homework|question|problem|help me|help with|look at|what'?s (this|on))\b/.test(t))
    return { kind: "look", mode: mode ?? "teach", request: text };

  return { kind: "chat", text };
}

/** Drop a trailing "go" / "do it" / "complete task" the student says to send the command. */
/** "continue" re-runs the last real request once: never itself, never from inside a replay, never one older than 2 minutes
 *  (Nov 30: "Milo, continue." in a problem set re-ran "continue." 3,600 times in a second and crashed). */
export function canReplay(prev: string | null | undefined, depth: number, ageMs: number): prev is string {
  if (!prev || depth > 0 || ageMs >= 120e3) return false;
  return parse(stripGo(prev), { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind !== "resume";
}

export function stripGo(text: string): string {
  // "class is over", "lecture's over", "game over": "over" is the meaning there, not the radio-style end word
  if (/\b(is|'s|are|was|game|all)\s+over[.!?]*$/i.test(text.trim())) return text.trim();
  const out = text.replace(/[\s,.!-]*\b(okay |ok |alright )?(go|go ahead|go now|go for it|do it|do it now|complete( the)? task|execute|send( it)?|that'?s it|over|thanks)[.!?]*$/i, "").trim();
  return out || text.trim();
}

/** Just "go" / "do it" on its own, with nothing else. */
export const isBareGo = (text: string) =>
  /^((okay|ok|yeah|yes|yep|alright|all right|sure|cool) )?(go|go ahead|go for it|do it|start|begin|run it|send it|lets go|let's go|you can go|complete( the)? task)( now| please)?$/i.test(
    text.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim()
  );

/** A whole line that only says to send the email that's waiting ("send it", "hit send for me"). Never one that says
 *  where, when or what else ("send it to Bob", "send it tomorrow", "don't send it"). (pure) */
export const isSendIt = (text: string): boolean =>
  /^(?:(?:hey |okay |ok )?milo )?(?:(?:that looks good|looks good|please|okay|ok|yes|yeah|yep|sure|now|and|then|great|alright|can you|could you|i want you to) )*(?:go ahead (?:and )?|just )?(?:send(?: it| this| email| my email| the email| the message| that email| this email| the draft| that draft)?(?: to (?:him|her|them))?(?: off)?|(?:hit|press|click)(?: the)? send(?: button)?)(?: (?:for me|please|now|okay|ok|already))*$/.test(
    // (only punctuation is dropped: "send it @ 5" or "send it 5:00" says more than send it)
    text.toLowerCase().replace(/[.,!?;:\u2026"\u201c\u201d()\u2013\u2014-]+/g, " ").replace(/\s+/g, " ").trim()
  );

const LEAD = String.raw`(?:(?:milo|and|then|so|but|okay|ok|perfect|great|please|now|you can|can you|go ahead and|i want you to) )*`;
const SEND_AFTER = new RegExp(`^${LEAD}(?:send|submit) (?:it|that|this|the email|my email|the message)(?: (?:to (?:him|her|them|(?:(?:my|the) )?[a-z'\u2019]+(?: [a-z'\u2019]+)?)|now|please|thank you|thanks|for me|already|off))*$`);
const plain = (text: string) => text.toLowerCase().replace(/[.,!?;:\u2026"\u201c\u201d()\u2013\u2014-]+/g, " ").replace(/\s+/g, " ").trim();
/** The wider "send it" ("so can you send that to my professor"), used ONLY while an email is being written or in the
 *  10 minutes after one. (pure) */
export const isSendItAfter = (text: string): boolean => SEND_AFTER.test(plain(text));
/** A line that clearly starts a NEW email: it is never glued onto an older command. (pure) */
export const startsNewEmail = (text: string): boolean =>
  new RegExp(`^${LEAD}(?:e-?mail (?!${EMAIL_NOUN}\\b)\\S+ |(?:write|draft|compose|send)(?: up)?(?: me)? (?:an?|a new|another) (?:new )?e-?mail\\b)`).test(plain(text));

const ASKED = String.raw`^(?:(?:hey |okay |ok )?milo,? )?(?:(?:please|can you|could you) )?`;
const EMAIL_THING = new RegExp(String.raw`\be-?mail (?!is\b|was\b)${EMAIL_NOUN}\b`, "g");
// ("remind me to email Bob" writes a reminder)
const REMINDS = new RegExp(`${ASKED}(?:remind me|set (?:a |an )?(?:reminder|alarm|timer)|(?:add|put)\\b.*\\b(?:list|to-?dos?|planner|reminders)\\b)`);
const READS = new RegExp(`${ASKED}(?:open|check|read|show|look|find|search|tell me|what|who|when|did|do i|any)\\b`);
/** "Reply", "respond", "forward" or "compose" with no email in it: school work, or a video. */
const NOT_A_LETTER = new RegExp(
  [
    String.raw`\b(?:reply|respond|write back)(?: \w+)? (?:to|in|on) (?:(?!(?:about|saying|that|and|then|with|by|from|for|in|on)\b)\S+ ){0,4}?(?:(?:discussions?|posts?(?! office)|prompts?|forums?|questions? (?:\d+|number))\b|questions?(?=$|[.!?,]| (?:in|on)\b))`,
    String.raw`\bfast[- ]?forward\b|\b(?:skip|go|move|jump|scroll|look(?:ing)?) forward\b|\bforward (?:(?:(?:by|about|another|a|few|\d+|one|two|three|five|ten|fifteen|twenty|thirty|forty|sixty|ninety) ){0,3}(?:seconds?|secs?|minutes?|mins?)\b|a (?:bit|little)\b|\d+s?$|(?:the |this |my )?(?:video|movie|song|clip|podcast|recording|lecture)\b(?! to\b))`,
    String.raw`\bcompose (?!.*\b(?:message|reply|response|note|letter|draft|something)\b)\S`,
  ].join("|")
);
/** A command that writes, replies to or forwards an email, however it is worded. Never replayed by a bare "go". (pure) */
export function writesEmail(text: string): boolean {
  if (parseGoogle(text)?.do === "draft") return true;
  const t = text.toLowerCase().replace(EMAIL_THING, " ");
  if (REMINDS.test(t) && !/\b(?:and|then) (?:e-?mail|reply|respond|forward|send|write)\b/.test(t)) return false;
  const mail = /\b(?:e-?mails?|gmail)\b/.test(t);
  if (!mail && (!/\b(?:reply|respond|forward|compose|write back)\b/.test(t) || NOT_A_LETTER.test(t) || /\b(?:slack|discord|imessage|text|group ?chat|chatgpt|teams)\b/.test(t))) return false;
  // ("open my email" only reads)
  return !READS.test(t) || /\b(?:and|then) (?:reply|respond|forward|send|write|email|tell|say|answer)\b|\bsaying\b|\b(?:an?|new) (?:e-?mail|message|draft) to\b/.test(t);
}

/** Just a reaction ("What?", "huh", "wow", "look at that"), not something for Milo to do. (pure) */
export function isReaction(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  return /^(what|huh|wow|whoa|woah|oh|ooh|oh wow|oh my god|omg|no way|lol|haha|ha|dang|damn|nice|cool|look at that|look at this|that'?s crazy|that'?s insane|bro|dude|wait what)$/.test(t);
}

/** Does this sound like the student stopped mid-sentence? ("go", "open the", "go to chrome and") */
export function soundsUnfinished(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?,]+$/, "");
  if (!t) return true;
  if (/^(stop|wait|thanks|thank you|yes|yeah|yep|no|nope|refresh|reload|go back|new tab|next tab|close (this )?tab|scroll (up|down)|never ?mind|hint|copy( it)?|skip|repeat)$/.test(t)) return false;
  if (/\d/.test(t) && t.split(/\s+/).length <= 4) return false; // spoken answers like "0.69"
  // "look up who Justin Jefferson is", "what time it is": a question word, two or more words, then is/are is a whole
  // question, not a dangling "is" (Dec 2: a stray "What?" was glued onto one and the search ran again).
  if (/\b(who|what|where|when|how|which|why|whose)( [a-z']+){2,} (is|are)$/.test(t)) return false;
  if (/\b(to|the|a|an|and|or|but|in|on|at|with|for|of|my|your|then|so|open|type|write|search|about|into|onto|from|like|um|uh|is|are|can you|could you|please|go|go to|and then|some)$/.test(t)) return true;
  return t.split(/\s+/).length === 1 && !/^(hi|hello|hey|help|chrome|notes|spotify)$/.test(t);
}

/** A whole paper pasted in with the request ("fix this: <500 words>"): the instruction and the paper. (pure) */
export function splitPasted(text: string): { ask: string; body: string; title: string } | null {
  const t = text.replace(/\r\n?/g, "\n").trim();
  if (t.split(/\s+/).length < 150) return null;
  let ask = "";
  let body = "";
  const nl = t.indexOf("\n");
  if (nl > 0 && nl < 400) {
    ask = t.slice(0, nl).trim();
    body = t.slice(nl + 1).trim();
  } else {
    const m = t.match(/^(.{5,300}?(?:[:.?!]|\bpaper\b|\bessay\b))\s+/i);
    if (!m) return null;
    ask = m[1].trim();
    body = t.slice(m[0].length).trim();
  }
  if (body.split(/\s+/).length < 100 || !/\b(fix|edit|proofread|revise|improve|check|grammar|rewrite|polish|format|cite|sources|shorten|cut|add|make)\b/i.test(ask)) return null;
  const firstLine = body.split("\n").find((l) => l.trim() && l.trim().split(/\s+/).length <= 12 && !/[.!?]$/.test(l.trim()));
  return { ask: ask.replace(/[:\s]+$/, ""), body, title: firstLine?.trim() || "Your paper" };
}

