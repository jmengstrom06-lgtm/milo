// Round 2 of tests/fillQuestion.test.ts. A question about whether the boxes were filled must not start the
// keyboard-and-mouse agent either. It did when the line named a browser or website (the generic task rule took it,
// and isSure said sure), and chain-shaped lines that used to go to the AI router became instant tasks. These run
// the real functions the app uses: whereGoes (exact.ts), and parse + isSure as App.tsx does (an intent that is not
// sure goes to the AI router; if the router fails, App.tsx runs the keyword intent itself). All lines are made up.
import { describe, expect, it } from "vitest";
import { parse } from "../src/renderer/commands";
import { isSure, whereGoes } from "../src/renderer/exact";

const read = (line: string, inLesson: boolean) => {
  const intent = parse(line, { inLesson, awaitingAnswer: false, pendingAsk: false });
  return { intent, kind: intent.kind, sure: isSure(intent, line, inLesson) };
};

/** A line that asks about filling never acts on this Mac: not at once, and not as the router's fallback. */
const neverActs = (line: string) => {
  expect(whereGoes(line)).not.toMatch(/^instant:/);
  for (const inLesson of [false, true]) {
    const r = read(line, inLesson);
    expect(r.sure, `sure, inLesson=${inLesson}`).toBe(false);
    expect(["sweep", "fill", "task"], `kind, inLesson=${inLesson}`).not.toContain(r.kind);
  }
};

// The question names a browser, a website or a page.
const NAMES_THE_WEB = [
  "did you fill in the boxes on the website?",
  "did you actually type them in? the website still shows blanks",
  "did you fill out the worksheet on the website",
  "did you put the answers in the boxes on d2l.com",
  "why didn't you fill in the boxes on the site, the page on d2l.com is empty",
  "you didn't fill in the boxes in chrome",
  "did you open chrome and fill them in",
  "did you go back to chrome and type the answers in the boxes",
  "you didnt open chrome and fill them in",
  "did you fill in the form on the web page?",
  "why didn’t you fill in the boxes on the website",
  "did u type the answers in on safari",
  "did ya fill it in on the browser",
  "have you put the answers in the boxes in chrome",
  "u didnt type them in on chrome",
  "hey milo did you fill in the blanks in safari",
  "did milo fill in the worksheet on canvas.edu",
  "did you go to chrome and fill out the worksheet",
  "did you open the website and put the answers in the boxes",
  "are they typed into the boxes on the website?",
  "were they entered in the form on d2l.com",
  "is it written in the boxes on the web page",
  "why didnt u fill them in on the website",
  "wait did you actually fill them in? chrome shows nothing",
  "did you fill them in? the d2l.com page looks empty to me",
  "have u filled in the boxes on the website yet",
  "did you fill the form out on the website and then submit it",
];

describe("N1/N2: a fill question that names a browser or website starts nothing", () => {
  it.each(NAMES_THE_WEB)("%s", (line) => neverActs(line));
});

// Chain-shaped lines: every one of these went to the router before the first fix (main 6f5cf25).
const CHAINS = [
  "did you fill them in? open chrome and fill them in",
  "open chrome and did you fill them in",
  "go to the website and did you fill them in",
  "open chrome and find a math worksheet and did you fill it in",
  "you didn't write it down. open chrome and find a worksheet and do the whole thing",
  "open chrome and why didn't you fill them in",
  "open chrome and you didn't fill them in",
  "go to d2l.com and have you filled in the boxes",
  "pull up the worksheet and did you fill it in",
  "open chrome then did you type them in",
  "did you fill them in? open the website and fill out the form",
  "did you fill them in? go to d2l.com and do the whole worksheet",
  "you didn't fill them in. open chrome and fill in the boxes",
  "open safari and find the quiz and did you fill in the boxes",
  "search for the worksheet and did u fill it in",
  "open chrome and did you do the whole worksheet or fill them in",
  "open chrome and go to the site and are they filled in the boxes",
  "u didnt fill it in, open chrome and find the homework and finish the whole assignment",
  "did you fill them in? open d2l and fill them in",
  "why didn't you type them in? open the browser and type them in",
  "launch chrome and were they typed into the boxes",
  "google the worksheet and have you put the answers in the boxes",
  "did you fill them in, then open chrome and complete the worksheet",
  "open chrome and find a worksheet and u didnt fill it in",
  "go to the website and u didnt type the answers in",
];

describe("N3: a chain-shaped line that went to the router still does", () => {
  it.each(CHAINS)("goes to the router: %s", (line) => expect(whereGoes(line)).toBe("router"));
  it.each(CHAINS)("and never acts without it: %s", (line) => neverActs(line));
});

// N4: plain commands with no fill question, pinned to what main 6f5cf25 returns.
// [line, whereGoes, outside a lesson, in a lesson]; "!" = sure.
const GUARDS: [string, string, string, string][] = [
  ["open chrome and go to d2l.com", "instant:task", "task!", "task!"],
  ["go to the website and fill out the form", "router", "chain", "sweep!"],
  ["open chrome and fill in the boxes", "router", "chain", "sweep!"],
  ["open chrome and fill them in", "router", "chain", "sweep!"],
  ["open chrome and type them in", "router", "chain", "sweep!"],
  ["open chrome and find a math worksheet and fill it in", "router", "chain", "sweep!"],
  ["open chrome and find a simple math worksheet and complete the whole thing", "router", "chain", "sweep!"],
  ["go to d2l.com and fill in the boxes", "router", "chain", "sweep!"],
  ["go to chrome and type my name in the form", "router", "chain", "sweep!"],
  ["open safari and do the whole worksheet", "router", "chain", "sweep!"],
  ["pull up the worksheet and fill in the blanks", "router", "chain", "sweep!"],
  ["search for a worksheet and answer all the questions", "router", "chain", "sweep!"],
  ["go to the website and finish the homework", "router", "chain", "sweep!"],
  ["find the quiz on d2l.com and do all the questions", "router", "chain", "sweep!"],
  ["open chrome, find a worksheet, and complete it", "router", "chain", "task!"],
  ["fill in the boxes on the website", "instant:sweep", "sweep!", "sweep!"],
  ["fill out the worksheet on the website", "instant:sweep", "sweep!", "sweep!"],
  ["put the answers in the boxes on d2l.com", "instant:sweep", "sweep!", "sweep!"],
  ["type the answers in the boxes in chrome", "instant:sweep", "sweep!", "sweep!"],
  ["can you fill in the form on the web page", "instant:sweep", "sweep!", "sweep!"],
  ["click the submit button on the website", "instant:task", "task!", "task!"],
  ["open the website and scroll down", "instant:task", "task!", "task!"],
  ["type hello in the search bar", "router", "task", "task"],
  ["open my bio class on d2l", "instant:d2lclass", "d2lclass!", "d2lclass!"],
  ["open chrome", "app", "task!", "task!"],
];

describe("N4: plain commands are unchanged", () => {
  const tag = (line: string, inLesson: boolean) => {
    const r = read(line, inLesson);
    return r.kind + (r.sure ? "!" : "");
  };
  it.each(GUARDS)("%s", (line, goes, outside, lesson) => {
    expect([whereGoes(line), tag(line, false), tag(line, true)]).toEqual([goes, outside, lesson]);
  });
});
