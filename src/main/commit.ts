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

// Graded work is the student's to turn in. Milo can help them do it, fill it in and check it, but the button
// that hands it to the professor is theirs, every time, even if they say "and turn it in".
const LMS_SITE = /brightspace\.com|\/d2l\/|instructure\.com|canvas\.|blackboard\.com|\/ultra\/|moodle|schoology\.com|gradescope\.com|mylab|pearson\.com|mheducation\.com|connect\.mheducation|webassign\.net|wileyplus|cengage\.com|aplia|mastering|achieve\.macmillan/i;
const TURN_IN_BUTTON = /^\W*(submit|turn (it )?in|hand in|finish attempt|submit (quiz|attempt|assignment|answers?|all|test|exam)|save (all )?and submit|finish (quiz|test|exam)|end (quiz|test|exam))\b/i;
const TURN_IN_TEXT = /\b(submit(ting)?|turn(ing)? (it |this |that |them )?in|hand(ing)? (it )?in|finish (the )?(attempt|quiz|test|exam)|upload(ing)? (it |the \w+ )?to (the )?(dropbox|assignment))\b/i;
const SCHOOL_WORK = /\b(d2l|brightspace|canvas|blackboard|moodle|dropbox|assignment|homework|problem set|quiz|exam|midterm|final|test|worksheet|lab report|essay|paper|discussion|graded|module|chapter \d|mylab|webassign|gradescope)\b/i;

/** Is this button the one that turns in graded work (on a school site)? (pure) */
export function turnsInGradedWork(label: string, url: string): boolean {
  const l = (label ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return !!l && LMS_SITE.test(url ?? "") && TURN_IN_BUTTON.test(l);
}
/** Is this step of a job "turn in the graded work"? (pure) */
export function turnInStep(step: string, goal: string): boolean {
  return TURN_IN_TEXT.test(step) && (SCHOOL_WORK.test(`${step} ${goal}`) || LMS_SITE.test(`${step} ${goal}`));
}
export const TURN_IN_LINE = "It's all filled in and open for you. Look it over and turn it in yourself: I don't submit graded work, so it's always your call.";

// Email: Milo writes it, the student presses Send. No yes unlocks that button on a mail site.
/** The mail sites, by host and path (any /owa is Outlook on a school's or company's own server; .mcas.ms is a
 *  school's proxy in front of it; Outlook's calendar is not mail). */
const MAIL_SITE = /^https?:\/\/(?:mail\.google\.com|(?:outlook\.(?:live|office|office365)\.com|outlook\.cloud\.microsoft)(?:\.mcas\.ms)?(?!\/calendar)|(?:[\w-]+\.)*mail\.yahoo\.com|mail\.(?:aol|protonmail)\.com|mail\.proton\.me|(?:(?:www|beta)\.)?icloud\.com\/mail|(?:www\.)?outlook\.com(?:\.mcas\.ms)?\/mail|[\w.-]+(?::\d+)?\/owa)(?![\w.-])/i;
// (a browser's title when its address can't be read: it ENDS in the mail site's name, or, on a school's own Gmail, in
// "jake@tcu.edu - Texas Christian University Mail")
const MAIL_TITLE = /(?:[-|\u2013\u2014]\s*(?:gmail|outlook|yahoo mail|icloud mail|aol mail|proton ?mail)|\S+@\S+\s+[-\u2013\u2014]\s+.{1,60}\bmail)$/i;
const BROWSER_NAMES = String.raw`google chrome(?: (?:beta|dev|canary))?|chromium|mozilla firefox|firefox(?: developer edition)?|microsoft edge|safari(?: technology preview)?|brave(?: browser)?|arc|opera|vivaldi|dia|zen(?: browser)?|orion|duckduckgo|comet|chatgpt atlas`;
const BROWSER_TAIL = new RegExp(String.raw`\s[-\u2013\u2014]\s(?:${BROWSER_NAMES})(?:\s[-\u2013\u2014]\s.*)?$`, "i");
const BROWSER = new RegExp(`^(?:${BROWSER_NAMES})$`, "i");
/** Milo's helper cuts a window title here: a cut title has lost its end, so it says nothing about the site. */
const TITLE_CUT = 120;
// (anything that starts with "Send", and "Schedule send"; never "Send feedback" or what only opens options)
const SEND_BUTTON = /^(?:send\b(?!(?: more)? (?:feedback|options)\b)|schedule send\b)/i;
export const MAIL_SEND_LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
/** With the mouse and keyboard he never works inside the student's email. */
export const HANDS_OFF_LINE = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
/** Thrown instead of a click, typing or a key when mail is what it would land in. */
export class HandsOff extends Error {
  constructor() {
    super(HANDS_OFF_LINE);
  }
}

/** At Send, when this task wrote nothing: sending is theirs, with no claim that Milo wrote it. */
export const SEND_PLAIN_LINE = "I leave sending to you, so look it over and press Send when you're happy with it.";

/** The subject or the message of an email (never the search box or the To box). (pure) */
export const isMessageBox = (label: string) => /\b(subject|message|body|reply)\b/i.test(label ?? "") && !/\bsearch\b/i.test(label ?? "");
/** A compose link that already holds the text. (pure) */
export const holdsDraft = (url: string) => isMailSite(url) && /[?&](?:su|subject|body)=[^&#]/i.test(url);
export const isMailSite = (url: string) => MAIL_SITE.test(url ?? "");
/** Is this a button that sends an email, on a mail site? (pure) */
export function sendsEmail(label: string, url: string): boolean {
  // (an icon or another sign before the word, and a shortcut or an arrow after it, are not part of it)
  const l = (label ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+/u, "").replace(/\s*\([^()]*\)\s*$/, "").replace(/[^\p{L}\p{N}]+$/u, "");
  return isMailSite(url) && (SEND_BUTTON.test(l) || /(?:&|\band)\s*send$/i.test(l));
}
/** Cmd / Ctrl / Super / Meta + Enter, or Alt / Option + S: sends from anywhere in a compose. (pure) */
export function keyHasSendMod(keys: string): boolean {
  const k = keys.toLowerCase().split(/[\s+-]+/);
  const has = (re: RegExp) => k.some((p) => re.test(p));
  return (has(/enter|return/) && has(/cmd|command|meta|super|ctrl|control|\u2318/)) || (has(/^s$/) && has(/^(alt|option|opt|\u2325)$/));
}
/** A key that could press the focused button. (pure) */
export const keyPresses = (keys: string) => keys === " " || /enter|return|(?<!back)space/i.test(keys);
/** Would this key press send an email? `focused` = the label of what has the keyboard, "" = unknown. (pure) */
export function keySendsEmail(keys: string, focused: string, url: string): boolean {
  if (!isMailSite(url)) return false;
  return keyHasSendMod(keys) || (keyPresses(keys) && (!focused || sendsEmail(focused, url)));
}
/** A question that asks permission to send ("Send it?", "Want this sent?"), never one that needs a fact
 *  ("Who should I send it to?"). (pure) */
export const asksMayISend = (q: string) =>
  (q ?? "")
    .split(/(?<=[.!?])\s+/)
    .some((s) => s.trim().endsWith("?") && /\b(?:send|sent)\b(?! feedback)/i.test(s) && !/\b(?:who|whom|what|which|where|when|how|why)\b.*\b(?:send|sent)\b/i.test(s));
/** Does this sentence say that an email went out just now ("I sent it", "Email sent!", "It's on its way")? Not one that
 *  tells when or by whom an older one was sent. (pure) */
const OLDER = String.raw`(?! (?:it |them |this |that |you )?(?:by|from|on|at|yesterday|last|earlier|this (?:morning|week)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d)| (?:folder|mail|items|box|messages|e-?mails)\b| to (?:you|me)\b)`;
const CLAIMS_SENT = [
  /\bI(?:['\u2019]ve| have)?(?: (?:just|already|now|successfully|went ahead and|wrote and))* (?:sent|e-?mailed|replied|responded|forwarded)\b/i,
  new RegExp(String.raw`(?:^|[.!?,;:]|\b(?:and|then)\b)[^\p{L}\p{N}]*(?:sent\b|sending (?:it|this|the|your|now)\b)${OLDER}`, "iu"),
  new RegExp(String.raw`(?:^|[.!?])[^\p{L}\p{N}]*(?:(?:all )?(?:done|set|ok|okay)[^\p{L}\p{N}]+)?(?:e-?mailed|replied|responded|forwarded)\b${OLDER}`, "iu"),
  new RegExp(String.raw`\b(?:e-?mails?|messages?|reply|response|note|it)(?:['\u2019]s)?(?: (?:is|was|were|has|have|been|got|now|just|already|successfully|all))* (?:sent|delivered|forwarded)\b${OLDER}`, "i"),
  /\b(?:it|e-?mail|message|reply)(?:['\u2019]s| is| went)(?: now)? (?:on its way|out)\b/i,
];
export const claimsSent = (words: string) => CLAIMS_SENT.some((re) => re.test(words ?? ""));

// Mail in its own window: a mail site installed as an app, or a desktop mail app (the app's whole name).
const MAIL_WEB_APP = /^(?:gmail|outlook|(?:yahoo|icloud|aol|proton) mail)(?: \(pwa\))?$/i;
const MAIL_APP = /^(?:(?:[\w.]+ )*mail|microsoft outlook|spark(?: desktop)?|airmail(?: \d)?|thunderbird|superhuman|mimestream|shortwave|missive|mailmate|bluemail|postbox)$/i;
export type Window = { app: string; title: string; url?: string };
const address = (w: Window) => (/^[a-z][\w+.-]*:/i.test(w.url ?? "") ? w.url! : ""); // ("missing value" is no address)
/** Is this window the student's mail? A mail app; else the tab's address; without one, a browser window's title. (pure) */
export const isMailWindow = (w: Window) =>
  MAIL_WEB_APP.test(w.app) || MAIL_APP.test(w.app) || (address(w) ? isMailSite(address(w)) : BROWSER.test(w.app) && MAIL_TITLE.test(w.title.replace(BROWSER_TAIL, "").trim()));
/** Is it a desktop mail app, which a web page's keys must never reach? (pure) */
export const isDesktopMail = (app: string) => MAIL_APP.test(app) && !MAIL_WEB_APP.test(app);
/** A browser (or an app that can't be named) with neither an address nor a whole title. (pure) */
export const cantTell = (w: Window) => (!w.app || BROWSER.test(w.app)) && !address(w) && (!w.title.trim() || w.title.length >= TITLE_CUT);
/** The only keys he presses with mail in front: they leave it (Cmd+Tab, Cmd+T) or scroll. (pure) */
export const safeInMail = (keys: string) => /^(?:(?:cmd|command)\+(?:tab|t)|page(?:up|down))$/.test(keys.toLowerCase().replace(/\s+/g, ""));
