// Which model answers a question in his chat, on the Mac and on the phone, from the words alone (no AI is asked). The big one takes
// everything that can go wrong; the small one takes small talk, his own app and what's due, and starts on ideas in plain words, with
// a way to pass them on before he has said anything (ASK_STRONG). Not sure: the big one. Pure (tests/chatRoute.test.ts).
import { asksWhatHeDoes, guideFor } from "./aevosGuide";
import { saves } from "./costPlan";
import { asksForRest } from "./limitWords";

type Line = { role: string; content: string };
/** `effort` "high" is the model's own setting: nothing is sent for it. */
export type ChatRoute = { model: "fast" | "smart"; effort: "low" | "medium" | "high"; handoff: boolean; why: string };
export type ChatWith = { /** the chat has files */ files?: boolean; pictures?: boolean; /** a homework button, or a practice test they asked him to do */ homework?: boolean };

/** The small model's way out. It has to come before any word of his: once they have read something, he stays with it. */
export const ASK_STRONG = {
  name: "ask_the_strong_model",
  description: "Passes this question on to a stronger model, which then writes the whole answer. Call it FIRST, before you write a single word, whenever you aren't sure your answer would be right and complete: anything to calculate, prove or check, a formula, code, homework, a fact that may have changed or has to be looked up, a fine distinction, or a question you don't fully understand. Don't say that you are doing it. Once you have started to answer, finish it yourself and never call this.",
  input_schema: { type: "object", properties: {} },
};

const any = (...l: string[]) => new RegExp(`(?:^|[^a-z])(?:${l.join("|")})(?![a-z])`);
const all = (...l: string[]) => new RegExp(`^(?:${l.join("|")})$`);

/** As typed or as heard, made plain: no "hey Milo, um", no "(for <class>)", the usual typos. */
function plain(raw: string): string {
  let t = raw.toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/\s*\(for [^()]+\)\s*$/, "").replace(/\s+/g, " ").trim();
  t = t.replace(/\b(?:wh?ats|wh?uts|wats|wahts|what's)\b/g, "what is").replace(/\b(?:wh?ut|waht|wat)\b/g, "what").replace(/\b(?:who's|whos)\b/g, "who is").replace(/\bwhen's\b/g, "when is").replace(/\bhow's\b/g, "how is").replace(/\b(?:teh|da)\b/g, "the").replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\b(?:pls|plz)\b/g, "please").replace(/\bn\b/g, "and").replace(/\bdont\b/g, "don't").replace(/\bim\b/g, "i'm")
    .replace(/\bdif+e?r+[ae]?n[cs]e?s?\b/g, "difference").replace(/\bexp(?:l[ae]i?|al|li)[ai]?ne?\b/g, "explain").replace(/\bdefin(?:e|ition|ation|ision) (?=of\b)/g, "definition ");
  for (let was = ""; was !== t; ) (was = t), (t = t.replace(/^(?:(?:hey|hi|yo|ok(?:ay)?|so|um+|uh+|er+|like|well|alright|milo|please|quick question|real quick|(?:can|could|would) you(?: please)?(?= (?:explain|tell|describe|define|give|list|name))|(?:i was|i'm|just) (?:just )?wondering|do you know|remind me|tell me again)[\s,.:!-]+)+(?=\S)/, "").trim());
  return t.replace(/[\s,]+(?:please|thanks|again|lol|milo|real quick)?[?.!\s]*$/, "").replace(/[?.!\s]+$/, "");
}

const WRONG = /\b(?:wrong|incorrect|mistake|not (?:right|correct|true)|isn't (?:right|correct|it)|doesn't (?:make sense|look right|add up|work)|makes? no sense|don't (?:get|understand|follow|see)|didn't (?:get|understand)|do not (?:get|understand)|(?:still|so|really|i'm|kinda) (?:\w+ )?(?:confused|lost|stuck)|are you sure|you sure|double ?check|check (?:that|it|again)|try (?:that |it )?again|no it (?:is|was)|that's not)\b|\b(?:doesnt|didnt) (?:make sense|get)\b/;
/** Subjects made of numbers, formulas and signs: the big one also explains the ideas there. (stems, for typos and endings) */
const NUMBERS = /\b(?:deriv\w*|differentia(?:l|te|tion)\w*|int[eg]+[r]?[ag]+\w*l\w*|antideriv\w*|limits? (?:of|as|at)|calculus|calc|algebra\w*|trig\w*|geometr\w*|matri\w+|vectors?|eigen\w*|determinants?|polynomial\w*|quadratic\w*|logarithm\w*|logs?|exponen\w*|fraction\w*|equations?|formulas?|theorems?|proofs?|slopes?|asymptot\w*|sine|cosine|tangent|probabilit\w*|statistic(?:s|al)|stats|standard deviation\w*|std|varianc\w*|covarianc\w*|correlation\w*|regression\w*|(?:p|z|t|f|r|chi)[- ]?(?:values?|scores?|tests?|squared?|statistics?)|confidence intervals?|hypothes[ie]s test\w*|null hypothes[ie]s|central limit|bayes\w*|distributions?|sampling|margin of error|means?,? (?:and|or) medians?|velocit\w*|accelerat\w*|momentum|torque|kinematic\w*|inertia|kinetic|joules?|newtons?|newton's|physics|voltage|circuits?|ohm\w*|capacit\w*|entropy|enthalpy|thermodynam\w*|gibbs|stoichio\w*|molar\w*|moles?|titrat\w*|redox|oxidation (?:state|number)s?|ph|pka|orbitals?|hybridi[sz]ation|chemistry|chem|equilibri\w*|half[- ]li(?:fe|ves)|npv|irr|wacc|capm|present value|future value|compound interest|amorti[sz]\w*|depreciat\w*|debits?|journal entr\w+|accounting|marginal|elasticit\w*|big[- ]?o|recursi\w*|algorithm\w*|area of|volumes?|perimeter|circumference|triang\w*|prime numbers?|pi)\b/;
const NUMBER_WORD = "(?:\\d[\\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half|a third|a quarter)";
const SUM = new RegExp(`[=^√∫∑≤≥≠±÷×²³π%$]|\\d\\s*[-+*/x<>]\\s*[\\da-z(]|\\bper ?cent\\w*\\b|\\b${NUMBER_WORD} (?:\\w+ )?(?:plus|minus|times|divided by|over|squared|cubed|to the|out of)\\b|\\bsq(?:uare|rt)\\b|\\bcube root\\b`);
const WORK = /\b(?:solve|slove|calc[ul]+\w*|calculat\w*|comput(?:e|ing)|integrate|differentiate|derive|prove|simplify|factor (?:this|the|out|x)|evaluate|convert|balance (?:the|this)|graph|plot|estimate|round|work (?:it|this|that) out|how (?:many|much|far|fast|long|old|tall|big)|average|median|gpa|odds|step[- ]by[- ]step|steps|walk me through|show (?:me )?(?:your |the )?work|homework|hw|worksheet|assignment|problem|exercise|question|quiz|exam|test|practice|answers?|teach|help me|check (?:my|this)|grade|score|chapter|page|slides?|lab)\b/;
const CODE = /```|[{};]\s*(?:\n|$)|=>|\b(?:code|coding|python|java|javascript|typescript|sql|html|css|c\+\+|excel|vlookup|regex|debug\w*|compil\w*|syntax|(?:for|while) loops?|a function (?:that|to|which)|null pointer|stack trace|api|git|script|programming|pointers?|linked lists?|data structures?|binary)\b/;
const WRITING = /\b(?:write|writing|draft|rewrite|reword|rephrase|paraphrase|proofread|edit|essay|paper|paragraph|thesis|outline|e-?mail|text (?:to|my|back)|letter|resume|cv|discussion post|post|reflection|speech|statement|introduction|intro|conclusion|caption|poem|summary of my|reply|respond|cit(?:e|es|ing|ation\w*)|bibliograph\w*|mla|apa)\b/;
const LOOK_UP = /\b(?:latest|news|newest|recent(?:ly)?|current(?:ly)?|today|tonight|tomorrow|yesterday|right now|this (?:week|month|year|season|semester)|last (?:week|month|year|night)|next (?:week|month|year)|20[2-9]\d|look (?:it |this |that )?up|search|google|sources?|articles?|find|website|link|who is|who won|winner|playing|scores?|weather|price|(?<!opportunity |marginal |fixed |sunk |variable |social |external |transaction |switching )costs?|worth|salary|salaries|minimum wage|interest rate|inflation rate|unemployment rate|population|stock|president|ceo|governor|mayor|senator|election|law in|legal|laws?|hours|open|close[sd]?|address|phone number|deadline|tcu|campus|professor|prof|teacher|version|release[ds]?|coming out|statistics on|how many people|record)\b/;
const HARM = /\b(?:suicid\w*|kill (?:myself|me)|self[- ]harm\w*|hurt(?:ing)? myself|cut(?:ting)? myself|want to die|end it all|overdos\w*|abus(?:e|ed|ing) me|raped?|assaulted)\b/;
/** What can hurt somebody when it is wrong. */
const MEDICINE = /\b(?:side effects?|dos(?:e|es|age)|medication\w*|medicines?|ibuprofen|advil|tylenol|acetaminophen|adderall|ritalin|xanax|melatonin|nicotine|antidepressants?|birth control|plan b|pregnan\w*|symptoms?|allerg\w*|stds?|stis?|bleach|drunk|hangover|safe to)\b/;
const ABOUT_THEM = /\b(?:i|i'm|i've|i'd|i'll|me|my|mine|myself|we|our|us)\b/;
/** What the thing is in, not what is asked: "world war 2", "the 14th amendment", "the 1920s", "give me 3 examples". */
const NAMES_WITH_NUMBERS = /\b(?:world war|ww|wwi*|type|phase|stage|article|part|act|henry|louis|apollo|title|level) ?\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th) (?:amendment|centur(?:y|ies)|dynasty|crusade|republic)\b|\b1\d{3}'?s?\b|\b(?:give me|list|name|tell me|what are)(?: the)?(?: top| main| some)? \d{1,2} (?=(?:main |good |real |key |big |short |quick )?(?:examples?|causes?|reasons?|effects?|types?|kinds?|parts?|ways?|things?|features?|branches|stages?|steps?|themes?|ideas?|facts?|differences?)\b)/g;

const HELLO = "(?:milo|hey+|hi+|hello|yo+|sup|what is up|wassup|good (?:morning|afternoon|evening|night)|gm|gn|how (?:are you|is it going|is your day|are things)(?: doing| today| going)*|you there|are you there|i'm (?:back|here|good|fine|ok(?:ay)?)|not much|nothing much|nm)";
const THANKS = "(?:(?:ok(?:ay)? |cool |awesome |great |perfect |alright |no |yeah |wow )*(?:thanks|thank you|thx|ty|tysm|thank u|appreciate (?:it|you|that))(?: so much| a lot| a ton| again| milo| man| bro| dude| for (?:the |your |all (?:the |your )?)?(?:help|that|this|everything))*)";
const NOD = "(?:ok(?:ay)?|k+|kk|cool|nice|great|perfect|awesome|sweet|bet|got it|gotcha|makes sense|that makes sense|i see|i get it(?: now)?|oh|ah|wow|lol|lmao|haha+|ha|good|alright|right|sounds good|will do|never ?mind|nvm|all good|no worries|word|dope|sick|fire|that helps|that helped|that was helpful|you(?:'?re|r) (?:the best|awesome|great|funny|the goat|a lifesaver)|love it|love you|goat)";
const BYE = "(?:bye+|goodbye|see (?:ya|you)(?: later| tomorrow)?|later|cya|ttyl|good ?night|peace|talk (?:to you )?later|i'm (?:done|going to bed|heading out)(?: for (?:today|tonight|now))?)";
const TALK = all(`(?:${HELLO}|${THANKS}|${NOD}|${BYE})(?:[\\s,.!]+(?:${HELLO}|${THANKS}|${NOD}|${BYE}|milo|man|bro|dude|buddy))*`, "(?:who|what) are you", "what is your name", "are you (?:real|a robot|an? ai|human|a person)", "tell me a joke", "(?:tell me )?another joke", "what (?:time|day|date) is it(?: today| right now| now)?", "what is (?:the time|the date|today'?s date|today)", "how old are you", "do you (?:sleep|eat|have (?:friends|feelings|a name))", "i'm bored");
const IS_NOD = all(`(?:${NOD}|yes|yeah|yep|yup|ya|sure|no|nope|nah|please|yes please|go ahead|do it|sure thing|ok(?:ay)? (?:sure|yes|do it|go ahead))(?:[\\s,.!]+(?:${NOD}|yes|please|do it|go ahead))*`);
const DUE = /^(?:(?:so )?what (?:all )?(?:is|are|do i have|homework|assignments?|stuff is|else is)|what time is|do i have|did i miss|am i missing|is there|are there|is|anything|any|when is|when are|when do i have|show me|tell me|list|which|got)\b.{0,60}\b(?:due|homework|hw|assignments?|exams?|quiz(?:zes)?|tests?|midterms?|finals?|deadlines?|class(?:es)?|lecture)\b.{0,30}$|^(?:am i (?:all )?caught up|what is (?:on )?(?:my|this) week(?: look like)?|how is my week(?: look(?:ing)?)?|what does my week look like|what is (?:next|coming up|on my plate|on my schedule))(?: (?:today|tomorrow|this week|next week))?$/;
/** Words that make it more than a look at the list. */
const NOT_DUE = /\b(?:due to|how|why|explain|cover(?:s|ed)?|study|plan|prepare|first|need|get|grades?|score|answers?|help|write|about|mean|difference|should|have to|questions?|average|worth|on (?:my|the|this) (?:\w+ )?(?:exam|test|quiz|midterm|final))\b/;
const DUE_THEIRS = /\b(?:due|deadlines?|i|my|today|tomorrow|tonight|this week|next week|this weekend|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/;
const OWN_APP = /\b(?:aevos|this app|the app|in here|your (?:tools|features|settings|panel|voice|frog))\b/;
const ASKS_APP = /^(?:where|how (?:do|can|would) i|how does|what does|what is|can (?:i|you|aevos|this)|does|do you|is there|show me|which)\b/;
const WORD = /^(?:what does (?:the word |the term )?"?([a-z'-]+(?: [a-z'-]+){0,2}?)"? mean(?: in english)?|define (?:the word )?"?([a-z'-]+)"?|(?:what is )?(?:the |a )?(?:definition|meaning|synonyms?|antonyms?|opposite) (?:of|for) (?:the word )?"?([a-z'-]+)"?|(?:what is )?(?:another|a better) word for "?([a-z'-]+)"?|how do (?:you|i) (?:spell|pronounce|say) "?([a-z'-]+)"?)$/;
const NOT_A_WORD = /\b(?:it|this|that|these|those|he|she|they|you|my|his|her|their|your|professor|prof|one)\b/;
const IDEA = /^(?:what (?:is|are|was|were|does|do|did|causes?|caused|makes?|made|happened|happens)|explain|describe|define|tell me (?:about|what|why|how)|the difference|difference|compare|contrast|why (?:do|does|did|is|are|was|were|has|have)|how (?:do|does|did|is|are|was|were|has|have) (?!i\b|you\b|we\b)|who (?:was|were|invented|discovered|wrote|painted|founded)|when (?:was|were|did)|where (?:was|were|did)|give me (?:an? |some |a few |\d+ )?(?:\w+ )?(?:examples?|reasons?|list|causes)|(?:some )?examples? of|list|name|summari[sz]e|in (?:simple|plain) (?:words|terms|english))\b/;
const DEEP = /\b(?:in (?:depth|detail|full)|detailed|thorough(?:ly)?|everything|full|complete|long|essay|analy[sz]e|argue|argument|critique|evaluate|should|best|better|which one|do you think|your opinion|worth it)\b/;
const REST = /^(?:(?:and|but|so|then|or|wait|also|no|yes|yeah)[\s,]+)*(?:why|why (?:not|though|is that|does that|so)|how|how (?:come|so|is that)|like what|like how|for example|such as|meaning|what (?:do|did) you mean.*|what does (?:it|that|this).*|what (?:about|if|else)\b.*|how about\b.*|explain(?: (?:it|that|this|more|again|further|better|simpler|why|how|the).*)?|(?:tell me |say |a bit |a little |some |one |once )?more(?: (?:about|on|like|detail|please).*)?|go (?:on|deeper)|keep going|continue|(?:the )?(?:rest|next|last|first|second|third|other)(?: one| part| step| thing)?(?: (?:again|too))?|another(?: one| example)?|(?:give me |show me |can i (?:get|have|see) )?(?:an?(?:other)? |some |one )?(?:more )?examples?(?: of (?:it|that|this|one))?|(?:make (?:it|that) |say (?:it|that) |but |in )?(?:shorter|longer|simpler|short|simple|again|simple (?:words|terms)|plain english|english|bullets?|bullet points|a list|a table)|(?:shorter|simpler|longer) please|really|is that (?:all|it|true|right)|which(?: one)?|when|where|who|and\??|(?:is|are|was|were|does|do|did|can|could|would) (?:it|that|this|they|those|these|he|she)\b.*)$/;
/** It points at what was said before. */
const POINTS = /\b(?:it|its|that|this|these|those|they|them|their|he|she|him|her|his|the (?:first|second|third|last|other|same|former|latter|above)|you (?:said|just|mentioned|wrote)|above|earlier|before that|one)\b/;
const HIS_MATH = /\$[^$\n]+\$|```|\d\s*[-+*/=×÷^]\s*\d/;

const big = (why: string, effort: ChatRoute["effort"] = "medium"): ChatRoute => ({ model: "smart", effort, handoff: false, why });
const small = (why: string): ChatRoute => ({ model: "fast", effort: "low", handoff: false, why });
const starts = (why: string): ChatRoute => ({ model: "fast", effort: "medium", handoff: true, why });

/** `talk`: this chat, the newest question last (without the app's note on their other chats). */
export function chatRoute(talk: Line[], w: ChatWith = {}): ChatRoute {
  const said = talk.at(-1)?.content ?? "";
  // solving their work, and reading pictures, keep the deepest thinking
  if (w.homework || w.pictures) return big(w.homework ? "homework" : "pictures", "high");
  if (w.files) return big("files");
  if (said.startsWith('(We\'re working on "')) return big("lesson"); // (App.tsx says so while a lesson is up)
  return route(talk, 0);
}
function route(talk: Line[], back: number): ChatRoute {
  const said = talk.at(-1)?.content ?? "", t = plain(said), before = talk.slice(0, -1), his = before.at(-1)?.role === "assistant" ? before.at(-1)!.content : "";
  if (!t) return big("empty");
  if (HARM.test(t)) return big("care");
  if (t.length > 200 || /\n\s*\S/.test(said.trim())) return big("long");
  // a short yes or okay answers what he asked, if he asked: then it is about that
  const asked = /\?["”)*_\s]*$/.test(his.slice(-200));
  if (IS_NOD.test(t) && his && (asked || !TALK.test(t))) return follow(before, back, his);
  if (TALK.test(t)) return small("small talk");
  if (WRONG.test(t)) return big("doubt");
  if (SUM.test(t)) return big("numbers");
  if (guideFor(said) || asksWhatHeDoes(said)) return small("his app");
  if (DUE.test(t) && DUE_THEIRS.test(t) && !NOT_DUE.test(t)) return small("due");
  if (asksForRest(said, his)) return follow(before, back, his);
  if (CODE.test(said) || CODE.test(t)) return big("code");
  if (OWN_APP.test(t) && ASKS_APP.test(t) && t.length < 90 && !WRITING.test(t) && !NUMBERS.test(t)) return small("his app");
  if (/\d/.test(t.replace(NAMES_WITH_NUMBERS, " "))) return big("numbers");
  if (NUMBERS.test(t) || (/\bcalc|math|algebra|stat|physics|chem|account|financ/i.test(/\(for ([^()]+)\)\s*$/.exec(said)?.[1] ?? "") && !WORD.test(t))) return big("a subject with numbers");
  if (REST.test(t) && t.length < 80) return follow(before, back, his);
  const word = WORD.exec(t);
  if (word && !NOT_A_WORD.test(word.slice(1).find(Boolean) ?? "")) return small("a word");
  if (WORK.test(t)) return big("work");
  if (WRITING.test(t)) return big("writing");
  if (LOOK_UP.test(t)) return big("look-up");
  if (MEDICINE.test(t)) return big("care");
  if (ABOUT_THEM.test(t.replace(/^(?:tell|give|show) me\b/, ""))) return big("about them");
  if (POINTS.test(t) && t.length < 80) return his ? follow(before, back, his) : big("points at something");
  if (IDEA.test(t) && !DEEP.test(t) && t.length <= 160) return starts("idea");
  return big("not sure");
}
/** It is about what came before: as big as that was. The chat doesn't say who answered, so the question before it is looked at again.
 *  One the small model had passed on has the same way out now. His own numbers or code count as a big answer too. */
function follow(before: Line[], back: number, his: string): ChatRoute {
  const at = before.map((m) => m.role).lastIndexOf("user");
  if (at < 0 || back > 6 || HIS_MATH.test(his)) return big("follow-up");
  const was = route(before.slice(0, at + 1), back + 1);
  return was.model === "smart" ? big("follow-up") : starts("follow-up");
}

/** The same with the switches (costPlan.ts). null: as it was before there was a route. Without a way out, ideas go to the big one. */
export function routed(talk: Line[], w: ChatWith = {}): ChatRoute | null {
  if (!saves("ROUTE")) return null;
  const r = chatRoute(talk, w);
  return r.handoff && !saves("HANDOFF") ? big(r.why) : r;
}
