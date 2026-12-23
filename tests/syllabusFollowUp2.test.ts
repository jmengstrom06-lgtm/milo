import { beforeEach, describe, expect, it, vi } from "vitest";

// Round 2 of the syllabus follow-up fix (scenario "syllabus-late-policy"). Round 1 kept the question but fired it on
// ANY next ask that names one class (dropping the action the student asked for, since answerClasses forces
// action none beside a syllabus part), missed question words the app knows, and handed the answerer the follow-up
// words as the question. The round 2 rule pinned here (the gate errs on the safe side: when unsure, behave as main):
//  R1 a syllabus question with no single class is kept (with the portal and the time).
//  R2 the next ask uses it ONLY when: same portal; 0 <= now - keptAt < 2 minutes; exactly one class picked; and the
//     follow-up ONLY NAMES THE CLASS: lower-cased, punctuation dropped, curly apostrophes straightened, every word of
//     the picked class's own name or code removed (at least one removed), and every remaining word in a closed list.
//  R3 when used, the question handed to the answerer is `<kept question> (<course.short>)`, with the syllabus part.
//  R4 used at most once; every classes ask clears it first; forgetClasses() and forgetClassContext() clear it.
//  R5 everything else exactly as main: the same parts as syllabusFor, and the ask handed over unchanged.
//
// THE SEAM: src/main/classData.ts
//   export async function syllabusTurn(portal, ask, snap, now): Promise<{ ask: string; parts: SyllabusPart[] }>
// and syllabusForAsk(...) stays, returning (await syllabusTurn(...)).parts.

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({}) }, BrowserWindow: class {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/brain", () => ({ callTool: async () => ({ ok: false, text: "no AI in tests" }), persona: () => "" }));
vi.mock("../src/main/gateway", () => ({ models: { smart: () => "test-model" } }));

const GEOL = { id: 101, name: "Physical Geology Lab", short: "GEOL 10113", code: "GEOL-10113", subject: "GEOL" };
const BIO = { id: 202, name: "Intro Biology", short: "BIOL 10003", code: "BIOL-10003", subject: "BIOL" };
const filler = (n: number) => Array.from({ length: n }, (_, i) => `Week ${i + 1}: reading, lab ${i + 1} on rocks and minerals, quiz ${i + 1}. Bring your field notebook and safety goggles.`).join("\n");
const GEOL_TEXT = `GEOL 10113 Lab Syllabus\n${filler(60)}\nLate policy: late lab reports lose 10% per day, and are not accepted after 5 days.\n${filler(60)}\nAttendance policy: you may miss two labs without penalty.`;

const kept = vi.hoisted(() => ({ byCourse: {} as Record<number, { title: string; text: string; from: "d2l" }> }));
vi.mock("../src/main/syllabusStore", () => ({
  loadSyllabus: (id: number) => kept.byCourse[id] ?? null,
  saveSyllabus: () => {},
}));
vi.mock("../src/main/syllabus", () => ({ syllabusSource: async () => null }));

type Course = typeof GEOL;
const snapOf = (classes: Course[], all = false) => ({ at: 0, all, classes: classes.map((course) => ({ course, current: null, categories: [], grades: [], quizzes: [], discussions: [], assignments: [], unread: [] })) });
const NONE = snapOf([GEOL, BIO], true);
const ONE_GEOL = snapOf([GEOL]);
const ONE_BIO = snapOf([BIO]);
const TWO = snapOf([GEOL, BIO]);

const PENDING_Q = "read the syllabus and tell me the late policy";
const KEPT_AS_ASKED = "read the syllabus and tell me the late policy (GEOL 10113)";
const FOLLOW_UP = "its for geology, the syllabus is in the course content";
const T0 = 1_000_000_000_000;

type Part = { course: string; found: boolean; text?: string; title?: string };
type Turn = { ask: string; parts: Part[] };
type Mod = {
  syllabusTurn?: (portal: string, ask: string, snap: unknown, now: number) => Promise<Turn>;
  syllabusFor: (portal: string, ask: string, snap: unknown) => Promise<Part[]>;
  forgetClasses: () => void;
};
let mod: Mod;
let pick: { forgetClassContext: () => void };
let content: { answerContent: (ask: string, snap: unknown, now: number, syllabi: Part[]) => string | unknown[] };
let turn: NonNullable<Mod["syllabusTurn"]>;

beforeEach(async () => {
  kept.byCourse = { [GEOL.id]: { title: "GEOL 10113 Lab Syllabus", text: GEOL_TEXT, from: "d2l" } };
  vi.resetModules();
  mod = (await import("../src/main/classData")) as unknown as Mod;
  pick = (await import("../src/main/classPick")) as unknown as typeof pick;
  content = (await import("../src/main/classesAsk")) as unknown as typeof content;
  // a missing seam must show as a failed assertion in each test, not a crash at collection
  turn = (...a) => {
    if (typeof mod.syllabusTurn !== "function") throw new Error("classData.syllabusTurn(portal, ask, snap, now) does not exist yet");
    return mod.syllabusTurn(...a);
  };
});

/** Keep the syllabus question (no class picked), as the first turn of every case. */
const keep = async (portal = "p", at = T0) => {
  const t = await turn(portal, PENDING_Q, NONE, at);
  expect(t).toEqual({ ask: PENDING_Q, parts: [] });
};
/** What main gives for this line: the line itself, and syllabusFor's parts. */
const asOnMain = async (portal: string, line: string, snap: ReturnType<typeof snapOf>) => ({ ask: line, parts: await mod.syllabusFor(portal, line, snap) });

describe("the seam", () => {
  it("syllabusTurn exists in classData", () => {
    expect(typeof mod.syllabusTurn).toBe("function");
  });
});

describe("the main exchange, through the seam and into what the answerer reads", () => {
  it("turn 2 hands the answerer the KEPT question about the class, with the 10% rule", async () => {
    await keep();
    const t = await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000);
    expect(t.ask).toBe(KEPT_AS_ASKED);
    expect(t.parts).toHaveLength(1);
    expect(t.parts[0].course).toBe("GEOL 10113");
    expect(t.parts[0].found).toBe(true);
    expect(t.parts[0].text).toContain("late lab reports lose 10% per day");
    expect(t.parts).toEqual(await mod.syllabusFor("p", PENDING_Q, ONE_GEOL));
  });

  it("B3: answerContent shows the kept question as the question and the 10% rule in the syllabus data, not the follow-up words", async () => {
    await keep();
    const t = await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000);
    const c = content.answerContent(t.ask, ONE_GEOL, T0 + 20_000, t.parts);
    const text = typeof c === "string" ? c : String((c as { type: string; text?: string }[]).find((x) => x.type === "text")?.text);
    expect(text).toContain(`The student asked: "${KEPT_AS_ASKED}"`);
    expect(text).toContain("late policy");
    expect(text).toMatch(/<syllabus_data>[\s\S]*late lab reports lose 10% per day[\s\S]*<\/syllabus_data>/);
    expect(text).not.toContain(`The student asked: "${FOLLOW_UP}`);
    expect(text).not.toContain("its for geology");
  });

  it("when the class has no syllabus the part says not found, and the question is still the kept one", async () => {
    kept.byCourse = {};
    await keep();
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual({ ask: KEPT_AS_ASKED, parts: [{ course: "GEOL 10113", found: false }] });
  });

  it("the question is tagged with the class that was picked, whichever it is", async () => {
    await keep();
    const t = await turn("p", "its for bio", { ...ONE_BIO }, T0 + 20_000);
    // "bio" is not a word of Intro Biology / BIOL 10003, so it is not a class-only follow-up: main behaviour
    expect(t).toMatchObject(await asOnMain("p", "its for bio", ONE_BIO));
    await keep("p", T0 + 30_000);
    const u = await turn("p", "its for biology", ONE_BIO, T0 + 50_000);
    expect(u.ask).toBe("read the syllabus and tell me the late policy (BIOL 10003)");
  });
});

// lines that name one class and nothing else
const CLASS_ONLY = [
  "geology",
  "Geology",
  "Geology!",
  "its for geology",
  "it's for geology",
  "it\u2019s for geology",
  "geol 10113",
  "10113",
  "the geology one",
  "for my geology class",
  "physical geology",
  "geology lab",
  "its for geology, the syllabus is in the course content",
  "ok geology",
  "okay, geology",
  "yeah geology",
  "geology please",
  "geology, thanks",
  "I mean geology",
  "i meant geology",
  "um geology",
  "the syllabus for geology",
  "its in the geology course content",
];

// B1: the next ask is a different request that happens to name one class; B2: a question word the app knows
const B1_LINES: [string, ReturnType<typeof snapOf>][] = [
  ["never mind, open my geology grades", ONE_GEOL],
  ["help me study for the bio quiz", ONE_BIO],
  ["show me my bio grades", ONE_BIO],
  ["i need a B on the geology final", ONE_GEOL],
  ["write my geology discussion post", ONE_GEOL],
];
const B2_LINES: [string, ReturnType<typeof snapOf>][] = [
  ["was my geology lab graded", ONE_GEOL],
  ["any new grades in my geology class", ONE_GEOL],
  ["have i turned in my geology lab, show me the assignments", ONE_GEOL],
  ["has my bio professor posted my exam grade, open the grades page", ONE_BIO],
];
const OTHER_LINES: [string, ReturnType<typeof snapOf>][] = [
  ["open geology", ONE_GEOL],
  ["geology grades", ONE_GEOL],
  ["geology quiz 3", ONE_GEOL],
  ["geology 2", ONE_GEOL],
  ["drop geology", ONE_GEOL],
  ["email my geology professor", ONE_GEOL],
  ["geology and biology", ONE_GEOL],
  ["submit my geology lab", ONE_GEOL],
  ["post it to geology", ONE_GEOL],
  ["study geology", ONE_GEOL],
  ["what is due in geology", ONE_GEOL],
  ["never mind geology", ONE_GEOL],
  ["geology the final exam", ONE_GEOL],
  ["", ONE_GEOL],
  ["   ", ONE_GEOL],
  ["!!!", ONE_GEOL],
];
const MUST_NOT = [...B1_LINES, ...B2_LINES, ...OTHER_LINES];

describe("only a line that names the class and nothing else answers 'which class?'", () => {
  it("has enough cases", () => {
    expect(CLASS_ONLY.length).toBeGreaterThanOrEqual(15);
    expect(MUST_NOT.length).toBeGreaterThanOrEqual(25);
  });

  it.each(CLASS_ONLY)("class-only follow-up %j uses the kept question", async (line) => {
    await keep();
    const t = await turn("p", line, ONE_GEOL, T0 + 20_000);
    expect(t.ask).toBe(KEPT_AS_ASKED);
    expect(t.parts).toHaveLength(1);
    expect(t.parts[0].text).toContain("10% per day");
    expect(t.parts).toEqual(await mod.syllabusFor("p", PENDING_Q, ONE_GEOL));
  });

  it.each(MUST_NOT)("%j after a kept question is handled exactly as on main", async (line, snap) => {
    await keep();
    const t = await turn("p", line, snap, T0 + 20_000);
    expect(t.ask).toBe(line);
    expect(t.parts).toEqual([]);
    expect(t).toMatchObject(await asOnMain("p", line, snap));
  });

  it.each(B1_LINES)("B1: %j keeps its own action (no syllabus part, so the answerer may act)", async (line, snap) => {
    await keep();
    const t = await turn("p", line, snap, T0 + 20_000);
    expect(t.parts).toEqual([]);
    expect(t.ask).toBe(line);
  });

  it.each(B2_LINES)("B2: %j is a question form, never a class-only follow-up", async (line, snap) => {
    await keep();
    const t = await turn("p", line, snap, T0 + 20_000);
    expect(t.parts).toEqual([]);
    expect(t.ask).toBe(line);
  });

  it("a syllabus question of its own is handled as on main, never swapped for the kept one", async () => {
    await keep();
    const own = "what's the attendance policy in geology";
    expect(await turn("p", own, ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("p", own, ONE_GEOL));
  });

  it("two classes picked or none picked: main", async () => {
    await keep();
    expect(await turn("p", "its for geology and bio", TWO, T0 + 20_000)).toEqual({ ask: "its for geology and bio", parts: [] });
    await keep("p", T0 + 30_000);
    expect(await turn("p", "geology", NONE, T0 + 40_000)).toEqual({ ask: "geology", parts: [] });
  });
});

describe("portal, time", () => {
  it("kept on one portal, asked on another: main", async () => {
    await keep("portalA");
    expect(await turn("portalB", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("portalB", FOLLOW_UP, ONE_GEOL));
  });

  it("the same portal still works", async () => {
    await keep("portalA");
    expect((await turn("portalA", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).ask).toBe(KEPT_AS_ASKED);
  });

  it("a clock set back (now earlier than when it was kept): main", async () => {
    await keep("p", T0);
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 - 5_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });

  it("the same instant counts (0 <= now - keptAt)", async () => {
    await keep("p", T0);
    expect((await turn("p", FOLLOW_UP, ONE_GEOL, T0)).ask).toBe(KEPT_AS_ASKED);
  });

  it("just inside 2 minutes works, exactly 2 minutes and after do not", async () => {
    await keep("p", T0);
    expect((await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 119_999)).ask).toBe(KEPT_AS_ASKED);
    await keep("p", T0);
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 120_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
    await keep("p", T0);
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 300_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });
});

describe("sign-out and another student on this Mac", () => {
  it("forgetClasses() clears the kept question", async () => {
    await keep();
    mod.forgetClasses();
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });

  it("forgetClassContext() clears the kept question", async () => {
    await keep();
    pick.forgetClassContext();
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });
});

describe("used once, and cleared by any ask", () => {
  it("the kept question is used at most once", async () => {
    await keep();
    expect((await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).ask).toBe(KEPT_AS_ASKED);
    expect(await turn("p", "geology", ONE_GEOL, T0 + 40_000)).toEqual(await asOnMain("p", "geology", ONE_GEOL));
  });

  it("any ask in between clears it, even one that picks no class", async () => {
    await keep();
    await turn("p", "its for my science class", NONE, T0 + 20_000);
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 40_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });

  it("an ask in between that is a refused (not class-only) follow-up clears it too", async () => {
    await keep();
    await turn("p", "open my geology grades", ONE_GEOL, T0 + 20_000);
    expect(await turn("p", "geology", ONE_GEOL, T0 + 40_000)).toEqual(await asOnMain("p", "geology", ONE_GEOL));
  });

  it("an empty ask in between clears it", async () => {
    await keep();
    await turn("p", "", ONE_GEOL, T0 + 20_000);
    expect(await turn("p", "geology", ONE_GEOL, T0 + 40_000)).toEqual(await asOnMain("p", "geology", ONE_GEOL));
  });

  it("a first ask that was not a syllabus question keeps nothing", async () => {
    await turn("p", "what's due tomorrow", NONE, T0);
    expect(await turn("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("p", FOLLOW_UP, ONE_GEOL));
  });

  it("a syllabus question that names one class is not kept", async () => {
    await turn("p", "what's the late policy in geology", ONE_GEOL, T0);
    expect(await turn("p", "geology", ONE_GEOL, T0 + 20_000)).toEqual(await asOnMain("p", "geology", ONE_GEOL));
  });

  it("a second kept question replaces the first", async () => {
    await keep("p", T0);
    await turn("p", "what does the syllabus say about attendance", NONE, T0 + 10_000);
    const t = await turn("p", "geology", ONE_GEOL, T0 + 20_000);
    expect(t.ask).toBe("what does the syllabus say about attendance (GEOL 10113)");
  });
});

describe("syllabusForAsk keeps working as round 1 left it", () => {
  it("returns the parts of syllabusTurn", async () => {
    const m = mod as unknown as { syllabusForAsk: (p: string, a: string, s: unknown, n: number) => Promise<Part[]> };
    await m.syllabusForAsk("p", PENDING_Q, NONE, T0);
    const parts = await m.syllabusForAsk("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000);
    expect(parts[0]?.text).toContain("10% per day");
  });
});
