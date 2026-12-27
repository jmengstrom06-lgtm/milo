// "Research X and use Chrome", "I need 5 sources on X", "open a tab and look up X": the student wants to KNOW something.
// That is Milo's research, whatever window they named; clicking around a browser is for doing things. Pure.
// (Dec 26 2026: naming Chrome sent a research request to screen clicking, which can answer in 8 words.)

export type Finding = {
  question: string;
  /** a written report with sources, or a quick answer */
  report: boolean;
  /** they named Chrome: the sources open there too */
  chrome: boolean;
  /** "(for Introduction to Criminal Justice)" */
  course: string;
};

const CHROME = /\b(?:google )?chrome(?: browser)?\b|\bbrowser\b|\b(?:new |browser )?tabs?\b/i;
const ASK = String.raw`(?:(?:hey |ok |okay )?milo,?\s*)?(?:(?:can|could|would) you |please |i (?:need|want) you to |i'?d like you to |i need to |help me )*`;
// "research" is a request only as a verb with a topic: "the research shows", "my research homework" and "market research" are not
const VERB = new RegExp(String.raw`^${ASK}research\s+(?!homework|paper|notes?|methods?|project|assignment|folder|on my\b)\S|\b(?:do|conduct|run)\s+(?:some |a bit of |more |deep |a little )*research\b|\b(?:and|then|to)\s+research\s+(?!it\b|that\b)\S|\bresearch\s+(?:on|into|about|whether|how|why)\b`, "i");
const LOOK = /\b(?:look (?:up|into)|find out|find (?:me )?(?:some |more |good )?(?:info|information|facts|evidence|articles|studies)|report back)\b/i;
// "5 scholarly sources on X": the topic follows. "sources for my essay" is about their paper (its own tool)
const SOURCES = /\b(?:find|need|get|give|want|show|look for|search for)\b[^.?!]{0,40}\b(?:sources?|articles|studies|journals)\s+(?:on|about|for|that|regarding|covering|of)\s+(?!(?:my|this|the|our|an?)\s+(?:\w+\s+){0,2}(?:papers?|essays?|docs?|documents?|drafts?|assignments?)\b)/i;
// doing something, or something only their own accounts or screen know
const DOING = /\b(?:stop|cancel|quit|close|pause|delete|remove|rename|move|put|call|join|message|complete|finish|solve|do number|teach me|explain|cart|open (?:my|the)|show (?:me )?my|click|fill|submit|turn in|log ?in|sign (?:in|up|me)|register|buy|purchase|order|book|reserve|download|upload|paste|post|send|e-?mail|text (?:him|her|them|my)|apply|add (?:it|them|this|that|to)|schedule|print|play|watch)\b/i;
// a problem on the page, or something about their own classes
const WORK = /\b(?:problems?|number|question|exercise|part|chapter|page) (?:#?\d+|[a-z]\b)|\b(?:my|our|the) (?:next |last |final )?(?:exam|quiz|test|midterm|final|grade|score)s?\b|\b(?:exam|quiz|test|midterm) \d+\b|\bwhat (?:did )?i (?:got|get|made|need)\b|\bdue\b/i;
const THEIRS = /\b(?:d2l|brightspace|blackboard|canvas|gmail|google (?:docs?|drive|sheets?|slides?|classroom|calendar)|chat ?gpt|claude|gemini|quizlet|amazon|ebay|youtube|netflix|instagram|tiktok|reddit|spotify|my (?:grades?|class(?:es)?|syllabus|e-?mail|inbox|professor|assignments?|homework|paper|essay|notes?|doc|account|screen|calendar))\b|\b(?:this|the|that) (?:page|article|pdf|screen|chapter|reading|worksheet)\b|\bon my screen\b|\bsyllabus\b/i;
const WRITING = /\b(?:write|draft|essay|paper|discussion post|cite|citations?|works cited|bibliography|edit|proofread|flash ?cards?|study guide|quiz|practice)\b/i;

export function findingOf(raw: string): Finding | null {
  let text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 1500) return null;
  const c = text.match(/\s*\(for ([^()]{2,80})\)\s*$/);
  if (c) text = text.slice(0, c.index).trim();
  const sources = SOURCES.test(text) && !/\b(?:cite|citations?|works cited|bibliography|my (?:paper|essay|draft|doc))\b/i.test(text);
  if (!sources && ((!VERB.test(text) && !LOOK.test(text)) || WRITING.test(text))) return null;
  if (DOING.test(text) || THEIRS.test(text) || WORK.test(text)) return null;
  const chrome = CHROME.test(text);
  const lookup = /\blook up\b/i.test(text) && !/\b(?:research|report back|find out whether|sources?|compare|pros and cons)\b/i.test(text);
  // without Chrome in it a plain "look up X" already goes to research by itself: only claim what would go wrong
  const report = !lookup && (sources || VERB.test(text) || /\b(?:report back|evidence|articles|studies|whether|pros and cons|compare)\b/i.test(text));
  const question = text
    .replace(/^(?:(?:hey |ok |okay )?milo,?\s*)?(?:can you |could you |please |i (?:need|want) you to |i'?d like you to )*/i, "")
    .replace(/^(?:open|use|in|on|go to|pull up)\s+(?:up\s+)?(?:a\s+|the\s+|my\s+)?(?:new\s+)?(?:google\s+)?(?:chrome(?:\s+browser)?|browser)(?:\s+tab)?\s*(?:,|and then|and|then|to)?\s*/i, "")
    .replace(/^(?:open)\s+(?:a\s+)?(?:new\s+)?tab(?:\s+in chrome)?\s*(?:,|and then|and|then|to)?\s*/i, "")
    .replace(/\s*\b(?:and |then )?(?:use|using|with|in|on) (?:the |my |google )?(?:google )?chrome(?: browser)?\b/gi, "")
    .replace(lookup ? /^look up\s+/i : /^$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (question.split(" ").length < 2 && !lookup) return null;
  if (!question) return null;
  return { question: question.slice(0, 1200), report, chrome, course: c?.[1].trim() ?? "" };
}
