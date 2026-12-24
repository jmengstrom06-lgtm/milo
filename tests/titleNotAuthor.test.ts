// The end of a title is no author: "... Academy of Management Journal and Antoni (2004)" cites Antoni (2004). (Dec 24, the paid
// journal bench: Antoni was in the list and still got a yellow warning.) Rule B of claude/milo-listed-sources-spec.md.
import { describe, expect, it } from "vitest";
import { CHECK_NOTE, checkCitations, markUnknown } from "../src/main/citeCheck";
import { repairCitations, type Checker } from "../src/main/citeRepair";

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
