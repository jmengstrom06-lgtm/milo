import { describe, expect, it } from "vitest";
import { ignoreAsBackground, looksLikeBackground } from "../src/renderer/decide";
import { OpeningAsk } from "../src/main/lessonParts";

// Dec 6 real run: "This is problem 39, parts A to D. Want me to teach it, or do it and show my work?" then the
// student said "Teach it, please." with no "Milo". It was dropped as background and he had to click.
const line = { direct: true, pushToTalk: false, forced: false, heardWake: false, goAhead: false, pending: false, addressed: false, justWoke: false };
const ASK = "Want me to teach it, or do it and show my work?";

describe("an answer to his teach-or-do question is never room talk", () => {
  it("the Dec 6 line looks like background on its own (why it was dropped)", () => {
    expect(looksLikeBackground("Teach it, please.")).toBe(true);
  });
  for (const said of ["Teach it, please.", "Teach it.", "Teach me please.", "Do it for me.", "Explain it."]) {
    it(`"${said}" right after the question reaches him`, () => {
      const o = new OpeningAsk();
      o.set("Help me with this.", ASK, 1000);
      const answering = o.answers(said, 10_000);
      expect(answering).toBe(true);
      expect(ignoreAsBackground(said, { ...line, answering })).toBe(false);
    });
  }
  it("with no question pending, short room talk is still let go", () => {
    const o = new OpeningAsk();
    const answering = o.answers("Teach it, please.", 10_000);
    expect(answering).toBe(false);
    expect(ignoreAsBackground("Teach it, please.", { ...line, answering })).toBe(true);
  });
  it("the question expires: a minute later it is room talk again", () => {
    const o = new OpeningAsk();
    o.set("Help me with this.", ASK, 0);
    expect(o.answers("Teach it, please.", 61_000)).toBe(false);
  });
  it("lines that were never filtered stay that way", () => {
    expect(ignoreAsBackground("ok", { ...line, pushToTalk: true, answering: false })).toBe(false);
    expect(ignoreAsBackground("ok", { ...line, addressed: true, answering: false })).toBe(false);
    expect(ignoreAsBackground("ok", { ...line, direct: false, answering: false })).toBe(false);
  });
});
