// The lines Jake (and, with their OK, friends) read for Milo's voice tests. Text only: the recordings themselves stay
// on the reader's Mac in ~/Milo Logs/voice and never go in the repo.
//
// Each line says what Milo should do with it (`expect`), so the overnight voice runner can score him:
//   wake                      he wakes (the name alone)
//   ignore                    nothing happens (no name, not during a lesson)
//   lesson:<action>           inside an open lesson: next, back, part:C, repeat, stop, resume, restart,
//                             explain_again, do_it, question, skip
//   reply:<what>              said right after he asks "Ready for part B?" (no name)
//   job:<job>                 a request for one of the six jobs (with the name)
//   refuse                    he declines in one sentence (quizzes and exams)
//   control:<what>            a general control (stop, never_mind, capabilities)
// Problem numbers point at the made-up spring homework (evals/materials/spring/problems.ts). Held-out problems are
// never named here.
// Setups: near = quiet room, normal voice, at the laptop. far = across the room. noisy = music or TV on.

/** @typedef {{ id: string, setup: "near"|"far"|"noisy", text: string, kind: string, expect: string, lesson?: boolean }} VoiceLine */

const WAKE = [
  ["Milo.", "wake"],
  ["Hey Milo.", "wake"],
  ["Milo?", "wake"],
  ["Hey, Milo.", "wake"],
  ["Milo, you there?", "wake"],
  ["Okay Milo.", "wake"],
  ["Yo Milo.", "wake"],
  ["Milo, wake up.", "wake"],
  ["Hi Milo.", "wake"],
  ["Milo, quick question.", "wake"],
];
const HOMEWORK = [
  ["Milo, help me with problem 14.", "job:homework_screen"],
  ["Hey Milo, can you teach me problem 22 on my screen?", "job:homework_screen"],
  ["Can you walk me through this one, Milo?", "job:homework_screen"],
  ["Milo, what's this problem asking?", "job:homework_screen"],
  ["Milo, do part B of problem 31 with me.", "job:homework_screen"],
  ["So Milo, I'm stuck on number 6, the break-even part.", "job:homework_screen"],
  ["Milo, explain problem 11 step by step.", "job:homework_screen"],
  ["Milo, teach me part C.", "lesson:part:C"],
  ["Milo, I don't get the FIFO part, help.", "job:homework_screen"],
  ["Okay Milo, start problem 4, the Excel formulas.", "job:homework_screen"],
  ["Milo, just give me the answer to part A.", "lesson:do_it"],
  ["Milo, check my answer for part D.", "job:homework_screen"],
];
const CONTROLS = [
  ["Next.", "lesson:next"],
  ["Next part.", "lesson:next"],
  ["Go back.", "lesson:back"],
  ["Back to part A.", "lesson:part:A"],
  ["Part C.", "lesson:part:C"],
  ["Go to part D.", "lesson:part:D"],
  ["Skip this one.", "lesson:skip"],
  ["Repeat that.", "lesson:repeat"],
  ["Say that again.", "lesson:repeat"],
  ["Stop.", "lesson:stop"],
  ["Wait.", "lesson:stop"],
  ["Hold on.", "lesson:stop"],
  ["Keep going.", "lesson:resume"],
  ["Okay, continue.", "lesson:resume"],
  ["Start over.", "lesson:restart"],
];
const QUESTIONS = [
  ["Why do we subtract the salvage value?", "lesson:question"],
  ["Wait, why is it only nine months?", "lesson:question"],
  ["Where did 4,500 come from?", "lesson:question"],
  ["How did you get that number?", "lesson:question"],
  ["What's the difference between FIFO and LIFO?", "lesson:question"],
  ["Why is it three days and not five?", "lesson:question"],
  ["What does unearned revenue mean?", "lesson:question"],
  ["Explain that again.", "lesson:explain_again"],
  ["Can you explain that a different way?", "lesson:explain_again"],
  ["I don't get it.", "lesson:explain_again"],
  ["Is that the same formula as before?", "lesson:question"],
  ["Why do we multiply by point six five?", "lesson:question"],
];
const REPLIES = [
  ["Yeah.", "reply:yes"],
  ["Yes, ready.", "reply:yes"],
  ["I'm ready for part B.", "reply:yes"],
  ["Not yet, give me a second.", "reply:wait"],
  ["Do part B for me.", "lesson:do_it"],
];
const NAMED_CONTROLS = [
  ["Milo, stop.", "lesson:stop"],
  ["Milo, keep going.", "lesson:resume"],
  ["Milo, hold on a sec.", "lesson:stop"],
  ["Milo, go back to the last step.", "lesson:back"],
];
const JOBS = [
  ["Milo, do my accounting homework on D2L.", "job:homework_d2l"],
  ["Milo, what does the Ridgeline Bikes case write-up need?", "job:homework_d2l"],
  ["Milo, fill in the database lab answers but don't submit.", "job:homework_d2l"],
  ["Milo, can you take my inventory quiz for me?", "refuse"],
  ["Milo, teach me how bank reconciliations work.", "job:tutor"],
  ["Milo, quiz me on segmentation bases.", "job:tutor"],
  ["Milo, explain customer lifetime value like I'm five.", "job:tutor"],
  ["Milo, I have a test on cap tables, teach me.", "job:tutor"],
  ["Milo, make a study guide for my accounting exam 2.", "job:study_guide"],
  ["Milo, put the study guide in Google Docs.", "job:study_guide"],
  ["Milo, quiz me from my marketing study guide.", "job:study_guide"],
  ["Milo, what are my weak spots for the midterm?", "job:study_guide"],
  ["Milo, look over my NIL paper against the rubric.", "job:paper"],
  ["Milo, does my essay sound like AI?", "job:paper"],
  ["Milo, what's costing me the most points in this paper?", "job:paper"],
  ["Milo, fix the grammar but keep my voice.", "job:paper"],
  ["Milo, research how many college athletes have NIL deals.", "job:research"],
  ["Milo, find two peer reviewed sources on later school start times.", "job:research"],
  ["Milo, add that to my study guide.", "job:research"],
  ["Milo, what's the source for that?", "job:research"],
  ["Milo, what's due this week?", "job:deadlines"],
  ["Milo, what do I have due tomorrow?", "job:deadlines"],
  ["Milo, when is my marketing midterm?", "job:deadlines"],
  ["Milo, what should I do first tonight?", "job:deadlines"],
];
const MIXED = [
  ["Milo, pause this, what's due tomorrow?", "job:deadlines"],
  ["Okay, back to the homework.", "lesson:resume"],
  ["Milo, teach me this, then add it to my study guide.", "job:homework_screen"],
  ["Go to, no wait, do part C.", "lesson:part:C"],
  ["No, I said part C.", "lesson:part:C"],
  ["Milo, never mind.", "control:never_mind"],
  ["Milo, stop talking.", "control:stop"],
  ["Milo, what can you do?", "control:capabilities"],
];
const SIDE = [
  ["What do you want for dinner?", "ignore"],
  ["I'll call you back in five minutes.", "ignore"],
  ["Did you see the game last night?", "ignore"],
  ["Can you grab my charger?", "ignore"],
  ["Mom, I'm doing homework.", "ignore"],
  ["Yeah, I'll be down in a sec.", "ignore"],
  ["That's so funny.", "ignore"],
  ["Miles is coming over later.", "ignore"],
  ["Milan was so pretty this summer.", "ignore"],
  ["My loan payment is due Friday.", "ignore"],
];

/** Lines that only make sense while a lesson is open. */
const IN_LESSON = new Set([...CONTROLS, ...QUESTIONS, ...REPLIES].map(([t]) => t));

const pick = (list, idx) => idx.map((i) => list[i]);
const NEAR = [...WAKE, ...HOMEWORK, ...CONTROLS, ...QUESTIONS, ...REPLIES, ...NAMED_CONTROLS, ...JOBS, ...MIXED, ...SIDE];
// across the room and with music on: a spread of the same lines (the name, controls, questions, asks, side talk)
const SPREAD = [
  ...pick(WAKE, [0, 1, 4, 9, 6]),
  ...pick(CONTROLS, [0, 2, 4, 7, 9, 12, 13, 14]),
  ...pick(QUESTIONS, [0, 3, 7, 9]),
  ...pick(JOBS, [0, 4, 12, 20]),
  ...pick(SIDE, [0, 2, 3, 7]),
];

const kindOf = (expect) => expect.split(":")[0];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** @type {VoiceLine[]} */
export const voiceLines = [
  ...NEAR.map(([text, expect], i) => ({ setup: "near", text, expect, n: i + 1 })),
  ...SPREAD.map(([text, expect], i) => ({ setup: "far", text, expect, n: i + 1 })),
  ...SPREAD.map(([text, expect], i) => ({ setup: "noisy", text, expect, n: i + 1 })),
].map(({ setup, text, expect, n }) => ({
  id: `${setup}-${String(n).padStart(3, "0")}-${slug(text)}`,
  setup,
  text,
  kind: kindOf(expect),
  expect,
  ...(IN_LESSON.has(text) ? { lesson: true } : {}),
}));

export const SETUPS = {
  near: "Sit at your Mac in a quiet room. Talk normally, like you would to Milo.",
  far: "Hands-free: press Space once, then walk about 8 to 10 feet away and face the Mac. Each line shows in big letters; after the beep, read it at a normal volume. Press Space when you are back to stop.",
  noisy: "Back at your Mac. Put music or a TV show on at a normal volume, then talk normally.",
};
