// Re-review of #142 (B1, B2): is this a BOOK? The book builder researches published works on the web, so it only runs
// on a strong signal (a book word, "by <a person>", a quoted title, or a research box whose topic passes the same
// test). A bare title-like phrase is a weak signal: Milo asks with one tap instead of guessing, and nothing runs until
// the student taps. Anything else stays with Milo's existing Notes / Study feature.
import { describe, expect, it } from "vitest";
import { bookChoice, bookSignal, workTitle } from "../src/main/makeAsk";
import { steerMake, type Route, type RouteCtx } from "../src/main/brain";
import { research, type ResearchEvent } from "../src/main/research";

const CITIZEN_TOPIC = "Citizen: An American Lyric by Claudia Rankine, and whether Milo could create a detailed study guide for it";
const open = (topic: string): RouteCtx => ({ researchOpen: true, researchTopic: topic });
const KIT: Route = { kind: "kit", app: "notes", request: "x" };

describe("bookSignal", () => {
  it("strong: a book word, 'by <a person>', a quoted title", () => {
    for (const s of [
      "i need a detailed study guide that dives into the book chapter by chapter",
      "make me a study guide for the novel we're reading",
      "study guide for the play Hamlet",
      "make a study guide for this poem",
      "study guide for her memoir",
      "make me a study guide for Beloved by Toni Morrison",
      "make me a study guide for beloved by toni morrison",
      'write a study guide for "Things Fall Apart"',
      "write a study guide for “Things Fall Apart”",
    ])
      expect(bookSignal(s).level, s).toBe("strong");
  });
  it("'by' a date or time is not an author", () => {
    for (const s of ["make me a study guide by next friday", "i need a study guide by tomorrow", "study guide by monday please", "make a study guide by the end of the week", "study guide by 5pm"]) expect(bookSignal(s).level, s).not.toBe("strong");
    expect(bookSignal("make me a study guide by next friday").level).toBe("none");
  });
  it("school subjects and the student's own stuff are not books", () => {
    for (const s of ["study guide for Organic Chemistry", "make me a study guide for Cell Biology", "study guide for Social Psychology", "make me a study guide for my stamp collection", "make me a study guide for chapter 3 of my bio notes", "make me a study guide for the final exam in stats"])
      expect(bookSignal(s).level, s).toBe("none");
  });
  it("weak: a bare title-like phrase, any capitalization (Milo asks, never guesses)", () => {
    for (const [s, title] of [
      ["study guide for World War II", "World War II"],
      ["make me a study guide for the Spanish Civil War", "the Spanish Civil War"],
      ["study guide for Supply and Demand", "Supply and Demand"],
      ["study guide for Citizen", "Citizen"],
      ["make me a study guide for Beloved", "Beloved"],
      ["make a study guide for Hamlet", "Hamlet"],
      ["study guide for of mice and men, every chapter, go", "of mice and men"],
      ["make me a study guide for citizen", "citizen"],
    ])
      expect(bookSignal(s), s).toEqual({ level: "weak", title });
  });
  it("an open research box counts only if its topic is itself a book (same test)", () => {
    expect(bookSignal("make me a detailed study guide for it", CITIZEN_TOPIC).level).toBe("strong");
    expect(bookSignal("i need a detailed study guide go", CITIZEN_TOPIC).level).toBe("strong");
    expect(bookSignal("make me a study guide for it", "How does photosynthesis work?").level).toBe("none");
    expect(bookSignal("make me a study guide for it", "What caused the French Revolution?").level).toBe("none");
    // a different subject named while the book is open: that subject decides
    expect(bookSignal("make me a study guide for photosynthesis", CITIZEN_TOPIC).level).toBe("weak");
  });
  it("bookChoice: one tap each way, and only the book button runs the builder", () => {
    const c = bookChoice("World War II");
    expect(c.question).toBe("Is World War II a book?");
    expect(c.choices.map((x) => x.label)).toEqual(["Chapter-by-chapter book guide", "Study guide from my class stuff"]);
    expect(bookSignal(c.choices[0].say).level).toBe("strong");
    expect(bookSignal(c.choices[1].say).level).toBe("none");
    for (const x of [c.question, ...c.choices.map((y) => y.label + y.say)]) expect(x).not.toMatch(/[—–]/);
  });
});

describe("workTitle", () => {
  it("colon titles and the real research questions", () => {
    expect(workTitle("make me a study guide for Citizen: An American Lyric")).toBe("Citizen: An American Lyric");
    expect(workTitle(CITIZEN_TOPIC)).toBe("Citizen: An American Lyric by Claudia Rankine");
    expect(workTitle("Citizen: An American Lyric- do some research on this book and tell me whether you could create me a detailed study guide for it")).toBe("Citizen: An American Lyric");
    expect(workTitle("Create a detailed chapter-by-chapter study guide for Citizen: An American Lyric by Claudia Rankine, covering all the characters and events in the book")).toBe("Citizen: An American Lyric by Claudia Rankine");
    expect(workTitle("make me a study guide for The Great Gatsby")).toBe("The Great Gatsby");
    expect(workTitle('a study guide for "Things Fall Apart"')).toBe("Things Fall Apart");
    expect(workTitle("make a detailed study guide for it")).toBeNull();
    expect(workTitle("what happens in each section?")).toBeNull();
  });
});

describe("steerMake with the book test (B1, B2)", () => {
  it("false positives never reach the book builder", () => {
    for (const s of ["study guide for Organic Chemistry", "make me a study guide for Cell Biology", "study guide for World War II", "make me a study guide for the Spanish Civil War", "study guide for Supply and Demand", "study guide for Social Psychology", "make me a study guide by next friday", "make me a study guide for my stamp collection"])
      for (const rt of [{ kind: "research" }, { kind: "chat" }, { kind: "guide" }, { kind: "kit", app: "study" }, { kind: "look" }] as Route[]) expect(steerMake(rt, s).kind, `${s} from ${rt.kind}`).not.toBe("guide");
  });
  it("no signal: the existing feature, unchanged", () => {
    for (const s of ["study guide for Organic Chemistry", "make me a study guide by next friday", "make me a study guide for my stamp collection"]) {
      expect(steerMake(KIT, s), s).toEqual(KIT);
      expect(steerMake({ kind: "research" }, s), s).toMatchObject({ kind: "kit", app: "notes" });
    }
  });
  it("weak signal: a one-tap choice instead of a guess (an ask, which only shows buttons)", () => {
    for (const [s, title] of [["study guide for Citizen", "Citizen"], ["make me a study guide for Beloved", "Beloved"], ["make a study guide for Hamlet", "Hamlet"], ["study guide for World War II", "World War II"], ["make me a study guide for citizen", "citizen"]]) {
      for (const rt of [{ kind: "research" }, { kind: "chat" }, { kind: "guide" }, KIT] as Route[]) {
        const got = steerMake(rt, s);
        expect(got.kind, `${s} from ${rt.kind}`).toBe("ask");
        expect(got.question).toBe(`Is ${title} a book?`);
        expect(got.choices).toEqual(bookChoice(title).choices);
      }
    }
  });
  it("strong signal: the book builder", () => {
    for (const s of ["make me a study guide for Beloved by Toni Morrison", "study guide for the play Hamlet", 'write a study guide for "Things Fall Apart"', "make a chapter by chapter study guide for the book 1984"])
      for (const rt of [{ kind: "research" }, { kind: "chat" }, { kind: "guide" }, KIT] as Route[]) expect(steerMake(rt, s).kind, `${s} from ${rt.kind}`).toBe("guide");
    expect(steerMake({ kind: "research", followUp: true }, "i need a detailed study guide that dives into the book chapter by chapter. go", open(CITIZEN_TOPIC)).kind).toBe("guide");
    expect(steerMake({ kind: "chat" }, "make a detailed study guide for it", open(CITIZEN_TOPIC))).toMatchObject({ kind: "guide", about: CITIZEN_TOPIC });
  });
  it("B2: research open on photosynthesis or the French Revolution: 'a study guide for it' is the existing feature", () => {
    for (const topic of ["How does photosynthesis work?", "What caused the French Revolution?"]) {
      for (const s of ["make me a study guide for it", "make me a detailed study guide"]) {
        const got = steerMake({ kind: "research", followUp: true }, s, open(topic));
        expect(got.kind, `${s} / ${topic}`).toBe("kit");
        expect(got.app).toBe("notes");
      }
      expect(steerMake({ kind: "chat" }, "ok do it", open(`${topic} and could you make a study guide`)).kind).not.toBe("guide");
    }
    expect(steerMake({ kind: "research" }, "make me a study guide for photosynthesis", open("How does photosynthesis work?")).kind).toBe("ask");
  });
  it("B2 in the research box: the same book test decides the handoff", async () => {
    const run = async (q: string, history: { q: string; a: string }[] = []) => {
      const ev: ResearchEvent[] = [];
      await research(q, (e) => ev.push(e), undefined, history);
      return ev[0] as Extract<ResearchEvent, { type: "handoff" }>;
    };
    expect(await run("make me a study guide for it", [{ q: "How does photosynthesis work?", a: "Light." }])).toMatchObject({ when: "route" });
    expect((await run("make me a study guide for it", [{ q: "How does photosynthesis work?", a: "Light." }])).ask).toBeUndefined();
    expect(await run("make me a study guide for it", [{ q: CITIZEN_TOPIC, a: "A 2014 book." }])).toMatchObject({ when: "before" });
    const weak = await run("make me a study guide for Hamlet");
    expect(weak).toMatchObject({ when: "route", ask: bookChoice("Hamlet") });
  });
});
