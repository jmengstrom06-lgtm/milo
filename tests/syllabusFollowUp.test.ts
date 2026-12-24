import { beforeEach, describe, expect, it, vi } from "vitest";

// Nightly student suite, scenario "syllabus-late-policy" (Dec 17 and Dec 20). The student asks "read the syllabus
// and tell me the late policy" with no class picked; Milo asks "which class?"; the student answers "its for
// geology, the syllabus is in the course content", and that answer is not a question, so the syllabus was never
// read and the late policy never came. The rule pinned here: a syllabus question with no single class is kept as
// "pending" (memory only) and the NEXT classes ask uses it once, within 2 minutes, when it is not a question and
// exactly one class is picked. It is dropped by the next classes ask whatever that is.
//
// THE SEAM the handler "milo:classes-ask" must call in place of the bare `syllabusFor(portal, asked, snap)`:
//   src/main/classData.ts:
//   export async function syllabusForAsk(portal: string, ask: string, snap: Snapshot, now: number): Promise<SyllabusPart[]>
// It returns what syllabusFor returns (the syllabus part for the one class), and keeps one module-level slot with
// the pending question and the time it was kept. These tests reset it by re-importing the module (vi.resetModules).

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({}) }, BrowserWindow: class {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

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
const TWO = snapOf([GEOL, BIO]);

const PENDING_Q = "read the syllabus and tell me the late policy";
const FOLLOW_UP = "its for geology, the syllabus is in the course content";
const T0 = 1_000_000_000_000;

type Part = { course: string; found: boolean; text?: string; title?: string };
type Mod = { syllabusForAsk?: (portal: string, ask: string, snap: unknown, now: number) => Promise<Part[]>; syllabusFor: (portal: string, ask: string, snap: unknown) => Promise<Part[]> };
let mod: Mod;
let ask: NonNullable<Mod["syllabusForAsk"]>;

beforeEach(async () => {
  kept.byCourse = { [GEOL.id]: { title: "GEOL 10113 Lab Syllabus", text: GEOL_TEXT, from: "d2l" } };
  vi.resetModules();
  mod = (await import("../src/main/classData")) as unknown as Mod;
  // a missing seam must show as a failed assertion in each test, not a crash at collection
  ask = (...a) => {
    if (typeof mod.syllabusForAsk !== "function") throw new Error("classData.syllabusForAsk(portal, ask, snap, now) does not exist yet");
    return mod.syllabusForAsk(...a);
  };
});

describe("a class named after 'which class?' answers the syllabus question", () => {
  it("the seam exists in classData", () => {
    expect(typeof mod.syllabusForAsk).toBe("function");
  });

  it("main: 'read the syllabus ... late policy' then 'its for geology, ...' hands the answerer the geology late policy", async () => {
    expect(await ask("p", PENDING_Q, NONE, T0)).toEqual([]); // no single class: Milo asks which class
    const parts = await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000);
    expect(parts).toHaveLength(1);
    expect(parts[0].course).toBe("GEOL 10113");
    expect(parts[0].found).toBe(true);
    expect(parts[0].text).toContain("late lab reports lose 10% per day");
    // exactly as if the student had asked the pending question about that class
    expect(parts).toEqual(await mod.syllabusFor("p", PENDING_Q, ONE_GEOL));
  });

  it("when the class has no syllabus the part says not found, as today", async () => {
    kept.byCourse = {};
    await ask("p", PENDING_Q, NONE, T0);
    expect(await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual([{ course: "GEOL 10113", found: false }]);
  });

  it("rule 3: a new question as the follow-up gets no syllabus part from the pending question", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    expect(await ask("p", "what's my grade in geology", ONE_GEOL, T0 + 20_000)).toEqual([]);
  });

  it("rule 3: a follow-up after more than 2 minutes gets none", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    expect(await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 121_000)).toEqual([]);
  });

  it("rule 2: a follow-up just inside 2 minutes still gets it", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    const parts = await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 119_000);
    expect(parts[0]?.text).toContain("10% per day");
  });

  it("rule 3: a follow-up that picks no class gets none", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    expect(await ask("p", "its for my science class", NONE, T0 + 20_000)).toEqual([]);
  });

  it("rule 3: a follow-up that picks several classes gets none", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    expect(await ask("p", "its for geology and bio", TWO, T0 + 20_000)).toEqual([]);
  });

  it("rule 3: the pending question is used at most once (a third ask never gets it)", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    expect((await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000))[0]?.found).toBe(true);
    expect(await ask("p", "geology again, same thing", ONE_GEOL, T0 + 40_000)).toEqual([]);
  });

  it("rule 3: any ask drops it, even one that picks no class, so a later good follow-up gets none", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    await ask("p", "its for my science class", NONE, T0 + 20_000);
    expect(await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 40_000)).toEqual([]);
  });

  it("rule 3: a first ask that was not a syllabus question leaves nothing pending", async () => {
    await ask("p", "what's due tomorrow", NONE, T0);
    expect(await ask("p", FOLLOW_UP, ONE_GEOL, T0 + 20_000)).toEqual([]);
  });

  it("rule 4: a syllabus question that names one class works as today, with its own question", async () => {
    const parts = await ask("p", "what's the late policy in geology", ONE_GEOL, T0);
    expect(parts).toEqual(await mod.syllabusFor("p", "what's the late policy in geology", ONE_GEOL));
    expect(parts[0]?.text).toContain("10% per day");
  });

  it("rule 4: a follow-up that is itself a syllabus question uses its own question, not the pending one", async () => {
    await ask("p", PENDING_Q, NONE, T0);
    const own = "what's the attendance policy in geology";
    expect(await ask("p", own, ONE_GEOL, T0 + 20_000)).toEqual(await mod.syllabusFor("p", own, ONE_GEOL));
  });
});
