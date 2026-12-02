// The class resolver must never be confidently wrong. PR #108 review: everyday words that look like a department
// code ("final" -> FINA, "marked" -> MARK, "comments" -> COMM, "status" -> STAT), generic course-name words with a
// cue ("fix the introduction" -> Intro to Sociology), bare numbers ("problem 10524"), a stale draft beating the
// page, follow-up edits that switch class or rewrite a draft by accident, and questions about every class leaning
// on the last one. Each of these must come back with no class (or a "which class?"), never the wrong one.
import { describe, expect, it } from "vitest";
import { classMemory, draftHolder, followsUpDraft, leansOnContext, namesOtherClassIn, resolveClass, type ClassLike } from "../src/main/classResolve";
import { chooseTopic } from "../src/main/discussions";

const C = (id: number, name: string, code: string): ClassLike & { short: string } => ({ id, name, short: name, code, subject: code.replace(/\d+.*$/, "") });

/** Business-school student: departments whose codes are everyday words. Two psych classes. */
const A = [
  C(1, "Writing as Inquiry", "ENGL10803"),
  C(2, "Calculus I", "MATH10524"),
  C(3, "General Psychology", "PSYC10213"),
  C(4, "Abnormal Psychology", "PSYC30113"),
  C(5, "Organizational Behavior", "MANA30653"),
  C(6, "Business Finance", "FINA30153"),
  C(7, "Principles of Marketing", "MARK30023"),
  C(8, "Communication Studies", "COMM10003"),
  C(9, "Art History", "ARTH10003"),
];
/** Liberal-arts student: more everyday-word codes, a class with its lab twice. */
const B = [
  C(11, "Intro to Statistics", "STAT20203"),
  C(12, "Theology", "THEO10003"),
  C(13, "Religion in America", "RELI10003"),
  C(14, "Principles of Sociology", "SOCI10213"),
  C(15, "Intro to Computer Science", "COSC10403"),
  C(16, "Business Law", "BUSN20003"),
  C(17, "Art History", "ARTH10003"),
  C(18, "Physical Geology", "GEOL10113"),
  C(19, "Physical Geology Lab", "GEOL10111"),
  C(20, "General Chemistry", "CHEM10113"),
  C(21, "General Chemistry Lab", "CHEM10121"),
];
/** Course names made of generic words. */
const G = [C(31, "Introduction to Sociology", "SOCI10213"), C(32, "Statistical Analysis", "STAT20203"), C(33, "World Literature", "ENGL20003"), C(34, "Principles of Biology", "BIOL10003"), C(35, "Life Sciences", "BIOL10103")];
/** The fake D2L's five. */
const S = [C(118201, "Understanding the Earth Lab", "GEOL10113"), C(118202, "Writing as Inquiry", "ENGL10803"), C(118203, "Calculus I", "MATH10524"), C(118204, "General Psychology", "PSYC10213"), C(118205, "Organizational Behavior", "MANA30653")];

const none = (cs: ClassLike[]) => (s: string) => expect(resolveClass(s, cs).course?.short ?? null).toBeNull();

describe("everyday words are not department codes (A)", () => {
  it.each([
    "what do I need on the final",
    "I finished the final exam",
    "I marked it done",
    "how do I mark this",
    "that was a mark of respect",
    "the market is down",
    "comments on my essay",
    "comment on my post",
    "my commute is long",
    "community service",
    "my common app essay",
    "history paper",
    "art is fun",
    "reading on behavior",
    "the general idea",
    "what is the general rule",
  ])("%s", none(A));
});

describe("everyday words are not department codes (B)", () => {
  it.each([
    "what's my state",
    "the status of my hw",
    "update me on status",
    "I have a statement due",
    "the theory behind it",
    "is it reliable",
    "read the relief",
    "the arthur reading",
    "the article",
    "computer broke",
    "I need to do business",
    "a bus ride",
    "a busy day",
    "that is a social thing",
    "my physical health",
    "come see me",
    "the span of time",
    "the lab",
  ])("%s", none(B));
});

describe("generic course-name words never name a class from a cue alone (G)", () => {
  it.each(["fix the introduction", "the analysis section", "in my life", "the world is big", "my introduction paragraph", "the principles of my argument", "write an introduction", "the life of Pi", "for the world", "my analysis", "the general idea"])("%s", none(G));
});

describe("numbers that aren't a course number", () => {
  it.each(["problem 10524", "problem 10524 is hard", "page 10524", "I got 30653 steps today", "question 10803 on the sheet"])("%s", none(S));
  it.each([
    ["10524", 118203],
    ["is anything due in 10524", 118203],
    ["math 10524", 118203],
    ["engl 10803 essay", 118202],
  ])("still a course number: %s", (s, id) => expect(resolveClass(s, S).course?.id).toBe(id));
});

describe("two classes in one department: ask, naming both", () => {
  it.each(["psych", "my psych quiz", "psychology", "psyc"])("%s", (s) => {
    const r = resolveClass(s, A);
    expect(r.course).toBeNull();
    expect(r.options.map((o) => o.id).sort()).toEqual([3, 4]);
    expect(r.ask).toMatch(/General Psychology/);
    expect(r.ask).toMatch(/Abnormal Psychology/);
  });
  it.each([
    ["abnormal", 4],
    ["the abnormal psych exam", 4],
    ["general psych", 3],
    ["psyc 30113", 4],
  ])("one of them named: %s", (s, id) => expect(resolveClass(s, A).course?.id).toBe(id));
});

describe("\"the lab\" with two labs: ask, naming the labs", () => {
  it("the lab", () => {
    const r = resolveClass("the lab", B);
    expect(r.course).toBeNull();
    expect(r.options.slice(0, 2).map((o) => o.id).sort()).toEqual([19, 21]);
  });
});

describe("real names in these lists still work", () => {
  it.each([
    ["marketing", 7, A],
    ["my marketing quiz", 7, A],
    ["finance homework", 6, A],
    ["comm class", 8, A],
    ["art history paper", 9, A],
    ["org behavior", 5, A],
    ["stats", 11, B],
    ["theology reading", 12, B],
    ["religion class", 13, B],
    ["sociology", 14, B],
    ["computer science", 15, B],
    ["cs homework", 15, B],
    ["business law", 16, B],
    ["geology", 18, B],
    ["geo lab", 19, B],
    ["chem", 20, B],
    ["chem lab", 21, B],
    ["intro to sociology", 31, G],
    ["world lit", 33, G],
    ["world literature", 33, G],
    ["life sciences", 35, G],
    ["calculús", 118203, S],
    ["ＣＡＬＣ", 118203, S],
  ] as [string, number, ClassLike[]][])("%s", (s, id, cs) => expect(resolveClass(s, cs).course?.id).toBe(id));
});

describe("a follow-up on an open draft never switches class by accident", () => {
  const draft = 118204; // a General Psychology draft is open
  it.each([
    "make the writing sound more like me",
    "make my writing less formal",
    "the writing is too stiff",
    "tone down the writing",
    "shorten the general part",
    "the behavior part is too long",
    "cut the earth example",
    "add the math example",
    "add a calc example",
    "make it sound like my english teacher would like it",
    "less formal, like how i talk in math class",
    "fix the grammar and finish the last part",
  ])("stays: %s", (s) => expect(namesOtherClassIn(s, S, draft)).toBe(false));
  it.each(["write this one for organizational behavior instead", "make it for engl 10803", "do it for writing as inquiry instead"])("switches: %s", (s) => expect(namesOtherClassIn(s, S, draft)).toBe(true));
});

describe("draft edits: only things that act on the draft", () => {
  it.each([
    "add a reminder",
    "more",
    "less",
    "again",
    "continue",
    "remind me to add milk",
    "what's more",
    "tell me more about mitosis",
    "fix my wifi",
    "add the quiz to my calendar",
    "finish my calc homework",
    "complete my profile",
    "change my voice",
    "add a conclusion to my essay",
    "fix the intro of my paper",
    "do the week 14 discussion, more detail",
    "make it shorter and post it",
    "finish and submit",
  ])("not an edit: %s", (s) => expect(followsUpDraft(s)).toBe(false));
  it.each([
    "make it shorter",
    "shorter",
    "less formal",
    "make the writing sound more like me",
    "the behavior part is too long",
    "add the math example",
    "tone down the writing",
    "finish the last part",
    "fix the grammar and finish the last part",
    "add the replies to alex and jordan",
    "fill in the brackets",
    // PR #108 student-eval (head 1aac2c8), turn 2: details for the open draft
    "ok but wait the brackets are everywhere. can u just write it out like i actually picked a source? my source is a article about microplastics in drinking water, by a researcher at a university. not sure the exact title yet",
    "write it again but less formal",
    "my source is a blog by a nurse",
  ])("edit: %s", (s) => expect(followsUpDraft(s)).toBe(true));
});

describe("questions about every class don't lean on the last one", () => {
  it.each(["how am I doing", "any quizzes?", "what's missing", "how are my grades", "do I have any quizzes", "am I missing anything", "did I turn in everything", "anything due", "how's my week looking"])("not: %s", (s) => expect(leansOnContext(s)).toBe(false));
  it.each(["when is it due", "whats my grade", "and the quiz?", "how many points is it worth", "did i turn it in", "when is the exam"])("leans: %s", (s) => expect(leansOnContext(s)).toBe(true));
});

describe("an open draft: expires, clears, and only a real follow-up uses it", () => {
  it("expires after 20 minutes and clears on demand", () => {
    const d = draftHolder();
    d.set({ courseId: 118202, topicId: 9212, topicName: "Week 13: Source Credibility" }, 0);
    expect(d.get(19 * 60e3)?.topicId).toBe(9212);
    expect(d.get(21 * 60e3)).toBeNull();
    d.set({ courseId: 118202, topicId: 9212, topicName: "Week 13: Source Credibility" }, 0);
    d.clear();
    expect(d.get(1)).toBeNull();
  });
  it("a fresh ask goes by the page, not an old draft", () => {
    const d = draftHolder();
    d.set({ courseId: 118202, topicId: 9212, topicName: "Week 13: Source Credibility" }, 0);
    const r = resolveClass("do my discussion post", S, { ctx: d.context(false, 1000, { pageCourseId: 118203 }) });
    expect(r.course?.id).toBe(118203);
    const f = resolveClass("finish the last part", S, { ctx: d.context(true, 1000, { pageCourseId: 118203 }) });
    expect(f.course?.id).toBe(118202);
  });
  it("after posting Week 13, the next ask goes to Week 14, not 'already done'", () => {
    const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString();
    const t = (topicId: number, name: string, due: number) => ({ forumId: 1, topicId, name, forum: "W", prompt: "", due: day(due), end: null, locked: false }) as any;
    const topics = [t(9212, "Week 13: Source Credibility", 2), t(9213, "Week 14: Peer Review", 9)];
    const d = draftHolder();
    const mem = classMemory();
    d.set({ courseId: 118202, topicId: 9212, topicName: "Week 13: Source Credibility" }, 0);
    mem.note(118202, "Week 13: Source Credibility", 0);
    // posted: the draft closes and the class stays, without the finished topic
    d.clear();
    mem.note(118202, null, 1);
    const r = resolveClass("do my discussion post", S, { ctx: d.context(false, 2, { ...mem.context(2) }) });
    expect(r.course?.id).toBe(118202);
    const named = r.how === "named" || r.how === "code" || r.how === "item" ? r.item?.title : null;
    expect(chooseTopic(topics, new Set([9212]), "do my discussion post", { named, draft: d.get(2)?.topicId ?? null })?.name).toBe("Week 14: Peer Review");
  });
  it("class memory clears (sign-out, another student on the Mac)", () => {
    const m = classMemory();
    m.note(118202, "x", 0);
    m.forget();
    expect(m.context(1)).toEqual({});
  });
});

describe("big or odd input stays fast and sane", () => {
  it("200k characters in well under a second", () => {
    const t0 = Date.now();
    resolveClass(("organizationl behaviour understandng stastical ").repeat(4000), A);
    resolveClass("a ".repeat(100000) + "calculus", A);
    expect(Date.now() - t0).toBeLessThan(300);
  });
  it("only the start of a long message counts", () => expect(resolveClass("a ".repeat(400) + "calculus", S).course).toBeNull());
});
