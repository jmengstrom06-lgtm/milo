// The bench "spec: journal from a syllabus" fails in CI with different symptoms and we cannot see what the AI
// returned. shapeOfSpecAnswer describes the SHAPE of the raw first answer (never any of its words), and buildSpec
// keeps it in lastSpecShape so the bench can print it when a spec case fails.
// Format pinned here:
//   `key:shape` for part_headings source_rule choices questions checks ai_policy textbooks total_words style title voice
//   (that order, one space between); shapes: missing | null | array[N] | string(N) | string(N)jsonok | string(N)jsonbad
//   | object{a,b} (sorted, at most 8 keys, then ",+M" inside the braces) | number | boolean; then optional
//   " retry:asked=<bool>,fixed=<bool>".
import { afterEach, describe, expect, it, vi } from "vitest";

type Reply = { ok: true; data: Record<string, unknown> } | { ok: false; text: string } | "throw";
const ai = vi.hoisted(() => ({ queues: {} as Record<string, unknown[]>, calls: [] as { name: string; body: unknown }[] }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: unknown, name: string) => {
    ai.calls.push({ name, body });
    const q = ai.queues[name] ?? [];
    const r = (q.length > 1 ? q.shift() : q[0]) as Reply | undefined; // the last answer repeats
    if (r === "throw") throw new Error("network down");
    return r ?? { ok: false, text: "no answer queued" };
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

import * as mod from "../src/main/assignmentSpec";
import { buildSpec, shapeOfSpecAnswer } from "../src/main/assignmentSpec";

afterEach(() => {
  ai.queues = {};
  ai.calls = [];
});

const KEYS = ["part_headings", "source_rule", "choices", "questions", "checks", "ai_policy", "textbooks", "total_words", "style", "title", "voice"];
const GOOD_RULE = { min_total: 12, per_part: 2, scholarly: true, not_counted: "the textbooks" };
const GOOD = {
  title: "T",
  style: "APA",
  voice: "first person",
  total_words: 900,
  part_headings: ["A", "B"],
  source_rule: GOOD_RULE,
  choices: [{ id: "c1", question: "Pick", options: ["x", "y"], pick: 1 }],
  questions: [{ id: "q1", question: "Q", hint: "h", part: "all" }],
  checks: ["one", "two", "three"],
  ai_policy: "none",
  textbooks: [],
};
const shape = (data: Record<string, unknown> | null | undefined, retry?: { asked: boolean; fixed: boolean }) => shapeOfSpecAnswer(data, retry);
/** the shape of one key, read out of the full line */
const part = (line: string, key: string) => line.split(" ").find((p) => p.startsWith(`${key}:`));

describe("shapeOfSpecAnswer: the whole line", () => {
  it("a well formed answer, keys in the fixed order, one space between", () => {
    expect(shape(GOOD)).toBe(
      "part_headings:array[2] source_rule:object{min_total,not_counted,per_part,scholarly} choices:array[1] questions:array[1] checks:array[3] ai_policy:string(4) textbooks:array[0] total_words:number style:string(3) title:string(1) voice:string(12)"
    );
  });
  it("lists exactly the 11 keys in order", () => {
    const line = shape(GOOD);
    expect(line.split(" ").map((p) => p.slice(0, p.indexOf(":")))).toEqual(KEYS);
  });
  it("null and undefined data: every key is missing", () => {
    const all = KEYS.map((k) => `${k}:missing`).join(" ");
    expect(shape(null)).toBe(all);
    expect(shape(undefined)).toBe(all);
    expect(shape({})).toBe(all);
  });
  it("keys that are not in the list are not printed", () => {
    expect(shape({ ...GOOD, parts: [1, 2], extra_key: "x" })).not.toMatch(/extra_key|parts:/);
  });
});

describe("shapeOfSpecAnswer: source_rule", () => {
  it("an object lists its sorted keys", () => expect(part(shape({ source_rule: { scholarly: true, min_total: 1 } }), "source_rule")).toBe("source_rule:object{min_total,scholarly}"));
  it("an empty object", () => expect(part(shape({ source_rule: {} }), "source_rule")).toBe("source_rule:object{}"));
  it("missing", () => expect(part(shape({}), "source_rule")).toBe("source_rule:missing"));
  it("null", () => expect(part(shape({ source_rule: null }), "source_rule")).toBe("source_rule:null"));
  it("JSON text that parses", () => {
    const t = JSON.stringify(GOOD_RULE);
    expect(part(shape({ source_rule: t }), "source_rule")).toBe(`source_rule:string(${t.length})jsonok`);
  });
  it("JSON text that does not parse", () => {
    const t = '{"min_total": 12, "per_part"';
    expect(part(shape({ source_rule: t }), "source_rule")).toBe(`source_rule:string(${t.length})jsonbad`);
  });
  it("a plain string that does not start with [ or { has no json note", () => expect(part(shape({ source_rule: "12" }), "source_rule")).toBe("source_rule:string(2)"));
  it("an array of text starting with [ that parses", () => expect(part(shape({ source_rule: "[1]" }), "source_rule")).toBe("source_rule:string(3)jsonok"));
});

describe("shapeOfSpecAnswer: choices and the other list keys", () => {
  it("choices as an array", () => expect(part(shape({ choices: [{}, {}, {}] }), "choices")).toBe("choices:array[3]"));
  it("choices as an empty array", () => expect(part(shape({ choices: [] }), "choices")).toBe("choices:array[0]"));
  it("choices as JSON text", () => {
    const t = JSON.stringify([{ id: "a", question: "q", options: ["x"], pick: 1 }]);
    expect(part(shape({ choices: t }), "choices")).toBe(`choices:string(${t.length})jsonok`);
  });
  it("choices as broken JSON text", () => {
    const t = '[{"id":"a","question"';
    expect(part(shape({ choices: t }), "choices")).toBe(`choices:string(${t.length})jsonbad`);
  });
  it("choices as null", () => expect(part(shape({ choices: null }), "choices")).toBe("choices:null"));
  it("questions and checks and textbooks and part_headings read the same way", () => {
    const line = shape({ questions: "[]", checks: null, textbooks: ["a"], part_headings: "not a list" });
    expect(part(line, "questions")).toBe("questions:string(2)jsonok");
    expect(part(line, "checks")).toBe("checks:null");
    expect(part(line, "textbooks")).toBe("textbooks:array[1]");
    expect(part(line, "part_headings")).toBe("part_headings:string(10)");
  });
});

describe("shapeOfSpecAnswer: objects, numbers, booleans", () => {
  it("keys are sorted", () => expect(part(shape({ source_rule: { z: 1, a: 2, m: 3 } }), "source_rule")).toBe("source_rule:object{a,m,z}"));
  it("exactly 8 keys: all shown, no +M", () => {
    const o = Object.fromEntries("abcdefgh".split("").map((k) => [k, 1]));
    expect(part(shape({ source_rule: o }), "source_rule")).toBe("source_rule:object{a,b,c,d,e,f,g,h}");
  });
  it("more than 8 keys: the first 8 sorted, then +M", () => {
    const o = Object.fromEntries("jihgfedcbakl".split("").map((k) => [k, 1])); // 12 keys
    expect(part(shape({ source_rule: o }), "source_rule")).toBe("source_rule:object{a,b,c,d,e,f,g,h,+4}");
  });
  it("numbers", () => {
    expect(part(shape({ total_words: 5650 }), "total_words")).toBe("total_words:number");
    expect(part(shape({ total_words: 0 }), "total_words")).toBe("total_words:number");
  });
  it("a number where a text is expected is still just number", () => expect(part(shape({ style: 3 }), "style")).toBe("style:number"));
  it("booleans", () => expect(part(shape({ title: true, voice: false }), "title")).toBe("title:boolean"));
  it("an array under total_words is an array", () => expect(part(shape({ total_words: [1, 2] }), "total_words")).toBe("total_words:array[2]"));
  it("a string's length is its length, empty included", () => {
    expect(part(shape({ title: "" }), "title")).toBe("title:string(0)");
    expect(part(shape({ title: "abcde" }), "title")).toBe("title:string(5)");
  });
});

describe("shapeOfSpecAnswer never prints a value", () => {
  it("a string value", () => {
    const line = shape({ title: "SECRET WORDS", voice: "SECRET WORDS", ai_policy: "SECRET WORDS", style: "SECRET WORDS" });
    expect(line).not.toContain("SECRET");
    expect(line).not.toContain("WORDS");
    expect(part(line, "title")).toBe("title:string(12)");
  });
  it("a string of JSON text with words in it", () => {
    const line = shape({ source_rule: '{"not_counted":"SECRET WORDS"}', choices: '[{"question":"SECRET WORDS"}]' });
    expect(line).not.toContain("SECRET");
    expect(line).not.toContain("not_counted");
  });
  it("a string starting with [ that is not JSON", () => expect(shape({ title: "[SECRET WORDS" })).not.toContain("SECRET"));
  it("a nested object value", () => {
    const line = shape({ source_rule: { not_counted: "SECRET WORDS", min_total: 12, scholarly: true }, choices: [{ question: "SECRET WORDS" }], checks: ["SECRET WORDS"], textbooks: [{ reference: "SECRET WORDS" }] });
    expect(line).not.toContain("SECRET");
    expect(line).not.toContain("WORDS");
    expect(line).not.toMatch(/\b12\b.*scholarly:true/);
    expect(part(line, "source_rule")).toBe("source_rule:object{min_total,not_counted,scholarly}");
  });
  it("numbers are not printed as values", () => expect(shape({ total_words: 5650 })).not.toContain("5650"));
  it("a very long string prints only its length", () => {
    const line = shape({ ai_policy: "x".repeat(5000) });
    expect(part(line, "ai_policy")).toBe("ai_policy:string(5000)");
    expect(line.length).toBeLessThan(400);
  });
});

describe("shapeOfSpecAnswer: the retry suffix", () => {
  it("no retry argument: no suffix", () => expect(shape(GOOD)).not.toContain("retry"));
  it("asked, not fixed", () => expect(shape(GOOD, { asked: true, fixed: false }).endsWith(" retry:asked=true,fixed=false")).toBe(true));
  it("asked and fixed", () => expect(shape(GOOD, { asked: true, fixed: true }).endsWith(" retry:asked=true,fixed=true")).toBe(true));
  it("not asked", () => expect(shape(GOOD, { asked: false, fixed: false }).endsWith(" retry:asked=false,fixed=false")).toBe(true));
  it("the suffix goes after the 11 keys, with data null too", () => {
    expect(shape(null, { asked: true, fixed: false })).toBe(`${KEYS.map((k) => `${k}:missing`).join(" ")} retry:asked=true,fixed=false`);
  });
});

describe("lastSpecShape and buildSpec (fake AI)", () => {
  const WITH_COUNT = "Assignment: Brief\nInstructions:\nWrite a 900-word paper on campus bike lanes using at least 5 scholarly sources.";
  const REFLECTION = "Assignment: Reflection 3\nInstructions:\nIn 500 words, reflect on Tuesday's guest lecture.";
  const EMPTY_RULE = { min_total: 0, per_part: 0, scholarly: false, not_counted: "" };
  const first = (source_rule: unknown, extra: Record<string, unknown> = {}): Reply => ({
    ok: true,
    data: { title: "First title", style: "APA", voice: "plain", total_words: 900, part_headings: ["Intro", "Body"], source_rule, choices: [], questions: [], checks: ["c"], ai_policy: "", textbooks: [], ...extra },
  });
  const parts: Reply = { ok: true, data: { parts: [{ heading: "Intro", goal: "g", words: 450, structure: "", sources: 1, experience: false }, { heading: "Body", goal: "g", words: 450, structure: "a | b", sources: 1, experience: true }] } };
  const setup = (specReplies: Reply[]) => {
    ai.queues = { assignment_spec: specReplies, assignment_parts: [parts] };
  };
  const lastShape = () => (mod as unknown as { lastSpecShape: string }).lastSpecShape;

  it("lastSpecShape is exported and starts as a string", () => expect(typeof lastShape()).toBe("string"));

  it("a good answer: buildSpec sets lastSpecShape to the shape of that answer, no retry flag", async () => {
    setup([first(GOOD_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s).not.toBeNull();
    expect(lastShape()).toBe(shapeOfSpecAnswer((first(GOOD_RULE) as { data: Record<string, unknown> }).data));
    expect(part(lastShape(), "source_rule")).toBe("source_rule:object{min_total,not_counted,per_part,scholarly}");
    expect(lastShape()).not.toContain("asked=true");
  });

  it("a source_rule that arrives as unreadable text shows up as text in lastSpecShape, and the retry flag says asked=true", async () => {
    setup([first("12"), first("still bad")]);
    await buildSpec(WITH_COUNT);
    expect(part(lastShape(), "source_rule")).toBe("source_rule:string(2)");
    expect(lastShape().endsWith(" retry:asked=true,fixed=false")).toBe(true);
  });

  it("a fixed retry: asked=true,fixed=true", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE)]);
    await buildSpec(WITH_COUNT);
    expect(lastShape().endsWith(" retry:asked=true,fixed=true")).toBe(true);
  });

  it("a retry that throws: asked=true,fixed=false", async () => {
    setup([first(EMPTY_RULE), "throw"]);
    await buildSpec(WITH_COUNT);
    expect(lastShape().endsWith(" retry:asked=true,fixed=false")).toBe(true);
  });

  it("no retry needed (brief states no count): never says asked=true", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE)]);
    await buildSpec(REFLECTION);
    expect(lastShape()).not.toContain("asked=true");
  });

  it("choices, questions and source_rule all arriving as text are all visible in one line", async () => {
    setup([first('{"min_total":0', { choices: "[{broken", questions: "[]", checks: "x" })]);
    await buildSpec(REFLECTION);
    const line = lastShape();
    expect(part(line, "source_rule")).toBe("source_rule:string(14)jsonbad");
    expect(part(line, "choices")).toBe("choices:string(8)jsonbad");
    expect(part(line, "questions")).toBe("questions:string(2)jsonok");
    expect(part(line, "checks")).toBe("checks:string(1)");
  });

  it("lastSpecShape holds only shapes: none of the answer's words", async () => {
    setup([first(GOOD_RULE, { title: "ZEBRA TITLE", voice: "ZEBRA VOICE", ai_policy: "ZEBRA POLICY" })]);
    await buildSpec(WITH_COUNT);
    expect(lastShape()).not.toContain("ZEBRA");
    expect(lastShape()).not.toContain("the textbooks");
  });

  it("each buildSpec call sets it fresh from its own first answer", async () => {
    setup([first(GOOD_RULE)]);
    await buildSpec(WITH_COUNT);
    const one = lastShape();
    setup([first("12", { choices: null }), first("12")]);
    await buildSpec(WITH_COUNT);
    expect(lastShape()).not.toBe(one);
    expect(part(lastShape(), "choices")).toBe("choices:null");
  });

  // buildSpec's own result must not change: same fake answers, same Spec as before this change
  it("returns the same Spec as before: good answer", async () => {
    setup([first(GOOD_RULE)]);
    expect(await buildSpec(WITH_COUNT)).toEqual({
      title: "First title",
      style: "APA",
      voice: "plain",
      totalWords: 900,
      parts: [
        { heading: "Intro", goal: "g", words: 450, components: [], sources: 1, experience: false },
        { heading: "Body", goal: "g", words: 450, components: ["a", "b"], sources: 1, experience: true },
      ],
      sourceRule: { minTotal: 12, perPart: 2, scholarly: true, notCounted: "the textbooks" },
      choices: [],
      questions: [],
      checks: ["c"],
      aiPolicy: "",
      textbooks: [],
    });
  });

  it("returns the same Spec as before: empty rule, retry fixes it (only the rule changes), 2 spec calls", async () => {
    setup([first(EMPTY_RULE), first(GOOD_RULE, { title: "Retry title" })]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.title).toBe("First title");
    expect(s?.sourceRule).toEqual({ minTotal: 12, perPart: 2, scholarly: true, notCounted: "the textbooks" });
    expect(s?.parts.map((p) => p.heading)).toEqual(["Intro", "Body"]);
    expect(ai.calls.map((c) => c.name)).toEqual(["assignment_spec", "assignment_spec", "assignment_parts"]);
  });

  it("returns the same Spec as before: empty twice keeps the empty rule", async () => {
    setup([first(EMPTY_RULE), first(EMPTY_RULE)]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.sourceRule).toEqual({ minTotal: 0, perPart: 0, scholarly: false, notCounted: "" });
    expect(s?.totalWords).toBe(900);
    expect(ai.calls.filter((c) => c.name === "assignment_spec").length).toBe(2);
  });

  it("returns the same Spec as before: choices and questions given as JSON text are still read", async () => {
    const choices = JSON.stringify([{ id: "c1", question: "Pick a topic", options: ["x", "y"], pick: 1 }]);
    const questions = JSON.stringify([{ id: "q1", question: "Tell us", hint: "h", part: "Body" }]);
    setup([first(GOOD_RULE, { choices, questions })]);
    const s = await buildSpec(WITH_COUNT);
    expect(s?.choices).toEqual([{ id: "c1", question: "Pick a topic", options: ["x", "y"], pick: 1 }]);
    expect(s?.questions).toEqual([{ id: "q1", question: "Tell us", hint: "h", part: "Body" }]);
  });

  it("returns the same Spec as before: a failed first call is still null", async () => {
    ai.queues = { assignment_spec: [{ ok: false, text: "overloaded" }] };
    expect(await buildSpec(WITH_COUNT)).toBeNull();
    expect(mod.lastSpecError).toBe("overloaded");
  });

  it("returns the same Spec as before: no parts is still null", async () => {
    ai.queues = { assignment_spec: [first(GOOD_RULE)], assignment_parts: [{ ok: true, data: { parts: [] } }] };
    expect(await buildSpec(WITH_COUNT)).toBeNull();
    expect(mod.lastSpecError).toContain("no parts in the answer");
  });
});
