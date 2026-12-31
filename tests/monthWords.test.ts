// The words about this month's AI and about big jobs: one place, the same on the Mac and on the phone.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { jobOf, leftOf } from "../backend/milo/spendCore";
import { andSay, eachLine, fitWords, FREE, FROM_MEMORY, GIVEN_BACK, LAST, leftLine, leftWords, monthLine, PART_BACK, paperJobOf, readLeft, setKind, setOf, sizeLine, smallLine, type Month } from "../src/main/monthWords";

const m = (percent: number, level: Month["level"], left?: Month["left"], everyday?: Month["everyday"]): Month => ({ percent, level, resets: "2027-02-01", ...(left ? { left } : {}), ...(everyday ? { everyday } : {}) });
const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

describe("what is left, in work", () => {
  it("75, 90 and 100, with how much work that is", () => {
    expect(monthLine(m(76, "warn", { homework: 24, paper: 3 }))).toBe("You've used 76% of this month's AI. That leaves about 24 homework sets or 3 papers. It starts again February 1.");
    expect(monthLine(m(92, "small", { homework: 6, paper: 0 }))).toBe("You've used 92% of this month's AI. That leaves about 6 homework sets. Big jobs still get my best brain. Quick questions get my faster one until February 1.");
    expect(monthLine(m(99, "small", { homework: 0, paper: 0 }))).toBe("You've used 99% of this month's AI. There isn't enough left for a whole homework or a paper. Quick questions still work, with my faster brain, until February 1.");
    expect(monthLine(m(97, "small", { homework: 1, paper: 0 }))).toContain("about 1 homework set.");
    expect(monthLine(m(100, "paused", { homework: 0 }, "on"))).toBe("You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again February 1.");
  });
  it("an older server says nothing about it: the percent only", () => expect(monthLine(m(76, "warn"))).toBe("You've used 76% of this month's AI. It starts again February 1."));
  it("nothing big fits any more: nothing is promised", () => expect([leftWords({ homework: 0, paper: 0 }), leftLine(m(99, "small", { homework: 0 }))]).toEqual(["", ""]));
  it("an older server, which knows no big jobs, makes every call smaller past 90%: said as it was", () => expect([monthLine(m(92, "small")), smallLine(m(92, "small"))]).toEqual(["You've used 92% of this month's AI. I'm using my quicker brain until February 1.", "He uses his quicker brain until then."]));
  it("the phone's Settings past 90%", () => {
    expect([smallLine(m(92, "small", { homework: 6 })), smallLine(m(99, "small", { homework: 0 })), smallLine(m(80, "warn", { homework: 6 }))]).toEqual(["Big jobs still get his best brain. Quick questions get his faster one until then.", "There isn't enough left for a whole homework or a paper. Quick questions still work, with his faster brain, until then.", ""]);
    expect(read("mobile/src/app/settings.tsx")).toContain("smallLine(month)");
  });
  it("Settings", () => expect(leftLine(m(40, "ok", { homework: 80, paper: 11 }))).toBe("Room for about 80 homework sets or 11 papers."));
  it("only whole counts of known kinds are read", () => {
    expect(readLeft({ homework: 3.9, paper: -1, deck: "4", nonsense: 5, book: 0 })).toEqual({ homework: 3, book: 0 });
    for (const x of [null, undefined, 4, "x", [], {}, { nonsense: 1 }]) expect(readLeft(x)).toBeNull();
  });
});

describe("how big it is, before it starts", () => {
  it("from what is left, and never more than can be known", () => {
    expect(sizeLine(m(0, "ok", { paper: 18 }), "paper", 5)).toBe("Big job: about 5% of your month.");
    expect(sizeLine(m(0, "ok", { study_set: 60 }), "study_set")).toBe("About 2% of your month.");
    expect(sizeLine(m(0, "ok", { homework: 124 }), "homework")).toBe("About 1% of your month.");
    expect(sizeLine(m(50, "ok", { homework: 180 }), "homework")).toBe("Less than 1% of your month.");
    expect(sizeLine(m(80, "warn", { paper: 2 }), "paper")).toBe("Room for about 2 more this month.");
  });
  it("nothing when it would be a guess: an older server, no room, a size far from the usual one", () => {
    for (const l of [sizeLine(null, "paper"), sizeLine(m(10, "ok"), "paper"), sizeLine(m(95, "small", { paper: 0 }), "paper"), sizeLine(m(100, "paused", { paper: 3 }), "paper"), sizeLine(m(0, "ok", { paper: 18 }), "paper", 12), sizeLine(m(0, "ok", { paper: 18 }), "paper", 1)]) expect(l).toBe("");
  });
  it("is close to what the server's table says, for every kind and plan", () => {
    // (its own table and its own way of counting what is left: backend/milo/spendCore.ts)
    for (const month of [3e6, 9e6, 17e6]) for (const used of [0, 0.3, 0.6, 0.8]) for (const kind of ["homework", "paper", "long_paper", "study_set", "practice_exam", "reading", "book", "deck", "research", "mac_job", "study_guide"] as const) {
      const usual = jobOf(kind)!.usual, n = leftOf(month * (1 - used))[kind], line = sizeLine(m(used * 100, "ok", { [kind]: n }), kind as "paper"), said = Number(line.match(/(\d+)%/)?.[1] ?? NaN), real = (100 * usual) / month;
      if (/about \d+%/i.test(line)) expect(Math.abs(said - real), `${kind} ${month} ${used}: ${line} is ${real}`).toBeLessThanOrEqual(Math.max(1, real * 0.35));
    }
  });
  it("what is kept free for the last one is what the server keeps", () => { for (const [k, x] of Object.entries(LAST)) expect(Math.abs(jobOf(k)!.room / jobOf(k)!.usual - x), k).toBeLessThan(0.1); });
  it("beside several buttons", () => expect([eachLine("Big job: about 5% of your month."), eachLine("Less than 1% of your month."), eachLine("")]).toEqual(["Each one: about 5% of your month.", "Each one: less than 1% of your month.", ""]));
});

it("which things are big, and how big", () => {
  expect([paperJobOf(1500), paperJobOf(3600), paperJobOf(3601), paperJobOf(100)]).toEqual([{ kind: "paper", pages: 5 }, { kind: "paper", pages: 12 }, { kind: "long_paper", pages: 13 }, { kind: "paper", pages: 1 }]);
  expect([setKind("cards", 10), setKind("test", 8), setKind("practice", 4), setKind("worked", 9), setKind("learn", 9)]).toEqual(["study_set", "practice_exam", null, null, null]);
  expect([fitWords("homework", 5), fitWords("homework", 1), fitWords("paper", 3), fitWords("deck", 2), fitWords("study_guide", 1), fitWords("homework", 0)]).toEqual(["the first 5 problems", "the first problem", "a 3 page paper", "", "", ""]);
  expect([fitWords("study_set", 6, setOf("cards")), fitWords("study_set", 6, setOf("practice")), fitWords("practice_exam", 6)]).toEqual(["6 flashcards", "6 questions", "6 questions"]);
});
it("one line after another", () => expect([andSay("No", "Back."), andSay("No.", "Back."), andSay("", "Back."), andSay("No.", ""), andSay("No. Back.", "Back.")]).toEqual(["No. Back.", "No. Back.", "Back.", "No.", "No. Back."]));

it("never dollars, never 'unlimited', no long dashes; short", () => {
  const all = [monthLine(m(76, "warn", { homework: 24, paper: 3 })), monthLine(m(92, "small", { homework: 6 })), leftLine(m(40, "ok", { homework: 80, paper: 11 })), sizeLine(m(0, "ok", { paper: 18 }), "paper"), sizeLine(m(80, "warn", { paper: 2 }), "paper"), smallLine(m(92, "small", { homework: 6 })), FROM_MEMORY, FREE, GIVEN_BACK, PART_BACK];
  for (const l of all) (expect(l).not.toMatch(/[$\u2014]|unlimited|token/i), expect(l.length).toBeLessThan(200));
});

describe("where it stands", () => {
  it("Home on the Mac: nothing below 75%, then one line with its bar; the phone's Home has the very same words", async () => {
    const { MonthNote, MonthRow } = await import("../src/renderer/home/AccountCard");
    const html = (x: Month | null) => renderToStaticMarkup(createElement(MonthNote, { m: x }));
    expect([html(null), html(m(74, "ok", { homework: 9 }))]).toEqual(["", ""]);
    for (const x of [m(76, "warn", { homework: 24, paper: 3 }), m(92, "small"), m(100, "paused", undefined, "on")]) (expect(html(x).replace(/&#x27;/g, "'")).toContain(monthLine(x)), expect(html(x)).toContain(`width:${x.percent}%`));
    expect(renderToStaticMarkup(createElement(MonthRow, { m: m(40, "ok", { homework: 80, paper: 11 }) }))).toContain("Room for about 80 homework sets or 11 papers.");
    expect(read("mobile/src/app/(tabs)/index.tsx")).toMatch(/text=\{monthLine\(month\)\}/);
  });
  it("nobody writes these words a second time", () => {
    for (const f of ["src/renderer/home/HomeApp.tsx", "src/renderer/home/AccountCard.tsx", "src/renderer/App.tsx", "src/main/main.ts", "mobile/src/ui/Make.tsx", "mobile/src/app/settings.tsx", "mobile/src/app/(tabs)/index.tsx"]) expect(read(f), f).not.toMatch(/of your month|didn't use any/);
  });
});
