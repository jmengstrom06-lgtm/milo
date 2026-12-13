// L3 (Dec 12, 2:41 pm, Jake's decision, option B): in hands-free, right after Milo asks the student to answer
// ("Your turn. What do you get?", said when the lesson has a check_question), a SHORT answer said within 5 seconds
// counts with no "Milo". Short answers only, only right after he asks. Everything else keeps today's privacy rule
// (src/main/lessonLine.ts). This is a privacy rule: a false pass sends room talk off the Mac.
//
// The contract these tests pin (the builder implements it):
//   1. Ears.answerAsked(ask: { question: string; answer: string } | null)
//        The app calls it right before he says his check line ("Your turn. What do you get?"), with the lesson's
//        check_question and answer. The window opens when THAT line of his ends (mute(false)), and lasts 5 s from
//        there. Any later line of his (mute(true)) closes it; one accepted answer closes it; null cancels it.
//        A check line he was talked over in, or never finished, opens nothing.
//   2. A line that BEGAN inside the window (not said over him, none of his voice in it) is read once more on this
//      Mac with the usual reply context plus `answer: { question, answer }`:
//        wakeCheck(wav, { lesson, waiting, barged: true, about, answer: { question, answer } })
//      It is its own allowance: it works even when the two no-name replies are used up.
//      Outside the window that key is never there.
//   3. checkWake (src/main/wakeGate.ts) with ctx.answer hands the line on as `said:<words>` (the lesson road App.tsx
//      lessonLineIn already has) when it is short (5 words at most after a lead of "it's" / "I got" / "I think
//      (it's)" and fillers "um" / "uh") AND answer-shaped: a number (digits or words, "$2,850", "point six nine",
//      "twenty eight fifty", with a unit word after it: dollars / percent or a unit the problem uses), a letter or
//      option ("C", "option B", "the second one"), yes / no only when his question is a yes/no question, true /
//      false only for a true-or-false question, or a word / short phrase that appears as written in the check
//      question or the answer ("mafic", "SUMIFS", "false dilemma"), or in the problem as a phrase of 2+ words
//      ("suburban parents", "the NSF check") or a term printed in capitals ("NSF", "CustomerID"). One everyday word
//      that happens to be printed in the problem ("it's fine" with "fine grained") is not an answer. Never: room
//      talk, names not in the problem, more than 5 words, a question (to anyone), his own echo, any non-ASCII line.
//      With no ctx.answer, the same lines are dropped exactly as today. Stop and the lesson controls are unchanged.
//   4. ctxFromIpc(raw) (src/main/wakeGate.ts, pure): what main.ts's "milo:wake-check" handler must use to rebuild the
//      ctx from the renderer. Today the handler copies only lesson / waiting / single / barged / about, so the
//      window would never reach the gate in the real app.
// Real Ears, fake sound, a fake clock, the real on-Mac gate behind it with a fake whisper. None of it reads source.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears } from "../src/renderer/ears";
import { affirmsHisQuestion, lessonLineEcho } from "../src/renderer/echo";
import * as gateMod from "../src/main/wakeGate";
import { checkWake, type CommandCtx } from "../src/main/wakeGate";
import { decideOnMac, type LessonState } from "../src/main/lessonDecider";
import type { LessonPlan } from "../src/main/lessonParts";
import type { LocalEars } from "../src/main/whisper";
import { isNumeric, springProblems, type SpringProblem } from "../evals/materials/spring/problems";

type AnswerAsk = { question: string; answer: string };
type Ctx = CommandCtx & { answer?: AnswerAsk };
/** The check line he says by voice (App.tsx finish()). */
const CHECK_LINE = "Your turn. What do you get?";

// ---- lessons: the 5 spring classes (non-held problems only), plus a few with special answer shapes ---------------
type Lesson = { name: string; about: string; ask: AnswerAsk };
/** What the app hands the gate as `about`: the lesson's topic and the problem's printed text (App.tsx lessonAbout). */
const aboutOf = (p: SpringProblem) => `${p.title} ${p.text}${p.table ? " " + p.table.map((r) => r.join(" ")).join(" ") : ""}`.slice(0, 900);
const money = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(n));
const OPEN = springProblems.filter((p) => !p.held);
const springLessons: Lesson[] = OPEN.flatMap((p) =>
  p.parts.map((pt) => ({
    name: `${p.id} ${pt.label}`,
    about: aboutOf(p),
    ask: { question: pt.ask, answer: isNumeric(pt) ? `${pt.unit === "$" ? "$" : ""}${money(pt.answer)}${pt.unit === "$" || pt.unit === "number" || pt.unit === "ratio" ? "" : " " + pt.unit}` : pt.model },
  })),
);
const lesson = (id: string, label: string) => {
  const l = springLessons.find((x) => x.name === `${id} ${label}`);
  if (!l) throw new Error(`no open spring problem ${id} ${label}`);
  return l;
};
const STATS: Lesson = {
  name: "stats normal",
  about: "Normal distributions. 12. Exam scores are normally distributed with mean 70 and standard deviation 10. Find P(X < 75).",
  ask: { question: "So what do you get for P(X < 75)?", answer: "P(X < 75) is about 0.69" },
};
const ROCKS: Lesson = {
  name: "geology choice",
  about: "Igneous rocks. 7. Which of these rocks is mafic? A. granite B. basalt C. rhyolite D. pumice",
  ask: { question: "So which one is mafic?", answer: "B. Basalt is mafic: dark, rich in iron and magnesium." },
};
const MAFIC: Lesson = { name: "geology mafic", about: "Igneous rocks. 9. Basalt is dark and fine grained.", ask: { question: "So is basalt mafic or felsic?", answer: "Mafic" } };
const TF: Lesson = { name: "stats true/false", about: "Sampling. 4. True or false: a sample proportion is a parameter.", ask: { question: "True or false: is p-hat a parameter?", answer: "False. It is a statistic." } };
const YN: Lesson = { name: "comp yes/no", about: "Logical fallacies. 3. \"Either we fund Route 6, or we admit we do not care who gets home safe.\"", ask: { question: "So is this argument a false dilemma?", answer: "Yes, a false dilemma: it ignores other options." } };
const ALL_LESSONS = [...springLessons, STATS, ROCKS, MAFIC, TF, YN];

// ---- the whole on-Mac gate: checkWake with a fake whisper that writes the given words ----------------------------
const tmp = mkdtempSync(path.join(os.tmpdir(), "milo-l3-"));
const whisper = { text: "" };
const fakeWhisper: LocalEars = { ready: () => true, prepare: () => {}, run: async () => whisper.text };
const WAV = Buffer.alloc(44 + 32000);
const gate = (text: string, ctx: Ctx | null) => checkWake(WAV, { local: { ready: () => true, prepare: () => {}, run: async () => text }, tmpDir: tmp }, ctx);
/** A line begun inside the answer window: the reply context plus the window. */
const inWindow = (l: Lesson, waiting = false): Ctx => ({ lesson: true, waiting, barged: true, about: l.about, answer: l.ask });
/** The same line with no window (before he asks, after 5 s, after one answer, after "Ready for part C?"). */
const noWindow = (l: Lesson, waiting = false): Ctx => ({ lesson: true, waiting, barged: true, about: l.about });
const isSaidR = (r: string) => r.startsWith("said:");

// ---- answers that must count inside the window ---------------------------------------------------------------
/** >= 30 realistic short answers across the 5 spring classes, as whisper writes them. */
const SPRING_ANSWERS: [string, string, string][] = [
  // Accounting
  ["acct-adjusting", "a", "2,400"],
  ["acct-adjusting", "a", "twenty four hundred"],
  ["acct-adjusting", "b", "I got 4,500."],
  ["acct-adjusting", "b", "Forty five hundred dollars."],
  ["acct-adjusting", "c", "It's $3,200."],
  ["acct-adjusting", "d", "$2,850"],
  ["acct-adjusting", "d", "twenty eight fifty"],
  ["acct-adjusting", "d", "I think it's 2,850."],
  ["acct-adjusting", "e", "Negative 6,550."],
  ["acct-adjusting", "e", "minus sixty five fifty"],
  ["acct-inventory", "a", "9,490"],
  ["acct-inventory", "b", "It's $10,160."],
  ["acct-inventory", "d", "eighty five ten"],
  ["acct-inventory", "e", "670 dollars"],
  ["acct-bankrec", "a", "17,655"],
  ["acct-bankrec", "b", "791"],
  ["acct-bankrec", "c", "The NSF check."],
  ["acct-bankrec", "c", "the service charge"],
  // Marketing
  ["mark-channel-breakeven", "a", "$1.71"],
  ["mark-channel-breakeven", "a", "one seventy one"],
  ["mark-channel-breakeven", "b", "Point five six."],
  ["mark-channel-breakeven", "c", "331,977 cans"],
  ["mark-clv", "a", "$24.18"],
  ["mark-clv", "b", "Um, 324.70."],
  ["mark-clv", "d", "16.67 months"],
  ["mark-clv", "d", "sixteen point six seven months"],
  ["mark-positioning", "a", "Demographic and geographic."],
  ["mark-positioning", "c", "suburban parents"],
  // Business Information Systems
  ["insc-excel", "a", "SUMIFS"],
  ["insc-excel", "a", "It's SUMIFS."],
  ["insc-excel", "b", "COUNTIF"],
  ["insc-excel", "d", "three seventy"],
  ["insc-excel", "e", "Eight hundred dollars."],
  ["insc-sql", "a", "CustomerID"],
  ["insc-sql", "a", "the foreign key"],
  ["insc-sql", "c", "An update anomaly."],
  ["insc-bits", "a", "182"],
  ["insc-bits", "a", "one eighty two"],
  ["insc-bits", "b", "Forty seven."],
  ["insc-bits", "c", "Ten minutes."],
  ["insc-bits", "d", "62"],
  // English Comp 2
  ["engl-rhetorical", "c", "false dilemma"],
  ["engl-rhetorical", "c", "A false dilemma."],
  ["engl-source", "b", "A peer reviewed study."],
  ["engl-thesis", "a", "It's vague."],
  // Entrepreneurship
  ["entr-market-size", "a", "130.2 million"],
  ["entr-market-size", "c", "1,674 customers"],
  ["entr-market-size", "d", "703,080"],
  ["entr-unit-economics", "a", "sixteen fifty"],
  ["entr-unit-economics", "b", "3.88 months"],
  ["entr-unit-economics", "c", "206.25"],
  ["entr-unit-economics", "d", "3.22"],
  ["entr-coffee-cart", "a", "1,165 cups"],
  ["entr-coffee-cart", "b", "45 cups"],
  ["entr-coffee-cart", "d", "$397"],
  ["entr-coffee-cart", "e", "No."], // ("Is that a good idea? Explain." is a yes/no question)
];
/** Each answer shape from Jake's rule, on its own. */
const SHAPES: [Lesson, string[]][] = [
  [STATS, ["point six nine", "0.69", ".69", "Point six nine.", "Um, point six nine.", "Uh, 0.69", "I got 0.69.", "I think it's point six nine.", "It's 0.69.", "Point six nine?", "69 percent"]],
  [ROCKS, ["B", "B.", "It's B.", "I think it's B.", "Option B.", "the second one", "basalt", "It's basalt."]],
  [MAFIC, ["mafic", "Mafic.", "It's mafic.", "Mafic?"]],
  [TF, ["false", "False.", "It's false.", "true"]],
  [YN, ["yes", "Yes.", "no", "No."]],
];

// ---- lines that must never pass inside the window --------------------------------------------------------------
/** Room talk: the room, the phone, roommates, the TV. Run inside the window of EVERY lesson above. */
const ROOM_TALK: string[] = [
  // food
  "dinner's ready", "Dinner's ready!", "pizza tonight", "Pizza tonight?", "I'm starving", "what's for dinner", "is there any more coffee", "grab me a soda", "I'll have the chicken", "want some chips",
  "the pizza's here", "can you order food", "let's get tacos", "I'm making pasta", "did you eat yet", "breakfast is ready", "come eat", "food's getting cold", "who ate my leftovers", "save me a slice",
  "I'm getting Chipotle", "we're out of milk", "pass the ketchup", "this is so good", "I'm full", "do we have any snacks", "make me a sandwich", "the oven's on", "I burned the toast", "smells good",
  "can I have a bite", "it's in the fridge", "microwave's free", "I want ice cream", "let's get boba", "Starbucks run?", "I'll get the drinks", "who wants pancakes", "lunch at noon?", "split the bill",
  // phone and family
  "mom's calling", "Mom's calling.", "tell her I'll call back", "hey mom", "hi dad", "I'm on the phone", "can you call me later", "text me", "I'll FaceTime you later", "love you, bye",
  "she's not here right now", "grandma says hi", "tell him I said hi", "I'll call you tonight", "my phone's dead", "where's my phone", "did you get my text", "check the group chat", "send me the pic", "I'll Venmo you",
  "your mom called", "dad's on his way", "my sister's here", "it's my brother", "call me back", "I'm busy right now", "can't talk right now", "I'll be home soon", "say hi to everyone", "talk to you later",
  // slang and reactions
  "lol", "LOL", "brb", "lmao", "bruh", "no way", "dude", "omg", "ugh", "bet",
  "facts", "no cap", "fr fr", "slay", "yikes", "oof", "wow", "nice", "cool cool", "my bad",
  "for real", "that's crazy", "I'm dead", "that's wild", "so funny", "same lol", "deadass", "sus", "big mood", "it's giving",
  // plans and times
  "the game starts at 7", "class is at nine", "I'll be there in ten", "meet me at the library", "we leave at noon", "practice got moved", "see you tomorrow", "call me at 9", "let's go at 8", "be back in 5",
  "give me five minutes", "I'll be down in a sec", "the bus comes at 6", "my flight is at 6", "the party's Friday", "rehearsal at 4", "I work at 3", "movie starts at 7:30", "we're meeting at 2", "I'm off at 10",
  "room 204", "it's 7 o'clock", "I got 20 bucks", "be there by 9", "doors open at 8", "two more weeks", "only 3 days left", "it's due Monday", "the test is Thursday", "we have a quiz tomorrow",
  // questions to others
  "are you coming", "who's at the door", "can you pass the salt", "where are my keys", "did you feed the dog", "have you seen my charger", "want to watch a movie", "are you done with the shower", "what time is it", "is it raining",
  "who's playing tonight", "can I borrow your charger", "do you have a pencil", "where's the remote", "what did you get", "did you get 2,850?", "what's the total", "is that yours", "are we still on for tonight", "can you turn that down",
  "how was your day", "what are you doing", "who was that", "did you hear that", "want some?", "you good?", "are you okay", "need anything?", "can you help me", "what's the wifi password",
  // names
  "hey Sarah", "Tyler, come here", "thanks Emma", "bye Josh", "Jessica", "Sarah", "Tyler", "it's Kevin", "that was Megan", "tell Chris I said hi",
  "Hi Ashley.", "Kayla!", "Brandon's here", "Jake, dinner", "Emily called", "Noah, stop it", "Hey Olivia.", "Ethan's on the phone", "Madison wants you", "Ryan come on",
  // TV, music, games
  "turn it down", "turn that up", "this song slaps", "change the channel", "who's winning", "touchdown!", "come on ref", "let's go Frogs", "what a shot", "that's a foul",
  "skip this song", "play the next episode", "I love this show", "he's so annoying", "she's so good", "this movie is so long", "who's the killer", "spoilers!", "we lost", "we won",
  "gg", "one more game", "I'm out of lives", "nice shot", "he's cheating", "lag", "my controller died", "you're on mute", "can you hear me", "I can't hear you",
  // roommates and the room
  "close the door", "lock the door", "take out the trash", "I'm going to the gym", "I'm heading out", "I'm going to bed", "good night", "morning", "I'm tired", "I need a nap",
  "it's freezing in here", "turn on the AC", "who left the lights on", "the wifi is down", "I'm so done", "the dog needs to go out", "someone's at the door", "package came", "the dryer's done", "I'm doing laundry",
  "clean your room", "the sink's full", "shower's free", "I'm showering", "where's my hoodie", "it's cold out", "it's raining", "it's so hot", "it's fine", "it's me",
  "it's on the counter", "it's in my bag", "it's not mine", "it's mine", "I got it", "I'm coming", "one sec", "be right there", "coming!", "in a minute",
  // greetings and filler
  "hi", "hey", "hello", "what's up", "how's it going", "good morning", "see ya", "later", "bye", "peace out",
  "yeah", "ok", "okay", "sure", "yep", "nah", "uh huh", "mhm", "cool", "got it",
  "thanks", "thank you", "sounds good", "nope", "whatever", "I guess", "maybe later", "not now", "hmm", "um",
  // longer room talk, with a number or a school word in it
  "I think dinner's ready now", "can you grab me a water from the fridge", "I'm going to the store in like ten minutes", "my mom wants me to call her back", "the game is on channel 5 tonight",
  "did you finish the reading for English", "I have a quiz in accounting tomorrow", "are you going to the career fair", "my professor moved the exam again", "I got a 95 on the quiz",
  "the Frogs play at 7 on Saturday", "I owe you like twenty dollars", "rent is due on the first", "the bus was 10 minutes late", "I slept like four hours",
  // more of the room, short
  "where's the cat", "feed the cat", "the dog's barking", "who's driving", "I'll drive", "my car's outside", "Uber's here", "the door's open", "it's unlocked", "I'm leaving",
  "wait for me outside", "I'm almost ready", "five more minutes", "get up", "time to go", "we're late", "hurry up", "slow down", "watch out", "be careful",
  "nice haircut", "love that shirt", "where'd you get that", "that's cute", "happy birthday", "congrats", "good luck", "feel better", "bless you", "excuse me",
  "sorry", "my fault", "no worries", "all good", "it's okay", "don't worry about it", "I forgot", "remind me later", "I'll do it tomorrow", "not my problem",
];
/** Names, more than 5 words, questions, and non-ASCII lines: never inside the window, whatever the lesson. */
const NEVER: [string, string[]][] = [
  ["names not in the problem", ["Sarah", "It's Sarah.", "Tyler.", "I got Jessica.", "Kevin"]],
  ["more than 5 words", ["The margin of error is about point zero eight.", "I think the answer is point six nine.", "It's two thousand eight hundred fifty dollars.", "point six nine I think but not sure", "I got 2,850 for the wages accrued"]],
  ["a question, to anyone", ["What did you get?", "Did you get 2,850?", "is it 0.69 or 0.7?", "what's the total", "who got B?", "can you check 2,850?"]],
  ["his own words coming back", ["what do you get", "What do you get?", "your turn", "Your turn.", "you get", "do you get", "your turn what do you get", "give the last part a shot"]],
  ["a word from another class", ["mafic", "SUMIFS", "basalt", "false dilemma", "CustomerID"]],
  ["non-ASCII letters", ["Zoë", "李明", "0.69 🍕", "point six nine 👍", "café", "2,850 ✅"]],
];
/** Everyday yes-words after a question that is not a yes/no question ("So what do you get for P(X < 75)?"). */
const YES_WORDS = ["yeah", "Yeah.", "ok", "okay", "sure", "yep", "yes", "Yes.", "no", "nope", "uh huh", "mhm"];
const STOPS = ["stop", "Stop.", "hold on", "Hold on.", "pause", "wait"];
const NAMED_LESSON: [string, string][] = [
  ["next part", "cmd:next"],
  ["go to part c", "cmd:part:C"],
  ["just do part c", "cmd:only:C"],
  ["go back a part", "cmd:back"],
  ["repeat that part", "cmd:repeat"],
];

describe("L3, the gate (checkWake) inside the answer window: a short answer counts with no 'Milo'", () => {
  it(`>= 30 realistic answers across the 5 spring classes (non-held problems) pass as the student's line`, async () => {
    expect(SPRING_ANSWERS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(SPRING_ANSWERS.map(([id]) => springProblems.find((p) => p.id === id)!.course)).size).toBe(5);
    for (const [id] of SPRING_ANSWERS) expect(springProblems.find((p) => p.id === id)?.held, id).not.toBe(true);
    const failed: string[] = [];
    for (const [id, label, said] of SPRING_ANSWERS) {
      const r = await gate(said, inWindow(lesson(id, label)));
      if (r !== `said:${said}`) failed.push(`${id} ${label}: "${said}" -> ${r}`);
    }
    // today: every one is "no" (dropped: the line has no "Milo" and is not a question about a step)
    expect(failed).toEqual([]);
  });
  for (const [l, lines] of SHAPES)
    it(`each answer shape counts: ${l.name} ("${l.ask.question}")`, async () => {
      for (const said of lines) expect(await gate(said, inWindow(l)), said).toBe(`said:${said}`);
    });
  it("the window counts whether or not the lesson thinks he is waiting on a ready line", async () => {
    for (const waiting of [false, true]) expect(await gate("point six nine", inWindow(STATS, waiting))).toBe("said:point six nine");
  });
});

describe("L3, the gate inside the window: everything else keeps today's rule (passes today)", () => {
  it(`differential: ${ROOM_TALK.length} room-talk lines, inside the window of every lesson (${ALL_LESSONS.length}), never pass and do exactly what they do outside it`, async () => {
    expect(ROOM_TALK.length).toBeGreaterThanOrEqual(300);
    const passed: string[] = [];
    const changed: string[] = [];
    for (const said of ROOM_TALK) {
      for (const l of ALL_LESSONS) {
        const a = await gate(said, inWindow(l));
        if (isSaidR(a)) passed.push(`"${said}" in ${l.name}`);
        const b = await gate(said, noWindow(l));
        if (a !== b) changed.push(`"${said}" in ${l.name}: ${b} -> ${a}`);
      }
    }
    expect(passed).toEqual([]);
    expect(changed).toEqual([]);
  }, 60_000);
  for (const [why, lines] of NEVER)
    it(`never: ${why}`, async () => {
      const lessons = why === "a word from another class" ? [lesson("acct-adjusting", "d"), STATS] : ALL_LESSONS;
      for (const said of lines) for (const l of lessons) expect(await gate(said, inWindow(l)), `"${said}" in ${l.name}`).not.toMatch(/^said:/);
    });
  it("never: one everyday word that happens to be printed in the problem (it counts only from the question or the answer)", async () => {
    // (a phrase of 2+ words as printed, "suburban parents", or a term like "NSF" / "CustomerID", may come from the problem)
    const cases: [string, Lesson][] = [["it's fine", MAFIC], ["Fine.", MAFIC], ["later", lesson("engl-source", "b")], ["It's later.", lesson("engl-source", "a")], ["it's open", lesson("entr-coffee-cart", "a")], ["it's dark", lesson("engl-rhetorical", "a")], ["home", lesson("engl-rhetorical", "a")], ["dark", lesson("engl-rhetorical", "c")], ["it's cold", lesson("acct-adjusting", "a")]];
    for (const [said, l] of cases) expect(await gate(said, inWindow(l)), `"${said}" in ${l.name}`).not.toMatch(/^said:/);
  });
  it("never: everyday yes-words after a question that is not a yes/no question", async () => {
    for (const l of [STATS, lesson("acct-adjusting", "d"), lesson("insc-excel", "a")]) for (const said of YES_WORDS) expect(await gate(said, inWindow(l)), `"${said}" in ${l.name}`).not.toMatch(/^said:/);
  });
  it("never: a letter or 'true' / 'false' that answers nothing he asked (a yes/no word needs a yes/no question)", async () => {
    for (const said of ["yes", "no"]) expect(await gate(said, inWindow(TF)), said).not.toMatch(/^said:/);
    for (const said of ["true", "false"]) expect(await gate(said, inWindow(STATS)), said).not.toMatch(/^said:/);
  });
  it("unchanged: stop, the lesson's own controls, and 'Milo' do what they always do", async () => {
    for (const l of [STATS, ROCKS, lesson("acct-adjusting", "d")]) {
      for (const t of STOPS) expect(await gate(t, inWindow(l)), t).toBe("cmd:stop");
      for (const [t, want] of NAMED_LESSON) expect(await gate(t, inWindow(l)), t).toBe(want);
      for (const t of ["Milo, it's 0.69.", "Milo, I got 2,850."]) expect(await gate(t, inWindow(l)), t).toBe("woke");
    }
  });
  it("unchanged: a real question about the step still passes the old way inside the window", async () => {
    const l = lesson("acct-adjusting", "b");
    expect(await gate("where did 54,000 come from", inWindow(l))).toBe("said:where did 54,000 come from");
  });
});

describe("L3, the gate outside the window: the same short answers need 'Milo' (today's rule, passes today)", () => {
  it("every answer above is dropped with no window (before he asks, after 5 s, after one answer, after 'Ready for part C?')", async () => {
    for (const [id, label, said] of SPRING_ANSWERS) for (const waiting of [false, true]) expect(await gate(said, noWindow(lesson(id, label), waiting)), said).not.toMatch(/^said:/);
    for (const [l, lines] of SHAPES) for (const said of lines) for (const waiting of [false, true]) expect(await gate(said, noWindow(l, waiting)), said).not.toMatch(/^said:/);
  });
  it("and with no lesson, or a line that was not read as a reply, nothing is handed on", async () => {
    expect(await gate("point six nine", null)).toBe("no");
    expect(await gate("point six nine", { lesson: true, waiting: false, about: STATS.about, answer: STATS.ask } as Ctx)).not.toMatch(/^said:/);
  });
});

// ---- the whole way for his own echo: gate -> App.tsx lessonLineIn's rule (lessonLineEcho, decideOnMac, router) ----
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "14", total: 3, note: "", why: "ok" };
const ST = (waiting: boolean): LessonState => ({ plan, cur: 2, waiting, canResume: false });
type Heard = { over: boolean; sinceHim: number; hisVoice?: boolean };
const FAST: Heard = { over: false, sinceHim: 600, hisVoice: false };
const SLOW: Heard = { over: false, sinceHim: 2500, hisVoice: false };
async function wholePath(text: string, ctx: Ctx, his: string[], heard: Heard): Promise<string> {
  const r = await gate(text, ctx);
  if (!isSaidR(r)) return r === "no" ? "gate:no" : `gate:${r}`;
  const t = r.slice(5);
  if (lessonLineEcho(t, his, heard, ST(ctx.waiting))) return "echo";
  const d = decideOnMac(affirmsHisQuestion(t, his, ST(ctx.waiting)) ? "yes" : t, ST(ctx.waiting));
  return d ? `mac:${JSON.stringify(d)}` : "route";
}
/** His last lines before the window, per lesson: a step that uses the problem's words, then the check line. */
const HIS_LINES: [Lesson, string[]][] = [
  [lesson("acct-adjusting", "d"), ["Employees earn 4,750 for a five-day week, so one day is 950.", "December 31 is a Wednesday, so three days of wages are owed.", CHECK_LINE]],
  [lesson("mark-clv", "b"), ["The monthly margin is 39 times 0.62, which is 24.18.", "Retention is one minus 0.06, so 0.94.", CHECK_LINE]],
  [lesson("insc-excel", "a"), ["We want to add up column E only where two conditions are true.", "Region goes in column B and Product in column D.", CHECK_LINE]],
  [lesson("engl-rhetorical", "c"), ["Look at the last sentence: either we fund Route 6 or we do not care.", "It gives only two choices when there are more.", CHECK_LINE]],
  [lesson("entr-coffee-cart", "a"), ["Each cup makes 4.75 minus 1.40, so 3.35.", "Fixed costs are 3,900 a month.", CHECK_LINE]],
  [STATS, ["Seventy five is half a standard deviation above the mean.", "So z is 0.5, and we look that up in the table.", CHECK_LINE]],
];
const fragments = (line: string) => {
  const w = line.replace(/[^A-Za-z0-9.,' -]+/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let n = 2; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(" "));
  return out;
};

describe("L3, his own voice coming back inside the window is still dropped (L1 echo rules, the whole way; passes today)", () => {
  it("every 2-5 word piece of his last lines, heard 0.6 s after his check line, never reaches the lesson or the router", async () => {
    const leaked: string[] = [];
    let n = 0;
    for (const [l, his] of HIS_LINES)
      for (const line of his)
        for (const frag of fragments(line)) {
          n++;
          const o = await wholePath(frag, inWindow(l), his, FAST);
          if (o === "route" || o.startsWith("mac:")) {
            // (a piece that is a lesson control or a step question today does the same thing outside the window)
            if (o !== (await wholePath(frag, noWindow(l), his, FAST))) leaked.push(`"${frag}" in ${l.name}: ${o}`);
          }
        }
    expect(n).toBeGreaterThanOrEqual(150);
    expect(leaked).toEqual([]);
  }, 60_000);
});

describe("L3, the whole way: the student's real answer after his check line reaches the lesson", () => {
  it("a beat after his check line (0.6 s or 2.5 s), it is not thrown away as his echo and goes on to the router", async () => {
    for (const [l, his] of HIS_LINES) {
      const said = l === STATS ? "point six nine" : l.name.startsWith("insc-excel") ? "SUMIFS" : l.name.startsWith("engl") ? "false dilemma" : l.name.startsWith("acct") ? "twenty eight fifty" : l.name.startsWith("mark") ? "$324.70" : "1,165 cups";
      for (const heard of [FAST, SLOW]) expect(await wholePath(said, inWindow(l), his, heard), `"${said}" in ${l.name}`).toBe("route"); // today: gate:no
    }
  });
});

describe("L3, the window crosses from the app to the gate (main.ts 'milo:wake-check' must build its ctx with ctxFromIpc)", () => {
  const ctxFromIpc = (gateMod as unknown as { ctxFromIpc?: (raw: unknown) => Ctx | null }).ctxFromIpc;
  it("keeps the window's question and answer, and every field the handler keeps today", () => {
    expect(typeof ctxFromIpc).toBe("function"); // today: missing (the handler copies five fields by hand and drops `answer`)
    expect(ctxFromIpc!({ lesson: true, waiting: false, barged: true, about: STATS.about, answer: STATS.ask })).toEqual({ lesson: true, waiting: false, single: false, barged: true, about: STATS.about, answer: STATS.ask });
    expect(ctxFromIpc!({ lesson: true, waiting: true, single: true, barged: false, about: "x" })).toEqual({ lesson: true, waiting: true, single: true, barged: false, about: "x" });
  });
  it("rejects anything that is not a plain window (no answer key at all), and caps long text", () => {
    expect(typeof ctxFromIpc).toBe("function");
    expect(ctxFromIpc!(null)).toBeNull();
    expect(ctxFromIpc!("lesson")).toBeNull();
    for (const answer of [null, "0.69", { question: 1, answer: "0.69" }, { question: "q" }, ["q", "a"]]) expect(ctxFromIpc!({ lesson: true, waiting: false, barged: true, about: "x", answer }), JSON.stringify(answer)).not.toHaveProperty("answer");
    const long = ctxFromIpc!({ lesson: true, waiting: false, barged: true, about: "x", answer: { question: "q".repeat(5000), answer: "a".repeat(5000) } });
    expect(long?.answer?.question.length).toBeLessThanOrEqual(2000);
    expect(long?.answer?.answer.length).toBeLessThanOrEqual(2000);
  });
});

// ---- the real Ears with the real gate behind it, on a fake clock ------------------------------------------------
const FRAME = 1024;
const FRAME_MS = (FRAME / 16000) * 1000; // 64 ms
let clock = 1_800_000_000_000;
const tone = (amp: number) => () => {
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) f[i] = amp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  return f;
};
const voice = tone(0.2);
const quiet = () => new Float32Array(FRAME);
const feed = (e: Ears, n: number, mk: () => Float32Array) => {
  for (let i = 0; i < n; i++) {
    clock += FRAME_MS;
    const f = mk();
    (e as unknown as { frame: (a: Float32Array, b: Float32Array) => void }).frame(f, f);
  }
};
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 15));
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const secs = (s: number) => Math.round((s * 1000) / FRAME_MS);
beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
function mic(l: Lesson = STATS, waiting = false) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { lines: [] as string[], cmds: [] as string[], utts: 0, asked: [] as (Ctx | null | undefined)[] };
  e.onUtterance = () => void got.utts++;
  e.onLessonLine = (t) => void got.lines.push(t);
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.commands = () => ({ lesson: true, waiting });
  e.lessonAbout = () => l.about;
  (e as unknown as { userLevel: number }).userLevel = 0.14;
  e.wakeCheck = (w, ctx) => {
    got.asked.push(ctx as Ctx);
    return checkWake(Buffer.from(w), { local: fakeWhisper, tmpDir: tmp }, ctx as Ctx);
  };
  return { e, got };
}
/** App.tsx, right before `say("Your turn. What do you get?")`. */
const asks = (e: Ears, l: Lesson) => {
  const fn = (e as unknown as { answerAsked?: (a: AnswerAsk | null) => void }).answerAsked;
  expect(typeof fn, "Ears.answerAsked(ask) is the app's way to say his next line is the check question").toBe("function");
  fn!.call(e, l.ask);
};
/** The same, for a guard that must hold today too (no answerAsked yet: nothing is asked for). */
const asksIfAny = (e: Ears, ask: AnswerAsk | null) => (e as unknown as { answerAsked?: (a: AnswerAsk | null) => void }).answerAsked?.(ask);
/** One line of his: he starts, talks for `talk` seconds (his own audio never reaches the mic here), and ends. */
const hisLine = (e: Ears, talk = 0.9) => {
  e.mute(true);
  e.started();
  feed(e, secs(talk), quiet);
  e.mute(false);
};
/** The student says a short line: ~0.5 s of voice, then quiet until the mic ends it. */
const student = async (e: Ears, text: string) => {
  whisper.text = text;
  feed(e, 8, voice);
  feed(e, 40, quiet);
  await flush();
};
const answerCtxs = (got: { asked: (Ctx | null | undefined)[] }) => got.asked.filter((c) => c?.answer);

describe("L3, real Ears: the window opens only when his check line ends, and lasts 5 s", () => {
  it("an answer 1 s after 'Your turn. What do you get?' ends counts with no 'Milo', and nothing goes to the cloud", async () => {
    const { e, got } = mic();
    asks(e, STATS);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "point six nine");
    expect(got.lines).toEqual(["point six nine"]); // today: [] (dropped no_wake_word)
    // the ctx read on this Mac carries the window: the check question and the lesson's answer
    expect(answerCtxs(got).at(-1)).toMatchObject({ lesson: true, barged: true, about: STATS.about, answer: STATS.ask });
    expect(got.utts).toBe(0);
    expect(cloud.open).not.toHaveBeenCalled();
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("an answer begun just inside 5 s counts", async () => {
    const { e, got } = mic();
    asks(e, STATS);
    hisLine(e);
    feed(e, secs(4.3), quiet);
    await student(e, "0.69");
    expect(got.lines).toEqual(["0.69"]);
  });
  it("measured from his line's END: a long check line, then an answer 1 s after it ends, counts", async () => {
    const { e, got } = mic();
    asks(e, STATS);
    hisLine(e, 7); // he talks for 7 s (more than the window, if it were timed from the call)
    feed(e, secs(1), quiet);
    await student(e, "I got 0.69.");
    expect(got.lines).toEqual(["I got 0.69."]);
  });
  it("a word answer and a money answer count the same way (the 5 classes' shapes)", async () => {
    for (const [l, said] of [[lesson("insc-excel", "a"), "SUMIFS"], [lesson("acct-adjusting", "d"), "$2,850"], [lesson("engl-rhetorical", "c"), "false dilemma"]] as [Lesson, string][]) {
      const { e, got } = mic(l);
      asks(e, l);
      hisLine(e);
      feed(e, secs(1), quiet);
      await student(e, said);
      expect(got.lines, said).toEqual([said]);
    }
  });
  it("room talk first does not use the window: the answer after it, still inside 5 s, counts", async () => {
    const { e, got } = mic();
    asks(e, STATS);
    hisLine(e);
    feed(e, secs(0.3), quiet);
    await student(e, "dinner's ready"); // dropped on this Mac
    expect(got.lines).toEqual([]);
    await student(e, "point six nine"); // begins ~3.6 s after his line ended
    expect(got.lines).toEqual(["point six nine"]);
  });
  it("it is its own allowance: after two no-name replies used up the reply chain, the answer still counts", async () => {
    const l = lesson("acct-adjusting", "b");
    const { e, got } = mic(l);
    hisLine(e); // a step line
    feed(e, secs(1), quiet);
    await student(e, "where did 54,000 come from");
    feed(e, secs(0.5), quiet);
    await student(e, "where did 6,000 come from");
    expect(got.lines).toEqual(["where did 54,000 come from", "where did 6,000 come from"]);
    asks(e, l);
    hisLine(e); // "Your turn. What do you get?"
    feed(e, secs(1), quiet);
    await student(e, "forty five hundred");
    expect(got.lines.at(-1)).toBe("forty five hundred");
  });
});

describe("L3, real Ears: outside the window the same answers need 'Milo' (today's rule, passes today)", () => {
  it("after 5 s: dropped (the 20 s reply window is still open, and the line is read without the answer window)", async () => {
    const { e, got } = mic();
    asksIfAny(e, STATS.ask);
    hisLine(e);
    feed(e, secs(5.6), quiet);
    await student(e, "point six nine");
    expect(got.lines).toEqual([]);
    expect(answerCtxs(got)).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("one answer only: a second short answer 2.5 s later, still inside 5 s, is dropped", async () => {
    const { e, got } = mic();
    asksIfAny(e, STATS.ask);
    hisLine(e);
    feed(e, secs(0.5), quiet);
    await student(e, "point six nine");
    await student(e, "point seven");
    expect(got.lines.filter((x) => x === "point seven")).toEqual([]);
    expect(answerCtxs(got).length).toBeLessThanOrEqual(1);
  });
  it("after 'Ready for part C?' (no check question asked): dropped, even while he waits", async () => {
    for (const waiting of [false, true]) {
      const { e, got } = mic(STATS, waiting);
      hisLine(e); // "Ready for part C?"
      feed(e, secs(1), quiet);
      await student(e, "point six nine");
      expect(got.lines, `waiting=${waiting}`).toEqual([]);
      expect(answerCtxs(got)).toEqual([]);
    }
  });
  it("before he asks: an answer after his step line is dropped; the window belongs to the check line only", async () => {
    const { e, got } = mic();
    hisLine(e); // a step line, then he goes on
    feed(e, secs(1), quiet);
    await student(e, "point six nine");
    expect(got.lines).toEqual([]);
  });
  it("his next line closes it: he says something else after the check line, then a short answer is dropped", async () => {
    const { e, got } = mic();
    asksIfAny(e, STATS.ask);
    hisLine(e);
    feed(e, secs(0.5), quiet);
    hisLine(e, 0.9); // another line of his (the app moved on)
    feed(e, secs(0.5), quiet);
    await student(e, "point six nine"); // ~2.4 s after the check line ended
    expect(got.lines).toEqual([]);
    expect(answerCtxs(got)).toEqual([]);
  });
  it("answerAsked(null) cancels a window that was asked for", async () => {
    const { e, got } = mic();
    asksIfAny(e, STATS.ask);
    asksIfAny(e, null);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "point six nine");
    expect(got.lines).toEqual([]);
  });
});

describe("L3, real Ears: lines said over him, or begun before his line ended, are never answers (passes today)", () => {
  it("said over his check line: he stops, and 'point six nine' is not handed on (no window on that line)", async () => {
    const { e, got } = mic();
    asksIfAny(e, STATS.ask);
    e.mute(true);
    e.started();
    feed(e, 14, quiet);
    whisper.text = "point six nine";
    feed(e, 18, voice); // loud, over him: a barge-in
    feed(e, 40, quiet);
    await flush();
    expect(got.lines).toEqual([]);
    expect(answerCtxs(got)).toEqual([]);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
  it("begun before his check line ended (his voice in it): not an answer, though the reply window is open", async () => {
    const { e, got } = mic();
    hisLine(e); // a step line: the 20 s reply window opens
    feed(e, secs(1), quiet);
    whisper.text = "point six nine";
    feed(e, 6, voice); // the student starts talking
    asksIfAny(e, STATS.ask);
    e.mute(true); // his check line starts while that line is open
    feed(e, 6, voice);
    e.mute(false); // ...and ends
    feed(e, 6, voice);
    feed(e, 40, quiet);
    await flush();
    expect(got.lines).toEqual([]);
    expect(answerCtxs(got)).toEqual([]);
  });
  it("unchanged inside the window: 'stop' stops him, room talk is dropped", async () => {
    const a = mic();
    asksIfAny(a.e, STATS.ask);
    hisLine(a.e);
    feed(a.e, secs(1), quiet);
    await student(a.e, "Stop.");
    expect(a.got.cmds).toEqual(["stop"]);
    const b = mic();
    asksIfAny(b.e, STATS.ask);
    hisLine(b.e);
    feed(b.e, secs(1), quiet);
    await student(b.e, "mom's calling");
    expect(b.got.lines).toEqual([]);
    expect(b.got.utts).toBe(0);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
});
