// The work Milo brings home (src/main/work.ts) and what the new Home base shows from it. Behavior tests, no Electron.
import { describe, expect, it } from "vitest";
import { cleanLines, makeWork, type WorkItem } from "../src/main/work";
import { findTools, freshWork, GROUPS, seaWords, TOOLS, workLine, workText } from "../src/renderer/home/base/data";
import { baseOn } from "../src/renderer/home/base/useBase";

const L = (label: string, answer = "42") => ({ label, answer, filled: false });
const rig = (o: { fail?: boolean; start?: WorkItem[] } = {}) => {
  let disk = JSON.stringify(o.start ?? []);
  let t = 1_000_000;
  let changed = 0;
  const open = () => makeWork({ load: () => JSON.parse(disk), save: (a) => (o.fail ? false : ((disk = JSON.stringify(a)), true)) }, { now: () => t, onChange: () => changed++ });
  return { open, tick: (ms: number) => (t += ms), changed: () => changed, disk: () => JSON.parse(disk) as WorkItem[] };
};

describe("home base closed: nothing is lost", () => {
  it("is on the disk the moment it is saved, and a Home base opened later reads it", () => {
    const r = rig();
    const saved = r.open().save({ title: "HW 7", course: "Accounting", classId: "c1", lines: [L("1"), L("2")] })!;
    expect(saved.ok).toBe(true);
    expect(r.disk()).toHaveLength(1);
    const later = r.open().list(); // a fresh start: only the disk knows
    expect(later[0]).toMatchObject({ title: "HW 7", course: "Accounting", classId: "c1" });
    expect(later[0].lines.map((l) => l.answer)).toEqual(["42", "42"]);
  });
  it("tells the truth when the disk is full, and still shows it now", () => {
    const w = rig({ fail: true }).open();
    expect(w.save({ lines: [L("1")] })!.ok).toBe(false);
    expect(w.list()).toHaveLength(1);
  });
  it("a broken or strange file never stops him", () => {
    const w = makeWork({ load: () => [null, 5, { id: "x" }, { id: "ok", lines: [], updated: 1 }] as never, save: () => true });
    expect(w.list().map((x) => x.id)).toEqual(["ok"]);
  });
  it("says so when something changed, so an open Home base shows it at once", () => {
    const r = rig();
    const w = r.open();
    w.save({ lines: [L("1")] });
    expect(r.changed()).toBe(1);
  });
});

describe("one homework is one piece of work", () => {
  it("'only problem 16', then 'now do the rest': both are in it, once each, the newest answer wins", () => {
    const r = rig();
    const w = r.open();
    const a = w.save({ of: "https://d2l/x", title: "CH10", lines: [L("16a", "old"), L("16b")] })!.item;
    r.tick(60_000);
    const b = w.save({ of: "https://d2l/x", lines: [L("16a", "new"), L("18")] })!.item;
    expect(b.id).toBe(a.id);
    expect(b.title).toBe("CH10");
    expect(b.lines.map((l) => `${l.label}=${l.answer}`)).toEqual(["16b=42", "16a=new", "18=42"]);
    expect(w.list()).toHaveLength(1);
  });
  it("another homework, an unknown one, or the same one days later is its own", () => {
    const r = rig();
    const w = r.open();
    w.save({ of: "a", lines: [L("1")] });
    w.save({ of: "b", lines: [L("1")] });
    w.save({ lines: [L("1")] });
    w.save({ lines: [L("1")] });
    r.tick(3 * 86400e3);
    w.save({ of: "a", lines: [L("1")] });
    expect(w.list()).toHaveLength(5);
    expect(new Set(w.list().map((x) => x.id)).size).toBe(5);
  });
  it("nothing to save is nothing saved, and delete deletes only that one", () => {
    const w = rig().open();
    expect(w.save({ lines: [] })).toBeNull();
    expect(w.save({ lines: "nonsense" })).toBeNull();
    const a = w.save({ lines: [L("1")] })!.item;
    const b = w.save({ lines: [L("2")] })!.item;
    expect(w.remove("nope")).toBe(false);
    expect(w.remove(a.id)).toBe(true);
    expect(w.list().map((x) => x.id)).toEqual([b.id]);
  });
  it("never grows without end", () => {
    const r = rig();
    const w = r.open();
    for (let i = 0; i < 230; i++) r.tick(1), w.save({ lines: [L("1")] });
    expect(w.list()).toHaveLength(200);
    expect(cleanLines(Array.from({ length: 900 }, (_, i) => L(`q${i}`)))).toHaveLength(200);
    expect(cleanLines([L("1", "x".repeat(20_000))])[0].answer).toHaveLength(8000);
  });
});

describe("he never says it is better than it is", () => {
  it("a question he couldn't do, or left empty, needs the student's eye", () => {
    const l = cleanLines([L("1"), L("2", "Needs Stores.xlsx, which I couldn't get."), L("3", "")], ["2"]);
    expect(l.map((x) => !!x.check)).toEqual([false, true, true]);
    expect(workLine({ lines: l })).toBe("1 answered. 2 need your eye.");
  });
  it("counts right for one, all and none", () => {
    expect(workLine({ lines: cleanLines([L("1")]) })).toBe("1 answered.");
    expect(workLine({ lines: cleanLines([L("1"), L("2")]) })).toBe("All 2 answered.");
    expect(workLine({ lines: cleanLines([L("1", "")]) })).toBe("1 needs your eye.");
  });
  it("Copy has every question, also the ones he left", () => {
    expect(workText({ title: "HW", lines: cleanLines([L("1"), L("2", "")]) })).toBe("HW\n\n1\n42\n\n2\n(not answered)");
  });
  it("home shows new work once, not after it was looked at and not an hour later", () => {
    const w = { id: "a", updated: 1000, lines: [] } as unknown as WorkItem;
    expect(freshWork([w], 2000, "")).toBe(w);
    expect(freshWork([w], 2000, "a:1000")).toBeNull();
    expect(freshWork([w], 1000 + 3600e3, "")).toBeNull();
    expect(freshWork([], 1, "")).toBeNull();
  });
});

// (Jake, Dec 29 2026: saved homework follows the student's account. Before that it never left this Mac)
describe("the homework goes to the student's own account, and nowhere else", () => {
  it("only the sync knows about it, never without an email, and never the address it came from", async () => {
    const fs = await import("node:fs");
    for (const f of ["library", "telemetry", "account", "blackbox", "chatSync"]) expect(fs.readFileSync(`src/main/${f}.ts`, "utf8")).not.toMatch(/work\.json|from "\.\/work"/);
    expect(fs.readFileSync("src/main/workSync.ts", "utf8")).toMatch(/if \(me\.guest\) return "guest";[^]*of: ""|of: ""[^]*if \(me\.guest\) return "guest";/);
    const src = fs.readFileSync("src/main/work.ts", "utf8");
    expect(src).not.toMatch(/fetch\(|supabase|https?:/i);
    expect(src).toContain("writeSafe(file()"); // only this user can read it (safeFile.ts: 0o600)
    expect(fs.readFileSync("src/main/safeFile.ts", "utf8")).toContain("mode = 0o600");
  });
});

describe("the tools", () => {
  it("every tool says something, or gives the student a sentence to finish", () => {
    const all = GROUPS.flatMap((g) => TOOLS[g]);
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
    for (const t of all) "pick" in t ? expect(t.pick).toBe("file") : "page" in t ? expect(["voice", "friends"]).toContain(t.page) : "say" in t ? expect(t.say.length).toBeGreaterThan(4) : expect(t.fill).toMatch(/\S $/);
  });
  it("never promises to beat a detector or to turn work in", () => {
    expect(JSON.stringify(TOOLS)).not.toMatch(/detect|undetect|humaniz|submit|turn it in for/i);
  });
  it("are found by name, by what they do and by group", () => {
    expect(findTools("flash")[0][1][0].name).toBe("Flashcards");
    expect(findTools("write cite").flatMap(([, t]) => t.map((x) => x.name))).toContain("Cite this page");
    expect(findTools("zzz")).toEqual([]);
    expect(findTools("")).toHaveLength(GROUPS.length);
  });
});

describe("the water", () => {
  const d = { classes: [{ id: "c1", name: "Financial Accounting" }], due: [{ title: "Homework 7", course: "Financial Accounting I" }, { title: "Homework 7", course: "X" }], notes: [{ title: "Bonds, carrying value and the long way down to maturity", course: "Financial Accounting" }], chats: [{ title: "Why Does This Work" }] };
  it("is made of the student's own things, lit by their class", () => {
    const w = seaWords(d);
    expect(w.find((x) => x.t === "Homework 7")?.k).toBe("c1");
    expect(w.find((x) => x.t === "why does this work")?.k).toBe("you");
    expect(w.filter((x) => x.t === "Homework 7")).toHaveLength(1);
    for (const x of w) expect(x.t.length).toBeLessThanOrEqual(34);
  });
  it("a brand new student still has water", () => {
    expect(seaWords({ classes: [], due: [] }).length).toBeGreaterThan(20);
  });
});

describe("the switch", () => {
  it("off unless it was turned on; MILO_HOME=1 turns it on with the black block for one run", async () => {
    const { prefs, withEnv, setPrefs } = await import("../src/main/prefs");
    expect(baseOn(prefs())).toBe(false);
    expect(baseOn(null)).toBe(false);
    expect(withEnv(prefs(), { MILO_HOME: "1" })).toMatchObject({ newHome: true, newMilo: true, miloBody: "block" });
    expect(withEnv(prefs(), { MILO_HOME: "1", MILO_BLOCK: "flat" })).toMatchObject({ newHome: true, miloBody: "flat" });
    expect(withEnv(prefs(), { MILO_HOME: "0" })).toEqual(prefs());
    expect(baseOn(setPrefs({ newHome: true }))).toBe(true);
    setPrefs({ newHome: false });
  });
});

describe("Stop on the new Home base", () => {
  it("says a word the overlay takes as stop, whatever is on screen", async () => {
    const { parse } = await import("../src/renderer/commands");
    const base = { sheet: false, study: false, notes: false, lesson: false } as never;
    expect(parse("stop", base).kind).toBe("hush");
  });
});
