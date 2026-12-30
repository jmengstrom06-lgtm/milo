/** Pure (no Electron): safe to unit test. */
// The safety net: a button that commits something real always waits for the student's yes,
// even if the AI forgot to ask. On personal sites (calendar, mail, chat) "Save"/"Add"/"Create" commit too.
const COMMIT_ANYWHERE = /^\W*(submit|send|post|publish|pay|buy|purchase|place (the |my |an? )?order|check ?out|delete|turn (it )?in|unenroll|drop (the )?class)\b/i;
const COMMIT_PERSONAL = /^\W*(save|send|create|add|schedule|book|reserve|confirm|invite|reply|share|done)\b/i;
const PERSONAL_SITE = /calendar\.google\.com|mail\.google\.com|outlook\.(live|office|office365)\.com|messages\.google\.com|web\.whatsapp\.com|discord\.com|app\.slack\.com|instagram\.com|groupme\.com|linkedin\.com\/messaging/i;
export function needsYes(label: string, url: string): string | null {
  const l = (label ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!l) return null;
  const m = l.match(COMMIT_ANYWHERE) ?? (PERSONAL_SITE.test(url) ? l.match(COMMIT_PERSONAL) : null);
  return m ? m[1].toLowerCase() : null;
}

/** They asked for a chatbot to be told something ("open ChatGPT and have it make me an image"): sending that message there IS
 *  the request, so it needs no second yes. Only that site, only its Send. */
const BOTS: [RegExp, RegExp][] = [
  [/^https:\/\/(?:www\.)?(?:chatgpt\.com|chat\.openai\.com)\//i, /\bchat ?gpt\b/i],
  [/^https:\/\/claude\.ai\//i, /\bclaude\b/i],
  [/^https:\/\/gemini\.google\.com\//i, /\bgemini\b/i],
  [/^https:\/\/(?:www\.)?perplexity\.ai\//i, /\bperplexity\b/i],
];
export const chatbotSend = (label: string, url: string, task: string): boolean => /^\W*send(?: (?:message|prompt))?\W*$/i.test((label ?? "").trim()) && BOTS.some(([site, name]) => site.test(url ?? "") && name.test(task ?? ""));

// Graded work is the student's to turn in. Milo can help them do it, fill it in and check it, but the button
// that hands it to the professor is theirs, every time, even if they say "and turn it in". Kept here, in code, for every way
// he has of pressing things: in Chrome, on the screen, from memory, with Enter, and as a step of a job (pressGuard.ts).
const LMS_SITE = /brightspace\.com|\bd2l\.|\/d2l\/|instructure\.com|canvas\.|blackboard\.com|\/webapps\/|\/ultra\/|moodle|\/mod\/(?:quiz|assign|forum)\/|schoology\.com|gradescope\.com|mylab|pearson(?:cmg|ed)?\.com|mheducation\.com|webassign\.net|wileyplus|cengage\.com|aplia|mastering|achieve\.macmillan|macmillanlearning\.com|aleks\.com|zybooks\.com|turnitin\.com|classroom\.google\.com|edfinity\.com|labster\.com|packback\.co|perusall\.com|tophat\.com|quizlet\.com\/[^?#]*\/test|forms\.gle\/|docs\.google\.com\/forms\/|forms\.(?:office|microsoft|cloud\.microsoft)(?:\.com)?\/|myopenmath\.com|lumenlearning\.com|simnetonline\.com|vhlcentral\.com|codio\.com|codehs\.com|edstem\.org|piazza\.com|hawkeslearning\.com|saplinglearning\.com|knewton\.com|mathxl\.com|connectmath\.com|wwnorton\.com|iclicker\.com|yellowdig\.com|kritik\.io|voicethread\.com/i;
/** A page that says itself that it is school work, wherever it is. */
const WORK = "(?:home ?work|quiz(?:zes)?|(?<!\\b(?:eye|dental|medical|physical|health|breast) )exam(?!\\s+(?:room|table|appointment))|mid-?term|problem set|work ?sheet|lab report|course ?work|class ?work|discussion board)";
const WORK_PAGE = new RegExp(`\\b${WORK}\\b|\\bassignment\\s*#?\\d|\\b(?:class|course|graded|online) assignment\\b`, "i");
const clean = (s: string) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
const HOW_TO = /^\W*(?:how|when|where|what|why|view|see|about|do(?:n.t| not)|not|un|cancel|no\b|past|previous|my (?:submissions?|attempts?)|submission (?:history|details|comments|types?)|submitted|back)/i;
/** The words on a button that hands something in, on a school site. */
const TURN_IN_BUTTON = /\b(?:re-?)?submit\b|\bturn(?:ed)? (?:it |this |them )?in\b|\bhand (?:it |this |them )?in\b|\bmark (?:as )?done\b|\baccept (?:the |this )?submission\b|\bconfirm (?:the |this |my )?submission\b|\b(?:finish|end|complete)(?: (?:the |this |my |your ))?(?: ?(?:attempt|quiz|test|exam|assignment|assessment|homework))\b|^\W*(?:finish(?: (?:&|and) .*)?|i(?:'|’)?m (?:done|finished))\W*$|\bupload (?:and|&) (?:review|submit)\b|\bsend (?:to|for) (?:grading|your (?:teacher|instructor|professor)|my (?:teacher|instructor|professor))\b/i;
/** Posting in a class discussion. Not what only opens the writing box ("Reply to thread", "Start a new thread"). */
const POST_BUTTON = /^\W*(?:post(?: (?:it|now|reply|response|comment|message|to (?:the )?(?:forum|discussion|topic|thread)|my (?:reply|post|response)))?|reply|publish|send reply|add (?:reply|comment))\W*$/i;
/** Named for school work by itself, on any page: "Submit homework", "Turn in assignment". */
const SAYS_ITSELF = new RegExp(`\\b(?:submit|turn in|hand in|finish|send)\\b.{0,24}\\b(?:${WORK}|assignment|attempt|answers|for grad(?:e|ing))\\b`, "i");
const TURN_IN_TEXT = /\b(submit(ting)?|turn(ing)? (it |this |that |them )?in|hand(ing)? (it )?in|finish (the )?(attempt|quiz|test|exam)|upload(ing)? (it |the \w+ )?to (the )?(dropbox|assignment))\b/i;
const POST_TEXT = /\b(?:click|press|hit|tap|use)\b.{0,20}\b(?:post|reply|publish)\b|^\W*(?:post|publish)\b/i;
const SCHOOL_WORK = /\b(d2l|brightspace|canvas|blackboard|moodle|dropbox|assignment|homework|problem set|quiz|exam|midterm|final|test|worksheet|lab report|essay|paper|discussion|graded|module|chapter \d|mylab|webassign|gradescope|aleks|zybooks|turnitin|mcgraw[- ]hill|cengage|mindtap|pearson|google forms?|microsoft forms?)\b/i;
const CLASS_TALK = /\b(?:d2l|brightspace|canvas|blackboard|moodle|discussion (?:board|post|topic)|class discussion|classmates?)\b/i;

/** Is this page a school's, or school work by its own name? (pure) */
export const schoolPage = (url: string, title = ""): boolean => LMS_SITE.test(url ?? "") || WORK_PAGE.test(clean(title));
/** Is this button the one that turns in graded work? (pure) */
export function turnsInGradedWork(label: string, url: string, title = ""): boolean {
  const l = clean(label);
  if (!l || HOW_TO.test(l)) return false;
  if (SAYS_ITSELF.test(l)) return true;
  if (!schoolPage(url, title)) return false;
  // (Moodle hands a file in with "Save changes")
  if (/\/mod\/assign\/.*action=editsubmission/i.test(url ?? "") && /^\W*save changes\W*$/i.test(l)) return true;
  if (/turnitin\.com/i.test(url ?? "") && /^\W*(?:confirm|upload)\W*$/i.test(l)) return true;
  return TURN_IN_BUTTON.test(l) || (LMS_SITE.test(url ?? "") && POST_BUTTON.test(l));
}
/** "Check answer", "Grade it now": on a school site it can use up one of their tries. Asked first. (pure) */
const TRY = /^\W*(?:(?:final )?check(?: (?:my |the |your )?(?:answers?|work|it|this))?|grade (?:the |this |my )?(?:assignment|homework|quiz)|grade (?:it|this|me)(?: now)?|grade(?: my)? answers?|save answers?|try (?:it|again|another)|verify(?: answer)?|(?:start|begin|retake|new|re-?attempt)\b.{0,20}\b(?:attempt|quiz|test|exam|assignment))\W*$/i;
export const usesATry = (label: string, url: string, title = ""): boolean => schoolPage(url, title) && TRY.test(clean(label));
export const TRY_LINE = (label: string): string => `It's all filled in. "${clean(label).slice(0, 30)}" may use up one of your tries. Want me to press it?`;

/** They said yes to that. (A yes to sending or submitting something else is not one.) */
export const TRY_OK = /student said yes|approved using a try/i;

export type Focus = { tag?: string; type?: string; role?: string; editable?: boolean; label?: string; placeholder?: string; value?: string };
/** The words on a button, however the page writes them down: an <input type=submit> has them as its value. (pure) */
export const wordsOn = (e: Focus): string[] => [e.label ?? "", ...(e.tag === "input" && /^(?:submit|button|image|reset)$/i.test(e.type ?? "") ? [e.value ?? ""] : [])].filter((x) => x.trim());
/** Could this key hand something in on this page? Enter in a box of a form does, and so do Enter and Space on a button. Where
 *  nobody can say what the key would land on, it could. (pure) */
export function keyTurnsIn(keys: string, url: string, title: string, on: Focus | null): boolean {
  const parts = (keys ?? "").toLowerCase().split("+").map((k) => k.trim()), key = parts.at(-1) || "enter", plain = parts.length === 1;
  if (!/^(?:enter|return|space|spacebar)$/.test(key) || !schoolPage(url, title)) return false;
  const field = !!on && (on.editable || on.tag === "textarea" || on.role === "textbox");
  if (/^space/.test(key)) return !(field || on?.tag === "input" && !/^(?:submit|button|image|reset)$/i.test(on.type ?? "") || on?.tag === "select" || /^(?:checkbox|radio|option|combobox|listbox|tab|switch|menuitem)$/.test(on?.role ?? "")) && (!on || wordsOn(on).some((w) => turnsInGradedWork(w, url, title) || usesATry(w, url, title)));
  if (!on) return true;
  if (plain && ((field && on.tag !== "input") || on.tag === "select" || /^(?:option|combobox|listbox|menuitem|tab)$/.test(on.role ?? ""))) return false; // (a new line, or a choice in a list)
  if (plain && on.tag === "a") return wordsOn(on).some((w) => turnsInGradedWork(w, url, title));
  return !(plain && on.tag === "input" && (on.type === "search" || /\b(?:search|find)\b/i.test(`${on.label ?? ""} ${on.placeholder ?? ""}`)));
}
/** Is this step of a job "turn in the graded work"? (pure) */
export function turnInStep(step: string, goal: string): boolean {
  const all = `${step} ${goal}`;
  return (TURN_IN_TEXT.test(step) && (SCHOOL_WORK.test(all) || LMS_SITE.test(all))) || (POST_TEXT.test(step) && (CLASS_TALK.test(all) || LMS_SITE.test(all)));
}
export const TURN_IN_LINE = "It's all filled in and ready. Look it over and turn it in yourself: that press is always yours, so I never do it.";
