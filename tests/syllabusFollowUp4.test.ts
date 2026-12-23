import { beforeEach, describe, expect, it, vi } from "vitest";

// Round 4 of the syllabus follow-up fix. Real functions of src/main/classData.ts; resolveClass is the real one, only
// counted (and, so that a slow gate FAILS instead of hanging the run, stopped once a time budget is used up: the gate
// is synchronous, so vitest's own timeout cannot interrupt it).
//  Y1 more than 12 words (after wordsOf) is not a class answer, decided before any lookup; the kept question is dropped.
//  Y2 a word that is neither filler nor could be part of a class ends it before the loop. Results for <= 12 words
//     do not change.
//  Y3 any line up to 2,000 words with 12 classes answers in under 50 ms.
//  Y4 a class whose name is a request word: the bare word is not a class answer; the full or short name is.

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({}) }, BrowserWindow: class {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/brain", () => ({ callTool: async () => ({ ok: false, text: "no AI in tests" }), persona: () => "" }));
vi.mock("../src/main/gateway", () => ({ models: { smart: () => "test-model" } }));

const lookups = vi.hoisted(() => ({ n: 0, deadline: Infinity }));
vi.mock("../src/main/classResolve", async (orig) => {
  const real = await orig<typeof import("../src/main/classResolve")>();
  return {
    ...real,
    resolveClass: (...a: Parameters<typeof real.resolveClass>) => {
      lookups.n++;
      if (performance.now() > lookups.deadline) throw new Error(`too slow: stopped after ${lookups.n} class lookups`);
      return real.resolveClass(...a);
    },
  };
});

const kept = vi.hoisted(() => ({ byCourse: {} as Record<number, { title: string; text: string; from: "d2l" }> }));
vi.mock("../src/main/syllabusStore", () => ({
  loadSyllabus: (id: number) => kept.byCourse[id] ?? null,
  saveSyllabus: () => {},
}));
vi.mock("../src/main/syllabus", () => ({ syllabusSource: async () => null }));

import { shortName } from "../src/main/d2l";
import { currentCourses, defaultSeed } from "../evals/fakeD2L/seed";

type Course = { id: number; name: string; code: string; short: string; subject: string };
const mk = (id: number, name: string, code: string): Course => ({ id, name, code, short: shortName(name, code), subject: (code.match(/\b([A-Z]{3,5})\d{4,5}\b/) ?? [])[1] ?? "" });

const FAKE: Course[] = currentCourses(defaultSeed).map((c) => mk(c.ou, c.name, c.code));
const PILOT: Course[] = (
  [
    [389255, "Introduction to Criminal Justice 074 (White)", "2026FallREG CRJU20413 074"],
    [389374, "American Writers 055 (Colon)", "2026FallREG ENGL20503 055"],
    [389456, "Understanding the Earth 035 (Donovan)", "2026FallREG GEOL10113 035"],
    [389470, "Understanding the Earth M 6-8 (Lamb)", "2026FallREG GEOL10113 138"],
    [399950, "Statistical Analysis 035/045/065 (Weltman)", "2026FallREG INSC20153 035"],
    [401148, "Organizational Behavior and Strategy 083 (Hirst)", "2026FallREG MANA30253 083"],
  ] as const
).map(([i, n, c]) => mk(i, n, c));
const ALGEBRA = mk(118299, "College Algebra 030 (Oldfake)", "MATH10043-030");
const FAKE_MATHS: Course[] = [...FAKE, ALGEBRA];
const TWELVE: Course[] = [...PILOT, ...FAKE, ALGEBRA];

type Part = { course: string; found: boolean; text?: string };
type Turn = { ask: string; parts: Part[] };
type Raw = { said: string; all: Course[] };
type Mod = {
  syllabusTurn: (portal: string, ask: string, snap: unknown, now: number, raw?: Raw) => Promise<Turn>;
  syllabusFor: (portal: string, ask: string, snap: unknown) => Promise<Part[]>;
};
let mod: Mod;

const Q = "read the syllabus and tell me the late policy";
const T0 = 1_000_000_000_000;
const snapOf = (classes: Course[], all = false) => ({ at: 0, all, classes: classes.map((course) => ({ course, current: null, categories: [], grades: [], quizzes: [], discussions: [], assignments: [], unread: [] })) });

const giveSyllabus = (courses: Course[]) => {
  for (const c of courses) kept.byCourse[c.id] = { title: `${c.short} syllabus`, text: `${c.short} syllabus (${c.id}).\nLate policy: late work loses 10% per day.`, from: "d2l" };
};

beforeEach(async () => {
  kept.byCourse = {};
  giveSyllabus(TWELVE);
  lookups.n = 0;
  lookups.deadline = Infinity;
  vi.resetModules();
  mod = (await import("../src/main/classData")) as unknown as Mod;
});

/** Keep the syllabus question, then say `line` with `c` as the one class picked. `raw` false = the round 2 road. */
async function follow(line: string, c: Course, all: Course[], raw = true, budget = Infinity) {
  await mod.syllabusTurn("p", Q, snapOf(all, true), T0, raw ? { said: Q, all } : undefined);
  lookups.n = 0;
  const t0 = performance.now();
  lookups.deadline = t0 + budget;
  const t = await mod.syllabusTurn("p", line, snapOf([c]), T0 + 20_000, raw ? { said: line, all } : undefined);
  const ms = performance.now() - t0;
  const n = lookups.n;
  lookups.deadline = Infinity;
  return { t, ms, n };
}
const asOnMain = async (line: string, c: Course) => ({ ask: line, parts: await mod.syllabusFor("p", line, snapOf([c])) });
const used = (c: Course) => `${Q} (${c.short})`;
const cycle = (words: string[], n: number) => Array.from({ length: n }, (_, i) => words[i % words.length]).join(" ");

const EARTH = PILOT[2];
const STATS = PILOT[4];

// ---------- Y1 ----------
describe("Y1: more than 12 words is not a class answer", () => {
  const LONG: [string, Course, number][] = [
    ["its for the geology class the syllabus is in the course content ok", EARTH, 13],
    ["ok um yeah i mean its for my stats class please and thanks", STATS, 13],
    ["geology, geology, geology, geology, geology, geology, geology, geology, geology, geology, geology, geology, geology", EARTH, 13],
    // counted after wordsOf: "geol-10113" is two words
    ["ok its for my geol-10113 class the one in the course content", EARTH, 13],
  ];
  it.each(LONG)("%j (%#): not used, and no class lookup is made", async (line, c, count) => {
    expect(line.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean)).toHaveLength(count);
    for (const raw of [true, false]) {
      const { t, n } = await follow(line, c, PILOT, raw);
      expect(n).toBe(0);
      expect(t).toMatchObject(await asOnMain(line, c));
    }
  });

  it("the kept question is dropped: the class alone afterwards does not bring it back", async () => {
    await follow(LONG[0][0], EARTH, PILOT);
    const t = await mod.syllabusTurn("p", "geology", snapOf([EARTH]), T0 + 40_000, { said: "geology", all: PILOT });
    expect(t).toMatchObject(await asOnMain("geology", EARTH));
  });

  it("12 words still count (punctuation is not a word)", async () => {
    const line = "ok, um... yeah - its for my geology class, the syllabus, please, thanks!";
    expect(line.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean)).toHaveLength(12);
    expect((await follow(line, EARTH, PILOT)).t.ask).toBe(used(EARTH));
  });
});

// ---------- Y2 ----------
describe("Y2: a word that cannot be part of a class ends it before the loop", () => {
  // at most a few lookups per word (each word, and with its neighbour), never every run of words
  const FOREIGN = [
    "geology banana",
    "banana its for the geology class the syllabus is in course",
    "its for the geology class the syllabus is in the course banana",
    "ok so like can you just open the thing for my geology class",
    "purple monkey dishwasher runs quickly over seven green hills every single tuesday",
  ];
  it.each(FOREIGN)("%j: not used, with at most 3 lookups per word", async (line) => {
    const { t, n } = await follow(line, EARTH, TWELVE);
    expect(t).toMatchObject(await asOnMain(line, EARTH));
    expect(n).toBeLessThanOrEqual(3 * line.split(" ").length);
  });

  // words that are only part of a class name together: a number read out digit by digit, letters spelled out
  const RUNS: [string, Course][] = [
    ["one oh one one three", EARTH],
    ["its for geol one zero one one three", EARTH],
    ["two zero one five three", STATS],
    ["o b", PILOT[5]],
    ["oh bee", PILOT[5]],
  ];
  it.each(RUNS)("%j still answers as it does today", async (line, c) => {
    expect((await follow(line, c, PILOT)).t.ask).toBe(used(c));
  });
});

// ---------- Y3 ----------
describe("Y3: any line up to 2,000 words with 12 classes answers in under 50 ms", () => {
  const KINDS: [string, string[]][] = [
    ["one class word", ["geology"]],
    ["class words and filler", ["its", "for", "my", "geology", "class", "the", "lab", "ok"]],
    ["filler only", ["ok", "um", "yeah", "its", "the", "one"]],
    ["ordinary talk", ["so", "anyway", "i", "was", "walking", "to", "geology", "and", "my", "friend", "said", "stats", "was", "cancelled"]],
    ["nicknames and numbers", ["geology", "stats", "psych", "calc", "one", "oh", "10113", "o", "b"]],
  ];
  const CASES = [13, 100, 300, 2000].flatMap((size) => KINDS.map(([kind, w]) => [size, kind, w] as [number, string, string[]]));

  it("there are 12 classes", () => {
    expect(new Set(TWELVE.map((c) => c.id)).size).toBe(12);
  });

  it.each(CASES)("%i words, %s", async (size, _kind, w) => {
    const line = cycle(w, size);
    await follow("geology", EARTH, TWELVE); // warm up
    const { t, ms } = await follow(line, EARTH, TWELVE, true, 1000);
    expect(ms).toBeLessThan(50);
    expect(t).toMatchObject(await asOnMain(line, EARTH));
  });
});

// ---------- Y4 ----------
describe("Y4: a class whose name is a request word", () => {
  // [the request word, the class]
  const CLASSES: [string, Course][] = [
    ["quiz", mk(501, "Quiz Bowl 001 (Ng)", "2026FallREG HONR10001 001")],
    ["review", mk(502, "Review of Accounting 010 (Park)", "2026FallREG ACCT30153 010")],
    ["study", mk(503, "Study Skills 002 (Diaz)", "2026FallREG EDUC10011 002")],
    ["test", mk(504, "Test Design 003 (Roy)", "2026FallREG EDUC20022 003")],
  ];
  const listOf = (c: Course) => [...PILOT, c];
  beforeEach(() => giveSyllabus(CLASSES.map(([, c]) => c)));

  const BARE = CLASSES.flatMap(([word, c]) => [word, `${word[0].toUpperCase()}${word.slice(1)}?`, `the ${word}`, `its for the ${word}`].map((line) => [line, c] as [string, Course]));
  it.each(BARE)("%j is not a class answer", async (line, c) => {
    for (const raw of [true, false]) {
      const { t } = await follow(line, c, listOf(c), raw);
      expect(t).toMatchObject(await asOnMain(line, c));
    }
  });

  const NAMED = CLASSES.flatMap(([, c]) => {
    const full = c.name.replace(/\s*\d{3}\s*\([^)]*\)$/, "");
    return [full, c.short, full.toLowerCase(), `its for ${full.toLowerCase()}`, `the ${c.short} class`].map((line) => [line, c] as [string, Course]);
  });
  it.each(NAMED)("%j (the full or short name) answers it", async (line, c) => {
    for (const raw of [true, false]) expect((await follow(line, c, listOf(c), raw)).t.ask).toBe(used(c));
  });
});

// ---------- Y2: lines of 12 words or fewer answer as before ----------
/** A deterministic list: the same lines every run. */
function shortLines(): { line: string; list: number; course: number; raw: boolean }[] {
  let seed = 20261223;
  const rnd = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const pick = <T>(a: T[]) => a[rnd(a.length)];
  const FILL = ["its", "it's", "it", "is", "for", "the", "my", "in", "on", "of", "and", "a", "class", "course", "content", "syllabus", "lab", "lecture", "one", "that", "i", "mean", "meant", "ok", "okay", "yeah", "yes", "um", "uh", "please", "thanks"];
  const NAMES = [
    "geology", "geo", "geol", "10113", "geol 10113", "geol10113", "GEOL-10113", "jiology", "geolgy", "understanding the earth", "earth", "understanding",
    "stats", "stat", "statistics", "statistical", "statistcal", "statistical analysis", "analysis", "insc", "insc 20153", "two zero one five three", "one oh one one three", "one zero one one three",
    "OB", "o b", "oh bee", "organizational behavior", "org behavior", "behavior", "strategy", "mana", "management", "30253",
    "crim", "criminal justice", "criminal", "justice", "introduction", "crju", "english", "inglish", "engl", "american writers", "writers", "american",
    "psych", "sike", "psychology", "pyschology", "calc", "calculus", "math", "algebra", "college algebra", "composition", "writing",
    "geology lab", "the earth lab", "the geology m 6 8", "035", "138", "055", "074", "083", "donovan", "lamb",
  ];
  // names students use for each class, so that a good share of the lines really answer for the picked class
  const OWN: Record<number, string[]> = {
    389255: ["crim", "criminal justice", "crju", "introduction to criminal justice", "20413"],
    389374: ["english", "american writers", "writers", "engl 20503", "inglish"],
    389456: ["geology", "geo", "jiology", "geol 10113", "understanding the earth", "earth", "one oh one one three"],
    389470: ["the geology lab", "geology m 6 8", "the earth m", "138", "lamb"],
    399950: ["stats", "statistics", "statistcal analysis", "insc 20153", "two zero one five three"],
    401148: ["OB", "o b", "oh bee", "org behavior", "organizational behavior", "30253"],
    118201: ["geology", "geo", "geol10113", "GEOL-10113", "geology lab", "understanding the earth"],
    118202: ["english", "engl", "composition", "writing"],
    118203: ["calc", "calculus", "math"],
    118204: ["psych", "sike", "pyschology", "psychology"],
    118205: ["OB", "o b", "org behavior", "management"],
    118299: ["algebra", "college algebra", "math"],
  };
  const NOISE = ["banana", "open", "grades", "quiz", "due", "what", "submit", "study", "homework", "professor", "never", "mind", "oh", "zero", "two", "three", "five", "o", "b", "bee", "?", "!", "-", "\u2019s", "can", "you", "drop", "email", "final", "exam", "paper"];
  const lists = [PILOT, FAKE, FAKE_MATHS];
  const count = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean).length;
  const out: { line: string; list: number; course: number; raw: boolean }[] = [];
  const seen = new Set<string>();
  while (out.length < 700) {
    const list = rnd(lists.length);
    const course = rnd(lists[list].length);
    const raw = rnd(8) !== 0;
    const parts: string[] = [];
    for (let i = rnd(3); i > 0; i--) parts.push(pick(FILL));
    parts.push(rnd(12) === 0 ? pick(NOISE) : rnd(5) < 3 ? pick(OWN[lists[list][course].id]) : pick(NAMES));
    for (let i = rnd(3); i > 0; i--) parts.push(pick(FILL));
    if (rnd(4) === 0) parts.splice(rnd(parts.length + 1), 0, pick(rnd(3) === 0 ? NAMES : NOISE));
    if (rnd(10) === 0) while (count(parts.join(" ")) < 9) parts.unshift(pick(FILL));
    let line = parts.join(rnd(10) === 0 ? ", " : " ");
    if (rnd(8) === 0) line = line.charAt(0).toUpperCase() + line.slice(1) + pick(["!", ".", "?"]);
    const k = `${list}|${course}|${raw}|${line}`;
    if (count(line) > 12 || seen.has(k)) continue;
    seen.add(k);
    out.push({ line, list, course, raw });
  }
  return out;
}

// today's answers (1 = the kept question was used), taken from the code before the round 4 change
const TODAY = "0000010110000001000110100110011101111101000011111010011000111011000011100100010010011010000000000100101000000011100101011010000101010111100000101000001010010000000101001000011001000100111010110110110110000000110111101011011110010010001000010100111100001000001000000100001001101001011011001011000011010000011011101000000101000100010000001001010001101110000000000000001000101101001000111000001000101001000000010110011010010000110011010101000100100001100001000000110111110001011000001010001010110001010011010001001000100011000101111011010100101111101000101100110001011101001100001100100010101000000011000011000100101000111110110100000010100110101010010110000010001000111000010101010000000000000010101000";

describe("Y2: the answers for lines of 12 words or fewer do not change", () => {
  it("700 generated lines answer as they did before round 4", async () => {
    const lists = [PILOT, FAKE, FAKE_MATHS];
    const lines = shortLines();
    expect(lines.length).toBeGreaterThanOrEqual(500);
    let got = "";
    for (const x of lines) {
      const c = lists[x.list][x.course];
      const { t } = await follow(x.line, c, lists[x.list], x.raw);
      const hit = t.ask === used(c);
      if (!hit) expect(t.ask).toBe(x.line);
      got += hit ? "1" : "0";
    }
    if (process.env.PRINT_TODAY) console.log(`TODAY=${got}`);
    const changed = lines.flatMap((x, i) => (got[i] === TODAY[i] ? [] : [`${x.raw ? "raw " : ""}[${lists[x.list][x.course].short}] ${JSON.stringify(x.line)} now ${got[i]}`]));
    expect(changed).toEqual([]);
  }, 60_000);
});
