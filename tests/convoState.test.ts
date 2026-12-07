// One conversation state (src/main/convoState.ts, RC1): turns, focus, the last list, Milo's open question and
// what he did, with expiry; and resolving "the second one", "it", "the other one", "what about bio",
// "no, the stats one", "yes" BEFORE any AI call. Checked against the fake D2L's real classes and items.
import { describe, expect, it } from "vitest";
import { convoPrompt, draftReplaceAsk, makeConvo, needsCourses, REPLACE_DRAFT, resolveRefs, resolveTurn, routeLine, swapClass, readOnly, wantsReplace, type Entity } from "../src/main/convoState";
import { shortName } from "../src/main/d2l";
import { currentCourses, defaultSeed } from "../evals/fakeD2L/seed";

const courses = currentCourses(defaultSeed).map((c) => ({ id: c.ou, name: c.name, code: c.code, short: shortName(c.name, c.code), subject: (c.code.match(/\b([A-Z]{3,5})\d{4,5}\b/) ?? [])[1] ?? "" }));
const G = 118201;
const E = 118202;
const M = 118203;
const P = 118204;
const short = (id: number) => courses.find((c) => c.id === id)!.short;
const T0 = 1_800_000_000_000;
const min = 60e3;

// "whats due this week": the radar's list, in order (fake D2L names)
const due: Entity[] = [
  { title: "Lab 4: Rock Cycle Report", courseId: G, course: short(G), kind: "assignment" },
  { title: "Chapter 11 Quiz", courseId: P, course: short(P), kind: "quiz" },
  { title: "Essay 2: Rhetorical Analysis", courseId: E, course: short(E), kind: "assignment" },
  { title: "Quiz 9: Chain Rule", courseId: M, course: short(M), kind: "quiz" },
];
const withList = (days = 7, at = T0) => {
  const c = makeConvo();
  c.showed({ kind: "due", items: due, total: 8, days }, at);
  return c;
};
const run = (c: ReturnType<typeof makeConvo>, said: string, at = T0 + min, local = false) => resolveTurn(c, said, async () => courses, { at, local });

describe("conversation state", () => {
  it("keeps the last few turns, text only and capped", () => {
    const c = makeConvo();
    for (let i = 0; i < 12; i++) c.heard(`turn ${i} ${"x".repeat(500)}`, T0 + i);
    const st = c.snapshot(T0 + 20);
    expect(st.turns).toHaveLength(8);
    expect(st.turns[0].text.startsWith("turn 4")).toBe(true);
    expect(st.turns.every((t) => t.text.length <= 300)).toBe(true);
  });

  it("forgets everything after 20 idle minutes, and Milo's open question after 3", () => {
    const c = withList();
    c.focusClass(P, "General Psychology", null, T0);
    c.ask({ question: "Which one?", kind: "choose", options: due.slice(0, 2), ask: "start {ref}" }, T0);
    expect(c.snapshot(T0 + 2 * min).pending).not.toBeNull();
    expect(c.snapshot(T0 + 4 * min).pending).toBeNull();
    expect(c.snapshot(T0 + 4 * min).list?.items).toHaveLength(4);
    expect(c.snapshot(T0 + 6 * min).list).toBeNull();
    expect(c.classContext(T0 + 4 * min)).toEqual({ recentCourseId: P }); // a class in focus lasts 5 minutes from when it was talked about
    const later = c.snapshot(T0 + 10 * min + 21 * min);
    expect(later.list).toBeNull();
    expect(later.course).toBeNull();
    expect(c.classContext(T0 + 60 * min)).toEqual({});
  });

  it("switching class keeps the one before for 'the other class'; an item from another class drops out of focus", () => {
    const c = makeConvo();
    c.focusClass(M, "Calculus I", "Quiz 9: Chain Rule", T0);
    expect(c.classContext(T0)).toEqual({ recentCourseId: M, recentItem: "Quiz 9: Chain Rule" });
    c.focusClass(P, "General Psychology", null, T0 + 1);
    const st = c.snapshot(T0 + 2);
    expect(st.prevCourse?.id).toBe(M);
    expect(st.item).toBeNull();
  });

  it("what Milo did reaches the chat and the router (so a reply never says 'nothing was done')", () => {
    const c = makeConvo();
    c.did("Answered 5 questions on the worksheet and typed 5 into the boxes", T0);
    c.focusDoc("worksheet", "Algebra practice", null, T0);
    const p = convoPrompt(c.snapshot(T0 + 2 * min), T0 + 2 * min);
    expect(p).toMatch(/already did.*Answered 5 questions on the worksheet.*2 min ago/);
    expect(p).toMatch(/If they ask whether you did it, say so plainly/);
    expect(routeLine(c.snapshot(T0), T0)).toMatch(/^Milo just did: Answered 5 questions/);
    expect(convoPrompt(makeConvo().snapshot())).toBe("");
  });
});

describe("resolving references (no AI)", () => {
  it("ordinals bind to the last list, in order", async () => {
    const c = withList();
    expect(await run(c, "start the second one")).toMatchObject({ kind: "rewrite", why: "ordinal", text: `start Chapter 11 Quiz (${short(P)})`, item: { title: "Chapter 11 Quiz" } });
    expect(c.snapshot(T0 + min).item?.title).toBe("Chapter 11 Quiz"); // now in focus
    expect(c.snapshot(T0 + min).course?.id).toBe(P);
    expect(await run(withList(), "when is the last one due")).toMatchObject({ kind: "rewrite", text: `when is Quiz 9: Chain Rule (${short(M)}) due` });
    expect(await run(withList(), "2nd one")).toMatchObject({ kind: "rewrite", item: { title: "Chapter 11 Quiz" } });
  });

  it("an ordinal past the end of the list asks, naming what's there; the answer runs the request", async () => {
    const c = withList();
    const r = await run(c, "start the tenth one");
    expect(r).toMatchObject({ kind: "clarify", text: "I only listed 4. Which one: Lab 4: Rock Cycle Report, Chapter 11 Quiz or Essay 2: Rhetorical Analysis?" });
    expect(await run(c, "the essay one", T0 + 2 * min)).toMatchObject({ kind: "rewrite", why: "choice", text: `start Essay 2: Rhetorical Analysis (${short(E)})` });
    expect(c.snapshot(T0 + 2 * min).pending).toBeNull();
  });

  it("never invents an item: no list, no ordinal guess; worksheet words are left alone", async () => {
    expect(await run(makeConvo(), "do the second one")).toEqual({ kind: "none" });
    expect(await run(withList(), "do the first 5")).toEqual({ kind: "none" });
    expect(await run(withList(), "explain the second problem")).toEqual({ kind: "none" });
    // a worksheet opened after the list owns "the second one"
    const c = withList();
    c.focusDoc("worksheet", "Algebra practice", null, T0 + 30e3);
    expect(await run(c, "do the second one")).toEqual({ kind: "none" });
  });

  it("'it / that' about class data binds to the thing just talked about, never to a doc opened since", async () => {
    const c = makeConvo();
    c.focusItem(due[0], T0);
    expect(await run(c, "and when is it due?")).toMatchObject({ kind: "rewrite", why: "pronoun", text: `and when is it due? (Lab 4: Rock Cycle Report (${short(G)}))` });
    const cls = makeConvo();
    cls.focusClass(P, "General Psychology", null, T0);
    expect(await run(cls, "whats that worth")).toMatchObject({ kind: "rewrite", text: "whats that worth (General Psychology)" });
    const doc = makeConvo();
    doc.focusItem(due[0], T0);
    doc.focusDoc("guide", "Geology Lab Final study guide", null, T0 + 1000);
    expect(await run(doc, "when is it due")).toEqual({ kind: "none" });
    // a class named in the words: nothing to fill in
    expect(await run(c, "when is it due in calc", T0 + 2 * min)).toEqual({ kind: "none" });
    // not class data: left for the open lesson / draft / app
    expect(await run(c, "make it shorter", T0 + 3 * min)).toEqual({ kind: "none" });
    expect(await run(c, "close it", T0 + 3 * min)).toEqual({ kind: "none" });
  });

  it("'it' right after a list with several things asks which one instead of guessing", async () => {
    const c = withList();
    const r = await run(c, "when is it due");
    expect(r.kind).toBe("clarify");
    expect(r.kind === "clarify" && r.text).toMatch(/^Which one: Lab 4: Rock Cycle Report, Chapter 11 Quiz or Essay 2/);
    expect(await run(c, "the first one", T0 + 2 * min)).toMatchObject({ kind: "rewrite", text: `when is it due (Lab 4: Rock Cycle Report (${short(G)}))` });
  });

  it("'the other one': the other of two, or the class before; with nothing in play it asks", async () => {
    const two = makeConvo();
    two.showed({ kind: "due", items: due.slice(2), days: 1 }, T0);
    two.focusItem(due[2], T0 + 1000);
    expect(await run(two, "what about the other one")).toMatchObject({ kind: "rewrite", why: "other", item: { title: "Quiz 9: Chain Rule" } });
    const many = withList();
    many.focusItem(due[0], T0 + 1000);
    expect(await run(many, "start the other one")).toMatchObject({ kind: "clarify", options: [{ title: "Chapter 11 Quiz" }, { title: "Essay 2: Rhetorical Analysis" }, { title: "Quiz 9: Chain Rule" }] });
    const cls = makeConvo();
    cls.focusClass(M, "Calculus I", null, T0);
    cls.setLastAsk("whats my grade in calc", null, null, T0);
    cls.focusClass(P, "General Psychology", null, T0 + 1000);
    cls.setLastAsk("whats my grade in General Psychology", null, null, T0 + 1000);
    expect(await run(cls, "and the other class?")).toMatchObject({ kind: "rewrite", why: "other", courseId: M, text: "whats my grade in Calculus I" });
    expect(await run(makeConvo(), "do the other one")).toMatchObject({ kind: "clarify", text: "Which one do you mean? Say its name.", options: [] });
  });

  it("'what about bio' / corrections re-run the last question for the new class", async () => {
    const c = makeConvo();
    await run(c, "whats my grade in psych", T0);
    c.focusClass(P, "General Psychology", null, T0 + 1000); // the classes answer put psych in focus
    expect(await run(c, "what about calc?", T0 + min)).toMatchObject({ kind: "rewrite", why: "class_switch", courseId: M, text: "whats my grade in Calculus I" });
    expect(c.snapshot(T0 + min).course?.id).toBe(M);
    expect(await run(c, "wait no i meant english", T0 + 2 * min)).toMatchObject({ kind: "rewrite", why: "correction", courseId: E, text: `whats my grade in ${short(E)}` });
    expect(await run(c, "not english, geology", T0 + 3 * min)).toMatchObject({ kind: "rewrite", courseId: G });
    // nothing asked before: nothing to carry, so it's left for the router
    expect(await run(makeConvo(), "what about calc")).toEqual({ kind: "none" });
    // chatter is never re-run for another class
    const chat = makeConvo();
    chat.focusClass(P, "General Psychology", null, T0);
    await run(chat, "ok thanks", T0);
    expect(await run(chat, "what about calc", T0 + min)).toEqual({ kind: "none" });
  });

  it("'no, the stats one' after a pick from the list swaps the item, not the request", async () => {
    const c = withList();
    expect(await run(c, "start the first one")).toMatchObject({ item: { title: "Lab 4: Rock Cycle Report" } });
    expect(await run(c, "no, the calc one", T0 + 2 * min)).toMatchObject({ kind: "rewrite", why: "correction", text: `start Quiz 9: Chain Rule (${short(M)})` });
    expect(await run(c, "no the essay one", T0 + 3 * min)).toMatchObject({ kind: "rewrite", text: `start Essay 2: Rhetorical Analysis (${short(E)})` });
  });

  it("a class that two classes fit asks which, and the answer re-runs the question for that class", async () => {
    const amb = [
      { id: 1, name: "Statistics for Psychology", short: "Stats for Psych", code: "PSYC 20313", subject: "PSYC" },
      { id: 2, name: "General Psychology", short: "General Psychology", code: "PSYC 10213", subject: "PSYC" },
      { id: 3, name: "Calculus I", short: "Calculus I", code: "MATH 10524", subject: "MATH" },
    ];
    const c = makeConvo();
    await resolveTurn(c, "whats my grade in calc", async () => amb, { at: T0 });
    c.focusClass(3, "Calculus I", null, T0);
    const r = await resolveTurn(c, "what about psych", async () => amb, { at: T0 + min });
    expect(r).toMatchObject({ kind: "clarify", text: "Which one: Stats for Psych or General Psychology?" });
    expect(await resolveTurn(c, "the second one", async () => amb, { at: T0 + 2 * min })).toMatchObject({ kind: "rewrite", why: "choice", text: "whats my grade in General Psychology" });
  });

  it("yes / no bind to Milo's own question, and only to exactly what he asked", async () => {
    const c = makeConvo();
    c.ask({ question: "Want me to open Lab 4: Rock Cycle Report?", kind: "confirm", options: [due[0]], ask: "", yes: "open Lab 4: Rock Cycle Report", writeOk: true }, T0);
    expect(await run(c, "yeah", T0 + 30e3)).toMatchObject({ kind: "rewrite", why: "yes", text: "open Lab 4: Rock Cycle Report" });
    // the same question without Milo marking it as that exact action: a yes runs nothing
    const unmarked = makeConvo();
    unmarked.ask({ question: "Want me to open it?", kind: "confirm", options: [], ask: "", yes: "open Lab 4: Rock Cycle Report" }, T0);
    expect(await run(unmarked, "yeah", T0 + 30e3)).toEqual({ kind: "none" });
    expect(await run(c, "yes", T0 + 2 * min)).toEqual({ kind: "none" }); // answered: the question is gone
    const n = makeConvo();
    n.ask({ question: "Want me to open it?", kind: "confirm", options: [], ask: "", yes: "open it" }, T0);
    expect(await run(n, "nah")).toEqual({ kind: "reply", text: "Okay, I won't." });
    // too late: a yes 3+ minutes after the question means nothing
    const old = makeConvo();
    old.ask({ question: "Want me to open it?", kind: "confirm", options: [], ask: "", yes: "open it" }, T0);
    expect(await run(old, "yes", T0 + 4 * min)).toEqual({ kind: "none" });
    // a bare yes with no question never runs anything
    expect(await run(makeConvo(), "yes")).toEqual({ kind: "none" });
  });

  it("the screen's own question (Milo's buttons, the radar card) answers first: nothing is resolved here", async () => {
    const c = withList();
    expect(await run(c, "the second one", T0 + min, true)).toEqual({ kind: "none" });
    c.ask({ question: "Which one?", kind: "choose", options: due.slice(0, 2), ask: "start {ref}" }, T0);
    expect(await run(c, "the second one", T0 + min, true)).toEqual({ kind: "none" });
    expect(c.snapshot(T0 + min).pending).not.toBeNull(); // still waiting for its own answer
  });

  it("counts can't shift: 'list them all' / 'how many is that' re-ask the SAME window", async () => {
    expect(await run(withList(7), "list them all")).toEqual({ kind: "rewrite", text: "what's due this week", why: "list_again" });
    expect(await run(withList(7), "how many is that")).toMatchObject({ text: "what's due this week" });
    expect(await run(withList(1), "what are the other ones")).toMatchObject({ text: "what's due tomorrow" });
    expect(await run(withList(0), "what else")).toMatchObject({ text: "what's due today" });
    expect(await run(withList(Infinity), "show me all of them")).toMatchObject({ text: "what's due" });
    // a new window is a new question
    expect(await run(withList(7), "how many next week")).toEqual({ kind: "none" });
    expect(await run(withList(7), "how many attempts do I get")).toEqual({ kind: "none" });
  });

  it("Dec 7 real log: 'What about next week?' after this week's list asks for next week (it got this week again)", async () => {
    expect(await run(withList(7), "What about next week?")).toEqual({ kind: "rewrite", text: "what's due next week", why: "new_window" });
    expect(await run(withList(7), "how about tomorrow")).toMatchObject({ text: "what's due tomorrow" });
    expect(await run(withList(1), "and this week?")).toMatchObject({ text: "what's due this week" });
    expect(await run(withList(7), "what about tonight")).toMatchObject({ text: "what's due today" });
    // no due list up: not ours to guess
    expect(await run(makeConvo(), "What about next week?")).toEqual({ kind: "none" });
    // a class switch is still a class switch
    expect(await run(withList(7), "what about bio")).not.toMatchObject({ why: "new_window" });
  });

  it("swapping the class in a question keeps the rest of it", () => {
    expect(swapClass("whats my grade in calc", M, courses.find((c) => c.id === E)!, courses)).toBe(`whats my grade in ${short(E)}`);
    expect(swapClass("when is the next math 10524 quiz", M, courses.find((c) => c.id === P)!, courses)).toBe(`when is the next ${short(P)} quiz`);
    expect(swapClass("when's my next quiz", M, courses.find((c) => c.id === P)!, courses)).toBe(`when's my next quiz (${short(P)})`);
  });

  it("only reads the class list when the words could need it", () => {
    const st = makeConvo().snapshot();
    expect(needsCourses("start the second one", st)).toBe(false);
    expect(needsCourses("yes", st)).toBe(false);
    expect(needsCourses("what about bio", st)).toBe(true);
    expect(needsCourses("when is it due", st)).toBe(true);
  });

  it("resolveRefs alone is pure: same state, same answer", () => {
    const st = withList().snapshot(T0);
    expect(resolveRefs("start the second one", st, courses)).toEqual(resolveRefs("start the second one", st, courses));
  });
});

describe("review fixes (PR #139)", () => {
  it("a list, item or class goes stale 5 minutes after it was shown, even while Milo keeps talking; then Milo asks", async () => {
    const c = withList(7, T0);
    for (let i = 1; i <= 15; i++) c.said(`proactive line ${i}`, T0 + i * min); // Milo talking never keeps old things alive
    expect(c.snapshot(T0 + 15 * min).list).toBeNull();
    expect(await run(c, "start the second one", T0 + 15 * min)).toMatchObject({ kind: "clarify", options: [] });
    const it = makeConvo();
    it.focusItem(due[0], T0);
    for (let i = 1; i <= 10; i++) it.heard("lol ok", T0 + i * min); // unrelated chat
    expect(await run(it, "when is it due", T0 + 10 * min)).toMatchObject({ kind: "clarify" });
    expect(it.classContext(T0 + 10 * min)).toEqual({});
    // shown again or referenced: fresh again
    const re = withList(7, T0);
    await run(re, "start the second one", T0 + 4 * min);
    expect(await run(re, "and when is it due", T0 + 8 * min)).toMatchObject({ kind: "rewrite", why: "pronoun", item: { title: "Chapter 11 Quiz" } });
  });

  it("Milo's own lines don't hold off the idle reset", () => {
    const c = makeConvo();
    c.heard("fill this in", T0);
    c.did("Answered 5 questions on the worksheet", T0);
    for (let i = 1; i <= 25; i++) c.said("still here", T0 + i * min);
    expect(c.snapshot(T0 + 25 * min).actions).toHaveLength(0); // 25 min with no student turn: a fresh session
  });

  it("'what about bio' never replays a draft, a write or a start: only read-only data questions", async () => {
    const c = makeConvo();
    await run(c, "write my psych discussion post", T0);
    c.focusClass(P, "General Psychology", null, T0);
    expect(await run(c, "what about bio", T0 + min)).toEqual({ kind: "none" });
    expect(await run(c, "what about calc", T0 + min)).toEqual({ kind: "none" });
    const s = makeConvo();
    await run(s, "start my geology lab", T0);
    s.focusClass(G, short(G), null, T0);
    expect(await run(s, "what about calc", T0 + min)).toEqual({ kind: "none" });
    const l = withList(7, T0);
    await run(l, "start the first one", T0);
    expect(await run(l, "what about calc", T0 + min)).toEqual({ kind: "none" }); // a start is never replayed for another class
    const g = makeConvo();
    await run(g, "when is the next quiz in psych", T0);
    g.focusClass(P, "General Psychology", null, T0);
    expect(await run(g, "what about calc", T0 + min)).toMatchObject({ kind: "rewrite", why: "class_switch" });
  });

  it("a yes re-runs a write only when Milo asked about that exact write, and only for a minute", async () => {
    const c = makeConvo();
    c.ask({ question: "Is this for General Psychology?", kind: "choose", options: [{ title: "General Psychology", courseId: P, kind: "class" }], ask: "do my discussion post", writeOk: true }, T0);
    expect(await run(c, "yeah", T0 + 2 * min)).toEqual({ kind: "none" }); // a stray yeah later: nothing runs
    const ok = makeConvo();
    ok.ask({ question: "Is this for General Psychology?", kind: "choose", options: [{ title: "General Psychology", courseId: P, kind: "class" }], ask: "do my discussion post", writeOk: true }, T0);
    expect(await run(ok, "yeah", T0 + 20e3)).toMatchObject({ kind: "rewrite", text: "do my discussion post (General Psychology)" });
    // a read-only question keeps the normal window
    const ro = makeConvo();
    ro.ask({ question: "Do you mean Calculus I?", kind: "choose", options: [{ title: "Calculus I", courseId: M, kind: "class" }], ask: "whats my grade" }, T0);
    expect(await run(ro, "yes", T0 + 2 * min)).toMatchObject({ kind: "rewrite" });
  });

  it("an open draft is never replaced silently: Milo asks, and only his yes replaces it", async () => {
    const c = makeConvo();
    expect(draftReplaceAsk(c, "Week 13: Source Credibility", "do my bio discussion post", T0)).toBe("Your draft for “Week 13: Source Credibility” isn't posted yet. Want me to replace it with a new one?");
    expect(await run(c, "yes", T0 + 20e3)).toMatchObject({ kind: "rewrite", why: "yes", text: `do my bio discussion post ${REPLACE_DRAFT}` });
    expect(wantsReplace(`do my bio discussion post ${REPLACE_DRAFT}`)).toEqual({ replace: true, ask: "do my bio discussion post" });
    expect(wantsReplace("do my bio discussion post")).toEqual({ replace: false, ask: "do my bio discussion post" });
    const no = makeConvo();
    draftReplaceAsk(no, "Week 13", "do my bio discussion post", T0);
    expect(await run(no, "no", T0 + 10e3)).toEqual({ kind: "reply", text: "Okay, I won't." });
  });

  it("chatter never looks like a class switch or a correction", async () => {
    const st = makeConvo().snapshot();
    for (const s of ["no thanks", "and then", "no thanks im good", "nah im good", "wait what", "and so", "no worries", "what about it", "and also"]) expect(needsCourses(s, st), s).toBe(false);
    const c = makeConvo();
    await run(c, "whats my grade in psych", T0);
    c.focusClass(P, "General Psychology", null, T0);
    for (const s of ["no thanks", "and then", "nah im good", "no worries"]) expect(await run(c, s, T0 + min), s).toEqual({ kind: "none" });
  });
});

describe("read-only is an allowlist (re-check of PR #139)", () => {
  const WRITES = ["complete the lab", "answer the quiz questions", "upload my essay", "hand in the lab", "save the essay", "add the quiz to my calendar", "email my professor about the grade", "generate a study guide", "solve the quiz problems", "grade my essay", "message my professor about the late policy", "delete the quiz from my calendar", "turn in the lab", "submit the essay", "post the discussion", "send the essay", "take the quiz", "start the lab", "write my essay", "make a study guide for the exam"];
  const READS = ["whats my grade in psych", "when is the next quiz in psych", "is the lab due today", "did i submit the lab", "how many quizzes are left", "show me my grades", "tell me the late policy", "which assignments are missing", "what's due this week", "and when is it due? (Lab 4: Rock Cycle Report (Understanding the Earth Lab))", "do i have anything due tomorrow", "how am i doing in calc"];
  it("anything that does something is never read-only", () => {
    for (const s of WRITES) expect(readOnly(s), s).toBe(false);
  });
  it("questions about class data are", () => {
    for (const s of READS) expect(readOnly(s), s).toBe(true);
  });
  it("a write is never replayed by 'what about biology' / 'the other class', and never re-run by a stray yes", async () => {
    for (const s of WRITES) {
      const c = makeConvo();
      await run(c, `${s} for psych`, T0);
      c.focusClass(P, "General Psychology", null, T0);
      c.focusClass(M, "Calculus I", null, T0 + 1000);
      c.focusClass(P, "General Psychology", null, T0 + 2000);
      expect(await run(c, "what about calc", T0 + min), s).toEqual({ kind: "none" });
      const o = await run(c, "and the other class?", T0 + min);
      expect(o.kind === "rewrite" ? o.text : "", s).not.toContain(s.split(" ")[0]); // never the write again
      const y = makeConvo();
      y.ask({ question: "Is this for General Psychology?", kind: "choose", options: [{ title: "General Psychology", courseId: P, kind: "class" }], ask: s }, T0);
      expect(await run(y, "yeah", T0 + 20e3), s).toEqual({ kind: "none" });
    }
  });
  it("Milo asking a question doesn't keep a quiet session alive", () => {
    const c = makeConvo();
    c.heard("whats due", T0);
    c.did("Answered 5 questions on the worksheet", T0 + 10 * min);
    for (let i = 1; i <= 25; i++) c.ask({ question: "Want a hand?", kind: "confirm", options: [], ask: "", yes: null }, T0 + i * min);
    expect(c.snapshot(T0 + 25 * min).actions).toHaveLength(0);
  });
});
