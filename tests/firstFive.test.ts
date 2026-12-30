// The first five minutes of Aevos (src/renderer/home/base/firstLogic.ts): who sees it, where it goes on, its words, and that every
// promise in it is kept by code that is really there.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { choicesFor, classInSyllabus, classNames, going, gotHelp, keepFirst, newcomer, nextStep, PROMISES, readFirst, REMOVE_ASK, SAY, SEES, shortName, STEPS, subjectFor, tidyName, todos, topicFor, typedClass, withClasses, MOST, type First } from "../src/renderer/home/base/firstLogic";

const store = (o: Record<string, string> = {}) => ({ o, getItem: (k: string) => o[k] ?? null, setItem: (k: string, v: string) => void (o[k] = v) });
const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const said = (...t: string[]) => [{ messages: t.map((text) => ({ role: "milo" as const, text, at: 1 })) }];

describe("who sees it, and where it goes on", () => {
  it("a new student starts at hello; anyone who used Aevos before never sees it", () => {
    expect(readFirst(store())).toEqual({ step: "hello" });
    expect(readFirst(store({ "milo.onboarded": "1" }))).toBeNull();
    expect(readFirst(store({ "milo.home.welcomed": "1" }))).toBeNull();
    expect(readFirst(store({ "milo.home.chats": '[{"id":"a"}]' }))).toBeNull();
    expect(readFirst(store({ "milo.home.chats": "[]" }))).toEqual({ step: "hello" });
    expect(newcomer(store({ "milo.home.chats": "{broken" }))).toBe(false); // (something is there: not new)
  });
  it("closed half way, it goes on at that step, also once they have a chat", () => {
    for (const step of STEPS) {
      const s = store();
      keepFirst(s, { step, helped: true });
      s.o["milo.home.chats"] = '[{"id":"a"}]';
      expect(readFirst(s)).toEqual({ step, helped: true });
    }
  });
  it("Milo on the screen is told only when they are home, whichever way they came", () => {
    const s = store();
    for (const step of STEPS.slice(0, -1)) (keepFirst(s, { step }), expect(s.o["milo.onboarded"]).toBeUndefined());
    keepFirst(s, { step: "home" });
    expect(s.o["milo.onboarded"]).toBe("1");
    expect(s.o["milo.lastBrief"]).toBe(new Date().toDateString()); // (no spoken good morning right after)
    expect(going(readFirst(s))).toBe(false);
  });
  it("a brand new Mac doesn't know yet, for one frame, that it has Aevos: the welcome still comes (found by the smoke test)", () =>
    expect(src("src/renderer/home/base/First.tsx")).toContain("useState<First | null>(() => readFirst(localStorage))"));
  it("the steps go in order and end at home", () => {
    let at: First["step"] = "hello";
    const seen = [at];
    while (at !== "home") seen.push((at = nextStep(at)));
    expect(seen).toEqual(STEPS);
    expect(nextStep("home")).toBe("home");
  });
});

describe("their name and classes", () => {
  it("a name is tidied, never changed when they wrote it on purpose", () => expect(["  maya ", "mary-jane o", "McKenna", "DJ"].map(tidyName)).toEqual(["Maya", "Mary-Jane O", "McKenna", "DJ"]));
  it("reads several at once", () => {
    expect(classNames("stats, us history and bio")).toEqual(["Stats", "US History and Bio"]); // (one with "and" in it can be one class)
    expect(classNames("microeconomics; intro to psychology\nbis 20263, Stats, stats, 123")).toEqual(["Microeconomics", "Intro to Psychology", "BIS 20263", "Stats"]);
  });
  it("adds each once, with a color of its own, and stops at the most there are", () => {
    const l = withClasses([], ["Stats", "Biology"], 1), more = withClasses(l, ["stats", "Spanish I"], 2);
    expect(more.map((c) => [c.name, c.subject])).toEqual([["Stats", "stats"], ["Biology", "science"], ["Spanish I", "language"]]);
    expect(new Set(more.map((c) => c.color)).size).toBe(3);
    expect(new Set(more.map((c) => c.id)).size).toBe(3);
    expect(withClasses(more, "abcdefghijklmn".split("").map((x) => `Class ${x}`))).toHaveLength(MOST);
    expect(subjectFor("Basket weaving")).toBe("other");
  });
  it("only a class typed there and then can be taken out in the welcome, also when it is shown again", () => {
    const first = src("src/renderer/home/base/First.tsx");
    expect(first).toContain("{added.current.has(c.id) && <button aria-label={`Take out");
    expect(first).toContain("useRef(new Set<string>())");
  });
  it("finds the class in a syllabus, or says nothing", () => {
    expect(classInSyllabus("Texas Christian University\nFall 2026\nECON 10223 Principles of Microeconomics\nInstructor: A. Smith", "x.pdf")).toBe("Principles of Microeconomics");
    expect(classInSyllabus("MATH 10043-015\nELEMENTARY STATISTICS\nSyllabus", "x.pdf")).toBe("Elementary Statistics");
    expect(classInSyllabus("Course Syllabus\nSpring 2027", "Marketing_Syllabus_Spring2027.docx")).toBe("Marketing");
    expect(classInSyllabus("Course Syllabus", "syllabus.pdf")).toBe("");
  });
});

describe("a class they typed", () => {
  it("can be renamed and removed; one from the school can't", () => {
    expect(typedClass({ id: "cabc0", code: "" }, "")).toBe(true);
    expect(typedClass({ id: "cabc0", code: "" }, "https://tcu.brightspace.com")).toBe(true);
    expect(typedClass({ id: "d2labc0", code: "" }, "")).toBe(false);
    expect(typedClass({ id: "cabc0", code: "ECON 10223" }, "https://tcu.brightspace.com")).toBe(false); // (typed first, then found at the school)
    expect(REMOVE_ASK("Bio")).toBe("Remove Bio? Its chats and files stay in Aevos, unsorted.");
  });
});
describe("opening the app", () => {
  it("opens to Home, and stays quiet when the Mac started it", () => expect(src("src/main/main.ts")).toMatch(/newHome && \(!smokeOn\(\) \|\| process\.env\.MILO_HOME === "1"\) && !selfTestOn\(\) && !jobBenchOn\(\) && !startedAtLogin\(\)\) openHome\(isDev\)/));
  it("no early picture of the screen for a line nobody surely said to him", () => expect(src("src/renderer/App.tsx")).toContain("else if (lookOk && likelyScreen(text, ctx)) void window.milo.precapture"));
});

describe("long names, many classes", () => {
  const long = "202710-ECON-10223-045 Principles of Microeconomics: Markets, Prices and Public Policy Honors";
  it("a headline holds any name", () => {
    expect(long.length).toBeGreaterThanOrEqual(88);
    expect(SAY.inside(long).length).toBeLessThanOrEqual(64);
    expect(SAY.inside("Statistics")).toBe("Everything for Statistics lives here");
    expect(shortName(long)).toBe("Principles of Microeconomics…");
    expect(shortName("Introduction to Psychology and Human Behavior")).toBe("Introduction to Psychology and…");
    expect(shortName("x".repeat(90))).toBe(`${"x".repeat(34)}…`);
  });
  it("more classes than he holds: the school's number is said", async () => {
    const { mergeD2l } = await import("../src/main/classSync");
    const { SUBJECT_WORDS, COLORS } = await import("../src/main/subjects");
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Class ${i}`, short: `Topic${"abcdefghijklmnopq"[i]}`, code: "", subject: "" }));
    const go = (n: number) => mergeD2l([], list(n), SUBJECT_WORDS, COLORS, (i) => `d2l${i}`);
    expect([go(9).classes.length, go(9).more]).toEqual([9, undefined]);
    expect([go(15).classes.length, go(15).more]).toEqual([MOST, 15]);
    expect(SAY.cut(15)).toBe("Your school lists 15. I can hold 12, so I took the first ones.");
  });
});
describe("one real thing", () => {
  const d = { name: "Microeconomics", online: true, files: false, due: [] };
  it("comes from their class", () => {
    expect(choicesFor(d).map((c) => c.id)).toEqual(["notes", "photo", "lock"]);
    expect(choicesFor(d)[0].say).toBe("Make me notes on supply and demand for Microeconomics");
    expect(choicesFor({ ...d, files: true, due: [{ title: "Quiz 2" }] }).map((c) => c.id)).toEqual(["guide", "photo", "week"]);
    expect(topicFor("Basket weaving")).toBe("");
    expect(choicesFor({ ...d, name: "Basket weaving" })[0].say).toBe("Make me notes on how to study for Basket weaving");
  });
  it("with no wifi, only what works without it", () => expect(choicesFor({ ...d, online: false }).map((c) => c.id)).toEqual(["lock", "board"]));
  it("is done by an answer, never by a limit or a sorry", () => {
    expect(gotHelp(said("Supply is what sellers bring, demand is what buyers want."))).toBe(true);
    for (const t of ["You've used this month's AI for trying Milo without an account. Sign in with your email in Settings, Account, and we can keep going.", "I didn't get an answer to that one. Try again, or say it another way.", "I couldn't write that. Try again in a moment, or ask me another way.", "Okay."]) expect(gotHelp(said(t)), t).toBe(false);
  });
});

describe("the list on Home", () => {
  it("ticks itself, and offers to sign in only after the first real help", () => {
    const d = { name: "", classes: 0, helped: false, guest: true };
    expect(todos({ step: "home" }, d).map((x) => x.done)).toEqual([false, false, false, false]);
    const l = todos({ step: "home", helped: true, out: true }, { ...d, name: "Maya", classes: 2 });
    expect(l.map((x) => [x.id, x.done])).toEqual([["name", true], ["class", true], ["help", true], ["desk", true], ["account", false]]);
    expect(todos({ step: "home", helped: true }, { ...d, guest: false }).at(-1)).toMatchObject({ id: "account", done: true });
  });
});

describe("the words", () => {
  const all = [...Object.values(SAY).map((x) => (typeof x === "function" ? (x as (s: never) => string)("Statistics" as never) : x)), ...PROMISES.map((x) => x.text), ...SEES.flatMap((x) => [x.what, x.how]), ...[true, false].flatMap((online) => [true, false].flatMap((files) => choicesFor({ name: "Statistics", online, files, due: [{ title: "Quiz 2" }] }).flatMap((c) => [c.label, c.hint])))];
  it("are short and plain", () => {
    for (const t of all) {
      expect(t.split(/\s+/).length, t).toBeLessThanOrEqual(18);
      expect(t, t).not.toMatch(/[\u2013\u2014]|!/);
      expect(t, t).not.toMatch(/\b(?:approved|FERPA|guarantee|never leaves|100%|private by|secure)\b/i);
    }
  });
  it("every promise is kept by code that is there", () => {
    expect(PROMISES).toHaveLength(3);
    for (const x of [...PROMISES, ...SEES]) for (const [file, words] of x.kept) expect(src(file).includes(words), `${"text" in x ? x.text : x.what}: ${file}`).toBe(true);
  });
  it("hands-free listening is off for a new student", async () => {
    const { handsFreeWanted } = await import("../src/renderer/micPolicy");
    expect(handsFreeWanted(null)).toBe(false);
  });
  it("a submit button on a school site is always the student's", async () => {
    const { turnsInGradedWork } = await import("../src/main/commit");
    for (const b of ["Submit", "Turn in", "Submit Quiz", "Finish attempt"]) expect(turnsInGradedWork(b, "https://tcu.brightspace.com/d2l/lms/dropbox")).toBe(true);
  });
});

describe("Milo never speaks first in Aevos", () => {
  const app = src("src/renderer/App.tsx");
  it("the spoken intro is only for the look without Aevos", () => expect(app).toContain("{setup && lookKnown && !newBase && (\n        <FirstRun"));
  it("a good morning and a heads-up are shown, not said", () => {
    // silent from the first moment, and again whenever he starts by himself: ended by the student, never by a clock
    expect(app).toContain("const unasked = useRef(true);");
    expect(app).toContain("(newBaseRef.current && unasked.current)");
    expect(app).toMatch(/const startBrief = \(spoken: boolean\) => \{\n\s*if \(!spoken\) unasked\.current = true/);
    expect(app.match(/unasked\.current = false/g)!.length).toBeGreaterThanOrEqual(5); // typed, talked to, the look key, a click in Aevos, a press on his cards
    expect(app).not.toMatch(/setTimeout\([^\n]*unasked/);
  });
  it("a thing started off the due list keeps what D2L says it is", () => expect(app).toContain("...(r.item.kind ? { kind: r.item.kind } : {})"));
});
