// One list of everything a student makes and keeps (madeList.ts), and the pages built on it.
import { describe, expect, it } from "vitest";
import { classNamed, findRows, keepPapers, noteParts, noteWords, picLine, readMade, rowsOf, textOf, whatOf, type Shelf } from "../src/renderer/home/base/madeList";
import { ownWords, whole } from "../src/renderer/home/base/chats";
import { inOrder, whenDue } from "../src/renderer/home/base/ClassTop";
import { daysOf } from "../src/renderer/home/base/WeekDays";
import { FIRST } from "../src/renderer/home/base/BoardTools";

const classes = [{ id: "b", name: "Cell Biology" }, { id: "s", name: "Statistics" }];
const shelf = {
  classes,
  chats: [{ id: "c1", title: "Why does Km matter?", at: 50, classId: "b", set: true, messages: [{ role: "user", text: "why", at: 1 }] }, { id: "c0", title: "Empty", at: 90, classId: null, messages: [] }],
  work: [{ id: "w1", title: "Problem Set 6", course: "Statistics", lines: [{ label: "1", answer: "52.4" }], updated: 40 }],
  notes: [{ id: "n1", title: "Enzymes", course: "Cell Biology", body: `Fast\n${picLine("Curve", "i1")}`, updated: 60, kind: "guide", doc: "https://docs.google.com/document/d/1" }],
  items: [
    { id: "i1", app: "sketch", title: "Curve", data: { title: "Curve", say: "It levels off", graph: { x: 1 }, image_prompt: null }, classId: "b", updated: 70, created: 1 },
    { id: "i2", app: "study", title: "Lesson: Cells", data: { mode: "cards", set: { items: [{ prompt: "Q", answer: "A" }] } }, classId: null, updated: 10, created: 1 },
  ],
  screens: [{ id: "r1", className: "Cell Biology", topic: "Midterm 2", at: "1970-01-01T00:00:00.055Z" }, { id: "r2", className: "Statistics", topic: "", at: "bad", friend: "Ana" }],
  acts: [
    { id: "a1", at: 30, kind: "doc", title: "Wrote Gatsby essay", link: "https://docs.google.com/document/d/2" },
    { id: "a2", at: 31, kind: "doc", title: "Wrote Enzymes", link: "https://docs.google.com/document/d/1" },
    { id: "a3", at: 32, kind: "doc", title: "Wrote Bad", link: "https://evil.example/d/2" },
    { id: "a4", at: 33, kind: "doc", title: "Wrote Gone", link: "https://docs.google.com/document/d/4", undone: 1 },
  ],
} as unknown as Shelf;

describe("rowsOf", () => {
  const rows = rowsOf(shelf);
  it("holds every kind once, newest first", () => {
    expect(rows.map((r) => r.key)).toEqual(["item i1", "note n1", "screen r1", "chat c1", "work w1", "paper a1", "item i2", "screen r2"]);
  });
  it("files each under its class", () => {
    const at = Object.fromEntries(rows.map((r) => [r.key, r.classId]));
    expect(at).toMatchObject({ "item i1": "b", "note n1": "b", "screen r1": "b", "chat c1": "b", "work w1": "s", "screen r2": "s", "item i2": null });
  });
  it("names them in plain words", () => {
    const what = Object.fromEntries(rows.map((r) => [r.key, r.what]));
    expect(what).toMatchObject({ "item i1": "Graph", "note n1": "Study guide", "item i2": "1 card", "screen r2": "Study room with Ana", "paper a1": "Google Doc" });
    expect(rows.find((r) => r.id === "i2")!.title).toBe("Cells");
  });
  it("finds by name, class, words inside and chat hits, the name first", () => {
    const find = (q: string, hits: string[] = []) => findRows(rows, q, new Set(hits), (id) => classes.find((c) => c.id === id)?.name ?? "").map((r) => r.key);
    expect(find("levels")).toEqual(["item i1"]);
    expect(find("52.4")).toEqual(["work w1"]);
    expect(find("statistics")).toEqual(["work w1", "screen r2"]);
    expect(find("zzz", ["c1"])).toEqual(["chat c1"]);
    expect(find("zzz")).toEqual([]);
  });
});
it("classNamed: a longer name is the class, another number is not", () => {
  expect(classNamed("cell biology", classes)).toBe("b");
  expect(classNamed("Statistics 101", classes)).toBe("s");
  expect(classNamed("Statistics 2", classes)).toBeNull();
  expect(classNamed("General", classes)).toBeNull();
  expect(classNamed("", classes)).toBeNull();
});
describe("a picture in a note", () => {
  const body = `Before\n\n${picLine("A [big] cell", "abc-1")}\n\nAfter`;
  it("goes in, shows in its place, and is not in the words", () => {
    expect(noteParts(body)).toEqual([{ text: "Before" }, { pic: "abc-1", title: "A  big  cell" }, { text: "After" }]);
    expect(noteWords(body)).toBe("Before\n\nAfter");
    expect(noteParts("Just words")).toEqual([{ text: "Just words" }]);
  });
  it("an ordinary web picture is left as words", () => expect(noteParts("![x](https://a.b/c.png)")).toEqual([{ text: "![x](https://a.b/c.png)" }]));
});
it("textOf never throws on missing data", () => {
  for (const app of ["sketch", "sheet", "study", "planner", "note"] as const) for (const d of [null, {}, { set: null }]) expect(typeof textOf(app, d)).toBe("string");
  expect(textOf("sheet", { columns: ["a", "b|c"], rows: [[1, null]] })).toBe("| a | b c |\n| --- | --- |\n| 1 |  |");
  expect(whatOf("study", null)).toBe("0 cards");
});
it("ownWords: only a class of theirs is taken off", () => {
  expect(ownWords("draw a cell (for Statistics)", classes)).toBe("draw a cell");
  expect(ownWords("draw a cell (for Mom)", classes)).toBe("draw a cell (for Mom)");
});
it("a class that left the list keeps its name, and is found by it", () => {
  const l = rowsOf({ ...shelf, notes: [{ id: "g", title: "Rocks", course: "Geology Lab", body: "", updated: 1 }] } as never);
  expect(l.find((r) => r.id === "g")).toMatchObject({ classId: null, course: "Geology Lab" });
  expect(findRows(l, "geology", new Set(), () => "").map((r) => r.id)).toEqual(["g"]);
});
it("keepPapers: a paper stays when the list of what he did forgets it, and goes when it was undone", () => {
  const a = { id: "a", at: 1, kind: "doc", title: "Wrote X", link: "https://docs.google.com/document/d/1" };
  expect(keepPapers([a], []).map((x) => x.id)).toEqual(["a"]);
  expect(keepPapers([a], [{ ...a, undone: 5 }])).toEqual([]);
  expect(keepPapers([], [{ ...a, kind: "event" }, { ...a, id: "b", link: undefined }])).toEqual([]);
});
it("readMade takes only what he can make", () => {
  expect(readMade({ id: "1", app: "sketch", title: "T", classId: "" })).toEqual({ id: "1", app: "sketch", title: "T", classId: null });
  for (const bad of [null, {}, { id: 1, app: "sketch" }, { id: "1", app: "shell" }]) expect(readMade(bad)).toBeNull();
});
describe("whole: the full answer replaces the first lines", () => {
  const u = { role: "user" as const, text: "q", at: 1 }, m = (text: string, more = {}) => ({ role: "milo" as const, text, at: 2, ...more });
  it("once, and never over something he made or an older answer", () => {
    const l = whole([u, m("old"), u, m("One."), m("card", { made: { id: "1" } })] as never, "One. Two.", 3);
    expect(l.map((x) => x.text)).toEqual(["q", "old", "q", "card", "One. Two."]);
  });
  it("nothing asked: nothing added", () => expect(whole([], "x", 1)).toEqual([]));
});
describe("dates on the class page and My week", () => {
  const now = new Date(2026, 11, 28, 15).getTime(), d = (day: number, h = 23) => ({ title: `d${day}`, course: "C", due: "", due_iso: new Date(2026, 11, day, h, 59).toISOString() });
  it("whenDue", () => {
    expect([28, 29, 27].map((x) => whenDue(d(x).due_iso, now))).toEqual(["Today, 11:59 PM", "Tomorrow, 11:59 PM", "Past due"]);
    expect(whenDue(d(28, 9).due_iso, now)).toBe("Past due"); // (earlier today)
    expect(whenDue(undefined, now, "Friday")).toBe("Friday");
    expect(whenDue("junk", now, "Friday")).toBe("Friday");
  });
  it("inOrder: soonest first, no date after, past last", () => {
    expect(inOrder([d(20), { title: "none", course: "C", due: "" }, d(31), d(29)], now).map((x) => x.title)).toEqual(["d29", "d31", "none", "d20"]);
  });
  it("daysOf: seven days, each thing once, the rest after", () => {
    const w = daysOf([d(28), d(28, 9), d(30), d(27), { ...d(1), title: "jan", due_iso: new Date(2027, 0, 8).toISOString() }], now);
    expect(w.days.length).toBe(7);
    expect(w.days.map((x) => x.items.length)).toEqual([2, 0, 1, 0, 0, 0, 0]);
    expect(w.later.map((x) => x.title)).toEqual(["jan"]);
  });
  it("just after midnight, last night's work is still there", () => {
    const w = daysOf([d(27)], new Date(2026, 11, 28, 0, 5).getTime());
    expect(w.days[0].items.length).toBe(1);
  });
  it("the week the clocks change still has seven whole days", () => {
    const w = daysOf([], new Date(2027, 2, 12, 12).getTime());
    expect(w.days.map((x) => new Date(x.at).getHours())).toEqual(Array(7).fill(0));
  });
});
it("the screen's first tools are six, no repeats", () => {
  for (const l of [FIRST.alone, FIRST.two]) expect([l.length, new Set(l).size]).toEqual([6, 6]);
});
