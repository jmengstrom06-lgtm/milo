// Round 3 of the "Which one?" loop (src/main/convoState.ts): two of the whole-list removals also swallowed a real
// pointer to one item. "do it" / "i need it" were cut off the end of a line even when they were part of the
// sentence ("so i can do it"), and "all of that" was cut even when "that" belonged to the next word ("all of that
// rubric"). The rules pinned here: a request tail counts only as the whole last clause, right after punctuation,
// and an all-phrase counts only when it ends its clause. Every "stays" answer is what commit 6f5cf25 returned.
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

const WHICH = "Which one: Tide Pool Journal, Castle Siege Essay or Moon Phases Worksheet?";
const staysAfterList = (said: string) => expect(resolve(withList(), said)).toMatchObject({ kind: "clarify", text: WHICH, ask: `${said} ({ref})` });
const staysWithItem = (said: string) =>
  expect(resolve(withItem(), said)).toMatchObject({ kind: "rewrite", why: "pronoun", text: `${said} (Tide Pool Journal (Marine Biology))`, item: { title: "Tide Pool Journal" } });
const staysWithClass = (said: string) => expect(resolve(withClass(), said)).toMatchObject({ kind: "rewrite", why: "pronoun", text: `${said} (Intro Astronomy)`, courseId: 3 });

/** "do it" / "i need it" with no punctuation before it is part of the sentence. */
const TAIL_IN_SENTENCE = [
  "show me all the instructions so i can do it",
  "give me all the instructions i need to do it",
  "tell me everything in the rubric i need to do it",
  "tell me all the points i lose if i'm late to do it",
  "show me the whole list of instructions, how do i do it",
  "read all the instructions, then do it",
  "list everything due and how long i have to do it",
  "tell me everything about how long i have to do it",
  "give me all the info on how long i have to do it",
  "tell me all the points i get if i do it",
  "show me all the late penalties if i don't do it",
  "tell me all i need to know about the rubric before i do it",
  "can you tell me all the ways to get full points when i do it",
  "tell me everything about the deadline and why i need it",
  "show me all the rubric points so i can do it",
  "give me all the feedback before i do it",
  "tell me everything the rubric wants when i do it",
  "list all the late penalties if i dont do it",
  "tell me all the points i lose if i don't do it",
  "read me all the instructions before i do it",
  "tell me all the grades i can get if i do it",
  "show me the full list of instructions so i can do it",
  "give me the whole list of rubric points so i can just do it",
  "read me every single one of the instructions i need to do it",
  "tell me everything about the points and why i need it",
  "show me all the instructions and tell me why i need it",
  "list all the attempts i get when i do it",
  "say all the rubric points i hit if i just do it",
  "tell me all the ways i lose points when i do it",
  "give me all the info on the time limit for when i do it",
  "show me all the instructions, i have no idea how to do it",
  "tell me everything about the late policy if i can't do it",
  "show me all the things the rubric wants so i can do it",
];

/** "that" before a noun belongs to the noun. */
const THAT_BEFORE_NOUN = [
  "give me all of that feedback",
  "read me all of that rubric",
  "show me all of that assignment's instructions",
  "tell me all of that one's instructions",
  "show me all of that rubric",
  "read me all of that quiz's instructions",
  "tell me all of that assignment's feedback",
  "show me all of that feedback",
  "give me all of that rubric",
  "read me all of that feedback",
  "show me all of that assignment's rubric",
  "give me all of that quiz's feedback",
  "list all of that rubric",
  "tell me all of that grade",
  "show me all of that quiz's rubric",
  "read me all of that one's feedback",
  "give me all of that lab's instructions",
  "tell me all of that essay's instructions",
  "show me all of that worksheet's points",
  "list all of that journal's feedback",
  "show me all of that late penalty",
  "read me all of that professor's feedback",
  "give me all of that grading rubric",
  "can you tell me all of that feedback",
  "show me all of that rubric, that's it",
];

describe("'do it' / 'i need it' inside the sentence still points at one item", () => {
  it.each(TAIL_IN_SENTENCE)("after a list, Milo asks which one: %j", staysAfterList);
  it.each(TAIL_IN_SENTENCE)("with one assignment just talked about, it means that one: %j", staysWithItem);
  it.each(TAIL_IN_SENTENCE)("with one class just talked about, it means that class: %j", staysWithClass);
});

describe("'all of that <noun>' still points at one item", () => {
  it.each(THAT_BEFORE_NOUN)("after a list, Milo asks which one: %j", staysAfterList);
  it.each(THAT_BEFORE_NOUN)("with one assignment just talked about, it means that one: %j", staysWithItem);
  it.each(THAT_BEFORE_NOUN)("with one class just talked about, it means that class: %j", staysWithClass);
});

const WHOLE = [
  "show me all of it. whats due",
  "tell me whats due: all of them",
  "tell me whats due - all of it",
  "show me all of them? whats due",
  "give me all of it! whats due",
  "tell me whats due; all of that",
  "say them all. whats due",
  "list all of it that is due",
  "show me all of them that are due",
  "give me all of it that i have due",
  "show me all of that due this week",
  "list all of it due friday",
  "read me all of them, that's it",
  "show me all of it that's all",
  "list everything due. i need it",
  "show me everything due. do it",
  "tell me everything due: just do it",
  "list everything due - can you do that",
  "give me everything due; just do that",
  "read me everything due! please do that",
  "tell me everything due? do it",
  "show me everything due, i need it.",
  "list everything due, just do it!!",
  "read me all thats due, do it",
  "give me the whole list of whats due. just do it.",
  "list all of it, whats due, do it",
  "show me all the assignments that are due, i need it",
  "list every one thats due - just do that",
  "say them all, whats due, can you do that?",
  "show me everything due,do it",
];

describe("guard: a tail after punctuation, or an all-phrase that ends its clause, is still a whole-list ask", () => {
  it.each(WHOLE)("after a list: %j", (said) => expect(resolve(withList(), said)).toEqual({ kind: "none" }));
  it.each(WHOLE)("with one assignment just talked about: %j", (said) => expect(resolve(withItem(), said)).toEqual({ kind: "none" }));
  it.each(WHOLE)("with one class just talked about: %j", (said) => expect(resolve(withClass(), said)).toEqual({ kind: "none" }));
});
