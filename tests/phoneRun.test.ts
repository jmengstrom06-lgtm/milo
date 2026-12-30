// Work from the student's phone, as Aevos tells it: his steps, his questions, how it ended. And the square code.
import { describe, expect, it } from "vitest";
import { IS_IT_REAL, testWord } from "../src/main/testWord";
import { answerWords, askOf, goOn, KEEP, LOST, moreSteps, newRun, sayOf, SIGNED_IN, UNHEARD, type Now } from "../src/renderer/home/base/phoneRun";
import { qrOf } from "../src/renderer/home/base/qr";
import type { ChatMsg } from "../src/renderer/home/base/chats";

const T = 1798600000000, milo = (text: string, at: number): ChatMsg => ({ id: `m${at}${text.length}`, role: "milo", text, at }), me = (text: string, at: number): ChatMsg => ({ id: `u${at}`, role: "user", text, at });
/** `wrote`: the lines this Mac's Milo wrote since the job came. Nothing else is his word. */
const now = (o: Partial<Now> = {}): Now => ({ wrote: [], busy: false, quiet: 5000, steps: [], sweep: null, job: null, now: T + 10_000, ...o });
const run = () => newRun("j1", "c1", "Do my stats homework 4", T);

describe("what the phone is told", () => {
  it("working until he is really quiet and has said something; then his own words are the end", () => {
    const r = run(), msgs = [milo("Hello?", T - 500), me("Do my stats homework 4", T)];
    expect(sayOf(r, now({ wrote: msgs, quiet: 60_000 })).state).toBe("working"); // (what he said before is no answer)
    const done = [...msgs, milo("All 10 are filled in. You turn it in.", T + 9000)];
    expect(sayOf(r, now({ wrote: done, busy: true })).state).toBe("working");
    expect(sayOf(r, now({ wrote: done, quiet: 1000 })).state).toBe("working");
    expect(sayOf(r, now({ wrote: done }))).toMatchObject({ state: "done", end: "All 10 are filled in. You turn it in.", question: null });
    expect(r.over).toBe(true);
  });
  it("one question under another with no new line in the chat: two names, so the second is never taken as answered", () => {
    const r = run(), wrote = [milo("Everything is filled in.", T + 5)], ask = (question: string, at: number) => sayOf(r, now({ wrote, job: { status: "needs_you", question, at } })).question!;
    const one = ask("Send the email?", T + 10);
    r.from = T + 1000; // (they answered)
    const two = ask("Book the room?", T + 1010);
    expect([one.text, two.text]).toEqual(["Send the email?", "Book the room?"]);
    expect(two.id).not.toBe(one.id);
    r.from = T + 2000;
    expect(ask("Book the room?", T + 2010).id).not.toBe(two.id); // (the same words, asked again)
    expect(ask("Book the room?", T + 2010).id).toBe(ask("Book the room?", T + 2010).id);
  });
  it("Keep going after he stepped aside: on from where he was, never the whole thing again", () => {
    const r = run();
    expect(goOn(r, now({ job: { status: "stopped", at: T + 5 } }))).toEqual({ say: KEEP });
    expect(goOn(r, now())).toEqual({ say: "Do my stats homework 4" }); // (nothing had been made yet)
    r.steps = [{ text: "Answering your homework: 4 of 10", state: "doing" }];
    expect(goOn(r, now())).toEqual({ say: "Now do the rest of it." });
    const made = { ...milo("Here's your paper.", T + 9), made: { id: "d1", app: "doc" as const, title: "Essay", classId: null } };
    expect(goOn(run(), now({ wrote: [made] }))).toEqual({ end: expect.stringContaining("already made") });
  });
  it("it didn't work, or was stopped: never told as done", () => {
    const end = (t: string, o: Partial<Now> = {}) => sayOf(run(), now({ wrote: [milo(t, T + 9)], ...o })).state;
    expect([end("I couldn't open your homework."), end("I didn't get an answer to that one. Try again, or say it another way."), end("Okay, I stopped."), end("Here it is.", { job: { status: "failed" } })]).toEqual(["failed", "failed", "stopped", "failed"]);
    const r = run();
    r.stopped = true;
    expect(sayOf(r, now({ busy: true, quiet: 100 })).state).toBe("working"); // (not "stopped" while he still is at it)
    expect(sayOf(r, now({ quiet: 10 }))).toMatchObject({ state: "stopped", end: "Okay, I stopped." });
  });
  it("what he asks, with what they can tap", () => {
    expect(askOf(IS_IT_REAL, null)?.choices).toEqual(["It's practice", "My teacher allows it", "It's a real test"]);
    expect(askOf("Found it. Want me to open it?", null)).toEqual({ text: "Found it. Want me to open it?", choices: ["Yes", "No"] });
    expect(askOf("Which class is this for?", null)?.choices).toEqual([]);
    expect(askOf("Should I do all of them or one at a time?", null)?.choices).toEqual([]);
    expect(askOf("Everything is filled in.", { status: "needs_you", question: "Send the email?" })).toEqual({ text: "Send the email?", choices: ["Yes", "No"] });
    expect(askOf("Your D2L sign-in ran out. Sign in to D2L in Chrome and I'll pick it up.", null)?.choices[0]).toBe(SIGNED_IN);
    expect(askOf("The design (inertia) is done.", null)).toBeNull();
    expect(askOf("Newton's first law is about inertia.", null)).toBeNull();
  });
  it("his question waits for their answer, then he works on; nobody answers for 15 minutes: it ends and says so", () => {
    const r = run(), msgs = [me("x", T), milo(IS_IT_REAL, T + 5000)], q = sayOf(r, now({ wrote: msgs }));
    expect(q).toMatchObject({ state: "asks", question: { text: IS_IT_REAL } });
    expect(sayOf(r, now({ wrote: msgs, now: T + 60_000 })).question!.id).toBe(q.question!.id);
    r.from = T + 70_000;
    expect(sayOf(r, now({ wrote: [...msgs, me("It's practice", T + 70_000)], now: T + 80_000 })).state).toBe("working");
    const late = run();
    sayOf(late, now({ wrote: msgs }));
    expect(sayOf(late, now({ wrote: msgs, now: T + 16 * 60e3 }))).toMatchObject({ state: "done", end: UNHEARD });
  });
  it("his question about a test is over after 3 minutes here: a later answer goes with the whole ask, and still counts", () => {
    for (const [said, word] of [["It's practice", "ok"], ["My teacher allows it", "ok"], ["It's a real test", ""]] as const) {
      const r = run();
      sayOf(r, now({ wrote: [milo(IS_IT_REAL, T + 5)] }));
      expect(answerWords(r, said, T + 60_000)).toBe(said);
      const whole = answerWords(r, said, T + 10 * 60e3);
      expect(whole).toBe(`Do my stats homework 4. ${said}`);
      expect(testWord(whole)).toBe(word); // ("": he asks again, or helps them get ready. Never a yes)
    }
  });
  it("they used their Mac: held, asked, and nothing he said meanwhile ends it", () => {
    const r = run();
    r.held = { id: "h1", text: "You're using your Mac, so I stopped." };
    expect(sayOf(r, now({ wrote: [milo("Okay, I stopped.", T + 5)] }))).toMatchObject({ state: "asks", question: { id: "h1", choices: [KEEP, "Stop"] } });
    expect(r.over).toBe(false);
  });
  it("nothing at all for a long time: said as it is", () => {
    expect(sayOf(run(), now({ busy: true, quiet: 20 * 60e3 })).state).toBe("working");
    expect(sayOf(run(), now({ busy: true, quiet: 26 * 60e3 }))).toMatchObject({ state: "failed", end: LOST });
  });
  it("a long task from before this one has nothing to do with it", () => {
    expect(sayOf(run(), now({ wrote: [milo("Done.", T + 5)], job: { status: "needs_you", question: "Send?", at: T - 1000 } })).state).toBe("done");
  });
  it("the steps: each once, the last one going, how far he is with the homework", () => {
    const s = (...l: string[]) => l.map((text, i) => ({ text, state: i === l.length - 1 ? "doing" : "done" }));
    let l = moreSteps([], { steps: [{ text: "Thinking it over", state: "doing", wait: true }], sweep: null });
    expect(l).toEqual([]);
    l = moreSteps(l, { steps: s("Opening D2L"), sweep: null });
    l = moreSteps(l, { steps: s("Opening D2L", "Finding homework 4"), sweep: null });
    l = moreSteps(l, { steps: s("Opening D2L", "Finding homework 4"), sweep: { done: 1, of: 10 } });
    l = moreSteps(l, { steps: [], sweep: { done: 2, of: 10 } });
    expect(l).toEqual([{ text: "Opening D2L", state: "done" }, { text: "Finding homework 4", state: "done" }, { text: "Answering your homework: 2 of 10", state: "doing" }]);
    expect(moreSteps(l, { steps: Array.from({ length: 50 }, (_, i) => ({ text: `s${i}`, state: "done" })), sweep: null })).toHaveLength(30);
  });
});

describe("the square code", () => {
  it("has the three corners, and says no to what it can't hold", () => {
    const g = qrOf("AEVOS1:" + "7K".repeat(28))!;
    expect([g.length, g[0].length]).toEqual([33, 33]);
    for (const [r, c] of [[0, 0], [0, 26], [26, 0]]) expect(g.slice(r, r + 7).map((l) => l.slice(c, c + 7).map(Number).join(""))).toEqual(["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"]);
    expect([qrOf("small"), qrOf("A".repeat(91)), qrOf("")]).toEqual([null, null, null]);
  });
});
