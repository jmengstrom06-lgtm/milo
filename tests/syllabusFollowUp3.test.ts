import { beforeEach, describe, expect, it, vi } from "vitest";

// Round 3 of the syllabus follow-up fix (scenario "syllabus-late-policy"). Real-shaped class lists (the fake D2L
// seed's current classes and the pilot student's list from tests/d2l.test.ts), the REAL resolveClass (never mocked).
// The round 3 rule (everything in rounds 1 and 2 stays; when unsure, behave exactly like main):
//  C1 a word of the follow-up is a CLASS WORD when it is a word of the picked class's own name, short or code, OR
//     when that word alone, given to resolveClass(word, allCourses) with no context and no items, resolves to the
//     picked class unambiguously. A run of class words counts when the run alone resolves to the picked class
//     ("geol 10113" for the one-word code "geol10113"). At least one class word; every other word in the closed
//     filler list; empty never counts.
//  C2 the gate looks ONLY at the words the student said (before withRecentClass appended "(Recent Class)"): words
//     the app added never count, so "the lab", "the syllabus", "it", "that one" are handled exactly as main.
//  C3 exactly one class in the snapshot, and the class words resolve to THAT class (a different class, or an
//     ambiguous word, does not count).
//  C4 the kept question is the student's raw words; when used the answerer's question is `<kept> (<course.short>)`.
//  C5 evals/student/milo.ts takes the same road as the handler (not testable without real AI: see the report).
//
// THE SEAM: src/main/classData.ts
//   syllabusTurn(portal, ask, snap, now, raw?: { said: string; all: Course[] })
// `raw` = what the student said (before withRecentClass) and the full class list. Absent: exactly round 2.

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({}) }, BrowserWindow: class {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/brain", () => ({ callTool: async () => ({ ok: false, text: "no AI in tests" }), persona: () => "" }));
vi.mock("../src/main/gateway", () => ({ models: { smart: () => "test-model" } }));

const kept = vi.hoisted(() => ({ byCourse: {} as Record<number, { title: string; text: string; from: "d2l" }> }));
vi.mock("../src/main/syllabusStore", () => ({
  loadSyllabus: (id: number) => kept.byCourse[id] ?? null,
  saveSyllabus: () => {},
}));
vi.mock("../src/main/syllabus", () => ({ syllabusSource: async () => null }));

import { resolveClass } from "../src/main/classResolve";
import { shortName } from "../src/main/d2l";
import { currentCourses, defaultSeed } from "../evals/fakeD2L/seed";

type Course = { id: number; name: string; code: string; short: string; subject: string };
const mk = (id: number, name: string, code: string): Course => ({ id, name, code, short: shortName(name, code), subject: (code.match(/\b([A-Z]{3,5})\d{4,5}\b/) ?? [])[1] ?? "" });

// the fake D2L's classes, built the way courses() builds them from D2L's enrollments
const FAKE: Course[] = currentCourses(defaultSeed).map((c) => mk(c.ou, c.name, c.code));
// the pilot student's real-shaped list (tests/d2l.test.ts)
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
// the fake classes plus a second math class, so that "math" names two classes
const FAKE_MATHS: Course[] = [...FAKE, mk(118299, "College Algebra 030 (Oldfake)", "MATH10043-030")];

const GEOL_FAKE = 118201, ENGL_FAKE = 118202, CALC_FAKE = 118203, PSYC_FAKE = 118204, OB_FAKE = 118205;
const CRIM = 389255, WRIT = 389374, EARTH = 389456, EARTH_LAB = 389470, STATS = 399950, OB = 401148;

const snapOf = (classes: Course[], all = false) => ({ at: 0, all, classes: classes.map((course) => ({ course, current: null, categories: [], grades: [], quizzes: [], discussions: [], assignments: [], unread: [] })) });
const oneOf = (list: Course[], id: number) => snapOf([list.find((c) => c.id === id)!]);
const shortOf = (list: Course[], id: number) => list.find((c) => c.id === id)!.short;

const Q = "read the syllabus and tell me the late policy"; // the nightly scenario's opener
const NIGHTLY_FOLLOW_UP = "its for geology, the syllabus is in the course content"; // the scenario's steer
const T0 = 1_000_000_000_000;
const MARK = "Late policy: late work loses 10% per day.";

type Part = { course: string; found: boolean; text?: string; title?: string };
type Turn = { ask: string; parts: Part[] };
type Raw = { said: string; all: Course[] };
type Mod = {
  syllabusTurn?: (portal: string, ask: string, snap: unknown, now: number, raw?: Raw) => Promise<Turn>;
  syllabusFor: (portal: string, ask: string, snap: unknown) => Promise<Part[]>;
};
let mod: Mod;

beforeEach(async () => {
  kept.byCourse = {};
  for (const c of [...FAKE, ...PILOT, ...FAKE_MATHS]) kept.byCourse[c.id] = { title: `${c.short} syllabus`, text: `${c.short} syllabus (${c.id}).\n${MARK}\nAttendance counts.`, from: "d2l" };
  vi.resetModules();
  mod = (await import("../src/main/classData")) as unknown as Mod;
});

const turn = (portal: string, ask: string, snap: unknown, now: number, raw?: Raw) => {
  if (typeof mod.syllabusTurn !== "function") throw new Error("classData.syllabusTurn does not exist");
  return mod.syllabusTurn(portal, ask, snap, now, raw);
};
/** Keep the syllabus question (no class picked), as turn 1 of every case: the raw words are the question. */
const keep = async (all: Course[], asked = Q, said = Q) => {
  const t = await turn("p", asked, snapOf(all, true), T0, { said, all });
  expect(t).toEqual({ ask: asked, parts: [] });
};
/** What main gives for this line: the line itself, and syllabusFor's parts. */
const asOnMain = async (line: string, snap: ReturnType<typeof snapOf>) => ({ ask: line, parts: await mod.syllabusFor("p", line, snap) });
/** The resolver itself says this line is this one class (so the fixture below cannot lie). */
const resolvesTo = (line: string, all: Course[], id: number) => {
  const r = resolveClass(line, all);
  expect({ line, id: r.course?.id ?? null, ambiguous: !!r.ambiguous }).toEqual({ line, id, ambiguous: false });
};

// ---------- P1: a nickname the app knows answers "which class?" ----------
type Nick = [string, Course[], number, string]; // [follow-up, class list, class id, list name]
const NICKNAMES: Nick[] = [
  [NIGHTLY_FOLLOW_UP, FAKE, GEOL_FAKE, "fake"],
  ["geology", FAKE, GEOL_FAKE, "fake"],
  ["geo", FAKE, GEOL_FAKE, "fake"],
  ["the geology lab", FAKE, GEOL_FAKE, "fake"],
  ["GEOL 10113", FAKE, GEOL_FAKE, "fake"],
  ["its for psych", FAKE, PSYC_FAKE, "fake"],
  ["calc", FAKE, CALC_FAKE, "fake"],
  ["OB", FAKE, OB_FAKE, "fake"],
  ["the english one", FAKE, ENGL_FAKE, "fake"],
  ["geology", PILOT, EARTH, "pilot"],
  ["geo", PILOT, EARTH, "pilot"],
  ["GEOL 10113", PILOT, EARTH, "pilot"],
  ["the geology lab", PILOT, EARTH_LAB, "pilot"],
  ["stats", PILOT, STATS, "pilot"],
  ["the stats one", PILOT, STATS, "pilot"],
  ["its for stats, the syllabus is in the course content", PILOT, STATS, "pilot"],
  ["OB", PILOT, OB, "pilot"],
  ["crim", PILOT, CRIM, "pilot"],
  ["english", PILOT, WRIT, "pilot"],
  ["for my stats class", PILOT, STATS, "pilot"],
];

describe("P1: a class nickname the app's resolver knows answers 'which class?'", () => {
  it("has enough cases", () => {
    expect(NICKNAMES.length).toBeGreaterThanOrEqual(12);
  });

  it.each(NICKNAMES)("%j on the %#th real-shaped list resolves to one class and uses the kept question", async (line, all, id) => {
    resolvesTo(line, all, id);
    await keep(all);
    const snap = oneOf(all, id);
    const t = await turn("p", line, snap, T0 + 20_000, { said: line, all });
    expect(t.ask).toBe(`${Q} (${shortOf(all, id)})`);
    expect(t.parts).toEqual(await mod.syllabusFor("p", Q, snap));
    expect(t.parts).toHaveLength(1);
    expect(t.parts[0].found).toBe(true);
    expect(t.parts[0].course).toBe(shortOf(all, id));
    expect(t.parts[0].text).toContain("10% per day");
  });

  it("the nightly scenario's exact two lines, on the fake D2L geology class, hand the answerer the kept question", async () => {
    const all = FAKE;
    expect(all.find((c) => c.id === GEOL_FAKE)!.name).toBe("Understanding the Earth LAB 105 (McRockface)");
    expect(all.find((c) => c.id === GEOL_FAKE)!.code).toBe("GEOL10113-105");
    resolvesTo("geology", all, GEOL_FAKE);
    await keep(all);
    const snap = oneOf(all, GEOL_FAKE);
    const t = await turn("p", NIGHTLY_FOLLOW_UP, snap, T0 + 20_000, { said: NIGHTLY_FOLLOW_UP, all });
    expect(t.ask).toBe(`${Q} (Understanding the Earth Lab)`);
    expect(t.parts[0].found).toBe(true);
    expect(t.parts[0].text).toContain(MARK);
  });
});

// ---------- C3: the nickname must resolve to THE picked class ----------
describe("C3: a nickname that names another class, or two classes, does not count", () => {
  const cases: [string, Course[], Course[], number, string][] = [
    // [follow-up, list the resolver sees, snapshot list, snapshot class id, why]
    ["psych", FAKE, FAKE, GEOL_FAKE, "psych is the psychology class, the snapshot has geology"],
    ["calc", FAKE, FAKE, ENGL_FAKE, "calc is calculus, the snapshot has english"],
    ["geology", PILOT, PILOT, STATS, "geology is the earth class, the snapshot has stats"],
    ["stats", PILOT, PILOT, OB, "stats is statistics, the snapshot has OB"],
    ["the geology lab", PILOT, PILOT, EARTH, "the geology LAB is the lab section, the snapshot has the lecture"],
    ["geology", PILOT, PILOT, EARTH_LAB, "geology picks the lecture section, the snapshot has the lab"],
    ["math", FAKE_MATHS, FAKE_MATHS, CALC_FAKE, "math names two classes (calculus and college algebra)"],
    ["its for math", FAKE_MATHS, FAKE_MATHS, CALC_FAKE, "math names two classes (calculus and college algebra)"],
  ];
  it.each(cases)("%j: not used (%#)", async (line, all, snapList, id) => {
    await keep(all);
    const snap = oneOf(snapList, id);
    const t = await turn("p", line, snap, T0 + 20_000, { said: line, all });
    expect(t).toMatchObject(await asOnMain(line, snap));
  });

  it("the resolver agrees with the fixtures above", () => {
    expect(resolveClass("psych", FAKE).course?.id).toBe(PSYC_FAKE);
    expect(resolveClass("calc", FAKE).course?.id).toBe(CALC_FAKE);
    expect(resolveClass("geology", PILOT).course?.id).toBe(EARTH);
    expect(resolveClass("the geology lab", PILOT).course?.id).toBe(EARTH_LAB);
    expect(resolveClass("stats", PILOT).course?.id).toBe(STATS);
    const m = resolveClass("math", FAKE_MATHS);
    expect({ course: m.course, ambiguous: !!m.ambiguous }).toEqual({ course: null, ambiguous: true });
  });
});

// ---------- P2 / C2: words Milo added never count ----------
describe("C2: words withRecentClass appended never count as class words", () => {
  const SAID = ["the lab", "the syllabus", "it", "that one", "ok", "thanks", "yeah", "its in the course content", "the class"];
  const RECENT: [string, Course[], number][] = [
    ["Statistical Analysis", PILOT, STATS],
    ["Understanding the Earth Lab", FAKE, GEOL_FAKE],
  ];
  const cases = RECENT.flatMap(([, all, id]) => SAID.map((said) => [said, all, id] as [string, Course[], number]));
  it("has enough cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(12);
  });
  it.each(cases)("%j (recent class appended): not used, handled as main", async (said, all, id) => {
    const short = shortOf(all, id);
    const asked = `${said} (${short})`; // what withRecentClass hands on
    await keep(all);
    const snap = oneOf(all, id);
    const t = await turn("p", asked, snap, T0 + 20_000, { said, all });
    expect(t).toMatchObject(await asOnMain(asked, snap));
    expect(t.ask).toBe(asked);
  });

  it("the words the student said still count when withRecentClass appended something too", async () => {
    // "its for stats" does not lean on the recent class, but a line that does and also names the class is judged on what was said
    const all = PILOT;
    await keep(all);
    const snap = oneOf(all, STATS);
    const asked = "stats (Statistical Analysis)";
    const t = await turn("p", asked, snap, T0 + 20_000, { said: "stats", all });
    expect(t.ask).toBe(`${Q} (Statistical Analysis)`);
  });
});

// ---------- an action or a question is never swallowed ----------
// [line, list, id of the one class the snapshot holds]
const MUST_NOT: [string, Course[], number][] = [
  ["open my geology grades", FAKE, GEOL_FAKE],
  ["was my geology lab graded", FAKE, GEOL_FAKE],
  ["help me study for psych", FAKE, PSYC_FAKE],
  ["calc homework", FAKE, CALC_FAKE],
  ["submit my geology lab", FAKE, GEOL_FAKE],
  ["drop calc", FAKE, CALC_FAKE],
  ["email my psych professor", FAKE, PSYC_FAKE],
  ["geology quiz 3", FAKE, GEOL_FAKE],
  ["post it to english", FAKE, ENGL_FAKE],
  ["OB journal due", FAKE, OB_FAKE],
  ["stats quiz 3", PILOT, STATS],
  ["email my stats professor", PILOT, STATS],
  ["open stats", PILOT, STATS],
  ["stats grades", PILOT, STATS],
  ["what is my grade in OB", PILOT, OB],
  ["crim paper", PILOT, CRIM],
  ["english essay 2", PILOT, WRIT],
  ["did i turn in the stats homework", PILOT, STATS],
  ["geology and stats", PILOT, EARTH],
  ["what does the stats syllabus say about attendance", PILOT, STATS],
  ["never mind, open my geology grades", PILOT, EARTH],
  ["write my geology discussion post", PILOT, EARTH],
  ["i need a B on the geology final", PILOT, EARTH],
  ["geology lab report due when", PILOT, EARTH_LAB],
  ["", PILOT, STATS],
  ["!!!", PILOT, STATS],
];
describe("a different request that happens to name the class is handled exactly as main", () => {
  it("has enough cases", () => {
    expect(MUST_NOT.length).toBeGreaterThanOrEqual(20);
  });
  it.each(MUST_NOT)("%j: not used", async (line, all, id) => {
    await keep(all);
    const snap = oneOf(all, id);
    const t = await turn("p", line, snap, T0 + 20_000, { said: line, all });
    expect(t).toMatchObject(await asOnMain(line, snap));
  });
});

// ---------- C4: the kept question is the raw words ----------
describe("C4: the kept question is what the student said", () => {
  it("a question kept from a turn withRecentClass had decorated is stored raw, so the answerer never sees '(Recent Class)' from turn 1", async () => {
    const all = FAKE;
    const decorated = `${Q} (Writing as Inquiry)`; // asked (with a recent class appended), while said is the raw line
    await keep(all, decorated, Q);
    // a follow-up that is literal in the class's own name, so only the stored question can fail here
    const snap = oneOf(all, GEOL_FAKE);
    const t = await turn("p", "understanding the earth", snap, T0 + 20_000, { said: "understanding the earth", all });
    expect(t.ask).toBe(`${Q} (Understanding the Earth Lab)`);
    expect(t.ask).not.toContain("Writing as Inquiry");
    expect(t.parts[0].found).toBe(true);
  });
});

// ---------- the old road: with no raw argument, exactly round 2 ----------
describe("with no raw argument the gate is round 2's (literal words only)", () => {
  it("a literal follow-up still works, a nickname still does not", async () => {
    const all = FAKE;
    const snap = oneOf(all, GEOL_FAKE);
    await turn("p", Q, snapOf(all, true), T0);
    const a = await turn("p", "understanding the earth", snap, T0 + 20_000);
    expect(a.ask).toBe(`${Q} (Understanding the Earth Lab)`);
    await turn("p", Q, snapOf(all, true), T0 + 30_000);
    const b = await turn("p", "geology", snap, T0 + 40_000);
    expect(b).toEqual(await asOnMain("geology", snap));
  });
});
