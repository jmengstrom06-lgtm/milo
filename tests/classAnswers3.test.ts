import { beforeAll, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import { type Course, fresh, keep, listOf, loadApp, say, usedFor, wasUsed } from "./classAnswersRoad";

// Round 3 (X1 to X6). The reviewer's class lists, answers and room lines, word for word; his ordinary numbers after
// a class word, frozen from origin/main b673bec (classAnswers3Frozen.json, made as classAnswers2.test.ts says).

const L: Record<string, [string, string][]> = {
  fresh: [["Calculus I 010 (Reed)", "MATH10524"], ["English Composition II 020 (Shaw)", "ENGL10813"], ["General Chemistry I 030 (Ode)", "CHEM10113"], ["General Psychology 040 (Lum)", "PSYC10213"], ["Beginning Spanish Language and Culture II 060 (Paz)", "SPAN10203"], ["United States History to 1877 070 (Roe)", "HIST10603"]],
  biz: [["Marketing Management 010", "MARK30153"], ["Financial Accounting 020", "ACCT20353"], ["Statistical Analysis 030", "INSC20153"], ["Principles of Microeconomics 040", "ECON10223"], ["Principles of Macroeconomics 050", "ECON10233"], ["Organizational Behavior 060", "MANA30153"], ["Business Calculus 070", "MATH10283"]],
  sci: [["Principles of Life Sciences 010", "BIOL10504"], ["Principles of Life Sciences Lab 011", "BIOL10504"], ["Understanding the Earth 020", "GEOL10113"], ["Understanding the Earth Lab 021", "GEOL10113"], ["General Physics I 030", "PHYS10154"], ["Elementary Statistics 050", "MATH10043"]],
  levels: [["Calculus I 010", "MATH10524"], ["Calculus II 020", "MATH20524"], ["American Literature I 030", "ENGL20503"], ["American Literature II 040", "ENGL20513"], ["American Politics 050", "POSC10133"]],
  cornell: [["Data Structures and Functional Programming", "CS3110"], ["Linear Algebra for Engineers", "MATH2940"], ["Intermediate Microeconomic Theory", "ECON3030"], ["Physics II: Electromagnetism", "PHYS2213"], ["Introduction to American History", "HIST1530"]],
  three: [["Introduction to Psychology", "PSY101"], ["College Algebra", "MAT151"], ["First-Year Composition", "ENG102"], ["General Chemistry I", "CHM113"], ["Concepts in Biology", "BIO100"]],
};
// phrase -> index of the class a person means, -1: none of his
const RIGHT: Record<string, Record<string, number>> = {
  fresh: { calc: 0, "calc 1": 0, calculus: 0, "calc one": 0, "calculus I": 0, math: 0, "MATH 10524": 0, "math 10524": 0, "comp 2": 1, "comp two": 1, english: 1, "english comp": 1, "comp to": 1, composition: 1, "ENGL 10813": 1, chem: 2, "gen chem": 2, chemistry: 2, "chem 1": 2, "general chemistry": 2, psych: 3, psychology: 3, "gen psych": 3, "general psychology": 3, spanish: 4, "spanish 2": 4, "spanish two": 4, "SPAN 10203": 4, history: 5, "us history": 5, "united states history": 5, hist: 5, "calc, no wait, chem": 2, "chem, i meant psych": 3, "not calc, spanish": 4, "spanish, not calc": 4, "comp 1, no, 2": 1,
    "calc 2": -1, "calc 3": -1, "comp 1": -1, "spanish 1": -1, "spanish 3": -1, "chem 2": -1, bio: -1, stats: -1, econ: -1, french: -1, "MATH 10534": -1, "SPAN 10213": -1, physics: -1, accounting: -1, geology: -1, "calc two": -1, "calculus III": -1, "comp one": -1, "world history": -1, "art history": -1, "organic chemistry": -1, "ap chem": -1 },
  biz: { marketing: 0, "marketing management": 0, "MARK 30153": 0, accounting: 1, "financial accounting": 1, acct: 1, stats: 2, statistics: 2, "statistical analysis": 2, micro: 3, microeconomics: 3, macro: 4, macroeconomics: 4, "org behavior": 5, "organizational behavior": 5, OB: 5, "business calc": 6, "calc business": 6, calc: 6, calculus: 6, "biz calc": 6, "ECON 10223": 3, "econ 10233": 4, "micro, no, macro": 4, "macro, i mean micro": 3,
    "calc 2": -1, bio: -1, psych: -1, spanish: -1, "MARK 30163": -1, "econ 10243": -1, finance: -1, "managerial accounting": -1, "stats 2": -1, physics: -1, "comp sci": -1, french: -1 },
  sci: { geology: 2, "geology lab": 3, "the geology lab": 3, "understanding the earth": 2, "understanding the earth lab": 3, physics: 4, "physics 1": 4, "gen physics": 4, stats: 5, statistics: 5, "elementary statistics": 5, "bio lab": 1, bio: 0, biology: 0, "life sciences": 0, "life sciences lab": 1, "GEOL 10113": 2, "geology, no wait, stats": 5,
    chem: -1, calc: -1, "physics 2": -1, psych: -1, english: -1, "MATH 10524": -1, astronomy: -1, "earth science 2": -1 },
  levels: { "calc 1": 0, "calc 2": 1, "calc one": 0, "calc two": 1, "calculus II": 1, "calculus I": 0, "calc to": 1, "calc won": 0, "american lit 1": 2, "american lit 2": 3, "american lit two": 3, "am lit 2": -2, "lit 2": 3, "lit 1": 2, "american literature II": 3, "american lit 1, no, 2": 3, "american lit 2, no, 1": 2, "calc 2, no, 1": 0, "poli sci": 4, "political science": 4, politics: 4, "american politics": 4, "MATH 20524": 1, "ENGL 20513": 3, "calc 1, no wait, calc 2": 1, "not calc 1, calc 2": 1,
    "calc 3": -1, "calc three": -1, "american lit 3": -1, bio: -1, chem: -1, "MATH 30524": -1, "lit 3": -1, spanish: -1, "comp 2": -1 },
  cornell: { "data structures": 0, "CS 3110": 0, "cs 3110": 0, "linear algebra": 1, "lin alg": -2, "MATH 2940": 1, micro: 2, "intermediate micro": 2, physics: 3, "physics 2": 3, "american history": 4, history: 4, "us history": 4, "HIST 1530": 4, "econ 3030": 2,
    "cs 2110": -1, "math 1920": -1, "physics 1": -1, chem: -1, "HIST 1540": -1, bio: -1, "econ 3040": -1, "world history": -1 },
  three: { psych: 0, psychology: 0, "intro to psych": 0, "PSY 101": 0, "psy 101": 0, algebra: 1, "college algebra": 1, "MAT 151": 1, composition: 2, comp: 2, "ENG 102": 2, english: 2, chem: 3, "gen chem": 3, "chem 1": 3, bio: 4, biology: 4, "BIO 100": 4,
    "psy 102": -1, "MAT 152": -1, calc: -1, "chem 2": -1, "ENG 101": -1, spanish: -1, physics: -1, "BIO 181": -1 },
};
const WRAP = ["{x}", "its {x}", "{x} please", "um {x}", "the {x} class", "for {x}", "{x} i think", "my {x} class"];
const ROOM = ["hey kim", "cow", "cream", "icon", "kim", "hey", "what", "hold on", "one sec", "hey can you pass me that", "did you see the game", "shut the door", "im hungry", "lol", "what time is it", "mom im on the phone", "turn that down", "oh man", "man", "dude", "bro", "cal", "mark", "art", "will", "chris", "ben", "matt", "kemp", "calvin", "gene", "gen", "spa", "unit", "begin", "college", "organ", "fun", "line", "pro", "con", "fed", "app", "stop", "wait", "huh", "what did you say", "can you repeat that", "say that again", "i said hold on", "be right there", "coming", "psycho", "english muffin", "spanish rice", "life", "earth", "data", "first", "year", "theory", "account", "market", "mac", "mike", "cam", "stan", "stacy", "hi mom", "one second", "two seconds", "give me a minute", "the first one", "that one", "this one", "you know", "the usual", "all of them", "every class", "both", "either", "any", "which ones do i have", "what are my classes", "call mom", "play music", "open spotify", "whats the weather", "im tired", "gotta go", "see you", "bye", "good morning", "principles", "general", "intro", "management", "analysis", "language", "culture", "states", "american", "understanding", "elementary", "concepts", "structures", "engineers", "beginning", "united", "intermediate", "behavior", "business", "financial", "organizational", "first year", "sciences", "lab", "the lab", "am", "us", "to", "too", "two", "1", "one", "won", "II", "i", "a", "ok", "yeah", "thanks", "never mind", "nevermind", "forget it", "cancel"];

// room words origin/main itself takes (his run of main): taking them is allowed, not required
const MAIN_TAKES: Record<string, string[]> = {"fresh": ["states", "beginning", "united"], "biz": ["financial", "organizational"], "cornell": ["structures", "engineers", "intermediate"], "three": ["college", "first", "year", "the first one", "concepts", "first year"]};
// X6: alone, these never bring the miss line
const NEVER_A_MISS = ["art", "intro", "management", "culture", "business"];

let lists: Record<string, Course[]>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await loadApp();
  lists = Object.fromEntries(Object.entries(L).map(([k, rows], i) => [k, listOf((i + 1) * 100, rows)]));
}, 60_000);

const plain = (line: string, answer: string) => answer.startsWith(`ANSWER ${line} `);
async function ask(list: Course[], line: string) {
  await keep(list);
  return (await say(line, 5000)).answer;
}

describe("his room lines: none taken that main does not take, and no line about classes", () => {
  it.each(Object.keys(L))("%s", async (key) => {
    const bad: string[] = [];
    for (const line of ROOM) {
      const a = await ask(lists[key], line);
      if (MAIN_TAKES[key]?.includes(line)) continue;
      if (wasUsed(a)) bad.push(`${line}: taken`);
      // ("lab" is a word of a lab class: whether it gets a line is not pinned)
      else if (!plain(line, a) && !(key === "sci" && /\blab\b/.test(line))) bad.push(`${line}: ${a}`);
    }
    expect(bad).toEqual([]);
  }, 60_000);
});

describe("his answers: never a wrong class, and the ones a person means are taken", () => {
  // not pinned as taken: "english" for an ENG course named Composition, "us history" for American History, and a
  // misheard level with "i think" behind it (W3 keeps those only as the last word)
  const open = (key: string, x: string, line: string) => (key === "three" && x === "english") || (key === "cornell" && x === "us history") || /calc (to|won) i think/.test(line);
  it.each(Object.keys(L))("%s", async (key) => {
    const wrong: string[] = [];
    const missed: string[] = [];
    for (const [x, want] of Object.entries(RIGHT[key])) {
      if (want === -2) continue;
      for (const w of WRAP) {
        if (w !== "{x}" && /,| no | not |meant|mean/.test(x)) continue;
        const line = w.replace("{x}", x);
        const a = await ask(lists[key], line);
        if (wasUsed(a) && (want < 0 || a !== usedFor(lists[key][want]))) wrong.push(`${line}: ${a.slice(a.indexOf("("))}`);
        else if (!wasUsed(a) && want >= 0 && !open(key, x, line)) missed.push(line);
      }
    }
    expect({ wrong, missed }).toEqual({ wrong: [], missed: [] });
  }, 60_000);
});

describe("X3: 'poli sci' is read as two words, on his three lists", () => {
  const POSC: [string, [string, string][]][] = [
    ["levels", L.levels],
    ["fresh and politics", [...L.fresh, ["American Politics 080", "POSC10133"]]],
    ["humanities", [["Introductory Composition: Writing as Inquiry 010", "ENGL10803"], ["United States History to 1877 040", "HIST10603"], ["Introduction to Philosophy 050", "PHIL10003"], ["American and Texas Government 060", "POSC10133"], ["Introductory Sociology 070", "SOCI20213"]]],
  ];
  it.each(POSC)("%s", async (_n, rows) => {
    const list = listOf(900, rows);
    const want = list.find((c) => c.code.includes("POSC"))!;
    for (const line of ["poli sci", "its poli sci", "for poli sci", "the poli sci class", "poli sci i think", "political science"]) expect(await ask(list, line), line).toBe(usedFor(want));
  });
  it("two classes that fit: he asks between them", async () => {
    const list = listOf(950, [["American Politics 010", "POSC10133"], ["Comparative Politics 020", "POSC20503"], ["Calculus I 030", "MATH10524"]]);
    const a = await ask(list, "poli sci");
    expect(a).toMatch(/^Which one: /);
    expect(a).toContain("American Politics");
    expect(a).toContain("Comparative Politics");
  });
});

describe("X5: a level counts the same with a filler behind it", () => {
  const TWO = (): Course[] => listOf(970, [["English Composition I 010", "ENGL10803"], ["Calculus I 020", "MATH10524"], ["Calculus II 030", "MATH10534"]]);
  it("'comp one i think' with only Composition II takes nothing", async () => {
    expect(wasUsed(await ask(lists.fresh, "comp one i think"))).toBe(false);
  });
  it.each([["comp one i think", 0], ["calc one i think", 1], ["calc two i think", 2], ["calc one please", 1], ["calc two i guess", 2]] as [string, number][])("%j", async (line, i) => {
    const list = TWO();
    expect(await ask(list, line)).toBe(usedFor(list[i]));
  });
});

describe("X2: 'on', 'in', 'at', 'im' and 'i'm' are no fillers", () => {
  it.each(["on calc", "in calc", "at calc", "im calc", "i'm calc", "im in chem", "on spanish"])("%j takes nothing", async (line) => {
    expect(wasUsed(await ask(lists.fresh, line))).toBe(false);
  });
});

describe("X6: the miss line", () => {
  it.each(NEVER_A_MISS)("%j alone brings none, on any of his lists", async (line) => {
    for (const key of Object.keys(L)) {
      if (MAIN_TAKES[key]?.includes(line)) continue;
      expect(plain(line, await ask(lists[key], line)), key).toBe(true);
    }
  });
  it.each(["french", "for french", "its for french", "the pottery class", "for pottery", "ARTS 30163", "stats", "bio", "french 2"])("%j brings it", async (line) => {
    const a = await ask(lists.fresh, line);
    expect(a).toBe("I don't see that class. Which class is it?");
  });
});

// ---------- X4: ordinary numbers after a class word act as on main ----------
const WORDS = ["calc", "math", "chem", "english", "psych", "spanish", "history", "marketing", "bio", "MATH"];
const NUMS = ["1450", "1130", "0900", "1984", "2024", "2026", "2027", "2100", "2500", "3000", "4000", "5000", "9000", "4998", "3110", "1200 words", "2500 words", "2500 word essay", "room 1450", "room 3310", "page 2145", "pages 2100", "4000 level", "8175551234", "$1500", "$15000", "$10000", "15000 words", "10000 dollars", "12000 characters"];
const SHAPES = ["{w} {n}", "open my {w} {n} notes", "{w} {n} office hours", "quiz me on {w} {n}", "whats due in {w} {n}", "my {w} essay is {n}"];
const REQUESTS = WORDS.flatMap((w) => NUMS.flatMap((n) => SHAPES.map((s) => s.replace("{w}", w).replace("{n}", n))));
const SRC = process.env.FREEZE_SRC;
const FROZEN = new URL("./classAnswers3Frozen.json", import.meta.url);
const NUMBER_LISTS = ["fresh", "biz", "levels", "cornell"];

describe("X4: ordinary numbers after a class word, on every road, as on main", () => {
  it.each(NUMBER_LISTS)("%s", async (key) => {
    const load = (m: string) => (SRC ? import(/* @vite-ignore */ `${SRC}/main/${m}.ts`) : m === "classResolve" ? import("../src/main/classResolve") : m === "d2l" ? import("../src/main/d2l") : import("../src/main/classes"));
    const { resolveClass, namesOtherClassIn } = await load("classResolve");
    const { matchCourse } = await load("d2l");
    const { classFor, classNamed } = await load("classes");
    const { app } = await import("electron");
    const list = lists[key];
    const last = list[list.length - 1];
    const klasses = list.map((c, i) => ({ id: String(c.id), name: c.short, code: L[key][i][1].replace(/^([A-Z]+)/, "$1 "), subject: /^MATH/.test(L[key][i][1]) ? "math" : /^CHEM/.test(L[key][i][1]) ? "science" : /^ENGL/.test(L[key][i][1]) ? "english" : "other", color: "#000" }));
    fs.writeFileSync(`${app.getPath("userData")}/classes.json`, JSON.stringify({ classes: klasses, active: klasses[klasses.length - 1].id }));
    const at = (c: { id: number | string } | null | undefined) => (c ? String(list.findIndex((x) => String(x.id) === String(c.id))) : "-");
    const got = REQUESTS.map((said) => [at(resolveClass(said, list).course), at(resolveClass(said, list, { ctx: { recentCourseId: last.id }, onlyFallback: true }).course), at(matchCourse(said, list)), at(classFor(said)), at(classNamed(said)), namesOtherClassIn(said, list, last.id) ? "y" : "n"].join(""));
    if (SRC) {
      let all: Record<string, string[]> = {};
      try {
        all = JSON.parse(fs.readFileSync(FROZEN, "utf8"));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // (no file yet: the first freeze makes it)
      }
      fs.writeFileSync(FROZEN, `${JSON.stringify({ ...all, [key]: got })}\n`);
    }
    const was: string[] = JSON.parse(fs.readFileSync(FROZEN, "utf8"))[key];
    expect(was).toHaveLength(REQUESTS.length);
    const bad = REQUESTS.flatMap((said, i) => (got[i] === was[i] ? [] : [`${said}: main ${was[i]}, now ${got[i]}`]));
    expect({ count: bad.length, first: bad.slice(0, 20) }).toEqual({ count: 0, first: [] });
  }, 60_000);
});
