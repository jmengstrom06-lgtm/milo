// The new look (Dec 28 2026): the line of the week, the day groups of a list, the words Search finds, and the study room words.
import { describe, expect, it } from "vitest";
import { around, findFiles } from "../src/main/fileFind";
import { aevosLocal, resolveGo } from "../src/renderer/aevosGo";
import { shortDue } from "../src/renderer/home/base/ClassTop";
import { TOOLS, TOOL_COUNT } from "../src/renderer/home/base/data";
import { names } from "../src/renderer/home/base/Finder";
import { dayGroup } from "../src/renderer/home/base/Shelf";
import { dueWords, spot, weekSpan } from "../src/renderer/home/base/WeekDays";
import { takeLanding } from "../src/renderer/landing";

const at = (d: number, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
const iso = (d: number, h = 12, m = 0) => new Date(2026, 11, d, h, m).toISOString();
describe("the week on one line", () => {
  const now = at(28, 20, 33);
  it("puts now, and each thing, where its time is", () => {
    expect(spot(now, now)).toBeCloseTo((20.55 / 24 / 7) * 100, 1);
    expect(spot(at(30, 9), now)).toBeCloseTo(((2 + 9 / 24) / 7) * 100, 1);
    expect(spot(at(28, 0), now)).toBe(0);
  });
  it("keeps what is late, or past the week, on the line", () => {
    expect(spot(at(26, 9), now)).toBe(0);
    expect(spot(at(28, 23, 59) + 40 * 86400e3, now)).toBeLessThanOrEqual(100);
  });
  it("is right in the week the clocks change", () => {
    const fall = new Date(2026, 9, 31, 12).getTime(), next = new Date(2026, 10, 1, 12).getTime(); // (Nov 1 2026 has 25 hours)
    expect(spot(next, fall)).toBeCloseTo((1.5 / 7) * 100, 5);
  });
  it("says the seven days, and when in words", () => {
    expect(weekSpan(now)).toBe("December 28 to January 3");
    expect(dueWords(iso(29, 23, 59), now)).toBe("tomorrow at 11:59 PM");
    expect(dueWords(iso(31, 10), now)).toBe("Thursday at 10:00 AM");
    expect(shortDue(iso(31, 10), now)).toBe("Thu, 10:00 AM");
    expect(shortDue(iso(29, 10), now)).toBe("Tomorrow, 10:00 AM");
    expect(shortDue(undefined, now, "Dec 31")).toBe("Dec 31");
  });
});
it("groups a list by day", () => {
  const now = at(28, 9);
  expect([at(28, 0, 1), at(27, 23), at(27, 0), at(24), at(5), new Date(2026, 8, 3).getTime(), 0].map((t) => dayGroup(t, now))).toEqual(["Today", "Yesterday", "Yesterday", "Last 7 days", "Last 30 days", "September 2026", "Earlier"]);
});
describe("search inside things", () => {
  it("shows the words around the first place it is", () => {
    expect(around("Police use discretion when they decide whether to stop someone.", "discretion")).toEqual({ before: "Police use ", hit: "discretion", after: " when they decide whether to stop someone." });
    expect(around(`${"word ".repeat(30)}limits on discretion here`, "discretion")!.before).toMatch(/^…/);
    expect(around("Police start the art class", "art")).toMatchObject({ before: "Police start the ", hit: "art" });
    expect(around("indiscretion", "discretion")).toBeNull(); // (the start of a word)
    expect(around("a cell", "cell wall")).toBeNull();
    expect(around("a cell", "")).toBeNull();
    expect(around("the Cell Wall is stiff", "cell wall")!.hit).toBe("Cell Wall");
  });
  it("finds a file by its name first, then by what is in it, once each", () => {
    const f = (key: string, title: string, ...text: string[]) => ({ key, title, classId: "c", parts: text.map((t, i) => ({ where: `Slide ${i + 1}`, text: t })) });
    const l = findFiles([f("a", "Week 5 slides", "intro", "limits on discretion", "discretion again"), f("b", "Discretion reading", "nothing here"), f("c", "Other", "no")], "discretion");
    expect(l.map((x) => [x.key, x.where, x.hit])).toEqual([["b", "", ""], ["a", "Slide 2", "discretion"]]);
  });
  it("matches a page or a tool by the start of its words", () => {
    expect(names("Study Rooms screens board", "scre")).toBe(true);
    expect(names("Library", "brary")).toBe(false);
    expect(names("Library", "  ")).toBe(false);
  });
});
it("counts every tool", () => expect(TOOL_COUNT).toBe(Object.values(TOOLS).flat().length));
it("a study room is where a screen was, in what he says and what he understands", () => {
  expect(resolveGo({ place: "friends" }, { classes: [], chats: [] })).toMatchObject({ ok: true, say: "Here are your study rooms." });
  for (const t of ["put it in my study room", "put that in a study room", "put it on my board", "put it on my screen"]) expect(takeLanding(t), t).toMatchObject({ to: "screen" });
  for (const t of ["put it in my stats study room", "add that to the criminal justice study room", "put it in this study room", "make a sign chart in my study room"]) expect(takeLanding(t), t).toMatchObject({ to: "screen" });
  const t0 = performance.now();
  takeLanding(`summarize this: ${"word ".repeat(13_000)}`);
  expect(performance.now() - t0).toBeLessThan(400);
  // a room on campus is not the board
  for (const t of ["write an email to Sam to meet me in the study room", "create a calendar event to meet Sam in a study room", "make a sign for no talking in the study room", "add it to my calendar for the study room", "send it to Sam in the study room"]) expect(takeLanding(t), t).toMatchObject({ text: t, to: "" });
  for (const t of ["i need to go to a study room", "let's go to a study room", "i need to go to the study room", "i need to go to a study room for stats"]) expect(aevosLocal(t, []), t).toBeNull();
  expect(aevosLocal("open a new room for stats", [{ id: "s", name: "Stats" }])).toBeTruthy();
});
