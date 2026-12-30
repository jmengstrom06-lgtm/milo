// Dates the student typed and ticked off, in Aevos's lists and in what Milo watches and says.
import { describe, expect, it } from "vitest";
import { dueKey } from "../src/main/dueSync";
import type { DueRow, DueSaid } from "../src/main/dueStore";
import { dueNow, kindOfTitle, momentOf } from "../src/renderer/home/base/dueList";
import { daysOf } from "../src/renderer/home/base/WeekDays";
import { alertBatch, alertLine, dueLine, emptyRadar, keyOf, listDue, mergeScan, withMine, type Radar } from "../src/renderer/radar";

const NOW = new Date(2027, 0, 20, 10, 0).getTime(), DAY = 86400e3, p2 = (n: number) => String(n).padStart(2, "0");
const iso = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const row = (title: string, at: number, o: Partial<DueRow> = {}): DueRow => ({ key: `my-${title}`, title, course: "Biology", classId: "k1", due: "soon", due_iso: iso(at), dueAt: at, allDay: false, kind: "assignment", done: false, typed: true, ...o });
const said = (rows: DueRow[], o: Partial<DueSaid> = {}): DueSaid => ({ rows, ticked: [], how: "none", read: null, from: "", ...o });
const live = (title: string, at: number) => ({ title, course: "Biology", due: "soon", due_iso: iso(at) });
const names = (r: { due: { title: string }[] | null }) => r.due?.map((d) => d.title) ?? null;

describe("one list of what is due", () => {
  it("typed dates stand beside the school's; the same thing is there once; what was ticked is gone", () => {
    const at = NOW + 2 * DAY, r = dueNow([live("Lab 3", at), live("Quiz 2", at)], null, said([row("lab 3", at + 3600e3), row("Essay", at), row("Old one", at, { done: true })], { ticked: [dueKey("Biology", "Quiz 2", iso(at))] }), NOW);
    expect(names(r)).toEqual(["Lab 3", "Essay"]);
    expect(r.due![0].key).toBe(keyOf("Biology", "Lab 3", iso(at)));
  });
  it("no school: the typed ones work by themselves, and nothing is called clear that nobody could read", () => {
    expect(dueNow(null, "setup", said([row("Essay", NOW + DAY)]), NOW)).toMatchObject({ err: null });
    expect(dueNow(null, "setup", said([row("Essay", NOW + 20 * DAY)]), NOW).err).toBe("setup");
    expect(dueNow(null, "setup", said([]), NOW)).toEqual({ due: null, err: "setup" });
    expect(dueNow(null, "signin", said([row("Essay", NOW + DAY)]), NOW)).toMatchObject({ err: "signin" });
    expect(dueNow(null, null, null, NOW)).toEqual({ due: null, err: null });
  });
  it("this Mac has no school and another one does: its list, and it says so when that is old", () => {
    const s = (how: "old" | "fresh") => dueNow(null, "setup", said([row("Lab 3", NOW + DAY, { typed: false, key: "k" })], { how, read: NOW }), NOW);
    expect([names(s("fresh")), s("fresh").err, s("old").err]).toEqual([["Lab 3"], null, "old"]);
  });
  it("the form's day and time are a moment here", () => {
    expect(momentOf("2027-01-20", "")).toEqual({ due: new Date(2027, 0, 20, 23, 59).toISOString(), allDay: true });
    expect(momentOf("2027-01-20", "09:30")).toEqual({ due: new Date(2027, 0, 20, 9, 30).toISOString(), allDay: false });
    expect([momentOf("", "09:30"), momentOf("2027-02-31", "")]).toEqual([null, null]);
    expect(["Midterm 2", "Quiz 4", "Essay"].map(kindOfTitle)).toEqual(["exam", "quiz", "assignment"]);
    expect(daysOf([{ ...live("x", NOW), due_iso: iso(new Date(2027, 0, 20, 23, 59).getTime()) }], NOW).days[0].items).toHaveLength(1);
  });
});

describe("what Milo watches and says", () => {
  const mine = (title: string, at: number) => row(title, at);
  const fed = (): Radar => mergeScan(emptyRadar(), [{ title: "Lab 3", course: "Biology", due: "", due_iso: iso(NOW + 2 * DAY), checked: true, done: false }], NOW, { via: "d2l", covers: { from: NOW - DAY, to: NOW + 60 * DAY } });
  it("a typed date is listed, counted and warned about like one from the school, also with a school connected", () => {
    const r = withMine(fed(), [mine("Essay", NOW + 26 * 3600e3)], [], NOW);
    expect(listDue(r, NOW, 7).map((x) => x.title).sort()).toEqual(["Essay", "Lab 3"]);
    expect(dueLine(r, NOW, 7)).toMatch(/^2 things this week\. First up: Essay/);
    const { shown } = alertBatch(r, NOW + 3 * 3600e3, 5, { portal: true });
    expect(shown.map((a) => a.item.title)).toContain("Essay");
    expect(alertLine(shown.filter((a) => a.item.title === "Essay"), NOW)).toMatch(/^Heads up: Essay/);
    expect(r.lastScan).toBe(fed().lastScan);
  });
  it("never 'New in D2L', never 'all caught up' on typed dates alone", () => {
    const r = withMine(emptyRadar(), [mine("Essay", NOW + 9 * DAY)], [], NOW);
    expect(alertBatch(r, NOW, 5).shown).toEqual([]);
    expect(dueLine(r, NOW, 7)).toBe("Nothing due this week. That's going by the dates you typed in.");
  });
  it("deleted, moved and ticked: gone or moved at once; taken back: there again at the next read", () => {
    let r = withMine(fed(), [mine("Essay", NOW + DAY), mine("Talk", NOW + DAY)], [], NOW);
    r = withMine(r, [mine("Talk", NOW + 3 * DAY)], [], NOW + 1000);
    expect(r.items.map((x) => [x.title, x.dueAt === NOW + 3 * DAY])).toEqual([["Lab 3", false], ["Talk", true]]);
    r = withMine(r, [], [], NOW + 2000);
    expect(r.items.map((x) => x.title)).toEqual(["Lab 3"]);
    const k = keyOf("Biology", "Lab 3", iso(NOW + 2 * DAY)), off = withMine(r, [], [k], NOW + 3000);
    expect(off.items).toEqual([]);
    const back = mergeScan(withMine(off, [], [], NOW + 4000), [{ title: "Lab 3", course: "Biology", due: "", due_iso: iso(NOW + 2 * DAY) }], NOW + 5000, { via: "d2l", covers: { from: NOW - DAY, to: NOW + 60 * DAY } });
    expect(back.items.map((x) => x.title)).toEqual(["Lab 3"]);
    expect(withMine(r, [], [], NOW)).toBe(r);
  });
});
