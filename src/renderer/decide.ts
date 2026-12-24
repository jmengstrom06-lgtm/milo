// Instant decisions: the few things Milo does WITHOUT asking his brain, because they can't be misread.
// Everything else goes to the AI router, which knows what's open. Every rule here is unit-tested
// (tests/decide.test.ts): a rule may only match a WHOLE short command, never the start of a sentence.

export type KitAppId = "study" | "sketch" | "notes" | "sheet" | "planner" | "pocket";
export type DecideState = {
  kitOpen: KitAppId | null; // one of Milo's apps is open
  researchOpen: boolean; // Milo's research box
  toolOpen: boolean; // a tool Milo built
  lessonOpen: boolean; // a homework lesson in the notebook
  hasLastAnswer: boolean;
};
export type Fast =
  | { do: "flag" }
  | { do: "kit_menu" }
  | { do: "classes"; text?: string }
  | { do: "hold" }
  | { do: "drop"; target?: string }
  | { do: "save_notes" }
  | { do: "open_kit"; app: KitAppId }
  | { do: "close_chrome_then"; rest: string }
  | { do: "close_own"; then?: string }
  | { do: "resize"; size: "full" | "half" | "compact" }
  | { do: "shortcut" };

/** "Uh, cool, okay, so…" -> the actual command. Filler never decides anything. */
export function stripFiller(raw: string): string {
  const t = raw.replace(/^(?:(?:hey|ok(?:ay)?|so|uh+|um+|cool|alright|all right|yeah|well|and|milo)\b[,.]?\s*)+/i, "").trim() || raw;
  // Speech-to-text often hears "Milo, close…" as "Milo closed…". A sentence that starts that way is a command.
  return t.replace(/^(clos|open)ed\b/i, (_m, w: string) => (w.toLowerCase() === "clos" ? "close" : "open"));
}
/** Lowercase, no end punctuation, no politeness ("can you", "would you", "for me"). */
export function plainOf(text: string): string {
  return stripFiller(text)
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/^(?:(?:can you|could you|would you|will you|please|just|now|go ahead and)[, ]+)+/, "")
    .replace(/,?\s*(for me|please|real quick|right now)$/, "")
    .trim();
}

const KIT_WORDS: Record<string, KitAppId> = {
  notes: "notes", "study deck": "study", study: "study", sketch: "sketch", "sketch pad": "sketch", sketchpad: "sketch",
  sheet: "sheet", sheets: "sheet", spreadsheet: "sheet", "spread sheet": "sheet", "spreadsheets": "sheet", excel: "sheet", "excel sheet": "sheet",
  planner: "planner", pocket: "pocket",
};

// Close-word + only "pointer" words = Milo's own open thing. ("close that", "close the sheet", "get rid of this tab")
const OWN_THING = /^(\s*(the|this|that|your|my|it|now|research|box|panel|tab|window|page|tool|one|you just opened|up|out|thing|notes|study|deck|sketch|sheet|sheets|planner|pocket|kit|graph|chart|histogram|table|problems?|flashcards?|app)\b)*\s*$/;

// Computer shortcuts: the WHOLE command must be the shortcut. ("close that tab with the histogram" is NOT one.)
const SHORTCUT = new RegExp(
  "^(" +
    [
      "copy( (it|that|this))?",
      "paste( (it|that|this))?",
      "select (all|everything)",
      "undo( (that|it))?",
      "redo( (that|it))?",
      "cut( (it|that|this))?",
      "save( (it|this|the file))?",
      "close (this |the |that )?(chrome |browser )?(tab|window)",
      "(open )?(a )?new (chrome )?(tab|window)",
      "(go to the )?(next|previous|last) tab",
      "reopen( (the )?(last |closed )?tab)?",
      "quit [a-z][a-z ]{1,30}",
      "minimi[sz]e( (this|it|the window))?",
      "zoom (in|out)",
      "refresh( (the )?page)?",
      "reload( (the )?page)?",
      "go back",
      "scroll (up|down)",
    ].join("|") +
    ")$"
);

export function fastDecide(raw: string, s: DecideState): Fast | null {
  const text = stripFiller(raw);
  const t = plainOf(raw);
  const milosThingOpen = !!(s.kitOpen || s.researchOpen || s.toolOpen);

  if (/^(flag (that|this|it)|that was (wrong|bad|weird|a bug|broken)|log (that|this)|report (a |that |this )?bug|bug report|that'?s a bug)\b/.test(t)) return { do: "flag" };
  if (/^(what can you (do|open|make)|what('?s| is) in your (kit|tool ?box)|show me your (tools|kit|apps|tool ?box)|open your (kit|tool ?box|tools|apps))$/.test(t)) return { do: "kit_menu" };
  if (/^(my (\w+ )?classes are|i'?m taking|this (semester|term) i'?m taking)\b/.test(t)) return { do: "classes", text: text.replace(/^.*?\b(are|taking)\b[:,]?\s*/i, "") };
  if (/^((set ?up|add|edit|change|update) (my |your )?classes|(what are )?my classes)$/.test(t)) return { do: "classes" };
  if (/^((hold|grab|keep) (this|that|it|onto (this|that|it))|put (this|that|it) in your pocket)$/.test(t)) return { do: "hold" };
  const drop = t.match(/^(?:drop|paste|put) (?:it|that|what you'?re holding|what you have)(?: (?:in|into|on) (.+))?$/);
  if (drop && (drop[1] || /holding|have|^drop/.test(t))) return { do: "drop", target: drop[1] };
  if (/^(save|add|put) (that|this|it) (to|in|into) (your |my )?notes?$/.test(t) && s.hasLastAnswer) return { do: "save_notes" };

  // "open sheets" / "open the sheet" / "open up notes" = Milo's apps. "Google Sheets", "Apple Notes", "Microsoft Excel" = the products.
  const ko = t.match(/^(?:open|show|pull up|bring up|go to)\s+(?:up\s+)?(?:your\s+|the\s+|my\s+)?(notes|study deck|study|sketch ?pad|sketch|sheets?|spread ?sheets?|excel( sheet)?|planner|pocket)(?: app)?$/);
  if (ko) return { do: "open_kit", app: KIT_WORDS[ko[1].replace(/\s+/g, " ")] ?? KIT_WORDS[ko[1].replace(/\s+/g, "")] ?? "sheet" };

  // "Close that Chrome tab. I meant your sheets…": close the tab, then the rest.
  const cc = text.match(/^close (?:that|the|this) (?:chrome|google|browser)(?: browser| tab| window| page)?[.,;!]+\s*(?:(?:no|sorry)[, ]+)?(.{6,})$/i);
  if (cc) return { do: "close_chrome_then", rest: cc[1] };

  if (milosThingOpen) {
    // "close that", "close the sheet and then open notes": Milo's own thing (it looks like a tab/window to people).
    const m = t.match(/^(?:close|exit|dismiss|hide|get rid of|shut)\b(.*?)(?:,? (?:and then|and|then) (.+))?$/);
    if (m && !/\b(chrome|google|browser|safari)\b/.test(m[1]) && OWN_THING.test(m[1] + " ")) return { do: "close_own", then: m[2] };
    if (/^(close( it| this| that| the box| that box)?|done|i'?m done|thanks|thank you|got it|never ?mind|that'?s all)$/.test(t)) return { do: "close_own" };
    if (/^(make it )?(full ?screen|bigger|big|expand( it)?|maximi[sz]e( it)?)$/.test(t)) return { do: "resize", size: "full" };
    if (/^(make it )?(half|split)( ?screen)?$/.test(t)) return { do: "resize", size: "half" };
    if (/^(make it )?(smaller|shrink( it)?|compact)$/.test(t)) return { do: "resize", size: "compact" };
    // Any other sentence that starts with "close…" while Milo's thing is open: let the brain decide. Never a shortcut.
    if (/^(close|exit|dismiss|hide|get rid of|shut)\b/.test(t)) return null;
  }

  if (!s.lessonOpen && SHORTCUT.test(t)) return { do: "shortcut" };
  return null;
}

// ---- "Start my homework" (the Game Plan) ---------------------------------------------------
const HW_NOUN = "homework|hw|assignment|problem set|pset|lab report|lab|essay|paper|worksheet|reading|project|discussion post|discussion|problems|quiz prep|study guide";
/** "start my stats homework" -> start (target "stats"); "help me start this" -> start here; "pick up my bio lab" -> resume. */
export function parseHomework(raw: string): { kind: "start" | "resume"; target: string; here: boolean } | null {
  const t = plainOf(raw).replace(/[,]/g, "");
  const resume = t.match(new RegExp(`^(?:let'?s )?(?:pick up|resume|continue|get back to|go back to|back to)(?: (?:with|on))? (?:my |the )?(.{0,40}?) ?(?:${HW_NOUN}|game plan|plan)$|^where (?:was i|did i leave off|were we)\\b.*$`));
  if (resume) return { kind: "resume", target: (resume[1] ?? "").trim(), here: false };
  if (/^(?:help me |let'?s |can we )?(?:start|begin|get started on|get going on|tackle|plan|make a (?:game )?plan for|break down|break up) (?:this|it|this one|this assignment|this homework|this page)$/.test(t)) return { kind: "start", target: "", here: true };
  if (/^(?:help me )?(?:get started|break (?:this|it) (?:down|up)(?: for me)?)$/.test(t)) return { kind: "start", target: "", here: true };
  const m = t.match(new RegExp(`^(?:okay |ok )?(?:let'?s |help me |i (?:need|want|have) to |time to |i gotta |i got to )?(?:start|begin|get started on|get started with|get going on|work on|tackle|knock out|jump into|make a (?:game )?plan for|plan out|break down)(?: on| with)? (?:my |the |this |that |our )?(.{0,40}?) ?(?:${HW_NOUN})(?: (?:for|in) (.{1,30}))?$`));
  if (!m) return null;
  const target = `${m[1] ?? ""} ${m[2] ?? ""}`.replace(/\b(next|first|new|due|tonight|today)\b/g, "").replace(/\s+/g, " ").trim();
  return { kind: "start", target, here: /^this\b/.test(t.replace(/^.*?(start|begin|tackle|on|with) /, "")) && !target };
}
/** While a Game Plan is up: "next", "done", "what's next", "do this step with me", "step 3 with me", "skip", "close the plan". */
export function parsePlanVoice(raw: string, lessonOpen: boolean): { do: "done" | "next_info" | "with_me" | "skip" | "close" | "undo"; step?: number } | null {
  const t = plainOf(raw);
  const n = t.match(/\bstep (\d+|one|two|three|four|five|six|seven)\b/);
  const step = n ? ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 } as Record<string, number>)[n[1]] ?? Number(n[1]) : undefined;
  if (/^(close|hide|minimi[sz]e|put away)( the| my)? (game )?plan$/.test(t)) return { do: "close" };
  if (/^(undo|uncheck|wait (that|i) (wasn'?t|didn'?t)( done| finish(ed)?)?|not done)( (that|it|step \w+))?$/.test(t)) return { do: "undo", step };
  if (/^(what'?s next|what now|what'?s the next step|what step am i on|where am i)$/.test(t)) return { do: "next_info" };
  if (/^(skip( it| this| that| this step| step \w+)?|i'?ll do (it|that|this) later)$/.test(t)) return { do: "skip", step };
  if (/(with me|walk me through|help me with|coach me through)/.test(t) && (step || /\b(this|that|the|next|it)\b/.test(t)) && /\b(step|this|that|it|next)\b/.test(t)) return { do: "with_me", step };
  // "next" / "done" belong to the notebook while a lesson is open: there only an explicit "step" or "check it off" counts
  const doneish = /^(done|next|finished|i'?m done|i'?m finished|i finished( (it|that|this|step \w+))?|i did (it|that)|got it done|check (it|that) off|mark (it|that|this) done|that'?s done|step \w+ (is )?done|done with (it|that|this|step \w+)|next step|on to the next( one)?)$/;
  if (doneish.test(t) && (!lessonOpen || /step|check|mark/.test(t))) return { do: "done", step };
  return null;
}

// ---- Deadline radar ---------------------------------------------------------------------
/** "what's due this week", "check D2L", "start the next one"; and while the radar card is up: "start it", "later". */
export function parseRadar(
  raw: string,
  cardOpen: boolean
): { do: "list"; days: number } | { do: "scan" } | { do: "start_first" } | { do: "do_first" } | { do: "later" } | null {
  const t = plainOf(raw).replace(/[?]/g, "");
  if (/^(check|refresh|scan|update|recheck)( on)? (d2l|my deadlines|the radar|my radar|my due dates|for new (assignments|homework|stuff))$/.test(t)) return { do: "scan" };
  if (/^(let'?s )?start (the (next|first) one|what'?s due( first| next)?|the most urgent( one)?|my next assignment|whatever'?s due( first| next)?)$/.test(t)) return { do: "start_first" };
  if (cardOpen) {
    // "do the entire thing for me": Milo does the first one on the list (Dec 2: it ran a worksheet sweep on D2L's home page)
    // Only an explicit ask, never "don't do it for me" or just "I'm slammed" (the card can be up unprompted).
    const low = stripFiller(raw).toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim();
    const r = parseOfferAnswer(raw);
    if ((r === "do" || r === "do_submit") && /\b(do|finish|complete)\b/.test(low) && !/\bi'?m (slammed|swamped|out of time)\b/.test(low)) return { do: "do_first" };
    if (/^(yes|yeah|yep|sure|ok(ay)?,? (let'?s )?(do it|start( it)?)|let'?s (do it|go|start( it)?)|start( it| that| that one| this one| the first one)?|do it|open it)$/.test(t)) return { do: "start_first" };
    if (/^(later|not now|remind me later|maybe later|no( thanks| thank you)?|nah|dismiss|close( it| that| this)?|got it|okay|ok|thanks|thank you|cool)$/.test(t)) return { do: "later" };
  }
  const list =
    /^(what'?s|what is|what all is|what do i have) (due|coming up|on my plate)\b/.test(t) ||
    /^what do i have to do\b/.test(t) ||
    /^(is there |do i have |is |have i got )?anything (due|coming up)\b/.test(t) ||
    /^(do i have|have i got) (any )?(homework|assignments|anything) due\b/.test(t) ||
    /^(show|open)( me)? (my )?(deadlines|deadline radar|radar|due dates|upcoming (assignments|homework))$/.test(t) ||
    /^(when'?s|when is) (everything|my stuff) due$/.test(t);
  if (!list) return null;
  const days = /\btoday|tonight\b/.test(t) ? 0 : /\btomorrow\b/.test(t) ? 1 : /\bnext week\b/.test(t) ? 14 : /\b(this week|week)\b/.test(t) ? 7 : Infinity;
  return { do: "list", days };
}

// ---------- grade forecaster + exam-proof mode ----------
const letterize = (t: string) => t.replace(/\b([abcd])\s+plus\b/gi, "$1+").replace(/\b([abcd])\s+minus\b/gi, "$1-");
/** "what do I need on the final for a B in stats" -> { exam: "final", letter: "B", course: "stats" } */
export function parseForecast(text: string): { exam: string; letter: string; course: string } | null {
  const t = letterize(text.trim().replace(/[?.!]+$/, "").replace(/^(hey )?milo,?\s*/i, ""));
  const m = t.match(
    /^what(?:'s| is)?\s+(?:do|would|will|should)?\s*i\s+(?:need|have)\s+(?:to\s+(?:get|score|make)\s+)?(?:on|in)\s+(?:the\s+|my\s+)?(?:(?<pre>(?!final\b|midterm\b|exam\b|test\b).+?)\s+)?(?<exam>final(?:\s+exam)?|midterm(?:\s+\d+)?|exam(?:\s+\d+)?|test(?:\s+\d+)?|quiz\s+\d+)(?:\s+in\s+(?:my\s+)?(?<mid>.+?))?\s+(?:to\s+(?:get|end\s+(?:up\s+)?with|keep|pass\s+with)|for)\s+(?:an?\s+)?(?<letter>[abcd][+-]?)(?:\s+in\s+(?:my\s+)?(?<post>.+?))?(?:\s+class)?$/i
  );
  if (!m?.groups) return null;
  const g = m.groups;
  return { exam: g.exam.toLowerCase().replace(/\s+exam$/, ""), letter: g.letter.toUpperCase(), course: (g.post || g.mid || g.pre || "").replace(/\s+class$/i, "").trim() };
}
/** "the final is worth 25 percent in stats" */
export function parseFinalWeight(text: string): { exam: string; weight: number; course: string } | null {
  const t = text.trim().replace(/[?.!]+$/, "");
  const m = t.match(/^(?:the |my )?(final|midterm)(?: exam)?(?: in (?:my )?(.+?))? (?:is|'s) (?:worth )?(\d+(?:\.\d+)?)\s*(?:%|percent)(?: (?:of|in) (?:my |the )?(.+?))?(?: grade)?$/i);
  if (!m) return null;
  const course = (m[4] || m[2] || "").replace(/^(the )?(grade|final grade|overall grade)$/i, "").trim();
  return { exam: m[1].toLowerCase(), weight: +m[3], course };
}
/** "make me a practice midterm for stats" -> { kind: "midterm", course: "stats" } */
export function parseExam(text: string): { kind: string; course: string } | null {
  const t = text.trim().replace(/[?.!]+$/, "").replace(/^(hey )?milo,?\s*/i, "");
  const m = t.match(/^(?:can you\s+)?(?:make|give|build|create|write|quiz)(?: me)? (?:a |an )?(?:practice|mock|sample|fake|real looking) (exam|test|midterm|final)(?: exam)?(?: (?:for|in|on|from) (?:my )?(.+?))?(?: class)?$/i);
  if (!m) return null;
  return { kind: m[1].toLowerCase(), course: (m[2] || "").trim() };
}

// ---------- Milo's gradebook (when D2L doesn't post grades) ----------
const LETTER_PCT: Record<string, number> = { "A+": 98, A: 95, "A-": 91, "B+": 88, B: 85, "B-": 81, "C+": 78, C: 75, "C-": 71, "D+": 68, D: 65, "D-": 61, F: 50 };
/** "I got an 85 on the midterm in stats", "I got 18 out of 20 on quiz 3 in econ", "I got a B plus on my essay in English" */
export function parseScore(text: string): { name: string; earned: number; possible: number; course: string } | null {
  const t = letterize(text.trim().replace(/[.!]+$/, "").replace(/^(hey )?milo,?\s*/i, ""));
  const m = t.match(/^(?:i\s+)?(?:just\s+)?(?:got|scored|made|earned|received)\s+(?:an?\s+)?(\d+(?:\.\d+)?|[abcdf][+-]?)(?:\s*(?:%|percent))?(?:\s*(?:\/|out of)\s*(\d+(?:\.\d+)?))?\s+on\s+(?:the\s+|my\s+|a\s+|an\s+)?(.+?)(?:\s+(?:in|for)\s+(?:my\s+)?(.+?))?(?:\s+class)?$/i);
  if (!m) return null;
  const raw = m[1].toUpperCase();
  const letter = /^[ABCDF][+-]?$/.test(raw);
  const earned = letter ? LETTER_PCT[raw] : +m[1];
  const possible = letter ? 100 : m[2] ? +m[2] : 100;
  if (!isFinite(earned) || !possible || earned > possible * 1.5) return null;
  return { name: m[3].trim(), earned, possible, course: (m[4] || "").trim() };
}
/** "read my syllabus", "read my stats syllabus", "this is my syllabus for econ" */
export function parseSyllabus(text: string): { course: string } | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/^(hey )?milo,?\s*/i, "");
  const m = t.match(/^(?:(?:read|scan|check|look at|save|learn|grab)\s+(?:my\s+|the\s+|this\s+)?|this is (?:my\s+|the\s+))(?:(.+?)\s+)?syllabus(?:\s+(?:for|in)\s+(?:my\s+)?(.+?))?(?:\s+class)?$/i);
  if (!m) return null;
  return { course: (m[2] || m[1] || "").trim() };
}
/** "what's my grade in stats", "check what my grade is in stats", "what's my graded stats" (misheard), "how am I doing in econ", "my stats grade" */
export function parseGradeNow(text: string): { course: string } | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/^(hey |ok |okay |no,? )?(milo,?\s*)?/i, "").replace(/[’‘]/g, "'");
  // speech-to-text mishearings of "grade in": "GradenStat", "grade and stats", "great in stats"
  const low = t
    .toLowerCase()
    .replace(/\bgrad(?:e)?n\s*(?=[a-z])/g, "grade in ")
    .replace(/\b(grade|great)\s+(?:and|an|on|n)\s+(?=[a-z])/g, "grade in ")
    .replace(/\bgreat in\b/g, "grade in");
  if (/\b(need|have to get|to get an?|for an? [abcd])\b/.test(low)) return null; // that's the forecaster
  const asking = /\b(what|what's|whats|check|tell|show|how|how's|give|pull up|look up|see|know)\b/.test(low);
  if (!asking) return null;
  const clean = (c: string) => c.replace(/\b(class|course|right now|currently|now|at the moment|so far|this semester|is|at)\b/gi, " ").replace(/\s+/g, " ").trim();
  let m = low.match(/\bgrade(?:s)?\b(?:\s+is)?\s+(?:in|for)\s+(?:my\s+|the\s+)?([a-z][a-z0-9 &'-]*)$/);
  if (!m) m = low.match(/\bgraded\s+(?:in\s+)?([a-z][a-z0-9 &'-]*)$/); // "what's my graded stats" (misheard "grade in")
  if (!m) m = low.match(/\bmy\s+([a-z][a-z0-9 &'-]*?)\s+grade\b/);
  if (!m) m = low.match(/\bhow\s+(?:am i|i'?m)\s+doing\s+in\s+(?:my\s+)?([a-z][a-z0-9 &'-]*)$/);
  if (!m) return null;
  const course = clean(m[1]);
  return course && course.split(" ").length <= 5 ? { course } : null;
}

/** In the few seconds after Milo talks he listens without "Milo". Room chatter caught then ("Mike, we're
 *  gonna go to Lowe's. For what?") shouldn't be treated as a command. */
export function looksLikeBackground(text: string, justWoke = false): boolean {
  if (justWoke) return false; // he just said "Yeah?" after "Hey Milo": what comes next is for him (Nov 30)
  const t = text.trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  const sentences = (t.match(/[.!?](\s|$)/g) ?? []).length;
  const toMilo = /^(?:hey\s+)?(?:milo\b|what|how|why|when|where|who|which|can|could|would|will|is|are|do|does|did|should|open|close|quit|make|help|start|stop|pause|show|tell|give|read|check|remember|set|add|put|find|search|write|explain|solve|go|play|turn|save|keep going|continue|yes|yeah|yep|no|nope|okay|ok|sure|thanks|thank you|i need|i want|i got|my|please|let'?s|switch|undo|cancel|next|back|again|more|done|skip|repeat|louder|slower|faster|both|none|all|first|second|third|last|that|this|the|cool|nice|perfect|great|awesome|got it|sounds good|never ?mind)\b/i.test(t);
  if (toMilo) return false;
  if (/\b(milo|mylo)\b/i.test(t)) return false;
  if (words <= 3) return true; // "Those procedure": a scrap of room talk, not a command
  return (words >= 9 && sentences >= 2) || /^(?:[A-Z][a-z]+),\s/.test(t); // several sentences of chatter, or talking to someone by name ("Mike, ...")
}

/** A line with no "Milo" that he heard only because he was listening anyway: let it go as room talk? Never when
 *  it answers a question he just asked (his "teach it, or do it?", a ding's offer, a yes or no): Dec 6, Jake said
 *  "Teach it, please." right after the question and it was dropped as background, so he had to click. (pure) */
export function ignoreAsBackground(text: string, line: { direct: boolean; pushToTalk: boolean; forced: boolean; heardWake: boolean; goAhead: boolean; pending: boolean; addressed: boolean; answering: boolean; justWoke: boolean }): boolean {
  if (!line.direct || line.pushToTalk || line.forced || line.heardWake || line.goAhead || line.pending || line.addressed || line.answering) return false;
  return looksLikeBackground(text, line.justWoke);
}

// ---------- Google: calendar, email, docs ----------
export type GoogleAsk =
  | { do: "connect" }
  | { do: "calendar"; days: number; range: string }
  | { do: "mail" }
  | { do: "doc"; title: string }
  | { do: "draft"; request: string }
  | { do: "event"; request: string };
/** After "email", these make it a thing, not somebody to write to ("email notifications that keep popping up"). */
export const EMAIL_NOUN = String.raw`(?:address(?:es)?|is|was|notifications?|signatures?|lists?|marketing|accounts?|settings|passwords?|alerts?|apps?|filters?|templates?)`;
export function parseGoogle(text: string): GoogleAsk | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/^(hey |ok |okay )?(milo,?\s*)?/i, "").replace(/[’‘]/g, "'");
  const low = t.toLowerCase();
  // ("connect google docs to notion" is about another app; "sign in to google with my school account" is not)
  const elsewhere = /\bdocs to (?:my )?(?:notion|slack|zoom|discord|teams|canvas|d2l|quizlet|word|chatgpt|claude|figma|canva|outlook|onenote|evernote|dropbox|github)\b/.test(low);
  if (!elsewhere && /^(connect|link|hook up|set up|sign (me )?in to|add) (my )?(google|gmail|google (calendar|drive|docs)|google account)\b/.test(low)) return { do: "connect" };
  if (/^(?:(?:can|could) you |please |i (?:need|have|want) to )?(?:re-?connect(?:ing)?(?: to)?|connect(?:ing)? to|connecting|sign (?:me )?back in(?: to|to)?|log (?:me )?back (?:in to|into|in)) (?:my )?(?:gmail|google(?: (?:account|calendar|drive|docs|slides|sheets))?)(?: account)?(?: please| again)?$/.test(low)) return { do: "connect" };
  // add to calendar (before reading it)
  if (/\b(add|adds|added|put|puts|schedule|stick)\b.+\b(on|to|in|onto) my (google )?calendar\b/.test(low) || /^(schedule|set up) (a |an )?(meeting|study (group|session)|call)\b/.test(low)) return { do: "event", request: t.replace(/^adds\b/i, "add") };
  if (/\b(calendar|schedule|events|meetings)\b/.test(low) && /\b(what'?s|what is|what do i have|anything|check|read|show|tell me|how'?s|look at)\b/.test(low)) {
    const days = /\btoday\b/.test(low) ? 1 : /\btomorrow\b/.test(low) ? 2 : /\bnext week\b/.test(low) ? 14 : 7;
    const range = /\btoday\b/.test(low) ? "today" : /\btomorrow\b/.test(low) ? "through tomorrow" : /\bnext week\b/.test(low) ? "in the next two weeks" : "this week";
    return { do: "calendar", days, range };
  }
  if (/\b(e-?mails?|inbox|gmail)\b/.test(low) && /\b(any|new|unread|check|read|what'?s|do i have|got)\b/.test(low) && !/\b(write|draft|send|email (him|her|them|professor|prof|my))\b/.test(low)) return { do: "mail" };
  const doc = t.match(/^(?:make|create|start|open)(?: me)? (?:a |an )?(?:new )?google doc(?:ument)?(?:\s+(?:called|named|titled|for|about))?\s*(.*)$/i);
  if (doc) return { do: "doc", title: (doc[1] || "Untitled").replace(/^["']|["']$/g, "").trim() || "Untitled" };
  if (/\b(draft|write|compose|send)( up)?( an?| me an?)? (e-?mail|gmail)\b/.test(low) || /^e-?mail (professor|prof|dr|mr|ms|mrs|my|[a-z]+@)/.test(low) || new RegExp(`^e-?mail (?!${EMAIL_NOUN}\\b)[a-z]+ (that|saying) `).test(low)) return { do: "draft", request: t.replace(/^(?:go into|open( up)?|in) my gmail,? and /i, "") };
  return null;
}

// ---------- yes or no ----------
// A yes with one of these in it isn't a yes now. Acting on it can't be undone, asking again costs nothing: a refusal or
// a take-back makes it a "no", a delay or a condition "later". (A time it adds, "yes, tomorrow at 5", is a new time for
// the calendar, and "later" for a waiting job.)
const REFUSED = /\bnot\b|(?<!\bca)n't\b|\bnever(?:mind)?\b|\bnvm\b|\bstop\b|\b(?:nope|nah)\b|\bno(?=$| (?:no|thanks|thank you|sorry|actually|milo|please)\b)/;
const LOOKS = "(?:check|double check|see|look|read|reread|review|proofread|think|go over)";
const DELAYED = new RegExp(
  [
    String.raw`\bcan't\b|\bcannot\b|\bwait\b|\bhold (?:on|off|up)\b|\bhang on\b|\blater\b|\bin (?:an hour|a minute|a bit|a sec(?:ond)?|a while)\b|\b(?:one|a|just a) (?:sec|second|minute|moment)\b`,
    String.raw`\bsoon\b|\bmaybe\b|\bin a (?:little|short|tiny) (?:bit|while)\b(?! (?:more|less)\b)`,
    String.raw`\bgive me some time\b|\b(?:in|give me|i need) a few(?=$| (?:secs?|seconds?|mins?|minutes?|moments?|hours?|days?|please|thanks|milo|i|i'm|and|but|or|ok|okay)\b)`,
    // ("let me check first", "I need to read it over", "show me first": he looks before it is done)
    String.raw`\blet me (?:(?:just|first|quickly|really) )*${LOOKS}\b`,
    String.raw`\b(?:i'?ll|i (?:will|need to|have to|want to|gotta|should)|i'd like to) (?:(?:just|first|quickly) )*${LOOKS}(?=$| (?:it|that|this|them|first|over|about|with|at|on|the (?:draft|e?mail|message|essay|paper))\b)`,
    String.raw`\b(?:show|ask|${LOOKS})(?: [a-z']+){0,3} first(?=$| (?:please|thanks|milo|though|and|but|then|before|i|ok|okay)\b)|\bfirst (?:show|ask|${LOOKS})\b`,
  ].join("|")
);
// ("yes, cancel it" takes it back; "yes, cancel my alarm" says what to do. "instead" is a new wish, "instead of me" isn't)
const ITSELF = String.raw`(?= (?:it|everything|all of it|(?:the|this|that) draft)\b| (?:this|that)(?=$| ${"(?:please|now|and|i|i'm|milo|thanks|actually|sorry|to|for)"}\b)|$| (?:please|now|and|i|i'm|milo|thanks|actually|sorry|for now)\b)`;
const CHANGED = new RegExp(String.raw`(?<!\b(?:the|an?|any|last|first|one|this|that) )\bchange${ITSELF}|\binstead\b(?! of\b)`);
const TAKEN_BACK = new RegExp(
  String.raw`${CHANGED.source}|\b(?:cancel|delete|remove|undo|discard)${ITSELF}|\bforget (?:it|that|about (?:it|that))\b|\bscratch (?:it|that)\b|\bleave it\b|\bchange of (?:plans?|mind)\b|\bchanged my mind\b|\b(?:i'?ll|i will|let me) (?:just )?(?:do|submit|send|add|handle|finish|turn|hand|save) (?:it|that|this)\b|\b(?:do|submit|send|add) (?:it|that|this) myself\b`
);
const CONDITION = /\b(?:if|unless|until|till|when|whenever|after|as (?:long|soon) as)\b|(?<!\b(?:at|this|just) )\bonce\b(?! (?:more|again)\b|$)|(?<!\b(?:as|like) )\bbefore\b/;
/** ("not yet" is a refusal word too) */
const ALSO_HELD = /\bfirst\b|\bafter\b|\bbefore\b|\bto \w+ (?:too|also|as well)\b|\band (?:cc|also|tell|add (?!(?:it|that|this)\b))\b/;
/** Words with a "not", an "if" or a "when" in them that take nothing away: "sure, I don't see why not", "yes, I don't
 *  mind", "yes, don't stop", "yes, you don't need to ask", "yes, I can't wait", "yes, if you can", "sure, when you're ready". */
const THATS_ALL = String.raw`(?=$| (?:please|thanks|thank you|milo|now|and|just|yes|yeah|go ahead|do it|add it|submit it|send it)\b)`;
const HARMLESS = new RegExp(
  [
    String.raw`\bif you(?:'d| would)? (?:can|want(?: to)?|like(?: to)?|don't mind)${THATS_ALL}`,
    String.raw`\bif (?:that's|that is|it's|it is) (?:ok|okay|alright|all right|fine)(?: with you)?${THATS_ALL}`,
    String.raw`\b(?:when|whenever) you(?:'re| are) ready${THATS_ALL}|\b(?:when|whenever|as soon as) you (?:can|(?:get|have) (?:a|the) chance)${THATS_ALL}|\bas soon as possible\b`,
    String.raw`\b(?:let me know|tell me) (?:when|once|as soon as) (?:it's|it is|that's|that is|you're|you are|you've|you have) (?:all )?(?:done|finished|sent|submitted)(?: (?:it|that|with (?:it|that)))?${THATS_ALL}`,
    String.raw`\bonce and for all\b|\bno changes?\b(?: needed\b)?|\bnothing to change\b|\bbefore i forget\b(?! to\b)`,
    String.raw`\b(?:(?:do not|don't|can't|cannot) see )?why not\b`,
    String.raw`\bwhy don't (?:you|we)\b`,
    String.raw`\b(?:do not|don't) (?:stop|matter|wait|forget|hesitate)\b|\bdoesn't matter\b|\b(?:can't|won't|couldn't) hurt\b`,
    String.raw`\b(?:do not|don't|wouldn't) (?:mind|worry|care)\b(?! about (?!(?:it|that)\b)| for\b)`,
    String.raw`\b(?:do not|don't) (?:(?:need|have) to )?ask(?: me)?(?: again| anymore| twice| (?:every|each|next) time)?\b(?! (?!milo\b|please\b)\w)`,
    String.raw`\bi (?:can't|cannot) wait\b`,
    String.raw`(?:\bnot|n't) (?:a|an) (?:big )?(?:problem|issue|deal|bother|bad idea)\b`,
  ].join("|"),
  "g"
);
const sansHarmless = (t: string) => t.replace(HARMLESS, " ").replace(/\s+/g, " ").trim();
/** The line's words as a yes or no is read: small letters, no name in front, "dont" written "don't". */
const spokenWords = (text: string, other = /[^a-z' ]+/g) =>
  text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(other, " ")
    .replace(/\b(ca|wo|do|does|did|is|are|was|were|would|could|should|have|has)nt\b/g, "$1n't")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(hey |hi |ok |okay )?(milo|mylo|my low)\b\s*(?=\S)/, "");
const YES_WORDS = /^(yes|yeah|yea|yep|yup|ya|sure|do it|go ahead|go for it|send it|add it|save it|ok|okay|sounds good|perfect|please|correct|that'?s right|confirm|absolutely|definitely|of course)\b/;
/** The words that say yes to a waiting job. */
export const JOB_YES = /^(yes|yeah|yep|sure|go ahead|do it|ok(ay)?|submit( it)?|turn (it|this) in|hand it in|send it|approved?)\b/;
/** "No problem, go ahead": a yes that starts with a "no". Only when the whole line is the go-ahead: any other word
 *  after it ("submit it tomorrow", "go ahead and cancel it") makes it no yes. */
const GO = String.raw`(?:yes|yeah|yep|sure|(?:go ahead|go for it|do it|add it|save it|put it in|submit it)(?: (?:with (?:it|that)|(?:to|in|on) (?:my|the) calendar|my calendar|for me))?)`;
const NO_PROBLEM_GO = new RegExp(String.raw`^no (?:problem|worries)(?: at all)?(?: (?:please|just|you can))* ${GO}(?: (?:and )?(?:just )?${GO})*(?: (?:please|thanks|thank you|now|right now|milo|i))*$`);
const CALLS_HIM = /^ok(?:ay)? (?:milo|mylo|my low)$/; // ("okay Milo" says his name, "yes Milo" is a yes)
/** Somebody else's calendar: "Sam's", "my mom's", "his" (never "my", "the" or "today's"). */
const THEIR_CALENDAR = /\b(?:(?!(?:it|that|what|here|there|let|today|tomorrow|week|month)'s\b)[a-z]{1,30}'s|[a-z]{1,30}s'|his|her|their) (?:[a-z]{1,20} )?calendar\b/;

// ---- a waiting job: when he said to do it, if that isn't now ----
const NUMBER = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty)";
const CLOCK = String.raw`(?:(?:at|by|around) (?:about )?(?:\d{1,2}(?::\d\d)?(?![\d:])|${NUMBER})\b(?! (?:percent|pages?|points?|words?)\b)|\b\d{1,2}(?::\d\d)? ?(?:[ap] ?m|o'clock)\b|\b${NUMBER} (?:[ap] ?m|o'clock)\b|(?:at )?(?:noon|midnight)\b)`;
const DAY = String.raw`(?:(?:(?:on|by|this|next) )?(?:mon|tues|wednes|thurs|fri|satur|sun)days?|tomorrow|tonight|next (?:week|month|weekend|year|semester|time)|(?:this|the) weekend|(?:this|in the|tomorrow|the next) (?:afternoon|evening|night|morning)(?<!this morning))\b(?!')`;
const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
const NTH = String.raw`(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|[a-z]{2,10}(?:th|first|second|third))`;
const MONTH_DAY = String.raw`(?:on )?${MONTH} (?:the )?(?:\d{1,2}|${NTH}|(?!one\b)${NUMBER})\b|(?:on )?(?:the )?${NTH} of ${MONTH}\b|\bon the \d{1,2}(?:st|nd|rd|th)\b(?! (?:page|question|problem|part|one)\b)`;
const AWAY = String.raw`in (?:an?|half an|a few|a couple(?: of)?|\d{1,3}|${NUMBER}) (?:seconds?|minutes?|mins?|hours?|days?|weeks?|months?)\b|in (?:\d{1,3}|${NUMBER})$`;
const ANY_WHEN = `(?:${CLOCK}|${DAY}|${MONTH_DAY}|${AWAY})`;
const WHEN = new RegExp(String.raw`\b${ANY_WHEN}|\b(?:another|some other) (?:time|day)\b|\bsometime\b`);
/** "due tomorrow", "the essay for Friday": the day names the work. Not "add it for tomorrow", "schedule it for Friday". */
const NAMES_WORK = new RegExp(String.raw`(?:\bdue|(?<!\b(?:it|that|this|them|schedule|scheduled|set|save|book|plan) )\bfor)(?: (?:on|at|by))?(?: ${ANY_WHEN}){1,3}`, "g");
/** Did he say to do it at a time that isn't now? `yes` = the words the line starts with. (pure) */
const notNow = (text: string, yes: RegExp) => WHEN.test(sansHarmless(spokenWords(text, /[^a-z0-9:' ]+/g)).replace(yes, "").replace(NAMES_WORK, " "));

/** The one yes-or-no rule, for the calendar and for a waiting job: a yes word in front, and nothing after it that
 *  refuses or takes it back ("no"), or puts it off or hangs it on something ("later"). `yes` = the words that say yes to
 *  this question. (pure) */
export function yesOrNo(text: string, yes = YES_WORDS): "yes" | "no" | "later" | null {
  const t = spokenWords(text);
  const job = yes === JOB_YES;
  if (CALLS_HIM.test(t)) return null;
  if (!yes.test(t) && !NO_PROBLEM_GO.test(sansHarmless(t))) return /^(no|nope|nah|don'?t|do not|cancel|never ?mind|nvm|not yet|not now|wait|stop|hold on|(absolutely|definitely|of course) not)\b/.test(t) ? "no" : null;
  if (!job && THEIR_CALENDAR.test(t)) return null;
  const rest = sansHarmless(t);
  if (REFUSED.test(rest)) return "no";
  // ("yes, change it to 8" and "yes, Friday instead" give the calendar a new time: newTime asks with it)
  if (TAKEN_BACK.test(rest)) return !job && notNow(text, yes) && !TAKEN_BACK.test(rest.replace(CHANGED, " ")) ? "later" : "no";
  return DELAYED.test(rest) || CONDITION.test(rest) || (job && notNow(text, yes)) ? "later" : "yes";
}

/** A spoken answer to Milo's own yes/no question (Alexa-style follow-up). "yes but make it 4" is NOT a plain yes. */
export function parseAnswer(text: string): "yes" | "no" | null {
  const t = spokenWords(text);
  if (!t || t.split(" ").length > 6) return null;
  const rest = sansHarmless(t);
  if (/\b(but|change|instead|actually|except|make it|move it)\b/.test(rest)) return null;
  const a = yesOrNo(t);
  return a === "later" || (a === "yes" && ALSO_HELD.test(rest)) ? null : a;
}

// ("one" only as a time: "at one", "one thirty")
const A_TIME = String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december|morning|afternoon|evening|night|week|weekend|today|tomorrow|tonight|noon|midnight|day|date|time|\d{1,4}(?::\d\d)?(?:[ap]m?|st|nd|rd|th)?|(?:at|by|around|about) one|one (?:thirty|fifteen|forty|[ap]m|o'clock)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve`;
const TIME_TALK = String.raw`${A_TIME}|for|at|on|in|by|around|about|how|the|this|next|to|of|or|and|but|a|an|it|it's|that|that's|is|let's|do|add|put|make|change|move|works|good|better|fine|please|instead|actually|maybe|different|another|other|earlier|sooner|later|before|after|half|quarter|past|o'clock|[ap]m|fifteen|twenty|thirty|forty|fifty|hours?|minutes?`;
const ALL_TIME = new RegExp(`^(?:(?:${TIME_TALK})(?: |$))+$`);
const HAS_TIME = new RegExp(String.raw`\b(?:${A_TIME})(?: |$)`);
/** Is the whole line a yes, plus at most a day, a time, or words that only add to the yes ("ok tonight at 8", "yeah, why
 *  not")? stripFiller takes that "ok" or "yeah" for a filler: such a line is kept whole while a calendar question
 *  waits. (pure) */
export function yesAndTime(text: string): boolean {
  const t = text.toLowerCase().replace(/[\u2019\u2018]/g, "'").replace(/\b([ap])\.\s?m\b\.?/g, "$1m").replace(/[.,!?]+/g, " ").replace(/\b(do|does|ca|wo|is)nt\b/g, "$1n't").replace(/\s+/g, " ").trim();
  const said = /^(?:(?:hey )?milo )?(?:ok|okay|yeah)(?: (.*))?$/.exec(t);
  if (!said) return false;
  const rest = sansHarmless(said[1] ?? "");
  return (HAS_TIME.test(rest) && ALL_TIME.test(rest)) || /^(?:(?:i|you|that|it|that's|it's|is|do|works|good|fine|please|add)(?: |$))*$/.test(rest);
}

/** "What's on my calendar this week, and any new emails?" = two questions. Only read-only asks are split
 *  (calendar + mail), so nothing that changes anything ever runs twice or by accident. */
export function parseGoogleMulti(text: string): GoogleAsk[] | null {
  const parts = text.split(/,?\s+\b(?:and also|and|also|plus)\b\s+|[,;]\s+(?=(?:is|are|do|any|what|check|how)\b)/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const asks: GoogleAsk[] = [];
  for (const p of parts) {
    const a = parseGoogle(p);
    if (a && (a.do === "calendar" || a.do === "mail") && !asks.some((x) => x.do === a.do)) asks.push(a);
  }
  return asks.length >= 2 ? asks : null;
}

/** "Milo, remember my favorite study spot is the library common area" -> the fact to keep. */
export function parseRemember(text: string): string | null {
  const t = text.trim().replace(/[.!]+$/, "").replace(/^(hey |ok |okay )?(milo|mylo),?\s*/i, "");
  const m = t.match(/^(?:please\s+)?(?:remember|don'?t forget|keep in mind|note|save)\s+(?:that\s+)?(.{4,})$/i);
  if (!m) return null;
  const f = m[1].trim();
  if (/^(this|that|it|to )\b/i.test(f) && f.split(" ").length < 4) return null; // "remember this" alone = not a fact
  if (/^to\s/i.test(f)) return null; // "remember to call mom" is a reminder, not a fact
  // "my X is Y" -> "Their X is Y", so it reads right in Milo's notes about the student
  return f.replace(/\bmy\b/gi, "their").replace(/\bI am\b|\bI'm\b/gi, "they're").replace(/\bI\b/g, "they").replace(/^./, (c) => c.toUpperCase());
}

/** A spoken email address: "mike dot armstrong at e a dash products dot com" -> mike.armstrong@ea-products.com */
export function spokenEmail(text: string): string | null {
  const direct = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
  if (direct) return direct[0].toLowerCase().replace(/\.$/, "");
  let t = ` ${text.toLowerCase().replace(/[,!?]/g, " ")} `;
  const at = t.lastIndexOf(" at ");
  if (at < 0 || !/\b(dot|\.)\s*(com|edu|org|net|io|co|gov|us)\b/.test(t.slice(at))) return null;
  let user = t.slice(0, at).replace(/.*\b(is|it's|its|address|email|e-mail|to)\b/, " ");
  let host = t.slice(at + 4);
  const clean = (s: string) =>
    s
      .replace(/\s+dot\s+|\s*\.\s*/g, ".")
      .replace(/\s+(dash|hyphen)\s+/g, "-")
      .replace(/\s+underscore\s+/g, "_")
      .replace(/\b([a-z])\s(?=[a-z]\b)/g, "$1") // "e a" -> "ea"
      .replace(/\s+/g, "");
  user = clean(user.trim());
  host = clean(host.trim()).replace(/\.$/, "");
  return user && /^[\w.+-]+$/.test(user) && /^[\w-]+(\.[\w-]+)+$/.test(host) ? `${user}@${host}` : null;
}

// ---- The first-minute offer: "Want to start on X? Together, or I can do it myself." ------------------
/** Pick the assignment to offer first: soonest due, urgent first, skipping things already past due. (pure) */
export function firstOffer<T extends { title: string; due_iso?: string; urgent?: boolean }>(items: T[], now = Date.now()): T | null {
  const t = (x: T) => (x.due_iso ? Date.parse(x.due_iso) : NaN);
  const live = items.filter((x) => x.title && !(t(x) < now - 6 * 3600e3)); // a few hours late still counts
  if (!live.length) return null;
  return [...live].sort((a, b) => (Number(!!b.urgent) - Number(!!a.urgent)) || ((isNaN(t(a)) ? Infinity : t(a)) - (isNaN(t(b)) ? Infinity : t(b))))[0];
}
/** Their answer to the offer. "together" = work through it with Milo; "do" = Milo does it himself. (pure) */
export function parseOfferAnswer(raw: string): "together" | "do" | "do_submit" | "teach" | "no" | null {
  const t = stripFiller(raw).toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim(); // keep "for me" / "just": they matter here
  // "do it and turn it in": he does it AND submits, no second yes needed (they just gave it)
  if (/\b(submit|turn (it|this|that) in|hand (it|this) in|turn in)\b/.test(t) && !/\b(don'?t|do not|not|never|without)\b.{0,20}\b(submit|turn|hand)/.test(t)) return "do_submit";
  if (/\b(teach (me|it)|explain (it|this|that)|learn (it|this)|show me how|walk me through the (material|concepts?)|i don'?t (get|understand) (it|this))\b/.test(t)) return "teach";
  if (/^(no|nope|nah|not (now|yet|right now|today)|later|maybe later|never ?mind|i'?m good|no thanks?|not now thanks?)\b/.test(t)) return "no";
  if (/\b(don'?t|didn'?t|do not|never|no need to|not)( (want|need) (you )?to)?( you)?( (just|really|actually))? (do|finish|complete)\b/.test(t)) return null; // "don't do it for me" is not a yes
  if (/\b(do it (for me|yourself|all|by yourself)|you do it|do the (whole|entire) (thing|assignment)|just do it|you (can )?(do|handle|take care of) it|do it (all )?(on your own|alone)|(by|for) yourself|do (it|this|that) for me|^(just )?do it (but|without)\b|finish it for me|complete it (for me)?|i'?m (slammed|swamped|out of time))\b/.test(t)) return "do";
  if (/^(yes|yeah|yep|yup|sure|ok(ay)?|let'?s (do it|go|start)|together|help me|work through it|with me|go( ahead)?|start|sounds good|please|do it with me)\b/.test(t)) return "together";
  return null;
}
