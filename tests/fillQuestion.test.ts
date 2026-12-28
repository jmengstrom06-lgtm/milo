// A question about whether the boxes were filled is not a command to fill them. Seen in the nightly fake student
// `worksheet-did-you-do-it`: "wait did u actually fill them in? the boxes look empty to me" started a new fill with
// no AI check. These run the real functions the app uses: whereGoes (exact.ts), and parse + isSure as App.tsx does
// (an intent that is not sure goes to the AI router; if the router fails, App.tsx runs the keyword intent itself,
// so that intent must not be a fill either). All lines are made up.
import { describe, expect, it } from "vitest";
import { parse } from "../src/renderer/commands";
import { isSure, whereGoes } from "../src/renderer/exact";

const read = (line: string, inLesson: boolean) => {
  const intent = parse(line, { inLesson, awaitingAnswer: false, pendingAsk: false });
  return { kind: intent.kind, sure: isSure(intent, line, inLesson), intent };
};

const ASKS = [
  // did you / u / ya / he / it / milo
  "wait did you actually fill them in?",
  "wait did u actually fill them in? the boxes look empty to me",
  "did you fill them in?",
  "did you fill them in",
  "DID YOU FILL THEM IN??",
  "um did u fill them in",
  "did ya fill them in",
  "so did he fill them in",
  "did it fill them in?",
  "hey milo did you fill these in",
  "did milo fill them in",
  "ok did you type the answers in the boxes?",
  "did u put the answers in the boxes",
  "did you enter them into the fields?",
  "did you fill in all the boxes",
  "did you fill in the blanks?",
  "milo, did you fill in the worksheet",
  "did you fill it in?",
  "did u fill them out",
  // have you / have u
  "have u filled in the boxes",
  "have you actually typed them into the boxes?",
  "hey have you put the answers in the boxes yet",
  // are they / the boxes / those, were they
  "are they filled in the boxes?",
  "are the boxes blank or did you type in the form?",
  "are those typed in the boxes",
  "were they typed into the boxes?",
  "um were they entered in the fields",
  // is it / is that
  "is it written in the boxes",
  "is that typed in the boxes?",
  // why didn't you
  "why didn't you fill them in",
  "why didnt u fill them in??",
  "Why did you not fill them in?",
  "wait why didnt you type the answers in the boxes",
  // you didn't / u didnt
  "you didn't fill them in",
  "u didnt fill them in",
  "hey u didnt type them in",
  "so you didn't put the answers in the boxes?",
];

describe("R1: asking whether the boxes were filled never starts a fill", () => {
  it.each(ASKS)("goes to the router: %s", (line) => {
    expect(whereGoes(line)).toBe("router");
    const r = read(line, false);
    expect(r.sure).toBe(false);
    expect(["sweep", "fill"]).not.toContain(r.kind); // what runs when the router does not answer
  });
  it.each(ASKS)("goes to the router in a lesson too: %s", (line) => {
    const r = read(line, true);
    expect(r.sure).toBe(false);
    expect(["sweep", "fill"]).not.toContain(r.kind);
  });
});

const COMMANDS = [
  "fill them in",
  "Fill them in!",
  "fill in the boxes",
  "can you fill them in",
  "can you fill them in?",
  "can u fill these in",
  "could you fill in the blanks",
  "will you fill them in",
  "would you fill them in?",
  "please fill them in",
  "go ahead and fill them in",
  "fill them in for me",
  "type them in",
  "put the answers in the boxes",
  "why don't you fill them in",
  "are you able to fill them in?",
];

// R3: a past question (or complaint) followed by a clear new command is a command.
const ASK_THEN_COMMAND = [
  "did you fill them in? if not fill them in",
  "did you fill them in? fill them in",
  "you didn't fill them in, fill them in now",
  "u didnt fill them in so fill them in please",
  "i didnt fill them in, can you fill them in",
  "if you didnt, fill them in",
  "did you see the boxes? fill them in",
  "have you got it? fill them in",
  "you didn't fill in the boxes. please fill in the boxes",
];

const isFillSweep = (line: string, inLesson: boolean) => {
  const r = read(line, inLesson);
  expect(r.intent).toEqual({ kind: "sweep", fill: true });
  expect(r.sure).toBe(true);
};

describe("R2: fill commands stay instant", () => {
  it.each(COMMANDS)("%s", (line) => {
    expect(whereGoes(line)).toBe("instant:sweep");
    isFillSweep(line, false);
    isFillSweep(line, true);
  });
  // as today: these name no boxes, so the router reads them
  it.each(["fill in the rest", "ok fill in the rest"])("unchanged, still the router's: %s", (line) => expect(whereGoes(line)).toBe("router"));
  it.each(["fill it in", "can you fill it in"])("in a lesson, still that one answer: %s", (line) => {
    const r = read(line, true);
    expect(r.kind).toBe("fill");
    expect(r.sure).toBe(true);
  });
});

describe("R3: a question then a new command is still a command", () => {
  it.each(ASK_THEN_COMMAND)("%s", (line) => {
    expect(whereGoes(line)).toBe("instant:sweep");
    isFillSweep(line, false);
    isFillSweep(line, true);
  });
});

describe("questions that already reach the router stay there", () => {
  it.each(["have you filled them in?", "are the boxes filled in"])("%s", (line) => {
    expect(whereGoes(line)).toBe("router");
    expect(read(line, true).sure).toBe(false);
  });
});
