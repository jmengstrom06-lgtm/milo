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
// (a browser's title when its address can't be read: it ENDS in the mail site's name)
const MAIL_TITLE = /[-|\u2013\u2014]\s*(?:gmail|outlook|yahoo mail|icloud mail|aol mail|proton ?mail)$/i;
const BROWSER_TAIL = /\s[-\u2013\u2014]\s(?:google chrome|chromium|mozilla firefox|firefox|microsoft edge|safari|brave|arc|opera|vivaldi)(?:\s[-\u2013\u2014]\s.*)?$/i;
const BROWSER = /^(?:google chrome|chromium|safari|firefox|arc|microsoft edge|brave browser|opera|vivaldi|dia)$/i;
// (anything that starts with "Send", and "Schedule send"; never "Send feedback" or what only opens options)
const SEND_BUTTON = /^(?:send\b(?!(?: more)? (?:feedback|options)\b)|schedule send\b)/i;
export const MAIL_SEND_LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
export const CANT_WRITE_LINE = "I can't write in your email this way. Tell me who it's for and what to say, and I'll open a draft for you.";

/** At Send, when this task wrote nothing: sending is theirs, with no claim that Milo wrote it. */
export const SEND_PLAIN_LINE = "I leave sending to you, so look it over and press Send when you're happy with it.";

/** The subject or the message of an email (never the search box or the To box). (pure) */
export const isMessageBox = (label: string) => /\b(subject|message|body|reply)\b/i.test(label ?? "") && !/\bsearch\b/i.test(label ?? "");
/** A compose link that already holds the text. (pure) */
export const holdsDraft = (url: string) => isMailSite(url) && /[?&](?:su|subject|body)=[^&#]/i.test(url);
export const isMailSite = (url: string) => MAIL_SITE.test(url ?? "");
/** Is this a button that sends an email, on a mail site? (pure) */
export function sendsEmail(label: string, url: string): boolean {
  const l = (label ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  return isMailSite(url) && SEND_BUTTON.test(l);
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
// Mail in its own window: an installed web app, or a desktop mail app (the app's whole name).
const MAIL_APP = /^(?:(?:gmail|outlook|yahoo mail|icloud mail)(?: \(pwa\))?|mail|microsoft outlook|spark(?: desktop)?|airmail(?: \d)?|thunderbird|superhuman|mimestream|canary mail)$/i;
/** Cmd+Shift+D sends in Apple Mail (and in mail apps that follow it). (pure) */
export const isAppSendKey = (keys: string, app: string) => {
  const k = keys.toLowerCase().split(/[\s+-]+/);
  return MAIL_APP.test(app ?? "") && k.includes("d") && k.includes("shift") && k.some((p) => /^(cmd|command|meta|super|\u2318)$/.test(p));
};
/** Screen mode: is mail really in front? A mail app; else the tab's address; without one, a browser window's title. (pure) */
export const onMailSite = (url: string, title: string, app: string) => MAIL_APP.test(app ?? "") || (url ? isMailSite(url) : BROWSER.test(app ?? "") && MAIL_TITLE.test((title ?? "").replace(BROWSER_TAIL, "").trim()));
export const namesSend = (say: string) => /\bsend\b(?! feedback)/i.test(say ?? "");
// Where a command can begin: the start of the task, or after "and" / "then" / a stop.
const BEGINS = String.raw`(?:^|[,.;]|\b(?:and|then)\b)\s*(?:(?:hey|ok|okay|milo|please|can you|could you|now|go ahead and)\b[ ,]*)*`;
const EMAIL_FORMS = [
  String.raw`e-?mail (?!address\b|etiquette\b|list\b)(?=\S)`,
  String.raw`reply(?: all)?(?: to\b|$)`,
  String.raw`respond to\b.*\be-?mails?\b`,
  String.raw`forward (?=\S)`,
  String.raw`write back\b`,
  String.raw`(?:write|draft|send|compose)(?: up)?(?: me)?(?: an?| the)?(?: new| quick| short)? (?:e-?mail|reply)\b`,
  String.raw`(?:shoot|drop) \S+(?: \S+)? an? (?:e-?mail|line)\b`,
];
const WRITES_MAIL = new RegExp(`${BEGINS}(?:${EMAIL_FORMS.join("|")})`, "i");
/** Does the task itself write, reply to or forward an email? (pure) */
export const writesMail = (task: string) => WRITES_MAIL.test((task ?? "").trim());
