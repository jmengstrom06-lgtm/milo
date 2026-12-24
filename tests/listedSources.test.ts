// Listed sources: a citation never points at nothing.
// A: the course textbooks printed in the brief are read by code, not only copied by the spec AI.
// B: "... Academy of Management Journal and Antoni (2004)" cites Antoni (2004), not an author called "Journal".
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ written: "", prompts: [] as string[] }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async (body: { system?: unknown }) => {
    ai.prompts.push(String(body.system ?? ""));
    return ai.written ? { ok: true, data: [{ type: "text", text: ai.written }] } : { ok: false, text: "no AI in unit tests" };
  },
  callTool: async () => ({ ok: false, text: "no AI in unit tests" }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {} }));
vi.mock("../src/main/recipes", () => ({ verifyRecipe: () => {}, failRecipe: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import * as assignmentSpec from "../src/main/assignmentSpec";
import { cleanSpec, surnamesFromReference, type Spec } from "../src/main/assignmentSpec";
import { writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { CHECK_NOTE, checkCitations, markUnknown } from "../src/main/citeCheck";
import { repairCitations, type Checker } from "../src/main/citeRepair";

type Book = Spec["textbooks"][number];
// cast: the two functions under test are new exports, and one missing export must not break the whole file
const S = assignmentSpec as unknown as {
  textbooksInBrief: (brief: string) => Book[];
  withBriefTextbooks: (list: Book[], brief: string) => Book[];
};

afterEach(() => {
  ai.written = "";
  ai.prompts = [];
});

const NELSON = "Nelson, D. L., & Quick, J. C. (2019). ORGB (6th ed.). Cengage.";
const HITT = "Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management: Concepts and cases (13th ed.). Cengage.";
// word for word the line in evals/run-assignments.ts (JOURNAL)
const REQUIRED = "Required texts: Nelson, D. L., & Quick, J. C. (2019). ORGB (6th ed.). Cengage. Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management: Concepts and cases (13th ed.). Cengage.";
const JOURNAL = `Assignment: Journaling/Research Assignment (Organizational Behavior and Strategy)
Research minimum: at least 12 distinct qualifying sources across the journal. The assigned textbooks may be cited but don't count toward the minimum.
A strong application covers context, mechanism, action, indicator and boundary. Use pseudonyms; protect privacy.
${REQUIRED}
Close the journal with a short note on your research process (how you found and checked sources).`;

/** Whitespace may be tidied, and the closing period is left open. */
const tidy = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\.$/, "");
const refs = (books: Book[]) => books.map((b) => tidy(b.reference));
const read = (brief: string) => S.textbooksInBrief(brief);
const expectBooks = (brief: string, wanted: string[]) => {
  const got = read(brief);
  expect(refs(got)).toEqual(wanted.map(tidy));
  got.forEach((b, i) => {
    expect(b.names).toEqual(surnamesFromReference(wanted[i]));
    expect(b.year).toBe(Number(/\((\d{4})\)/.exec(wanted[i])![1]));
  });
};

describe("A1/A2: the books printed in the brief are read word for word", () => {
  it("the journal's Required texts line: two books on one line", () => {
    expectBooks(JOURNAL, [NELSON, HITT]);
    expect(read(JOURNAL).map((b) => b.names)).toEqual([["Nelson", "Quick"], ["Hitt", "Ireland", "Hoskisson"]]);
  });
  it("a bulleted list, up to the first line that is not a reference", () => {
    expectBooks(`Required textbooks\n- ${NELSON}\n• ${HITT}\nOffice hours are Tuesday.`, [NELSON, HITT]);
  });
  it("a numbered list", () => {
    expectBooks(`Course texts:\n1. ${NELSON}\n2. ${HITT}\n\nGrading follows.`, [NELSON, HITT]);
  });
  it("a plain list on the lines after the cue", () => {
    expectBooks(`ASSIGNED READINGS:\n${NELSON}\n${HITT}`, [NELSON, HITT]);
  });
  it("a following sentence is not part of the book", () => {
    expectBooks(`Required text: ${NELSON} Bring it to class.`, [NELSON]);
  });
  it.each(["Textbook:", "Textbooks:", "Text:", "Required book:", "Recommended reading:", "course textbook:", "Assigned books:"])("cue %s", (cue) => {
    expectBooks(`${cue} ${NELSON}`, [NELSON]);
  });
  it.each([
    ["a one-author book", "Kahneman, D. (2011). Thinking, fast and slow. Farrar, Straus and Giroux."],
    ["hyphen and apostrophe surnames", "O'Brien, K., & Smith-Jones, P. (2018). Leading change (2nd ed.). Wiley."],
    ["accented surnames", "Álvarez, M., & Østergaard, L. (2017). Teams at work. Sage."],
    ["a particle surname", "van der Berg, J. (2016). Public goods. Routledge."],
    ["a capitalized particle surname", "De Dreu, C. K. W., & Gelfand, M. J. (2008). The psychology of conflict. Erlbaum."],
    ["a title with a colon and an edition", HITT],
  ])("%s", (_label, ref) => {
    expectBooks(`Required textbook: ${ref}`, [ref]);
  });
  it.each(["https://doi.org/10.1037/abc123", "doi:10.1037/abc123", "https://www.cengage.com/orgb"])("a link at the end (%s) never swallows the next book or sentence", (link) => {
    const got = read(`Required texts:\n${NELSON} ${link}\n${HITT} ${link}\nBring both to class.`);
    expect(got).toHaveLength(2);
    [NELSON, HITT].forEach((ref, i) => {
      const r = tidy(got[i].reference);
      expect(r.startsWith(tidy(ref))).toBe(true);
      expect([tidy(ref), tidy(`${ref} ${link}`)]).toContain(r);
    });
  });
});

describe("A3: no cue, no book", () => {
  it.each([
    ["a sample reference in formatting instructions", "Format like this: Smith, J. (2020). A sample title. Sample Press."],
    ["a reference-style rule", "Use APA 7 for your reference list, for example:\nSmith, J. (2020). A sample title. Sample Press."],
    ["an article in a schedule", "Week 3\nJones, A., & Lee, B. (2018). Motivation at work. Journal of Applied Psychology, 4(2), 1-9."],
    ["prose that only mentions the textbooks", "The assigned textbooks may be cited but don't count toward the minimum.\nBring them to class."],
    ["a cue with no printed reference", "Required texts: see the bookstore."],
    ["an empty brief", ""],
  ])("%s", (_label, brief) => {
    expect(read(brief)).toEqual([]);
  });
  it("a reference after the list has ended is not read", () => {
    expectBooks(`Required text:\n${NELSON}\nFormat your own entries like this:\nSmith, J. (2020). A sample title. Sample Press.`, [NELSON]);
  });
});

describe("A4: withBriefTextbooks", () => {
  const nelson: Book = { reference: NELSON, names: ["Nelson", "Quick"], year: 2019 };
  const hitt: Book = { reference: HITT, names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 };
  const other = (n: string, year = 2001): Book => ({ reference: `${n}, A. (${year}). A book. Press.`, names: [n], year });
  const add = (list: Book[], brief: string) => S.withBriefTextbooks(list, brief);

  it("an empty list gets the brief's books", () => expect(refs(add([], JOURNAL))).toEqual(refs([nelson, hitt])));
  it("a full list is unchanged", () => expect(add([hitt, nelson], JOURNAL)).toEqual([hitt, nelson]));
  it("one missing: listed first, then the printed one", () => {
    const got = add([hitt], JOURNAL);
    expect(got[0]).toEqual(hitt);
    expect(refs(got)).toEqual(refs([hitt, nelson]));
  });
  it("same author, listed without a year: the printed one takes its place", () => {
    const got = add([{ reference: "Nelson & Quick, ORGB.", names: ["Nelson", "Quick"] }], JOURNAL);
    expect(refs(got)).toEqual(refs([nelson, hitt]));
    expect(got[0].year).toBe(2019);
  });
  it("case and accents don't make a second book", () => {
    const listed: Book = { reference: "Alvarez, M. (2017). Teams at work. Sage.", names: ["ALVAREZ"], year: 2017 };
    expect(add([listed], "Required text: Álvarez, M. (2017). Teams at work. Sage.")).toEqual([listed]);
  });
  it("the same author with another year is another book", () => {
    const old = other("Nelson", 2015);
    const got = add([old], `Required text: ${NELSON}`);
    expect(got.map((b) => b.year)).toEqual([2015, 2019]);
  });
  it("a book printed twice is added once", () => expect(add([], `${REQUIRED}\n${REQUIRED}`)).toHaveLength(2));
  it("at most 6, listed ones first", () => {
    const listed = ["Ames", "Bell", "Cole", "Dunn", "Ehrlich"].map((n) => other(n));
    const got = add(listed, JOURNAL);
    expect(got).toHaveLength(6);
    expect(got.slice(0, 5)).toEqual(listed);
    const nine = ["Ames", "Bell", "Cole", "Dunn", "Ehrlich", "Ford", "Grant", "Hale", "Ives"].map((n) => `${n}, A. (2001). A book. Press.`);
    expect(add([], `Required texts:\n${nine.join("\n")}`)).toHaveLength(6);
  });
  it("an empty brief changes nothing, and the list passed in is never changed", () => {
    expect(add([hitt], "")).toEqual([hitt]);
    const list = [hitt];
    add(list, JOURNAL);
    expect(list).toEqual([hitt]);
  });
});

// ---------- A5: the whole writer, with a stubbed AI ----------
const paperSpec = () =>
  cleanSpec({
    title: "Journal",
    style: "APA",
    total_words: 300,
    parts: [
      { heading: "Motivation", goal: "Explain motivation", words: 100, sources: 1 },
      { heading: "Strategy", goal: "Explain strategy", words: 100, sources: 1 },
      { heading: "Synthesis", goal: "Tie it together", words: 100, sources: 0 },
    ],
    source_rule: { min_total: 2, scholarly: true },
    textbooks: [],
  });
const src = (last: string, year: number) => ({ kind: "article" as const, title: `${last} study`, authors: [`A. ${last}`], year, container: "Journal", url: `https://doi.org/10/${last}`, notes: "abstract" });
const words = (n: number, lead = "") => `${lead} ${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}.`.trim();
const state = (texts: string[]): WriteState => ({
  plan: { title: "Journal", parts: paperSpec().parts.map((p) => ({ ...p, searches: [] as string[] })) },
  srcs: [[src("Smith", 2020)], [src("Lee", 2019)], []],
  researched: [true, true, true],
  texts,
});
const BOOKS_CITE = "(Nelson & Quick, 2019; Hitt et al., 2020)";

async function write(texts: string[]) {
  const spec = paperSpec();
  const before = JSON.parse(JSON.stringify(spec));
  let paras: { text: string; role?: string }[] = [];
  const r = await writeToSpec(JOURNAL, spec, {}, {
    onProgress: () => {},
    selfCheck: false,
    citeChecker: null,
    resume: state(texts),
    makeDoc: async (_title, p) => {
      paras = p;
      return { url: "doc://x" };
    },
  });
  const cited = paras.filter((p) => p.role === "cited").map((p) => p.text);
  return { r, cited, spec, before };
}

describe("A5: writeToSpec knows the brief's books though the spec lost them", () => {
  const texts = [words(100, `Waste is high (Smith, 2020). Leaders matter ${BOOKS_CITE}.`), words(100, "Composting helps (Lee, 2019)."), words(100)];

  it("a resumed paper is healed: no warning, both books listed once, the spec untouched", async () => {
    const { r, cited, spec, before } = await write([...texts]);
    expect(r.unknownCites).toBe(0);
    expect(r.texts.join("\n")).not.toContain("[CHECK:");
    expect(cited.filter((c) => c.includes("ORGB"))).toHaveLength(1);
    expect(cited.filter((c) => c.includes("Strategic management"))).toHaveLength(1);
    expect(spec).toEqual(before);
    expect(spec.textbooks).toEqual([]);
  });
  it("a citation to nothing in the same paper is still highlighted", async () => {
    const { r } = await write([texts[0], words(100, "Composting helps (Lee, 2019). Odd claim (Nobody, 2011)."), texts[2]]);
    expect(r.citeIssues).toEqual(["(Nobody, 2011)"]);
    expect(r.texts[1]).toContain(`(Nobody, 2011) ${CHECK_NOTE}`);
    expect(r.texts[0]).not.toContain("[CHECK:");
  });
  it("the writer is told about the books", async () => {
    ai.written = words(110);
    await write(["", "", ""]);
    expect(ai.prompts.length).toBeGreaterThan(0);
    for (const p of ai.prompts) {
      expect(p).toContain(tidy(NELSON));
      expect(p).toContain(tidy(HITT));
    }
  });
});

// ---------- B: a word from a title is not an author ----------
const antoni = { authors: ["Conny Antoni"], year: 2004 };
const latham = { authors: ["Gary Latham"], year: 2006, notes: "abstract" };
const locke = { authors: ["Edwin Locke", "Gary Latham"], year: 2002 };
const TITLE_WORDS = "Journal Review Quarterly Theory Model Framework Study Studies Research Report Article Handbook Management Psychology Science Sciences Proceedings Bulletin Perspective Perspectives Hypothesis Effect Approach".split(" ");
const unknownOf = (text: string, srcs: { authors: string[]; year: number }[], style: "APA" | "MLA" = "APA") => checkCitations([text], srcs, style).unknown;
const pickFirst: Checker = async (asks) => asks.map(() => 1);

describe("B1: the citation after a title word is Y alone", () => {
  const LISTED = "As argued in the Academy of Management Journal and Antoni (2004), goals matter.";
  it.each(TITLE_WORDS)("%s and Antoni (2004), with and and with &", (w) => {
    expect(unknownOf(`The point of the ${w} and Antoni (2004) stands.`, [antoni])).toEqual([]);
    expect(unknownOf(`The point of the ${w} & Antoni (2004) stands.`, [antoni])).toEqual([]);
  });
  it("Goal Setting Theory and Latham (2006)", () => {
    expect(unknownOf("We draw on Goal Setting Theory and Latham (2006) here.", [latham])).toEqual([]);
  });
  it("repair leaves a listed one word for word", async () => {
    const r = await repairCitations([LISTED], [[antoni]], [], "APA", pickFirst);
    expect(r.texts).toEqual([LISTED]);
    expect(r.fixes).toEqual([]);
    expect(r.unknown).toEqual([]);
  });
});

describe("B2: Y not in the list is still flagged, as Y alone", () => {
  const TEXT = "As argued in the Academy of Management Journal and Antoni (2009), goals matter.";
  const end = TEXT.indexOf("Antoni (2009)") + "Antoni (2009)".length;
  const marked = TEXT.replace("Antoni (2009)", `Antoni (2009) ${CHECK_NOTE}`);

  it("check and highlight agree on raw, name and end", () => {
    const u = unknownOf(TEXT, [antoni]);
    expect(u).toEqual([{ part: 0, raw: "Antoni (2009)", name: "antoni", year: "2009", end }]);
    expect(markUnknown(TEXT, u)).toBe(marked);
  });
  it("repair with no checker highlights it in place", async () => {
    const r = await repairCitations([TEXT], [[antoni]], [], "APA", null);
    expect(r.texts).toEqual([marked]);
    expect(r.unknown.map((u) => u.raw)).toEqual(["Antoni (2009)"]);
  });
  it("a re-pointed citation replaces Y alone, keeping the title's words", async () => {
    const r = await repairCitations([TEXT], [[latham]], [], "APA", pickFirst);
    expect(r.texts[0].startsWith("As argued in the Academy of Management Journal and Latham (2006) [CHECK: was Antoni (2009);")).toBe(true);
    expect(r.texts[0].endsWith(", goals matter.")).toBe(true);
  });
});

describe("B3/B4: everything else reads as before", () => {
  it("a listed author who really is named like a title word, with that year", () => {
    expect(unknownOf("Theory and Antoni (2004) agree.", [{ authors: ["Ann Theory"], year: 2004 }])).toEqual([]);
  });
  it("Vroom and Antoni (2004) stays unknown, whole", () => {
    expect(unknownOf("Vroom and Antoni (2004) disagree.", [antoni]).map((u) => u.raw)).toEqual(["Vroom and Antoni (2004)"]);
  });
  it("Locke and Latham (2002), (Locke & Latham, 2002) and Van den Broeck et al. (2016) are known", () => {
    const broeck = { authors: ["Anja Van den Broeck", "Lee Ferris", "Chu-Hsiang Chang"], year: 2016 };
    expect(unknownOf("Locke and Latham (2002) set this out (Locke & Latham, 2002). Van den Broeck et al. (2016) agree.", [locke, broeck])).toEqual([]);
  });
  it("MLA", () => {
    expect(unknownOf("Goals matter (Locke and Latham 705).", [locke], "MLA")).toEqual([]);
    expect(unknownOf("Goals matter (Vroom and Antoni 12).", [locke], "MLA").map((u) => u.raw)).toEqual(["(Vroom and Antoni 12)"]);
  });
});

// ---------- A6: fast on any brief ----------
describe("A6: a 40,000 character brief takes under 200 ms", () => {
  const long = (unit: string, head = "") => (head + unit.repeat(Math.ceil(40_000 / unit.length))).slice(0, 40_000);
  it.each([
    ["capitals", long("A", "Required texts: ")],
    ["capitalized words", long("Aaaa ", "Required texts: ")],
    ["commas", long("A, ", "Required texts: ")],
    ["names with no year", long("Smith, J., ", "Required texts: ")],
    ["initials", long("A. ", "Required texts: Smith, ")],
    ["hyphens and spaces", long("Aa - ", "Required texts: ")],
    ["digits", long("1234567890", "Required texts: ")],
    ["years", long("(2019). ", "Required texts: ")],
    ["the cue repeated", long("Required texts: ")],
    ["the cue on many lines", long("Required texts:\n")],
    ["bullets", long("- 1. • \n", "Required texts:\n")],
    ["blank space", long(" ", "Required texts:")],
    ["references on one line", long(`${NELSON} `, "Required texts: ")],
    ["references on many lines", long(`${HITT}\n`, "Required texts:\n")],
  ])("%s", (_label, brief) => {
    let best = Infinity;
    for (let i = 0; i < 3 && best >= 200; i++) {
      const t = performance.now();
      S.withBriefTextbooks([], brief);
      best = Math.min(best, performance.now() - t);
    }
    expect(best).toBeLessThan(200);
  });
});
