// Where a result goes: "save it to my notes", "in the chat", "on my screen" (landing.ts).
import { describe, expect, it } from "vitest";
import { forScreen, makes, readAt, saveInClass, takeLanding } from "../src/renderer/landing";

describe("takeLanding: the ask, and where it goes", () => {
  const rows: [string, string, string, string, string?][] = [
    // Jake's own lines
    ["make me an image of the water cycle and save it to my notes", "make me an image of the water cycle", "notes", ""],
    ["make me an image of supply and demand and save it to project notes", "make me an image of supply and demand", "notes", ""],
    ["draw me a cell and paste it in the chat", "draw me a cell", "", "chat"],
    // notes
    ["draw the krebs cycle, then save it to my notes", "draw the krebs cycle", "notes", ""],
    ["Make a table of the amino acids. Save it in my notes.", "Make a table of the amino acids", "notes", ""],
    ["graph y = x^2 and put it in my biology notes", "graph y = x^2", "notes", "", "biology"],
    ["explain osmosis and add that to my notes please", "explain osmosis", "notes", ""],
    ["can you draw a cell for me", "can you draw a cell for me", "", ""],
    ["explain osmosis and add that to my notes", "explain osmosis", "notes", ""],
    ["now save it to my notes", "", "notes", ""],
    ["save it", "", "class", ""],
    ["save that for later", "", "class", ""],
    ["draw a neuron and save it to my library", "draw a neuron", "class", ""],
    ["draw a neuron and save it to my cell biology class", "draw a neuron", "class", "", "cell biology"],
    // screen
    ["draw a neuron and put it on my screen", "draw a neuron", "", "screen"],
    ["put that on my screen", "", "", "screen"],
    ["show me the krebs cycle on my screen", "show me the krebs cycle", "", "screen"],
    ["draw a neuron on my own screen and save it to my notes", "draw a neuron", "notes", "screen"],
    // chat
    ["make a graph of sine right here in the chat", "make a graph of sine", "", "chat"],
    ["make a graph of sine in the chat", "make a graph of sine", "", "chat"],
    // the box on a class page adds its class
    ["draw a neuron and save it to my notes (for Cell Biology)", "draw a neuron (for Cell Biology)", "notes", ""],
    // said the way people say it (fresh review)
    ["yes save it to my notes", "", "notes", ""],
    ["perfect, save that to my notes", "", "notes", ""],
    ["i want you to save it to my notes", "", "notes", ""],
    ["great now put that on my screen", "", "", "screen"],
    ["put it on my screen and save it to my notes", "", "notes", "screen"],
    ["draw a cell but don't save it to my notes", "draw a cell but don't save it to my notes", "", ""],
    ["draw a cell and don't put it on my screen", "draw a cell and don't put it on my screen", "", ""],
    ["show me how to save it in my notes", "show me how to save it in my notes", "", ""],
    ["explain why romans put it on the board", "explain why romans put it on the board", "", ""],
    ["explain why romans built roads and save it to my notes", "explain why romans built roads", "notes", ""],
    ["actually save it to my notes", "", "notes", ""],
    ["I'd like you to save it to my notes", "", "notes", ""],
    ["looks good save it to my notes", "", "notes", ""],
    ["explain how enzymes work save it to my notes", "explain how enzymes work", "notes", ""],
    ["save it to my desktop folder", "save it to my desktop folder", "", ""],
    ["draw a neuron save it to my notes", "draw a neuron", "notes", ""],
    // left alone
    ["explain this on my screen", "explain this on my screen", "", ""],
    ["explain what's on my screen", "explain what's on my screen", "", ""],
    ["make flashcards from what is on my screen", "make flashcards from what is on my screen", "", ""],
    ["save it to my apple notes", "save it to my apple notes", "", ""],
    ["what are my notes on enzymes", "what are my notes on enzymes", "", ""],
    ["how do I save money", "how do I save money", "", ""],
    ["open my notes", "open my notes", "", ""],
    ["add my essay to the calendar", "add my essay to the calendar", "", ""],
  ];
  for (const [said, text, keep, to, keepIn = ""] of rows)
    it(said, () => {
      const l = takeLanding(said);
      expect({ keep: l.keep, to: l.to }).toEqual({ keep, to });
      expect(l.text).toBe(text);
      if (keepIn) expect(l.keepIn.toLowerCase()).toBe(keepIn);
    });
  it("never loops or throws on odd words", () => {
    for (const s of ["", "   ", "save", "and and and", "it ".repeat(4000), "save it to ".repeat(800), "(for X)"]) {
      const at = performance.now();
      takeLanding(s);
      expect(performance.now() - at, s.slice(0, 20)).toBeLessThan(1500);
    }
  });
});

describe("saveInClass", () => {
  it.each([["save it to ethics", "ethics", ""], ["file that under my cell biology class", "cell biology", ""], ["actually save this in Stats.", "Stats", ""], ["draw a graph of supply and demand and save it to statistics", "statistics", "draw a graph of supply and demand"]])("%s", (said, cls, rest) => expect(saveInClass(said)).toEqual({ cls, rest }));
  it.each(["what is ethics", "don't save it to biology", "should I save it to statistics", "how do I save it to ethics"])("not: %s", (said) => expect(saveInClass(said)).toBeNull());
});

describe("forScreen: what their own open screen does itself", () => {
  const rows: [string, string | null][] = [
    ["draw me a diagram of the heart", "ask"],
    ["show me how a derivative works", "ask"],
    ["teach me supply and demand", "teach"],
    ["walk me through mitosis", "teach"],
    ["make flashcards on enzymes", "cards"],
    ["quiz me on chapter 4", "quiz"],
    ["make me a practice quiz on enzymes", "quiz"],
    ["make me a study guide on mitosis", "guide"],
    ["make a table comparing mitosis and meiosis", "any"],
    // graded or elsewhere: never on a study screen
    ["write my essay", null],
    ["make my homework", null],
    ["do my homework", null],
    ["give me my grades", null],
    ["make a google doc about mitosis", null],
    ["show me my calendar", null],
    ["what is mitosis", null],
    ["show me the weather", null],
    ["show me my last sketch", null],
    ["create a new class", null],
    ["write my lab report", null],
    ["", null],
  ];
  it.each(rows)("%s", (said, how) => expect(forScreen(said)?.how ?? null).toBe(how));
  it("keeps what a set is about", () => {
    expect(forScreen("make flashcards on enzymes")!.text).toBe("enzymes");
    expect(forScreen("quiz me")!.text).toBe("");
  });
});

describe("makes, readAt", () => {
  it.each([["can you draw a cell", true], ["please make me a table", true], ["what is a cell", false], ["open my notes", false]])("%s", (t, y) => expect(makes(t)).toBe(y));
  it("believes only a usable place", () => {
    expect(readAt(null)).toBeNull();
    expect(readAt({ place: 4 })).toBeNull();
    expect(readAt({ place: "class", classId: "c1", className: "Bio", screen: { id: "s1", className: "Bio" } })).toEqual({ place: "class", classId: "c1", className: "Bio", screen: { id: "s1", className: "Bio" } });
    expect(readAt({ place: "class", screen: {} })!.screen).toBeNull();
  });
});
