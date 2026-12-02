// One resolver for "which class / which assignment" (src/main/classResolve.ts), checked against the fake D2L's
// five classes (evals/fakeD2L/seed.ts) the way students really say them: names inside sentences, codes,
// nicknames, typos, voice-to-text mishearings, assignment names that imply the class, follow-ups that lean on
// what's already open, real two-way choices (must ask, with the top names), and things that name no class.
import { describe, expect, it } from "vitest";
import { classMemory, followsUpDraft, resolveClass, type ClassContext, type ItemLike } from "../src/main/classResolve";
import { shortName } from "../src/main/d2l";
import { currentCourses, defaultSeed, resolveWhen } from "../evals/fakeD2L/seed";

const now = new Date();
const seed = currentCourses(defaultSeed);
const courses = seed.map((c) => ({ id: c.ou, name: c.name, code: c.code, short: shortName(c.name, c.code), subject: (c.code.match(/\b([A-Z]{3,5})\d{4,5}\b/) ?? [])[1] ?? "" }));
const iso = (w: Parameters<typeof resolveWhen>[0] | null | undefined) => (w ? resolveWhen(w, now).toISOString() : null);
const items: ItemLike[] = seed.flatMap((c) => [
  ...c.assignments.filter((a) => !a.hidden).map((a) => ({ title: a.name, courseId: c.ou, kind: "assignment", due: iso(a.due) })),
  ...c.quizzes.filter((q) => q.active !== false).map((q) => ({ title: q.name, courseId: c.ou, kind: "quiz", due: iso(q.due) })),
  ...c.forums.filter((f) => !f.hidden).flatMap((f) => f.topics.map((t) => ({ title: t.name, courseId: c.ou, kind: "discussion", due: iso(t.due ?? t.end) }))),
]);

const G = 118201; // Understanding the Earth Lab (GEOL 10113)
const E = 118202; // Writing as Inquiry (ENGL 10803)
const M = 118203; // Calculus I (MATH 10524)
const P = 118204; // General Psychology (PSYC 10213)
const O = 118205; // Organizational Behavior (MANA 30653)

type Case = { say: string; want: number | null; item?: RegExp; ctx?: ClassContext; why: string };
type AskCase = { say: string; among: number[]; ctx?: ClassContext; why: string };

const NAMED: Case[] = [
  // the class's name inside a real sentence
  { say: "its writing as inquiry, the week 13 one", want: E, item: /week 13/i, why: "the Dec 1 failure" },
  { say: "writing as inquiry. the week 13 source credibility one. can u just post it for me when its done lol", want: E, item: /source credibility/i, why: "the Dec 1 transcript, turn 3" },
  { say: "can u do my writing as inquiry discussion", want: E, why: "name in a request" },
  { say: "whats my grade in general psychology rn", want: P, why: "name in a question" },
  { say: "i need help with understanding the earth", want: G, why: "name with generic words" },
  { say: "open organizational behavior for me", want: O, why: "name in a command" },
  { say: "how am i doing in calculus", want: M, why: "one word of the name" },
  { say: "what's due in Calculus I this week", want: M, why: "full name with a numeral" },
  // course codes
  { say: "ENGL 10803", want: E, why: "code" },
  { say: "whats due for engl10803", want: E, why: "code with no space" },
  { say: "is anything due in 10524", want: M, why: "course number alone" },
  { say: "psyc 10213 grade", want: P, why: "code then a word" },
  { say: "mana 30653 case study", want: O, why: "code in a phrase" },
  { say: "the geol lab", want: G, why: "subject code" },
  // nicknames
  { say: "help me study for the calc quiz", want: M, why: "calc" },
  { say: "whats my grade in psych", want: P, why: "psych" },
  { say: "can u do my english discussion post", want: E, why: "english -> ENGL" },
  { say: "how am i doing in geo", want: G, why: "geo" },
  { say: "geology lab report", want: G, why: "geology" },
  { say: "OB journal", want: O, why: "initials" },
  { say: "org behavior reading", want: O, why: "shortened name" },
  { say: "management class", want: O, why: "the department" },
  { say: "the writing class", want: E, why: "generic word + class" },
  { say: "the english one", want: E, why: "the X one" },
  { say: "math homework", want: M, why: "math" },
  { say: "my psychology quiz", want: P, why: "psychology" },
  // typos
  { say: "whats my grade in pyschology", want: P, why: "swapped letters" },
  { say: "calculas homework", want: M, why: "misspelled" },
  { say: "geolgy lab", want: G, why: "missing letter" },
  { say: "writting as inquiry", want: E, why: "doubled letter" },
  { say: "organisational behaviour", want: O, why: "British spelling" },
  { say: "englsh discussion", want: E, why: "dropped letter" },
  // voice-to-text mishearings
  { say: "what's my grade in sike", want: P, why: "psych heard as sike" },
  { say: "help me with my psyche quiz", want: P, why: "psych heard as psyche" },
  { say: "writing as in query discussion post", want: E, why: "inquiry heard as in query" },
  { say: "o b journal entries", want: O, why: "OB spelled out" },
  { say: "whats due in one oh five two four", want: M, why: "course number read out" },
  { say: "jiology lab", want: G, why: "geology heard as jiology" },
  // an assignment, quiz or discussion that says which class it is
  { say: "the week 13 one", want: E, item: /week 13/i, why: "discussion by week" },
  { say: "the rock cycle lab", want: G, item: /rock cycle/i, why: "lab by topic" },
  { say: "start the rock cycle report", want: G, item: /rock cycle/i, why: "report by topic" },
  { say: "chain rule quiz", want: M, item: /chain rule/i, why: "quiz by topic" },
  { say: "the related rates project", want: M, item: /related rates/i, why: "project by topic" },
  { say: "rhetorical analysis essay", want: E, item: /essay 2/i, why: "essay by topic" },
  { say: "annotated bibliography", want: E, item: /annotated/i, why: "assignment by name" },
  { say: "leadership styles discussion", want: O, item: /leadership/i, why: "discussion by name" },
  { say: "the fake widgets case", want: O, item: /case analysis 2/i, why: "case by name" },
  { say: "chapter 12 reflection", want: P, item: /chapter 12 reflection/i, why: "chapter + kind" },
  { say: "igneous rocks report", want: G, item: /lab 5/i, why: "lab by topic" },
  { say: "lab 4", want: G, item: /lab 4/i, why: "lab by number" },
  { say: "quiz nine", want: M, item: /quiz 9/i, why: "number said as a word" },
  { say: "week thirteen discussion", want: E, item: /week 13/i, why: "number said as a word" },
  { say: "the memory in everyday life post", want: P, item: /module 6/i, why: "discussion by name" },
];

const FOLLOW: Case[] = [
  { say: "wait the draft is cut off at the end. can u finish the last part and add the replies to alex and jordan", ctx: { draftCourseId: E, draftItem: "Week 13: Source Credibility" }, want: E, item: /week 13/i, why: "the Dec 1 transcript, turn 2" },
  { say: "make it shorter", ctx: { draftCourseId: E }, want: E, why: "voice edit on an open draft" },
  { say: "when is it due", ctx: { recentCourseId: M }, want: M, why: "the class just talked about" },
  { say: "and the quiz?", ctx: { recentCourseId: P }, want: P, why: "short follow-up" },
  { say: "wait no i meant english", ctx: { recentCourseId: M }, want: E, why: "a correction beats context" },
  { say: "do my discussion post", ctx: { pageCourseId: G }, want: G, why: "the class open in Chrome" },
  { say: "whats my grade", ctx: { recentCourseId: P }, want: P, why: "grade follow-up" },
  { say: "the week 12 one", ctx: { draftCourseId: E }, want: E, item: /week 12/i, why: "another topic, same class" },
  { say: "now do the psych one", ctx: { draftCourseId: E }, want: P, why: "a new class named while a draft is open" },
  { say: "finish it", ctx: { draftCourseId: E, pageCourseId: M }, want: E, why: "the open draft beats the page" },
];

const ASK: AskCase[] = [
  { say: "do my discussion post", among: [G, E, P, O], why: "four classes have discussions, nothing says which" },
  { say: "the reflection one", among: [E, P, G], why: "Reflection Journal 3 (English), Chapter 12 Reflection (psych), Field Trip Reflections (geology)" },
  { say: "psych or english", among: [P, E], why: "two classes named" },
  { say: "is it calc or psych that has the quiz", among: [M, P], why: "two classes named" },
  { say: "help me with my quiz", among: [G, E, M, P], why: "several classes have quizzes" },
];

const NOT: Case[] = [
  { say: "whats due this week", want: null, why: "all classes" },
  { say: "chemistry homework", want: null, why: "not one of their classes" },
  { say: "history essay", want: null, why: "not one of their classes" },
  { say: "biology quiz tomorrow", want: null, why: "not one of their classes" },
  { say: "i'm so tired", want: null, why: "chat" },
  { say: "can you help me with this", want: null, why: "nothing named" },
  { say: "what time is it", want: null, why: "chat" },
  { say: "I can't manage my time", want: null, why: "manage is not management" },
  { say: "i need to calculate the tip", want: null, why: "calculate is not calc" },
  { say: "I generally understand it", want: null, why: "generally is not General Psychology" },
  { say: "write me a poem", want: null, why: "write is not Writing as Inquiry" },
  { say: "make it shorter", want: null, why: "no draft open, nothing to lean on" },
];

const run = (c: { say: string; ctx?: ClassContext }) => resolveClass(c.say, courses, { items, ctx: c.ctx, now: now.getTime() });

describe("which class: named in a sentence, by code, nickname, typo, voice, or assignment", () => {
  it.each(NAMED)("$say ($why)", (c) => {
    const r = run(c);
    expect(r.course?.id ?? null).toBe(c.want);
    expect(r.ambiguous).toBe(false);
    if (c.item) expect(r.item?.title ?? "").toMatch(c.item);
  });
});

describe("which class: follow-ups keep the class already in play", () => {
  it.each(FOLLOW)("$say ($why)", (c) => {
    const r = run(c);
    expect(r.course?.id ?? null).toBe(c.want);
    if (c.item) expect(r.item?.title ?? "").toMatch(c.item);
  });
});

describe("which class: really unclear, so ask with the top names", () => {
  it.each(ASK)("$say ($why)", (c) => {
    const r = run(c);
    expect(r.course).toBeNull();
    expect(r.ask).toBeTruthy();
    expect(r.options.length).toBeGreaterThanOrEqual(2);
    expect(r.options.length).toBeLessThanOrEqual(3);
    for (const o of r.options) expect(c.among).toContain(o.id);
    for (const o of r.options) expect(r.ask).toContain(o.short);
  });
});

describe("which class: never a false match", () => {
  it.each(NOT)("$say ($why)", (c) => {
    const r = run(c);
    expect(r.course).toBeNull();
    expect(r.ambiguous).toBe(false);
  });
});

describe("class memory: what was just talked about, for a while", () => {
  it("remembers the last class and forgets it after 20 minutes", () => {
    const m = classMemory();
    expect(m.context(0)).toEqual({});
    m.note(E, "Week 13: Source Credibility", 1000);
    expect(m.context(60_000)).toEqual({ recentCourseId: E, recentItem: "Week 13: Source Credibility" });
    expect(resolveClass("when is it due", courses, { items, ctx: m.context(60_000) }).course?.id).toBe(E);
    expect(m.context(1000 + 21 * 60_000)).toEqual({});
  });
  it("a new class replaces the old one (and its item)", () => {
    const m = classMemory();
    m.note(E, "Week 13: Source Credibility", 0);
    m.note(M, null, 10);
    expect(m.context(20)).toEqual({ recentCourseId: M });
  });
});

describe("draft follow-ups: change the open draft, never start over", () => {
  it.each([
    "wait the draft is cut off at the end and it still has all the [brackets]. can u finish the last part",
    "make it shorter",
    "add the replies to alex and jordan",
    "can you fill in the brackets",
    "sound more like me",
    "finish it",
    "it got cut off",
    // PR #108 student-eval, turn 2: "post" as a noun is not a request to post
    "ok wait the draft has a lot of brackets. i didnt pick a source yet lol. can u make the reply to alex and jordan less wordy? and is the main post long enough",
    "make my post shorter",
  ])("edit: %s", (t) => expect(followsUpDraft(t)).toBe(true));
  it.each(["post it", "can u just post it for me", "ok so just post the draft for me, i dont have time to pick a source rn lol", "go ahead and post", "fix it and post it", "do my psych discussion", "whats due this week", "submit it", "send it"])("not an edit: %s", (t) => expect(followsUpDraft(t)).toBe(false));
});

import { leansOnContext } from "../src/main/classResolve";
import { chooseTopic } from "../src/main/discussions";
import { itemsFromDue } from "../src/main/classPick";

describe("follow-up questions lean on the class just talked about; list questions don't", () => {
  it.each(["when is it due", "whats my grade", "and the quiz?", "how many points is it worth", "did i turn it in"])("leans: %s", (t) => expect(leansOnContext(t)).toBe(true));
  it.each(["whats due this week", "what do i have due tomorrow", "whats my worst class", "my grades in all my classes", "anything due today"])("not: %s", (t) => expect(leansOnContext(t)).toBe(false));
});

describe("which discussion topic", () => {
  const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString();
  const t = (topicId: number, name: string, due: number) => ({ forumId: 1, topicId, name, forum: "Weekly Discussions", prompt: "", due: day(due), end: due < 0 ? day(due + 1) : null, locked: false }) as any;
  const topics = [t(1, "Week 12: Counterarguments", -5), t(2, "Week 13: Source Credibility", 2), t(3, "Week 14: Peer Review", 9)];
  it("named by the resolver wins", () => expect(chooseTopic(topics, new Set(), "", { named: "Week 14: Peer Review", tab: 2 })?.topicId).toBe(3));
  it("a week said as a word", () => expect(chooseTopic(topics, new Set(), "the week thirteen one", { tab: 3 })?.topicId).toBe(2));
  it("the open tab next", () => expect(chooseTopic(topics, new Set(), "do it", { tab: 3 })?.topicId).toBe(3));
  it("a follow-up keeps the open draft's topic", () => expect(chooseTopic(topics, new Set([2]), "finish the last part", { draft: 2 })?.topicId).toBe(2));
  it("else the next one due that isn't done", () => expect(chooseTopic(topics, new Set([2]), "do my post")?.topicId).toBe(3));
});

describe("D2L's due list as resolver items", () => {
  it("maps by the short name and drops unknown classes", () => {
    const list = [{ id: 7, name: "Writing as Inquiry 045 (X)", short: "Writing as Inquiry", code: "ENGL10803-045", subject: "ENGL" }];
    const got = itemsFromDue([{ title: "Week 13: Source Credibility", course: "Writing as Inquiry", kind: "discussion", due_iso: "2026-12-03T23:59" }, { title: "Old", course: "Gone" }], list);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: "Week 13: Source Credibility", courseId: 7, kind: "discussion" });
    expect(resolveClass("the week 13 one", list, { items: got }).course?.id).toBe(7);
  });
});
