// The list, the names, the sums and the count of a whole homework. The AI is a fake here.
import { describe, expect, it } from "vitest";
import { forgetList, isWarm, listOnce, answerThem, fillIn, groups, listQuestions, misquoted, pick, problemsOf, STATS, toldAs, toQuestions, wantsAll, workOut, type Ask, type AskPick, type Question } from "../src/main/homeworkAsk";

const q = (problem: string, part = "", extra = "", more: { section?: string; files?: string[] } = {}) => ({ section: "", files: [], ...more, problem, part, extra, asks: `what ${problem}${part}${extra} asks` });
const names = (...raw: ReturnType<typeof q>[]) => toQuestions(raw).map((x) => x.label);

describe("names", () => {
  it("the page of Dec 24, whatever the numbers are; an extra task after the last part, also when the AI puts it first", () => {
    expect(names(q("37", "", "80% CI"), ...[..."abcde"].map((c) => q("37", c)), q("38", "a"), q("38", "b"), q("38", "c"), q("38", "", "82% CI"), q("17"), q("17", "", "80% CI"), q("8.A1"), q("8.A2", "a", "95%"), q("8.A2", "a", "90%"), q("8.A2", "b", "95%"), q("8.A2", "b", "90%"), q("8.A3", "a"), q("8.A3", "b"), q("8.A4"), q("8.A5"))).toEqual(
      ["37a", "37b", "37c", "37d", "37e", "37 80% CI", "38a", "38b", "38c", "38 82% CI", "17", "17 80% CI", "8.A1", "8.A2a 95%", "8.A2a 90%", "8.A2b 95%", "8.A2b 90%", "8.A3a", "8.A3b", "8.A4", "8.A5"]);
  });
  it("never cut, never the same twice, no number: counted", () => {
    expect(names(q("Review Exercise 12.34", "a"))).toEqual(["Review Exercise 12.34a"]);
    expect(names(q("Question 3"), q("#4."), q("5)", "(b)"))).toEqual(["3", "4", "5b"]);
    expect(names(q(""), q(""), q(""))).toEqual(["1", "2", "3"]);
    expect(names(q("1", "", "", { section: "Part I" }), q("1", "", "", { section: "Part II" }), q("2", "", "", { section: "Part II" }))).toEqual(["Part I 1", "Part II 1", "2"]);
    expect(names(q("1"), q("1"))).toEqual(["1", "1 (2)"]);
    expect(new Set(names(...Array.from({ length: 40 }, () => q("7", "a")))).size).toBe(40);
  });
  it("an extra task hung on one part belongs to the whole problem; several values of one part stay with it", () => {
    expect(names(q("37", "b"), q("37", "c"), q("37", "c", "80% CI"), q("37", "d"), q("38", "a", "95%"), q("38", "a", "90%"))).toEqual(["37b", "37c", "37d", "37 80% CI", "38a 95%", "38a 90%"]);
    expect(names(q("37", "c"), q("37", "c", "80%"), q("37", "d"), q("37", "d", "80%"))).toEqual(["37c", "37c 80%", "37d", "37d 80%"]);
  });
  it("a problem with only several values keeps their order; junk is no question", () => {
    expect(names(q("4", "", "95%"), q("4", "", "90%"))).toEqual(["4 95%", "4 90%"]);
    expect(toQuestions([null, {}, { problem: "3" }, { problem: 5, asks: "x" }] as never).map((x) => x.label)).toEqual(["5"]);
  });
  it("groups: whole problems together, every question in one", () => {
    const list = toQuestions([...[..."abcde"].map((c) => q("37", c)), ...[..."abc"].map((c) => q("38", c)), ...Array.from({ length: 20 }, (_, i) => q(String(i + 1)))]);
    const g = groups(list);
    expect(g.flat().map((x) => x.id)).toEqual(list.map((x) => x.id));
    expect(g[0].map((x) => x.label)).toEqual(["37a", "37b", "37c", "37d", "37e"]);
    expect(Math.max(...g.map((x) => x.length))).toBeLessThanOrEqual(8);
  });
});

describe("which ones he wants (Dec 25: only problem sixteen, and he did all ten)", () => {
  const list = toQuestions([..."abcd"].map((c) => q("16", c)).concat([..."abc"].map((c) => q("18", c)), [q("TimeWasted"), q("Store_Layouts"), q("Store_Layouts")]));
  const says = (r: object) => { const sent: string[] = []; const ask: AskPick = async (_s, what) => (sent.push(what), { ok: true, data: r }); return { ask, sent }; };
  it("nothing chosen: all of them, and the AI is not even asked", async () => {
    for (const s of ["Show me the answers.", "Milo, do my homework please", "Can you do all of the questions on this page for me?", "do my whole homework", "just show me the answers", ""]) {
      expect(wantsAll(s), s).toBe(true);
      expect(await pick(list, s, null, async () => { throw new Error("asked"); })).toEqual({ ok: true, data: { ids: list.map((x) => x.id), ask: "" } });
    }
    for (const s of ["only do problem sixteen", "do my homework but skip the last one", "do 16", "do the first two problems", "do part b", "do the rest", "do the problem about airlines", "all but 18", "do a", "just do a and i", "only part a."]) expect(wantsAll(s), s).toBe(false);
  });
  it("the AI sees problems, not lines: counted from the top, with the printed number", async () => {
    const f = says({ ids: [1, 2, 3, 4] });
    expect(await pick(list, "only 16", { said: "do 18", labels: ["18a"] }, f.ask)).toEqual({ ok: true, data: { ids: [1, 2, 3, 4], ask: "" } });
    expect(f.sent[0]).toMatch(/PROBLEM 1 from the top of 4, printed number 16:/);
    expect(f.sent[0]).toMatch(/PROBLEM 4 from the top of 4, no printed number \("Store_Layouts"\):\n  id 9: .*\n  id 10: /);
    expect(f.sent[0]).toMatch(/"do 18" and got: 18a/);
    expect(problemsOf(list).map((b) => b.length)).toEqual([4, 3, 1, 2]);
  });
  it("only ids of the list, in its order; nothing fits: he asks, and does nothing", async () => {
    expect(await pick(list, "x 5", null, says({ ids: [5, 99, "2"] }).ask)).toMatchObject({ data: { ids: [2, 5] } });
    expect(await pick(list, "do 40", null, says({ ids: [], ask: "" }).ask)).toEqual({ ok: true, data: { ids: [], ask: "I see problems 16, 18, TimeWasted and Store_Layouts. Which one do you want?" } });
    expect(await pick(list, "do 40", null, async () => ({ ok: false, text: "busy" }))).toEqual({ ok: false, text: "busy" });
  });
  it("said back the way a student says it", () => {
    expect([[1, 2, 3, 4], [2], [1, 2, 3, 4, 5, 6, 7], [2, 7], [8], [1, 2, 3, 4, 8]].map((ids) => toldAs(list, ids))).toEqual(["problem 16", "16b", "problems 16 and 18", "16b and 18c", "TimeWasted", "problems 16 and TimeWasted"]);
    const two = toQuestions([q("TimeWasted", "a"), q("TimeWasted", "b"), q("1", "", "", { section: "Part I" }), q("1", "", "", { section: "Part II" })]);
    expect(toldAs(two, [1, 2])).toBe("TimeWasted");
    expect(toldAs(two, [4])).toBe("Part II 1");
  });
  it("a second sentence of a question is no question of its own; its words are kept", () => {
    const [one, ...rest] = toQuestions([q("8.A1"), { ...q("8.A1", "", "narrower interval"), asks: "how to narrow it" }]);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ label: "8.A1", asks: "what 8.A1 asks; also: how to narrow it" });
  });
  it("an answer that says it was skipped is no answer", async () => {
    let n = 0;
    const r = await answerThem([], [list[0]], "", "", { ask: async () => ({ ok: true, data: { answers: [{ id: 1, calc: [], work: "", missing: "", answer: n++ ? "yes" : "Skipped, as you asked." }] } }) });
    expect(r).toMatchObject({ data: [{ answer: "yes" }] });
  });
});

describe("sums are done by the computer", () => {
  const one = async (...s: string[]) => (await workOut([s]))[0];
  it("the values of the tables", async () => {
    const x = await one("z(0.95)", "z(0.82)", "t(0.95, 19)", "t(0.99, 39)", "t(0.8, 49)", "normcdf(1.5)", "norminv(0.1)", "tcdf(-2.1, 12)", "chi2cdf(9.4877, 4)", "fcdf(3.4928, 2, 20)", "binompdf(3, 10, 0.5)", "binomcdf(3, 10, 0.5)", "poissoncdf(2, 3)", "choose(52, 5)", "normcdf(-9)", "t(0.95, 1)");
    [1.959964, 1.340755, 2.093024, 2.707913, 1.299069, 0.9331928, -1.2815516, 0.0287763, 0.95, 0.95, 0.1171875, 0.171875, 0.4231901, 2598960, 0, 12.7062047].forEach((w, i) => expect(x[i], String(i)).toBeCloseTo(w, w > 100 ? 0 : 5));
  });
  it("a later one uses an earlier one, one that is broken spoils no other, nothing gets out of the box", async () => {
    expect(await workOut([["384/1007", "z(0.95)*Math.sqrt(c1*(1-c1)/1007)", "c1-c2"], ["1+", "2*3"], [], ["process.exit()", "require('fs')", "while(true){}"]])).toEqual([[expect.closeTo(0.38133, 5), expect.closeTo(0.03, 4), expect.closeTo(0.35133, 4)], [NaN, 6], [], [NaN, NaN, NaN]].map((s, i, a) => (i < 0 ? a[i] : s)));
  });
  it("a sum that never ends spoils no other answer", async () => {
    expect(await workOut([["2+2"], ["(()=>{while(true){}})()"], ["3*3"]])).toEqual([[4], [NaN], [9]]);
  });
  it("the numbers in their places", () => {
    expect(fillIn("95% CI: {1:4} to {2:4}", [0.351329, 0.41133])).toBe("95% CI: 0.3513 to 0.4113");
    expect(fillIn("${1:2}, n = {2}", [12551.004, 1046])).toBe("$12,551.00, n = 1046");
    expect(fillIn("{1:2}", [-0.0001])).toBe("0.00");
    expect(fillIn("{3}", [1])).toBeNull();
    expect(fillIn("{1}", [NaN])).toBeNull();
    expect(fillIn("the set {a, b}", [])).toBe("the set {a, b}");
  });
  it("the box knows no word more than it needs", () => expect(STATS).not.toMatch(/require|import|fetch/));
});

describe("answers", () => {
  const list = toQuestions([q("1"), q("2"), q("3", "", "", { files: ["Miami"] })]);
  const fake = (...replies: object[][]) => {
    const asked: string[] = [];
    const ask: Ask = async (_p, what) => (asked.push(what), { ok: true, data: { answers: replies.shift() ?? [] } });
    return { ask, asked };
  };
  const a = (id: number, answer: string, calc: string[] = [], missing = "") => ({ id, answer, calc, work: "w", missing });
  it("what is left out, or has a sum that does not run, is asked for once more; the rest is not asked again", async () => {
    const f = fake([a(1, "one"), a(3, "{1:1}", ["1+"])], [a(3, "{1:1}", ["1+1.5"]), a(1, "other")]);
    const r = await answerThem([{ text: "x" }], list, "DATA FILE Miami", "", f);
    expect(r).toEqual({ ok: true, data: [{ id: 1, answer: "one", work: "w" }, { id: 2, answer: null, work: "" }, { id: 3, answer: "2.5", work: "w" }] });
    expect(f.asked[1]).not.toMatch(/id 1: /);
    expect(f.asked[1]).toMatch(/id 2: [\s\S]*id 3: [\s\S]*calc 1/);
    expect(f.asked).toHaveLength(2);
  });
  it("a number said again in the words must be the one that was worked out", async () => {
    expect(misquoted("90% CI ({1:4}, {2:4}): between 60.1% and 67.9%", [0.59779, 0.6822])).toBe("60.1");
    for (const fine of ["between 59.8% and 68.2%", "largest at 0.5", "margin .03 asked, 95% sure", "17.0 - 6.2", "8.A4 and $1,503.00"]) expect(misquoted(fine, [0.59779, 0.6822, 0.4921]), fine).toBeNull();
    const f = fake([a(1, "{1:4}, so 60.1%", ["0.59779"]), a(2, "two"), a(3, "three")], [a(1, "{1:4}, so {2:1}%", ["0.59779", "100*c1"])]);
    expect(await answerThem([], list, "", "", f)).toMatchObject({ data: [{ answer: "0.5978, so 59.8%" }, {}, {}] });
    expect(f.asked[1]).toMatch(/60\.1/);
  });
  it("a file that is not there is said, never a number", async () => {
    const f = fake([a(1, "one"), a(2, "two"), a(3, "1503", [], "Miami")]);
    const r = await answerThem([], list, "", "", f);
    expect(r).toMatchObject({ ok: true, data: [{}, {}, { answer: null, file: "Miami" }] });
    expect(f.asked).toHaveLength(1);
  });
  it("the AI fails: said, not hidden; at the limit he does not ask twice", async () => {
    let n = 0;
    expect(await answerThem([], list, "", "", { ask: async () => (n++, { ok: false, text: "You've hit today's limit. It resets at midnight." }) })).toMatchObject({ ok: false });
    expect(n).toBe(1);
    expect(await listQuestions([], "", async () => ({ ok: true, data: {} }))).toEqual({ ok: true, data: [] });
  });
  it("an answer for a question nobody asked about changes nothing", async () => {
    const r = await answerThem([], [list[0]] as Question[], "", "", fake([a(9, "x"), a(1, "one")]));
    expect(r).toEqual({ ok: true, data: [{ id: 1, answer: "one", work: "w" }] });
  });
});

describe("the list is read once", () => {
  it("whether the AI still has these pages in its memory: after a call that sent them, for 4 minutes", async () => {
    forgetList();
    const pages = [{ text: "homework one" }], ask = async () => ({ ok: true as const, data: { questions: [{ section: "", problem: "16", part: "a", extra: "", asks: "x", files: [] }], answers: [{ id: 1, calc: [], work: "", answer: "4", missing: "" }] } }), now = Date.now();
    expect(isWarm(pages)).toBe(false);
    const l = await listOnce(pages, "", ask);
    expect([isWarm(pages), isWarm([{ text: "another one" }]), isWarm(pages, now + 5 * 60_000)]).toEqual([true, false, false]);
    forgetList();
    if (l.ok) await answerThem(pages, l.data, "", "", { ask });
    expect(isWarm(pages)).toBe(true);
    forgetList();
    await listOnce(pages, "", async () => ({ ok: false as const, kind: "other" as never, text: "no" }));
    expect(isWarm(pages)).toBe(false);
  });
  it("the same homework: the same list, a copy; another file, an error, nothing found or \"you skipped some\": read again", async () => {
    forgetList();
    let reads = 0, got: unknown = { questions: [{ section: "", problem: "16", part: "a", extra: "", asks: "x", files: [] }] }, ok = true;
    const ask = async () => (reads++, ok ? { ok: true as const, data: got as never } : { ok: false as const, kind: "other" as never, text: "no" });
    const one = [{ text: "homework one" }], two = [{ text: "homework two" }];
    const a = await listOnce(one, "", ask);
    if (a.ok) a.data[0].label = "changed by somebody";
    expect(await listOnce(one, "only do 16", ask)).toMatchObject({ ok: true, again: true, data: [{ label: "16a" }] });
    expect(reads).toBe(1);
    for (const s of ["you missed one", "you skipped some", "do all of them, there are ten", "that's not all"]) await listOnce(one, s, ask);
    expect(reads).toBe(5);
    await listOnce(two, "", ask);
    expect(reads).toBe(6);
    forgetList();
    ok = false;
    expect((await listOnce(one, "", ask)).ok).toBe(false);
    (ok = true), (got = { questions: [] });
    await listOnce(one, "", ask);
    await listOnce(one, "", ask);
    expect(reads).toBe(9);
  });
});
