// Spec S6: what the student sees of a lesson (src/renderer/kit/LessonDeck.tsx), drawn to static markup (no effects,
// nothing spoken), and the typed lines that go on with it.
// Contract (the test writer's): default <LessonDeck data={{ set, mode: "learn", progress, course }} say onProgress onNext />,
// and src/renderer/kit/lessonText.ts lessonAsk(text) => { topic } | null ("" = the last lesson).
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LessonDeck from "../src/renderer/kit/LessonDeck";
import { lessonAsk } from "../src/renderer/kit/lessonText";

const TITLES = ["Inventory cost flow", "Cash and bank reconciliations", "Receivables", "Merchandising"];
const ok = { correct: true, answer: "a", feedback: "Yes." };
const src = { piece: "/a.pdf#p1", quote: "FIFO sends the oldest costs out first", label: "Ch 6 Slides, page 1" };
const setOf = (tag: string) => ({
  title: tag,
  subject: "Accounting",
  say: "",
  note: "",
  fromClass: true,
  topics: [tag],
  lesson: { points: [{ say: `${tag} alpha`, write: `${tag} alpha`, src, checked: "source" }, { say: `${tag} beta`, write: `${tag} beta`, src: null, checked: "second" }, { say: `${tag} gamma`, write: `${tag} gamma`, src, checked: "source" }] },
  items: [0, 1, 2].map((k) => ({ id: `${tag}-${k}`, kind: "problem", skill: tag, prompt: `${tag} question ${k}?`, answer: "a", hint: "", steps: [], graph: null, src, checked: "source", worked: k === 0 })),
});
const prog = (o: object = {}) => ({ i: 0, lesson: -1, results: [] as unknown[], left: null, finished: false, at: 1, ...o });
const data = (i: number, progress: object | null, done = false) => {
  const sections = TITLES.map((t, k) => ({ title: t, key: t.toLowerCase(), status: done || k < i ? "done" : k === i ? "now" : "todo", set: done || k <= i + 1 ? setOf(`S${k}`) : null, progress: k === i ? progress : null, retaught: 0 }));
  return { set: sections[i].set!, mode: "learn", progress, course: { v: 1, from: { kind: "topic", id: "t", title: "Inventory cost flow" }, i, sections } };
};
const draw = (d: unknown) => renderToStaticMarkup(createElement(LessonDeck as any, { data: d, say: async () => {}, onProgress: () => {}, onNext: () => {} }));

describe("the lesson on screen", () => {
  it("a dot for every section, its title on hover", () => {
    const html = draw(data(1, prog({ lesson: 2 })));
    for (const t of TITLES) expect(html).toMatch(new RegExp(`title="[^"]*${t}`));
  });
  it("picked up in the lesson: the points already heard, each with where it is from", () => {
    const html = draw(data(1, prog({ lesson: 2 })));
    expect(html).toContain("S1 alpha");
    expect(html).toContain("S1 beta");
    expect(html).not.toContain("S1 gamma");
    expect(html).toContain("Ch 6 Slides, page 1");
    expect(html).toContain("General, not from your class files");
    expect(html).not.toMatch(/S[023] (alpha|question)/); // only the section he is on
  });
  it("picked up at a question: that question, of this section", () => {
    const html = draw(data(2, prog({ i: 2, results: [null, ok] })));
    expect(html).toContain("S2 question 2?");
    expect(html).not.toContain("S2 question 1?");
    expect(html).not.toMatch(/S[013] question/);
  });
  it("finished: the sections, no question left on screen", () => {
    const html = draw(data(3, prog({ i: 2, results: [null, ok, ok], finished: true }), true));
    for (const t of TITLES) expect(html).toContain(t);
    expect(html).not.toMatch(/question \d\?/);
    expect(html).not.toContain("—");
  });
});

describe("lessonAsk: typed or routed lines", () => {
  it.each([
    ["go on with my lesson", ""],
    ["Go on with my lesson.", ""],
    ["keep going with inventory cost flow", "inventory cost flow"],
    ["keep going with Receivables", "receivables"],
  ])("%s", (text, topic) => expect(lessonAsk(text)?.topic.toLowerCase()).toBe(topic));
  // "Milo, keep going" alone is the reading going on where it stopped: the rules that exist, not a new lesson
  it.each(["keep going", "go on", "next", "stop", "quiz me on my lesson notes", "what is a lesson plan", ""])("%j is not one", (text) => expect(lessonAsk(text)).toBeNull());
});
