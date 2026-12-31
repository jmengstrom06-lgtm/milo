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
import { checkMath } from "../src/main/mathcheck";

const small = (b: Record<string, any>) => /haiku/.test(b.model ?? "");
const JPEG = "/9j/4AAQ";
beforeEach(() => void (sent.bodies = []));
afterEach(() => vi.unstubAllEnvs());
describe("the math check, small first", () => {
  const GIVEN = "A store sells 12 boxes at $4 each. What is the total revenue in dollars?";
  const run = async (code: string) => ({ ok: true as const, value: [Number(code)] });
  const check = (answer = "$48") => checkMath("Revenue. 12 times 4 is 48", answer, JPEG, run as never, GIVEN);
  it("off: one check, by the big one", async () => {
    sent.say = () => ({ code: "48", parts: [], checkable: true });
    expect((await check()).status).toBe("match");
    expect(sent.bodies.map(small)).toEqual([false]);
  });
  it("the same result: done, and it saw the picture but never our answer or steps", async () => {
    vi.stubEnv("MILO_SAVE_MATH_SMALL", "1");
    sent.say = () => ({ code: "48", parts: [], checkable: true });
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
      sent.say = (b) => (small(b) ? first : { code: "48", parts: [], checkable: true });
      expect((await check()).status).toBe("match");
      expect(sent.bodies.map(small)).toEqual([true, false]);
    }
    sent.bodies = [];
    await checkMath("Revenue. 12 times 4 is 48", "$48", JPEG, run as never, "");
    expect(sent.bodies.map(small)).toEqual([false]);
  });
  it("a wrong answer is still caught, by the big one", async () => {
    vi.stubEnv("MILO_SAVE_MATH_SMALL", "1");
    sent.say = () => ({ code: "48", parts: [], checkable: true });
    expect((await check("$52")).status).toBe("mismatch");
    expect(sent.bodies.map(small)).toEqual([true, false]);
  });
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
