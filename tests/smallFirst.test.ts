import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-smallfirst", getVersion: () => "0" }, net: {} }));
const sent = vi.hoisted(() => ({ bodies: [] as Record<string, any>[], say: (_b: Record<string, any>): unknown => ({}) }));
vi.mock("../src/main/gateway", async (real) => ({
  ...(await real<object>()),
  anthropic: async (b: Record<string, any>) => {
    sent.bodies.push(b);
    return new Response(JSON.stringify({ content: [{ type: "tool_use", name: b.tools[0].name, input: sent.say(b) }], stop_reason: "tool_use" }));
  },
}));
import { watchCheck } from "../src/main/brain";
import { checkMath, plainMatch } from "../src/main/mathcheck";

const small = (b: Record<string, any>) => /haiku/.test(b.model ?? "");
const JPEG = "/9j/4AAQ";
beforeEach(() => void (sent.bodies = []));
afterEach(() => vi.unstubAllEnvs());
describe("the math check, small first", () => {
  const GIVEN = "A store sells 12 boxes at $4 each. What is the total revenue in dollars?";
  const run = async (code: string) => ({ ok: true as const, value: [Number(code)] });
  const check = (answer = "$48") => checkMath("Revenue. 12 times 4 is 48", answer, JPEG, run as never, GIVEN);
  it("off: one check, by the big one", async () => {
    sent.say = () => ({ code: "48", parts: [], units: ["$"], checkable: true });
    expect((await check()).status).toBe("match");
    expect(sent.bodies.map(small)).toEqual([false]);
  });
  it("the same result: done, and it saw the picture but never our answer or steps", async () => {
    vi.stubEnv("MILO_SAVE_MATH_SMALL", "1");
    sent.say = () => ({ code: "48", parts: [], units: ["$"], checkable: true });
    expect((await check()).status).toBe("match");
    expect(sent.bodies.map(small)).toEqual([true]);
    const c = JSON.stringify(sent.bodies[0].messages);
    expect(c).toContain('"type":"image"');
    expect(c).toContain("12 boxes");
    expect(c).not.toMatch(/48|12 times 4/);
  });
  it("another result, not checkable, or no words of the problem: the check is made as always", async () => {
    vi.stubEnv("MILO_SAVE_MATH_SMALL", "1");
    for (const first of [{ code: "50", parts: [], checkable: true }, { code: "", parts: [], checkable: false }]) {
      sent.bodies = [];
      sent.say = (b) => (small(b) ? first : { code: "48", parts: [], units: ["$"], checkable: true });
      expect((await check()).status).toBe("match");
      expect(sent.bodies.map(small)).toEqual([true, false]);
    }
    sent.bodies = [];
    await checkMath("Revenue. 12 times 4 is 48", "$48", JPEG, run as never, "");
    expect(sent.bodies.map(small)).toEqual([false]);
  });
  it("a wrong answer is still caught, by the big one", async () => {
    vi.stubEnv("MILO_SAVE_MATH_SMALL", "1");
    sent.say = () => ({ code: "48", parts: [], units: ["$"], checkable: true });
    expect((await check("$52")).status).toBe("mismatch");
    expect(sent.bodies.map(small)).toEqual([true, false]);
  });
});
describe("which small match counts", () => {
  const m = (computed: number[], unit = "", labels: string[] = []) => ({ status: "match" as const, computed, labels, units: computed.map(() => unit) });
  it("one plain question, one number, the answer's own unit", () => {
    expect(plainMatch(m([48], "$"), "What is the total revenue in dollars?", "$48")).toBe(true);
    expect(plainMatch(m([7]), "Solve 2x + 3 = 17 for x.", "x = 7")).toBe(true);
    expect(plainMatch(m([1200.5], "km/h"), "How fast is the plane?", "1,200.5 km/h")).toBe(true);
    expect(plainMatch(m([12], "%"), "What share of them is red?", "12 percent")).toBe(true);
  });
  it.each([
    ["half an answer", m([2.22]), "a) Find the first mean. b) Find the second mean.", "2.22"],
    ["roman parts", m([2.22]), "i) Find the first mean. ii) Find the second.", "2.22"],
    ["numbered parts", m([2.22]), "(1) Find the first mean. (2) Find the second.", "2.22"],
    ["parts in words", m([2.22]), "Part A: Find the first mean. Part B: Find the second.", "2.22"],
    ["two things asked", m([5]), "Find the mean and the standard deviation of 4, 5, 6", "5"],
    ["two questions", m([5]), "What is the mean? What is the median?", "5"],
    ["another unit", m([60], "km/h"), "How fast is it in m/s?", "60 m/s"],
    ["no unit", m([60]), "How fast is it in m/s?", "60 m/s"],
    ["half the unit", m([60], "miles"), "How fast is it in feet per second?", "60 miles per hour"],
    ["a unit with a power", m([48], "cm"), "What is the area?", "48 cm^2"],
    ["a profit that is a loss", m([150], "$"), "It sold for 300, it was bought for 450. What is the profit?", "$150"],
    ["a change that went down", m([15], "$"), "The price went from 80 to 65. What is the change?", "$15"],
    ["below zero", m([-3]), "Solve for x", "x = -3"],
    ["two numbers", m([1, 2]), "Find them", "1"],
    ["two sentences", m([5]), "Find the mean of 4, 5 and 6. Find the standard deviation of them.", "5"],
    ["a list of things", m([5]), "Find the mean, median, range of these", "5"],
    ["an &", m([5]), "Find the mean & standard deviation", "5"],
    ["as well as", m([5]), "Find the area as well as the perimeter", "5"],
    ["parts with no space", m([5]), "(a)Find the area (b)Find the perimeter", "5"],
    ["a second root", m([7]), "Solve x^2 = 49", "x = 7"],
    ["asked in another unit", m([60], "km/h"), "How fast is it in meters per second?", "60 km/h"],
    ["minus", m([7]), "What is five minus twelve?", "7"],
    ["a part's number", m([5], "", ["a"]), "Find the mean", "5"],
  ])("%s goes on to the big check", (_n, v, given, answer) => expect(plainMatch(v, given, answer)).toBe(false));
});
describe("watch me work, small first", () => {
  const size = { width: 10, height: 10 }, fine = { found_mistake: false, confidence: 1, hint: "" }, bad = { found_mistake: true, confidence: 0.9, hint: "Check it" };
  it("nothing wrong: one small look. Something wrong: the big one decides. Asked by the student, or off: the big one at once", async () => {
    vi.stubEnv("MILO_SAVE_WATCH_SMALL", "1");
    sent.say = () => fine;
    await watchCheck(JPEG, size);
    expect(sent.bodies.map(small)).toEqual([true]);
    sent.bodies = [];
    sent.say = (b) => (small(b) ? bad : fine);
    expect(await watchCheck(JPEG, size)).toMatchObject({ ok: true, data: { found_mistake: false } });
    expect(sent.bodies.map(small)).toEqual([true, false]);
    sent.bodies = [];
    await watchCheck(JPEG, size, true);
    vi.stubEnv("MILO_SAVE_WATCH_SMALL", "0");
    await watchCheck(JPEG, size);
    expect(sent.bodies.map(small)).toEqual([false, false]);
  });
});
