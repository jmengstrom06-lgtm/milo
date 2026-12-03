// "Make me a detailed study guide" (Dec 3 2026, Jake's log): with the research box open on Citizen: An American
// Lyric, "i need a detailed study guide that dives into the book chapter by chapter ... go" went to the research box
// as a follow-up, which answered "Here is a compact chapter map of Citizen, because the full chapter-by-chapter guide
// doesn't fit this format". A request to MAKE something goes to the study-guide builder, research box open or not.
import { describe, expect, it } from "vitest";
import { cutDown, goAhead, makeAsk } from "../src/main/makeAsk";
import { steerMake, type Route, type RouteCtx } from "../src/main/brain";

const JAKE_1 = "Citizen: An American Lyric- do some research on this book and tell me whether you could create me a detailed study guide for it";
const JAKE_2 = "i need a detailed study guide that dives into the book chapter by chapter. this study guide shopuld teach me about all the charaters and events throught the book go";
const CITIZEN: RouteCtx = { researchOpen: true, researchTopic: "Citizen: An American Lyric by Claudia Rankine, and whether Milo could create a detailed study guide for it" };
const RESEARCH_FOLLOW_UP: Route = { kind: "research", followUp: true, question: "Create a detailed chapter-by-chapter study guide for Citizen: An American Lyric by Claudia Rankine, covering all the characters and events in the book" };

describe("makeAsk: an explicit request to make study material", () => {
  it("Jake's exact words are a request for a detailed study guide", () => {
    expect(makeAsk(JAKE_2)).toEqual({ what: "guide", detailed: true, fromScreen: false });
    // the router's own cleaned-up question, as the research box got it
    expect(makeAsk(RESEARCH_FOLLOW_UP.question!)?.what).toBe("guide");
  });
  it("any wording of make / create / build / write / need a study guide", () => {
    for (const s of [
      "make me a study guide for The Great Gatsby",
      "create a detailed study guide for it",
      "can you build me a study guide on the French Revolution",
      "write me a study guide for this book",
      "study guide for Citizen, chapter by chapter, go",
      "a detailed study guide for it",
      "could you put together a review sheet for my bio final",
      "i want a chapter by chapter breakdown of the odyssey",
      "Make a study guide that goes through every chapter",
      "ok now make the study guide",
    ])
      expect(makeAsk(s)?.what, s).toBe("guide");
  });
  it("notes, flashcards and practice tests too", () => {
    expect(makeAsk("make me detailed notes on the book")?.what).toBe("notes");
    expect(makeAsk("can you make flashcards for this book")?.what).toBe("cards");
    expect(makeAsk("make me a practice test on it")?.what).toBe("test");
  });
  it("material on the screen is marked, so the reading path keeps it", () => {
    expect(makeAsk("make notes from this chapter")?.fromScreen).toBe(true);
    expect(makeAsk("make me a study guide from this reading")?.fromScreen).toBe(true);
    expect(makeAsk("write me a study guide for this book")?.fromScreen).toBe(false);
  });
  it("questions, and a study guide that already exists, are not a request to make one", () => {
    for (const s of [
      JAKE_1, // asks WHETHER Milo could: research answers that (it did, correctly)
      "fill in my study guide",
      "do one through thirteen on my study guide",
      "teach me lab 2 on my study guide",
      "go through my study guide",
      "i need help with my study guide",
      "whats the answer to number 5 on the practice final",
      "what is a study guide",
      "how do i make a good study guide",
      "who wrote it?",
      "what are the main themes of the book?",
      "make a note that my bio exam is on friday",
      "add to my notes that the exam is friday",
      "what did I write in my notes about z-scores",
      "open your notes",
      "open my flashcards",
      "quiz me on my stats notes",
    ])
      expect(makeAsk(s), s).toBeNull();
  });
  it("goAhead: 'ok do it' after Milo offered to build one", () => {
    for (const s of ["ok do it", "yes build it", "go ahead", "yeah make it", "Okay, let's do it."]) expect(goAhead(s), s).toBe(true);
    for (const s of ["who wrote it", "do it in Chrome", "what is it about"]) expect(goAhead(s), s).toBe(false);
  });
  it("cutDown: spots an answer cut down 'because it doesn't fit this format'", () => {
    expect(cutDown("Here is a compact chapter map of Citizen, because the full chapter-by-chapter guide doesn't fit this format.")).toBe(true);
    expect(cutDown("A full guide is too long for this format, so here are the basics.")).toBe(true);
    expect(cutDown("Citizen: An American Lyric is a 2014 book-length poem by Claudia Rankine.")).toBe(false);
  });
});

describe("steerMake: the router never sends a make-request to the research box", () => {
  it("Jake's Dec 3 turn: research follow-up -> the study-guide builder, about the open research topic", () => {
    const rt = steerMake(RESEARCH_FOLLOW_UP, JAKE_2, CITIZEN);
    expect(rt.kind).toBe("guide");
    expect(rt.what).toBe("guide");
    expect(rt.about).toMatch(/Citizen/);
    expect(rt.request).toBe(JAKE_2);
  });
  it("with no research box open too", () => {
    expect(steerMake({ kind: "research", question: "study guide for Gatsby" }, "make me a detailed study guide for The Great Gatsby").kind).toBe("guide");
    expect(steerMake({ kind: "chat" }, "make me a detailed study guide for The Great Gatsby").kind).toBe("guide");
    // a study guide is not a Study-app problem set or a one-line note
    expect(steerMake({ kind: "kit", app: "study", request: "study guide for gatsby" }, "make me a study guide for The Great Gatsby").kind).toBe("guide");
    expect(steerMake({ kind: "look", mode: "do" }, "build me a study guide on the French Revolution").kind).toBe("guide");
  });
  it("flashcards / a practice test / notes about the book in the research box go to the builder", () => {
    for (const s of ["can you make flashcards for this book", "make me a practice test on it", "make me detailed notes on the book"]) {
      const rt = steerMake({ kind: "research", followUp: true }, s, CITIZEN);
      expect(rt.kind, s).toBe("guide");
      expect(rt.about, s).toMatch(/Citizen/);
    }
  });
  it("'ok do it' after Milo said he could build the study guide", () => {
    expect(steerMake({ kind: "chat" }, "ok do it", CITIZEN).kind).toBe("guide");
    // nothing about a study guide in play: left alone
    expect(steerMake({ kind: "chat" }, "ok do it", { researchOpen: true, researchTopic: "Who is Usman Nurmagomedov?" }).kind).toBe("chat");
  });
  it("questions in the research box stay research", () => {
    for (const s of ["who wrote it?", "what are the main themes of the book?", "is there a chapter about Serena Williams?", JAKE_1]) {
      const rt: Route = { kind: "research", followUp: true, question: s };
      expect(steerMake(rt, s, CITIZEN), s).toEqual(rt);
    }
  });
  it("leaves Milo's own apps and the reading path alone", () => {
    const kit: Route = { kind: "kit", app: "study", request: "flashcards for bio" };
    expect(steerMake(kit, "make me flashcards for bio")).toEqual(kit);
    const reading: Route = { kind: "reading" };
    expect(steerMake(reading, "make notes from this chapter")).toEqual(reading);
    expect(steerMake({ kind: "chat" }, "make notes from this chapter").kind).toBe("chat");
    const inApp: Route = { kind: "in_app", request: "make me flashcards on this instead" };
    expect(steerMake(inApp, "make me flashcards on this instead")).toEqual(inApp);
    const sweep: Route = { kind: "sweep" };
    expect(steerMake(sweep, "fill in my study guide")).toEqual(sweep);
  });
  it("a guide pick for flashcards on a class topic goes back to the Study app", () => {
    expect(steerMake({ kind: "guide", what: "cards" }, "make me flashcards for bio")).toMatchObject({ kind: "kit", app: "study" });
    expect(steerMake({ kind: "guide", what: "notes" }, "make notes on mitosis")).toMatchObject({ kind: "kit", app: "notes" });
    // but a study guide, or anything about the book being researched, is the builder's
    expect(steerMake({ kind: "guide" }, "make me a study guide for bio").kind).toBe("guide");
    expect(steerMake({ kind: "guide", what: "cards" }, "make flashcards for it", CITIZEN).kind).toBe("guide");
  });
  it("a router failure is never steered (the app's safe fallback decides)", () => {
    const failed: Route = { kind: "chat", failed: true };
    expect(steerMake(failed, JAKE_2, CITIZEN)).toEqual(failed);
  });
});
