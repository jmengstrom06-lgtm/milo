import { describe, expect, it } from "vitest";
import { FIRST_MAX, REST_MAX, SECOND_MIN, sentences, speechChunks } from "../src/main/speechChunks";
const ORPHAN = 15; // a sentence this little over the limit stays whole

const words = (a: string[]) => a.join(" ").split(/\s+/);

describe("speech pieces: a short first piece so Milo starts talking fast", () => {
  it("first piece is the first sentence", () => {
    expect(speechChunks("Hey! Your stats quiz is Friday at nine thirty.")[0]).toBe("Hey!");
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
  it("later pieces stay short (a slow Mac keeps up), ramp up from the first, and keep every word in order", () => {
    const t = "Nice work. " + "That essay is due tomorrow night so let's finish the conclusion together, then rest. ".repeat(6);
    const c = speechChunks(t);
    expect(c[0]).toBe("Nice work.");
    expect(c[1].length).toBeLessThanOrEqual(Math.max(2 * c[0].length, SECOND_MIN) + ORPHAN);
    expect(c.slice(1).every((x) => x.length <= REST_MAX + ORPHAN)).toBe(true);
    expect(words(c)).toEqual(t.trim().split(/\s+/));
  });
  it("short sentences are grouped up to the limit", () => {
    const t = "Hi there. Ready? Let's go. One. Two. Three. Four. Five. Six. Seven.";
    const c = speechChunks(t);
    expect(c.length).toBeLessThan(sentences(t).length);
    expect(words(c)).toEqual(t.split(" "));
  });
  it("a tiny first piece doesn't turn the second into a fragment", () => {
    expect(speechChunks("Hey! Your stats quiz is Friday at nine thirty.")).toEqual(["Hey!", "Your stats quiz is Friday at nine thirty."]);
  });
  it("no piece is ever cut inside a word", () => {
    const t = "Photosynthesis converts electromagnetic radiation into chemical energy, specifically glucose, within chloroplasts of plant cells everywhere.";
    const all = new Set(t.split(" "));
    for (const piece of speechChunks(t)) for (const w of piece.split(" ")) expect(all.has(w)).toBe(true);
  });
  it("text without a final period and empty text", () => {
    expect(speechChunks("just this")).toEqual(["just this"]);
    expect(speechChunks("   ")).toEqual([]);
  });
});
