// Round 2 of the "Which one?" loop (src/main/convoState.ts): the first fix treated any line with a list verb and
// "all" / "everything" as an ask for the whole list, even when it also had a real "it" / "that" / "this" about one
// item. Those lines lost both "Which one?" (after a list) and the item or class in focus, so Milo would answer
// about every class. The rule: a line is a whole-list ask only when no pointer word is left once the whole-list
// wording and the request's own tail are taken out. Every "stays" answer below is what commit 6f5cf25 returned.
// Made-up class and assignment names.
import { describe, expect, it } from "vitest";
import { makeConvo, resolveRefs, type Convo, type Entity } from "../src/main/convoState";

const courses = [
  { id: 1, name: "Marine Biology", short: "Marine Biology", code: "BIOL 10101", subject: "BIOL" },
  { id: 2, name: "Medieval History", short: "Medieval History", code: "HIST 10101", subject: "HIST" },
  { id: 3, name: "Intro Astronomy", short: "Intro Astronomy", code: "ASTR 10101", subject: "ASTR" },
  { id: 4, name: "Ceramics Studio", short: "Ceramics Studio", code: "ARTS 10101", subject: "ARTS" },
];
const due: Entity[] = [
  { title: "Tide Pool Journal", courseId: 1, course: "Marine Biology", kind: "assignment" },
  { title: "Castle Siege Essay", courseId: 2, course: "Medieval History", kind: "assignment" },
  { title: "Moon Phases Worksheet", courseId: 3, course: "Intro Astronomy", kind: "assignment" },
  { title: "Glaze Reflection", courseId: 4, course: "Ceramics Studio", kind: "assignment" },
];
const T0 = 1_800_000_000_000;
const min = 60e3;

const withList = () => {
  const c = makeConvo();
  c.showed({ kind: "due", items: due, total: 8, days: 7 }, T0);
  return c;
};
const withItem = () => {
  const c = makeConvo();
  c.focusItem(due[0], T0);
  return c;
};
const withClass = () => {
  const c = makeConvo();
  c.focusClass(3, "Intro Astronomy", null, T0);
  return c;
};
const resolve = (c: Convo, said: string) => resolveRefs(said, c.snapshot(T0 + min), courses);

/** What 6f5cf25 returned for a line with a pointer in it, in each of the three states. */
const WHICH = "Which one: Tide Pool Journal, Castle Siege Essay or Moon Phases Worksheet?";
const staysAfterList = (said: string) => expect(resolve(withList(), said)).toMatchObject({ kind: "clarify", text: WHICH, ask: `${said} ({ref})` });
const staysWithItem = (said: string) =>
  expect(resolve(withItem(), said)).toMatchObject({ kind: "rewrite", why: "pronoun", text: `${said} (Tide Pool Journal (Marine Biology))`, item: { title: "Tide Pool Journal" } });
const staysWithClass = (said: string) => expect(resolve(withClass(), said)).toMatchObject({ kind: "rewrite", why: "pronoun", text: `${said} (Intro Astronomy)`, courseId: 3 });

/** Found by the review of the first fix. */
const REPORTED = [
  "show me all the points for that",
  "give me all the feedback on it",
  "show me all the instructions for it",
  "tell me everything it covers",
  "tell me when it's all due",
  "what's the rubric for it, show me all of it",
  "read me all of the instructions for this",
  "read me all the instructions for it",
  "give me all the feedback on that",
  "tell me all the points it's worth",
  "show me all the rubric for it",
  "list all the instructions for that quiz",
  "tell me everything in the instructions for that",
  "tell me everything you know about when it's due",
  "all right, tell me when is it due",
  "All right, can you tell me how many points that is?",
  "tell me when it's due, all i need",
  "can you tell me if it's all submitted",
  "tell me how many points is that worth all i need",
  "can you tell me have i submitted it all of it",
  "show me what are the instructions for that all of it",
  "tell me when's this due all i need",
  "show me all thats due in it",
];

/** More of the same family: a list verb, an all-word, and a real pointer. */
const SAME_FAMILY = [
  "list all the due dates for it",
  "show me all the grades for that",
  "show me all the points for this quiz",
  "give me the full list of instructions for it",
  "show me the whole list of points for this",
  "tell me each one of the rubric points for it",
  "tell me every single one of the instructions for that",
  "tell me all of the rubric for it",
  "show me all the attempts i have on that",
  "read me everything the rubric says for it",
  "say all the feedback i got on that",
  "show me all the late penalties for it",
  "list everything i need to have it submitted",
  "tell me everything that's in the rubric for it",
  "tell me all i need to know about when it's due",
  "can you show me how it's all graded",
  "tell me has it all been submitted",
  // a pointer is still there once the sign-off or the request's tail is taken out
  "show me all the instructions for it, that's it",
  "tell me all the points it's worth, thats all",
  "list all of the instructions for it that's all i need",
  "read me all the feedback on that, i need it",
  "show me all the rubric for this, do it",
  "tell me everything it covers, can you do that",
  // "that is due" after an all-word is the list's own wording; the other "it" / "that" is not
  "list everything that is due for it",
  "show me every one thats due in that",
  "show me all that's due for this",
  "what's all due in it",
  // "when / what ... that is due" asks about one item
  "tell me everything, when is that due",
  "tell me all the details, when that is due",
  "tell me all the points, what is that worth",
];

const POINTER_LINES = [...REPORTED, ...SAME_FAMILY];

describe("a real 'it' / 'that' / 'this' still points at one item when the line says 'all'", () => {
  it.each(POINTER_LINES)("after a list, Milo asks which one: %j", staysAfterList);
  it.each(POINTER_LINES)("with one assignment just talked about, it means that one: %j", staysWithItem);
  it.each(POINTER_LINES)("with one class just talked about, it means that class: %j", staysWithClass);
});

describe("'when is that due' and 'is that due friday' are pointers", () => {
  const TRAPS = ["when is that due", "is that due friday"];
  it.each(TRAPS)("after a list: %j", staysAfterList);
  it.each(TRAPS)("with one assignment just talked about: %j", staysWithItem);
  it.each(TRAPS)("with one class just talked about: %j", staysWithClass);
});

describe("guard: a whole-list ask with no pointer left is answered as it is", () => {
  const WHOLE = [
    "list all of it thats due this week",
    "read me all that's due",
    "give me everything that is due, that's all",
    "list them all that's due",
    // (a) the sign-off at the end
    "list everything due, that's it",
    "list everything due, thats it",
    "show me everything due, that is it",
    "tell me everything due, that's all",
    "read me everything due, that is all",
    "list everything due friday, that's all i need",
    "show me everything due, that's it please",
    "give me everything due, that's all thanks",
    "list everything due, that is it i want",
    "tell me everything due, thats all thank you",
    // (b) "all of it" and friends as the thing listed
    "show me all of it, whats due",
    "tell me whats due, all of that",
    "tell me whats due, all of them",
    "say them all, whats due",
    "give me any of it thats due, all of it",
    // (c) "that's due" / "that is due" / "that i have due" after an all-word or a listed noun
    "tell me everything that's due",
    "show me all that is due",
    "list every one that is due",
    "give me every single one that's due",
    "read me each one that's due",
    "list all the ones that are due this week",
    "give me the whole list that's due",
    "show me all the stuff that's due",
    "tell me all the things that are due",
    "list all the work that's due",
    "show me all the assignments that are due",
    "tell me everything that i have due",
    "list all the assignments that i have due",
    // (d) a tail that points at the request
    "list everything due, i need it",
    "show me everything due, do it",
    "tell me everything due, just do it",
    "list everything due, can you do that",
    "give me everything due, just do that",
    "read me everything due, please do that",
  ];

  it.each(WHOLE)("after a list: %j", (said) => expect(resolve(withList(), said)).toEqual({ kind: "none" }));
  it.each(WHOLE)("with one assignment just talked about: %j", (said) => expect(resolve(withItem(), said)).toEqual({ kind: "none" }));
  it.each(WHOLE)("with one class just talked about: %j", (said) => expect(resolve(withClass(), said)).toEqual({ kind: "none" }));
});
