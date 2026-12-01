import { describe, expect, it } from "vitest";
import { CHECK_NOTE, checkCitations, inTextCitations, markUnknown } from "../src/main/citeCheck";
import { MARKER } from "../src/main/paperFormat";

const locke = { authors: ["Edwin A. Locke", "Gary P. Latham"], year: 2002 };
const deci = { authors: ["Edward L. Deci", "Anja H. Olafsen", "Richard M. Ryan"], year: 2017 };
const barney = { authors: ["Jay Barney"], year: 1991 };
const pena = { authors: ["María Peña"], year: 2020 };

describe("finding in-text citations", () => {
  it("APA parenthetical, several in one, with page numbers", () => {
    const f = inTextCitations("Goals raise effort (Locke & Latham, 2002; Deci et al., 2017, p. 4).", "APA");
    expect(f.map((x) => [x.name, x.year])).toEqual([["locke", "2002"], ["deci", "2017"]]);
  });
  it("APA narrative", () => {
    const f = inTextCitations("Locke and Latham (2002) found it. Deci et al. (2017) agree. Barney (1991, p. 101) argued.", "APA");
    expect(f.map((x) => x.name)).toEqual(["locke", "deci", "barney"]);
  });
  it("years that aren't citations are ignored", () => {
    expect(inTextCitations("Sales fell (in 2019) and again (Spring 2020). The firm (founded 1977) grew.", "APA")).toEqual([]);
  });
  it("MLA parenthetical with pages", () => {
    const f = inTextCitations("Goals matter (Locke and Latham 705). Needs too (Deci et al.).", "MLA");
    expect(f.map((x) => x.name)).toEqual(["locke", "deci"]);
  });
  it("accented names", () => expect(inTextCitations("As shown (Peña, 2020).", "APA")[0].name).toBe("pena"));
});

describe("citations and references match", () => {
  it("everything matches: nothing flagged, every source kept", () => {
    const r = checkCitations(["Goals work (Locke & Latham, 2002).", "Deci et al. (2017) add autonomy. Resources matter (Barney, 1991)."], [locke, deci, barney], "APA");
    expect(r.unknown).toEqual([]);
    expect(r.cited).toEqual([true, true, true]);
  });
  it("a citation to a source that isn't in the list is caught (possibly invented)", () => {
    const r = checkCitations(["Goals work (Locke & Latham, 2002). Teams gel (Tuckman, 1965)."], [locke], "APA");
    expect(r.unknown.map((u) => u.name)).toEqual(["tuckman"]);
  });
  it("the wrong year is caught", () => {
    expect(checkCitations(["Goals work (Locke & Latham, 1990)."], [locke], "APA").unknown.length).toBe(1);
  });
  it("a source never cited is dropped from the list", () => {
    expect(checkCitations(["Goals work (Locke & Latham, 2002)."], [locke, barney], "APA").cited).toEqual([true, false]);
  });
  it("accents don't break the match", () => {
    const r = checkCitations(["Shown before (Peña, 2020)."], [pena], "APA");
    expect(r).toEqual({ cited: [true], unknown: [] });
  });
  it("MLA: an acronym in parentheses isn't treated as a citation", () => {
    expect(checkCitations(["Bolts follow the standard (ASME). Goals work (Locke and Latham 705)."], [locke], "MLA").unknown).toEqual([]);
  });
});

describe("unknown citations are highlighted", () => {
  it("a note goes right after the citation, and it is a highlighted spot", () => {
    const text = "Teams gel (Tuckman, 1965). Goals work (Locke & Latham, 2002).";
    const { unknown } = checkCitations([text], [locke], "APA");
    const out = markUnknown(text, unknown);
    expect(out).toBe(`Teams gel (Tuckman, 1965) ${CHECK_NOTE}. Goals work (Locke & Latham, 2002).`);
    expect(out.match(MARKER)?.length).toBe(1);
  });
});

describe("names that tripped the checker", () => {
  it("a three-author narrative citation is matched by its last author too", () => {
    expect(checkCitations(["Deci, Olafsen, and Ryan (2017) show autonomy matters."], [deci], "APA").unknown).toEqual([]);
  });
  it("suffixes are skipped", () => {
    const king = { authors: ["Martin L. King Jr."], year: 1999 };
    expect(checkCitations(["As argued (King, 1999)."], [king], "APA")).toEqual({ cited: [true], unknown: [] });
  });
});

import { split } from "../src/main/citations";
import { genericHeading } from "../src/main/assignmentWriter";
describe("names and headings", () => {
  it("particles stay with the last name, suffixes drop", () => {
    expect(split("Carsten K. W. De Dreu").last).toBe("De Dreu");
    expect(split("Daan van Knippenberg").last).toBe("van Knippenberg");
    expect(split("Martin L. King Jr.").last).toBe("King");
    expect(split("Edwin A. Locke").last).toBe("Locke");
  });
  it("curly apostrophes match straight ones", () => {
    const src = { authors: ["Charles A. O’Reilly", "Jennifer A. Chatman"], year: 2014 };
    expect(checkCitations(["O'Reilly et al. (2014) found culture matters."], [src], "APA").unknown).toEqual([]);
  });
  it("De Dreu is matched", () => {
    const src = { authors: ["Carsten K. W. De Dreu", "Laurie R. Weingart"], year: 2003 };
    expect(checkCitations(["De Dreu and Weingart (2003) show conflict hurts teams."], [src], "APA")).toEqual({ cited: [true], unknown: [] });
  });
  it("section headings are known as sections, topics are not", () => {
    expect(["Background", "Options", "Integrative synthesis and application plan (2 pages)", "Part 2: Recommendation"].every(genericHeading)).toBe(true);
    expect(["Topic 1 (OB): Motivation", "Food waste in college dining"].some(genericHeading)).toBe(false);
  });
});

import { readRatings } from "../src/main/assignmentWriter";
describe("Nov 29 bench misses", () => {
  it("possessive narrative citations", () => {
    const src = { authors: ["John D. Sterman"], year: 1989 };
    expect(checkCitations(["Sterman's (1989) beer game shows delays."], [src], "APA").unknown).toEqual([]);
  });
  it("unicode hyphens in names, in the source or the text", () => {
    const src = { authors: ["Danny Miller", "Isabelle Le Breton‐Miller"], year: 2006 };
    expect(checkCitations(["Miller and Le Breton-Miller (2006) argue it."], [src], "APA").unknown).toEqual([]);
    const src2 = { authors: ["Sandhya Rajbhandari‐Thapa", "A. B. Other", "C. D. Third"], year: 2018 };
    expect(checkCitations(["Rajbhandari‐Thapa et al. (2018) measured waste."], [src2], "APA")).toEqual({ cited: [true], unknown: [] });
  });
  it("ratings arrive as a JSON string with string numbers", () => {
    expect(readRatings('[{"n":"1","fit":"5"},{"n":2,"fit":3}]')).toEqual([{ n: 1, fit: 5 }, { n: 2, fit: 3 }]);
    expect(readRatings("not json")).toBeNull();
    expect(readRatings([{ n: 0, fit: 4 }, { n: 3, fit: 4 }])).toEqual([{ n: 3, fit: 4 }]);
  });
});

import { cleanSpec as cs } from "../src/main/assignmentSpec";
describe("course textbooks (Nov 29: the strategy textbook was cited but never listed)", () => {
  it("are read from the spec", () => {
    const s = cs({ title: "x", parts: [{ heading: "A", goal: "g", words: 300 }], textbooks: [{ reference: "Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management (13th ed.). Cengage.", author_last_names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 }, { reference: "", author_last_names: [] }] });
    expect(s.textbooks).toEqual([{ reference: "Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management (13th ed.). Cengage.", names: ["Hitt", "Ireland", "Hoskisson"], year: 2020 }]);
  });
  it("a cited textbook counts as a known source", () => {
    const r = checkCitations(["Business strategy has three forms (Hitt et al., 2020)."], [{ authors: ["Hitt", "Ireland", "Hoskisson"], year: 2020 }], "APA");
    expect(r).toEqual({ cited: [true], unknown: [] });
  });
});

// Nov 30 2026 bench: "Boell and Ćećez-Kecmanović (2014)" was read as "Kecmanović (2014)" and flagged as made up,
// because a name had to start with A-Z. Names starting with any capital letter (Ć, Á, Ø, Ü...) must count.
describe("author names that start with a non-English capital", () => {
  const boell = { authors: ["Sebastian K. Boell", "Dubravka Ćećez-Kecmanović"], year: 2014 };
  const alvarez = { authors: ["Lucía Álvarez"], year: 2021 };
  const oster = { authors: ["Jens Østergaard"], year: 2019 };
  const unal = { authors: ["Ayşe Ünal", "Mark Reed"], year: 2018 };
  it("APA: finds the whole name", () => {
    const f = inTextCitations("As shown (Ćećez-Kecmanović, 2014; Álvarez, 2021). Østergaard (2019) agrees. Ünal and Reed (2018) too.", "APA");
    expect(f.map((x) => [x.name, x.year])).toEqual([["cecez-kecmanovic", "2014"], ["alvarez", "2021"], ["ostergaard", "2019"], ["unal", "2018"]].map(([n, y]) => [n === "ostergaard" ? "østergaard" : n, y]));
  });
  it("APA: none of them are flagged as unknown when the source is in the list", () => {
    const texts = ["Reviews help (Boell & Ćećez-Kecmanović, 2014). Boell and Ćećez-Kecmanović (2014) say so. Also (Ćećez-Kecmanović, 2014).", "Más (Álvarez, 2021). Østergaard (2019) found it. Ünal and Reed (2018) agree."];
    const cc = checkCitations(texts, [boell, alvarez, oster, unal], "APA");
    expect(cc.unknown.map((u) => u.raw)).toEqual([]);
    expect(cc.cited).toEqual([true, true, true, true]);
  });
  it("MLA: same", () => {
    const cc = checkCitations(["One (Álvarez 12). Two (Ćećez-Kecmanović 4). Three (Østergaard)."], [boell, alvarez, oster], "MLA");
    expect(cc.unknown.map((u) => u.raw)).toEqual([]);
  });
  it("a made-up name with an accent is still caught", () => {
    const cc = checkCitations(["Claimed (Ébert, 2020)."], [alvarez], "APA");
    expect(cc.unknown.map((u) => u.name)).toEqual(["ebert"]);
  });
});


// Dec 1 (PR #107's assignments bench): "(Nikkel et al., 2019, as cited in Vader et al., 2025)" with Vader in the
// reference list was highlighted as "not in your reference list". APA 7 secondary citations list only the source
// that was read (Vader), so this is correct and must not be flagged.
describe("APA secondary citations ('as cited in')", () => {
  const vader = { authors: ["J. Vader", "V. Hanson", "L. Ahmadi"], year: 2025 };
  it("parenthetical: only the source that was read counts", () => {
    const t = "Households waste less when portions are planned (Nikkel et al., 2019, as cited in Vader et al., 2025).";
    expect(checkCitations([t], [vader], "APA")).toEqual({ cited: [true], unknown: [] });
  });
  it("narrative: Nikkel et al. (2019, as cited in Vader et al., 2025)", () => {
    const t = "Nikkel et al. (2019, as cited in Vader et al., 2025) found that planning cuts waste.";
    expect(checkCitations([t], [vader], "APA").unknown).toEqual([]);
  });
  it("still flagged when the source it was cited in isn't listed either", () => {
    const t = "Waste fell (Nikkel et al., 2019, as cited in Moreau, 2021).";
    expect(checkCitations([t], [vader], "APA").unknown.map((u) => u.name)).toEqual(["moreau"]);
  });
  it("a plain citation to a source not listed is still flagged", () => {
    expect(checkCitations(["Waste fell (Nikkel et al., 2019)."], [vader], "APA").unknown.map((u) => u.name)).toEqual(["nikkel"]);
  });
});
