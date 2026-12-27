// The shared screen's rules: who teaches whom, how far a round is, where a quiz split, and when to offer something (or not).
import { describe, expect, it } from "vitest";
import type { RoomLine, RoomThing } from "../src/main/friends";
import { tame } from "../src/main/friends";
import { markOf } from "../src/main/friendsAct";
import { abouts, fitOf, leftOver, matchUp, nudge, onStage, splitOn, talkOf, teaching, timerEnd, twinOf } from "../src/renderer/home/base/roomLogic";
import { solvedLines, solvedTitle } from "../src/renderer/solvedWork";
import { makeWork } from "../src/main/work";

let n = 0;
const thing = (mine: boolean, data: Record<string, unknown>, x: Partial<RoomThing> = {}): RoomThing => ({ id: `t${++n}`, kind: "guide", title: "T", data, mine, by: mine ? "Ann" : "Ben", at: new Date(1e12 + n * 1000).toISOString(), shown: false, ...x }) as RoomThing;
const line = (who: RoomLine["who"], at: number): RoomLine => ({ id: `l${++n}`, at: new Date(at).toISOString(), who, name: who, body: "hi" }) as RoomLine;

describe("the two Milos fit them together", () => {
  it("what someone asked for comes first, each way, and a shared weak spot is the quiz", () => {
    const a = { strong: ["Bonds", "Adjusting entries"], weak: ["Depreciation", "Leases"] }, b = { strong: ["depreciation methods"], weak: ["adjusting entries", "leases"] };
    expect(matchUp(a, b)).toEqual({ turns: [{ iTeach: true, topic: "adjusting entries", asked: true }, { iTeach: false, topic: "Depreciation", asked: true }], quiz: "Leases" });
    const other = matchUp(b, a); // both screens say the same thing
    expect(other.turns.map((t) => [!t.iTeach, t.topic.toLowerCase()]).sort()).toEqual(matchUp(a, b).turns.map((t) => [t.iTeach, t.topic.toLowerCase()]).sort());
  });
  it("nobody asked: each teaches what they know; nothing listed: nothing made up", () => {
    expect(matchUp({ strong: ["Bonds"], weak: [] }, { strong: ["Leases"], weak: [] })).toEqual({ turns: [{ iTeach: true, topic: "Bonds", asked: false }, { iTeach: false, topic: "Leases", asked: false }], quiz: null });
    expect(matchUp({ strong: [], weak: [] }, { strong: [], weak: [] })).toEqual({ turns: [], quiz: null });
    expect(matchUp({ strong: ["Bonds"], weak: [] }, { strong: ["bonds"], weak: [] }).turns).toHaveLength(1);
    expect(matchUp({ strong: ["R"], weak: [] }, { strong: [], weak: ["Regression"] }).turns[0].asked).toBe(false); // a short word is not half of a long one
  });
  it("only what they chose to show, the newest list, and odd data is nothing", () => {
    const t = [thing(true, { about: true, strong: ["Old"], weak: [] }), thing(true, { about: true, strong: ["New", 4, ""], weak: "x" })];
    expect(abouts(t)).toMatchObject({ mine: { strong: ["New"], weak: [] }, theirs: null });
  });
});
describe("teaching each other", () => {
  it("explain, say back, check, from both sides, whoever pressed Start", () => {
    for (const adder of [true, false])
      for (const teaches of [true, false]) {
        const t = thing(adder, { teach: true, topic: "Bonds", adderTeaches: teaches }), iTeach = adder === teaches;
        expect(teaching(t, [t])).toMatchObject({ iTeach, step: "explain", said: null });
        const wrong = thing(!iTeach, { explain: t.id, text: "not the teacher" });
        expect(teaching(t, [t, wrong]).step).toBe("explain");
        const e = thing(iTeach, { explain: t.id, text: "E" }), b = thing(!iTeach, { back: t.id, text: "B" });
        expect(teaching(t, [t, e])).toMatchObject({ step: "back", said: "E" });
        expect(teaching(t, [t, e, b])).toMatchObject({ step: "done", back: "B" });
      }
  });
  it("the small marks are not things to open", () => {
    const t = thing(true, { teach: true, topic: "Bonds" });
    expect(onStage([t, thing(true, { about: true }), thing(true, { explain: t.id, text: "E" }), thing(true, { timer: true }), thing(true, { piece: true, text: "p" })])).toEqual([t]);
  });
});
describe("the quiz and the timer", () => {
  const qs = [{ q: "1" }, { q: "2" }];
  it("says where they split, only once both answers are shown", () => {
    const q = thing(true, { questions: qs }, { kind: "quiz", myAnswer: { picks: [0, 1] }, theirAnswer: { picks: [0, 0] }, shown: true } as Partial<RoomThing>);
    expect(splitOn(q)).toEqual([qs[1]]);
    expect(splitOn({ ...q, shown: false })).toEqual([]);
  });
  it("one timer, and it ends", () => {
    const t = thing(false, markOf({ mark: "timer", minutes: 25 }, 1000)!.data);
    expect(timerEnd([t], 1000)).toMatchObject({ mine: false, left: 25 * 60_000 });
    expect(timerEnd([t], 1000 + 25 * 60_000)).toBeNull();
    expect(timerEnd([thing(true, { timer: true, until: "x" })], 0)).toBeNull();
  });
});
describe("only these shapes go to a friend", () => {
  it("trims, caps, and refuses empty ones", () => {
    expect(markOf({ mark: "about", strong: [" a  b ", 5, ...Array(9).fill("x")], weak: null })!.data).toEqual({ about: true, strong: ["a b", "x", "x", "x", "x", "x"], weak: [] });
    for (const a of [{ mark: "about" }, { mark: "teach", topic: " " }, { mark: "explain", text: "x" }, { mark: "back", item: "i" }, { mark: "nope" }]) expect(markOf(a)).toBeNull();
    expect(Date.parse(String(markOf({ mark: "timer", minutes: 1e9 }, 0)!.data.until))).toBe(90 * 60_000);
  });
});
describe("the talk", () => {
  it("in order, with each one's Milo and what was put up", () => {
    const t = [thing(true, { about: true, strong: ["Bonds"], weak: ["Leases"] }), thing(false, { about: true, strong: ["Leases"], weak: ["Bonds"] }), thing(false, { questions: [] }, { kind: "quiz", title: "Quiz 1" })];
    const s = talkOf([line("me", 1e12)], t, "Ann", "Ben");
    expect(s.map((x) => [x.who, x.name])).toEqual([["me", "You"], ["agents", "Ann's Milo"], ["agents", "Ben's Milo"], ["agents", "Your two Milos"], ["event", "Ben"]]);
    expect(s[3].body).toBe("Here's a fit: Ann teaches Bonds and Ben teaches Leases. Then a quiz on Leases.");
  });
});
describe("a quiet suggestion", () => {
  const o = { things: [] as RoomThing[], friend: "Ben", now: 1e12 + 60_000, busy: false, gone: new Set<string>() };
  it("none while they talk evenly, are busy, or alone", () => {
    const even = Array.from({ length: 12 }, (_, i) => line(i % 2 ? "me" : "friend", 1e12));
    expect(nudge({ ...o, lines: even })).toBeNull();
    const quiet = { ...o, lines: even, now: 1e12 + 9 * 60_000 };
    expect(nudge(quiet)).toMatchObject({ does: "teach" });
    expect(nudge({ ...quiet, busy: true })).toBeNull();
    expect(nudge({ ...quiet, friend: "" })).toBeNull();
    expect(nudge({ ...quiet, gone: new Set([nudge(quiet)!.key]) })).toBeNull(); // Not now means not now
  });
  it("one person doing all of it", () => {
    expect(nudge({ ...o, lines: Array.from({ length: 10 }, () => line("me", 1e12)) })!.text).toContain("Let Ben explain one back");
    expect(nudge({ ...o, lines: Array.from({ length: 10 }, () => line("friend", 1e12)) })!.text).toContain("Ben has done most");
  });
});
describe("a solved snap, saved to a class", () => {
  const l = { topic: "Odds", problem_text: "P(A)?", steps: [{ write: "$1/2$", say: "half" }, { say: "Only said" }, {}], answer: "B) 1/2" };
  it("the problem, the steps, the answer; empty steps are left out", () => {
    expect(solvedLines(l).map((x) => [x.label, x.answer])).toEqual([["The problem", "P(A)?"], ["Step 1", "$1/2$"], ["Step 2", "Only said"], ["Answer", "B) 1/2"]]);
    expect([solvedTitle(l), solvedTitle({ steps: [], problem_text: "Line\nTwo" }), solvedTitle({ steps: [] })]).toEqual(["Odds", "Line", "Problem"]);
  });
  it("is its own piece, in the class they picked: two problems on one topic never run together", () => {
    const w = makeWork({ load: () => [], save: () => true });
    const save = () => w.save({ lines: solvedLines(l), title: solvedTitle(l), course: "Statistics", classId: "c1", solved: true })!.item;
    const a = save(), b = save();
    expect(a.id).not.toBe(b.id);
    expect(w.list()).toHaveLength(2);
    expect(w.list()[0]).toMatchObject({ solved: true, classId: "c1", course: "Statistics" });
  });
});

describe("what the review found", () => {
  it("both screens always say the same match, even when both know the same thing", () => {
    const a = { id: "a", at: "1", strong: ["Derivatives"], weak: ["Limits"] }, b = { id: "b", at: "1", strong: ["Derivatives"], weak: ["Series"] };
    const mine = fitOf({ mine: a, theirs: b })!, theirs = fitOf({ mine: b, theirs: a })!;
    expect(mine.turns).toHaveLength(1);
    expect(mine.turns[0].iTeach).toBe(!theirs.turns[0].iTeach);
    expect(mine.quiz).toBe(theirs.quiz);
    expect(matchUp({ strong: ["微分"], weak: [] }, { strong: [], weak: ["積分"] }).turns[0].asked).toBe(false);
  });
  it("odd data from a friend's app can't break the page", () => {
    const bad = JSON.parse('{"toString":1,"valueOf":1,"__proto__":{"x":1}}');
    const data = tame({ teach: true, topic: bad, picks: [bad], until: bad, n: 1e999, deep: [[[[[[[[1]]]]]]]] }) as Record<string, unknown>;
    expect(() => [String(data.topic), String(data.deep), Number((data.picks as unknown[])[0])]).not.toThrow();
    const t = thing(false, data);
    expect(() => [talkOf([], [t], "A", "B"), timerEnd([thing(false, { timer: true, until: data.until })], 0), teaching(t, [t])]).not.toThrow();
    expect(timerEnd([thing(false, { timer: true, until: "2999-01-01" })], 0)).toBeNull(); // no timer that never ends
  });
  it("two Starts at once: both go to the older one, and the other goes away by itself", () => {
    const x = thing(true, { teach: true, topic: "Bonds", adderTeaches: true }), y = thing(false, { teach: true, topic: "bonds", adderTeaches: false });
    expect(twinOf(y, [x, y]).id).toBe(x.id);
    expect(leftOver([x, y], 0)).toBeNull(); // mine is the one that stays
    expect(leftOver([{ ...x, mine: false }, { ...y, mine: true }], 0)).toBe(y.id);
    const done = [x, thing(true, { explain: x.id, text: "E" }), thing(false, { back: x.id, text: "B" })];
    expect(twinOf(y, [...done, y]).id).toBe(y.id); // "Again" is a new round
  });
  it("small things that are over are cleared: old list, ended timer, parts of a round taken off", () => {
    const old = thing(true, { about: true, strong: ["a"] }), now = thing(true, { about: true, strong: ["b"] });
    expect(leftOver([old, now], 0)).toBe(old.id);
    expect(leftOver([now], 0)).toBeNull();
    expect(leftOver([old, now], 0, new Set([old.id]))).toBeNull(); // one that failed never holds up the rest
    const e = thing(true, { explain: "gone", text: "E" }), t = thing(true, { timer: true, until: new Date(1000).toISOString() });
    expect([leftOver([e], 0), leftOver([t], 999), leftOver([t], 1001), leftOver([thing(false, { explain: "gone" })], 0)]).toEqual([e.id, null, t.id, null]);
  });
});
