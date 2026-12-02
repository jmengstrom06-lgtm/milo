// The fake student crowd: who is typing. A persona changes HOW a student types and talks (terse, rambling,
// typos, voice-to-text, second-language English, stressed at 11pm, mixing up classes, "that one" follow-ups),
// never what Milo has to do. Two parts:
// - `prompt`: added to the student model's persona for the turns it writes (agent.ts BASE_PERSONA + this).
// - `style`: a deterministic rewrite of the opener from the case's seed, so a seed types the same words every
//   time. Numbers and the words in `keep` always survive (a problem range, a question number). (pure)

/** A seeded random number in [0, 1) (crowd.ts makes them: mulberry32). */
export type Rand = () => number;

export type Style = {
  /** all lowercase */
  lower?: boolean;
  /** drop most punctuation and apostrophes (fast typing, voice-to-text) */
  dropPunct?: boolean;
  /** chance per word (4+ letters) of a typo */
  typos?: number;
  /** voice-to-text mishears ("do" for "due", "sike" for "psych") */
  voice?: boolean;
  /** "u", "ur", "tmrw", "pls" */
  slang?: boolean;
  /** drop "please", "can you", "could you" */
  blunt?: boolean;
  /** drop "the", "a", "my" now and then (second-language English) */
  dropArticles?: boolean;
  /** one urgent word in capitals now and then */
  shout?: boolean;
  /** says a vague or wrong name for the class ("the rocks one" for geology) */
  vagueClass?: boolean;
  /** full sentences: a capital first letter, "I", and an ending mark */
  sentence?: boolean;
  /** said first, sometimes */
  prefixes?: string[];
  /** said last, sometimes */
  suffixes?: string[];
};

export type Year = "freshman" | "sophomore" | "junior" | "senior";
export type Persona = {
  id: string;
  year: Year;
  major: string;
  /** one line, for the report */
  who: string;
  /** how they talk, for the student model */
  prompt: string;
  style: Style;
};

export const PERSONAS: Persona[] = [
  {
    id: "terse",
    year: "junior",
    major: "finance",
    who: "terse finance junior, two or three words at a time",
    prompt: "You type as few words as possible: two to five words, no greetings, no punctuation. If Milo asks something you answer in one or two words.",
    style: { lower: true, dropPunct: true, blunt: true },
  },
  {
    id: "rambler",
    year: "sophomore",
    major: "journalism",
    who: "rambling journalism sophomore, long run-on messages with side stories",
    prompt: "You ramble: long run-on messages with a side story (your roommate, the dining hall, your shift at work) before you get to what you want. You still want the thing.",
    style: { lower: true, prefixes: ["ok so i just got back from the dining hall and it was packed lol but anyway ", "so my roommate has been on the phone for like an hour and i cant focus but "], suffixes: [" anyway yeah thats the main thing", " sorry for the essay lol"] },
  },
  {
    id: "typo-phone",
    year: "freshman",
    major: "kinesiology",
    who: "kinesiology freshman typing fast on a phone, lots of typos",
    prompt: "You type fast on your phone between classes, with lots of typos, and you never fix them.",
    style: { lower: true, dropPunct: true, typos: 0.3 },
  },
  {
    id: "voice",
    year: "sophomore",
    major: "nursing",
    who: "nursing sophomore on voice-to-text while walking, mishears, no punctuation",
    prompt: "You talk to Milo by voice while walking to clinicals. Voice-to-text drops your punctuation and mishears words ('do' for 'due', 'sike' for 'psych', 'silly bus' for 'syllabus'). You don't fix it.",
    style: { lower: true, dropPunct: true, voice: true, prefixes: ["hey milo ", "milo "] },
  },
  {
    id: "esl",
    year: "sophomore",
    major: "business (international student)",
    who: "international business student, English is a second language, polite, small grammar slips",
    prompt: "English is your second language (your first is Spanish). You are polite and your grammar has small mistakes (missing 'the' or 'a', 'what is due for me', 'how much I have in'). You sometimes ask Milo to say it more simply.",
    style: { sentence: true, dropArticles: true, prefixes: ["Hello, please ", "Excuse me, ", "Good evening, "] },
  },
  {
    id: "late-night",
    year: "sophomore",
    major: "biology (pre-med)",
    who: "stressed pre-med sophomore at 11pm, anxious, rushed",
    prompt: "It's 11pm, you have too much due and you're anxious. You write rushed run-on messages, sometimes put a word in capitals, and you want the answer NOW.",
    style: { lower: true, dropPunct: true, shout: true, prefixes: ["its 11pm and ", "omg ok its late ", "help "], suffixes: [" im so behind", " pls hurry", " i havent slept"] },
  },
  {
    id: "class-mixup",
    year: "freshman",
    major: "undeclared",
    who: "undeclared freshman who mixes up which class is which",
    prompt: "You're a freshman and you mix up your classes: you call them by vague names ('the rocks one', 'my writing class', 'the brain class') and sometimes say the wrong one first. If Milo asks which class, you answer in a few words and may correct yourself.",
    style: { lower: true, vagueClass: true, prefixes: ["um ", "wait "], suffixes: [" i think?", " (not sure which class lol)"] },
  },
  {
    id: "that-one",
    year: "junior",
    major: "computer science",
    who: "CS junior who answers lists with 'that one' and 'the first one'",
    prompt: "You never repeat names Milo gave you: after he lists things you pick with 'that one', 'the first one', 'the lab one', 'do that'. You expect him to know what you mean.",
    style: { lower: true, dropPunct: true, slang: true },
  },
  {
    id: "procrastinator",
    year: "senior",
    major: "music",
    who: "procrastinating music senior, last minute, a bit embarrassed",
    prompt: "You left everything to the last minute and joke about it ('lol i havent started'). You want the fastest way to get it done.",
    style: { lower: true, dropPunct: true, slang: true, prefixes: ["ok so ", "lol ok "], suffixes: [" lol", " i havent started", " its due soon right"] },
  },
  {
    id: "overachiever",
    year: "freshman",
    major: "engineering",
    who: "over-achieving engineering freshman, full sentences, wants every detail",
    prompt: "You are an over-achiever: complete, polite sentences with capitals and punctuation. You want details, reasons and the exact rubric, and you ask one follow-up to make sure you'll get an A.",
    style: { sentence: true, prefixes: ["Hi Milo! ", "Good afternoon, Milo. "], suffixes: [" I want to make sure I get an A.", " Please be thorough.", " Thank you!"] },
  },
  {
    id: "low-tech",
    year: "senior",
    major: "education",
    who: "education senior, returning student, unsure how apps work",
    prompt: "You are not good with technology. You call D2L 'the school website' and Milo 'the frog', you're unsure what he can do, and you ask him to just do it for you.",
    style: { sentence: true, prefixes: ["Hello. ", "Hi frog, "], suffixes: [" I am not good with computers.", " Not sure how this works."] },
  },
  {
    id: "two-asks",
    year: "junior",
    major: "mechanical engineering",
    who: "overloaded engineering junior who crams two asks into one message",
    prompt: "You're overloaded and short on time: you cram a second, smaller question into the same message sometimes ('also is anything due tmrw').",
    style: { lower: true, blunt: true, suffixes: [" also is anything due tmrw", " gotta be quick"] },
  },
];

const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length];

/** What voice-to-text tends to hear instead. */
const VOICE: [RegExp, string][] = [
  [/\bdue\b/g, "do"],
  [/\bpsych\b/g, "sike"],
  [/\bsyllabus\b/g, "silly bus"],
  [/\bwrite\b/g, "right"],
  [/\bcalc\b/g, "calk"],
  [/\bfor\b/g, "four"],
];
const SLANG: [RegExp, string][] = [
  [/\byou\b/g, "u"],
  [/\byour\b/g, "ur"],
  [/\btomorrow\b/g, "tmrw"],
  [/\bplease\b/g, "pls"],
  [/\bwhat is\b/g, "whats"],
  [/\bright now\b/g, "rn"],
];
/** How a mixed-up freshman says a class. */
const VAGUE: [RegExp, string[]][] = [
  [/\bgeology( lab)?\b/g, ["the rocks one", "my science lab", "the earth class"]],
  [/\bpsych(ology)?\b/g, ["the brain class", "my psychology thing"]],
  [/\benglish\b/g, ["my writing class", "the essay class"]],
  [/\bcalc(ulus)?\b/g, ["math", "the math one"]],
];
const NEAR: Record<string, string> = { a: "s", s: "a", e: "r", r: "e", i: "o", o: "i", n: "m", m: "n", t: "y", y: "t", d: "f", h: "j", l: "k", u: "i", c: "v" };

/** One typo: swap two letters, drop one, double one, or hit the key next to it. */
function typo(w: string, r: Rand): string {
  if (w.length < 4) return w;
  const i = 1 + Math.floor(r() * (w.length - 2));
  const k = Math.floor(r() * 4);
  if (k === 0) return w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
  if (k === 1) return w.slice(0, i) + w.slice(i + 1);
  if (k === 2) return w.slice(0, i) + w[i] + w.slice(i);
  return w.slice(0, i) + (NEAR[w[i].toLowerCase()] ?? w[i]) + w.slice(i + 1);
}

/** The line as this persona would type it. `keep` = words that must survive untouched. Numbers always survive.
 *  Same persona + same line + same seed = same result. (pure) */
export function typeAs(p: Persona, line: string, r: Rand, keep: string[] = []): string {
  const st = p.style;
  const kept = new Set(keep.map((k) => k.toLowerCase()));
  const keepWord = (w: string) => /\d/.test(w) || kept.has(w.toLowerCase().replace(/[^\w#-]/g, ""));
  let t = line;
  if (st.blunt) t = t.replace(/\b(?:can|could|would) (?:you|u)\s+/gi, "").replace(/\bplease\s*/gi, "").replace(/\s+/g, " ").trim();
  if (st.lower) t = t.toLowerCase();
  if (st.vagueClass) for (const [re, to] of VAGUE) t = t.replace(re, (m) => (kept.has(m.toLowerCase()) ? m : pick(r, to)));
  if (st.voice) for (const [re, to] of VOICE) t = t.replace(re, (m) => (kept.has(m.toLowerCase()) || r() > 0.7 ? m : to));
  if (st.slang) for (const [re, to] of SLANG) t = t.replace(re, (m) => (kept.has(m.toLowerCase()) ? m : to));
  if (st.dropArticles) t = t.replace(/\b(?:the|a|my) /gi, (m) => (r() < 0.5 ? "" : m));
  if (st.typos) t = t.split(" ").map((w) => (keepWord(w) || r() >= st.typos! ? w : typo(w, r))).join(" ");
  if (st.shout && r() < 0.6) {
    const ws = t.split(" ");
    const i = ws.findIndex((w) => /^(today|tomorrow|tonight|now|due|help|asap)$/i.test(w));
    if (i >= 0) ws[i] = ws[i].toUpperCase();
    t = ws.join(" ");
  }
  if (st.sentence) {
    t = t.replace(/\bi\b/g, "I").replace(/\bim\b/g, "I'm").replace(/\bwhats\b/g, "what's").replace(/\bthats\b/g, "that's");
    t = t.charAt(0).toUpperCase() + t.slice(1);
    if (!/[.?!]$/.test(t)) t += /^(what|how|whats|what's|is|am|are|can|could|do|does|when|which|where|who|why)\b/i.test(t) ? "?" : ".";
  }
  if (st.prefixes?.length && r() < 0.55) {
    const pre = pick(r, st.prefixes);
    t = pre + (st.sentence && /,\s*$/.test(pre) && !/^I\b/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  }
  if (st.suffixes?.length && r() < 0.45) t = (st.sentence ? t : t.replace(/[.?!]*$/, "")) + pick(r, st.suffixes);
  if (st.dropPunct) t = t.replace(/[.,!?;:](?=\s|$)/g, "").replace(/'/g, "");
  return t.replace(/\s+/g, " ").trim();
}

export const personaById = (id: string) => PERSONAS.find((p) => p.id === id);
