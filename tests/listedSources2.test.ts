// Listed sources, last round (A7 to A12): a reference that might be cut is worse than a missing one.
import { afterEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ written: "" }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => (ai.written ? { ok: true, data: [{ type: "text", text: ai.written }] } : { ok: false, text: "no AI in unit tests" }),
  callTool: async () => ({ ok: false, text: "no AI in unit tests" }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {} }));
vi.mock("../src/main/recipes", () => ({ verifyRecipe: () => {}, failRecipe: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { cleanSpec, surnamesFromReference, textbooksInBrief, withBriefTextbooks, type Spec } from "../src/main/assignmentSpec";
import { writeToSpec, type WriteState } from "../src/main/assignmentWriter";

type Book = Spec["textbooks"][number];
afterEach(() => {
  ai.written = "";
});

const HACKER = "Hacker, D., & Sommers, N. (2021). A writer's reference (10th ed.). Bedford/St. Martin's.";
const SCHEIN = "Schein, E. H. (2010). The concept of culture. In J. Shafritz (Ed.), Classics of organization theory (pp. 1-10). Wadsworth.";
const NELSON = "Nelson, D. L., & Quick, J. C. (2019). ORGB (6th ed.). Cengage.";
const HITT = "Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management: Concepts and cases (13th ed.). Cengage.";

const space = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
/** Whitespace may be tidied, and the closing period is left open. */
const tidy = (s: string) => space(s).replace(/\.$/, "");

/** Every input of this file goes through here: what comes back is a word for word piece of one line, and after it
 *  comes the end of the line, another reference, a link, or a new sentence. */
function read(brief: string): Book[] {
  const got = textbooksInBrief(brief);
  const lines = brief.split(/\r?\n/).map(space);
  for (const b of got) {
    const ref = space(b.reference);
    const line = lines.find((l) => l.includes(ref));
    expect(line, `not word for word: ${ref}`).toBeDefined();
    const rest = line!.slice(line!.indexOf(ref) + ref.length);
    const ended = ref.endsWith(".") || /^[.;]/.test(rest);
    const tail = rest.replace(/^[.;]?\s*/, "");
    const fine =
      tail === "" ||
      /^(?:https?:|www\.|doi\b)/i.test(tail) ||
      /^(?:[-•*] )?\p{Lu}[\p{L}'’-]+, \p{Lu}\..*?\(\d{4}/u.test(tail) ||
      (ended && /^(?:[-•*] )?[\p{Lu}\d([]/u.test(tail));
    expect(fine, `cut: "${ref}" is followed by "${rest}"`).toBe(true);
  }
  return got;
}
const refs = (books: Book[]) => books.map((b) => tidy(b.reference));
const whole = (brief: string, ...wanted: string[]) => {
  const got = read(brief);
  expect(refs(got)).toEqual(wanted.map(tidy));
  got.forEach((b, i) => expect(b.names).toEqual(surnamesFromReference(wanted[i])));
};
const none = (brief: string) => expect(refs(read(brief))).toEqual([]);
const wholeOrNone = (brief: string, ref: string) => expect([[], [tidy(ref)]]).toContainEqual(refs(read(brief)));

describe("the two inputs of the review", () => {
  it("Hacker and Sommers: the whole reference", () => whole(`Required text: ${HACKER}`, HACKER));
  it("the Schein chapter: left out", () => none(`Required readings:\n${SCHEIN}`));
});

describe("A7: short words in the publisher, whole or left out", () => {
  const book = (publisher: string) => `Kirszner, L. G., & Mandell, S. R. (2019). Patterns for college writing (14th ed.). ${publisher}`;
  const MUST = ["Bedford/St. Martin's.", "W. W. Norton.", "John Wiley & Sons, Inc.", "McGraw-Hill.", "McGraw-Hill Education."];
  it.each(MUST)("%s is read whole", (p) => whole(`Required textbook: ${book(p)}`, book(p)));
  it.each(MUST)("%s is read whole with a sentence after it", (p) => whole(`Required textbook: ${book(p)} Bring it to class.`, book(p)));
  it.each(MUST)("%s is read whole in a list, the next book too", (p) => whole(`Required texts:\n- ${book(p)}\n- ${NELSON}`, book(p), NELSON));
  it.each([
    "Macmillan/St. Martin's Press.",
    "Wm. C. Brown.",
    "Bedford-St. Martin's.",
    "St. Martin's/Worth.",
    "M. E. Sharpe.",
    "Holt, Rinehart and Winston.",
    "Little, Brown and Company.",
    "Prentice-Hall, Inc.",
    "Rowman & Littlefield.",
    "H. Holt and Co.",
    "Allyn & Bacon/Longman.",
  ])("%s is whole or left out, alone and with a sentence after it", (p) => {
    wholeOrNone(`Required textbook: ${book(p)}`, book(p));
    wholeOrNone(`Required textbook: ${book(p)} Bring it to class.`, book(p));
  });
});

describe("A8: a chapter or an article is never a course book", () => {
  it.each([
    ["a chapter with (Ed.) and pages", SCHEIN],
    ["In plus editors, no (Ed.)", "Tuckman, B. W. (2001). Developmental sequence in small groups. In R. Lee & P. Diaz, Group facilitation. Jossey-Bass."],
    ["In plus a book", "Weick, K. E. (1995). Sensemaking in teams. In Handbook of organizational studies. Sage."],
    ["(Eds.)", "Kerr, S. (2004). Rewarding the wrong thing. In M. Ott & J. Shafritz (Eds.), Readings in behavior. Wadsworth."],
    ["(pp. ...) alone", "Barney, J. B. (2002). Firm resources (pp. 99-120). Oxford University Press."],
    ["volume and issue", "Barney, J. (1991). Firm resources and sustained competitive advantage. Journal of Management, 17(1), 99-120."],
    ["a magazine article", "Porter, M. E. (2008). The five competitive forces that shape strategy. Harvard Business Review, 86(1), 78-93."],
    ["volume, issue and a link", "Locke, E. A., & Latham, G. P. (2002). Building a practically useful theory of goal setting. American Psychologist, 57(9), 705-717. https://doi.org/10.1037/0003-066X.57.9.705"],
    ["an edition before the pages", "Maslow, A. H. (2011). A theory of motivation. In J. Ott (Ed.), Classic readings (7th ed., pp. 148-163). Cengage."],
  ])("%s", (_label, entry) => {
    none(`Required readings:\n${entry}`);
    none(`Required reading: ${entry}`);
    none(`Required readings:\n- ${entry}`);
  });
  it("a book listed after a chapter is still the only one read", () => whole(`Required readings:\n${SCHEIN}\n${NELSON}`, NELSON));
  it("a chapter adds nothing to the spec's list", () => expect(withBriefTextbooks([], `Required readings:\n${SCHEIN}`)).toEqual([]));
});

describe("A9: an edition written out is part of the reference, never its end", () => {
  const book = (mid: string) => `Kotler, P., & Keller, K. L. (2021). Marketing management. ${mid} Pearson.`;
  it.each(["Eighteenth Edition.", "18th ed.", "Custom edition.", "Second Edition.", "2nd edition.", "Global Edition.", "Revised ed.", "Rev. ed.", "Third Canadian Edition."])(
    "%s before the publisher: whole or left out",
    (ed) => {
      wholeOrNone(`Required text: ${book(ed)}`, book(ed));
      wholeOrNone(`Required text: ${book(ed)} Bring it to class.`, book(ed));
    },
  );
  it.each(["Eighteenth Edition.", "18th ed.", "Custom edition."])("%s, the spec's own examples, plain: read whole", (ed) => whole(`Required text: ${book(ed)}`, book(ed)));
  it.each(["Eighteenth Edition.", "18th ed.", "Custom edition.", "Fourth Edition."])("%s with no publisher after it: never the end", (ed) =>
    none(`Required text: Kotler, P. (2021). Marketing management. ${ed}`),
  );
});

describe("A10: authors split any other way leave the whole entry out", () => {
  const tail = "(2019). ORGB (6th ed.). Cengage.";
  const BAD = [
    "Nelson, D. L.; Quick, J. C.",
    "Nelson, D. L.; & Quick, J. C.",
    "Nelson, D. L. / Quick, J. C.",
    "Nelson, D. L. + Quick, J. C.",
    "Nelson, D. L. with Quick, J. C.",
    "Nelson, Debra L., & Quick, James C.",
    "Nelson DL; Quick, J. C.",
    "Nelson, D. L. | Quick, J. C.",
    "Nelson, D. L. · Quick, J. C.",
    "Nelson, D. L.: Quick, J. C.",
  ];
  it.each(BAD)("%s", (authors) => {
    none(`Required text: ${authors} ${tail}`);
    none(`Required texts:\n${authors} ${tail}`);
  });
  it.each(BAD)("%s is not doubled beside the spec's good entry", (authors) => {
    const good: Book = { reference: NELSON, names: ["Nelson", "Quick"], year: 2019 };
    expect(withBriefTextbooks([good], `Required text: ${authors} ${tail}`)).toEqual([good]);
  });
});

describe("A11: a sample shown beside a style word is not read", () => {
  const S = "Smith, J. (2020). A sample title. Sample Press.";
  it.each([
    `Required textbook: cite it in APA, such as ${S}`,
    `Required texts: the APA entry is as follows: ${S}`,
    `Required reading goes in the reference list in the form ${S}`,
    `Course textbooks: for instance, an MLA entry. ${S}`,
    `Textbook citation, such as: ${S}`,
    `Textbooks: format each one as follows: ${S}`,
    `Required books need a citation in the form: ${S}`,
    `Assigned readings, for instance in APA style: ${S}`,
    `Recommended texts: the MLA format is as follows. ${S}`,
  ])("%s", (line) => none(line));
  it.each(["cite them as follows", "use APA entries such as these", "for instance in MLA"])("the list under 'Textbooks: %s' is not read", (words) =>
    none(`Textbooks: ${words}\n${S}`),
  );
  it.each([
    `Required texts are as follows: ${NELSON}`,
    `Required text for your reference list: ${NELSON}`,
    `Required text (cite it often): ${NELSON}`,
    `Required text, APA style: ${NELSON}`,
  ])("no sample here, still read: %s", (line) => whole(line, NELSON));
});

describe("A12: one blank line between a cue line ending with ':' and its list", () => {
  it.each([
    ["plain", `Required texts:\n\n${NELSON}`, [NELSON]],
    ["two books", `Textbooks:\n\n${NELSON}\n${HITT}`, [NELSON, HITT]],
    ["bullets", `Required textbooks:\n\n- ${NELSON}\n- ${HITT}`, [NELSON, HITT]],
    ["numbers", `Course texts:\n\n1. ${NELSON}\n2. ${HITT}`, [NELSON, HITT]],
    ["CRLF", `Assigned readings:\r\n\r\n${NELSON}\r\nOffice hours follow.`, [NELSON]],
    ["a blank line of spaces", `REQUIRED TEXTS:\n   \t\n${NELSON}`, [NELSON]],
    ["a space after the colon", `Required text: \n\n${HACKER}`, [HACKER]],
    ["words before the colon", `Required textbooks for this course:\n\n${HITT}\n\nGrading follows.`, [HITT]],
  ] as [string, string, string[]][])("%s", (_label, brief, wanted) => whole(brief, ...wanted));
  it.each([
    ["the cue line has no colon", `Required texts\n\n${NELSON}`],
    ["prose between", `Required texts:\n\nSee the bookstore.\n${NELSON}`],
    ["a sample under the blank line", "Format your textbook entries like this:\n\nSmith, J. (2020). A sample title. Sample Press."],
    ["a chapter under the blank line", `Required readings:\n\n${SCHEIN}`],
  ])("still nothing: %s", (_label, brief) => none(brief));
});

// ---------- through the whole writer, with a stubbed AI ----------
const paperSpec = () =>
  cleanSpec({
    title: "Journal",
    style: "APA",
    total_words: 200,
    parts: [
      { heading: "Writing", goal: "Explain writing", words: 100, sources: 1 },
      { heading: "Culture", goal: "Explain culture", words: 100, sources: 1 },
    ],
    source_rule: { min_total: 2, scholarly: true },
    textbooks: [],
  });
const src = (last: string, year: number) => ({ kind: "article" as const, title: `${last} study`, authors: [`A. ${last}`], year, container: "Journal", url: `https://doi.org/10/${last}`, notes: "abstract" });
const words = (lead: string) => `${lead} ${Array.from({ length: 100 }, (_, i) => `word${i}`).join(" ")}.`;

async function references(brief: string, texts: string[]) {
  const spec = paperSpec();
  const state: WriteState = {
    plan: { title: "Journal", parts: spec.parts.map((p) => ({ ...p, searches: [] as string[] })) },
    srcs: [[src("Smith", 2020)], [src("Lee", 2019)]],
    researched: [true, true],
    texts,
  };
  let paras: { text: string; role?: string }[] = [];
  await writeToSpec(brief, spec, {}, {
    onProgress: () => {},
    selfCheck: false,
    citeChecker: null,
    resume: state,
    makeDoc: async (_title, p) => {
      paras = p;
      return { url: "doc://x" };
    },
  });
  return paras.filter((p) => p.role === "cited").map((p) => p.text);
}

describe("writeToSpec: the reference list", () => {
  it("holds the whole Hacker book", async () => {
    const cited = await references(`Assignment: a journal.\nRequired text: ${HACKER}`, [words("Drafts help (Smith, 2020; Hacker & Sommers, 2021)."), words("Culture matters (Lee, 2019).")]);
    const got = cited.filter((c) => c.includes("writer's reference"));
    expect(got).toHaveLength(1);
    expect(got[0].replace(/\*/g, "")).toContain("Bedford/St. Martin's");
  });
  it("never shows the Schein chapter cut", async () => {
    const cited = await references(`Assignment: a journal.\nRequired readings:\n${SCHEIN}`, [words("Drafts help (Smith, 2020)."), words("Culture matters (Lee, 2019; Schein, 2010).")]);
    expect(cited.length).toBeGreaterThan(0);
    for (const c of cited.filter((c) => /Schein|concept of culture/i.test(c))) expect(c.replace(/\*/g, "")).toContain(tidy(SCHEIN));
  });
});
