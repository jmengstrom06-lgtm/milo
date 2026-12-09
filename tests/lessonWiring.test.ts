// Review fixes for the homework box (Dec 4). The moves the app runs live in src/main/lessonParts.ts
// (PartSession, lessonRoute, afterOpening, bindArrowKeys), so they are tested here without React. $0.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  afterOpening,
  answersOpening,
  bindArrowKeys,
  hasParts,
  isMulti,
  isTyping,
  lessonRoute,
  navMove,
  OpeningAsk,
  OPENING_SURE_DO,
  openingLine,
  parseLessonNav,
  partIndex,
  partLabel,
  PartSession,
  planLesson,
  printedParts,
  regionMoved,
  wantedPart,
  type Nav,
  type PBox,
} from "../src/main/lessonParts";

const WHOLE: PBox = { x: 153, y: 347, width: 483, height: 437 };
const A: PBox = { x: 170, y: 470, width: 440, height: 40 };
const B: PBox = { x: 170, y: 520, width: 440, height: 60 };
const C: PBox = { x: 170, y: 633, width: 440, height: 36 };
const TEXT = "37. A poll of 1007 adults.\na. Find the point estimate.\nb. Find the margin of error.\nc. Build the interval.";
const steps3 = [
  { part: "a", say: "Part a is the point estimate.", write: "" },
  { part: "b", say: "Part b is the margin of error.", write: "" },
  { part: "c", say: "Part c is the interval.", write: "" },
];
const regions = [{ label: "a", box: A }, { label: "b", box: B }, { label: "c", box: C }];

class FakeVoice {
  lines: { text: string; chunk: (i: number) => void; done: () => void }[] = [];
  say = (text: string, onChunk: (i: number) => void) => new Promise<void>((done) => this.lines.push({ text, chunk: onChunk, done }));
  get last() {
    return this.lines[this.lines.length - 1];
  }
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};
function session(mode: "teach" | "do" = "teach") {
  const plan = planLesson({ steps: steps3, problem_text: TEXT, target_label: "37" }, WHOLE, regions);
  const v = new FakeVoice();
  const state = { alive: true, hushed: 0 };
  const s = new PartSession(plan, steps3, WHOLE, mode, { say: v.say, sleep: async () => {}, alive: () => state.alive, interrupted: () => false, hush: () => void state.hushed++, onStep: () => {}, onPart: () => {} });
  return { s, v, state, plan };
}

describe("2. do mode never starts from a repeated ask", () => {
  const ask = { at: 1000, said: "help me with this.", line: openingLine({ homework: true, problem: "37", parts: [] }) };
  it("'help me with this' said again just gets the opening line again", () => {
    expect(afterOpening("help me with this", ask, 9000)).toEqual({ kind: "repeat", say: "This is problem 37. Want me to teach it, or do it and show my work?" });
    expect(afterOpening("Help me with this!", ask, 20000)).toMatchObject({ kind: "repeat" });
  });
  it("only an explicit phrase picks a mode", () => {
    expect(afterOpening("do it for me", ask, 9000)).toEqual({ kind: "mode", mode: "do" });
    expect(afterOpening("do it and show your work", ask, 9000)).toEqual({ kind: "mode", mode: "do" });
    expect(afterOpening("teach it", ask, 9000)).toEqual({ kind: "mode", mode: "teach" });
    for (const t of ["yes", "okay", "go", "sure", "what's the weather"]) expect(afterOpening(t, ask, 9000), t).toBeNull();
    expect(afterOpening("do it for me", null, 9000)).toBeNull();
    expect(afterOpening("do it for me", ask, 1000 + 61e3)).toBeNull(); // the question is long gone
  });
  it("the app has no path from a repeated ask to do mode", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    const handle = app.slice(app.indexOf("const handleThis = async"), app.indexOf("const pickOffer = "));
    expect(handle).not.toMatch(/said === openAsk/);
    expect(handle.match(/lookRef\.current\(/g)).toHaveLength(1); // only the two buttons' shared pick(m)
    expect(handle).toContain('run: pick("do")');
  });
});

describe("short answers to the opening question", () => {
  const ask = { at: 1000, said: "help me with this", line: "This is problem 37, parts A to C. Want me to teach it, or do it and show my work?" };
  it("while it is pending: do it / teach me and friends pick the mode", () => {
    for (const t of ["do it", "Do it.", "do it for me", "just do it", "show your work", "the second one"]) {
      expect(afterOpening(t, ask, 5000), t).toEqual({ kind: "mode", mode: "do" });
      expect(answersOpening(t, ask, 5000), t).toBe(true);
    }
    for (const t of ["teach it", "teach me", "Teach me.", "walk me through it", "the first one", "explain it"]) {
      expect(afterOpening(t, ask, 5000), t).toEqual({ kind: "mode", mode: "teach" });
      expect(answersOpening(t, ask, 5000), t).toBe(true);
    }
  });
  it("with no question pending (or after 60s) 'do it' does NOT start do mode: it keeps its normal meaning", () => {
    for (const t of ["do it", "teach me", "the second one", "just do it"]) {
      expect(afterOpening(t, null, 5000), t).toBeNull();
      expect(answersOpening(t, null, 5000), t).toBe(false);
      expect(answersOpening(t, ask, 1000 + 60e3 + 1), t).toBe(false);
    }
  });
  it("a repeat of the original ask still only re-says the opening line", () => {
    expect(afterOpening("help me with this", ask, 5000)).toEqual({ kind: "repeat", say: ask.line });
    expect(answersOpening("help me with this", ask, 5000)).toBe(false);
    for (const t of ["go", "yes", "okay"]) expect(answersOpening(t, ask, 5000), t).toBe(false);
  });
  it("an unrelated request ends the question: 'help me with this', 'quiz me on ch 3', then 'do it' is NOT homework do mode", () => {
    const o = new OpeningAsk();
    // "help me with this": routed (nothing pending yet), he looks, then asks his question
    expect(o.route("help me with this", 1000)).toBeNull();
    expect(o.set("help me with this", ask.line, 8000, o.ticket())).toBe(true);
    expect(o.pending(9000)).toBe(true);
    expect(o.answers("do it", 9000)).toBe(true);
    // "quiz me on ch 3": not an answer, so the question is over
    expect(o.answers("quiz me on ch 3", 12000)).toBe(false);
    expect(o.route("quiz me on ch 3", 12000)).toBeNull();
    expect(o.pending(13000)).toBe(false);
    // "do it" 20 seconds later: an ordinary "do it" again (the app's bare-go), never homework do mode
    expect(o.answers("do it", 28000)).toBe(false);
    expect(o.route("do it", 28000)).toBeNull();
  });
  it("answered once, closed, or the screen changed: the question is over", () => {
    const o = new OpeningAsk();
    o.set("help me with this", ask.line, 1000);
    expect(o.route("do it", 2000)).toEqual({ kind: "mode", mode: "do", said: "help me with this" });
    expect(o.answers("do it", 3000)).toBe(false); // a second "do it" is not a second answer
    o.set("help me with this", ask.line, 4000);
    o.clear(); // the lesson closed / they moved to another app
    expect(o.answers("teach me", 5000)).toBe(false);
    // a repeat keeps it open (and gets the line again); the wait starts over
    o.set("help me with this", ask.line, 10000);
    expect(o.route("help me with this", 60000)).toEqual({ kind: "repeat", say: ask.line });
    expect(o.answers("teach me", 110000)).toBe(true);
    expect(o.answers("teach me", 60000 + 60e3 + 1)).toBe(false);
  });
  it("a request made while he was still looking voids the question he was about to ask", () => {
    const o = new OpeningAsk();
    o.route("help me with this", 1000);
    const ticket = o.ticket();
    o.route("quiz me on ch 3", 3000); // said while the look was running
    expect(o.set("help me with this", ask.line, 8000, ticket)).toBe(false);
    expect(o.answers("do it", 9000)).toBe(false);
  });
  it("the app asks this before a bare 'do it' can replay the last command", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    const hook = app.indexOf("if (opening.current.answers(text, Date.now())) return void routeRef.current(text);");
    const bareGo = app.indexOf("if (isBareGo(text)) {");
    expect(hook).toBeGreaterThan(0);
    expect(hook).toBeLessThan(bareGo);
    expect(bareGo - hook).toBeLessThan(400); // right in front of it
  });
});

describe("3. 'just do part B' as the first ask", () => {
  // the model lists every printed part but writes lines for part B only
  const onlyB = [{ part: "b", say: "Part b. Get the standard error.", write: "" }, { part: "b", say: "Times one point nine six.", write: "" }];
  const plan = planLesson({ steps: onlyB, problem_text: TEXT }, WHOLE, regions);
  it("the box sits on part B and reads 'Part B of 3'", () => {
    expect(plan.parts).toHaveLength(1);
    expect(plan.parts[0]).toMatchObject({ label: "B", box: B, steps: [0, 1] });
    expect(plan.total).toBe(3);
    expect(partLabel(plan, 0)).toBe("Part B of 3");
    expect(hasParts(plan)).toBe(true); // the app keeps part B's region (no whole-problem box, no lock-on)
    expect(isMulti(plan)).toBe(false); // nothing to go next / back to
    const s = new PartSession(plan, onlyB, WHOLE, "do", { say: async (_t, c) => c(0), sleep: async () => {}, alive: () => true, interrupted: () => false, hush: () => {}, onStep: () => {}, onPart: () => {} });
    return s.go(0).then((end) => {
      expect(end).toEqual({ end: "done" });
      expect(s.box).toEqual(B);
      expect(s.label).toBe("Part B of 3");
    });
  });
  it("lines written before the first tag still belong to the part that was asked for", () => {
    const p = planLesson({ steps: [{ say: "Okay, part b.", write: "" }, ...onlyB], problem_text: TEXT }, WHOLE, regions);
    expect(p.parts.map((x) => [x.label, x.steps])).toEqual([["B", [0, 1, 2]]]);
  });
  it("a problem with no parts still has no label", () => {
    const one = planLesson({ steps: [{ say: "x", write: "" }] }, WHOLE);
    expect(hasParts(one)).toBe(false);
    expect(partLabel(one, 0)).toBe("");
  });
});

describe("4. part labels in the styles problems really use", () => {
  const tag = (labels: string[]) => labels.map((l, i) => ({ part: l, say: `Line ${i}.`, write: "" }));
  const boxes = (labels: string[]) => labels.map((l, i) => ({ label: l, box: [A, B, C][i] }));
  it("i, ii, iii", () => {
    const text = "12. Let X be normal.\n(i) Find the mean.\n(ii) Find the variance.\n(iii) Find P(X > 2).";
    expect(printedParts(text, "roman")).toEqual(["i", "ii", "iii"]);
    const p = planLesson({ steps: tag(["i", "ii", "iii"]), problem_text: text }, WHOLE, boxes(["i", "ii", "iii"]));
    expect(p.parts.map((x) => x.label)).toEqual(["I", "II", "III"]);
    expect(partLabel(p, 1)).toBe("Part II of 3");
    expect(partIndex(p, "B")).toBe(1); // "part two" / "part b" = the second printed part
    expect(navMove(p, 0, parseLessonNav("just do part ii")!)).toEqual({ go: 1, only: true });
  });
  it("1, 2, 3", () => {
    const text = "Problem 4. Use the table.\n1. Find the mean.\n2. Find the median.\n3. Find the mode.";
    const p = planLesson({ steps: tag(["1", "2", "3"]), problem_text: text }, WHOLE, boxes(["1", "2", "3"]));
    expect(p.parts.map((x) => x.label)).toEqual(["1", "2", "3"]);
    expect(partLabel(p, 2)).toBe("Part 3 of 3");
    expect(navMove(p, 0, parseLessonNav("go to part two")!)).toEqual({ go: 1, only: false });
  });
  it("(a) (b) (c), a. b. c. and A) B) C), however the model writes the label", () => {
    for (const text of ["5. (a) Find p. (b) Find q. (c) Add them.", "5. a. Find p. b. Find q. c. Add them.", "5. A) Find p. B) Find q. C) Add them."]) {
      const p = planLesson({ steps: tag(["(a)", "b.", "C)"]), problem_text: text }, WHOLE, boxes(["(a)", "B", "c)"]));
      expect(p.parts.map((x) => x.label), text).toEqual(["A", "B", "C"]);
      expect(p.parts.map((x) => x.box)).toEqual([A, B, C]);
    }
  });
  it("labels that are not printed in that style are never parts, and nothing is announced", () => {
    const p = planLesson({ steps: tag(["i", "ii", "iii"]), problem_text: TEXT }, WHOLE, boxes(["i", "ii", "iii"])); // text has a, b, c
    expect(p.parts).toHaveLength(1);
    expect(p.note).toBe("");
    expect(printedParts("Use 1.5 and 2.5. Then stop.", "number")).toEqual([]);
    expect(printedParts("See section 37. It has 2. things", "number")).toEqual([]);
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).not.toMatch(/plan\.note/);
    expect(fs.readFileSync("src/main/lessonParts.ts", "utf8")).not.toMatch(/can't pick out/);
  });
  it("a part named in the first ask, in any style", () => {
    expect(wantedPart("just do part ii")).toEqual({ label: "II", only: true });
    expect(wantedPart("teach me part 2")).toEqual({ label: "B", only: false });
  });
});

describe("5. with no lesson up, lesson words are ordinary words", () => {
  const off = { lesson: false, multi: true, waiting: true };
  it("'next', 'go back', 'what do you mean', 'explain it differently' are not caught (and start no look)", () => {
    for (const t of ["next", "go back", "repeat that", "just do part b", "what do you mean", "explain it differently", "I don't get it", "simpler", "yes"]) expect(lessonRoute(t, off), t).toBeNull();
  });
  it("with a lesson up they are", () => {
    const on = { lesson: true, multi: true, waiting: false };
    expect(lessonRoute("next", on)).toEqual({ kind: "nav", nav: { kind: "next" } });
    expect(lessonRoute("what do you mean", on)).toEqual({ kind: "reexplain" });
    expect(lessonRoute("yes", { ...on, waiting: true })).toEqual({ kind: "nav", nav: { kind: "next" } });
    // a lesson with one part: "next" is not its control, but "explain it differently" still is
    expect(lessonRoute("next", { ...on, multi: false })).toBeNull();
    expect(lessonRoute("explain it differently", { ...on, multi: false })).toEqual({ kind: "reexplain" });
  });
  it("the app asks through that gate everywhere (routing and the instant check)", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).not.toMatch(/isReexplain\(|parseLessonNav\(/); // never called straight, only through lessonRoute
    expect(app).toMatch(/lessonRoute\(text, \{ lesson: !!lessonRef\.current && !!partCtl\.current/);
  });
});

describe("6 + 8. arrow keys", () => {
  class Keys {
    fns = new Set<(e: any) => void>();
    addEventListener = (_t: "keydown", fn: (e: any) => void) => void this.fns.add(fn);
    removeEventListener = (_t: "keydown", fn: (e: any) => void) => void this.fns.delete(fn);
    press(key: string, target: unknown = { tagName: "BODY" }, mods: object = {}) {
      let prevented = false;
      for (const fn of [...this.fns]) fn({ key, target, preventDefault: () => (prevented = true), ...mods });
      return prevented;
    }
  }
  it("Right and Left steer while the lesson is up; the listener is gone once it closes", () => {
    const win = new Keys();
    const navs: Nav[] = [];
    let ctl: { multi: boolean } | null = { multi: true };
    const off = bindArrowKeys(win, () => ctl, (n) => navs.push(n));
    expect(win.fns.size).toBe(1);
    expect(win.press("ArrowRight")).toBe(true);
    win.press("ArrowLeft");
    expect(navs).toEqual([{ kind: "next" }, { kind: "back" }]);
    win.press("ArrowUp");
    win.press("ArrowRight", { tagName: "BODY" }, { metaKey: true });
    expect(navs).toHaveLength(2);
    off(); // the lesson closed
    expect(win.fns.size).toBe(0);
    expect(win.press("ArrowRight")).toBe(false);
    expect(navs).toHaveLength(2);
    // and a lesson with nothing to steer (or none at all) ignores them even while bound
    const off2 = bindArrowKeys(win, () => ctl, (n) => navs.push(n));
    ctl = { multi: false };
    win.press("ArrowRight");
    ctl = null;
    win.press("ArrowRight");
    expect(navs).toHaveLength(2);
    off2();
  });
  it("never while typing: inputs, text areas, and anything contentEditable", () => {
    expect(isTyping({ tagName: "INPUT" })).toBe(true);
    expect(isTyping({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: "DIV", getAttribute: (n: string) => (n === "contenteditable" ? "" : null) })).toBe(true);
    expect(isTyping({ tagName: "SPAN", isContentEditable: false, getAttribute: () => null, closest: (sel: string) => (sel.includes("contenteditable") ? {} : null) })).toBe(true); // inside an editable block
    expect(isTyping({ tagName: "DIV", isContentEditable: false, getAttribute: () => null, closest: () => null })).toBe(false);
    expect(isTyping({ tagName: "DIV", getAttribute: (n: string) => (n === "contenteditable" ? "false" : null), closest: () => null })).toBe(false);
    expect(isTyping(null)).toBe(false);
    const win = new Keys();
    const navs: Nav[] = [];
    bindArrowKeys(win, () => ({ multi: true }), (n) => navs.push(n));
    expect(win.press("ArrowRight", { tagName: "DIV", isContentEditable: true })).toBe(false);
    expect(win.press("ArrowLeft", { tagName: "INPUT" })).toBe(false);
    expect(navs).toEqual([]);
  });
  it("the app binds them through that one function, only while a lesson is up", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).toMatch(/if \(!lesson\) return;[^\n]*\n\s*return bindArrowKeys\(window,/);
    expect(app).not.toMatch(/keyNav\(/);
  });
});

describe("8. 'next' while he waits on 'Ready for part B?'", () => {
  it("advances exactly one part", async () => {
    const { s, v } = session("teach");
    const first = s.go(0);
    await flush();
    v.last.chunk(0);
    v.last.done();
    await flush();
    expect(v.last.text).toBe("Ready for part B?");
    v.last.done();
    expect(await first).toEqual({ end: "waiting", next: 1 });
    expect(s.waiting).toBe(1);
    expect(s.box).toEqual(A);

    // "next" (or "yes", only because he is waiting)
    const nav = lessonRoute("yes", { lesson: true, multi: s.multi, waiting: s.waiting !== null });
    expect(nav).toEqual({ kind: "nav", nav: { kind: "next" } });
    const mv = s.move({ kind: "next" });
    expect(mv).toEqual({ go: 1, only: false });
    const second = s.go(1);
    expect(s.waiting).toBeNull();
    await flush();
    expect(v.last.text).toBe("Part b is the margin of error.");
    expect(s.box).toEqual(A); // not until he is heard
    v.last.chunk(0);
    expect(s.box).toEqual(B);
    expect(s.label).toBe("Part B of 3");
    v.last.done();
    await flush();
    expect(v.last.text).toBe("Ready for part C?"); // he stopped after B: one part, not two
    v.last.done();
    expect(await second).toEqual({ end: "waiting", next: 2 });
    expect(v.lines.map((l) => l.text)).not.toContain("Part c is the interval.");
  });
  it("a newer move ends the older one quietly, and a closed lesson stops everything", async () => {
    const { s, v, state } = session("do");
    const first = s.go(0);
    await flush();
    const stale = v.last;
    const second = s.go(2); // "go to part c" while he was on part a
    stale.chunk(0); // part a's audio event arriving late
    expect(s.box).toEqual(WHOLE);
    stale.done();
    expect(await first).toEqual({ end: "cancelled" });
    await flush();
    v.last.chunk(0);
    expect(s.box).toEqual(C);
    state.alive = false; // the lesson closed
    v.last.done();
    expect(await second).toEqual({ end: "cancelled" });
    expect(state.hushed).toBe(2);
  });
});

describe("7. the page moved since he looked", () => {
  const print = (fill: (row: number, col: number) => number) => {
    const b = new Uint8Array(64 * 40 * 4);
    for (let r = 0; r < 40; r++) for (let c = 0; c < 64; c++) b.fill(fill(r, c), (r * 64 + c) * 4, (r * 64 + c) * 4 + 3);
    return b;
  };
  const page = (shift: number) => print((r) => ((r + shift) % 6 < 2 ? 40 : 250)); // lines of text on white
  it("a scroll is a move; the same page, a caret or a typed answer is not", () => {
    expect(regionMoved(page(0), page(0))).toBe(false);
    expect(regionMoved(page(0), page(3))).toBe(true); // scrolled
    expect(regionMoved(page(0), print(() => 30))).toBe(true); // another window on top
    const typed = page(0);
    typed.fill(20, 0, 30 * 4); // a few characters in an answer box
    expect(regionMoved(page(0), typed)).toBe(false);
    expect(regionMoved(null, page(0))).toBe(false); // can't tell: leave the box alone
    expect(regionMoved(page(0), null)).toBe(false);
  });
  it("a stale region shows no box and no label (never a box in the wrong place); it comes back if the page does", async () => {
    const { s, v } = session("do");
    void s.go(0);
    await flush();
    v.last.chunk(0);
    expect(s.box).toEqual(A);
    s.stale = true;
    expect(s.box).toBeNull();
    expect(s.label).toBe("");
    s.stale = false;
    expect(s.box).toEqual(A);
  });
  it("the app hides the box and its strip while stale, and checks with a local look only", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).toMatch(/\{box && !\(lesson && boxStale\) && (?:shownBox && )?<Highlight/);
    expect(app).toMatch(/lesson && box && !boxStale && (?:!pageChanged && )?plan && isMulti\(plan\)/);
    const main = fs.readFileSync("src/main/main.ts", "utf8");
    // (Dec 7: the check now also says WHERE the problem went, still from local screenshots only)
    const check = main.slice(main.indexOf('ipcMain.handle("milo:region-check"'), main.indexOf('ipcMain.handle("milo:region-relocate"'));
    expect(check).toMatch(/regionMoved\(/);
    expect(check).toMatch(/follow\(fol, viewsOf\(cap\.shot\)\)/);
    expect(check).not.toMatch(/teachFromScreen|locateInCrop|locateProblem|streamLesson|focusFor|callTool|anthropic/); // no AI call
  });
});

// Integration review, Dec 5 2026: a go-ahead line could be anyone near the mic. From "teach it, or do it?", do mode
// starts only from a trusted line (push-to-talk, "Milo" confirmed on this Mac, typed) or the button.
describe("the opening question: do mode only from a sure line", () => {
  it("an untrusted 'do it' re-asks and keeps the question open; a trusted one then picks do", () => {
    const o = new OpeningAsk();
    o.set("help me with problem 4", "Want me to teach it, or do it and show my work?", 1000);
    expect(o.route("do it for me", 2000, false)).toEqual({ kind: "repeat", say: OPENING_SURE_DO });
    expect(o.pending(2000)).toBe(true);
    expect(o.route("do it for me", 3000, true)).toEqual({ kind: "mode", mode: "do", said: "help me with problem 4" });
    expect(o.pending(3000)).toBe(false);
  });
  it("'teach it' from an untrusted line still picks teach (nothing on screen changes)", () => {
    const o = new OpeningAsk();
    o.set("help me with problem 4", "line", 1000);
    expect(o.route("teach it", 2000, false)).toMatchObject({ kind: "mode", mode: "teach" });
  });
  it("App passes the turn's trust (typed counts as trusted)", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).toMatch(/opening\.current\.route\(text, Date\.now\(\), !spoken \|\| turnTrusted\.current\)/);
  });
});
