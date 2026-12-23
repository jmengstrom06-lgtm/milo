// Class lists and the lines a student really says (CLASSNAMES K1 to K4), written by hand: for every line, the class a
// person would pick, or none. Names are made up or from the public TCU catalog. Nothing here is taken from what the
// code gives.

/** forms: what a student calls this class. The first one is used to build corrections and commands. */
export type ClassSpec = { name: string; code: string; forms: string[] };
export type ListSpec = { key: string; base: number; classes: ClassSpec[]; none: string[] };

const c = (name: string, code: string, forms: string): ClassSpec => ({ name, code, forms: forms.split("|") });

export const LISTS: ListSpec[] = [
  {
    key: "freshman",
    base: 1000,
    classes: [
      c("Calculus I 010 (Reed)", "MATH10524", "calc 1|calculus 1|calc one|calculus one|calculus I|calc|calculus|MATH 10524|math 10524"),
      c("English Composition II 020 (Shaw)", "ENGL10813", "english comp|comp 2|comp two|comp II|english comp 2|english comp two|english composition 2|composition two|english|ENGL 10813"),
      c("General Chemistry I 030 (Ode)", "CHEM10113", "gen chem|gen chem 1|chem 1|chem one|chem|chemistry|general chemistry|CHEM 10113"),
      c("General Psychology 040 (Lum)", "PSYC10213", "gen psych|general psych|psych|psychology|PSYC 10213|psyc 10213"),
      c("Introduction to Criminal Justice 050 (Fox)", "CRJU10413", "intro to criminal justice|intro criminal justice|criminal justice|crim justice|intro to crim|crim|CRJU 10413"),
      c("Beginning Spanish Language and Culture II 060 (Paz)", "SPAN10203", "spanish 2|spanish two|spanish II|spanish|SPAN 10203|span 10203"),
    ],
    none: ["calc 2", "calc 3", "calculus 3", "calc three", "comp 1", "english comp 1", "spanish 1", "spanish 3", "chem 2", "gen chem 2", "bio", "stats", "econ", "orgo", "org chem", "poli sci", "comp sci", "accounting", "french", "history", "MATH 10534", "MATH 30524", "SPAN 10213", "ACCT 30153", "mark 30153", "engl 10524", "BIOL 10113", "chem gen"],
  },
  {
    key: "business",
    base: 2000,
    classes: [
      c("Marketing Management 010 (Kane)", "MARK30153", "marketing mgmt|marketing|marketing management|MARK 30153|mark 30153"),
      c("Intermediate Accounting 020 (Ives)", "ACCT30153", "accounting|intermediate accounting|ACCT 30153|acct 30153"),
      c("Statistical Analysis 030 (Weber)", "INSC20153", "stats|statistics|statistical analysis|INSC 20153|insc 20153"),
      c("Principles of Microeconomics 040 (Vance)", "ECON10223", "econ|micro|microeconomics|ECON 10223|econ 10223"),
      c("Organizational Behavior and Strategy 050 (Hirst)", "MANA30253", "org behavior|OB|organizational behavior|MANA 30253|mana 30253"),
      c("Business Information Systems 060 (Amin)", "INSC30313", "info systems|business information systems|INSC 30313|insc 30313"),
    ],
    none: ["calc", "calc 1", "bio", "gen chem", "gen psych", "spanish 2", "psych", "orgo", "poli sci", "comp sci", "english comp", "french", "MARK 30163", "mark 20153", "acct 20153", "finance 30153", "ACCT 30313", "ECON 10233", "SPAN 10203", "stats 2", "accounting 2"],
  },
  {
    key: "arts",
    base: 3000,
    classes: [
      c("American Writers 010 (Colon)", "ENGL20503", "amer writers|american writers|writers|english|ENGL 20503"),
      c("Introduction to Political Science 020 (Mead)", "POSC10103", "poli sci|political science|intro to political science|intro poli sci|POSC 10103"),
      c("Understanding the Earth 030 (Donovan)", "GEOL10113", "geology|geo|understanding the earth|GEOL 10113|geol 10113"),
      c("Introductory Sociology 040 (Bell)", "SOCI20213", "sociology|intro sociology|intro to sociology|SOCI 20213"),
      c("Psychology 101 050 (Reyes)", "PSYC10101", "psychology 101|psych 101|psych|psychology|PSYC 10101"),
      c("Survey of Art History I 060 (Noor)", "ARHI20403", "art history|art history 1|art history one|ARHI 20403"),
    ],
    none: ["psych 102", "psychology 201", "art history 2", "stats", "calc", "bio", "chem", "spanish 2", "econ", "orgo", "comp sci", "accounting", "marketing mgmt", "gen chem", "GEOL 10123", "SOCI 10113", "geology 2", "MARK 30153", "sci poli"],
  },
  {
    key: "premed",
    base: 4000,
    classes: [
      c("Organic Chemistry I 010 (Sato)", "CHEM30123", "orgo|org chem|organic chemistry|organic|orgo 1|CHEM 30123"),
      c("Introductory Biology I 020 (Hale)", "BIOL10504", "bio|biology|intro bio|bio 1|biology one|BIOL 10504"),
      c("General Physics I 030 (Kerr)", "PHYS10154", "gen physics|physics|physics 1|general physics|PHYS 10154"),
      c("Calculus II 040 (Moss)", "MATH10534", "calc 2|calc two|calculus II|calculus 2|calc|MATH 10534"),
      c("General Psychology 050 (Lum)", "PSYC10213", "gen psych|general psych|psych|PSYC 10213"),
      c("Elementary French I 060 (Roux)", "FREN10154", "french|french 1|french one|elementary french|FREN 10154"),
    ],
    none: ["calc 1", "calc 3", "bio 2", "orgo 2", "french 2", "physics 2", "gen chem", "chem 2", "stats", "econ", "english comp", "spanish", "poli sci", "comp sci", "accounting", "CHEM 10113", "BIOL 10114", "MATH 10524"],
  },
  {
    key: "computing",
    base: 5000,
    classes: [
      c("Computer Science I 010 (Iyer)", "COSC10503", "comp sci|computer science|comp sci 1|computer science one|COSC 10503"),
      c("Calculus III 020 (Moss)", "MATH20524", "calc 3|calc three|calculus III|calculus 3|calc|MATH 20524"),
      c("Linear Algebra 030 (Berg)", "MATH30224", "linear algebra|lin alg|MATH 30224"),
      c("Technical Writing 040 (Shaw)", "ENGL20803", "tech writing|technical writing|english|ENGL 20803"),
      c("Discrete Mathematics 050 (Abe)", "MATH20123", "discrete math|discrete mathematics|MATH 20123"),
      c("General Physics II 060 (Kerr)", "PHYS10164", "physics 2|physics two|physics|gen physics|PHYS 10164"),
    ],
    none: ["calc 1", "calc 2", "math", "comp sci 2", "physics 1", "comp 2", "english comp", "gen chem", "bio", "stats", "spanish 2", "econ", "accounting", "MATH 10524", "COSC 10403", "french"],
  },
  {
    key: "sequences",
    base: 6000,
    classes: [
      c("Calculus I 010 (Reed)", "MATH10524", "calc 1|calculus 1|calc one|calculus I|MATH 10524"),
      c("Calculus II 020 (Moss)", "MATH10534", "calc 2|calculus 2|calc two|calculus II|MATH 10534"),
      c("English Composition I 030 (Shaw)", "ENGL10803", "comp 1|comp one|english comp|english comp 1|english|ENGL 10803"),
      c("General Chemistry I 040 (Ode)", "CHEM10113", "gen chem|chem 1|chem one|chem|CHEM 10113"),
      c("Elementary Spanish I 050 (Paz)", "SPAN10154", "spanish 1|spanish one|spanish|SPAN 10154"),
      c("World History II 060 (Frost)", "HIST10613", "world history|history|world history 2|history two|HIST 10613"),
    ],
    none: ["calc", "calculus", "calc 3", "calculus three", "math", "comp 2", "english comp 2", "chem 2", "spanish 2", "history 1", "world history one", "bio", "stats", "orgo", "MATH 20524", "SPAN 10203", "french 1"],
  },
  {
    // the pilot-shaped list already in tests/d2l.test.ts
    key: "pilot",
    base: 7000,
    classes: [
      c("Introduction to Criminal Justice 074 (White)", "CRJU20413", "intro to criminal justice|criminal justice|crim|CRJU 20413"),
      c("American Writers 055 (Colon)", "ENGL20503", "amer writers|american writers|english|ENGL 20503"),
      c("Understanding the Earth 035 (Donovan)", "GEOL10113", "geology|geo|understanding the earth"),
      c("Understanding the Earth M 6-8 (Lamb)", "GEOL10113", "geology lab|the geology lab"),
      c("Statistical Analysis 035/045/065 (Weltman)", "INSC20153", "stats|statistics|statistical analysis|INSC 20153"),
      c("Organizational Behavior and Strategy 083 (Hirst)", "MANA30253", "org behavior|OB|organizational behavior|MANA 30253"),
    ],
    none: ["calc 1", "gen chem", "bio", "econ", "spanish 2", "accounting", "orgo", "poli sci", "comp sci", "MARK 30153", "comp 2", "french", "INSC 30153", "stats 2"],
  },
];

/** Ways of saying an answer that change nothing about which class is meant. */
const WRAP = ["{}", "{}.", "{}?", "its {}", "it's for {}", "for {}", "ok {}", "um, {}", "{} please", "the {} class", "my {} class"];
const WRAP_NONE = ["{}", "its {}", "the {} class"];

export type Line = { list: number; kind: "K1-K3" | "none" | "K4" | "K4-none"; line: string; want: number | null };
const fill = (w: string, x: string) => w.replace("{}", x).replace(/\bthe the\b/, "the").replace(/\bmy the\b/, "my");

export function answerLines(): Line[] {
  const out: Line[] = [];
  LISTS.forEach((l, list) => {
    l.classes.forEach((cl, want) => {
      // (X1: "info" and "tech" are no short forms on the closed list, so these two are not pinned as answers)
      for (const f of cl.forms.filter((x) => x !== "info systems" && x !== "tech writing")) for (const w of WRAP) out.push({ list, kind: "K1-K3", line: fill(w, f), want });
    });
    for (const f of l.none) for (const w of WRAP_NONE) out.push({ list, kind: "none", line: fill(w, f), want: null });
    const n = l.classes.length;
    const absent = l.none.find((x) => /^(french|bio|stats)$/.test(x)) ?? "underwater basketry";
    l.classes.forEach((X, i) => {
      for (const step of [1, 3]) {
        const j = (i + step) % n;
        const [x, y] = [X.forms[0], l.classes[j].forms[0]];
        // the lab and the lecture of one course are not two different classes to correct between
        if (X.code === l.classes[j].code) continue;
        const to = (line: string) => out.push({ list, kind: "K4", line, want: j });
        to(`no wait, ${y}`);
        to(`${x}, no wait, ${y}`);
        to(`${y}, not ${x}`);
        to(`i meant ${y}`);
        to(`${x}, i meant ${y}`);
        for (const line of [`${x} and ${y}`, `${x} or ${y}`, `not ${x}`, `${x}, no wait, ${absent}`]) out.push({ list, kind: "K4-none", line, want: null });
      }
    });
  });
  return out;
}
