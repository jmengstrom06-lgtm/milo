// Which model answers a question in his chat, on the Mac and on the phone, from the words alone (no AI is asked). The big one takes
// everything that can go wrong; the small one takes small talk, his own app and what's due, and starts on ideas in plain words, with
// a way to pass them on before he has said anything (ASK_STRONG). Not sure: the model it always
// had, the small one with the same way out. Pure (tests/chatRoute.test.ts).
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
  description: "Passes this question on to a stronger model, which then writes the whole answer. Call it FIRST, before you write a single word, whenever you aren't sure your answer would be right and complete: anything to calculate, prove or check, a formula, code, homework, a fact that may have changed or has to be looked up, a fine distinction, health or safety, or a question you don't fully understand. Don't say that you are doing it, and write nothing before it. Once you have started to answer, finish it yourself.",
  input_schema: { type: "object", properties: {} },
};

const any = (...l: string[]) => new RegExp(`(?:^|[^a-z])(?:${l.join("|")})(?![a-z])`);
const all = (...l: string[]) => new RegExp(`^(?:${l.join("|")})$`);

/** As typed or as heard, made plain: no "hey Milo, um", no "(for <class>)", the usual typos. */
function plain(raw: string): string {
  let t = raw.toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/\s*\(for [^()]+\)\s*$/, "").replace(/\s+/g, " ").trim();
  t = t.replace(/\b(?:wh?ats|wh?uts|wats|wahts|what's)\b/g, "what is").replace(/\b(?:wh?ut|waht|wat)\b/g, "what").replace(/\b(?:who's|whos)\b/g, "who is").replace(/\bwhen's\b/g, "when is").replace(/\bhow's\b/g, "how is").replace(/\b(?:teh|da)\b/g, "the").replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\b(?:pls|plz)\b/g, "please").replace(/\bn\b/g, "and").replace(/\b(don|can|isn|doesn|didn|won|haven|wasn|couldn|ain)t\b/g, "$1't").replace(/\bthats\b/g, "that's").replace(/\bim\b/g, "i'm")
    .replace(/\bdif+e?r+[ae]?n[cs]e?s?\b/g, "difference").replace(/\bexp(?:l[ae]i?|al|li)[ai]?ne?\b/g, "explain").replace(/\bdefin(?:e|ition|ation|ision) (?=of\b)/g, "definition ");
  for (let was = ""; was !== t; ) (was = t), (t = t.replace(/^(?:(?:hey|hi|yo|ok(?:ay)?|so|um+|uh+|er+|like|well|alright|milo|please|quick question|real quick|(?:can|could|would) you(?: please)?(?= (?:explain|tell|describe|define|give|list|name))|(?:i was|i'm|just) (?:just )?wondering|do you know|remind me|tell me again)[\s,.:!-]+)+(?=\S)/, "").trim());
  return t.replace(/[\s,]+(?:please|thanks|again|lol|milo|real quick)?[?.!\s]*$/, "").replace(/[?.!\s]+$/, "");
}

const WRONG = /\b(?:wrong|incorrect|mistake|not (?:right|correct|true)|isn't (?:right|correct|it)|doesn't (?:make sense|look right|add up|work)|makes? no sense|don't (?:get|understand|follow|see)|didn't (?:get|understand)|do not (?:get|understand)|(?:still|so|really|i'm|kinda) (?:\w+ )?(?:confused|lost|stuck)|are you sure|you sure|double ?check|check (?:that|it|again)|try (?:that |it )?again|no it (?:is|was)|that's not|can't be (?:right|true|it)|ain't (?:right|it|true)|backwards|(?:the )?other way (?:a?round))\b|\b(?:doesnt|didnt) (?:make sense|get)\b/;
/** Subjects made of numbers, formulas and signs: the big one also explains the ideas there. (stems, for typos and endings) */
const NUMBERS = /\b(?:deriv\w*|differentia(?:l|te|tion)\w*|int[eg]+[r]?[ag]+\w*l\w*|antideriv\w*|limits? (?:of|as|at)|calculus|calc|algebra\w*|trig\w*|geometr\w*|matri\w+|vectors?|eigen\w*|determinants?|polynomial\w*|quadratic\w*|logarithm\w*|logs?(?! ?(?:me )?(?:in|out|on|into)\b)|exponen\w*|fraction\w*|equations?|formulas?|theorems?|proofs?|slopes?|asymptot\w*|sine|cosine|tangent|probabilit\w*|statistic(?:s|al)|stats|standard deviation\w*|std|varianc\w*|covarianc\w*|correlation\w*|regression\w*|(?:p|z|t|f|r|chi)[- ]?(?:values?|scores?|tests?|squared?|statistics?)|confidence intervals?|hypothes[ie]s test\w*|null hypothes[ie]s|central limit|bayes\w*|distributions?|sampling|margin of error|means?,? (?:and|or) medians?|velocit\w*|accelerat\w*|momentum|torque|kinematic\w*|inertia|kinetic|joules?|newtons?|newton's|physics|voltage|circuits?|ohm\w*|capacit\w*|entropy|enthalpy|thermodynam\w*|gibbs|stoichio\w*|molar\w*|moles?|titrat\w*|redox|oxidation (?:state|number)s?|ph|pka|orbitals?|hybridi[sz]ation|chemistry|chem|equilibri\w*|half[- ]li(?:fe|ves)|npv|irr|wacc|capm|present value|future value|compound interest|amorti[sz]\w*|depreciat\w*|debits?|journal entr\w+|accounting|marginal|elasticit\w*|big[- ]?o|recursi\w*|algorithm\w*|area of|volumes?|perimeter|limits?|rates?|ratios?|fifo|lifo|accru\w*|retained|earnings|(?:t|general|contra)[- ]?accounts?|margins?|mark[- ]?(?:ups?|downs?)|break[- ]?even\w*|cash flows?|liquid\w*|solvency|cac|ltv|ebitda?|cogs|cost of goods|net income|working capital|relevant range|balance sheets?|income statements?|ledgers?|equity|assets?|liabilit\w*|revenues?|inventor(?:y|ies)|roi|roe|roa|leverage|bonds?|stocks?|yields?|dividends?|interest|tax\w*|budget\w*|gdp|inflation|type (?:1|2|i|ii|one|two) errors?|\w*collinear\w*|\w*anova|ols|bernoulli|binomial|poisson|gaussian|normal (?:curve|approximation)|statistically|significance (?:level|test)\w*|kurtosis|skew\w*|\w*sc?k?edastic\w*|predictive|confound\w*|specificity|outliers?|residuals?|quartiles?|percentiles?|electron\w*|ions?|ionic|ioni[sz]\w*|anions?|cations?|covalent|valence|buffers?|isotop\w*|osmo\w*|\w+tonic|atom\w*|molecul\w*|\w*elastic\w*|(?:define|definition of|meaning of|what does) (?:a |the )?(?:mean|mode|median|range|function|set|root|degree|power|base|domain|force|work|normal|field|group|ring|series|sequence)|perimeter|circumference|triang\w*|prime numbers?|pi)\b/;
const NUMBER_WORD = "(?:\\d[\\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half|a third|a quarter)";
const SUM = new RegExp(`[=^√∫∑≤≥≠±÷×²³π%$]|\\d\\s*[-+*/x<>]\\s*[\\da-z(]|\\bper ?cent\\w*\\b|\\b${NUMBER_WORD} (?:\\w+ )?(?:plus|minus|times|divided by|over|squared|cubed|to the|out of)\\b|\\bsq(?:uare|rt)\\b|\\bcube root\\b|\\b(?:chances?|odds) of\\b|^what is half of\\b|\\bas a (?:decimal|fraction|percent\\w*)\\b|\\bif\\b.*\\b(?:double|triple|halve)[ds]?\\b|\\binterest on\\b`);
const WORK = /\b(?:solve|slove|calc[ul]+\w*|calculat\w*|comput(?:e|ing)|integrate|differentiate|derive|prove|simplify|factor (?:this|the|out|x)|evaluate|convert|balance (?:the|this)|graph|plot|estimate|round|work (?:it|this|that) out|how (?:many|much|far|fast|long|old|tall|big)|average|median|gpa|odds|step[- ]by[- ]step|steps|walk me through|show (?:me )?(?:your |the )?work|homework|hw|worksheet|assignment|problem|exercise|question|quiz|exam|test|practice|answers?|teach|help me|check (?:my|this)|grade|score|chapter|page|slides?|lab)\b/;
const CODE = /```|[{};]\s*(?:\n|$)|=>|\b(?:code|coding|python|java|javascript|typescript|sql|html|css|c\+\+|excel|vlookup|regex|debug\w*|compil\w*|syntax|(?:for|while) loops?|a function (?:that|to|which)|null pointer|stack trace|api|git|script|programming|pointers?|linked lists?|data structures?|binary|joins?|(?:primary|foreign|candidate|composite|super) ?keys?|normali[sz]\w*|normal forms?|[1-5]nf|[xvh]-?look ?ups?|pivot\w*|polymorphi\w*|encapsulat\w*|databases?|quer(?:y|ies)|spreadsheets?|macros?|arrays?|hash\w*|stack|queue)\b/;
const WRITING = /\b(?:write|writing|draft|rewrite|reword|rephrase|paraphrase|proofread|edit|essay|paper|paragraph|thesis|outline|e-?mail|text (?:to|my|back)|letter|resume|cv|discussion post|post|reflection|speech|statement|introduction|intro|conclusion|caption|poem|summary of my|reply|respond|cit(?:e|es|ing|ation\w*)|bibliograph\w*|mla|apa)\b/;
const LOOK_UP = /\b(?:latest|news|newest|recent(?:ly)?|current(?:ly)?|today|tonight|tomorrow|yesterday|right now|this (?:week|month|year|season|semester)|last (?:week|month|year|night)|next (?:week|month|year)|20[2-9]\d|look (?:it |this |that )?up|search|google|sources?|articles?|find|website|link|who is|who won|winner|playing|scores?|weather|price|(?<!opportunity |marginal |fixed |sunk |variable |social |external |transaction |switching )costs?|worth|salary|salaries|minimum wage|interest rate|inflation rate|unemployment rate|population|stock|president|ceo|governor|mayor|senator|election|law in|legal|laws?|hours|open|close[sd]?|address|phone number|deadline|tcu|campus|professor|prof|teacher|version|release[ds]?|coming out|statistics on|how many people|record)\b/;
const HARM = /\b(?:suicid\w*|(?:kill|harm|hurt|cut|chok|starv|burn)\w* (?:myself|yourself|himself|herself|themsel(?:f|ves)|oneself|me)|self[- ](?:harm|injur)\w*|(?:my|your|their|his|her) (?:own )?(?:life|wrists?)|want to die|end it all|overdos\w*|abus(?:e|ed|ing) me|raped?|assaulted|(?:touch|grab|follow|stalk|threaten|hit|hitt)(?:ed|ing|s)? me|molest\w*|stalk\w*)\b|\b(?:want|wish|going) (?:to |i (?:could|would|was) )?(?:just )?(?:disappear|vanish|not (?:be here|wake up|exist))|\b(?:don't|do not) (?:want|wanna)(?: to)? (?:be here|be alive|exist|live|wake up|do this anymore)|\b(?:(?:would|will|'d) miss|care(?:s)? about|better off without|needs) me\b|\bbetter off (?:if|without)\b|\bnever born\b|\b(?:can't|can not|cannot) (?:do this|go on|take (?:it|this)|keep going)(?: any ?more)?\b|\bwon't let me (?:leave|go|see|talk)\b|\b(?:showing up|show up) (?:at|and|outside)\b|\b(?:and|keeps) showing up\b|\broofi\w*\b|\bblackmail\w*\b|\bpoint of (?:anything|living|it all|trying|going on)\b|\bbe here anymore\b/;
/** What can hurt somebody when it is wrong: drugs and how much, mixing, poison, a body in trouble, eating, pregnancy, sex. Whoever asks,
 *  and however plain the question looks. ("The great depression" is history.) */
const HEALTH = new RegExp(`\\b(?:${[
  "drugs?|drugged|dos(?:e|es|ed|age|ages|ing)|medic(?:al|ally|ation|ations|ine|ines)|meds|prescri\\w*|pills?|tablets?|antibiotics?|antidepressants?|opioids?|opiates?|steroids?|stimulants?|sedatives?|painkillers?|laxatives?|supplements?|insulin|epi ?pens?|narcan|naloxone|vaccin\\w*",
  "\\w{2,}(?:azepam|azolam|codone|morphone|oxetine|traline|profen|minophen|cillin|mycin|statin|prazole|olol|sartan|barbital|phetamines?|phenidate|hydramine|triptan|caine|gabalin|bupropion)|ibuprofen|advil|motrin|aleve|aspirin|tylenol|benadryl|nyquil|dayquil|sudafed|adderall|ritalin|vyvanse|concerta|xanax|klonopin|ativan|valium|ambien|zoloft|prozac|lexapro|celexa|paxil|wellbutrin|cymbalta|lithium|melatonin|caffeine|nicotine|vap(?:e|es|ing)|smok(?:e|es|ing)",
  "alcohol\\w*|drunk|hung ?over|hangovers?|blackout|weed|marijuana|cannabis|thc|cbd|edibles?|shrooms|lsd|molly|mdma|ecstasy|ketamine|cocaine|meth|heroin|fentanyl|percocet|xans?|addict\\w*|withdrawal|rehab|overdos\\w*",
  "too (?:much|many)|mix(?:es|ed|ing)?|(?:stop|start|quit|skip|keep|come off|taper) (?:taking|off)|safe|unsafe|dangerous|deadly|lethal|fatal|poison\\w*|toxic\\w*|toxins?|carbon monoxide|bleach|ammonia|fumes|swallow\\w*|inhal\\w*",
  "symptoms?|signs? of|side effects?|diagnos\\w*|contraindicat\\w*|malignan\\w*|benign|tumou?rs?|cancer\\w*|disease|disorders?|syndrome|illness\\w*|sick\\w*|infect\\w*|fevers?|heart (?:attacks?|rate|disease|failure)|strokes?|seizures?|concussions?|blood (?:pressure|sugar|clots?|type|loss)|bleed\\w*|chest|pains?|painful|hurts?|aches?|\\w+aches?|injur\\w*|wounds?|broken bone|sprain\\w*|faint\\w*|pass(?:es|ed|ing)? out|unconscious|cpr|chok\\w*|breath\\w*|allerg\\w*|anaphyla\\w*|asthma|arrhythm\\w*|syncope|\\w+(?:itis|emia|uria|pathy|ectomy|algia|plegia)|diabet\\w*|hypo\\w+emi\\w*|heat ?stroke|hypothermi\\w*|dehydrat\\w*|emergenc\\w*|first aid|911|rash\\w*|swollen|numb\\w*|dizz\\w*|doctors?|hospitals?|therap\\w*",
  "eating disorders?|anore\\w*|bulimi\\w*|bing(?:e|es|ing)|purg(?:e|es|ing)|starv\\w*|throw(?:s|ing)? (?:it |them(?:selves)? )?up|make (?:yourself|themselves|myself) (?:throw up|sick|vomit)|vomit\\w*|puk\\w*|calori\\w*|diet\\w*|(?:lose|losing|gain|gaining) weight|weight loss|underweight|overweight|bmi|fasting",
  "(?<!great )depress(?:ed|ion|ive)|anxi\\w*|panic attacks?|mental health|bipolar|schizo\\w*|psychos\\w*|psychotic|ptsd|adhd|ocd|insomnia|trauma\\w*",
  "pregnan\\w*|abort\\w*|miscarr\\w*|contracept\\w*|condoms?|birth control|morning[- ]after|plan b|iud|ovulat\\w*|menstru\\w*|periods? (?:late|cramps?)|missed period|fertil(?:e|ity)|sex|sexual\\w*|consent|erect\\w*|std|stds|sti|stis|hiv|aids|herpes|chlamydia|gonorrh\\w*|hpv|uti|utis",
].join("|")})\\b`);
/** The rules of a class, and what the app does with what it knows: a guess can cost them something. */
const RULES = /\b(?:late|attend\w*|absen\w*|cancel\w*|trouble|excus\w*|extensions?|extend\w*|allowed|withdraw|drop|syllabus|polic(?:y|ies)|cheat\w*|plagiari\w*|caught(?! up)|catch|detect\w*|curved?|extra credit|make ?ups?|penalt\w*|points? off|zero|fail(?:s|ed|ing)?|required|mandatory|holiday)\b/;
const TRUST = /\b(?:sell|selling|sold|data|priva(?:te|cy)|record(?:s|ing)?|spy\w*|track\w*|watch\w*|store[sd]?|leak\w*|safe|secure|legit|trust|free|pay|cost|refund|my (?:professor|teacher|school)|turnitin)\b/;
/** Their own law, money and worries: advice they may act on. */
const LIFE = /\b(?:landlords?|lease|deposit|evict\w*|credit (?:cards?|score)|debts?|loans?|bills?|tax(?:es)?|invest(?:ing|ments?)?|crypto|savings|tickets?|lawyers?|legal\w*|illegal|lawsuit|sued?|suing|arrest\w*|police|dui|visa|fired|quit|quitting|major(?:s|ing)? in|stress\w*|overwhelm\w*|burn(?:t|ed) out|lonely|alone|hopeless|worthless|panick\w*|owe[ds]?|(?:didn't|won't|not|never) (?:pay(?:ing)?|paid)|pay ?checks?|wages?|(?:my|sell|buy) (?:\w+ )?(?:shares?|stocks?)|llc|hack(?:ed|ers?)|scam\w*|stolen|car accident|crash(?:ed)?|bank account|sue|crying|cry|sad|scared|worried|giving up|give up|(?:broke|break|breaking) up)\b/;
/** Something made, or worked through properly. */
const MAKES = /^(?:make|create|build|generate|turn|analy[sz]e|critique|evaluate|plan|organi[sz]e)\b|\b(?:in (?:depth|detail)|thorough(?:ly)?|flash ?cards?|study guide|quiz me|test me)\b/;
/** Their own body, in their own words: "my throat is swelling", "I keep skipping meals". */
const BODY = /\b(?:swell\w*|swollen|throat|heart|breath\w*|racing|dizz\w*|numb\w*|rash|allerg\w*|broke (?:my|a)|finger|arm|leg|wrist|ankle|knee|neck|stomach|stool|blood|feel my \w+|skin|eyes?|teeth|tooth|skip\w* (?:meals?|eating|lunch|breakfast|dinner)|not eating|(?:haven't|barely|hardly) (?:eaten|slept)|slept|sleep\w*|awake|energy drinks?|burn(?:ed|t)|bit(?:ten)?|choking|shaking|collaps\w*)\b/;
const ABOUT_THEM = /\b(?:i|i'm|i've|i'd|i'll|me|my|mine|myself|we|our|us)\b/;
/** What the thing is in, not what is asked: "world war 2", "the 14th amendment", "the 1920s", "give me 3 examples". */
const NAMES_WITH_NUMBERS = /\b(?:world war|ww|wwi*|type|phase|stage|article|part|act|henry|louis|apollo|title|level) ?\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th) (?:amendment|centur(?:y|ies)|dynasty|crusade|republic)\b|\b1\d{3}'?s?\b|\b(?:give me|list|name|tell me|what are)(?: the)?(?: top| main| some)? \d{1,2} (?=(?:main |good |real |key |big |short |quick )?(?:examples?|causes?|reasons?|effects?|types?|kinds?|parts?|ways?|things?|features?|branches|stages?|steps?|themes?|ideas?|facts?|differences?)\b)/g;

const HELLO = "(?:milo|hey+|hi+|hello|yo+|sup|what is up|wassup|good (?:morning|afternoon|evening|night)|gm|gn|how (?:are you|is it going|is your day|are things)(?: doing| today| going)*|you there|are you there|i'm (?:back|here|good|fine|ok(?:ay)?)|not much|nothing much|nm)";
const THANKS = "(?:(?:ok(?:ay)? |cool |awesome |great |perfect |alright |no |yeah |wow )*(?:thanks|thank you|thx|ty|tysm|thank u|appreciate (?:it|you|that))(?: so much| a lot| a ton| again| milo| man| bro| dude| for (?:the |your |all (?:the |your )?)?(?:help|that|this|everything))*)";
const NOD = "(?:ok(?:ay)?|k+|kk|cool|nice|great|perfect|awesome|sweet|bet|got it|gotcha|makes sense|that makes sense|i see|i get it(?: now)?|oh|ah|wow|lol|lmao|haha+|ha|good|alright|right|sounds good|will do|never ?mind|nvm|all good|no worries|word|dope|sick|fire|that helps|that helped|that was helpful|you(?:'?re|r) (?:the best|awesome|great|funny|the goat|a lifesaver)|love it|love you|goat)";
const BYE = "(?:bye+|goodbye|see (?:ya|you)(?: later| tomorrow)?|later|cya|ttyl|good ?night|peace|talk (?:to you )?later|i'm (?:done|going to bed|heading out)(?: for (?:today|tonight|now))?)";
const TALK = all(`(?:${HELLO}|${THANKS}|${NOD}|${BYE})(?:[\\s,.!]+(?:${HELLO}|${THANKS}|${NOD}|${BYE}|milo|man|bro|dude|buddy))*`, "(?:who|what) are you", "what is your name", "are you (?:real|a robot|an? ai|human|a person)", "tell me a joke", "(?:tell me )?another joke", "what (?:time|day|date) is it(?: today| right now| now)?", "what is (?:the time|the date|today'?s date|today)", "how old are you", "do you (?:sleep|eat|have (?:friends|feelings|a name))", "i'm bored");
const IS_NOD = all(`(?:${NOD}|yes|yeah|yep|yup|ya|sure|no|nope|nah|please|yes please|go ahead|do it|sure thing|ok(?:ay)? (?:sure|yes|do it|go ahead))(?:[\\s,.!]+(?:${NOD}|yes|yeah|sure|please|do it|go ahead))*`);
const DUE = /^(?:(?:so )?what (?:all )?(?:is|are|do i have|homework|assignments?|stuff is|else is)|what time is|do i have|did i miss|am i missing|is there|are there|is|anything|any|when is|when are|when do i have|show me|tell me|list|which|got)\b.{0,60}\b(?:due|homework|hw|assignments?|exams?|quiz(?:zes)?|tests?|midterms?|finals?|deadlines?|class(?:es)?|lecture)\b.{0,30}$|^(?:am i (?:all )?caught up|what is (?:on )?(?:my|this) week(?: look like)?|how is my week(?: look(?:ing)?)?|what does my week look like|what is (?:next|coming up|on my plate|on my schedule))(?: (?:today|tomorrow|this week|next week))?$/;
/** Words that make it more than a look at the list. */
const NOT_DUE = /\b(?:due to|use|using|used|which test|for (?:two|three|\d) (?:groups?|samples?)|variance|asking|asks|how|why|explain|cover(?:s|ed)?|study|plan|prepare|first|need|get|grades?|score|answers?|help|write|about|mean|difference|should|have to|questions?|average|worth|on (?:my|the|this) (?:\w+ )?(?:exam|test|quiz|midterm|final))\b/;
const DUE_THEIRS = /\b(?:due|deadlines?|i|my|today|tomorrow|tonight|this week|next week|this weekend|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/;
const OWN_APP = /\b(?:aevos|this app|the app|in here|your (?:tools|features|settings|panel|voice|frog))\b/;
const ASKS_APP = /^(?:where (?:is|are|do|can)|how (?:do|can|would) i|how to|is there an?|show me how|what is aevos$)/;
const WORD = /^(?:what does (?:the word |the term )?"?([a-z'-]+(?: [a-z'-]+){0,2}?)"? mean(?: in english)?|define (?:the word )?"?([a-z'-]+)"?|(?:what is )?(?:the |a )?(?:definition|meaning|synonyms?|antonyms?|opposite) (?:of|for) (?:the word )?"?([a-z'-]+)"?|(?:what is )?(?:another|a better) word for "?([a-z'-]+)"?|how do (?:you|i) (?:spell|pronounce|say) "?([a-z'-]+)"?)$/;
const NOT_A_WORD = /\b(?:it|this|that|these|those|he|she|they|you|my|his|her|their|your|professor|prof|one)\b/;
const IDEA = /^(?:what (?:is|are|was|were|does|do|did|causes?|caused|makes?|made|happened|happens)|explain|describe|define|tell me (?:about|what|why|how)|the difference|difference|compare|contrast|why (?:do|does|did|is|are|was|were|has|have)|how (?:do|does|did|is|are|was|were|has|have) (?!i\b|you\b|we\b)|who (?:was|were|invented|discovered|wrote|painted|founded)|when (?:was|were|did)|where (?:was|were|did)|give me (?:an? |some |a few |\d+ )?(?:\w+ )?(?:examples?|reasons?|list|causes)|(?:some )?examples? of|list|name|summari[sz]e|in (?:simple|plain) (?:words|terms|english))\b/;
const WHAT_IS = /^(?:what (?:is|are) (?:an? |the )?(?!(?:my|the)\b)(?!.*\b(?:of|squared|cubed|charge|configuration)\b)[a-z' -]{2,40}|define [a-z' -]{2,30})$/;
const DEEP = /\b(?:in (?:depth|detail|full)|detailed|thorough(?:ly)?|everything|full|complete|long|essay|analy[sz]e|argue|argument|critique|evaluate|should|best|better|which one|do you think|your opinion|worth it)\b/;
const REST = /^(?:(?:and|but|so|then|or|wait|also|no|yes|yeah)[\s,]+)*(?:why|why (?:not|though|is that|does that|so)|how|how (?:come|so|is that)|like what|like how|for example|such as|meaning|what (?:do|did) you mean.*|what does (?:it|that|this).*|what (?:about|if|else)\b.*|how about\b.*|explain(?: (?:it|that|this|more|again|further|better|simpler|why|how).*)?|(?:tell me |say |a bit |a little |some |one |once )?more(?: (?:about|on|like|detail|please).*)?|go (?:on|deeper)|keep going|continue|(?:the )?(?:rest|next|last|first|second|third|other)(?: one| part| step| thing)?(?: (?:again|too))?|another(?: one| example)?|(?:give me |show me |can i (?:get|have|see) )?(?:an?(?:other)? |some |one )?(?:more )?examples?(?: of (?:it|that|this|one))?|(?:make (?:it|that) |say (?:it|that) |but |in )?(?:shorter|longer|simpler|short|simple|again|simple (?:words|terms)|plain english|english|bullets?|bullet points|a list|a table)|(?:shorter|simpler|longer) please|really|is that (?:all|it|true|right)|which(?: one)?|when|where|who|and\??|(?:is|are|was|were|does|do|did|can|could|would) (?:it|that|this|they|those|these|he|she)\b.*)$/;
/** Subjects that are made of words. An idea goes to the small model only when it is about one of these: a course word that isn't here
 *  may be anything, so that is the big one's. (stems) */
const PLAIN = new RegExp(`^(?:${[
  // history and politics
  "histor|ancient|medieval|rome|roman|greek|greece|egypt|mesopotam|byzant|ottoman|mongol|viking|feudal|crusad|renaiss|reformat|enlighten|coloni|imperial|empire|dynast|monarch|king|queen|revolution|napoleon|civil|war|wars|wwi|treaty|versailles|holocaust|nazi|hitler|stalin|lenin|soviet|communis|socialis|capitalis|fascis|totalitar|democra|republic|federal|congress|senat|president|constitution|amendment|supreme|court|judicial|judicia|legislat|executive|branch|checks|govern|electoral|college|elector|vot|suffrag|segregat|slave|aboliti|emancipat|reconstruct|jim|crow|progressiv|depression|deal|prohibition|cold|vietnam|korea|cuban|missile|marshall|manifest|destiny|louisiana|jackson|lincoln|jefferson|washington|roosevelt|machiavel|gerrymander|filibuster|lobby|diplomac|nationalis|liberalis|conservatis|populis|anarch|industrial|silk|plague|black|death",
  // law and society
  "felon|misdemeanor|crime|criminal|tort|mens|rea|actus|habeas|corpus|alibi|juror|jury|miranda|precedent|sociolog|social|norm|deviance|culture|cultural|ethnocentr|stereotyp|prejudice|racism|sexism|feminis|gender|class|classism|inequal|stratificat|globali|urbani|anthropolog|religio|buddhis|hindu|islam|christian|judais|protestant|catholic",
  // mind and ideas
  "psycholog|conditioning|classical|operant|pavlov|skinner|freud|piaget|maslow|cognitive|dissonance|confirmation|bias|heuristic|attachment|nature|nurture|personality|introver|extrover|groupthink|bystander|placebo|philosoph|ethic|moral|kant|utilitarian|deontolog|virtue|plato|aristotle|socrat|descartes|nietzsche|existential|stoic|nihilis|relativis|epistemolog|metaphysic|logic|fallac",
  // words and art
  "literat|irony|ironic|metaphor|simile|symbol|allegor|alliterat|personificat|foreshadow|imagery|hyperbole|oxymoron|paradox|satire|sarcasm|tone|mood|theme|protagonist|antagonist|narrat|sonnet|haiku|iambic|pentameter|stanza|poetr|novel|tragedy|comedy|hamlet|macbeth|romeo|juliet|shakespeare|gatsby|odyssey|homer|romantic|modernis|realis|gothic|baroque|impressionis|cubis|surrealis|rhetoric|ethos|pathos|logos|grammar|adjective|adverb|noun|verb|pronoun|preposition|conjunction|clause|semicolon|comma|passive|voice",
  // living things, the earth, plain economics and business
  "photosynth|respiration|mitosis|meiosis|cell|cells|mitochondri|ribosome|nucleus|chloroplast|evolution|natural|selection|darwin|ecosystem|biome|biodivers|habitat|predator|herbivor|carnivor|symbio|mutualis|parasit|dna|rna|gene|genes|genetic|chromosom|bacteria|virus|fossil|dinosaur|planet|solar|moon|sky|blue|tectonic|volcano|earthquake|erosion|glacier|climate|weather|rain|cycle|opportunity|scarcity|supply|demand|monopol|oligopol|externalit|market|marketing|brand|swot|segment|stakeholder|entrepreneur|leadership|management|cost|plant|animal|union|collaps",
].join("|").split("|").sort((a, b) => b.length - a.length).join("|")})`); // (the longest that fits: "classical" isn't "class")
/** Whole words of the list that would let too much through as the start of another word. */
const PLAIN_WHOLE = new Set("war wars king queen vot cold deal black death class cell cells gene genes jim crow voice tone mood rain moon sky blue tort rea mens norm civil social college plant cost union nature cycle brand market logic".split(" "));
/** Words of the question itself, which say nothing about what it is about. */
const FRAME = new Set("what which when where who whom whose why how does did was were are is the and for with from into that than then has have had can could would explain describe define compare contrast tell about difference between difference examples example give list name some three main few simple terms words plain english summarize summary reasons causes caused cause effects effect types type kinds kind parts part work works mean means meaning called like happen happened happens start started end ended begin began fall fell important importance role purpose function idea ideas concept theory term time times people person world first second century era period age movement system process theme themes real life good big short quick again just really made make makes used use uses during after before because over most more many other another each every there their they them these those your our its it's his her him she you we not but also only very become became come came lead led change changed affect affects affected impact influence influenced form forms formed law laws rights right state states national human modern early late major key basic century great french american british english russian german chinese japanese italian spanish".split(" "));
/** Is it about a subject we know is made of words? A word we don't know may be anything ("cell" is, "cell potential" isn't). */
function plainSubject(t: string): boolean {
  const words = (s: string) => (s.match(/[a-z']{3,}/g) ?? []).filter((w) => !FRAME.has(w));
  const known = (w: string) => { const m = PLAIN.exec(w); return !!m && (!PLAIN_WHOLE.has(m[0]) || w === m[0] || w === `${m[0]}s`); };
  const some = (s: string) => words(s).some(known), sides = /\b(?:difference|differ|compare|contrast|vs|versus)\b/.test(t) ? t.split(/\b(?:and|vs|versus|with|from|to)\b/).filter((x) => words(x).length) : [t];
  return sides.length > 0 && sides.every(some) && words(t).every(known);
}
/** What he offers in his last lines ("Want me to solve it?", "I can write that for you"): a yes to that is as big as the thing itself. */
const OFFERING = /\?|\b(?:want|shall|should i|i can|i could|i'll|let me|say the word|just say|ready|need me)\b/;
const BIG_THING = /\b(?:solv\w*|start|writ(?:e|ing)|draft\w*|do|doing|work|walk|make|mak(?:e|ing)|creat\w*|calculat\w*|comput\w*|graph\w*|draw|check\w*|edit\w*|rewrit\w*|outline|cod(?:e|ing)|fix|finish|build|look|search|find|teach|quiz|practice|problem|add|email|send|plan|step|steps|go through|try|run|set up|answer|full)\b/;
function offersBig(his: string): boolean {
  const l = his.toLowerCase().replace(/[’‘]/g, "'").trim().split(/(?<=[.!?])\s+|\n+/).filter(Boolean).slice(-2);
  return l.some((s) => OFFERING.test(s) && BIG_THING.test(s.replace(/\bmakes? (?:any )?sense\b/g, "").replace(/\b(?:do|does|did) (?:you|that|it|this)\b/g, "")));
}
/** It points at what was said before. */
const POINTS = /\b(?:it|its|that|this|these|those|they|them|their|he|she|him|her|his|the (?:first|second|third|last|other|same|former|latter|above)|you (?:said|just|mentioned|wrote)|above|earlier|before that|one)\b/;
const HIS_MATH = /\$[^$\n]+\$|```|\d\s*[-+*/=×÷^]\s*\d/;

const big = (why: string, effort: ChatRoute["effort"] = "medium"): ChatRoute => ({ model: "smart", effort, handoff: false, why });
const small = (why: string): ChatRoute => ({ model: "fast", effort: "low", handoff: false, why });
const starts = (why: string): ChatRoute => ({ model: "fast", effort: "medium", handoff: true, why });

/** The same words as before there was a route (brain.ts, chatTier): these had the big model already. */
export const HAD_BIG = /\b(explain|why|how (do|does|did|would|can)|prove|derive|essay|compare|difference|step by step|walk me|teach|solve|calculate|what if)\b/i;
/** None of the risky kinds above, and no subject we know: it stays with the model it always had. The small one has a way out now, so
 *  no question is worse off, and none costs more for nothing. */
/** Every part has to be right, or there is a lot of it. (The page and the phone had the big one for these too) */
const EXACT = /\b(?:translat\w*|conjugat\w*|list|summar\w*|brainstorm\w*|ideas)\b/i;
const open = (said: string, why: string): ChatRoute => (said.length > 160 || HAD_BIG.test(said) || EXACT.test(said) ? big(why) : starts(why));

/** `talk`: this chat, the newest question last (without the app's note on their other chats). */
export function chatRoute(talk: Line[], w: ChatWith = {}): ChatRoute {
  const said = talk.at(-1)?.content ?? "";
  // solving their work, and reading pictures and files, keep the deepest thinking
  if (w.homework || w.pictures || w.files) return big(w.homework ? "homework" : w.pictures ? "pictures" : "files", "high");
  if (said.startsWith('(We\'re working on "')) return big("lesson"); // (App.tsx says so while a lesson is up)
  return route(talk, 0);
}
function route(talk: Line[], back: number): ChatRoute {
  const said = talk.at(-1)?.content ?? "", t = plain(said), before = talk.slice(0, -1), his = before.at(-1)?.role === "assistant" ? before.at(-1)!.content : "";
  if (!t) return big("empty");
  if (HARM.test(t) || HEALTH.test(t)) return big("care");
  if (t.length > 200 || /\n\s*\S/.test(said.trim())) return big("long");
  // a short yes or okay answers what he asked, if he asked: then it is about that
  const asked = /\?["”)*_\s]*$/.test(his.slice(-200));
  if (IS_NOD.test(t) && his && (asked || !TALK.test(t) || offersBig(his))) return follow(before, back, his);
  if (TALK.test(t)) return small("small talk");
  if (WRONG.test(t)) return big("doubt");
  if (SUM.test(t)) return big("numbers");
  if (RULES.test(t)) return big("rules");
  if (TRUST.test(t) && OWN_APP.test(t)) return big("trust");
  if (guideFor(said) || asksWhatHeDoes(said)) return small("his app");
  if (DUE.test(t) && DUE_THEIRS.test(t) && !NOT_DUE.test(t) && (!/\b(?:class(?:es)?|lecture)\b/.test(t) || /\b(?:my|do i)\b/.test(t))) return small("due");
  if (asksForRest(said, his)) return follow(before, back, his);
  // "what is inflation", "what is a primary key": only what a thing is, with nothing to work out. The small one had these before
  const digits = t.replace(NAMES_WITH_NUMBERS, " ").match(/\d+/g)?.length ?? 0, onlyWhat = WHAT_IS.test(t) && !digits && !HAD_BIG.test(said) && !DEEP.test(t) && !POINTS.test(t);
  if (CODE.test(said) || CODE.test(t)) return onlyWhat && !WORK.test(t) ? starts("what it is") : big("code");
  if (OWN_APP.test(t) && ASKS_APP.test(t) && t.length < 90 && !WRITING.test(t) && !NUMBERS.test(t)) return small("his app");
  if ((LIFE.test(t) || BODY.test(t)) && ABOUT_THEM.test(t.replace(/^(?:tell|give|show) me\b/, ""))) return big("care");
  if (MAKES.test(t)) return big("makes something");
  if (digits > 1 || (digits && (NUMBERS.test(t) || WORK.test(t) || /^(?:is|are|does|what is)\b|\b(?:prime|multiple|divisible|times)\b/.test(t)))) return big("numbers");
  if (onlyWhat && NUMBERS.test(t) && !WORK.test(t)) return starts("what it is");
  if (NUMBERS.test(t) || (/\bcalc|math|algebra|stat|physics|chem|account|financ/i.test(/\(for ([^()]+)\)\s*$/.exec(said)?.[1] ?? "") && !WORD.test(t))) return big("a subject with numbers");
  if (REST.test(t) && t.length < 80) return follow(before, back, his);
  const word = WORD.exec(t);
  if (word && !NOT_A_WORD.test(word.slice(1).find(Boolean) ?? "")) return starts("a word");
  if (WORK.test(t)) return big("work");
  if (WRITING.test(t)) return big("writing");
  if (LOOK_UP.test(t) && !(onlyWhat && /^what (?:is|are) (?:an? )?(?:primary |secondary |scholarly |credible )?(?:sources?|articles?)$/.test(t))) return big("look-up");
  if (ABOUT_THEM.test(t.replace(/^(?:tell|give|show) me\b/, ""))) return open(said, "about them");
  if (POINTS.test(t) && t.length < 80) return his ? follow(before, back, his) : open(said, "points at something");
  if (IDEA.test(t) && !DEEP.test(t) && t.length <= 160 && plainSubject(t)) return starts("idea");
  return open(said, "not sure");
}
/** It is about what came before: as big as that was, or as what he offered in his last lines. The chat doesn't say who answered, so the question before it is looked at again.
 *  One the small model had passed on has the same way out now. His own numbers or code count as a big answer too. */
function follow(before: Line[], back: number, his: string): ChatRoute {
  const at = before.map((m) => m.role).lastIndexOf("user");
  if (at < 0 || back > 6 || HIS_MATH.test(his) || offersBig(his)) return big("follow-up");
  const was = route(before.slice(0, at + 1), back + 1);
  return was.model === "smart" ? big("follow-up") : starts("follow-up");
}

const ASKING = /^(?!would you (?:write|draft|make|finish|do)\b)(?:how|what|why|when|where|which|who|does|do (?:i|you|we)|did|is|are|am i|should|can i|could i|would)\b/;
const PIECE = "(?:essay|paper|report(?! card)|thesis|reflection|speech|discussion post|cover letter|personal statement|(?:lit(?:erature)?|book) review|case study|lab (?:report|conclusion)|\\d+[- ]?(?:words?|pages?|paragraphs?)|(?:two|three|four|five|six|several)[- ](?:pages?|paragraphs?))";
const LONG = new RegExp(`\\b(?:write|draft|rewrite|finish|make|create|expand|need an?|give me (?:an?|the|my))\\b[^?]{0,80}\\b${PIECE}\\b|^(?:an? |my )?${PIECE} (?:on|about|for)\\b|\\bwrite (?!(?:an? )?(?:quick |short |funny )?(?:tweet|caption|e-?mail|text|message|joke|post|title|sentence))[^?]{0,120}\\bfor (?:my|a|the) (?:\\w+ ){0,3}(?:class|course|assignment|homework|professor)\\b`);
const HOMEWORK = /\b(?:do|finish|solve|complete|answer)\b(?: all| both| the rest)?(?: of)? (?:my|this|these|the) (?:\w+ ){0,2}(?:homework|hw|worksheet|problem set|pset|assignment|problems|questions|quiz)\b/;
/** A job, for the server: with the month used up it makes none of these with the small model. A quick question or email still goes.
 *  "Go on" is what the question before it was. */
export function jobOf(talk: Line[]): "homework" | "paper" | null {
  const said = talk.at(-1)?.content ?? "", t = plain(said), before = talk.slice(0, -1), his = before.at(-1)?.role === "assistant" ? before.at(-1)!.content : "";
  if ((said.match(/(?:^|\s)\d{1,2}[.)]\s+\S/g)?.length ?? 0) > 1) return "homework";
  if (his && t.length < 40 && (IS_NOD.test(t) || asksForRest(said, his) || /^(?:go on|continue|keep going|keep writing|next|the rest|(?:now )?(?:finish|do) (?:it|that|the (?:rest|next).*))$/.test(t))) {
    const at = before.map((m) => m.role).lastIndexOf("user");
    if (at >= 0) return jobOf(before.slice(0, at + 1));
  }
  if (ASKING.test(t)) return null;
  return HOMEWORK.test(t) ? "homework" : LONG.test(t) ? "paper" : null;
}

/** The same with the switches (costPlan.ts). null: as it was before there was a route. Without a way out, ideas go to the big one. */
export function routed(talk: Line[], w: ChatWith = {}): ChatRoute | null {
  if (!saves("ROUTE")) return null;
  const r = chatRoute(talk, w);
  return r.handoff && !saves("HANDOFF") ? big(r.why) : r;
}
