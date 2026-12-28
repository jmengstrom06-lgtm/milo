// One conversation state for every Milo feature (RC1). Before this, each feature kept its own context (or none):
// the class just talked about lived in classPick, the open draft in main.ts, the last list only on the radar card,
// and Milo's own actions (a filled worksheet, a post) never reached the conversation at all. So "the second one",
// "what about bio", "no, the stats one", "and when is it due?" and "did you do it?" lost track.
//
// Here, in one place: the last few turns (text only, capped), what's in focus (class, assignment/item from the
// LMS store, document, worksheet, study guide, draft), the last list Milo showed (in order, so "the second one"
// resolves), the question Milo is waiting on (so "yes" / "no" bind to it), what Milo just did, all with times
// and an idle expiry (20 minutes, like the draft holder). Pure: no Electron, no LMS calls; unit tested in
// tests/convoState.test.ts. One instance per Milo (`convo`), so typed, spoken and Home base turns share it.
//
// resolveRefs() turns a reference into the thing it means BEFORE any AI call: ordinals, "it / that one",
// "the other one", class switches and corrections (through the one class resolver), and yes / no to Milo's own
// question. When two or more things fit it asks a short question instead of guessing. It never invents an item:
// everything it names came from a list Milo showed or the LMS store. A "yes" only ever runs the exact request
// Milo asked about; it never posts or submits (those stay behind the student's own click).
import { askFor, resolveClass, type ClassContext, type ClassId, type ClassLike } from "./classResolve";

export const IDLE_MS = 20 * 60e3;
/** A question Milo asked is only answered by "yes" / "the second one" for this long. */
export const PENDING_MS = 3 * 60e3;
/** A question about doing something (writing a draft, replacing one): a "yes" only counts for a minute. */
export const WRITE_PENDING_MS = 60e3;
/** A list, item or class is "the one" only this long after it was shown or talked about. Older: Milo asks. */
export const FOCUS_MS = 5 * 60e3;
const MAX_TURNS = 8;
const TURN_CHARS = 300;
const MAX_LIST = 25;
const MAX_ACTIONS = 6;

/** A thing Milo showed or talked about: an assignment, quiz, discussion, grade row, or a class (kind "class"). */
export type Entity = { title: string; id?: string | number | null; courseId?: ClassId | null; course?: string | null; kind?: string | null; due?: string | null };
export type DocKind = "doc" | "worksheet" | "guide" | "draft" | "paper";
export type Turn = { who: "student" | "milo"; text: string; at: number };
/** `checking`: items in the list's range whose status was still being checked (not in `total`): the total is then not
 *  the whole count. */
export type ListShown = { kind: "due" | "rows"; items: Entity[]; total: number; checking?: number; days?: number | null; at: number };
/** Milo's open question. `ask` is the request to run once it's answered: "{ref}" marks where the answer goes. */
export type Pending = { question: string; kind: "choose" | "confirm"; options: Entity[]; ask: string; yes?: string | null; swapFrom?: ClassId | null; writeOk?: boolean; at: number };
export type ConvoSnapshot = {
  turns: Turn[];
  course: { id: ClassId; name: string | null; at: number } | null;
  prevCourse: { id: ClassId; name: string | null; at: number } | null;
  item: (Entity & { at: number }) | null;
  doc: { kind: DocKind; title: string; url?: string | null; at: number } | null;
  list: ListShown | null;
  pending: Pending | null;
  /** The last real request (after resolving it), and the item it was about: what a correction re-runs. */
  lastAsk: { text: string; item: Entity | null; label: string | null; at: number } | null;
  actions: { what: string; at: number }[];
  /** Something was in play but went stale (too old to bind to): Milo asks instead of guessing. */
  stale: { list: boolean; item: boolean };
};

const empty = (): ConvoSnapshot => ({ turns: [], course: null, prevCourse: null, item: null, doc: null, list: null, pending: null, lastAsk: null, actions: [], stale: { list: false, item: false } });
const clip = (s: string, n = TURN_CHARS) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const sameId = (a: ClassId | null | undefined, b: ClassId | null | undefined) => a != null && b != null && String(a) === String(b);

export function makeConvo(opts: { idle?: number; pendingMs?: number; focusMs?: number } = {}) {
  const idle = opts.idle ?? IDLE_MS;
  const pendingMs = opts.pendingMs ?? PENDING_MS;
  const focusMs = opts.focusMs ?? FOCUS_MS;
  let s = empty();
  let touched = 0;
  /** Idle too long: everything goes (a new study session starts fresh). Only the student's turns and what is
   *  shown or talked about count as activity; Milo talking (a proactive nudge) or acting never keeps it alive. */
  const live = (at: number, active = true) => {
    if (touched && at - touched > idle) s = empty();
    if (active || !touched) touched = Math.max(touched, at);
    return s;
  };
  const api = {
    heard(text: string, at = Date.now()) {
      const st = live(at);
      if (clip(text)) st.turns = [...st.turns, { who: "student" as const, text: clip(text), at }].slice(-MAX_TURNS);
    },
    said(text: string, at = Date.now()) {
      const st = live(at, false);
      if (clip(text)) st.turns = [...st.turns, { who: "milo" as const, text: clip(text), at }].slice(-MAX_TURNS);
    },
    /** The class (and optionally the assignment) now in focus. The one before it is kept for "the other class". */
    focusClass(id: ClassId | null | undefined, name: string | null = null, item: string | Entity | null = null, at = Date.now()) {
      if (id == null) return;
      const st = live(at);
      if (st.course && !sameId(st.course.id, id)) st.prevCourse = st.course;
      st.course = { id, name: name ?? (st.course && sameId(st.course.id, id) ? st.course.name : null), at };
      if (item) st.item = { ...(typeof item === "string" ? { title: item } : item), courseId: id, at };
      else if (st.item && !sameId(st.item.courseId, id)) st.item = null;
    },
    focusItem(e: Entity, at = Date.now()) {
      const st = live(at);
      if (e.courseId != null) api.focusClass(e.courseId, e.course ?? null, null, at);
      st.item = { ...e, at };
    },
    focusDoc(kind: DocKind, title: string, url: string | null = null, at = Date.now()) {
      live(at).doc = { kind, title: clip(title, 120), url, at };
    },
    /** A list Milo showed (in order). `total` is the whole count when the card shows only the first few. */
    showed(l: { kind: ListShown["kind"]; items: Entity[]; total?: number; checking?: number; days?: number | null }, at = Date.now()) {
      const items = l.items.filter((x) => x && clip(x.title)).slice(0, MAX_LIST);
      const checking = Math.max(0, Math.floor(Number(l.checking) || 0));
      // a list with nothing known yet but some still being checked is still the last list ("3 still being checked")
      live(at).list = items.length || checking ? { kind: l.kind, items, total: Math.max(l.total ?? items.length, items.length), ...(checking ? { checking } : {}), days: l.days ?? null, at } : null;
    },
    /** Milo's question. It doesn't count as activity: only the student's answer keeps the session going. */
    ask(p: Omit<Pending, "at">, at = Date.now()) {
      live(at, false).pending = { ...p, at };
    },
    clearPending() {
      s.pending = null;
    },
    /** The list was just used ("the second one"): it stays "the list" a while longer. */
    touchList(at = Date.now()) {
      if (live(at).list) s.list = { ...s.list!, at };
    },
    setLastAsk(text: string, item: Entity | null = null, label: string | null = null, at = Date.now()) {
      live(at).lastAsk = { text: clip(text), item, label, at };
    },
    /** Something Milo really did (filled a worksheet, drafted or posted, opened an assignment). */
    did(what: string, at = Date.now()) {
      const st = live(at, false);
      if (clip(what)) st.actions = [...st.actions, { what: clip(what, 200), at }].slice(-MAX_ACTIONS);
    },
    snapshot(at = Date.now()): ConvoSnapshot {
      if (touched && at - touched > idle) s = empty();
      const out = { ...s, stale: { list: false, item: false } };
      const old = (x: { at: number } | null) => !!x && at - x.at > focusMs;
      if (out.pending && at - out.pending.at > (out.pending.writeOk ? WRITE_PENDING_MS : pendingMs)) out.pending = null;
      if (old(out.list)) (out.list = null), (out.stale.list = true);
      if (old(out.item)) (out.item = null), (out.stale.item = true);
      if (old(out.course)) (out.course = null), (out.stale.item = true);
      if (old(out.prevCourse)) out.prevCourse = null;
      if (old(out.lastAsk)) out.lastAsk = null;
      out.actions = out.actions.filter((a) => at - a.at <= idle);
      return out;
    },
    /** For the class resolver: the class (and assignment) just talked about. */
    classContext(at = Date.now()): ClassContext {
      const st = api.snapshot(at);
      if (!st.course) return {};
      const item = st.item && sameId(st.item.courseId, st.course.id) ? st.item.title : null;
      return item ? { recentCourseId: st.course.id, recentItem: item } : { recentCourseId: st.course.id };
    },
    /** Signed out, or someone else on this Mac. */
    forget() {
      s = empty();
      touched = 0;
    },
  };
  return api;
}
export type Convo = ReturnType<typeof makeConvo>;

/** The one conversation for this Milo (main process). */
export const convo = makeConvo();

// ---------- what the AI sees ----------
const ago = (at: number, now: number) => {
  const m = Math.round((now - at) / 60e3);
  return m < 1 ? "just now" : `${m} min ago`;
};
export const labelOf = (e: Entity) => `${e.title}${e.course ? ` (${e.course})` : ""}`;

/** For the chat reply: what Milo really did and what's in focus, so he never says "nothing was done" after a
 *  sweep, and never claims something that isn't here. */
export function convoPrompt(st: ConvoSnapshot, now = Date.now()): string {
  const lines: string[] = [];
  if (st.actions.length) lines.push(`What you (Milo) already did in this session, recorded by the app (true, even if the chat below doesn't show it): ${st.actions.map((a) => `${a.what} (${ago(a.at, now)})`).join("; ")}. If they ask whether you did it, say so plainly.`);
  const focus = [st.course?.name ? `class ${st.course.name}` : "", st.item ? `"${st.item.title}"` : "", st.doc ? `the ${st.doc.kind} "${st.doc.title}"` : ""].filter(Boolean);
  if (focus.length) lines.push(`You were just talking about: ${focus.join(", ")}.`);
  if (st.list) lines.push(`The last list you showed (${st.list.total} ${st.list.checking ? `known so far, plus ${st.list.checking} still being checked: never call ${st.list.total} the full count` : "in all"}): ${st.list.items.slice(0, 8).map((e, i) => `${i + 1}. ${labelOf(e)}`).join("; ") || "none known yet"}.`);
  return lines.length ? `\n${lines.join("\n")}` : "";
}

/** For the router: one short line about what's in play. */
export function routeLine(st: ConvoSnapshot, now = Date.now()): string {
  const parts: string[] = [];
  if (st.actions.length) parts.push(`Milo just did: ${st.actions.slice(-2).map((a) => a.what).join("; ")} (${ago(st.actions[st.actions.length - 1].at, now)}).`);
  if (st.item || st.course) parts.push(`The student was just talking about ${st.item ? `"${st.item.title}"${st.course?.name ? ` in ${st.course.name}` : ""}` : st.course!.name ?? "a class"}.`);
  if (st.list) parts.push(`Milo just showed a list of ${st.list.total}${st.list.checking ? ` (${st.list.checking} more still being checked)` : ""}: ${st.list.items.slice(0, 5).map((e, i) => `${i + 1}. ${e.title}`).join("; ") || "none known yet"}.`);
  return parts.join(" ");
}

// ---------- resolving references ----------
export type Resolution =
  /** Nothing to resolve: route the words as they are. */
  | { kind: "none" }
  /** The same request with the reference made explicit (what the router and answerers get). */
  | { kind: "rewrite"; text: string; why: "yes" | "choice" | "ordinal" | "pronoun" | "other" | "class_switch" | "correction" | "list_again"; item?: Entity | null; courseId?: ClassId | null; label?: string | null }
  /** More than one thing fits (or nothing does): Milo asks this instead of guessing. */
  | { kind: "clarify"; text: string; options: Entity[]; ask: string; swapFrom?: ClassId | null }
  /** A plain answer with nothing to run ("no" to Milo's own question). */
  | { kind: "reply"; text: string };

const norm = (said: string) =>
  said
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/^(?:hey |ok |okay )?milo[,.!]?\s*/, "")
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
const YES = /^(?:yes|yeah|yea|yep|yup|ya|sure|ok|okay|correct|right|do it|go ahead|please do|sounds good|that one|yes please|yeah do it|yes do it)(?: please| thanks| thank you)?$/;
const NO = /^(?:no|nope|nah|not that|cancel|never ?mind|nvm|don'?t|no thanks|no thank you|forget it)$/;
/** Also "no" to "Which one?" only (never to a yes / no question). */
const NONE_OF = /^(?:none(?: of (?:those|them|these))?|neither(?: one)?|not any of those)$/;
const ORD_WORDS: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, sixth: 6, "6th": 6, seventh: 7, "7th": 7, eighth: 8, "8th": 8, ninth: 9, "9th": 9, tenth: 10, "10th": 10, last: -1 };
const ORD_NOUN = "one|assignment|item|thing|quiz|class|course|option|discussion|lab|essay|test|exam|paper|project|homework";
/** "the second one", "the last assignment", "2nd one". Never "the first problem" or "the first 5" (worksheets). */
const ORDINAL = new RegExp(String.raw`\b(the\s+)?(${Object.keys(ORD_WORDS).join("|")})(\s+(?:${ORD_NOUN}))?\b(?!\s*(?:\d|problem|question|page|step|part|paragraph|sentence|line|few|half|time|of\b))`);
const OTHER = new RegExp(String.raw`\bthe other (${ORD_NOUN}|ones?)\b`);
/** A list follow-up with no new window: "list them all", "how many is that", "what else". Same list, same count. */
const AGAIN =
  /^(?:(?:can you|could you|pls|please|just|ok|okay|and|so|wait)\s+)*(?:(?:list|show|tell|read|give)(?: me)?(?: all)? (?:them|those|all of (?:them|those)|them all|the rest|the others|the other ones|the full list|the whole list|everything you (?:found|listed|said))|(?:what|which) (?:are|were) (?:they|those|the rest|the others|the other \w+)|how many(?: (?:is that|are there|is it|things|items|assignments|total|in total))*|what else|the rest|all of them|what are the other(?: \d+| ones)?(?: things)?)(?: again| please| total| in total)?$/;
const WINDOW = /\b(today|tonight|tomorrow|this week|next week|this month|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|days?|weeks?|month)\b/;
/** A question about class data that may point at the thing just talked about. */
const DATA = /\b(due|grades?|graded|scores?|points?|worth|weighted|weight|rubric|late|feedback|instructions|submitted|turned in|turn it in|deadline|time limit|attempts?|covers?|how long|when'?s)\b/;
const PRONOUN = /\b(it|that|this|that one|this one)\b(?! (?:week|weekend|month|semester|term|year|class|course)\b)/;
/** "..., that's it" / "that's all" closing a line: a sign-off, not a pointer at an item. */
const CLOSER = /\bthat(?:'?s| is) (?:it|all)$/;
const LIST_ASK = /\b(?:list|show|give|tell|read|name|say)\b|\bwhat(?:'?s)?\b.*\bdue\b/;
const ALL_WORD = /\b(?:everything|every (?:single )?one|each one|(?:whole|full) list|(?<!\b(?:at|that'?s|that is) )all)\b/;
/** A list ask's own wording, taken out before looking for a pointer. The sign-off closing the line: */
const LIST_CLOSER = /\bthat(?:'?s| is) (?:it|all)(?:[ ,.!]+(?:i (?:want|need)|please|thanks|thank you))*$/;
/** "all of it" as the thing listed (not "for all of it"), and only where it ends its clause: in "all of that
 *  rubric" the "that" belongs to the next word. */
const ALL_OF = /(?<!\b(?:for|on|about|in|of|with) )\b(?:all of (?:it|that|them)|them all|any of it)(?=$| ?[,.?!;:–—]| -|- | (?:that(?:'?s| is| are| i have) )?due\b)/g;
/** "everything that's due", "the ones that i have due" (never "when is that due"). */
const THAT_IS_DUE = /\b(everything|all|every (?:single )?one|each one|ones|list|stuff|things|work|assignments) that(?:'?s| is| are| i have) due\b/g;
/** "..., can you do that" ending the line points at the request, not at an item. Only as its own last clause, right
 *  after punctuation: in "so i can do it" the "it" is real. (A hyphen inside a word, "re-do it", is not a dash.) */
const REQUEST_TAIL = /(?:[,.?!;:–—]| -|- ) ?(?:i need it|(?:just )?do it|can you do that|just do that|please do that)(?:[ ,.?!]+(?:please|thanks|now))?$/;
/** Is there a real "it" / "that" / "this" about one item? "list everything due, that's it" has none, so there is no
 *  "Which one?" to ask; "show me all the points for that" still has one. */
const pointsAtOne = (t: string) =>
  PRONOUN.test(
    LIST_ASK.test(t) && ALL_WORD.test(t)
      ? t.replace(LIST_CLOSER, "").replace(REQUEST_TAIL, "").replace(ALL_OF, "all").replace(THAT_IS_DUE, "$1")
      : t.replace(CLOSER, ""),
  );
const SWITCH = /^(?:(?:and|so|ok|okay|now)\s+)?(?:what about|how about|what abt|same (?:thing )?for|do the same for|and for|and in|and)\s+(?:for\s+|in\s+)?(?:my\s+|the\s+)?(.{2,60}?)(?:\s+(?:class|course|one|instead|too|then))?$/;
const CORRECT = /^(?:(?:no|nah|nope|wait|sorry|oops|actually|not that one|wrong (?:one|class))[ ,!.-]+)+(?:(?:i|i'?d) (?:meant|mean|said|wanted)\s+)?(?:the\s+|my\s+|for\s+|in\s+)?(.{2,60}?)(?:\s+(?:one|class|course))?(?:\s+(?:instead|not\s+.+|please))?$|^(?:i meant|i mean)\s+(?:the\s+|my\s+|for\s+|in\s+)?(.{2,60}?)(?:\s+(?:one|class|course))?$|^not\s+(?:the\s+)?[\w ]{2,30}?[, ]+(?:the\s+|my\s+)?(.{2,60}?)(?:\s+(?:one|class|course))?$/;

/** Words after "no," / "and" / "what about" that are chatter, not a class or an item. */
const CHATTER = /^(?:thanks|thank you|thx|then|so|also|that|this|it|them|ok|okay|good|fine|cool|great|i'?m good|im good|i'?m ok|never ?mind|worries|problem|what|way|sure|yeah|yes|nothing|all good|nah|no|stop|wait|later|more)\b/;
/** What a switch or correction points at ("what about bio" -> "bio"), or null for chatter ("no thanks", "and then"). */
function switchTarget(t: string): { x: string; correction: boolean } | null {
  const sw = t.match(CORRECT) ?? t.match(SWITCH);
  if (!sw) return null;
  const x = (sw[1] ?? sw[2] ?? sw[3] ?? "").trim();
  if (!x || CHATTER.test(x) || x.split(" ").length > 5 || DATA.test(x) || /\b(it|that|this|them)\b/.test(x)) return null;
  return { x, correction: CORRECT.test(t) };
}
/** A question that only reads class data (grades, due dates, the syllabus, counts): safe to re-run for another
 *  class or on a "yes". An allowlist: it must be asked as a question ("what / when / how / which / is / did I /
 *  show me / tell me / list"), be about class data, and carry no verb that does something. Writing, completing,
 *  answering, uploading, handing in, saving, adding, emailing, generating, starting, posting never is. */
const ASKS = /^(?:(?:and|so|ok|okay|wait|also|then|but|hey|um|uh)\s+)*(?:what'?s|whats|what|when'?s|when|where'?s|where|how'?s|how|which|who|is|are|am|was|were|did|does|do i have|do i|have i|has|any|show(?: me)?|tell me|list|read me|give me)\b/;
const READS = /\b(due|grades?|graded|scores?|quiz|quizzes|exam|test|midterm|final|assignments?|lab|essay|discussions?|syllabus|policy|late|missing|submitted|feedback|rubric|worth|points|average|passing|doing|class|course|anything|how many)\b/;
const WRITES =
  /\b(write|draft|do it|do my|do the|start|begin|post|submit|reply|respond|fill|make|finish|work on|open|take|help me|study|prep|practice|redo|rewrite|tackle|turn (?:it |this |that )?in|hand (?:it |this |that )?in|send|edit|create|plan|complete|answer|solve|upload|save|add|email|e-mail|message|text|generate|delete|remove|drop|book|schedule|remind|grade (?:my|the|this|it|these|those|our)|tell (?:my|the|him|her|them)|ask (?:my|the|him|her))\b/;
export const readOnly = (text: string) => {
  const t = norm(text);
  // "did I submit the lab", "have I posted in psych": asking about the student's own past action is a read
  const w = t.replace(/\b(?:did|didn'?t|have|haven'?t|has|hasn'?t) (?:i|my [a-z0-9 ]{1,20}?|the [a-z0-9 ]{1,20}?) (?:already |actually |ever |even )?[a-z]+/g, " ");
  return ASKS.test(t) && READS.test(t) && !WRITES.test(w);
};
/** "start / open <item>": in the app this only shows the how-do-you-want-it card (nothing written). A correction
 *  ("no, the calc one") may re-run it for the right item; a class switch never does. */
const SAFE_START = /^(?:let'?s |ok(?:ay)? |can you |help me )?(?:start|begin|open|work on|tackle|get started on)\b/;

/** Does resolving `said` need the student's class list? (So the LMS is only asked when it can matter.) */
export function needsCourses(said: string, st: ConvoSnapshot): boolean {
  const t = norm(said);
  return !!switchTarget(t) || OTHER.test(t) || (!!st.pending && st.pending.kind === "choose") || (DATA.test(t) && PRONOUN.test(t));
}

const ordinalIn = (t: string): { n: number; phrase: string } | null => {
  const m = t.match(ORDINAL);
  if (!m) return null;
  // "the second" / "second one" / a whole answer "second": a reference. "first" alone inside a sentence: not.
  if (!m[1] && !m[3] && t !== m[2]) return null;
  return { n: ORD_WORDS[m[2]], phrase: m[0] };
};
const pick = (items: Entity[], n: number) => (n === -1 ? items[items.length - 1] : items[n - 1]) ?? null;
const KIND_WORD = /^(assignment|quiz|lab|report|essay|discussion|exam|test|project|paper|reading|journal|reflection)s?$/;
const titleWords = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^(the|and|for|one|class|course|due|week|chapter|part|unit|module)$/.test(w));
/** Which of these does `t` name by its own words ("the rock cycle one", "the essay one")? A kind word ("essay",
 *  "quiz") counts less than a word of the title's own, so "the quiz one" with two quizzes stays a tie. */
function byWords<E extends Entity>(t: string, items: E[]): E[] {
  const said = new Set(titleWords(t));
  const scored = items.map((e) => ({ e, n: titleWords(e.title).filter((w) => said.has(w)).reduce((a, w) => a + (KIND_WORD.test(w) ? 1 : 2), 0) }));
  const best = Math.max(0, ...scored.map((x) => x.n));
  return best ? scored.filter((x) => x.n === best).map((x) => x.e) : [];
}
/** Classes from options or the course list, as the class resolver wants them. */
const asClass = (e: Entity): ClassLike => ({ id: e.courseId ?? e.title, name: e.title, short: e.title });
const nameOf = (c: ClassLike) => c.short || c.name;
const clarifyOf = (options: Entity[], ask: string, lead = "", swapFrom: ClassId | null = null): Resolution => ({
  kind: "clarify",
  text: `${lead}${options.length ? askWhich(options) : "Which one do you mean? Say its name."}`.trim(),
  options: options.slice(0, 3),
  ask,
  swapFrom,
});
export const askWhich = (options: Entity[]) => {
  const n = options.slice(0, 3).map((e) => e.title);
  return n.length === 1 ? `Do you mean ${n[0]}?` : `Which one: ${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}?`;
};
/** Put the answer into the request Milo was holding: at "{ref}", or after it. */
const fill = (ask: string, label: string) => (ask.includes("{ref}") ? ask.replace("{ref}", label) : `${ask} (${label})`);

/** The same request about another class: the words that named the old class swapped for the new one's name. */
export function swapClass<C extends ClassLike>(text: string, from: ClassId | null, to: C, courses: C[]): string {
  const toks = text.split(/\s+/);
  const names = (s: string) => {
    const r = resolveClass(s, courses);
    return !r.ambiguous && r.course && r.confidence >= 0.75 && (from == null || sameId(r.course.id, from)) && !sameId(r.course.id, to.id);
  };
  const old = courses.find((c) => sameId(c.id, from));
  const oldWords = new Set(`${old?.name ?? ""} ${old?.short ?? ""} ${old?.code ?? ""}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2));
  /** The first of two words is part of the class's name ("general psychology", "math 10524"), not "next math". */
  const partOf = (w: string) => { const x = w.toLowerCase().replace(/[^\w-]/g, ""); return oldWords.has(x) || names(x); };
  const out: string[] = [];
  let swapped = false;
  for (let i = 0; i < toks.length; i++) {
    const two = i + 1 < toks.length ? `${toks[i]} ${toks[i + 1]}` : "";
    if (two && names(two) && partOf(toks[i])) {
      if (!swapped) out.push(nameOf(to));
      swapped = true;
      i++;
    } else if (names(toks[i].replace(/[^\w-]/g, ""))) {
      if (!out.length || out[out.length - 1] !== nameOf(to)) out.push(nameOf(to) + (toks[i].match(/[?.!,]+$/)?.[0] ?? ""));
      swapped = true;
    } else out.push(toks[i]);
  }
  return swapped ? out.join(" ") : `${text.replace(/[?.!]+$/, "")} (${nameOf(to)})`;
}

/** Resolve what `said` points at, from the conversation alone (no AI). `local`: the screen already has its own
 *  question up (Milo's buttons, the radar card, a problem set waiting): those answer it, not this. */
export function resolveRefs<C extends ClassLike>(said: string, st: ConvoSnapshot, courses: C[], opts: { local?: boolean } = {}): Resolution {
  const t = norm(said);
  if (!t || opts.local || t.length > 200) return { kind: "none" };
  const orig = said.trim().replace(/\s+/g, " ");
  /** Swap a phrase found in the normalized words, in the student's own words when it's there. */
  const put = (phrase: string, label: string) => {
    const at = orig.toLowerCase().replace(/[’']/g, "'").indexOf(phrase);
    return at >= 0 ? orig.slice(0, at) + label + orig.slice(at + phrase.length) : t.replace(phrase, label);
  };
  const courseOf = (id: ClassId | null | undefined) => courses.find((c) => sameId(c.id, id)) ?? null;

  // 1. Milo's own question: "yes" / "no" / "the second one" / "the stats one"
  const p = st.pending;
  if (p) {
    // a "yes" only runs a write (a draft, a start) when Milo asked about exactly that, and within the minute
    const yesOk = (req: string) => readOnly(req) || !!p.writeOk;
    if (p.kind === "confirm") {
      if (YES.test(t) && p.yes && yesOk(p.yes)) return { kind: "rewrite", text: p.yes, why: "yes", item: p.options[0] ?? null };
      if (NO.test(t)) return { kind: "reply", text: "Okay, I won't." };
    } else {
      if (NO.test(t) || NONE_OF.test(t)) return { kind: "reply", text: "Okay." };
      const ord = ordinalIn(t) ?? (t.match(/^(?:number |#)?(\d{1,2})$/) ? { n: Number(t.match(/(\d{1,2})$/)![1]), phrase: t } : null);
      let hits: Entity[] = ord ? [pick(p.options, ord.n)].filter((x): x is Entity => !!x) : [];
      if (!hits.length && YES.test(t) && p.options.length === 1 && yesOk(p.ask)) hits = [p.options[0]];
      if (!hits.length) {
        const classes = p.options.filter((o) => o.kind === "class");
        if (classes.length) {
          const r = resolveClass(t, classes.map(asClass));
          hits = r.course ? classes.filter((o) => sameId(o.courseId ?? o.title, r.course!.id)) : r.ambiguous ? classes.filter((o) => r.options.some((c) => sameId(c.id, o.courseId ?? o.title))) : [];
        }
        if (!hits.length) hits = byWords(t, p.options);
      }
      if (hits.length === 1) {
        const o = hits[0];
        if (o.kind === "class") {
          const to = courseOf(o.courseId) ?? (asClass(o) as C);
          const text = p.swapFrom != null ? swapClass(p.ask, p.swapFrom, to, courses.length ? courses : [to]) : fill(p.ask, nameOf(to));
          return { kind: "rewrite", text, why: "choice", courseId: o.courseId ?? null };
        }
        return { kind: "rewrite", text: fill(p.ask, labelOf(o)), why: "choice", item: o, label: labelOf(o) };
      }
      if (hits.length > 1) return clarifyOf(hits, p.ask, "", p.swapFrom ?? null);
    }
  }

  const list = st.list && (!st.doc || st.list.at >= st.doc.at) ? st.list : null; // a worksheet opened after the list owns "the second one"

  // 2. "list them all", "how many is that": the same list, same window, so the count can't shift
  if (st.list?.kind === "due" && AGAIN.test(t) && !WINDOW.test(t)) {
    const d = st.list.days;
    const text = d === 0 ? "what's due today" : d === 1 ? "what's due tomorrow" : d != null && d <= 7 ? "what's due this week" : d != null && d <= 14 ? "what's due next week" : "what's due";
    return { kind: "rewrite", text, why: "list_again" };
  }

  // 3. switching class or correcting: "what about bio", "no, the stats one", "wait i meant english", "not calc, english"
  const sw = switchTarget(t);
  if (sw) {
    const { x, correction } = sw;
    {
      // a thing from the last list, by its class or its own words ("the stats one", "the rock cycle one")
      const r = courses.length ? resolveClass(x, courses) : null;
      if (list && (correction || /\bone$/.test(t))) {
        const inClass = r?.course ? list.items.filter((e) => sameId(e.courseId, r.course!.id)) : [];
        const hits = inClass.length ? inClass : byWords(x, list.items);
        const last = st.lastAsk;
        if (hits.length === 1 && last?.label) return { kind: "rewrite", text: last.text.replace(last.label, labelOf(hits[0])), why: "correction", item: hits[0], label: labelOf(hits[0]) };
        if (hits.length > 1 && last?.label) return clarifyOf(hits, last.text.replace(last.label, "{ref}"));
      }
      if (r?.ambiguous) {
        const opts = r.options.map((c) => ({ title: nameOf(c), courseId: c.id, kind: "class" }));
        return st.lastAsk && readOnly(st.lastAsk.text) ? clarifyOf(opts, st.lastAsk.text, "", st.course?.id ?? null) : { kind: "none" };
      }
      if (r?.course && st.lastAsk && readOnly(st.lastAsk.text) && !sameId(r.course.id, st.course?.id)) {
        return { kind: "rewrite", text: swapClass(st.lastAsk.text, st.course?.id ?? null, r.course, courses), why: correction ? "correction" : "class_switch", courseId: r.course.id };
      }
    }
  }

  // 4. "the second one": the list Milo just showed
  const ord = ordinalIn(t);
  if (ord && !list && st.stale.list) return clarifyOf([], t.replace(ord.phrase, "{ref}")); // the list is old: ask, don't bind
  if (ord && list) {
    const e = pick(list.items, ord.n);
    if (!e) return clarifyOf(list.items, t.replace(ord.phrase, "{ref}"), `I only listed ${list.items.length}. `);
    return { kind: "rewrite", text: put(ord.phrase, labelOf(e)), why: "ordinal", item: e, label: labelOf(e) };
  }

  // 5. "the other one / the other class"
  const oth = t.match(OTHER);
  if (oth) {
    const classWord = /^(class|course)$/.test(oth[1]);
    if (!classWord && list && list.items.length >= 2) {
      const rest = list.items.filter((e) => !(st.item && e.title === st.item.title));
      if (rest.length === 1) return { kind: "rewrite", text: put(oth[0], labelOf(rest[0])), why: "other", item: rest[0], label: labelOf(rest[0]) };
      return clarifyOf(rest, t.replace(oth[0], "{ref}"));
    }
    if (st.prevCourse && st.course && !sameId(st.prevCourse.id, st.course.id)) {
      const to = courseOf(st.prevCourse.id) ?? ({ id: st.prevCourse.id, name: st.prevCourse.name ?? "the other class" } as C);
      if (/^(?:and |what about |how about )?(?:for |in )?the other (?:one|class|course)$/.test(t) && st.lastAsk && readOnly(st.lastAsk.text)) return { kind: "rewrite", text: swapClass(st.lastAsk.text, st.course.id, to, courses), why: "other", courseId: to.id };
      return { kind: "rewrite", text: put(oth[0], nameOf(to)), why: "other", courseId: to.id };
    }
    return clarifyOf([], t.replace(oth[0], "{ref}"));
  }

  // 6. "when is it due", "what's that worth": the thing just talked about (never a doc that's open since)
  if (DATA.test(t) && pointsAtOne(t)) {
    if (courses.length) {
      const r = resolveClass(t, courses);
      if (r.course || r.ambiguous) return { kind: "none" }; // a class is named: nothing to fill in
    }
    const fresher = (a: number) => !st.doc || a >= st.doc.at;
    if (list && list.items.length >= 2 && (!st.item || st.item.at < list.at) && fresher(list.at)) return clarifyOf(list.items, `${orig} ({ref})`);
    if (st.item && fresher(st.item.at)) return { kind: "rewrite", text: `${orig} (${labelOf(st.item)})`, why: "pronoun", item: st.item, label: labelOf(st.item) };
    if (st.course?.name && fresher(st.course.at)) return { kind: "rewrite", text: `${orig} (${st.course.name})`, why: "pronoun", courseId: st.course.id };
    if (!list && !st.item && !st.course && (st.stale.item || st.stale.list)) return clarifyOf([], `${orig} ({ref})`); // what "it" was is old now
  }
  return { kind: "none" };
}

/** One student turn, start to finish: record it, resolve it, keep the state in step. The LMS class list is only
 *  read when the words could need it. */
export async function resolveTurn<C extends ClassLike>(c: Convo, said: string, getCourses: () => Promise<C[]>, opts: { local?: boolean; at?: number } = {}): Promise<Resolution> {
  const at = opts.at ?? Date.now();
  c.heard(said, at);
  const st = c.snapshot(at);
  const courses = !opts.local && needsCourses(said, st) ? await getCourses().catch(() => [] as C[]) : [];
  const r = resolveRefs(said, st, courses, opts);
  if (r.kind === "clarify") {
    c.ask({ question: r.text, kind: "choose", options: r.options, ask: r.ask, swapFrom: r.swapFrom ?? null }, at);
    return r;
  }
  if (!opts.local) c.clearPending();
  if (r.kind === "rewrite") {
    if (r.item) c.focusItem(r.item, at);
    else if (r.courseId != null) c.focusClass(r.courseId, nameOf(courses.find((x) => sameId(x.id, r.courseId)) ?? { id: r.courseId, name: "" }) || null, null, at);
  }
  if (r.kind === "rewrite" && r.item && st.list?.items.some((e) => e.title === r.item!.title)) c.touchList(at);
  const final = r.kind === "rewrite" ? r.text : said;
  const itemStart = r.kind === "rewrite" && !!r.label && SAFE_START.test(norm(final));
  if (r.kind !== "reply" && (readOnly(final) || itemStart)) c.setLastAsk(final, r.kind === "rewrite" ? r.item ?? null : null, r.kind === "rewrite" ? r.label ?? null : null, at);
  return r;
}

/** When a feature asks "Which class: A or B?", the next answer binds to it. `write`: the request writes
 *  something (a draft), so a bare "yes" only counts for a minute. */
export function askedWhichClass<C extends ClassLike>(c: Convo, question: string, options: C[], ask: string, write = false) {
  c.ask({ question, kind: "choose", options: options.map((o) => ({ title: nameOf(o), courseId: o.id, kind: "class" })), ask, writeOk: write });
}

/** Marks the one request that may replace an open, unposted draft: Milo asked, the student said yes. */
export const REPLACE_DRAFT = "(replace my open draft)";
/** An open draft is never replaced silently: Milo asks first, and only his yes (within a minute) replaces it. */
export function draftReplaceAsk(c: Convo, topic: string, ask: string, at = Date.now()): string {
  const question = `Your draft for “${topic}” isn't posted yet. Want me to replace it with a new one?`;
  c.ask({ question, kind: "confirm", options: [], ask: "", yes: `${wantsReplace(ask).ask} ${REPLACE_DRAFT}`, writeOk: true }, at);
  return question;
}
export const wantsReplace = (ask: string) => {
  const i = ask.indexOf(REPLACE_DRAFT);
  return i < 0 ? { replace: false, ask } : { replace: true, ask: (ask.slice(0, i) + ask.slice(i + REPLACE_DRAFT.length)).replace(/\s+/g, " ").trim() };
};
export { askFor };
