// The homework as a file (Dec 24): every word and picture in order, nothing twice, never half; and the data files, counted.
import { describe, expect, it } from "vitest";
import { answersIn, dataFile, dataSummary, docxParts, sheetsFor, topicOf } from "../src/main/homeworkFile";
import { box, CLASS, DATA, drawing, homeworkDocx, p, picture, sheet, word } from "../evals/wholeHomework";

const told = (parts: ReturnType<typeof docxParts>) => parts?.map((x) => ("text" in x ? x.text : "[PICTURE]")).join("\n") ?? null;

describe("which file the tab shows", () => {
  it.each([
    ["https://tcu.brightspace.com/d2l/le/lessons/399950/topics/4421694", { origin: "https://tcu.brightspace.com", course: 399950, topic: 4421694 }],
    ["https://school.brightspace.com/d2l/le/content/12/viewContent/34/View?x=1#a", { origin: "https://school.brightspace.com", course: 12, topic: 34 }],
    ["https://tcu.brightspace.com/d2l/home/399950", null],
    ["https://brightspace.com.evil.io/d2l/le/lessons/1/topics/2", null],
    ["https://evilbrightspace.com/d2l/le/lessons/1/topics/2", null],
    ["http://tcu.brightspace.com/d2l/le/lessons/1/topics/2", null],
    ["", null],
  ])("%s", (url, want) => expect(topicOf(url)).toEqual(want));
});

describe("a Word file", () => {
  it("the homework of Dec 24: all words and all six pictures, in order, the text boxes once, the letters of the list", () => {
    const parts = docxParts(homeworkDocx())!, text = told(parts)!;
    expect(parts.filter((x) => "picture" in x)).toHaveLength(6);
    expect(text.match(/A researcher takes/g)).toHaveLength(1);
    expect(text).toContain("a. Mean years of service\nb. Proportion of employees");
    const order = ["#37", "[PICTURE]", "#38", "#17", "8.A1", "8.A2", "8.A3", "8.A4", "8.A5"].map((s) => text.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text.trimEnd().endsWith("[PICTURE]")).toBe(true);
  });
  it("a picture that Word shows cut is cut the same", () => {
    const [pic] = docxParts(word(drawing("a", { crop: 'l="10000" t="0" r="0" b="25000"' }), { a: picture(5) }))!;
    expect(pic).toMatchObject({ crop: { left: 0.1, top: 0, right: 0, bottom: 0.25 } });
  });
  it("a tiny picture (a stroke, a bullet) is left out, and is no reason to give up", () => {
    expect(told(docxParts(word(p("1. Why?") + drawing("a", { size: 90_000 }), { a: Buffer.from("wmf") })))).toBe("1. Why?");
  });
  it.each<[string, Buffer]>([
    ["a formula", word(p("1. Solve") + "<w:p><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></w:p>")],
    ["a chart", word(p("1. Read") + '<w:p><w:drawing><c:chart r:id="r"/></w:drawing></w:p>')],
    ["a picture nobody can open (emf)", word(p("1.") + drawing("a"), { a: Buffer.alloc(900, 1) })],
    ["a picture that is not there", word(p("1.") + drawing("zz"))],
    ["a picture that is not in the file", word(drawing("a").replace("r:embed", "r:link"))],
    ["a sign of an old font (a sigma)", word(p("1. x") + '<w:p><w:r><w:sym w:font="Symbol" w:char="F073"/></w:r></w:p>')],
    ["a turned picture", word(p("1.") + drawing("a", { turned: true }), { a: picture(5) })],
    ["no Word file", Buffer.from("PK nothing")],
    ["an empty one", word("")],
  ])("never half of it: %s", (_n, buf) => expect(docxParts(buf)).toBeNull());
  it("a minus stays", () => expect(told(docxParts(word("<w:p><w:r><w:t>x =</w:t><w:noBreakHyphen/><w:t>5</w:t></w:r></w:p>")))).toBe("x =-5"));
  it("a formula only in the copy for old Words is no reason to give up", () => {
    expect(told(docxParts(word(box(p("1. Fine")).replace("<v:textbox>", "<v:textbox><m:oMath></m:oMath>"))))).toBe("1. Fine");
  });
  it("words that were deleted are gone, a table keeps its rows, two lists count on their own", () => {
    const body = `<w:p><w:del><w:r><w:t>old</w:t></w:r></w:del><w:r><w:t>new</w:t></w:r></w:p><w:tbl><w:tr><w:tc>${p("A")}</w:tc><w:tc>${p("B")}</w:tc></w:tr></w:tbl>${p("one", 17)}${p("two", 17)}${p("first", 18)}`;
    const t = told(docxParts(word(body)))!;
    expect(t).not.toContain("old");
    expect(t).toContain("a. one\nb. two\na. first");
    expect(t).toMatch(/A[\s|]*B/);
  });
  it("a broken file with a million open brackets ends at once", () => {
    const t0 = Date.now();
    docxParts(word("<w:p>".repeat(200_000) + "<".repeat(200_000)));
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe("the data files", () => {
  it.each([["Harbor", "Harbor"], ["harbor.xls", "Harbor"], ["Clinic Staff.xls", "Clinic Staff"], ["ClinicStaff", "Clinic Staff"], ["DATAfile Harbour", undefined], ["Har", undefined], ["Harbor_Answers", undefined], ["CH08", undefined]])("%s -> %s", (name, want) => expect(dataFile(name, CLASS)?.Title).toBe(want));
  it("a file nobody called a file: the name of a problem without a number, or a name on the page that nobody claimed", () => {
    const n = (files: string[], number: string, problem: string) => ({ files, number, problem }), all = [n(["Harbor"], "17", "|17"), n([], "", "|TownPlan"), n([], "9", "|9"), n(["Nowhere"], "", "|#3")];
    const got = (some: typeof all, text = "") => { const r = sheetsFor(some, all, text, CLASS); return [r.found.map((f) => f.Title), r.gone]; };
    expect(got([all[0]])).toEqual([["Harbor"], []]);
    expect(got([all[1]])).toEqual([["TownPlan"], []]);
    expect(got([all[2]], "Problem 9. The Bike Shops of the town.")).toEqual([["BikeShops"], []]);
    expect(got([all[2]], "See Harbor and TownPlan and Harbor_Answers.")).toEqual([[], []]);
    expect(got([all[3]])).toEqual([[], ["Nowhere"]]);
    expect(got([all[0]], "The Bike Shops of the town.")).toEqual([["Harbor"], []]); // (it has its own)
    expect(got([n([], "", "|Example Application Town_Plan")])).toEqual([["TownPlan"], []]);
  });
  it("somebody's answers are never opened", () => {
    for (const n of ["CH08_HomeworkAnswers", "Solutions 3", "Exam key", "HW4_key.xlsx", "answer sheet"]) expect(answersIn(n), n).toBe(true);
    for (const n of ["Keyboard sales", "Monkeys", "Miami", "Turkey"]) expect(answersIn(n), n).toBe(false);
  });
  it("counted by code: words, numbers, a title above the names, small ones written out", () => {
    const town = dataSummary("TownPlan", sheet(DATA.TownPlan))!;
    expect(town).toMatch(/1012 rows/);
    expect(town).toMatch(/"Support\?": 1012 entries: Yes \(417 times\), No \(498 times\), Unsure \(97 times\)/);
    expect(town).not.toContain("All of it");
    const staff = dataSummary("Clinic Staff", sheet(DATA["Clinic Staff"]))!;
    expect(staff).toMatch(/"Years of Service": 31 numbers, mean 15\.387\d+, sample standard deviation 8\.\d+/);
    expect(staff).toMatch(/Y \(12 times\), N \(19 times\)/);
    expect(staff).toContain("All of it");
  });
  it("a long list with groups (Dec 25, 400 rows): each group on its own, and groups against groups", () => {
    const rows = Array.from({ length: 400 }, (_, i) => [i + 1, i % 2 ? "No" : "Yes", (i % 2 ? 8 : 5) + (i % 5) / 10, i % 4 ? "A" : "B"]);
    const t = dataSummary("Waste", sheet([["Worker", "Successful?", "Hours", "Shop"], ...rows]))!;
    expect(t).toMatch(/"Hours" by "Successful\?": Yes: n 200, mean 5\.2, sample standard deviation 0\.14\d+; No: n 200, mean 8\.2, sample/);
    expect(t).toMatch(/"Successful\?" against "Shop", how many rows: Yes: B 100, A 100; No: B 0, A 200/);
    expect(t).not.toMatch(/by "Worker"/);
    expect(t.length).toBeLessThan(3000);
  });
  it("groups that are numbers (1 and 2)", () => expect(dataSummary("x", Buffer.from("g,y\n1,2\n1,4\n1,6\n2,10\n2,12\n2,14\n"))).toMatch(/"y" by "g": 1: n 3, mean 4, sample standard deviation 2; 2: n 3, mean 12/));
  it("pairs for a regression, a csv, and what is no sheet", () => {
    const s = dataSummary("x", Buffer.from('Ads,"Sales, $"\n1,"2"\n2,4\n3,6.5\n'))!;
    expect(s).toMatch(/"Ads" with "Sales, \$": 3 pairs, correlation 0\.99\d+, Sxx 2,/);
    expect(dataSummary("x", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))).toBeNull();
    expect(dataSummary("x", Buffer.from("PK"))).toBeNull();
  });
});
