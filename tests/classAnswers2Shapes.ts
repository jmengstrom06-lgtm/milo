// W1 (CLASSNAMES round 2): every road except the answer to "which class?" acts as on origin/main. The requests of
// real shapes, the class lists, the roads, and W1's one allowed difference. Frozen outcomes: classAnswers2Frozen.json,
// generated from origin/main b673bec's src (classAnswers2.test.ts says how). Class names are made up or from the
// public TCU catalog.

export type Row = [string, string]; // [name as D2L shows it, department and number]
export const LISTS: Record<string, Row[]> = {
  freshman: [["Calculus I 010 (Reed)", "MATH10524"], ["English Composition II 020 (Shaw)", "ENGL10813"], ["General Chemistry I 030 (Ode)", "CHEM10113"], ["General Psychology 040 (Lum)", "PSYC10213"], ["Introduction to Criminal Justice 050 (Fox)", "CRJU10413"], ["Beginning Spanish Language and Culture II 060 (Paz)", "SPAN10203"]],
  business: [["Marketing Management 010 (Kane)", "MARK30153"], ["Intermediate Accounting 020 (Ives)", "ACCT30153"], ["Statistical Analysis 030 (Weber)", "INSC20153"], ["Principles of Microeconomics 040 (Vance)", "ECON10223"], ["Organizational Behavior and Strategy 050 (Hirst)", "MANA30253"], ["Business Information Systems 060 (Amin)", "INSC30313"]],
  science: [["Understanding the Earth 010 (Polk)", "GEOL10113"], ["Understanding the Earth LAB 110 (Polk)", "GEOL10113"], ["General Chemistry II 020 (Ode)", "CHEM10123"], ["General Chemistry II LAB 120 (Ode)", "CHEM10122"], ["Calculus II 030 (Reed)", "MATH10624"], ["General Physics I with Laboratory 040 (Wu)", "PHYS10154"], ["Principles of Biology II 050 (Kerr)", "BIOL10513"]],
  twins: [["Calculus I 010 (Reed)", "MATH10524"], ["Calculus II 020 (Reed)", "MATH10624"], ["Calculus III 030 (Ng)", "MATH20524"], ["Organic Chemistry I 040 (Sosa)", "CHEM30123"], ["Organic Chemistry II 050 (Sosa)", "CHEM30133"], ["Principles of Macroeconomics 060 (Hale)", "ECON10233"], ["Principles of Microeconomics 070 (Hale)", "ECON10223"], ["Beginning Spanish I 080 (Paz)", "SPAN10103"]],
  one: [["Calculus I 010 (Reed)", "MATH10524"]],
  humanities: [["Introductory Composition: Writing as Inquiry 010 (Day)", "ENGL10803"], ["Major American Writers 020 (Pine)", "ENGL20503"], ["World Religions 030 (Asad)", "RELI10023"], ["United States History to 1877 040 (Cole)", "HIST10603"], ["Introduction to Philosophy 050 (Mead)", "PHIL10003"], ["American and Texas Government 060 (Ruiz)", "POSC10133"], ["Introductory Sociology 070 (Bell)", "SOCI20213"]],
  numbered: [["Psychology 101 010 (Lum)", "PSYC10213"], ["Western Civilization 2 020 (Cole)", "HIST10223"], ["College Algebra 030 (Ng)", "MATH10033"], ["Spanish 3 040 (Paz)", "SPAN20103"], ["Computer Science I 050 (Rao)", "COSC10403"], ["Art History Survey II 060 (Vale)", "ARHI10053"]],
  near: [["Business Statistics 010 (Tran)", "INSC20153"], ["Business Law 020 (Marsh)", "BUSI20173"], ["Business Ethics 030 (Marsh)", "BUSI30173"], ["American Literature I 040 (Pine)", "ENGL20403"], ["American Literature II 050 (Pine)", "ENGL20413"], ["American History 060 (Cole)", "HIST10613"], ["Financial Accounting 070 (Ives)", "ACCT20353"], ["Managerial Accounting 080 (Ives)", "ACCT20363"]],
  pilot: [["Introduction to Criminal Justice 074 (White)", "CRJU20413"], ["American Writers 055 (Colon)", "ENGL20503"], ["Understanding the Earth 035 (Donovan)", "GEOL10113"], ["Understanding the Earth M 6-8 (Lamb)", "GEOL10113"], ["Statistical Analysis 035/045/065 (Weltman)", "INSC20153"], ["Organizational Behavior and Strategy 083 (Hirst)", "MANA30253"]],
  // calculus with a business name, and short names the other lists lack
  mixed: [["Survey of Calculus with Applications for Business 010 (Reed)", "MATH10283"], ["Principles of Macroeconomics 020 (Hale)", "ECON10233"], ["Elementary Statistics for the Social Sciences 030 (Tran)", "MATH10043"], ["Interpersonal Communication in a Diverse Society 040 (Cho)", "COMM20113"], ["Nutrition and Wellness Across the Lifespan 050 (Good)", "NTDT10003"], ["Developmental Psychology of Childhood 060 (Lum)", "PSYC30313"]],
};

/** What a student calls a class, his or not. */
const NAMES: Record<string, string> = {
  freshman: "calc|calculus|math|english|english comp|comp|chem|gen chem|psych|crim|criminal justice|spanish|MATH 10524|SPAN 10203|bio|stats",
  business: "marketing|accounting|stats|econ|micro|macro|OB|org behavior|info systems|MARK 30153|acct 30153|calc|psych|spanish|business|finance",
  science: "geology|geology lab|chem|gen chem|chem lab|calc|math|physics|bio|biology|CHEM 10123|GEOL 10113|psych|spanish|english|lab",
  twins: "calc|calculus|math|orgo|org chem|chem|econ|macro|micro|spanish|MATH 10524|ECON 10223|bio|stats|english|psych",
  one: "calc|calculus|math|MATH 10524|english|chem|psych|stats|spanish|bio",
  humanities: "writing|english|american writers|religion|history|us history|philosophy|government|poli sci|sociology|HIST 10603|comp|psych|calc|spanish|stats",
  numbered: "psych|western civ|algebra|math|spanish|comp sci|art history|PSYC 10213|SPAN 20103|calc|bio|stats|english|chem",
  near: "business|business law|ethics|stats|american lit|american history|history|financial accounting|accounting|managerial accounting|ENGL 20403|calc|psych|english",
  pilot: "crim|english|american writers|geology|geology lab|stats|OB|org behavior|GEOL 10113|INSC 20153|calc|chem|bio|math",
  mixed: "calc|business calc|macro|econ|stats|comm|nutrition|psych|MATH 10283|math|chem|spanish|english|bio",
};

/** Levels, sections, times, dates, counts, ordinals: none of these may change a pick (W1). */
const SHAPES = [
  "{x}", "open {x}", "what's my grade in {x}", "what's due in {x} this week", "flashcards for {x}", "write a 3 page paper for {x} on gatsby", "read the {x} syllabus", "study kit for {x} exam", "{x} homework", "my {x} notes",
  "make practice problems for {x} 7.3", "open my {x} 4.1 notes", "{x} 7.3", "{x} 3.2 homework", "open my {x} 2.1 quiz", "{x} section 7.3 homework", "{x} chapter 7 homework", "{x} unit 3", "open {x} ch 7", "open {x} webassign 7.3", "open {x} 7-3 homework", "{x} 1 7.3 homework",
  "{x} 1", "{x} 2", "{x} 3", "{x} 4", "calc help with {x} 5", "open {x} 2 3 homework",
  "{x} 3 pm office hours", "{x} 2 pm lab", "{x} 9am tomorrow", "do i have {x} 9 am", "is {x} 8 am or 9", "{x} 4 o'clock",
  "what's due in {x} 5/12", "{x} due 1/15",
  "{x} 2nd exam grade", "my {x} 3rd quiz", "{x} 4th homework",
  "{x} 5 paragraph essay", "{x} 3 page essay", "{x} 6 and 7", "cheat sheet for {x} 6 and 7", "{x} 5 6 and 7 review",
  "is {x} 4 credits", "{x} 4 credit hours", "{x} 3 lab report", "{x} 4 quiz", "what's on the {x} 2 test", "what did i get on {x} 2", "{x} 3 hw", "quiz me on {x} 2", "{x} 2 exams left", "{x} 2x plus 3", "{x} 3d graphing", "{x} two tests this week", "i have {x} 3 assignments due", "{x} 101", "{x} 8", "{x} ii",
];

/** The reviewer's lines, word for word, and room words and names (W3): on every list. */
export const REVIEWER = ["open my calc 7.3 homework", "open calc 3.2 homework", "calc 2.4 homework", "open the calc 5.1 notes", "what's due in calc 4.2", "calc 7.3", "math 3.2 homework", "open my math 2.1 quiz", "chem 4.1 notes", "open chem 3.5 worksheet", "gen chem 6.2 homework", "calculus 1.4 problems", "calculus 1.4 problem set", "calc section 7.3 homework", "calc homework 7.3", "calc chapter 7 homework",
  "calc 9am tomorrow", "do i have calc 9 am", "calc at 9am", "is calc 8 am or 9", "when is calc, 9 or 10", "calc 3 pm office hours", "chem 2 pm lab", "what's due in calc 5/12", "what's due for calc 1/15", "calc due 5/12", "calc 2nd exam grade", "what did i get on the calc 2nd midterm", "my calc 3rd quiz", "calc 4th homework", "open calc 2 3 homework", "calc 6 point quiz", "calc 5 question quiz", "calc 3 hw", "open calc 4 worksheet", "calc 2 test", "what's on the calc 2 test", "what did i get on calc 2", "spanish 4 essay", "spanish 5 paragraph essay", "english comp 3 page essay", "english comp 5 paragraph essay", "comp 4 page paper", "english 5 paragraph essay", "chem 3 lab report", "bio 3 lab", "bio 4 quiz", "physics 3 homework", "calc 1 7.3 homework", "open calc ch 7", "calc 2 sections ago", "calc 8", "calc unit 3", "calc 3 unit test", "calc 2 step equations", "chem 2 step synthesis", "calc 7 3 homework", "what's my grade in calc 2 decimal", "calc 4 credit hours", "is calc 4 credits", "chem 3 credits", "calc 2 exams left", "calc 2 midterms", "how many calc 2 quizzes are left", "calc 3 quizzes left", "the calc 5 pointer", "calc 2 x plus 3", "calc 2x plus 3", "calc 3d graphing", "chem 3d models", "calc ii", "calc 9", "calc 5 6 and 7 homework", "open calc 7-3 homework", "open calc hw 7.3", "open calc webassign 7.3", "calc 1 webassign 3", "calc exam 2 review", "my calc 2 week old homework", "calc 4 o'clock", "calc 3 o clock",
  "make practice problems for calc 7.3", "quiz me on calc 3.2", "flashcards for chem 4.1", "make a study guide for chem 3 lab", "write my english 5 paragraph essay on gatsby", "write a 3 page paper for english on gatsby", "study kit for calc 2 exam", "calc 3 worksheet help", "make a quiz for calc 9am tomorrow", "notes for calc 7.3", "chem 4.1", "practice for calc", "calc 2", "calc 3", "english comp 1", "explain calc 2 step equations", "cheat sheet for chem 6 and 7", "calc 5 6 and 7 review"];
export const ROOM = ["kim", "hey kim", "hey milo", "cow", "holy cow", "cream", "ice cream", "the cream", "i want cream", "icon", "the icon", "cam", "camp", "grim", "i'm grim", "krim", "justus", "jen", "gin", "kem", "marco", "stacks", "stets", "argo", "ergo", "cack", "kim and jen", "hey jen", "kim's here", "marco polo", "go camp", "cam, come here", "the states", "state"];

/** Full-length course numbers that are on none of the lists, after a department or class word (W1's exception). */
const NOT_HIS = ["19999", "39997", "49998"];
const WORDS: Record<string, string> = {
  MATH: "MATH|math|calc", ENGL: "ENGL|english", CHEM: "CHEM|chem", PSYC: "PSYC|psych", CRJU: "CRJU|crim", SPAN: "SPAN|spanish",
  MARK: "MARK|marketing", ACCT: "ACCT|accounting", INSC: "INSC", ECON: "ECON|econ", MANA: "MANA|management", GEOL: "GEOL|geology", PHYS: "PHYS|physics", BIOL: "BIOL|bio",
  RELI: "RELI|religion", HIST: "HIST|history", PHIL: "PHIL|philosophy", POSC: "POSC", SOCI: "SOCI|sociology", COSC: "COSC", ARHI: "ARHI", BUSI: "BUSI", COMM: "COMM|comm", NTDT: "NTDT",
};
const EXCEPTION_SHAPES = ["{c}", "open {c}", "what's my grade in {c}", "{c} syllabus", "make flashcards for {c}", "{c} homework 3"];

export type Req = { said: string; notHis: boolean };
const fill = (t: string, x: string) => t.replace("{x}", x).replace(/\bthe the\b/, "the");
export function requestsFor(key: string): Req[] {
  const rows = LISTS[key];
  const out = new Map<string, Req>();
  const add = (said: string, notHis = false) => out.set(said, { said, notHis });
  for (const x of NAMES[key].split("|")) for (const t of SHAPES) add(fill(t, x));
  for (const line of [...REVIEWER, ...ROOM]) add(line);
  // his own codes and numbers: as on main
  for (const [, code] of rows) {
    const [, subject, num] = code.match(/^([A-Z]+)(\d+)$/)!;
    for (const t of EXCEPTION_SHAPES) for (const c of [`${subject} ${num}`, `${subject.toLowerCase()}${num}`]) add(t.replace("{c}", c));
  }
  for (const subject of new Set(rows.map(([, code]) => code.replace(/\d+$/, ""))))
    for (const w of WORDS[subject].split("|")) for (const n of NOT_HIS) for (const t of EXCEPTION_SHAPES) add(t.replace("{c}", `${w} ${n}`), true);
  return [...out.values()];
}
export const MACRO_MICRO = /m[ai]cro/i;
