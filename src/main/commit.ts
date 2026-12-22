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
const MAIL_SITE = /^https?:\/\/(mail\.google\.com|outlook\.(live|office|office365)\.com|outlook\.cloud\.microsoft|mail\.yahoo\.com|(www\.)?icloud\.com\/mail)(?![\w.-])/i;
const MAIL_TITLE = /\b(gmail|outlook|yahoo mail|icloud mail)\b/i;
// ("Send", "Send (⌘Enter)", "Send later", "Schedule send"; never "Send feedback" or "More send options")
const SEND_BUTTON = /^(send( now| later)?|schedule send|send ?(\+|&|and) ?archive)( ?\(.*)?$/i;
export const MAIL_SEND_LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";

/** Is this the button that sends an email, on a mail site? (pure) */
export function sendsEmail(label: string, url: string): boolean {
  const l = (label ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  return MAIL_SITE.test(url ?? "") && SEND_BUTTON.test(l);
}
/** Cmd / Ctrl + Enter: sends from anywhere in a compose. (pure) */
export const keyHasSendMod = (keys: string) => /enter|return/i.test(keys) && /cmd|command|meta|ctrl|control|\u2318/i.test(keys);
/** A key that could press the focused button. (pure) */
export const keyPresses = (keys: string) => keys === " " || /enter|return|(?<!back)space/i.test(keys);
/** Would this key press send an email? `focused` = the label of what has the keyboard. (pure) */
export function keySendsEmail(keys: string, focused: string, url: string): boolean {
  if (!MAIL_SITE.test(url ?? "")) return false;
  return keyHasSendMod(keys) || (keyPresses(keys) && sendsEmail(focused, url));
}
export const isMailSite = (url: string) => MAIL_SITE.test(url ?? "");
/** Screen mode: a mail site is in front, by the tab's address or the window's title. (pure) */
export const onMailSite = (url: string, title: string) => MAIL_SITE.test(url ?? "") || MAIL_TITLE.test(title ?? "");
export const namesSend = (say: string) => /\bsend\b(?! feedback)/i.test(say ?? "");
export const asksToSendMail = (task: string) => /\bsend(ing)?\b/i.test(task ?? "");
