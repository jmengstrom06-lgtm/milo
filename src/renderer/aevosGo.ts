// Milo moving around in Aevos (the Home window) for the student: open a class, a new chat in it, a past chat, their own
// screen, or a page. Only moving and opening. Deleting, leaving, inviting, sending and settings stay the student's own click.
// (Dec 28 2026: "open up home page and go to <a class>. Project and open a Chat?", by voice, went to the computer agent,
// which tried D2L in Chrome over and over.)
//
// Two steps, both pure (tests/aevosGo.test.ts). aevosLocal reads a clear line on the Mac, or says null and the AI router
// decides (kind "aevos" in src/main/brain.ts). resolveGo turns the words into one real place, or one short question: two
// classes that fit, or none, is never a guess. App.tsx then sends the place to Home, and HomeApp.tsx goes there.
import { resolveClass } from "../main/classResolve";
import { AEVOS_PLACES, type AevosPlace } from "../main/aevosPlaces";
import { classOfChat, findChats, has, newest, type PastChat } from "./home/base/chats";

export type GoClass = { id: string; name: string; code?: string };
/** Where they want to go, in their own words. chat: "last", or what it was about. */
export type AevosGo = { place: AevosPlace; cls?: string; chat?: string };
/** The same as one real place: what Home is told. */
export type AevosTo = { place: AevosPlace; classId?: string; chatId?: string };
export type Resolved = { ok: true; to: AevosTo; say: string } | { ok: false; ask: string; options: { label: string; go: AevosGo; to?: AevosTo }[] };

const low = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[’‘]/g, "'").replace(/&/g, " and ");
const plain = (s: string) => low(s).replace(/[^a-z0-9]+/g, " ").trim();
const DIGIT: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", i: "1", ii: "2", iii: "3", iv: "4" };
/** "Calculus II", "calculus two" and "calculus 2" are the same name. */
const named = (s: string) => plain(s).split(" ").map((w, i) => (i ? DIGIT[w] ?? w : w)).join(" ");

// ---------- which class ----------
const SMALL = new Set("the my our a an to of in for on and with class course project page section".split(" "));
const asClass = (c: GoClass) => ({ id: c.id, name: c.name, short: c.name, code: c.code ?? "", subject: (c.code ?? "").match(/^\s*([A-Za-z]{2,5})\s*-?\s*\d/)?.[1] ?? "", c });
/** Every word they said belongs to this class ("criminal justice" does, "criminal justice study guide" does not). */
const covers = (said: string, c: GoClass): boolean => {
  const own = new Set(named(`${c.name} ${c.code ?? ""}`).split(" "));
  return named(said).split(" ").filter((w) => w && !SMALL.has(w)).every((w) => own.has(w) || (w.length >= 4 && [...own].some((o) => o.startsWith(w))) || !!resolveClass(w, [asClass(c)]).course);
};
/** The classes these words fit: one is the answer, more is a question, none is not one of theirs. */
export function classesFor(said: string, classes: GoClass[]): GoClass[] {
  const t = named(said);
  if (!t) return [];
  const same = classes.filter((c) => named(c.name) === t || (!!c.code && plain(c.code).replace(/ /g, "") === t.replace(/ /g, "")));
  if (same.length) return same;
  const r = resolveClass(said, classes.map(asClass));
  const hit = (r.course ? [r.course] : r.ambiguous ? r.options : []).map((x) => x.c).filter((c) => covers(said, c));
  if (r.ambiguous || r.course) return hit;
  // only a word many names share ("the introduction one"): every class that has all of it
  const words = t.split(" ").filter((w) => !SMALL.has(w) && w.length > 3);
  return words.length ? classes.filter((c) => covers(said, c) && words.every((w) => plain(c.name).split(" ").includes(w))) : [];
}

// Words that open something else when they stand alone ("open music", "open study"), even when a class is called that.
const ALSO_APPS = new Set("music notes note study sketch sheet sheets planner pocket photos photo maps news books calendar mail messages numbers pages preview reminders weather stocks home photoshop illustrator python arc word reading readings lecture lab history health podcasts tv".split(" "));
/** Said well enough to open it with nothing else in the line: its whole name or code, or two words of it. One word of a longer
 *  name ("open the reading") could be anything: the AI router decides, knowing the classes. */
const clearly = (said: string, classes: GoClass[]): boolean => {
  const t = named(said).split(" ").filter((w) => w && !SMALL.has(w));
  if (t.length > 1) return true;
  return !ALSO_APPS.has(t[0]) && classes.some((c) => named(c.name) === named(said) || plain(c.code ?? "").replace(/ /g, "") === t[0]);
};

// ---------- a clear line, read on the Mac ----------
// These always mean the web or another app, whatever else is in the line.
const ELSEWHERE = /\b(?:d2l|bright ?space|canvas|blackboard|moodle|chrome|safari|firefox|browser|web ?sites?|web ?pages?|web|internet|online|google|gmail|e-?mail|youtube|notion|slack|discord|teams|zoom|imessage|messages|word|excel|power ?point|chat ?gpt|claude|gemini|copilot|url|https?)\b|\.(?:com|edu|org|net|gov|io)\b/;
export const namesElsewhere = (text: string) => ELSEWHERE.test(low(text));
const LEAD = /^(?:(?:hey|hi|ok|okay|so|um+|uh+|yo|well|and|then|also|now|just|please|milo|like|actually|alright|all right|cool|first|next|after that|from there|once you'?re there|when you'?re there|(?:can|could|will|would) you(?: please)?|(?:i (?:want|need)|i'd like|i would like) you to|i (?:want|need) to|i'd like to|i wanna|let'?s|let me|go ahead and|you can)\s+)+/;
const TAIL = /\s+(?:please|now|right now|real quick|for me|thanks|thank you|milo|up|(?:in|on|under|inside|within) (?:there|it|that|that one|that class|here)|there|again)$/;
const VERB = /^(?:open(?: up)?|go(?: back| over)? to|go(?: back)? (?:in|into|on)|get (?:me )?(?:in)?to|head(?: over| back)? to|take me(?: back)?(?: over)? to|bring me(?: back)? to|pull up|bring up|show(?: me)?|switch(?: over| back)? to|jump(?: back)? to|navigate to|move(?: over)? to|click(?: on)?|start(?: up)?|begin|create|make(?: me)?)\s+/;
const OPENS_ONLY = /^(?:start|begin|create|make|click|move)/; // ("start criminal justice" is homework, not a page)
const AEVOS = "(?:aevos|aevo's|avos|aivos|evos|ae vos|home ?base|home ?page|home ?screen|dashboard|milo app|home)";
const HOME = new RegExp(`^(?:(?:the|my|your) )?${AEVOS}(?: (?:app|window|page|screen))?$`);
const IN_AEVOS = new RegExp(`\\s+(?:in|on|inside|from|of) (?:the |my |your )?${AEVOS}$`);
const WAIT = /^(?:(?:just )?(?:wait|stay|stop|stand by|hang(?: on| out)?|hold(?: on)?|chill)(?: right)?(?: (?:there|here|for me|for me there|until i(?:'m| am) (?:ready|back|there)|till i(?:'m| am) (?:ready|back|there)|(?:for|on) me))*|be ready(?: for me)?|(?:i'?ll|i will) (?:type|take it from there|write it|do the rest|be right (?:there|back))|that'?s (?:it|all)|(?:the |my )?project|(?:the |my )?class)$/;
const PAGES: [RegExp, AevosPlace][] = [
  [/^(?:(?:the|my|your) )?(?:friends(?: page| tab)?|open screens?(?: page)?|(?:study )?screens(?: page| tab)?|study rooms?(?: page| tab)?|rooms (?:page|tab))$/, "friends"],
  [/^my rooms$/, "friends"],
  [/^(?:(?:the|my|your) )?library(?: page| tab)?$|^(?:all )?my (?:past |old )?chats$/, "library"],
  [/^(?:the |my |your )?(?:week|weekly plan|week plan|week page)$/, "week"],
  [/^(?:the |my |your )?(?:all (?:the |my |your |of the )?tools|tools page|all tools page)$/, "tools"],
  [/^(?:the )?write like me(?: page| tool)?$/, "voice"],
  [/^(?:the )?what (?:you|milo) did(?: page)?$/, "did"],
  [/^(?:the |my |your )?(?:settings page|(?:aevos|milo|home ?base) settings)$|^your settings$/, "settings"],
];
const CHAT = "(?:chats?|conversations?)";
const ALONE = "(?:just me|by myself|on my own|alone|for (?:just )?me|for myself)";
const NEW_CHAT = new RegExp(`^(?:(?:a|an|the|my) )?(?:(?:brand )?new|fresh|blank|empty|another) ${CHAT}$|^(?:a |an )?${CHAT}$`);
const LAST_CHAT = new RegExp(`^(?:(?:the|my|our) )?(?:very )?(?:last|latest|most recent|newest|previous) ${CHAT}$`);
const SCREEN = new RegExp(`^(?:(?:the|my|a|an) )?(?:(?:new|own|open|blank|study|solo|private) )*(?:screen|white ?board|board|room)(?: ${ALONE})?$`);
const ABOUT = new RegExp(`\\b((?:(?:the|my|that|our) )?(?:(?:last|old|past) )?${CHAT}) (?:about|on|called|named|titled|where we (?:talked|did|went) (?:about|over|through)?|with) (.{2,80})$`);
const IN = /^(.+?) (?:in|for|under|inside|within|on) (?:the |my |our )?(.{2,80})$/;
/** Another request inside what is meant to be a name: not ours to read here. */
const MORE = /\b(?:and|then) (?:open|go|start|quiz|make|teach|help|tell|show|do|write|find|explain|close|delete|send|ask|give|summari[sz]e)\b/;

/** They say where they are off to themselves ("I need to go to the library"), not what to open. */
const OWN_FEET = /^(?:(?:ok|okay|so|um+|uh+|well|and|then|now|milo|hey)\s+)*(?:i (?:want|need|have|got|gotta)(?: to)?|i'd like to|i wanna|i gotta|let'?s|let me)\s+(?:go|get|head)\b/;
type Step = (AevosGo & { /** one word of a class's name: only with another step beside it */ weak?: true }) | "wait";
/** One piece of the line ("go to criminal justice"), or null when it is anything else. */
function step(raw: string, classes: GoClass[], names: Map<string, string>, o: { inHome?: boolean; first: boolean }): Step | null {
  let t = raw.trim();
  for (let was = ""; was !== t; ) (was = t), (t = `${t} `.replace(LEAD, "").trim());
  for (let was = ""; was !== t; ) (was = t), (t = t.replace(TAIL, "").trim());
  if (!t || WAIT.test(t)) return "wait";
  const feet = OWN_FEET.test(raw.trim()) && !/\b(?:aevos|home ?base|home ?page|my library|page)\b/.test(raw);
  if (/^(?:take me |go |bring me )(?:back )?home$/.test(t)) return feet ? null : { place: "home" };
  const verb = t.match(VERB)?.[0] ?? "";
  let x = t.slice(verb.length).trim();
  const inAevos = IN_AEVOS.test(x);
  x = x.replace(IN_AEVOS, "").replace(TAIL, "").trim();
  if (!verb && o.first && !HOME.test(x) && !/^(?:a )?new chat\b/.test(x)) return null; // ("criminal justice" alone is a word, not a request)
  if (!OPENS_ONLY.test(verb)) {
    if (HOME.test(x)) return feet ? null : { place: "home" };
    for (const [re, place] of PAGES) if (re.test(x)) return feet && (place === "library" || place === "friends") ? null : { place };
    if ((o.inHome || inAevos) && /^(?:the |my )?settings$/.test(x)) return { place: "settings" };
    if ((o.inHome || inAevos) && /^(?:the |my |your )?tools$/.test(x)) return { place: "tools" };
  }
  /** One of their classes by its words. A name that isn't one is not read here ("a new chat in GroupMe", "for my essay"). */
  const cls = (said: string): string | null => {
    const s = said.replace(/^(?:the|my|our) /, "").replace(/ (?:class|course|project|page)$/, "").trim();
    if (names.has(s)) return names.get(s)!;
    const w = [...names].reduce((a, [k, n]) => a.replace(k, n), s);
    return classesFor(w, classes).length ? w : null;
  };
  const what = (s: string): AevosGo | null =>
    NEW_CHAT.test(s) ? { place: "new_chat" } : LAST_CHAT.test(s) ? { place: "chat", chat: "last" } : SCREEN.test(s) && (/\b(?:own|open|white ?board|solo|private|blank|new|study)\b/.test(s) || new RegExp(ALONE).test(s)) ? { place: "screen" } : new RegExp(`^${ALONE}(?: (?:open )?screen)?$`).test(s) ? { place: "screen" } : null;
  if (feet && /\brooms?\b/.test(x)) return null; // (a room on campus)
  const only = what(x);
  if (only) return only.place === "new_chat" && !verb && !/new/.test(x) ? null : only;
  if (/^(?:the chat|(?:a )?new one)$/.test(x) && !o.first) return { place: "new_chat" };
  // "a new chat in criminal justice", "just me on criminal justice", "a screen for criminal justice by myself"
  const alone = x.replace(new RegExp(` ${ALONE}$`), "");
  const m = alone.match(IN);
  if (m) {
    const w = what(m[1]) ?? (SCREEN.test(m[1]) || (alone !== x && /screen|board|room/.test(m[1])) ? { place: "screen" as const } : /^(?:the |my )?chats?$/.test(m[1]) ? { place: "chat" as const } : null);
    const c = w && cls(m[2]);
    if (w && c) return { ...w, cls: c };
  }
  // "the criminal justice chat", "my last criminal justice chat", "my criminal justice screen"
  const of = x.match(new RegExp(`^(?:(?:the|my|our|a|an) )?((?:new|fresh|last|latest|most recent) )?(.+?) (${CHAT}|(?:open )?screen|study room)$`));
  const ofCls = of && cls(of[2]);
  if (of && ofCls) return /screen|room/.test(of[3]) ? { place: "screen", cls: ofCls } : /new|fresh/.test(of[1] ?? "") ? { place: "new_chat", cls: ofCls } : { place: "chat", cls: ofCls, ...(of[1] ? { chat: "last" } : {}) };
  // the class itself
  if (OPENS_ONLY.test(verb)) return null;
  const c = cls(x);
  if (!c || feet && !/ (?:class|course|project|page)$/.test(x)) return null;
  // ("show me stats" may want statistics: only by its whole name, or said to be a class)
  if (/^show/.test(verb) && ![...names.values()].includes(c) && !/ (?:class|course|project|page)$/.test(x)) return null;
  return { place: "class", cls: c, ...(!inAevos && !/ (?:class|course|project)$/.test(x) && !clearly(c, classes) ? { weak: true as const } : {}) };
}

/** The place a clear line asks for, or null (the AI router decides). A line is only read here when every piece of it is
 *  about moving around in Aevos. `inHome`: typed in Aevos itself, where "settings" can only mean its own. (pure) */
export function aevosLocal(raw: string, classes: GoClass[], o: { inHome?: boolean } = {}): AevosGo | null {
  let t = low(String(raw ?? "")).trim();
  if (!t || t.length > 260) return null;
  const from = t.match(/\s*\(for ([^()]+)\)\s*$/); // (the box on a class page adds its class)
  if (from) t = t.slice(0, from.index).trim();
  if (ELSEWHERE.test(classes.reduce((a, c) => a.split(low(c.name)).join(" "), t))) return null;
  if (/\b(?:don'?t|do not|never|delete|remove|rename|invite|leave|share|send|submit)\b/.test(t)) return null;
  t = t.replace(/[^a-z0-9.,;:!?' -]+/g, " ").replace(/\s+/g, " ").trim();
  // a class's whole name is one word from here on ("Writing and Rhetoric" is not two steps)
  const names = new Map<string, string>();
  for (const c of [...classes].sort((a, b) => b.name.length - a.name.length)) {
    const n = plain(c.name);
    if (n.length < 3) continue;
    const re = new RegExp(`(?<![a-z0-9])${n.split(" ").join("[^a-z0-9]+")}(?![a-z0-9])`, "g");
    const key = `zq${String.fromCharCode(97 + names.size)}qz`;
    if (re.test(t)) (names.set(key, c.name), (t = t.replace(re, key)));
  }
  const back = (s: string) => [...names].reduce((a, [k, n]) => a.split(k).join(n), s);
  let about: AevosGo | null = null;
  const ab = t.replace(/[.!?]+$/, "").match(ABOUT);
  if (ab) {
    if (MORE.test(ab[2])) return null;
    const of = back(ab[2]).replace(TAIL, "").trim(), two = of.match(/^(.+) (?:in|for|from) (?:my |the )?(.+?)(?: class)?$/);
    about = classesFor(of, classes).length ? { place: "chat", cls: of } : two && classesFor(two[2], classes).length ? { place: "chat", cls: two[2], chat: two[1] } : { place: "chat", chat: of };
    t = t.slice(0, ab.index).trim();
    if (!/(?:^|\s)(?:open(?: up)?|go(?: back)? to|find|pull up|bring up|show me|take me(?: back)? to|switch to|get|continue|reopen)$/.test(t)) return null;
    t = t.replace(/(?:^|\s)(?:open(?: up)?|go(?: back)? to|find|pull up|bring up|show me|take me(?: back)? to|switch to|get|continue|reopen)$/, "").replace(/(?:,|\band\b|\bthen\b|\s)+$/, "").trim();
  }
  const parts = t.split(/[.,;:!?]+|\b(?:and then|then|and)\b/).map((s) => s.trim()).filter(Boolean);
  let at = null as AevosGo | null, weak = false, steps = 0;
  for (const p of parts) {
    const s = step(p, classes, names, { inHome: o.inHome, first: !at });
    if (!s) return null;
    if (s === "wait") {
      if (!at && /project|class/.test(p) === false && !/^(?:ok|okay|so|um+|uh+|hey|milo|please|now|just|well|alright|cool)(?:\s|$)/.test(p)) return null; // ("wait there" alone is not this)
      continue;
    }
    const { weak: w, ...to } = s;
    if (to.place === "class" && at?.place === "class") return null; // (two classes: which one is not ours to pick)
    if (w) weak = true;
    steps++;
    const keeps: boolean = ["new_chat", "chat", "screen"].includes(s.place) && !s.cls && !!at?.cls;
    at = keeps ? { ...to, cls: at!.cls } : to;
  }
  if (about) at = { ...about, ...(!about.cls && at?.cls ? { cls: at.cls } : {}) };
  if (!at || (weak && steps < 2 && !about)) return null;
  if (from && !at.cls && ["new_chat", "screen", "chat"].includes(at.place) && at.chat !== "last") at = { ...at, cls: from[1].trim() };
  return at;
}

/** The end of a sentence that came in pieces: "and wait there for me", on its own. He is there already. (pure) */
export const onlyWaits = (raw: string): boolean => {
  const t = plain(raw).replace(/^(?:(?:and|then|just|so|um|uh|please|project|class) )+/, "").replace(/ please$/, "");
  return /^(?:wait|stay|stand by|hang(?: on| out)?|hold on)(?: right)? (?:there|here|for me)(?: for me)?$|^be ready(?: for me)?$|^(?:the )?project$/.test(t);
};
/** A second piece with no class in it belongs to where the first one was going: "go to stats" ... "and open a chat". (pure) */
export const joined = (go: AevosGo, before: AevosGo | null): AevosGo => (before?.cls && !go.cls && ["new_chat", "screen"].includes(go.place) ? { ...go, cls: before.cls } : go);

/** What the AI router said, as a place. Null when it is not one. (pure) */
export function goFrom(rt: { place?: string; class_name?: string; chat?: string }): AevosGo | null {
  const place = AEVOS_PLACES.find((p) => p === rt.place);
  if (!place || place === "not_mine") return null;
  const one = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : "");
  const cls = one(rt.class_name), chat = one(rt.chat);
  return { place, ...(cls && ["class", "new_chat", "chat", "screen"].includes(place) ? { cls } : {}), ...(chat && place === "chat" ? { chat: /^(?:the |my )?(?:last|latest|most recent|newest|previous)(?: (?:one|chat))?$/i.test(chat) ? "last" : chat } : {}) };
}

// ---------- the words, as one real place ----------
const short = (s: string, n = 44) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s\S*$/, "")}…`);
const listed = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} or ${l[l.length - 1]}`);
const PAGE_SAYS: Partial<Record<AevosPlace, string>> = {
  home: "Aevos is open.",
  friends: "Here are your study rooms.",
  library: "Here's your Library.",
  week: "Here's your week.",
  tools: "Here are all the tools.",
  voice: "Here's Write Like Me.",
  did: "Here's what I did.",
  settings: "Here are the settings.",
};
/** One real place, or one short question. (pure) */
export function resolveGo(go: AevosGo, d: { classes: GoClass[]; chats: PastChat[] }): Resolved {
  const page = PAGE_SAYS[go.place];
  if (page) return { ok: true, to: { place: go.place }, say: page };
  let cls: GoClass | null = null;
  if (go.cls) {
    const l = classesFor(go.cls, d.classes);
    if (l.length !== 1) {
      const from = (l.length ? l : d.classes).slice(0, 3), options = from.map((c) => ({ label: short(c.name, 40), go: { ...go, cls: c.name }, to: undefined }));
      if (!d.classes.length) return { ok: false, ask: "You don't have any classes in Aevos yet.", options: [] };
      return { ok: false, ask: l.length ? `Which class: ${listed(options.map((x) => x.label))}?` : `I don't see ${short(go.cls, 40)} in your classes. Which one do you mean?`, options };
    }
    cls = l[0];
  }
  const at = cls ? { classId: cls.id } : {};
  if (go.place === "class") return cls ? { ok: true, to: { place: "class", ...at }, say: `Here's ${cls.name}.` } : { ok: false, ask: d.classes.length ? "Which class?" : "You don't have any classes in Aevos yet.", options: d.classes.slice(0, 3).map((c) => ({ label: short(c.name, 40), go: { place: "class", cls: c.name } })) };
  if (go.place === "new_chat") return { ok: true, to: { place: "new_chat", ...at }, say: cls ? `New chat in ${cls.name}. Go ahead.` : "New chat. Go ahead." };
  if (go.place === "screen") return cls ? { ok: true, to: { place: "screen", ...at }, say: `Your ${cls.name} study room is up.` } : { ok: false, ask: d.classes.length ? "A study room for which class?" : "You don't have any classes in Aevos yet.", options: d.classes.slice(0, 3).map((c) => ({ label: short(c.name, 40), go: { place: "screen", cls: c.name } })) };
  // a past chat
  const all = newest(cls ? d.chats.filter((c) => classOfChat(c, d.classes) === cls!.id) : d.chats).filter((c) => c.messages.length);
  const open = (c: PastChat): Resolved => ({ ok: true, to: { place: "chat", chatId: c.id }, say: "Here's that chat." });
  const which = (l: PastChat[], lead: string): Resolved => ({ ok: false, ask: `${lead} Which one?`, options: l.slice(0, 3).map((c) => ({ label: short(c.title, 40), go: { place: "chat", chat: c.title }, to: { place: "chat", chatId: c.id } })) });
  if (!all.length) return { ok: false, ask: cls ? `There's no chat in ${cls.name} yet. Want a new one?` : "You don't have any chats yet. Want a new one?", options: [{ label: "New chat", go: { place: "new_chat", ...(cls ? { cls: cls.name } : {}) } }] };
  if (go.chat === "last") return open(all[0]);
  if (!go.chat) return all.length === 1 ? open(all[0]) : which(all, cls ? `You have ${all.length} chats in ${cls.name}.` : "You have a few chats.");
  const words = plain(go.chat).split(" ").filter((w) => !SMALL.has(w)).join(" ") || plain(go.chat);
  const exact = all.filter((c) => plain(c.title) === plain(go.chat!));
  const titled = exact.length ? exact : all.filter((c) => has(c.title, words));
  const hits = titled.length ? titled : findChats(all, words).map((f) => f.chat);
  if (hits.length === 1) return open(hits[0]);
  return hits.length ? which(hits, `I found ${hits.length} chats like that.`) : which(all, `I can't find a chat about ${short(go.chat, 40)}.`);
}

/** Their short answer to his question ("the ethics one"), as the place they meant. Null: they said something else. (pure) */
export function answerGo(asked: AevosGo, text: string, d: { classes: GoClass[]; chats: PastChat[] }): AevosGo | null {
  const t = plain(text).replace(/^(?:(?:um|uh|the|my|its|it s|i mean|i meant|in|for|open|go to) )+/, "").replace(/ (?:one|class|chat|please)$/, "").trim();
  if (!t || t.split(" ").length > 8) return null;
  if (asked.place !== "chat" || asked.cls) {
    const l = classesFor(t, d.classes);
    if (l.length === 1) return { ...asked, cls: l[0].name };
    if (asked.place !== "chat") return null;
  }
  const key = t.split(" ").filter((w) => !SMALL.has(w));
  if (!key.some((w) => w.length >= 4) || /^(?:help|what|when|why|how|who|where|can|could|do|does|is|are|open|show|tell|quiz|teach|make)\b/.test(t)) return null;
  const l = d.chats.filter((c) => has(c.title, key.join(" ")));
  return l.length === 1 ? { place: "chat", chat: l[0].title } : null;
}
/** Something about Aevos itself that he doesn't do ("delete my last chat in Aevos"): never the computer agent, which would
 *  click it. The student does. (pure) */
export const aboutAevos = (text: string, inFront = false) =>
  (/\b(?:aevos|home ?base)\b/.test(low(text)) || (inFront && /^(?:(?:please|milo|can you|could you|now|ok|okay)[ ,]+)*(?:delete|remove|rename|leave|clear) (?:this|that|the|my)(?: (?:last|latest|open|study|whole|[a-z]+ class))? (?:chat|room|open screen)s?(?: (?:please|now|to .*))?[\s.!?]*$/.test(low(text)))) && !namesElsewhere(text);
export const NOT_MINE = "That one's yours to click. I can only take you there.";
