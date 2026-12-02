import { describe, expect, it } from "vitest";
import { FIRST_MAX, REST_MAX, sentences, speechChunks } from "../src/main/speechChunks";

const words = (a: string[]) => a.join(" ").split(/\s+/);

describe("speech pieces: a short first piece so Milo starts talking fast", () => {
  it("first piece is the first sentence", () => {
    expect(speechChunks("Hey! Your stats quiz is Friday at nine thirty.")).toEqual(["Hey!", "Your stats quiz is Friday at nine thirty."]);
  });
  it("a long first sentence is cut at its first natural pause (comma)", () => {
    const c = speechChunks("Okay, so before we start on the homework let's look at problem three together, one step at a time.");
    expect(c[0].length).toBeLessThanOrEqual(FIRST_MAX);
    expect(c[0]).toBe("Okay,");
    expect(words(c)).toEqual("Okay, so before we start on the homework let's look at problem three together, one step at a time.".split(" "));
  });
  it("no comma: cuts between words (never inside a word), and keeps every word", () => {
    const s = "Your essay about the industrial revolution and its effect on cities is due tomorrow night.";
    const c = speechChunks(s);
    expect(c[0].length).toBeLessThanOrEqual(FIRST_MAX);
    expect(c[0]).toBe("Your essay about the industrial");
    expect(words(c)).toEqual(s.split(" "));
  });
  it("short first sentences stay whole", () => {
    expect(speechChunks("Okay. Let's go through problem three one step at a time.")[0]).toBe("Okay.");
  });
  it("a single huge word is never split", () => {
    const s = "Supercalifragilisticexpialidocious-and-then-some-more-letters here.";
    expect(speechChunks(s)).toEqual([s]); // no space before the limit: kept whole rather than cut inside the word
  });
  it("the rest is grouped into fuller pieces, none over the limit, every word kept in order", () => {
    const t = "Nice work. " + "That essay is due tomorrow night so let's finish the conclusion together. ".repeat(6);
    const c = speechChunks(t);
    expect(c[0]).toBe("Nice work.");
    expect(c.slice(1).every((x) => x.length <= REST_MAX)).toBe(true);
    expect(c.length).toBeLessThan(sentences(t).length);
    expect(words(c)).toEqual(t.trim().split(/\s+/));
  });
  it("text without a final period and empty text", () => {
    expect(speechChunks("just this")).toEqual(["just this"]);
    expect(speechChunks("   ")).toEqual([]);
  });
});
