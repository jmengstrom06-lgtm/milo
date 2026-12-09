// Never dead air, and speaking sooner (src/renderer/progressLine.ts): one short progress line at 1.5 s and none
// when the answer lands first; the first complete sentence of a streamed answer; spoken answers stay short.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstSentence, mayInterject, PROGRESS_MS, progressText, ProgressWatch, spokenPart, SPOKEN_MAX_WORDS } from "../src/renderer/progressLine";

function watch() {
  const shown: { at: number; line: string }[] = [];
  const t0 = Date.now();
  const w = new ProgressWatch({ setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), show: (line) => shown.push({ at: Date.now() - t0, line }) });
  return { w, shown };
}

describe("never dead air", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a slow step: one line at 1.5 s, matched to what he is doing", () => {
    const { w, shown } = watch();
    w.start(() => progressText("look", { text: "look at problem 37" }));
    vi.advanceTimersByTime(PROGRESS_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([{ at: 1500, line: "Reading problem 37" }]);
  });
  it("said once, never repeated, however long the step takes", () => {
    const { w, shown } = watch();
    w.start(() => "Checking D2L");
    vi.advanceTimersByTime(30_000);
    expect(shown).toHaveLength(1);
  });
  it("nothing at all when the answer lands before 1.5 s", () => {
    const { w, shown } = watch();
    w.start(() => "Looking it up");
    vi.advanceTimersByTime(1400);
    w.answered();
    vi.advanceTimersByTime(10_000);
    expect(shown).toEqual([]);
  });
  it("a new request starts its own watch (the old one never fires for it)", () => {
    const { w, shown } = watch();
    w.start(() => "first");
    vi.advanceTimersByTime(1000);
    w.start(() => "second");
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(shown.map((s) => s.line)).toEqual(["second"]);
  });
  it("the line is chosen when it fires (the route may be known by then)", () => {
    const { w, shown } = watch();
    let kind = "chat";
    w.start(() => progressText(kind));
    vi.advanceTimersByTime(1000);
    kind = "classes";
    vi.advanceTimersByTime(500);
    expect(shown[0].line).toBe("Checking D2L");
  });
  it.each([
    ["look", { text: "look at problem 37" }, "Reading problem 37"],
    ["look", {}, "Reading the problem"],
    ["classes", {}, "Checking D2L"],
    ["brief", {}, "Checking D2L"],
    ["kit", { app: "notes", text: "make me a study guide" }, "Writing your guide"],
    ["research", {}, "Looking it up"],
    ["edit_paper", {}, "Reading your paper"],
  ] as const)("%s -> %s", (kind, o, want) => {
    expect(progressText(kind, o)).toBe(want);
  });
  it("the app wires it: started when the work begins, settled by anything he says (not by the line itself)", () => {
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/bb\("card_run"[^\n]*\n[^\n]*\n\s*startProgress\(text\);/);
    expect(app).toMatch(/if \(!opts\.progress\) progress\.current\.answered\(\);/);
    expect(app).toMatch(/void say\(line, \{ progress: true, aside: true \}\)/);
    expect(app).toMatch(/sw\.mark\("box_shown"\);\s*progress\.current\.answered\(\);/);
  });
});

describe("speaking sooner: the first sentence of an answer still being written", () => {
  it("waits for a complete sentence, then hands it over", () => {
    expect(firstSentence("The mean is")).toBeNull();
    expect(firstSentence("The mean is the average.")).toBeNull(); // (the end isn't sure until the next character)
    expect(firstSentence("The mean is the average. It")).toBe("The mean is the average.");
    expect(firstSentence("The mean is the average.", true)).toBe("The mean is the average.");
  });
  it("a one-word 'Yes.' joins the next sentence; 'Dr. Lee' is never cut", () => {
    expect(firstSentence("Yes. It is due Friday. And")).toBe("Yes. It is due Friday.");
    expect(firstSentence("Ask Dr. Lee about it. Then")).toBe("Ask Dr. Lee about it.");
  });
  it("an answer with no sentence end at all is said whole when it is finished", () => {
    expect(firstSentence("about 42", true)).toBe("about 42");
    expect(firstSentence("", true)).toBeNull();
  });
});

describe("spoken answers stay short (2 or 3 sentences, about 15 s); the whole answer stays on screen", () => {
  it("short answers are said whole", () => {
    expect(spokenPart("It's due Friday at 11:59 PM.")).toEqual({ say: "It's due Friday at 11:59 PM.", cut: false });
  });
  it("a long answer: its first sentences, never more than 3", () => {
    const long = "One two three. Four five six. Seven eight nine. Ten eleven twelve. Thirteen.";
    expect(spokenPart(long)).toEqual({ say: "One two three. Four five six. Seven eight nine.", cut: true });
  });
  it("about 15 s at most (45 words)", () => {
    const s = Array.from({ length: 6 }, (_, i) => `${"word ".repeat(20).trim()} number ${i}.`).join(" ");
    const sp = spokenPart(s);
    expect(sp.cut).toBe(true);
    expect(sp.say.split(/\s+/).length).toBeLessThanOrEqual(SPOKEN_MAX_WORDS);
  });
  it("Dec 4: a 3,230-character paper review was read for 2 minutes; now about 15 s", () => {
    const review =
      "Short version: your personal stories sound like you. The theory and research paragraphs are where it starts to sound like AI.\n\n1. The same paragraph shows up in every section. Each topic has a \"this study is limited\" paragraph in nearly the same form:\n- P16: \"These reviews cannot tell me exactly how to pay instructors...\"\n" +
      "- P28: more of the same. ".repeat(60);
    const sp = spokenPart(review);
    expect(sp.cut).toBe(true);
    expect(sp.say.split(/\s+/).length).toBeLessThanOrEqual(SPOKEN_MAX_WORDS);
    expect(sp.say.startsWith("Short version: your personal stories sound like you.")).toBe(true);
    expect(sp.say).not.toMatch(/^\s*[-*]|\n/);
  });
  it("one very long sentence is cut at a natural pause", () => {
    const one = `This is a sentence, ${"with many more words in it ".repeat(12)}until it ends.`;
    const sp = spokenPart(one);
    expect(sp.cut).toBe(true);
    expect(sp.say.split(/\s+/).length).toBeLessThanOrEqual(SPOKEN_MAX_WORDS + 1);
  });
  it("the app says only the short part, puts the whole answer in the chat, and lessons are never cut", () => {
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    expect(app).toMatch(/const sp = opts\.full \|\| opts\.onChunk \? \{ say: text, cut: false \} : spokenPart\(text\);/);
    expect(app).toMatch(/await tts\.play\(sp\.say,/);
    // chat: his voice starts on the first sentence of the streamed answer
    expect(app).toMatch(/const first = await s\.first;[\s\S]{0,700}firstSaid = say\(first, \{ full: true \}\);/);
  });
});

// Integration review, Dec 5 2026: any say() mutes the mic, which refuses a wake still waiting for whisper on this
// Mac and deletes the student's held words. So no timed or unsolicited line starts while a wake is checked or the
// student is mid-line ("Milo, stop" right after a request was thrown away by "Reading problem 37").
describe("timed lines wait for the student", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const app = () => fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");

  it("the rule: never while a wake is pending, the go-ahead window waits, or the student is mid-line (pure)", () => {
    expect(mayInterject({})).toBe(true);
    expect(mayInterject({ wakePending: true })).toBe(false);
    expect(mayInterject({ midLine: true })).toBe(false);
    expect(mayInterject({ goAhead: true })).toBe(false);
  });
  it("progress line skipped while a wake is pending (once per request: it doesn't come later either)", () => {
    const shown: string[] = [];
    const skipped: string[] = [];
    let pending = true;
    const w = new ProgressWatch({ setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), show: (l) => shown.push(l), hold: () => !mayInterject({ wakePending: pending }), skipped: (l) => skipped.push(l) });
    w.start(() => "Reading problem 37");
    vi.advanceTimersByTime(PROGRESS_MS);
    pending = false;
    vi.advanceTimersByTime(30_000);
    expect(shown).toEqual([]);
    expect(skipped).toEqual(["Reading problem 37"]);
  });
  it("App: the progress watch holds on canInterject, built from the mic's wakePending and midLine and the go-ahead window", () => {
    const a = app();
    expect(a).toMatch(/const canInterject = \(\) => mayInterject\(\{ wakePending: !!ears\.current\?\.wakePending, midLine: !!ears\.current\?\.midLine, goAhead: !!wakeFlow\.current\?\.inLine\(\) \}\)/);
    expect(a).toMatch(/new ProgressWatch\(\{[\s\S]{0,300}hold: \(\) => !canInterject\(\)/);
  });
  it("App: a wake stops the pending progress line at once", () => {
    expect(app()).toMatch(/e\.onWake = \(alone, fuzzy, unproven\) => \{\s*if \(testDeaf\.current\) return;\s*(?:lastWakeAt\.current = Date\.now\(\);\s*)?progress\.current\.stop\(\);/);
  });
  it("App: \"That's problem N\" is skipped while a wake is pending or the student is answering", () => {
    const a = app();
    const i = a.indexOf("await say(`That's problem ");
    expect(i).toBeGreaterThan(0);
    expect(a.slice(i - 120, i)).toMatch(/if \(canInterject\(\)\) $/);
  });
  it("App: an unsolicited heads-up (nudge) waits until it may interject", () => {
    expect(app()).toMatch(/const showNudge = \(n: Nudge, tries = 0\) => \{[\s\S]{0,200}if \(!canInterject\(\)\)/);
  });
});
