import { describe, expect, it } from "vitest";
import { JOB_YES, parseAnswer, yesOrNo } from "../src/renderer/decide";

// "No worries, submit it tomorrow" counted as a yes and would have run the job today. A line that starts with
// "no problem" / "no worries" is a yes only when nothing but the go-ahead follows.
const OPEN = ["no problem", "no worries", "No worries at all", "Milo, no problem"];
const YES = [
  "go ahead", "add it", "do it", "submit it", "save it", "put it in", "yes", "yeah", "sure", "yes add it", "yes, go ahead", "sure, go for it",
  "go ahead and add it", "go ahead and submit it", "please go ahead", "just do it", "you can go ahead", "go ahead please", "go ahead, thanks", "do it now", "yes please",
  "add it to my calendar", "put it in my calendar please", "go ahead, I don't mind", "yes, why not", "go ahead with it", "submit it for me, thank you", "go ahead Milo",
];
const NOT_YES = [
  "submit it tomorrow", "add it tomorrow", "do it tonight", "submit it on Friday", "submit it at noon", "do it when I'm back", "submit it once I've read it", "go ahead after class",
  "submit it later", "do it in an hour", "submit it, wait", "go ahead and cancel it", "go ahead and delete it", "submit it, not yet", "yes but not now", "sure, tomorrow", "do it myself",
  "I'll submit it", "submit it if it's done", "do it next week", "submit it before you add it", "add it to Sam's calendar", "go ahead and change it to 4", "submit it to the other class", "yes I'll do it", "go ahead and wait",
];
describe("'no worries' plus a go-ahead", () => {
  it.each(OPEN.flatMap((o) => YES.map((y) => `${o}, ${y}`)))("yes: %s", (l) => {
    // (the calendar's answer is 6 words at most, for every yes: a longer one goes on to be read as a new line)
    const words = l.replace(/^milo,? /i, "").split(/\s+/).length;
    expect(parseAnswer(l)).toBe(words <= 6 ? "yes" : null);
    expect(yesOrNo(l, JOB_YES)).toBe("yes");
  });
  it.each(OPEN.flatMap((o) => NOT_YES.map((y) => `${o}, ${y}`)))("never a yes: %s", (l) => {
    expect(parseAnswer(l)).not.toBe("yes");
    expect(yesOrNo(l, JOB_YES)).not.toBe("yes");
  });
});
