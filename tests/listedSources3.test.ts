import { describe, expect, it } from "vitest";
import * as spec from "../src/main/assignmentSpec";
import { checkCitations } from "../src/main/citeCheck";

// After the review of 7adc48a (Dec 24). A sample reference in the same paragraph as a cue was printed in the student's
// References as a course book. Any word for "example", "sample" or "looks like" between the cue and the reference: not read.
const SMITH = "Smith, J. A. (2018). Managing people at work. Pearson.";
const CUE = "Sources: use the course textbook and at least four peer-reviewed articles. All sources go on an APA reference page.";
const refs = (t: string) => spec.textbooksInBrief(t).map((b) => b.reference);

describe("a sample reference near a cue is no course book", () => {
  it.each([
    "Example reference:", "Here is an example of a correctly written book reference:", "Example APA reference for a book:", "Examples of references:", "(Example)", "Sample APA reference:",
    "Your references should look like:", "A book entry looks like this:", "An example is", "EXAMPLE:", "Sample entry:", "A model reference:",
  ])("%s", (lead) => {
    expect(refs(`${CUE} ${lead} ${SMITH}`)).toEqual([]);
    expect(refs(`Required textbook: see the syllabus.\n${CUE}\n${lead} ${SMITH}`)).toEqual([]);
  });
  it("the citation of it is still flagged", () => {
    const books = spec.withBriefTextbooks([], `${CUE} Example reference: ${SMITH}`);
    expect(checkCitations(["Managers matter (Smith, 2018)."], books.map((b) => ({ authors: b.names, year: b.year })), "APA").unknown).toHaveLength(1);
  });
  it("a real book in front of a sample is still read, the sample is not", () => {
    const real = "Robbins, S. P., & Judge, T. A. (2019). Organizational behavior (18th ed.). Pearson.";
    expect(refs(`Required text: ${real} Example reference: ${SMITH}`)).toEqual([real]);
  });
  it("'Sample' or 'Example' inside a real title takes nothing away", () => {
    const b = "Lohr, S. L. (2019). Sampling: Design and analysis (2nd ed.). CRC Press.";
    expect(refs(`Required text: ${b}`)).toEqual([b]);
    const c = "Hill, R. (2017). Statistics by example. Wiley.";
    expect(refs(`Required text: ${c}`)).toEqual([c]);
  });
});
describe("no glued tail and no double", () => {
  const P = "Robbins, S. P., & Judge, T. A. (2019). Organizational behavior (18th ed.). Pearson";
  it.each(["Instructor: Dr. Jane Smith", "Office hours: Monday 2 to 4", "Prerequisite: MANA 30153"])("no period, then '%s': whole or left out", (tail) => {
    for (const r of refs(`Required text: ${P} ${tail}`)) expect([P, `${P}.`]).toContain(r);
  });
  it("the spec names the first author in full: no second entry", () => {
    const list = [{ reference: `${P}.`, names: ["Stephen P. Robbins", "Timothy A. Judge"], year: 2019 }];
    expect(spec.withBriefTextbooks(list, `Required text: ${P}.`)).toEqual(list);
  });
});
