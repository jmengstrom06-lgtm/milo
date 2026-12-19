// Textbook names and years must come from the printed reference (the CI bench "end to end: journal" flagged every
// textbook citation as "not in the reference list" when the AI returned names as "Hitt, M. A.", one joined string,
// or left the year out). Rule: the printed APA-style reference is the truth, the AI fields are only a fallback.
import { describe, it, expect } from "vitest";
import { cleanSpec } from "../src/main/assignmentSpec";
import { checkCitations } from "../src/main/citeCheck";
import { repairCitations } from "../src/main/citeRepair";

const HITT = "Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management: Concepts and cases (13th ed.). Cengage.";
const NELSON = "Nelson, D. L., & Quick, J. C. (2019). ORGB (6th ed.). Cengage.";

type Raw = { reference?: string; author_last_names?: unknown; year?: unknown };
const books = (textbooks: Raw[]) => cleanSpec({ title: "x", parts: [{ heading: "A", goal: "g", words: 300 }], textbooks }).textbooks;
const one = (b: Raw) => books([b])[0];

describe("textbook names are plain surnames, read from the printed reference", () => {
  it("a) clean AI output stays exactly the same", () => {
    expect(books([{ reference: HITT, author_last_names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 }, { reference: NELSON, author_last_names: ["Nelson", "Quick"], year: 2019 }])).toEqual([
      { reference: HITT, names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 },
      { reference: NELSON, names: ["Nelson", "Quick"], year: 2019 },
    ]);
  });
  it("b) names with initials become surnames, year 2020", () => {
    const b = one({ reference: HITT, author_last_names: ["Hitt, M. A.", "Ireland, R. D.", "Hoskisson, R. E."], year: 2020 });
    expect(b.names).toEqual(["Hitt", "Ireland", "Hoskisson"]);
    expect(b.year).toBe(2020);
  });
  it("c) one joined string becomes the three surnames", () => {
    expect(one({ reference: HITT, author_last_names: ["Hitt, Ireland, & Hoskisson"], year: 2020 }).names).toEqual(["Hitt", "Ireland", "Hoskisson"]);
  });
  it("d) a missing AI year is read from the reference", () => {
    expect(one({ reference: HITT, author_last_names: ["Hitt", "Ireland", "Hoskisson"] }).year).toBe(2020);
  });
  it("e) the year printed in the reference wins over a wrong AI year", () => {
    expect(one({ reference: HITT, author_last_names: ["Hitt", "Ireland", "Hoskisson"], year: 2019 }).year).toBe(2020);
  });
  it("f) no parsable author block: the AI names stay, the edition is not a year", () => {
    const ref = "Nelson & Quick, ORGB (6th ed.). Cengage.";
    const withYear = one({ reference: ref, author_last_names: ["Nelson", "Quick"], year: 2019 });
    expect(withYear.names).toEqual(["Nelson", "Quick"]);
    expect(withYear.year).toBe(2019);
    const noYear = one({ reference: ref, author_last_names: ["Nelson", "Quick"] });
    expect(noYear.names).toEqual(["Nelson", "Quick"]);
    expect(noYear.year).toBeUndefined();
  });
  it("g) hyphenated and apostrophe surnames survive", () => {
    const b = one({ reference: "O'Brien, K., & Smith-Jones, P. (2018). Leading change (2nd ed.). Wiley.", author_last_names: ["O'Brien, K.", "Smith-Jones, P."] });
    expect(b.names).toEqual(["O'Brien", "Smith-Jones"]);
    expect(b.year).toBe(2018);
  });
  it("h) entries missing a reference or names are dropped, at most 6 are kept", () => {
    expect(books([{ reference: "", author_last_names: ["Hitt"] }, { reference: HITT, author_last_names: [] }, { reference: HITT }])).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => ({ reference: `Author${i}, A. (2020). Book ${i}. Press.`, author_last_names: [`Author${i}`], year: 2020 }));
    expect(books(many)).toHaveLength(6);
  });
});

// the text the journal writes: both books cited in parentheses and in the sentence
const TEXT = "Leaders shape culture (Hitt et al., 2020). Hitt et al. (2020) argue strategy. Motivation matters (Nelson & Quick, 2019). Nelson and Quick (2019) define it.";
const bookSrcs = (b: Raw[]) => books(b).map((x) => ({ authors: x.names, year: x.year }));
const BAD_SHAPES: [string, Raw[]][] = [
  ["initials in names (b)", [{ reference: HITT, author_last_names: ["Hitt, M. A.", "Ireland, R. D.", "Hoskisson, R. E."], year: 2020 }, { reference: NELSON, author_last_names: ["Nelson, D. L.", "Quick, J. C."], year: 2019 }]],
  ["one joined string (c)", [{ reference: HITT, author_last_names: ["Hitt, Ireland, & Hoskisson"], year: 2020 }, { reference: NELSON, author_last_names: ["Nelson & Quick"], year: 2019 }]],
  ["year missing (d)", [{ reference: HITT, author_last_names: ["Hitt", "Ireland", "Hoskisson"] }, { reference: NELSON, author_last_names: ["Nelson", "Quick"] }]],
];

describe("end to end: the cleaned textbooks are known sources", () => {
  for (const [label, raw] of BAD_SHAPES) {
    it(`checkCitations finds no unknown citation: ${label}`, () => {
      expect(checkCitations([TEXT], bookSrcs(raw), "APA").unknown.map((u) => u.raw)).toEqual([]);
    });
    it(`repairCitations leaves nothing unknown: ${label}`, async () => {
      const r = await repairCitations([TEXT], [[]], bookSrcs(raw), "APA", async () => null);
      expect(r.unknown.length).toBe(0);
    });
  }
});

describe("guard: a textbook does not make every citation pass", () => {
  const good = bookSrcs([{ reference: HITT, author_last_names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 }, { reference: NELSON, author_last_names: ["Nelson", "Quick"], year: 2019 }]);
  it("a made-up author is still unknown", () => {
    const r = checkCitations([`${TEXT} Made up (Smith et al., 2020).`], good, "APA");
    expect(r.unknown.map((u) => u.name)).toEqual(["smith"]);
  });
  it("a textbook cited with the wrong year is still unknown", () => {
    const r = checkCitations(["Leaders shape culture (Hitt et al., 2018)."], good, "APA");
    expect(r.unknown.map((u) => u.name)).toEqual(["hitt"]);
  });
});
