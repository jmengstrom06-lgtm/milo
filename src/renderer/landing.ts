// Where a result should end up. A student says it in the same breath as the ask ("make me an image of the water cycle and save
// it to my notes", "... paste it in the chat", "... on my screen"), or a moment later ("now save it to my notes"). This takes
// that part off, so what is left is the ask itself, and says where they are in Aevos right now. Pure (tests/landing.test.ts).
// (Dec 28 2026: "open my own screen, then make me an image ... and save it to project notes" opened the screen, drew in another
// window, and said it couldn't save.)
import { stripFiller } from "./decide";
import { namesElsewhere } from "./aevosGo";

/** Where the student is in Aevos. screen: their own open screen (never one a friend is on: nothing crosses by itself). */
export type At = { place: string; classId: string | null; className: string; screen: { id: string; className: string } | null; /** the chat that is open */ chat?: string };
const word = (v: unknown, n = 160) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
/** From Home's own message, or null when it says nothing usable. */
export function readAt(v: unknown): At | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || !word(o.place)) return null;
  const s = o.screen && typeof o.screen === "object" ? (o.screen as Record<string, unknown>) : null;
  return { place: word(o.place, 20), classId: word(o.classId, 80) || null, className: word(o.className), screen: s && word(s.id, 60) ? { id: word(s.id, 60), className: word(s.className) } : null, ...(word(o.chat, 60) ? { chat: word(o.chat, 60) } : {}) };
}

export type Landing = {
  /** the ask, without the part about where it goes. "" when that was all they said */
  text: string;
  /** a copy in their notes, or filed in a class */
  keep: "" | "notes" | "class";
  /** the class they named for it ("my ethics notes") */
  keepIn: string;
  to: "" | "chat" | "screen";
};
const IT = "(?:it|that|this|them|those|these|one|a copy(?: of (?:it|that))?|the (?:image|picture|drawing|diagram|graph|chart|table|cards?|flash ?cards|guide|study guide|answer|notes?|result|summary))";
const LINK = "(?:^|[\\s,;.:]+)(?:(?:and|then|also|please|now|after that|can you|could you|you can)[\\s,]+)*";
const SAVE = new RegExp(`${LINK}(?:save|put|add|file|keep|store|drop|stick|copy|move)\\s+${IT}\\s+(?:in|into|to|under|inside|with|on)\\s+(?:(?:my|the|our|your|this|that)\\s+)?(?:((?:(?!\\b(?:then|screen|board|chat|save|put)\\b)[^,;.]){2,48}?)\\s+)?(notes?|note ?book|library|class|project|folder)$`, "i");
const SAVE_CLASS = new RegExp(`${LINK}(?:save|file|keep|store)\\s+${IT}\\s+(?:in|to|under|for)\\s+(?:(?:my|the)\\s+)?(.{3,60})$`, "i");
const SAVE_BARE = new RegExp(`${LINK}save\\s+${IT}(?: for (?:me|later))?$`, "i");
const CHAT = new RegExp(`${LINK}(?:paste|put|show|write|drop|post|send|give|leave)\\s+(?:me\\s+)?${IT}\\s+(?:(?:right|back|here)\\s+)*(?:in|into|to|inside)\\s+(?:(?:the|this|our|my)\\s+)?chat(?: box| window| here)?$`, "i");
const CHAT_TAIL = /\s+(?:right )?(?:here )?(?:in|into|inside) (?:the|this|our|my) chat$/i;
const SCREEN = new RegExp(`${LINK}(?:put|show|drop|draw|place|pin|stick|throw|move|send|add|bring)\\s+${IT}\\s+(?:up\\s+)?(?:(?:on|onto|to|up on)\\s+(?:(?:my|the|our|this)\\s+)?(?:(?:own|open|private|class|study)\\s+)*(?:screen|board|white ?board)|(?:in|into|on|to)\\s+(?:my|the|our|this|a)\\s+(?:(?!(?:for|in|at|of|to|with|on)\\b)[\\w&]+\\s+){0,4}?study room)$`, "i");
/** "... on my screen", with no "put it": only at the end of an ask to make something. */
const SCREEN_TAIL = /\s+(?:up )?(?:on|onto) (?:my|the|our) (?:(?:own|open|private|class|study) )*(?:screen|board|white ?board)$|\s+(?:in|into|on) (?:my|our) study room$(?<!\b(?:e-?mail|text (?!summary|structure)|message|calendar|reminder|invite|meet|meeting)\b.*)/i;
const FROM_SCREEN = /\b(?:what(?:'s| is|ever is)|from|about|based on|everything|this|that|see|look at|read)\b[^,;.]*$/i;
const OTHER_NOTES = /\b(?:apple|google|sticky|bear|notion|one ?note|evernote|desktop|downloads?|documents|photos|one ?drive|dropbox|i ?cloud|drive|usb)\b/i;

// What can be left in front of "save it": nothing that is an ask of its own.
const FILLER = /^(?:(?:yes|yeah|yep|yup|sure|actually|wow|wait|oh|no|hmm+|um+|uh+|looks (?:good|great)|i (?:like|love) (?:it|that|this)|let'?s|go ahead(?: and)?|will you|would you|perfect|great|good|nice|cool|awesome|amazing|love it|thanks|thank you|ok(?:ay)?|alright|hey|milo|now|just|so|that'?s (?:great|perfect|good|it)|(?:i (?:want|need|would like)|i'?d like) you to|can you|could you|and|then|please)[\s,.!]*)+$/i;
/** "don't save it", "show me how to save it", "why romans put it on the board": the words are part of the ask, not where it goes. */
const partOfIt = (rest: string, cut: string): boolean =>
  /\b(?:don'?t|do not|never|not|without|how to|how (?:do|can|would|should) (?:i|you|we)|(?:should|can|could|may|did|do|does) (?:i|you|we|he|she|they)|why|to)$/i.test(rest) ||
  (/\b(?:why|how|who|when|where|whether|if)\b/i.test(rest) && !/^[\s]*save\b/i.test(cut) && !/^[\s]*(?:[,;.:]|(?:and|then|also|please|now)\b)/i.test(cut));
/** The ask, and where it goes. */
export function takeLanding(raw: string): Landing {
  const out: Landing = { text: raw.trim(), keep: "", keepIn: "", to: "" };
  const tail = out.text.match(/\s*\(for [^()]+\)\s*$/)?.[0] ?? ""; // (the box on a class page adds its class)
  let t = out.text.slice(0, out.text.length - tail.length).replace(/[\s.!?]+$/, "").replace(/[\s,]+(?:please|thanks|thank you|for me|if you can)$/i, "");
  const before = (m: RegExpMatchArray) => t.slice(0, m.index).replace(/(?:[\s,;.]|\b(?:and|then|also|please)\b)+$/i, "");
  const cut = (m: RegExpMatchArray) => (t = FILLER.test(before(m)) ? "" : before(m));
  const fits = (m: RegExpMatchArray | null): m is RegExpMatchArray => !!m && (FILLER.test(before(m)) || !partOfIt(before(m), m[0]));
  for (let i = 0; i < 4; i++) {
    let m: RegExpMatchArray | null;
    if (!out.keep && fits((m = t.match(SAVE))) && !OTHER_NOTES.test(m[0])) {
      out.keep = /^note/i.test(m[2]) ? "notes" : "class";
      out.keepIn = word(m[1] ?? "").replace(/^(?:my|the|project|class|course|school|own)\b\s*/i, "").replace(/\s*\b(?:project|class|course)$/i, "");
      cut(m);
    } else if (!out.to && fits((m = t.match(CHAT)))) (out.to = "chat"), cut(m);
    else if (!out.to && fits((m = t.match(SCREEN)))) (out.to = "screen"), cut(m);
    else if (!out.keep && fits((m = t.match(SAVE_BARE)))) (out.keep = "class"), cut(m);
    else break;
  }
  if (!out.to && makes(t)) {
    const c = t.match(CHAT_TAIL), s = t.match(SCREEN_TAIL);
    if (c) (out.to = "chat"), (t = t.slice(0, c.index));
    else if (s && !/\b(?:don'?t|do not|never|without|why)\b/i.test(t.slice(0, s.index)) && !FROM_SCREEN.test(t.slice(0, s.index))) (out.to = "screen"), (t = t.slice(0, s.index));
  }
  if (out.keep || out.to) out.text = t.trim() ? `${t.trim()}${tail}` : ""; // (nothing about where it goes: their words as they are)
  return out;
}
/** "save it to ethics": the class they named, and the ask in front of it ("" when that was all). null: not that. */
export function saveInClass(raw: string): { cls: string; rest: string } | null {
  const t = raw.replace(/\s*\(for [^()]+\)\s*$/, "").replace(/[\s.!?]+$/, ""), m = t.match(SAVE_CLASS);
  if (!m) return null;
  const rest = t.slice(0, m.index).replace(/(?:[\s,;.]|\b(?:and|then|also|please)\b)+$/i, ""), bare = !rest || FILLER.test(rest);
  if (!bare && partOfIt(rest, m[0])) return null;
  const cls = word(m[1]).replace(/^(?:my|the)\s+/i, "").replace(/\s+(?:class|project|course)$/i, "");
  return cls ? { cls, rest: bare ? "" : rest } : null;
}

const start = (s: string) => stripFiller(s).replace(/\s*\(for [^()]+\)\s*$/, "").replace(/^(?:(?:please|can you|could you|will you|now|then|and|also|just|go ahead and|i (?:want|need) you to|help me)[\s,]+)+/i, "").trim();
const MAKES = /^(?:make|draw|create|sketch|illustrate|diagram|graph|plot|map out|show|give|build|write|generate|design|put up|quiz|teach|explain|walk me|visuali[sz]e|break down|summari[sz]e|compare)\b/i;
/** Does it ask for something to be made or shown? */
export const makes = (text: string): boolean => MAKES.test(start(text));

export type ScreenAsk = { how: "ask" | "teach" | "cards" | "quiz" | "guide" | "any" | /** what is there already, into the notes */ "keep"; /** what the screen's own Milo is told, or what the set is about */ text: string };
// Things that are never drawn on a study screen, whatever verb they come with.
const NOT_THERE = /\b(?:e-?mails?|calendar|events?|reminders?|appointments?|papers?|essays?|discussion|homework|worksheets?|assignments?|grades?|docs?|google|due|alarms?|timers?|tabs?|apps?|tools?|calculators?|lecture|(?:my|this) (?:page|pdf|file)|works cited|citations?|sources|spotify|music|weather|news|scores?|sessions?|lock ?in|focus|reports?|new class|my (?:last|latest|old|saved))\b/i;
const ABOUT = /^.*?\b(?:flash ?cards?|cards|quiz(?:zes)?|questions|problems|study guide|guide|test)\b\s*(?:me\s*)?(?:(?:on|about|for|of|over|covering)\s+)?/i;
/** With their own screen open: what the screen itself should do with this, or null when it belongs somewhere else. */
export function forScreen(raw: string): ScreenAsk | null {
  const t = start(raw);
  if (/^show (?:me )?my\b/i.test(t)) return null; // (theirs already: not something to draw)
  if (!t || t.length > 600 || !MAKES.test(t) || namesElsewhere(t) || NOT_THERE.test(t)) return null;
  const about = t.replace(ABOUT, "").trim();
  if (/\b(?:flash ?cards?|(?:set of|study) cards)\b/i.test(t)) return { how: "cards", text: about };
  if (/^quiz\b|\b(?:a|short|quick|practice|little) (?:quiz|test)\b|\b(?:practice|quiz) (?:questions|problems)\b/i.test(t)) return { how: "quiz", text: /^quiz me$/i.test(t) ? "" : about };
  if (/\b(?:study|review) (?:guide|sheet)\b|\bcheat ?sheet\b/i.test(t)) return { how: "guide", text: about };
  if (/\btable\b|\bplan\b|\bmemory trick\b|\bchecklist\b/i.test(t)) return { how: "any", text: t };
  if (/^(?:teach|walk me)\b/i.test(t)) return { how: "teach", text: t };
  return { how: "ask", text: t };
}
