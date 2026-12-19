// Follow-ups to "answered means every question answered" (#191):
//   F1 junk answers ("idk", "n/a", "?", only punctuation) do not count as answered, so the writer keeps a [YOUR EXAMPLE] spot
//   F2 a question's part label matches a part by WHOLE number only ("Topic entry 10" is not part 1)
import { describe, expect, it } from "vitest";
import { cleanSpec } from "../src/main/assignmentSpec";
import { experienceFor, fullyAnswered } from "../src/main/assignmentWriter";

const part = (heading: string) => ({ heading, goal: "reflect", words: 60, components: [], sources: 0, experience: true });
const specOf = (headings: string[], questions: { id: string; part: string }[]) =>
  cleanSpec({
    title: "Reflection",
    style: "APA",
    total_words: 60 * headings.length,
    parts: headings.map(part),
    source_rule: { min_total: 0, per_part: 0, scholarly: false },
    questions: questions.map((q) => ({ ...q, question: `Question ${q.id}?`, hint: "" })),
  });

describe("F1: junk answers do not count as answered", () => {
  const JUNK = ["idk", "IDK", "I don't know", "i dont know", "I don’t know", "n/a", "N/A", "na", "NA", "none", "None.", "no", "No", "skip", "Skip!", "?", "??", "-", "--", ".", "...", "  ", "!?", " - . ", "—"];
  for (const junk of JUNK) {
    it(`"${junk}" is not an answer`, () => {
      const s = specOf(["Reflection"], [{ id: "q1", part: "Reflection" }]);
      expect(fullyAnswered(s, { q1: junk }, "Reflection", 0)).toBe(false);
      expect(experienceFor(s, { q1: junk }, "Reflection", 0)).toBe("");
    });
  }

  it("a junk item inside a list answer does not count either", () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "Reflection" }]);
    expect(fullyAnswered(s, { q1: ["idk"] }, "Reflection", 0)).toBe(false);
    expect(fullyAnswered(s, { q1: ["n/a", "?"] }, "Reflection", 0)).toBe(false);
  });

  it("a part with one real answer and one junk answer is not fully answered, and only the real one is passed on", () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "Reflection" }, { id: "q2", part: "Reflection" }]);
    const a = { q1: "my cat died", q2: "idk" };
    expect(fullyAnswered(s, a, "Reflection", 0)).toBe(false);
    expect(experienceFor(s, a, "Reflection", 0)).toBe("my cat died");
  });

  it("guard: real short answers still count", () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "Reflection" }]);
    for (const real of ["my cat died", "yes", "Nokia", "I know a lot about it", "none of my group showed up", "no one helped me", "42", "I work at Dell"]) {
      expect(fullyAnswered(s, { q1: real }, "Reflection", 0), real).toBe(true);
      expect(experienceFor(s, { q1: real }, "Reflection", 0), real).toBe(real);
    }
  });

  it("guard: a blank answer is still not answered", () => {
    const s = specOf(["Reflection"], [{ id: "q1", part: "Reflection" }]);
    expect(fullyAnswered(s, { q1: "" }, "Reflection", 0)).toBe(false);
    expect(fullyAnswered(s, {}, "Reflection", 0)).toBe(false);
  });
});

describe("F2: the part number in a question's label matches whole numbers only", () => {
  const heads = ["Intro", "Body", "Third"];
  const exp = (label: string, i: number) => {
    const s = specOf(heads, [{ id: "q1", part: label }]);
    return experienceFor(s, { q1: "REAL ANSWER" }, heads[i], i);
  };

  it('"Topic entry 10" is not part 1', () => {
    expect(exp("Topic entry 10", 0)).toBe("");
  });
  it('"Week 2" is part 2 only, not part 1 or 3', () => {
    expect(exp("Week 2", 1)).toBe("REAL ANSWER");
    expect(exp("Week 2", 0)).toBe("");
    expect(exp("Week 2", 2)).toBe("");
  });
  it('"Part 12" is not part 1 and not part 2', () => {
    expect(exp("Part 12", 0)).toBe("");
    expect(exp("Part 12", 1)).toBe("");
  });
  it('"Entry 21" is not part 1 or 2', () => {
    expect(exp("Entry 21", 0)).toBe("");
    expect(exp("Entry 21", 1)).toBe("");
  });
  it("fullyAnswered follows the same whole-number rule", () => {
    const s = specOf(heads, [{ id: "q1", part: "Topic entry 10" }]);
    expect(fullyAnswered(s, { q1: "REAL ANSWER" }, "Intro", 0)).toBe(false);
  });

  it("guard: labels that matched correctly before still match", () => {
    expect(exp("Part 1", 0)).toBe("REAL ANSWER");
    expect(exp("Topic 3", 2)).toBe("REAL ANSWER");
    expect(exp("Topic 2 (OB): Motivation", 1)).toBe("REAL ANSWER");
    expect(exp("1", 0)).toBe("REAL ANSWER");
    expect(exp("Entry 1:", 0)).toBe("REAL ANSWER");
    expect(exp("(2)", 1)).toBe("REAL ANSWER");
    expect(exp("Parts 1 and 2", 0)).toBe("REAL ANSWER");
    expect(exp("Parts 1 and 2", 1)).toBe("REAL ANSWER");
    expect(exp("Parts 1 and 2", 2)).toBe("");
  });
  it("a longer number matches only the part with that number", () => {
    const hs = Array.from({ length: 12 }, (_, i) => `H${i}`);
    const s = specOf(hs, [{ id: "q1", part: "Part 12" }]);
    expect(experienceFor(s, { q1: "REAL" }, "H11", 11)).toBe("REAL");
    expect(experienceFor(s, { q1: "REAL" }, "H0", 0)).toBe("");
    expect(experienceFor(s, { q1: "REAL" }, "H1", 1)).toBe("");
  });
  it("guard: heading and 'all' matches are unchanged", () => {
    const s = specOf(heads, [{ id: "q1", part: "all" }, { id: "q2", part: "Body" }]);
    expect(experienceFor(s, { q1: "A", q2: "B" }, "Body", 1)).toBe("A\n\nB");
    expect(experienceFor(s, { q1: "A", q2: "B" }, "Intro", 0)).toBe("A");
  });
});
