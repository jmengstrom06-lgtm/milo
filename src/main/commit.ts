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
/** The mail sites, by host and path (any /owa is Outlook on a school's or company's own server; .mcas.ms is a school's
 *  proxy in front of it). Outlook's calendar, booking pages, people, tasks and files are not mail, with or without an
 *  account number or a school's name in front ("/calendar/0", "/tcu.edu/calendar"). */
const IN_FRONT = String.raw`(?:\/+(?:owa|mail\/\d+|u\/\d+|\d+|[\w-]+(?:\.[\w-]+)+|[\w.+-]+(?:@|%40)[\w.-]+))*`;
const NOT_THE_MAILBOX = String.raw`(?!${IN_FRONT}\/+(?:calendar|book|bookwithme|bookings|people|tasks|files|todo)(?![\w.-]))`;
const MAIL_SITE = new RegExp(
  String.raw`^https?:\/\/(?:mail\.google\.com|(?:outlook\.(?:live|office|office365)\.com|outlook\.cloud\.microsoft|(?:www\.)?outlook\.com)(?:\.mcas\.ms)?(?::\d+)?${NOT_THE_MAILBOX}|(?:[\w-]+\.)*mail\.yahoo\.com|mail\.(?:aol|protonmail)\.com|mail\.proton\.me|(?:app\.|www\.)?fastmail\.com\/mail|app\.hey\.com(?!\/+calendar\b)|mail\.zoho\.(?:com(?:\.(?:au|cn))?|eu|in|jp|ca|sa|uk)|(?:[\w-]+\.)*gmx\.(?:com|net|at|ch|fr|es|co\.uk)\/mail|(?:(?:www|beta)\.)?icloud\.com\/mail|[\w.-]+(?::\d+)?\/owa${NOT_THE_MAILBOX})(?![\w.-])`,
  "i"
);
// (a window's title when its address can't be read: it ENDS in the mail site's name, or, on a school's own Gmail, in
// "jake@tcu.edu - Texas Christian University Mail")
const MAIL_TITLE = /(?:(?:^|[-|\u2013\u2014])\s*(?:gmail|outlook|yahoo mail|icloud mail|aol mail|proton ?mail|fastmail|zoho mail)|\S+@\S+\s+[-\u2013\u2014]\s+.{1,60}\bmail)$/i;
const BROWSER_NAMES = String.raw`google chrome(?: (?:beta|dev|canary))?|chromium|mozilla firefox|firefox(?: developer edition)?|microsoft edge|safari(?: technology preview)?|brave(?: browser)?|arc|opera|vivaldi|dia|zen(?: browser)?|orion|duckduckgo|comet|chatgpt atlas`;
const BROWSER_TAIL = new RegExp(String.raw`\s[-\u2013\u2014]\s(?:${BROWSER_NAMES})(?:\s[-\u2013\u2014]\s.*)?$`, "i");
const BROWSER = new RegExp(`^(?:${BROWSER_NAMES})$`, "i");
// (words that end other titles too: only in a known browser)
const SHORT_TITLE = /[-|\u2013\u2014]\s*(?:hey|gmx)$/i;
// (Outlook's and Fastmail's other pages end in the same name: exactly "Calendar - Jake Engstrom - Outlook" or "Calendar -
// Outlook". With more in it, it is an email's subject: "Calendar - invite for Friday - Jake Engstrom - Outlook")
const OTHER_PAGE = /^(?:Calendar|People|Contacts|Tasks|To Do|Bookings|Files)(?: [-\u2013\u2014] (?:(?! [-|\u2013\u2014] ).)+)? [-\u2013\u2014] (?:Outlook|Fastmail)$/;
/** Milo's helper cuts a window title here: a cut title has lost its end, so it says nothing about the site. */
const TITLE_CUT = 120;
// (anything that starts with "Send", and "Schedule send"; never "Send feedback" or what only opens options)
const SEND_BUTTON = /^(?:send\b(?!(?: more)? (?:feedback|options)\b)|schedule send\b)/i;
// (the same word on a mail site in another language, never "Sent" or the Outbox; and, whatever the language, a label
// that holds the shortcut that sends: "Enviar (\u2318Enter)")
const SEND_ABROAD = /^(?:(?:enviar|envoyer|senden|invia|verzenden|skicka|wy\u015blij|\u043e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c)(?![\p{L}\p{N}])|\u53d1\u9001(?![\u8005\u4eba\u65f6\u65e5])|\u9001\u4fe1(?![\u6e08\u30c8\u8005\u65e5\u5143])|\ubcf4\ub0b4\uae30)/iu;
const SEND_SHORTCUT = /\((?:(?:shift|\u21e7)\s*[-+]?\s*)?(?:\u2318|cmd|command|\u2303|ctrl|control|strg)\s*[-+]?\s*(?:(?:shift|\u21e7)\s*[-+]?\s*)?(?:enter|return|\u21a9|\u23ce|\u21b5|eingabe(?:taste)?|entr\u00e9e|intro|invio)\)/i;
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
export const isMessageBox = (label: string) => (/\b(subject|message|body|reply)\b/i.test(label ?? "") || MESSAGE_ABROAD.test((label ?? "").normalize("NFC"))) && !/\bsearch\b/i.test(label ?? "");
// (the same two boxes in the languages of SEND_ABROAD)
const MESSAGE_ABROAD =
  /^(?:asunto|cuerpo del mensaje|assunto|corpo da mensagem|objet|corps du message|betreff|nachrichtentext|oggetto|corpo del messaggio|onderwerp|berichttekst|\u00e4mne|meddelandetext|temat|tre\u015b\u0107 wiadomo\u015bci|\u0442\u0435\u043c\u0430|\u0442\u0435\u043a\u0441\u0442 \u043f\u0438\u0441\u044c\u043c\u0430|\u4e3b\u9898|\u90ae\u4ef6\u6b63\u6587|\u4ef6\u540d|\u30e1\u30c3\u30bb\u30fc\u30b8\u672c\u6587|\uc81c\ubaa9|\uba54\uc77c \ubcf8\ubb38)/i;
/** Are these the boxes of a mail search ("Has the words")? Its "Subject" box finds mail, it writes none. (pure) */
export const isMailSearch = (labels: string[]) => labels.some((l) => /^(?:has the words|doesn['\u2019]t have|keywords)\b/i.test((l ?? "").trim()));
/** A compose link that already holds the text. (pure) */
export const holdsDraft = (url: string) => isMailSite(url) && /[?&](?:su|subject|body)=[^&#]/i.test(url);
/** The vacation responder's, the automatic replies' or the signature's own box, by its name. */
const SETTING_BOX = /^\W*(?:(?:vacation|out[- ]of[- ](?:the[- ])?office|away)\b|auto(?:matic)?[- ]?repl(?:y|ies)\b|(?:e-?mail |new |edit )?signature\b)/i;
/** Gmail's and Outlook's settings pages, by where the page's own part of the address starts ("#search/settings" is mail). */
const SETTINGS_PAGE = /^https?:\/\/(?:mail\.google\.com\/[^#]*#settings(?![\w-])|[^/?#]+\/(?:mail\/(?:\d+\/)?options(?![\w-])|owa\/?[?#]path=\/options(?![\w-])))/i;
/** The message of an open compose window. */
const COMPOSE_BODY = /^\W*(?:message body|cuerpo del mensaje|corpo da mensagem|corps du message|nachrichtentext|corpo del messaggio|berichttekst|meddelandetext)\b/i;
/** Is this box a mail setting and no email? Its own name says so, or it is on the settings page with no compose window open
 *  (the responder has a "Subject" and a "Message" too). `labels` = every box on the page. (pure) */
export const isMailSetting = (label: string, url: string, labels: string[]) =>
  SETTING_BOX.test(label ?? "") || (SETTINGS_PAGE.test(url ?? "") && !/[?&]compose=/i.test(url) && !labels.some((l) => COMPOSE_BODY.test(l ?? "")));
export const isMailSite = (url: string) => MAIL_SITE.test(url ?? "");
/** Is this a button that sends an email, on a mail site? (pure) */
export function sendsEmail(label: string, url: string): boolean {
  const whole = (label ?? "").normalize("NFC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ");
  // (an icon or another sign before the word, and a shortcut or an arrow after it, are not part of it)
  const l = whole.replace(/^[^\p{L}\p{N}]+/u, "").replace(/\s*\([^()]*\)\s*$/, "").replace(/[^\p{L}\p{N}]+$/u, "");
  return isMailSite(url) && (SEND_BUTTON.test(l) || SEND_ABROAD.test(l) || SEND_SHORTCUT.test(whole) || /(?:&|\band|^yes,?)\s*send$/i.test(l));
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
/** Does the sentence go on after this "."? ("Dr. Lee", "9 a.m. Friday", "J. K. Hall", "Jan. 12", "St. James") */
const STARTS_NEW = /^\W*(?:I|He|She|We|They|You|It|Your|The|My|This|That|There|And|But|Then|Also|Next)\b/;
const DAY_OR_MONTH = /^(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.|[ECMP][SD]?T\b)/;
function goesOn(head: string, next: string): boolean {
  if (/(?:^|[^\p{L}.])(?:dr|prof|profs|mr|mrs|ms|mx|rev)\.$/iu.test(head)) return true;
  if (/\b[ap]\.\s?m\.$/i.test(head)) return !/^\W*\p{Lu}/u.test(next) || DAY_OR_MONTH.test(next);
  if (/\p{L}\.\p{L}+\.$/u.test(head) && /^\p{Ll}/u.test(next)) return true; // ("U.S. history", "Ph.D. advisor")
  if (/(?:^|[^\p{L}\p{N}])(?:(?:\p{Lu}\.)+|St\.)$/u.test(head)) return !STARTS_NEW.test(next);
  return /(?:^|[^\p{L}])(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|no|p|pp|pg|ch|vol|fig)\.$/iu.test(head) && /^\d/.test(next);
}
const sentences = (text: string): string[] => {
  const out: string[][] = [];
  let tail = ""; // goesOn reads only the last word or two: never the whole sentence again for every part
  for (const part of (text ?? "").split(/(?<=[.!?])\s+/)) {
    if (!part.trim()) continue;
    if (out.length && goesOn(tail, part)) {
      out[out.length - 1].push(part);
      tail = `${tail} ${part}`.slice(-80);
    } else {
      out.push([part]);
      tail = part.slice(-80);
    }
  }
  return out.map((parts) => parts.join(" "));
};
/** A question whether to send ("Send it?", "Want this sent?"), never one about an older email ("the one Bob sent") nor
 *  one that needs a fact ("Who should I send it to?", "Should I send it to Sam Lee or Sam Kim?"). (pure) */
const mayISend = (s: string) => s.trim().endsWith("?") && (GO_AHEAD.test(s) || asksToSend(s));
/** "Should I go ahead?", "Good to go?", "Want me to fire it off?", "Shall I mail it?": with an email written, that is Send too. Never one with more
 *  in it ("Should I go ahead and add a subject?"). */
const GO_AHEAD =
  /^\W*(?:(?:so|ok|okay|alright|all right|great|well)\b\W+)*(?:(?:(?:should|shall|can|may|could) (?:i|we)|(?:(?:do|did) you )?want (?:me|us) to|would you like me to|(?:is it |are you |you )?(?:ok(?:ay)?|fine|alright|all right|good|happy)(?: (?:for|with) (?:me|you))? (?:to|if i)|(?:am i |are you )?ready (?:for me )?to|(?:do you )?mind if i) (?:just )?(?:go(?: ahead)?|proceed|continue|do (?:it|that|this)|finish(?: (?:it|this|up))?|(?:fire|ship|shoot|get) (?:it|this|that) (?:off|out|over)|(?:e-?)?mail (?:it|this|that)(?: (?:off|out|over))?|wrap (?:it|this) up)|(?:(?:are|is|am|do) )?(?:(?:we|i|you|it|this|that|all|everything|look|looks) )*(?:good|ready|ok(?:ay)?|set|clear) to go|go ahead|proceed)(?: (?:now|then|as is|with (?:it|this|that|the (?:e-?mail|message|reply|draft))))*\W*$/i;
const asksToSend = (s: string) =>
  (/\bsend\b(?! (?:feedback|me)\b)/i.test(s) || /\b(?:be|it|this|that|them|the (?:e-?mail|message|reply|draft)) sent(?: (?:now|out|off|to\b.*))*\W*$/i.test(s)) &&
  !/\b(?:who|whom|what|which|where|when|how|why)\b.*\b(?:send|sent)\b|,\s*(?:who|whom|what|which|where|when|how)\b|^\W*did\b/i.test(s) &&
  !/\bsend\b[^?]*\bor\b(?! (?:not|later|leave|save|keep|wait|hold|edit|change|make|add|just|let|do|should|would|will|can|is|are|you)\b)/i.test(s) &&
  !/\b(?:ask|tell|have|remind) \w+ (?:to )?send\b/i.test(s) &&
  // ("Should I add a subject before I send it?" asks about the subject)
  (!/\b(?:before|after|once) (?:i|you|we) (?:\w+ )?send\b/i.test(s) || /\b(?:look|check|review|read|change|edit|anything|good|ok(?:ay)?|right|ready)\b/i.test(s));
/** Does this sentence say that an email went out just now ("I sent it", "Email sent!", "It's on its way")? Not one that
 *  tells when or by whom an older one was sent. (pure) */
const OLDER = String.raw`(?! (?:it |them |this |that |you )?(?:by|from|on|at|yesterday|last|earlier|this (?:morning|week)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d)| (?:folder|mail|items|box|messages|e-?mails)\b| to (?:you|me)\b)`;
const TO_WHOM = String.raw`(?: to (?:(?!\b(?:says?|that|who|which|from|by)\b)[^,;:!?]){1,60}?)?`;
const CLAIMS_SENT = [
  /\bI(?:['\u2019]ve| have)?(?: (?:just|already|now|successfully|went ahead and|wrote and))* (?:sent|e-?mailed|replied|responded|forwarded)\b/i,
  new RegExp(String.raw`(?:^|[.!?,;:]|\b(?:and|then)\b)[^\p{L}\p{N}]*(?:sent\b|sending (?:it|this|the|your|now)\b)${OLDER}`, "iu"),
  new RegExp(String.raw`(?:^|[.!?])[^\p{L}\p{N}]*(?:(?:all )?(?:done|set|ok|okay)[^\p{L}\p{N}]+)?(?:e-?mailed|replied|responded|forwarded)\b${OLDER}`, "iu"),
  new RegExp(String.raw`\b(?:(?:e-?mails?|messages?|reply|response|note)${TO_WHOM}|it)(?:['\u2019]s)?(?: (?:is|was|were|has|have|been|got|now|just|already|successfully|all))* (?:sent|delivered|forwarded)\b${OLDER}`, "i"),
  new RegExp(String.raw`\byour (?:e-?mail|message|reply|response|note)${TO_WHOM} (?:was|is|has been|got)(?: (?:just|now|already|successfully))* sent (?:at|today)\b`, "i"),
  new RegExp(String.raw`\b(?:it|(?:e-?mail|message|reply)${TO_WHOM})(?:['\u2019]s| is| went)(?: now)? (?:on its way|out)\b`, "i"),
];
/** Does this sentence say that MILO sent an email? Not what somebody wrote ("Professor Lee says: I sent the grades"), nor
 *  another sender's mail ("The confirmation email was sent"). `before` = the sentence in front of it, for "It's on its way". (pure) */
export function claimsHeSent(s: string, before = ""): boolean {
  const hits = CLAIMS_SENT.map((re) => re.exec(s)).filter((m) => !!m);
  if (!hits.length || /\b(?:confirmation|verification|receipt|reset) (?:e-?mail|message|code)\b/i.test(s)) return false;
  if (/^\W*it\b/i.test(s) && before && !/\b(?:e-?mail\w*|messages?|repl(?:y|ied)|drafts?|notes?|response|wr[io]te|written|sen[dt]|forward\w*)\b/i.test(before)) return false;
  return hits.some((m) => {
    const lead = s.slice(0, m.index);
    if (/\b(?:and|then|so)\s*$/i.test(lead)) return true;
    const quoted = (lead.match(/["\u201c\u201d]/g) ?? []).length % 2 === 1;
    // ("Mom: I sent you $50", "Dr. Kim: ...", never "All done: ...")
    const named = /^\W*(?!(?:All|Done|Ok|OK|Okay|Update|Summary|Result|Status|Finished|Great|E-?mail|Reply|Note)\b)\p{Lu}[\p{L}.'\u2019]*(?: \p{Lu}[\p{L}.'\u2019]*){0,3}:/u.test(s.slice(0, m.index + m[0].length));
    // ("I opened Gmail, wrote the email, and sent it": all his own doing)
    const his = /^\W*I(?:['\u2019]ve)?\b[^:"\u201c]*$/.test(lead) && !/\b(?:that|says?|said|told me)\b/i.test(lead);
    return !quoted && !named && (his || !/(?<!\bI )\b(?:says?|said|saying|writes|wrote|told|mentions?|mentioned|according to)\b/i.test(lead));
  });
}
// Where one sentence joins two things he did or found: "..., and your class is at 9", "... and put it on your list".
const FINITE = String.raw`(?:is|are|was|were|has|have|had|will|can|needs?|starts?|ends?|says?|said|wants?|got|went|goes|comes)`;
const CLAUSE = String.raw`(?:(?:then|also|now|just|next) )*(?:(?:I|we|he|she|they|there)\b|(?:I|it|that|there|he|she|you|we|they)['\u2019]\w+|(?:you|it) \w+|(?:this|that) ${FINITE}\b|(?:[a-z-]{2,}ed|put|set|made|found|wrote|got|took|sent|read|left|did|kept|told|let|saw)\b|(?:your|the|my|his|her|their|an?|\d+|\p{Lu}[\p{L}.]*) (?:(?!(?:that|who|which|whose|about|saying)\b)\S+ ){0,9}?${FINITE}\b|\p{L}+ (?:${FINITE}\b|(?:\S+ ){1,3}(?:is|are|was|were)\b))`;
const JOINED = new RegExp(String.raw`((?:,\s*)?(?:\s(?:and|but|then|so)\s+)|\s*;\s+|,\s+)(?=${CLAUSE})`, "u");
type Claims = (s: string, before?: string) => boolean;
// What follows his claim and leans on it: "he got it", "it's in her inbox", "Mom has it", "I told him the plan".
const LEAD_IN = String.raw`^(?:(?:and|then|also|now|just|so|but) )*`;
const PERSON = String.raw`(?:(?:your|the|his|her|their) [a-z]+|\p{Lu}[\p{L}.'\u2019-]*(?: \p{Lu}[\p{L}.'\u2019-]*){0,2}|every(?:one|body)|some(?:one|body))`;
const LEANS = new RegExp(
  [
    String.raw`${LEAD_IN}(?:he|she|they|it|that|this)\b`,
    String.raw`${LEAD_IN}(?:I )?(?:(?:also|just|then) )?(?:told|informed|notified) (?!you\b|me\b)`,
    String.raw`${LEAD_IN}${PERSON} (?:(?:just|already|now|should|will|have) )*(?:got|gets?|has|have|received|receives?|sees?|saw|seen) (?:it|this|that|them|everything|(?:the|your|my) (?:e-?mail|message|note|reply|draft|plan|details|news))\b`,
    String.raw`${LEAD_IN}${PERSON} (?:was|were|is|has been|have been) (?:(?:just|already|now) )?told\b`,
    String.raw`\bin (?:his|her|their|\p{Lu}[\p{L}]*['\u2019]s) inbox\b`,
  ].join("|"),
  "u"
);
/** The rest of a sentence once the claim in it is out. "" = nothing that stands on its own. */
function restOf(s: string, claims: Claims): string {
  const parts = s.split(JOINED); // [part, joint, part, ...]
  let out = "";
  let after = false; // the claim is behind us
  let noI = false; // the "I" of what follows went with the claim ("I emailed Sam and put it on your list")
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i].trim();
    const bare = /^(?:I )?(?:(?:just|then|also) )?(?:wrote|drafted|typed|composed|finished|checked|reviewed|read)\W*$/i.test(part);
    if (bare || claims(part, parts[i - 2])) {
      after ||= !bare;
      if (!out && /^\W*(?:\w+\W+){0,3}?I\b/.test(part)) noI = true;
    } else if (after && LEANS.test(part)) return "";
    else if (out) out += parts[i - 1] + part;
    else out = noI && /^(?:(?:then|also|now|just|next) )*(?:[a-z-]{2,}ed|put|set|made|found|wrote|got|took|read|left|did|kept|told|let|saw)\b/.test(part) ? `I ${part}` : part;
  }
  if (out === s.trim()) return "";
  out = out.replace(/[\s,;:]+$/, "");
  // (a word about sending in what is left: then the whole sentence goes, as before)
  if (!out || claims(out) || /\b(?:sen[dt]|sending|delivered)\b/i.test(out)) return "";
  return `${out[0].toUpperCase()}${out.slice(1)}${/[.!?]$/.test(out) ? "" : "."}`;
}
/** The words without what `claims` finds in them: only that part goes, everything else stays as it was. (pure) */
export function withoutClaims(text: string, claims: Claims = claimsHeSent): string {
  const all = sentences(text);
  const kept = all.map((s, i) => (claims(s, all[i - 1]) ? restOf(s, claims) : s));
  return kept.every((s, i) => s === all[i]) ? text : kept.filter(Boolean).join(" ");
}

/** Once he wrote an email: what is left of the planner's question on a mail site. "" = it only asked whether to send, or
 *  said it was sent: the ready line answers that. A question that needs a fact stays. (pure) */
export function questionLeft(words: string): string {
  const all = sentences(words);
  const may = all.some(mayISend);
  const rest = all.filter((s, i) => !mayISend(s) && !claimsHeSent(s, all[i - 1]));
  if (rest.length === all.length) return words;
  const needsFact = (s: string) => s.trim().endsWith("?") && !/\b(?:anything|what) else\b/i.test(s) && (!may || (/\b(?:who|whom|whose|what|which|where|when|how)\b/i.test(s) && !/\b(?:looks?|sounds?|think|reads?)\b/i.test(s)));
  return rest.some(needsFact) ? rest.join(" ") : "";
}

// Mail in its own window: a mail site installed as an app, or a desktop mail app (the app's whole name).
const MAIL_WEB_APP = /^(?:gmail|outlook|(?:yahoo|icloud|aol|proton) mail)(?: \(pwa\))?$/i;
const MAIL_APP = /^(?:(?:[\w.]+ )*mail|microsoft outlook|spark(?: desktop| [-\u2013] .*)?|airmail(?: \d)?|thunderbird|superhuman|mimestream|canary|newton|hey|shortwave|missive|mailmate|bluemail|postbox)$/i;
/** The same apps by their bundle id: Apple Mail is "\u041f\u043e\u0447\u0442\u0430" on a Russian Mac. The name still counts too, so an id that isn't
 *  the right one opens nothing. */
const MAIL_BUNDLE = /^(?:com\.apple\.mail|com\.microsoft\.outlook|com\.readdle\.(?:smartemail|sparkdesktop)[\w.-]*|com\.superhuman\.[\w.-]+|it\.bloop\.airmail\w*|io\.canarymail\.[\w.-]+|com\.mimestream\.[\w.-]+|com\.cloudmagic\.[\w.-]+|com\.hey\.[\w.-]+|org\.mozilla\.thunderbird\w*|ch\.protonmail\.desktop)$/i;
/** Apps that are surely no browser: a note named "Ideas - Gmail" is not the mailbox. (Every app of Apple's but Safari.) */
const NO_BROWSER_ID = /^com\.(?:apple\.(?!safari)|microsoft\.(?!edge)|tinyspeck\.|hnc\.discord)/i;
const NO_BROWSER =
  /^(?:notes|messages|preview|textedit|finder|calendar|reminders|pages|numbers|keynote|terminal|iterm2?|xcode|photos|music|facetime|books|microsoft (?:word|excel|powerpoint|onenote|teams)(?: .*)?|onenote|slack|discord|mailchimp|spotify|zoom(?:\.us)?|whatsapp|telegram|signal|notion|obsidian|evernote|bear|craft|figma|canva|adobe .+|acrobat.*|cursor|code|visual studio code|sublime text|chatgpt|claude|electron|milo)$/i;
export type Window = { app: string; title: string; url?: string; bundle?: string };
const maybeBrowser = (w: Window) => !NO_BROWSER.test(w.app) && !NO_BROWSER_ID.test(w.bundle ?? "");
/** A title without the browser's (or the app's own) name at its end. */
const pageTitle = (w: Window) => {
  const t = w.title.replace(BROWSER_TAIL, "").trim();
  return w.app && t.length > w.app.length && t.endsWith(w.app) ? t.slice(0, -w.app.length).replace(/\s[-\u2013\u2014]\s$/, "") : t;
};
const address = (w: Window) => (/^[a-z][\w+.-]*:/i.test(w.url ?? "") ? w.url! : ""); // ("missing value" is no address)
/** Is this window the student's mail? A mail app, by its bundle id or its name; else the tab's address; without one, the
 *  window's title, in any app that could be a browser (there are more of them than any list). (pure) */
export const isMailWindow = (w: Window) =>
  MAIL_BUNDLE.test(w.bundle ?? "") || MAIL_WEB_APP.test(w.app) || MAIL_APP.test(w.app) || (address(w) ? isMailSite(address(w)) : maybeBrowser(w) && (MAIL_TITLE.test(pageTitle(w)) || (BROWSER.test(w.app) && SHORT_TITLE.test(pageTitle(w)))) && !OTHER_PAGE.test(pageTitle(w)));
/** Is it a desktop mail app, which a web page's keys must never reach? (pure) */
export const isDesktopMail = (w: { app: string; bundle?: string }) => MAIL_BUNDLE.test(w.bundle ?? "") || (MAIL_APP.test(w.app) && !MAIL_WEB_APP.test(w.app));
/** What could be a browser (or an app that can't be named) with neither an address nor a whole title. (pure) */
export const cantTell = (w: Window) => !address(w) && (w.title.length >= TITLE_CUT ? maybeBrowser(w) : (!w.app || BROWSER.test(w.app)) && !w.title.trim());
/** The only keys he presses with mail in front: they leave it (Cmd+Tab, Cmd+T) or scroll. (pure) */
export const safeInMail = (keys: string) => /^(?:(?:cmd|command)\+(?:tab|t)|page(?:up|down))$/.test(keys.toLowerCase().replace(/\s+/g, ""));
