// A confidence interval has to fit the margin of error said beside it (nightly run: margin $92.76, interval $0.00 to
// $3734.42, and "all answered"). The AI is a fake here; the sums run in the real sandbox.
import { describe, expect, it } from "vitest";
import { answerThem, toQuestions, type Ask } from "../src/main/homeworkAsk";

const list = toQuestions(["1", "2"].map((problem) => ({ section: "", files: [], problem, part: "", extra: "", asks: `what ${problem} asks` })));
const a = (id: number, answer: string, calc: string[] = []) => ({ id, answer, calc, work: "w", missing: "" });
const fake = (...replies: object[][]) => {
  const asked: string[] = [];
  const ask: Ask = async (_p, what) => (asked.push(what), { ok: true, data: { answers: replies.shift() ?? [] } });
  return { ask, asked };
};
/** What the retry says about one id (the list of questions before it names every id, so it does not count). */
const noteFor = (what: string, id: number) => (what.split("There are no data files.")[1] ?? "").split(/(?=\bid \d)/).find((s) => new RegExp(`^id ${id}\\b`).test(s)) ?? "";
const expectNote = (what: string, id: number) => {
  expect(noteFor(what, id)).toMatch(/margin/i);
  expect(noteFor(what, id)).toMatch(/interval/i);
};
const answers = (r: Awaited<ReturnType<typeof answerThem>>) => (r.ok ? r.data.map((x) => x.answer) : []);

/** First reply does not fit, second does: asked twice, the second is what comes back. */
const askedAgain = async (bad: string, good: string) => {
  const f = fake([a(1, bad)], [a(1, good)]);
  const r = await answerThem([], [list[0]], "", "", f);
  expect(f.asked).toHaveLength(2);
  expectNote(f.asked[1], 1);
  expect(answers(r)).toEqual([good]);
};
/** Accepted on the first try: asked once, the answer as it was written. */
const takenAtOnce = async (text: string) => {
  const f = fake([a(1, text)], [a(1, "asked again")]);
  const r = await answerThem([], [list[0]], "", "", f);
  expect(f.asked).toHaveLength(1);
  expect(answers(r)).toEqual([text]);
};

// the real one: c1 is the mean, the margin is c2
const TEXT = "The margin of error is ${2:2}. The 95% CI for the mean annual home premium in Ohio is ${3:2} to ${4:2}.";
const MARGIN = "t(0.95,23)*219.6825732/Math.sqrt(24)";
const WRONG = ["1867.2083", MARGIN, "1867.2083-c1", "1867.2083+c1"];
const RIGHT = ["1867.2083", MARGIN, "1867.2083-c2", "1867.2083+c2"];

describe("an interval that does not fit its margin of error is asked for again", () => {
  it("the real case: the formulas pointed at the mean, not the margin", async () => {
    const f = fake([a(1, TEXT, WRONG)], [a(1, TEXT, RIGHT)]);
    const r = await answerThem([], [list[0]], "", "", f);
    expect(f.asked).toHaveLength(2);
    expectNote(f.asked[1], 1);
    expect(answers(r)[0]).toContain("$1774.44 to $1959.97");
    expect(answers(r)[0]).not.toContain("$0.00");
  });
  it("wrong both times: asked twice and no more, the second answer is accepted as it comes (decided, as for a misquoted number)", async () => {
    const f = fake([a(1, TEXT, WRONG)], [a(1, TEXT, ["1867.2083", MARGIN, "1867.2083-c2", "1867.2083+c1"])], [a(1, "a third try")]);
    const r = await answerThem([], [list[0]], "", "", f);
    expect(f.asked).toHaveLength(2);
    expectNote(f.asked[1], 1);
    expect(answers(r)).toEqual(["The margin of error is $92.76. The 95% CI for the mean annual home premium in Ohio is $1774.44 to $3734.42."]);
  });
  it("of two questions only the wrong one is asked again; the other keeps its first answer", async () => {
    const fits = "The margin of error is 2.50. The interval is 10.00 to 15.00.";
    const f = fake([a(1, fits), a(2, TEXT, WRONG)], [a(1, "other"), a(2, TEXT, RIGHT)]);
    const r = await answerThem([], list, "", "", f);
    expect(f.asked).toHaveLength(2);
    expect(f.asked[1]).not.toMatch(/\bid 1\b/);
    expectNote(f.asked[1], 2);
    expect(answers(r)[0]).toBe(fits);
    expect(answers(r)[1]).toContain("$1774.44 to $1959.97");
  });
  it("large numbers, with the commas the computer puts in", async () => {
    const text = "The margin of error is ${1:2}. The CI is ${2:2} to ${3:2}.";
    const f = fake([a(1, text, ["1200", "52000-52000", "52000+c1"])], [a(1, text, ["1200", "52000-c1", "52000+c1"])]);
    const r = await answerThem([], [list[0]], "", "", f);
    expect(f.asked).toHaveLength(2);
    expectNote(f.asked[1], 1);
    expect(answers(r)).toEqual(["The margin of error is $1200.00. The CI is $50,800.00 to $53,200.00."]);
  });
  it.each([
    ["lower bound right, upper bound wrong", "The margin of error is $92.76. The CI is $1774.44 to $3734.42."],
    ["(A, B)", "The margin of error is 2.30. The 95% CI is (10.00, 20.00)."],
    ["(A, B) with dollars and thousands commas", "The margin of error is $92.76. The CI is ($1,774.44, $3,734.42)."],
    ["[A, B]", "The margin of error is 2.30. The 95% CI is [10.00, 20.00]."],
    ["between A and B", "The margin of error is 2.30. The mean is between 10.00 and 20.00."],
    ["from A to B", "The margin of error is 2.30. The interval runs from 10.00 to 20.00."],
    ["Margin Of Error: in other letters", "Margin Of Error: 2.30. CI: 10.00 to 20.00."],
    ["margin of error =", "The margin of error = 2.30, CI 10.00 to 20.00."],
    ["margin of error of about", "With a margin of error of about 2.30, the CI is 10.00 to 20.00."],
    ["margin of error ≈", "The margin of error ≈ 2.30 and the CI is 10.00 to 20.00."],
  ])("does not fit: %s", async (_name, bad) => {
    await askedAgain(bad, "The margin of error is 5.00. The CI is 10.00 to 20.00.");
  });
  it.each([
    ["margin in percent, proportions", "The margin of error is 3%. The CI is 0.30 to 0.48."],
    ["margin as a proportion, percents", "The margin of error is 0.03. The CI is 30% to 48%."],
    ["both in percent", "The margin of error is 3%. The CI is 30% to 48%."],
  ])("does not fit after either factor: %s", async (_name, bad) => {
    await askedAgain(bad, "The margin of error is 3%. The CI is 42% to 48%.");
  });
});

describe("accepted on the first try", () => {
  it("right the first time, the numbers from the computer", async () => {
    const f = fake([a(1, TEXT, RIGHT)]);
    const r = await answerThem([], [list[0]], "", "", f);
    expect(f.asked).toHaveLength(1);
    expect(answers(r)).toEqual(["The margin of error is $92.76. The 95% CI for the mean annual home premium in Ohio is $1774.44 to $1959.97."]);
  });
  it.each([
    ["a margin and no interval", "The margin of error is $92.76 at 95% confidence."],
    ["an interval and no margin", "The 95% CI for the mean is $0.00 to $3734.42."],
    ["rounded, within 1%", "The margin of error ≈ 3.183. The CI is 12.20 to 18.57."],
    ["rounded, within one unit of the last place shown", "The margin of error is 0.02. The CI is 0.41 to 0.46."],
    ["margin in percent, interval in proportions", "The margin of error is 3%. The CI is 0.42 to 0.48."],
    ["margin as a proportion, interval in percent", "The margin of error is 0.03. The CI is 42% to 48%."],
    ["(A, B)", "The margin of error is 2.30. The CI is (10.00, 14.60)."],
    ["[A, B]", "The margin of error is 2.30. The CI is [10.00, 14.60]."],
    ["between A and B", "The margin of error is 2.30. The mean is between 10.00 and 14.60."],
    ["from A to B", "The margin of error is 2.30. The interval runs from 10.00 to 14.60."],
    ["thousands commas", "The margin of error is $92.76. The CI is $1,774.44 to $1,959.97."],
    ["a negative lower bound", "The margin of error is 2.30. The CI is -1.20 to 3.40."],
    ["two intervals, one margin", "The margin of error is 2.30. The 95% CI is 10.00 to 14.60 and the 90% CI is 10.37 to 14.23."],
    ["two margins, one interval", "At 90% the margin of error is 1.93; at 99% the margin of error is 3.02. The CI is 10.00 to 20.00."],
  ])("%s", async (_name, text) => {
    await takenAtOnce(text);
  });
});
