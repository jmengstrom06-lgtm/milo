// "Which one?" loop (src/main/convoState.ts): after a due list, a student who asked for ALL of it was asked
// "Which one: A, B or C?" again and again, because any line with "due" and a bare "it" / "that" was read as
// pointing at one item. Seen with the nightly fake students due-count-follow-up and rude-impatient.
// Made-up class and assignment names.
import { describe, expect, it } from "vitest";
import { makeConvo, resolveRefs, resolveTurn, type Convo, type Entity, type Resolution } from "../src/main/convoState";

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
const getCourses = async () => courses;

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
const resolve = (c: Convo, said: string, at = T0 + min) => resolveRefs(said, c.snapshot(at), courses);
const turn = (c: Convo, said: string, at = T0 + min) => resolveTurn(c, said, getCourses, { at });
/** Everything the conversation holds except the transcript (which records the different words). */
const held = (c: Convo, at: number) => {
  const { turns: _turns, ...rest } = c.snapshot(at);
  return rest;
};

/** [what the student said, the same ask without the "it" / "that" tail] */
type Pair = [string, string];

describe("R1: asking for the whole list is never answered with 'Which one?'", () => {
  const WHOLE: Pair[] = [
    ["just list everything due monday dec 28, that's it", "just list everything due monday dec 28"],
    ["just list everything due monday dec 28 thats it", "just list everything due monday dec 28"],
    ["list all of it thats due this week", "list all thats due this week"],
    ["show me everything that is due, that's all i want", "show me everything due"],
    ["give me every single one thats due, i need it", "give me every single one thats due"],
    ["list every one thats due, can you do that", "list every one thats due"],
    ["tell me everything that's due this week", "tell me everything due this week"],
    ["read me the whole list of whats due, do it", "read me the whole list of whats due"],
    ["name each one thats due and dont skip any of it", "name each one thats due and dont skip any"],
    ["say them all, whats due, just do that", "say them all, whats due"],
    ["show the full list of due stuff, that's all", "show the full list of due stuff"],
    ["ugh just LIST EVERYTHING DUE. that's it.", "ugh just list everything due."],
    ["whats all due tmrw, that's it", "whats all due tmrw"],
    ["what is everything that is due friday", "what is everything due friday"],
    ["what's due? all of them. that's it", "what's due? all of them."],
    ["list them all with due dates, thats it", "list them all with due dates"],
    ["can u list everythign... no, everything due, that's it", "can u list everythign... no, everything due"],
    ["i said show me all of it, whats due", "i said show me all, whats due"],
  ];

  it.each(WHOLE)("after a list: %j", (said, plain) => {
    const expected = resolve(withList(), plain);
    expect(expected.kind).not.toBe("clarify");
    expect(resolve(withList(), said).kind).toBe(expected.kind);
  });

  it.each([
    ["with one assignment just talked about", withItem, "list everything due this week, that's it", "list everything due this week", T0 + min],
    ["with one class just talked about", withClass, "show me all of it thats due", "show me all thats due", T0 + min],
    ["when the list is old", withList, "give me the whole list of whats due, that's it", "give me the whole list of whats due", T0 + 10 * min],
  ] as const)("%s", (_name, setup, said, plain, at) => {
    const expected = resolve(setup(), plain, at);
    expect(expected.kind).not.toBe("clarify");
    expect(resolve(setup(), said, at).kind).toBe(expected.kind);
  });
});

describe("R2: a closing 'that's it' / 'that's all' does not point at an item", () => {
  const CLOSERS: Pair[] = [
    ["what's due tomorrow, that's it", "what's due tomorrow"],
    ["whats due tomorrow thats it", "whats due tomorrow"],
    ["whats due tmrw, that is it.", "whats due tmrw"],
    ["what's due this week, that's all", "what's due this week"],
    ["whats due friday that's all", "whats due friday"],
    ["what is due on monday, that is all", "what is due on monday"],
    ["WHATS DUE TODAY THATS IT!!", "whats due today"],
    ["just the due dates, that's it?", "just the due dates"],
    ["my grades, that is all", "my grades"],
    ["did i miss any deadline, that's it", "did i miss any deadline"],
    ["anything late?? thats it", "anything late??"],
  ];

  it.each(CLOSERS)("after a list: %j", (said, plain) => {
    const expected = resolve(withList(), plain);
    expect(expected.kind).not.toBe("clarify");
    expect(resolve(withList(), said).kind).toBe(expected.kind);
  });

  it.each([
    ["with one assignment just talked about", withItem, "what's due tomorrow, that's it", "what's due tomorrow", T0 + min],
    ["with one class just talked about", withClass, "whats due this week that's all", "whats due this week", T0 + min],
    ["when the list is old", withList, "what's due tomorrow, that's it", "what's due tomorrow", T0 + 10 * min],
  ] as const)("%s", (_name, setup, said, plain, at) => {
    const expected = resolve(setup(), plain, at);
    expect(expected.kind).not.toBe("clarify");
    expect(resolve(setup(), said, at).kind).toBe(expected.kind);
  });
});

describe("R3: 'none of those' answers 'Which one?' the same way 'nope' does", () => {
  const NONES = ["none of those", "none of them", "none", "neither", "neither one", "not any of those", "none of these", "None of those.", "NEITHER!", "milo, none of them"];
  const ASKED = T0 + min;
  const REPLY = T0 + 2 * min;
  const askedWhichOne = async () => {
    const c = withList();
    const r = await turn(c, "when is it due?", ASKED);
    expect(r.kind).toBe("clarify");
    return c;
  };

  it.each(NONES)("%j", async (said) => {
    const nope = await askedWhichOne();
    const expected = await turn(nope, "nope", REPLY);
    const c = await askedWhichOne();
    const r = await turn(c, said, REPLY);
    expect(r.kind).toBe(expected.kind);
    expect(held(c, REPLY)).toEqual(held(nope, REPLY));
  });
});

describe("the loop, start to finish", () => {
  it("list shown, ask for everything, 'none of those', ask again: Milo never asks 'Which one?'", async () => {
    const c = withList();
    const said = "just list everything due monday dec 28, that's it";
    const kinds: Resolution["kind"][] = [];
    const first = await turn(c, said, T0 + min);
    kinds.push(first.kind);
    if (first.kind === "clarify") kinds.push((await turn(c, "none of those", T0 + 2 * min)).kind);
    kinds.push((await turn(c, said, T0 + 3 * min)).kind);
    kinds.push((await turn(c, said, T0 + 4 * min)).kind); // the impatient repeat
    expect(kinds).not.toContain("clarify");
  });
});

describe("R4: a real pointer to one item still gets 'Which one?'", () => {
  const POINTERS = [
    "when is it due?",
    "when is it due",
    "and when is it due?",
    "is it late?",
    "is it late",
    "how many points is that worth?",
    "how many points is it",
    "what's the rubric for that one?",
    "whats the rubric for this one",
    "is that graded?",
    "is this graded",
    "when is that due",
    "when's that one due",
    "how long is it",
    "what are the instructions for it",
    "did i get feedback on that",
    "have i submitted it",
    "what does that cover",
    // the closing idiom is the only thing excused: a pointer elsewhere in the line still counts
    "when is that due, that's it",
    "is it late, thats all",
    "what's the rubric for that one, that's it",
    "how many points is it worth, that is all",
    "is that it for whats due?",
  ];

  it.each(POINTERS)("%j", (said) => {
    const r = resolve(withList(), said);
    expect(r.kind).toBe("clarify");
    expect(r.kind === "clarify" && r.text).toBe("Which one: Tide Pool Journal, Castle Siege Essay or Moon Phases Worksheet?");
  });

  it("with one assignment just talked about, 'it' still means that one", () => {
    expect(resolve(withItem(), "when is it due?")).toMatchObject({ kind: "rewrite", why: "pronoun", item: { title: "Tide Pool Journal" } });
  });

  it("the answer to 'Which one?' still runs the question", async () => {
    const c = withList();
    await turn(c, "when is it due?");
    expect(await turn(c, "the second one", T0 + 2 * min)).toMatchObject({ kind: "rewrite", why: "choice", text: "when is it due? (Castle Siege Essay (Medieval History))" });
  });

  it("'none of those' with no question from Milo resolves to nothing", () => {
    expect(resolve(withList(), "none of those")).toEqual({ kind: "none" });
    expect(resolve(makeConvo(), "neither")).toEqual({ kind: "none" });
  });
});
