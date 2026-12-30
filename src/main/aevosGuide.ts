// What Milo knows about his own app. One list: every tool and page a student can use, what it does, where to click and the
// exact words to say. His chat is given it, and a plain "is there a ...?" or "how do I use ...?" is answered straight from it
// with no AI at all. (Dec 28 2026: he was told about six of his apps and nothing else, so he said there is no lecture
// listener while the button for it was two clicks away.)
//
// It has to be true, so tests/aevosGuide.test.ts holds it to the app: every tool, page and router kind has an entry, every
// button named in `clicks` is really on screen, and every line in “curly quotes” really does what the entry says.
// Adding a tool to the app without an entry here fails that test. Pure.
import type { AevosPlace } from "./aevosPlaces";

export type GuideEntry = {
  id: string;
  name: string;
  /** one sentence: what it does for them */
  what: string;
  /** where to click and what to say. What they can say is in “curly quotes”. */
  how: string;
  /** the buttons and pages named in `how`, exactly as they read on screen */
  clicks: string[];
  /** what a student calls it. `names` mean only this; `words` count only next to "tool", "feature", "in Aevos"... */
  names: string[];
  words?: string[];
  /** the tools in the app (src/renderer/home/base/data.ts) and router kinds (brain.ts) this entry is about */
  tools?: string[];
  kinds?: string[];
  /** a page he can open for them */
  place?: Exclude<AevosPlace, "class" | "new_chat" | "chat" | "screen" | "not_mine">;
};

export const GUIDE: readonly GuideEntry[] = [
  {
    id: "lecture", name: "Lecture listener",
    what: "I listen to your class, stay quiet, and turn it into notes and flashcards filed under the right class.",
    how: "Say or type “listen to my lecture”, or click All tools, Study, Listen to my lecture. When class ends, say “class is over”. The notes land in your Library. The audio is deleted once your notes are made. Check that your professor allows recording. Settings has a switch for each class.",
    clicks: ["All tools", "Study", "Listen to my lecture", "Library", "Settings"],
    names: ["lecture listener", "listen to (?:my |a |the )?(?:lectures?|class|professor)", "record (?:my |a |the )?(?:lectures?|class)", "lecture (?:recorder|recording|mode|tool)", "class recorder", "listen to lectures"], words: ["lectures?", "recording", "lecture notes"],
    tools: ["Listen to my lecture"], kinds: ["lecture"], place: "tools",
  },
  {
    id: "snap", name: "Snap and Solve",
    what: "You drag a box around a problem on your screen and I work it out step by step.",
    how: "Click Solve (in a class or a chat, Tools first), then Snap and Solve, or type “let me pick an area”. You can save the answer to a class after. ⌘⇧2 also draws a box anywhere, then you tell me what to do with it.",
    clicks: ["Solve", "Snap and Solve"], names: ["snap (?:and|&|n) solve", "snap tool"], words: ["snap", "math solver"],
    tools: ["Snap and Solve"], kinds: ["look"],
  },
  {
    id: "homework", name: "Homework help",
    what: "I look at what's on your screen and teach it, give hints, or work it with you. You always turn it in yourself.",
    how: "Open the page, then say “help me with this”, or press ⌘⇧Y. For something that's due, click Deploy, pick it, and choose Teach me first, Do it with me or Do it for me. If it looks like a real quiz or test, I ask if it's practice or your teacher allows AI. If not, I get you ready for it.",
    clicks: ["Deploy", "Teach me first", "Do it with me", "Do it for me"], names: ["homework (?:help|helper|tool)", "deploy button", "teach me first", "do it (?:for|with) me(?: button| option)?"], words: ["homework", "assignments?", "deploy"],
    tools: ["What's on my screen"], kinds: ["lesson"],
  },
  {
    id: "worksheet", name: "Worksheets",
    what: "I answer every question on a worksheet, with the work, and type the answers in or just show them.",
    how: "Open it, then say “fill in this worksheet for me” or “show me the answers to this homework”. Both are under Solve in All tools.",
    clicks: ["Solve", "All tools"], names: ["worksheet (?:tool|filler|sweep)", "fill in (?:my )?worksheets?"], words: ["worksheets?"],
    tools: ["Answer this homework", "Fill in this worksheet"], kinds: ["sweep"],
  },
  {
    id: "check", name: "Check my work",
    what: "I look for mistakes before you turn something in. I never submit it.",
    how: "Open your work, then say “check my work”, or click Solve (in a class or a chat, Tools first), then Check my work. Say “watch me work” and I'll point out mistakes as you go.",
    clicks: ["Solve", "Check my work"], names: ["check my work", "work checker", "watch me work"],
    tools: ["Check my work"], kinds: ["checkwork", "watch"],
  },
  {
    id: "graph", name: "Graph it and Sketch",
    what: "I graph equations with sliders you can move, and draw diagrams.",
    how: "Click Solve (in a class or a chat, Tools first), then Graph it, and type the equation. Or say “open sketch”.",
    clicks: ["Solve", "Graph it"], names: ["graph it", "graphing tool", "sketch(?:pad| pad| app| tool)"], words: ["graphing calculator", "sketch", "graphs?", "graphing", "drawing"],
    tools: ["Graph it"],
  },
  {
    id: "voice", name: "Write Like Me",
    what: "I learn how you write, from your own papers or five questions you answer out loud, so what I write for you sounds like you and not like a robot.",
    how: "Click Write (in a class or a chat, Tools first), then Write Like Me, or say “open write like me”. You can also paste a draft there to put it in your voice, and you say yes or no to each paragraph.",
    clicks: ["Write", "Write Like Me"], names: ["write like me", "(?:my )?writing (?:voice|style)", "humani[sz]er"], words: ["voice card"],
    tools: ["Write Like Me"], place: "voice",
  },
  {
    id: "paper", name: "Papers",
    what: "I write a paper right in the chat, in MLA, APA or Chicago, with real sources, or change one of yours.",
    how: "Click Write (in a class or a chat, Tools first), then Write a paper or Edit my paper. Or say “write a 3 page paper on” and your topic. To change yours, add the Word file to the chat with the paperclip and say what to change: you get a new copy with your formatting kept. A Google Doc you have open works too, once Google is connected in Settings. You save it as Word, PDF or a Google Doc, and you turn it in.",
    clicks: ["Write", "Write a paper", "Edit my paper", "Settings"], names: ["paper (?:writer|editor|tool)", "essay (?:writer|editor|tool)", "write (?:my )?(?:papers|essays)", "edit (?:my )?(?:papers|essays)"], words: ["papers?", "essays?"],
    tools: ["Write a paper", "Edit my paper"], kinds: ["edit_paper"],
  },
  {
    id: "discussion", name: "Discussion posts",
    what: "I draft this week's D2L discussion post or a reply in your style. You post it yourself.",
    how: "Click Write (in a class or a chat, Tools first), then Discussion post, or say “do my discussion post”.",
    clicks: ["Write", "Discussion post"], names: ["discussion post (?:tool|helper)"], words: ["discussion (?:posts?|boards?)"],
    tools: ["Discussion post"], kinds: ["discussion"],
  },
  {
    id: "cite", name: "Citations",
    what: "I cite the page you have open, or build a works cited page in MLA or APA.",
    how: "Say “cite this page” or “make my works cited page”. Both are in All tools, under Write.",
    clicks: ["All tools", "Write"], names: ["citations? (?:tool|maker|generator)", "cite (?:a|this) page", "works cited tool"], words: ["works cited(?: page)?", "citations?"],
    tools: ["Works cited page", "Cite this page"], kinds: ["cite"],
  },
  {
    id: "research", name: "Research",
    what: "I look things up live and give you the sources, or find scholarly ones for a paper.",
    how: "Click Research (in a class or a chat, Tools first), then Find sources or Look it up. Or say “look up” and your question.",
    clicks: ["Research", "Find sources", "Look it up"], names: ["research tool", "source finder"], words: ["research", "sources"],
    tools: ["Find sources", "Look it up"], kinds: ["research", "screen_question"],
  },
  {
    id: "study", name: "Study tools",
    what: "I make study guides from your class files, flashcards, practice problems, practice tests and short lessons.",
    how: "Click Study (in a class or a chat, Tools first), then Study guide, Flashcards or Practice problems. Teach me, Quiz me and Summarize this page are there too. Or say “quiz me on this page”. Open a class first and they already know which class.",
    clicks: ["Study", "Study guide", "Flashcards", "Practice problems", "Teach me", "Quiz me", "Summarize this page"], names: ["study (?:tools?|guide (?:maker|tool))", "flash ?cards? (?:maker|tool)", "quiz (?:maker|mode|tool)", "practice (?:test|problem)s? (?:maker|tool)"], words: ["flash ?cards?", "study guides?", "quizzes", "practice (?:tests?|problems?)"],
    tools: ["Study guide", "Flashcards", "Practice problems", "Teach me", "Quiz me", "Summarize this page"], kinds: ["kit", "in_app", "quiz"],
  },
  {
    id: "reading", name: "Readings and files",
    what: "Add a PDF, Word, PowerPoint, Excel file or photo and ask me about it. I can also turn a reading into notes, flashcards and a quiz.",
    how: "Click the paperclip in the message box, or drop the file on it, or click Research (in a class or a chat, Tools first), then Ask about a file. For a reading you have open, say “read this chapter”.",
    clicks: ["Research", "Ask about a file"], tools: ["Ask about a file"], names: ["(?:add|upload|attach|drop)(?:ing)? (?:a |my )?(?:files?|pdfs?|photos?|pictures?|documents?)", "file uploads?", "paperclip"], words: ["files?", "pdfs?", "readings?"],
    kinds: ["reading"],
  },
  {
    id: "screen", name: "Study Rooms, solo or with a friend",
    what: "One big board to draw, write and drop notes and files on, with me on it. Go solo or with one friend, live (two people, no more). What I make for you can go on it.",
    how: "Click Study Rooms, then Open my room, or Start and get a code to send a friend. If a friend sent you one, put it in Join a friend at the top. In a class, click In this class, then Open a study room. Or say “open my study rooms”. If it says studying with a friend isn't switched on yet, you can try it with a pretend friend, Sam.",
    clicks: ["Study Rooms", "Open my room", "Start and get a code", "Join a friend", "In this class", "Open a study room"], names: ["my study rooms?", "study rooms? (?:work|page|tab|tool|in (?:aevos|milo|here|this app))", "(?:open |my )?screens", "open screen", "(?:study|work) with (?:a |my )?friends?", "friends? (?:code|room|page|tool)", "invite (?:a |my )?friends?"], words: ["white ?boards?", "study rooms?", "friends?", "shared screen"],
    tools: ["Study room"], place: "friends",
  },
  {
    id: "week", name: "My week",
    what: "It lays out your week around what's due and suggests study times.",
    how: "Click My week in the sidebar, or say “what's next?”. Nothing goes on your calendar until you approve it.",
    clicks: ["My week"], names: ["my week", "week(?:ly)? planner", "study plan(?:ner)?"], words: ["planner", "calendar", "schedule"],
    tools: ["My week"], place: "week",
  },
  {
    id: "due", name: "Due dates and grades",
    what: "I read what's due, your grades and your syllabus from D2L, and work out what you need on a final.",
    how: "Say “what's due this week?” or “what's my grade in” and the class. What's due and Final exam are in All tools, under Plan. Your school has to be connected.",
    clicks: ["All tools", "Plan", "What's due", "Final exam"], names: ["deadline (?:tracker|tool|radar)", "grade (?:tracker|calculator|forecaster)", "final exam (?:tool|calculator)"], words: ["due dates?", "deadlines", "grades"],
    tools: ["What's due", "Final exam"], kinds: ["brief", "classes"],
  },
  {
    id: "lockin", name: "Lock in",
    what: "A focus timer. I study beside you and pull you back when you drift to things like TikTok or YouTube.",
    how: "Say “lock in for 50 minutes”, or click All tools, then Lock in under Plan. Say “stop” to end it.",
    clicks: ["All tools", "Lock in", "Plan"], names: ["lock ?-?in(?: mode| timer)?", "focus (?:mode|timer)"], words: ["timer", "focus", "pomodoro"],
    tools: ["Lock in"], kinds: ["lockin"],
  },
  {
    id: "mac", name: "Doing things on your Mac",
    what: "I can open apps and websites, click and type for you. I ask before anything gets sent, bought or deleted, and I never turn in graded work.",
    how: "Tell me what you want, like “open spotify”. Say “stop” any time. Your Mac asks once for permission, and Settings shows what's allowed.",
    clicks: ["Settings"], names: ["(?:use|control) my (?:computer|mac)", "computer (?:control|use)"], words: ["permissions?"],
    kinds: ["task"],
  },
  {
    id: "talk", name: "Talking to me",
    what: "You can talk instead of typing.",
    how: "Press ⌘⇧Space and speak, or click Talk to Milo. The small mic in the message box turns speech into typed words. To call me by name, say “turn on hands-free”, then start with my name. Say “mute” to stop me listening.",
    clicks: ["Talk to Milo"], names: ["hands[- ]?free(?: mode)?", "talk (?:to (?:you|milo)|out loud)", "voice (?:mode|commands?)", "speech to text"], words: ["dictation", "mic(?:rophone)?", "voice"],
  },
  {
    id: "files", name: "Files, slides and spreadsheets",
    what: "I make real files right in the chat: slides with speaker notes, posters, flyers, resumes, letters, lab reports, spreadsheets that add up, and code.",
    how: "Click Write (in a class or a chat, Tools first), then Make slides, Make a document or Make a spreadsheet. Or say “make slides on” and your topic. Then just say what to change, like “add a slide on the costs”. Under it you save it as PowerPoint, Word, Excel or PDF, or send it to Google. Click Open and edit to type in it yourself.",
    clicks: ["Write", "Make slides", "Make a document", "Make a spreadsheet", "Open and edit"], names: ["(?:slide ?shows?|slides?|presentations?|power ?points?|spreadsheets?|documents?|resumes?|posters?) (?:maker|creator|builder|generator|tool)", "file (?:maker|creator)", "make (?:files|slides|documents|presentations|spreadsheets)"], words: ["slides?", "slide ?shows?", "power ?points?", "presentations?", "spreadsheets?", "excel", "resumes?", "posters?"],
    tools: ["Make slides", "Make a document", "Make a spreadsheet"], kinds: ["make"],
  },
  {
    id: "library", name: "Library",
    what: "Everything we made, in one list with a search bar: chats, notes, cards, homework, papers, slides, pictures, tables and study rooms.",
    how: "Click Library in the sidebar, or say “open my library”. After I make something, say “save it to my notes” or “put it in my study room”.",
    clicks: ["Library"], names: ["(?:past|old) chats", "saved (?:work|notes|homework)", "my library"], words: ["library", "notes"],
    kinds: ["aevos"], place: "library",
  },
  {
    id: "classes", name: "Classes and chats",
    what: "Every class has its own page: what's next, everything you made in it, and the message box, which already knows the class.",
    how: "Click a class in the sidebar, or say “start a new chat”. The dots on a chat rename it, move it to a class or delete it. Classes show up once your school is connected, or say “my classes are” and list them.",
    clicks: [], names: ["class pages?", "add (?:a |my )?class(?:es)?", "(?:rename|move|delete) (?:a |my )?chats?"], words: ["classes", "chats"],
  },
  {
    id: "connect", name: "Connecting school and Google",
    what: "Your school's D2L gives me due dates and grades. Google gives me your calendar, Gmail and Docs.",
    how: "For school, click Connect at the top right, or D2L under Connections in Settings. For Google, click Connect next to Google in Settings.",
    clicks: ["Connect", "Settings"], names: ["connect (?:my )?(?:school|d2l|brightspace|google|calendar)(?: calendar| account)?", "connections"], words: ["d2l", "google"], place: "settings",
  },
  {
    id: "mail", name: "Email and calendar",
    what: "I check your Gmail and calendar, draft emails, and add events. Nothing is sent or added until you say yes.",
    how: "Say “any new emails?”, “draft an email to my professor”, “what's on my calendar?” or “add study group to my calendar”. Google has to be connected in Settings.",
    clicks: ["Settings"], names: ["(?:check|write|draft|send) (?:my )?e-?mails?", "e-?mail (?:tool|drafts?)"], words: ["e-?mails?", "gmail", "inbox", "events?"],
  },
  {
    id: "memory", name: "Remembering things",
    what: "I remember what you tell me, like your classes, exams and how you like help.",
    how: "Say “remember that I study best at night”. What I know, and Forget everything, are in Settings.",
    clicks: ["Forget everything", "Settings"], names: ["remember things(?: about me)?"], words: ["memory"], place: "settings",
  },
  {
    id: "did", name: "What Milo did, and undo",
    what: "A list of everything I've done, with Undo where it's possible.",
    how: "Click Library, then What Milo did, or say “what did you do?”. Say “undo that” to take back the last thing.",
    clicks: ["Library", "What Milo did"], names: ["what (?:you|milo) did", "history of what you did"], words: ["activity", "undo"],
    kinds: ["undo"], place: "did",
  },
  {
    id: "kit", name: "My small apps",
    what: "Study, Sketch, Notes, Sheet (tables and charts), Planner and Pocket (it holds what you copy).",
    how: "Say “open notes”, “open sheet” or “open planner”. For Pocket, select something and say “hold this”, then “drop it” where you want it.",
    clicks: [], names: ["pocket", "sheet app", "notes app", "(?:your|milo'?s) (?:kit|apps)"], words: ["sheet", "spreadsheet", "charts?"],
    kinds: ["hold", "drop", "kit_menu"],
  },
  {
    id: "build", name: "Making a small tool",
    what: "I can make you a small working tool, like a calculator.",
    how: "Tell me what it should do, like “build me a GPA calculator”. It's in All tools, under Plan, as Make a small tool.",
    clicks: ["All tools", "Plan", "Make a small tool"], tools: ["Make a small tool"], names: ["(?:build|make) (?:a |my own )?(?:tool|calculator)s?"],
    kinds: ["build"],
  },
  {
    id: "privacy", name: "Pausing and privacy",
    what: "I only look at your screen when you ask or while a job you started runs. Your own screens are saved only on this Mac. When you're signed in, your chats, the files in them, your notes, your dates, how you write and the homework I bring home are kept in your account, so you have them on every device. What you ask me about goes to my AI so it can answer.",
    how: "Settings has the pause switch, quiet hours, what I'm allowed to use, and what I know about you, with Forget everything.",
    clicks: ["Settings", "Forget everything"], names: ["pause (?:you|milo)", "quiet hours", "what (?:do )?you know about me", "forget (?:everything|me)"], words: ["privacy", "private"], place: "settings",
  },
  {
    id: "help", name: "Settings, shortcuts and feedback",
    what: "Settings has my voice, your account, connections, notifications and outfits.",
    how: "Click your name at the bottom left. Shortcuts: ⌘⇧H opens Aevos, ⌘⇧Space talks to me, ⌘⇧Y looks at your screen, ⌘⇧2 picks an area, ⌘K searches, ⌘N starts a new chat, ⌘⇧0 turns the mic on or off. To report a problem, say “send feedback”.",
    clicks: [], names: ["(?:keyboard )?shortcuts", "report (?:a )?(?:bug|problem)", "change your voice", "settings page"], words: ["account", "notifications?", "settings", "feedback", "shortcut"], place: "settings",
  },
] as const;

const line = (e: GuideEntry) => `- ${e.name}: ${e.what} HOW: ${e.how}`;
/** For his chat: everything there is and the way in, one line each. The same every time, so it is read from the cache. (The steps used
 *  to go in only when a question used certain words; "can something sit in class with me" got none, so he had to guess the way in.) */
export const guideIndex = (): string => `Aevos is the app they are using, and you are its agent. These are its tools and pages:
${GUIDE.map(line).join("\n")}
Questions about you or Aevos are answered from this list, never from a guess: say what it does and the way in, with the button or the words to say exactly as written after HOW. Pick the one they need, never list several. Never say you don't have something that is on it. If they ask for a tool or page that isn't on it, say you don't know of one in Aevos and name the closest thing that is. That is only about tools: anything you can simply answer, explain, write or do on their Mac, you still do. Aevos is a Mac app with a dark look; there is no phone, web or Windows version yet. Never make up a button, menu, page or shortcut. When they are asking about school or how they feel, just answer: no tour of the app.`;

// ---------- reading a question ----------
const low = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
/** The words as they typed them: no "(for <class>)" from a class page, no "hey Milo". */
const asked = (raw: string) => low(raw).replace(/\s*\(for [^()]+\)\s*$/, "").replace(/[?.!\s]+$/, "").replace(/^(?:(?:hey|hi|ok|okay|so|um+|uh+|wait|and|but|also|milo|please)[ ,]+)+/, "");
const SYSTEM = /\b(?:in|on|with|inside|does|is|using|about|of|to) (?:this |the |your )?(?:aevos|milo)(?:'s)?(?: (?:system|app|software|program))?\b|\b(?:in|on|with|inside|using|about|does) (?:this|the|your) (?:app|system|software|program|platform)\b|\b(?:aevos|milo) (?:have|has|do|does|can)\b|\bin here\b/;
const NOUN = "(?:tools?|features?|buttons?|options?|mode)";
const re = (l: readonly string[]) => new RegExp(`\\b(?:${l.join("|")})\\b`);
const NAMES = GUIDE.map((e) => ({ e, name: re(e.names), word: e.words?.length ? re(e.words) : null }));
/** The ways of asking about a tool, not asking for it. */
const HAVE = /^(?:is|are) there\b|^(?:do|does|did) (?:you|we|i|it|this|aevos|milo|the app|this app)(?: (?:app|system|software))?(?: even| actually| also)? have\b|^(?:have you got|you have|you got)\b|^(?:can|could) (?:aevos|this app|the app|this system|this software)\b/;
const HOW = /^(?:how (?:do|can|would|should|does|to|did)\b|where(?:'s| is| are| do| can| did| would)\b|what(?:'s| is| are| does| do)\b|(?:tell|show|teach) me (?:about|how to (?:use|find|open|start|get to|turn))\b|explain (?:how )?(?:to use )?(?:the|your)\b|i (?:can'?t|cannot|don'?t know how to|don'?t know where) (?:find|use|open|see|the)?)/;
const USE = /\b(?:about|use|using|find|open|start|turn (?:on|off)|get to|set up|work|works|do|does|is|are|go|see|connect|add|change|delete|rename|report|make)\b/;
const FILL = /\b(?:turn on|turn off|is|are|there|do|does|did|you|we|i|it|have|has|got|an?|the|my|your|any|some|sort|kind|type|to|how|where|what|what's|where's|which|can|could|would|should|use|using|find|open|start|turn|off|get|set|up|work|works|go|see|connect|add|change|me|tell|show|teach|explain|actually|even|also|here|inside|out|please|know|don't|can't|cannot|aevos|milo|milo's|app|system|software|program|platform|tools?|features?|buttons?|options?|mode|page|section|thing|called|like|built|exactly|now|again|and|or)\b/g;

/** One question about one thing he has: that entry. Null when it is anything else, which his chat (with the guide) answers.
 *  Strict on purpose: "is there a quiz tomorrow" and "how do I graph a parabola" are about school, not about him. */
export function guideFor(raw: string): GuideEntry | null {
  const t = asked(raw);
  if (!t || t.length > 140) return null;
  const have = HAVE.test(t), how = HOW.test(t) && USE.test(t);
  if (!have && !how) return null;
  const about = SYSTEM.test(t);
  const hits = NAMES.filter(({ name, word }) => name.test(t) || (!!word && (about || new RegExp(`${word.source} ${NOUN}\\b`).test(t)) && word.test(t)));
  const best = hits.filter(({ name }) => name.test(t));
  const one = best.length === 1 ? best[0] : !best.length && hits.length === 1 ? hits[0] : null;
  if (!one) return null;
  // nothing else may be left in the line: what is left is what they are really asking about
  const left = t.replace(/^(?:tell|show|teach) me (?:about|how to)\b/, " ").replace(new RegExp(SYSTEM.source, "g"), " ").replace(new RegExp(one.name.source, "g"), " ").replace(one.word ? new RegExp(one.word.source, "g") : /$^/, " ").replace(FILL, " ").replace(/[^a-z0-9]+/g, " ").trim();
  return left ? null : one.e;
}
/** What he says to it: true, short, and the same every time. */
export const guideSays = (raw: string, e: GuideEntry, aloud = false): string => `${HAVE.test(asked(raw)) ? "Yes. " : ""}${e.what} ${aloud ? e.how.match(/^.*?[.?!](?=\s|$)/)?.[0] ?? e.how : e.how}`; // (out loud: the first way in is enough)
const OFFER = "Want me to open it?", OFFER_ALL = "Want me to open All tools?";
/** The page his last line offered to open, from the chat itself: what they asked, and what he said. */
export const offered = (question: string, said: string) => (said.endsWith(OFFER_ALL) ? ("tools" as const) : said.endsWith(OFFER) ? guideFor(question)?.place ?? null : null);

/** "What can you do?", in Aevos. */
export const CAN_DO = "I can help with homework, write papers with you in your own style, make slides, documents and spreadsheets, make study guides and flashcards, listen to lectures, find sources, plan your week, and do things on your Mac. All tools has everything in one place. Ask me how any of it works.";
export const asksWhatHeDoes = (raw: string): boolean => /^(?:what (?:all )?can (?:you|milo|aevos|i|this(?: app| system)?|the app)(?: all| even| actually)? (?:do|help(?: me)? with|use (?:you|this|it) for)(?: (?:for me|here|in here|in aevos|in this app|with (?:you|aevos)))?|what (?:do|does) (?:you|aevos|milo|this app)(?: actually| even)? do|what (?:tools|features) (?:do you have|does (?:aevos|this app|this|milo) have|are (?:there|in (?:here|aevos|this app)))|how (?:do i|can i|to) use (?:aevos|milo|this app|this system|you)|how does (?:aevos|this app|this system|milo) work|(?:show me|what are) (?:all )?your (?:tools|features))$/.test(asked(raw));
