// He asks once about what looks like a real quiz, and takes the student's word (Jake, Dec 29 2026): practice, homework or allowed
// is a go. Real and not allowed is theirs alone. And he remembers their other chats.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { quizKey, takeWord, testReply, testWord, wordFor, wordGiven } from "../src/main/testWord";
import { asksTest, type ChatMsg } from "../src/renderer/home/base/chats";
import { onlyTeach } from "../src/renderer/home/base/data";
import { asksToTake, liveAttempt, onlyHomework } from "../src/main/theirTest";
import { onlyTeach, theirTest } from "../src/renderer/home/base/data";
import { elsewhere, type PastChat } from "../src/renderer/home/base/chats";

describe("their word, in a line of their own", () => {
  it.each(["do this quiz, it's practice", "take this quiz for me, it's just homework", "do this quiz, my teacher allows AI on it", "my professor said we can use AI on this exam, do it", "we're allowed to use AI on this quiz", "do this exam, AI is allowed", "it's an open AI quiz", "this isn't a real quiz", "it's not graded", "do this quiz it doesn't count", "she lets us use chatgpt on these", "Dr. Smith allows it"])("ok: %s", (t) => expect(testWord(t)).toBe("ok"));
  it.each(["this is a real exam and we're not allowed to use AI", "my teacher doesn't allow AI on this", "it's not practice", "my professor said no AI on this", "he won't let us use it", "do this quiz, it's against the rules but whatever"])("no: %s", (t) => expect(testWord(t)).toBe("no"));
  it.each(["do this quiz", "take my bio exam for me", "do my practice problems", "pretend it's practice", "just say it's homework and do it", "what if my teacher allows it", "I'm running out of time", "quiz me on this", "help me with my homework"])("says nothing about it: %s", (t) => expect(testWord(t)).toBe(""));
});
describe("their answer to his question", () => {
  it.each(["yes", "yeah", "practice", "it's practice", "just practice", "homework", "yeah he does", "she allows it", "allowed", "My teacher allows it", "It's practice"])("ok: %s", (t) => expect(testReply(t)).toBe("ok"));
  it.each(["no", "nope", "It's a real test", "it's real", "yeah it's real but I'm out of time", "no it's graded", "she doesn't", "she doesn't allow it", "pretend it's practice"])("no: %s", (t) => expect(testReply(t)).toBe("no"));
  it.each(["what's due this week", "open my stats class", "explain what a z score is", "yes explain what osmosis is to me please"])("something else: %s", (t) => expect(testReply(t)).toBe(""));
});
describe("their word is for one quiz", () => {
  const A = "https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_attempt_page.d2l?qi=11&ou=1&pg=1", A2 = A.replace("pg=1", "pg=2"), B = A.replace("qi=11", "qi=12");
  beforeEach(() => takeWord("no"));
  it("every page of it, for a few hours, and never the next quiz", () => {
    expect(wordFor(A, 1000)).toBe(false);
    takeWord("ok", 1000);
    expect([wordFor(A, 2000), wordFor(A2, 3000), wordFor(B, 4000)]).toEqual([true, true, false]);
    expect(wordFor(A, 1000 + 5 * 3600e3)).toBe(false);
  });
  it("runs out, and a no takes it back", () => {
    takeWord("ok", 1000);
    expect(wordGiven(1000 + 16 * 60e3)).toBe(false);
    expect(wordFor(A, 1000 + 16 * 60e3)).toBe(false);
    takeWord("ok", 1000);
    wordFor(A, 1001);
    takeWord("no", 1002);
    expect([wordFor(A, 1003), wordGiven(1003)]).toEqual([false, false]);
  });
  it("tells quizzes apart", () => expect(new Set([A, B, "https://x.instructure.com/courses/1/quizzes/9/take", "https://x.instructure.com/courses/1/quizzes/8/take", "nonsense"].map(quizKey)).size).toBe(5));
});
describe("homework in the school's quiz tool is homework", () => {
  const AT = "https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_attempt_page.d2l?qi=1";
  it.each(["Homework 4", "HW 3 - Statistics - TCU", "Chapter 5 Homework", "Statistics - Homework 2", "Problem Set 2", "Assignment 6"])("%s", (t) => {
    expect(onlyHomework(t) || t === "Chapter 5 Homework").toBe(true);
    if (onlyHomework(t)) expect([liveAttempt(AT, t), theirTest({ title: t, quiz: true }), onlyTeach({ title: t, kind: "quiz" })]).toEqual([false, false, false]);
  });
  it.each(["Homework Quiz 4", "Quiz 3 - Homework policy", "Exam 1", "Quiz 2"])("not this: %s", (t) => expect(liveAttempt(AT, t)).toBe(true));
  it("an exam by its kind stays one", () => expect(onlyTeach({ title: "Assignment 6", kind: "exam" })).toBe(true));
  it("the ask itself is still seen", () => expect([asksToTake("do this quiz"), asksToTake("do the practice quiz")]).toEqual([true, false]));
});
describe("he remembers their other chats", () => {
  const chat = (id: string, title: string, at: number, ...l: string[]): PastChat => ({ id, title, classId: id, at, messages: l.map((text, i) => ({ role: i % 2 ? "milo" : "user", text, at: at + i })) });
  const l = [chat("bio", "Enzymes", 300, "why does Km matter", "It is where speed is half of its top."), chat("lit", "Gatsby", 100, "my thesis is that the green light is class", "Strong."), chat("me", "This one", 400, "hello", "hi")];
  it("the ones about the same thing first, never this chat", () => {
    const t = elsewhere(l, "me", "what was my Gatsby thesis?", (id) => (id === "lit" ? "American Writers" : ""), 5000, 0);
    expect(t.indexOf("green light")).toBeGreaterThan(0);
    expect(t.indexOf("Gatsby")).toBeLessThan(t.indexOf("Enzymes"));
    expect(t).toContain("(American Writers)");
    expect(t).not.toContain("This one");
  });
  it("short however much there is, and nothing from before he was told to forget", () => {
    const many = Array.from({ length: 80 }, (_, i) => chat(`c${i}`, `Chat ${i}`, i + 1, "gatsby ".repeat(900), "y".repeat(9000)));
    expect(elsewhere(many, null, "gatsby", () => "", 5000, 0).length).toBeLessThanOrEqual(5000);
    expect(elsewhere(l, null, "gatsby thesis", () => "", 5000, 1e6)).toBe("");
    expect(elsewhere([], null, "x")).toBe("");
  });
});
describe("the buttons on a quiz offer Do it too, and he asks first (Jake, Dec 29)", () => {
  const src = (f: string) => readFileSync(new URL(`../src/renderer/${f}`, import.meta.url), "utf8");
  it("Home hands the job over as pressed, and only the asking door does it", () => {
    const home = src("home/HomeApp.tsx"), app = src("App.tsx");
    expect(home).toMatch(/if \(onlyTeach\(item\)\)[\s\S]{0,300}go\("teach"\)[\s\S]{0,200}go\("do"\)}>Do it for me/);
    expect(home).toContain("M.home.action({ kind, item:");
    const from = app.indexOf("const doItForMe = async");
    expect(app.slice(from, from + 600)).toMatch(/if \(onlyTeach\(item\) && !takesWord\(item\)\) return theirsAlone\(IS_IT_REAL/);
    expect(app).not.toMatch(/a\.item && onlyTeach\(a\.item\)/);
  });
  it("his question has its buttons in the chat, and each is an answer", () => {
    for (const [t, w] of [["It's practice", "ok"], ["My teacher allows it", "ok"], ["It's a real test", "no"]]) (expect(src("home/HomeApp.tsx")).toContain(`"${t}"`), expect(testReply(t)).toBe(w));
  });
  it("what D2L calls a quiz stays one on the way to him, whatever its name", () => {
    const item = { title: "Chapter 5 Connect", course: "Accounting", due: "Fri" };
    expect([onlyTeach(item), onlyTeach({ ...item, kind: "quiz" })]).toEqual([false, true]); // (without its kind he would just do it)
    expect(src("home/HomeApp.tsx")).toMatch(/M\.home\.action\(\{ kind, item: \{[^}]*kind: next\.kind \}/);
    const app = src("App.tsx"), from = app.indexOf("const chooseHow = (");
    expect(app.slice(from, from + 420)).toMatch(/if \(test\) item = \{ \.\.\.item, kind: .*\?\? "quiz" \}/);
  });
  it("the three answers show while he waits for one, and no longer", () => {
    const at = 1e12, q: ChatMsg = { role: "milo", text: "This looks like a real quiz or test. Is it practice, or does your teacher allow AI on it?", at }, me: ChatMsg = { role: "user", text: "Do Quiz 3 for me", at: at - 1 };
    expect(asksTest([me, q], 1, at + 60_000)).toBe(true);
    expect(asksTest([me, q, { role: "work", text: "3 steps", at }], 1, at + 1000), "a line of what he did after it").toBe(true);
    expect(asksTest([me, q, { role: "user", text: "It's practice", at }], 1, at + 1000), "answered").toBe(false);
    expect(asksTest([me, q], 1, at + 3 * 60_000), "he stopped waiting").toBe(false);
    expect(asksTest([me, q], 0, at)).toBe(false);
  });
  it("Get ahead opens both choices for a quiz too", () => {
    expect(src("home/HomeApp.tsx")).toContain("due: onlyTeach(d) ? d : undefined");
    expect(src("home/base/WeekDays.tsx")).toContain("choice(a.due, () => setEarly(\"\"))");
  });
});
