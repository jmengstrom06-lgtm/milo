// L3 round 2 (Dec 12): the answer window after "Your turn. What do you get?", tightened.
//
// Jake's rule (a privacy change): right after Milo asks his check question, a SHORT answer said within 5 s counts
// without "Milo". Short answers only, and only right after he asks. Everything else keeps today's rule
// (src/main/lessonLine.ts), including the 2-reply no-name chain. A false pass sends room talk off the Mac.
//
// What these tests pin, on top of tests/listenL3.test.ts (round 1, unchanged):
//   A. The blocker (review of 8e8b9cf). In the window, ears.ts reads the line with `afterHim = inAnswer || ...`, and
//      the gate ORs lessonLine with answerLine whenever `answer` is set. So once the two no-name replies are used up,
//      the window lets a lessonLine question through anyway, and a window line is never counted.
//        (a) Chain used up: a window line passes ONLY through answerLine. The contract: the mic sends
//            `answerOnly: true` in the ctx, ctxFromIpc keeps it (as `true` only), and checkWake skips lessonLine when
//            it is set (commands, stop and "Milo" are unchanged).
//        (b) Chain not used up: a window line that passes by lessonLine (a step question) counts toward the chain
//            like any no-name reply. Only answerLine passes are free.
//        (c) Chain unused: a normal question in the window behaves exactly as today (guard).
//   B. The answer rule (src/main/answerLine.ts), each with lines that must drop and lines that must keep:
//        1. A letter / option / ordinal counts only when the check question or the problem prints 2+ lettered
//           options ("A. granite B. basalt", "A) Cash B) ...").
//        2. A number counts only when the lesson's answer has a number, and the heard number is within 10x of ANY
//           number in the answer (wrong-but-right-size answers keep; "it's 5" for $2,850 drops). Percents, cents
//           and the said-like-a-price form ("one seventy one" = 1.71, "twenty eight fifty" = 2,850) are read the way
//           a student means them.
//        3. A word or phrase must match the ANSWER. Words only in his question (or a phrase only in the problem) no
//           longer count; the one exception is a choice the question offers ("mafic or felsic?").
//        4. A term printed in capitals in the problem ("SAM") counts only when heard in capitals too, or when it is
//           in the answer: "Sam", "Price", "Rich" said as names drop.
//   C. Nits: the arm does not outlive an on-screen-only check line (in class, Home base quiet), and a lone "turn"
//      (his own "Your turn" coming back) is dropped.
//   D. Real answers that pass on 8e8b9cf must still pass (a regression table over the 56 open spring parts, plus the
//      lettered and "X or Y" shapes).
// Real Ears, fake sound, a fake clock, the real on-Mac gate behind it with a fake whisper.
import fs from "node:fs";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = { open: vi.fn(async () => true), audio: vi.fn(), close: vi.fn(), force: vi.fn() };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = { milo: { fluxOpen: cloud.open, fluxAudio: cloud.audio, fluxClose: cloud.close, fluxForce: cloud.force } };
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

import { Ears } from "../src/renderer/ears";
import * as gateMod from "../src/main/wakeGate";
import { checkWake, type CommandCtx } from "../src/main/wakeGate";
import type { LocalEars } from "../src/main/whisper";
import { isNumeric, springProblems, type SpringProblem } from "../evals/materials/spring/problems";

type AnswerAsk = { question: string; answer: string };
type Ctx = CommandCtx & { answer?: AnswerAsk; answerOnly?: boolean };
const ctxFromIpc = (gateMod as unknown as { ctxFromIpc?: (raw: unknown) => Ctx | null }).ctxFromIpc;

// ---- lessons: the open spring parts, exactly as round 1 builds them (App.tsx hands the gate its check question,
// the lesson's answer, and `about` = the topic and the problem's printed text) ----------------------------------
type Lesson = { name: string; about: string; ask: AnswerAsk };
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
// a few lessons with shapes the spring set does not print (lettered options, a choice in the question, caps terms)
const ROCKS: Lesson = { name: "geology lettered", about: "Igneous rocks. 7. Which of these rocks is mafic? A. granite B. basalt C. rhyolite D. pumice", ask: { question: "So which one is mafic?", answer: "B. Basalt is mafic: dark, rich in iron and magnesium." } };
const LIAB: Lesson = { name: "acct lettered", about: "Classifying accounts. 3. Which of these is a liability? A) Cash B) Unearned Revenue C) Equipment D) Supplies", ask: { question: "So which one is the liability?", answer: "B) Unearned Revenue: the company owes the work." } };
/** The options are printed in his question only (the problem is a plain sentence). */
const QOPTS: Lesson = { name: "geology options in the question", about: "Igneous rocks. 8. Basalt is dark and fine grained.", ask: { question: "Which is basalt: A. felsic, B. mafic, or C. intermediate?", answer: "Mafic" } };
const MAFIC: Lesson = { name: "geology mafic or felsic", about: "Igneous rocks. 9. Basalt is dark and fine grained.", ask: { question: "So is basalt mafic or felsic?", answer: "Mafic" } };
const DEBIT: Lesson = { name: "acct debit or credit", about: "Year-end adjusting entries. 14. On September 1 the company paid $7,200 for a 12-month insurance policy and debited Prepaid Insurance.", ask: { question: "So is the adjustment a debit or a credit to Prepaid Insurance?", answer: "A credit, for $2,400." } };
const STATS: Lesson = { name: "stats normal", about: "Normal distributions. 12. Exam scores are normally distributed with mean 70 and standard deviation 10. Find P(X < 75).", ask: { question: "So what do you get for P(X < 75)?", answer: "P(X < 75) is about 0.69" } };
/** Percent in the line, a decimal in the answer, and the other way round. */
const RATE_DEC: Lesson = { name: "mark retailer margin (decimal)", about: lesson("mark-channel-breakeven", "a").about, ask: { question: "What margin does the retailer take, as a decimal?", answer: "0.35" } };
const RATE_PCT: Lesson = { name: "mark retailer margin (percent)", about: lesson("mark-channel-breakeven", "a").about, ask: { question: "What margin does the retailer take?", answer: "35%" } };
/** SAM IS the answer here (the same problem, a different check question). */
const SAM_ANSWER: Lesson = { name: "entr which market", about: lesson("entr-market-size", "b").about, ask: { question: "So which of the three markets is that?", answer: "SAM, the serviceable available market." } };
/** Caps terms that are also everyday names: PRICE (an Excel function), RICH (a store's name). */
const PRICE_FN: Lesson = { name: "insc PRICE", about: "Bond formulas. 6. Cell B2 holds the settlement date and B3 the maturity date. Use PRICE to find the clean price per $100 of face value.", ask: { question: "So what does the formula return for this bond?", answer: "$97.35" } };
const RICH: Lesson = { name: "acct RICH Threads", about: "Markup. 5. RICH Threads buys a jacket for $60 and sells it for $84.", ask: { question: "What is the markup on cost?", answer: "40%" } };
/** His check question as the lesson may write it: starting with "Your turn". */
const TURNQ: Lesson = { name: "acct your-turn question", about: lesson("acct-adjusting", "b").about, ask: { question: "Your turn: what is depreciation expense on the press for the year?", answer: "$4,500" } };

// ---- the whole on-Mac gate: checkWake with a fake whisper, the ctx rebuilt the way main.ts does it ------------------
const tmp = mkdtempSync(path.join(os.tmpdir(), "milo-l3b-"));
const viaIpc = (ctx: Ctx | null): Ctx | null => (ctx && typeof ctxFromIpc === "function" ? ctxFromIpc(ctx) : ctx);
const gate = (text: string, ctx: Ctx | null) => checkWake(Buffer.alloc(44 + 32000), { local: { ready: () => true, prepare: () => {}, run: async () => text }, tmpDir: tmp }, viaIpc(ctx));
const inWindow = (l: Lesson, extra: Partial<Ctx> = {}): Ctx => ({ lesson: true, waiting: false, barged: true, about: l.about, answer: l.ask, ...extra });
const isSaidR = (r: string) => r.startsWith("said:");
/** Run lines in a lesson's window; the ones whose result does not match `keep`. */
async function wrong(cases: [string, Lesson][], keep: boolean, extra: Partial<Ctx> = {}) {
  const out: string[] = [];
  for (const [said, l] of cases) {
    const r = await gate(said, inWindow(l, extra));
    if (isSaidR(r) !== keep) out.push(`"${said}" in ${l.name} -> ${r}`);
  }
  return out;
}
const each = (lines: string[], ls: Lesson[]): [string, Lesson][] => ls.flatMap((l) => lines.map((s) => [s, l] as [string, Lesson]));

// =====================================================================================================================
// A. The blocker: the window never gets around the 2-reply chain, and a window line read by lessonLine counts.
// =====================================================================================================================
describe("L3b (a), the gate: with answerOnly set, a window line passes only through answerLine, never lessonLine", () => {
  const L = lesson("acct-adjusting", "b");
  it("ctxFromIpc keeps answerOnly (as true only) and still drops it from anything else", () => {
    expect(typeof ctxFromIpc).toBe("function");
    expect(ctxFromIpc!({ lesson: true, waiting: false, barged: true, about: L.about, answer: L.ask, answerOnly: true })).toEqual({ lesson: true, waiting: false, single: false, barged: true, about: L.about, answer: L.ask, answerOnly: true }); // today: answerOnly is dropped
    for (const answerOnly of [false, "true", 1, null, {}]) expect(ctxFromIpc!({ lesson: true, waiting: false, barged: true, about: "x", answer: L.ask, answerOnly }), JSON.stringify(answerOnly)).not.toHaveProperty("answerOnly");
  });
  it("step questions and lesson-line controls that lessonLine passes today are dropped with answerOnly", async () => {
    const lines = ["why is it nine months", "where did 54,000 come from", "where did 6,000 come from", "how did you get that", "why that step", "is that the final answer", "explain that again"];
    const leaked: string[] = [];
    for (const said of lines) {
      expect(await gate(said, inWindow(L)), `(guard) "${said}" passes by lessonLine without answerOnly`).toBe(`said:${said}`);
      const r = await gate(said, inWindow(L, { answerOnly: true }));
      if (isSaidR(r)) leaked.push(`"${said}" -> ${r}`);
    }
    expect(leaked).toEqual([]); // today: every one passes (the gate ORs lessonLine in whenever `answer` is set)
  });
  it("answerOnly with no answer attached hands nothing on (it never falls back to lessonLine)", async () => {
    const r = await gate("why is it nine months", { lesson: true, waiting: false, barged: true, about: L.about, answerOnly: true });
    expect(r).not.toMatch(/^said:/); // today: said (answerOnly is ignored)
  });
  it("(guard) with answerOnly: a short answer still counts, and stop, the controls and 'Milo' are unchanged", async () => {
    for (const said of ["forty five hundred", "4,500", "I got 6,000."]) expect(await gate(said, inWindow(L, { answerOnly: true })), said).toBe(`said:${said}`);
    expect(await gate("stop", inWindow(L, { answerOnly: true }))).toBe("cmd:stop");
    expect(await gate("next part", inWindow(L, { answerOnly: true }))).toBe("cmd:next");
    expect(await gate("Milo, why is it nine months?", inWindow(L, { answerOnly: true }))).toBe("woke");
  });
});

// ---- the real Ears with the real gate behind it, on a fake clock (as round 1) -----------------------------------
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
const whisper = { text: "" };
const fakeWhisper: LocalEars = { ready: () => true, prepare: () => {}, run: async () => whisper.text };
beforeEach(() => {
  for (const f of Object.values(cloud)) f.mockClear();
  vi.restoreAllMocks();
  clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
function mic(l: Lesson) {
  const e = new Ears();
  e.setSmart(true);
  e.mode = "always";
  const got = { lines: [] as string[], cmds: [] as string[], utts: 0, asked: [] as (Ctx | null)[] };
  e.onUtterance = () => void got.utts++;
  e.onLessonLine = (t) => void got.lines.push(t);
  e.onLocalCommand = (c) => void got.cmds.push(c);
  e.commands = () => ({ lesson: true, waiting: false });
  e.lessonAbout = () => l.about;
  (e as unknown as { userLevel: number }).userLevel = 0.14;
  e.wakeCheck = (w, ctx) => {
    // (what main.ts's "milo:wake-check" handler does: rebuild the ctx with ctxFromIpc, then the gate)
    const c = viaIpc(ctx as Ctx);
    got.asked.push(c);
    return checkWake(Buffer.from(w), { local: fakeWhisper, tmpDir: tmp }, c);
  };
  return { e, got };
}
const asks = (e: Ears, l: Lesson) => {
  const fn = (e as unknown as { answerAsked?: (a: AnswerAsk | null) => void }).answerAsked;
  expect(typeof fn).toBe("function");
  fn!.call(e, l.ask);
};
const hisLine = (e: Ears, talk = 0.9) => {
  e.mute(true);
  e.started();
  feed(e, secs(talk), quiet);
  e.mute(false);
};
/** The student says a short line: ~0.5 s of voice, then quiet until the mic ends it (~3 s in all). */
const student = async (e: Ears, text: string) => {
  whisper.text = text;
  feed(e, 8, voice);
  feed(e, 40, quiet);
  await flush();
};
const answerCtxs = (got: { asked: (Ctx | null)[] }) => got.asked.filter((c) => c?.answer);

describe("L3b (a), real Ears: the reviewer's case, chain used up, then 'why is it nine months' in the window", () => {
  const L = lesson("acct-adjusting", "b");
  /** Two no-name step questions (the chain is now 2), then he asks "Your turn. What do you get?". */
  const chainUsedThenAsk = async () => {
    const m = mic(L);
    hisLine(m.e); // a step line
    feed(m.e, secs(1), quiet);
    await student(m.e, "where did 54,000 come from");
    feed(m.e, secs(0.5), quiet);
    await student(m.e, "where did 6,000 come from");
    expect(m.got.lines, "(setup) both step questions passed with no name").toEqual(["where did 54,000 come from", "where did 6,000 come from"]);
    asks(m.e, L);
    hisLine(m.e); // "Your turn. What do you get?"
    return m;
  };
  for (const at of [0.2, 1, 2.5, 4.3, 4.8])
    it(`"why is it nine months" begun ${at} s after the check line ends is dropped (read only as an answer)`, async () => {
      const { e, got } = await chainUsedThenAsk();
      feed(e, secs(at), quiet);
      await student(e, "why is it nine months");
      expect(got.lines).toEqual(["where did 54,000 come from", "where did 6,000 come from"]); // today: the third line passes
      expect(got.utts).toBe(0);
      expect(cloud.audio).not.toHaveBeenCalled();
      // when it is read at all, it is read as an answer only
      for (const c of answerCtxs(got)) expect(c, "a window line read with the chain used up carries answerOnly").toMatchObject({ answerOnly: true });
    });
  it("the mic marks the window read answerOnly when (and only when) the chain is used up; a real answer still counts", async () => {
    const { e, got } = await chainUsedThenAsk();
    feed(e, secs(1), quiet);
    await student(e, "forty five hundred");
    expect(got.lines.at(-1)).toBe("forty five hundred");
    expect(answerCtxs(got).at(-1)).toMatchObject({ answer: L.ask, answerOnly: true }); // today: no answerOnly
  });
});

describe("L3b (b), real Ears: chain not used up, a window line that passes by lessonLine counts toward the chain", () => {
  const L = lesson("acct-adjusting", "b");
  it("chain at 1: a step question in the window passes and uses the second reply, so the next no-name question needs 'Milo'", async () => {
    const { e, got } = mic(L);
    hisLine(e); // a step line
    feed(e, secs(1), quiet);
    await student(e, "where did 54,000 come from"); // chain 1
    asks(e, L);
    hisLine(e); // "Your turn. What do you get?"
    feed(e, secs(1), quiet);
    await student(e, "why is it nine months"); // in the window, passed by lessonLine (chain 1 < 2): counts, chain 2
    expect(got.lines).toEqual(["where did 54,000 come from", "why is it nine months"]);
    hisLine(e); // he answers it (a step line)
    feed(e, secs(1), quiet);
    await student(e, "where did 6,000 come from");
    expect(got.lines, "the window line used the second no-name reply").toEqual(["where did 54,000 come from", "why is it nine months"]); // today: passes (window lines are never counted)
  });
  it("chain at 0: a question in the window counts as the first reply (two more no-name questions are one too many)", async () => {
    const { e, got } = mic(L);
    asks(e, L);
    hisLine(e); // "Your turn. What do you get?"
    feed(e, secs(1), quiet);
    await student(e, "where did 54,000 come from"); // window line by lessonLine: chain 1
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "where did 6,000 come from"); // chain 2
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "why is it nine months"); // chain used up: dropped
    expect(got.lines).toEqual(["where did 54,000 come from", "where did 6,000 come from"]); // today: all three pass
  });
  it("(guard) an answerLine pass in the window is free: chain at 1, an answer, then one more no-name question still passes", async () => {
    const { e, got } = mic(L);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "where did 54,000 come from"); // chain 1
    asks(e, L);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "forty five hundred"); // an answer: free
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "where did 6,000 come from"); // chain 2
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "why is it nine months"); // used up
    expect(got.lines).toEqual(["where did 54,000 come from", "forty five hundred", "where did 6,000 come from"]);
  });
});

describe("L3b (c), real Ears: chain unused, a normal question in the window behaves exactly as today (guard)", () => {
  it("'where did 54,000 come from' 1 s after the check line passes, as a reply (not over him), with no answerOnly", async () => {
    const L = lesson("acct-adjusting", "b");
    const { e, got } = mic(L);
    const heard: { over: boolean; sinceHim: number; hisVoice?: boolean }[] = [];
    e.onLessonLine = (t, h) => {
      got.lines.push(t);
      heard.push(h as { over: boolean; sinceHim: number; hisVoice?: boolean });
    };
    asks(e, L);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "where did 54,000 come from");
    expect(got.lines).toEqual(["where did 54,000 come from"]);
    expect(heard[0]).toMatchObject({ over: false, hisVoice: false });
    expect(heard[0].sinceHim).toBeGreaterThan(900);
    expect(heard[0].sinceHim).toBeLessThan(1400);
    expect(got.asked.at(-1)?.answerOnly).toBeFalsy();
    expect(got.utts).toBe(0);
    expect(cloud.audio).not.toHaveBeenCalled();
  });
});

// =====================================================================================================================
// B. The answer rule, tightened. Each: lines that must drop (today they pass) and lines that must keep.
// =====================================================================================================================
const WRITTEN = [lesson("engl-thesis", "a"), lesson("mark-positioning", "b"), lesson("insc-sql", "c"), lesson("insc-excel", "a"), lesson("acct-adjusting", "d")];
describe("L3b 1, letters and ordinals count only when 2+ lettered options are printed", () => {
  it("dropped in spring problems that print no lettered options (column letters in a sentence are not options)", async () => {
    const lines = ["B", "B.", "It's B.", "I think it's C.", "I got C.", "option B", "Option C.", "letter D", "the first one", "the second one", "the last one"];
    expect(await wrong(each(lines, WRITTEN), false)).toEqual([]); // today: every one passes
  });
  it("kept where the problem prints 'A. ... B. ...' or 'A) ... B) ...', or his question prints the options", async () => {
    const lines = ["B", "B.", "It's B.", "C", "option B", "Option C.", "the second one", "the first one", "the last one"];
    expect(await wrong(each(lines, [ROCKS, LIAB, QOPTS]), true)).toEqual([]);
  });
});

describe("L3b 2, numbers count only near the lesson's own answer (within 10x of any number in it)", () => {
  it("dropped: a number nowhere near the answer ($2,850), and any number when the answer has none", async () => {
    const far: [string, Lesson][] = [
      ...each(["it's 5", "It's 5.", "I got 12", "I got 12.", "seven", "Seven.", "twelve", "nine", "It's 54,000."], [lesson("acct-adjusting", "d")]),
      ...each(["it's 5", "I got 12", "seven", "2,850", "forty five", "It's 400.", "1,500"], [lesson("engl-thesis", "a"), lesson("mark-positioning", "b"), lesson("insc-sql", "c"), MAFIC]),
      ...each(["it's 5", "I got 12.", "seven"], [lesson("insc-bits", "a"), lesson("mark-channel-breakeven", "c")]),
    ];
    expect(await wrong(far, false)).toEqual([]); // today: every one passes
  });
  it("kept: right answers, wrong answers of the right size, and the answer's other numbers", async () => {
    const near: [string, Lesson][] = [
      ["2,700", lesson("acct-adjusting", "d")],
      ["It's 3,000.", lesson("acct-adjusting", "d")],
      ["I got 2,375.", lesson("acct-adjusting", "d")],
      ["I think it's 4,750.", lesson("acct-adjusting", "d")],
      ["950", lesson("acct-adjusting", "d")],
      ["8%", lesson("insc-excel", "c")],
      ["eight percent", lesson("insc-excel", "c")],
      ["$1,800", lesson("entr-coffee-cart", "e")],
      ["1,800 dollars", lesson("entr-coffee-cart", "e")],
      ["$397", lesson("entr-coffee-cart", "e")],
      ["212,000", lesson("engl-rhetorical", "b")],
      ["nineteen years", lesson("engl-rhetorical", "b")],
      ["69 percent", STATS],
      ["Negative 3,350.", lesson("acct-adjusting", "e")],
    ];
    expect(await wrong(near, true)).toEqual([]);
  });
  it("kept: percents against decimals and back, cents, and numbers said like a price", async () => {
    const parsed: [string, Lesson][] = [
      // a percent heard, a decimal in the answer, and the other way round
      ["35 percent", RATE_DEC], ["35%", RATE_DEC], ["thirty five percent", RATE_DEC],
      ["0.35", RATE_PCT], ["point three five", RATE_PCT], ["35 percent", RATE_PCT],
      // cents: $0.5603 a can
      ["56 cents", lesson("mark-channel-breakeven", "b")],
      // said like a price: "one seventy one" = 1.71, "sixteen fifty" = 16.50, "twenty four eighteen" = 24.18
      ["one seventy one", lesson("mark-channel-breakeven", "a")],
      ["sixteen fifty", lesson("entr-unit-economics", "a")],
      ["twenty four eighteen", lesson("mark-clv", "a")],
      // ...and like a count: "twenty eight fifty" = 2,850, "eighty five ten" = 8,510, "three seventy" = 370
      ["twenty eight fifty", lesson("acct-adjusting", "d")],
      ["eighty five ten", lesson("acct-inventory", "d")],
      ["three seventy", lesson("insc-excel", "d")],
      // scale words and a minus
      ["130.2 million", lesson("entr-market-size", "a")],
      ["11.7 million", lesson("entr-market-size", "b")],
      ["minus sixty five fifty", lesson("acct-adjusting", "e")],
      ["sixteen point six seven months", lesson("mark-clv", "d")],
    ];
    expect(await wrong(parsed, true)).toEqual([]);
  });
});

describe("L3b 3, a word or phrase counts only from the answer (or a choice his question offers)", () => {
  it("dropped: everyday words that are only in his question, and a phrase that is only in the problem", async () => {
    const cases: [string, Lesson][] = [
      ["December", lesson("acct-adjusting", "a")],
      ["It's December.", lesson("acct-adjusting", "a")],
      ["December", lesson("acct-adjusting", "c")],
      ["better", lesson("engl-source", "b")],
      ["Better.", lesson("engl-source", "b")],
      ["classmate", lesson("insc-sql", "c")],
      ["Explain.", lesson("entr-coffee-cart", "e")],
      ["Price.", lesson("mark-channel-breakeven", "a")],
      ["salvage value", lesson("acct-adjusting", "a")],
    ];
    for (const [said, l] of cases) expect(isSaidR(await gate(said, { lesson: true, waiting: false, barged: true, about: l.about })), `(guard) "${said}" needs the window today`).toBe(false);
    expect(await wrong(cases, false)).toEqual([]); // today: every one passes (his question's words, or a 2-word phrase from the problem)
  });
  it("kept: either choice his question offers ('mafic or felsic?', 'a debit or a credit?'), right or wrong", async () => {
    const cases: [string, Lesson][] = [
      ["felsic", MAFIC], ["Felsic.", MAFIC], ["It's felsic.", MAFIC], ["mafic", MAFIC], ["Mafic.", MAFIC],
      ["debit", DEBIT], ["Debit.", DEBIT], ["credit", DEBIT], ["Credit.", DEBIT],
    ];
    expect(await wrong(cases, true)).toEqual([]);
  });
});

describe("L3b 4, a capitals term from the problem counts only heard in capitals, or when it is in the answer", () => {
  const ENTR = ["a", "b", "c", "d"].map((x) => lesson("entr-market-size", x));
  it("dropped: 'Sam' in the TAM / SAM / SOM lessons where SAM is only a problem (or question) term", async () => {
    expect(await wrong(each(["Sam", "Sam!", "it's Sam", "It's Sam.", "Sam."], ENTR), false)).toEqual([]); // today: every one passes
  });
  it("dropped: 'Price' and 'Rich' said as names, where PRICE and RICH are printed in capitals", async () => {
    const cases: [string, Lesson][] = [...each(["Price", "Price.", "It's Price."], [PRICE_FN]), ...each(["Rich", "Rich!", "it's Rich", "Rich."], [RICH])];
    expect(await wrong(cases, false)).toEqual([]); // today: every one passes
  });
  it("kept: 'SAM' when SAM is the answer, and a term heard in capitals ('SAM', 'PRICE', 'SUMIFS', 'NSF')", async () => {
    const cases: [string, Lesson][] = [
      ["SAM", SAM_ANSWER], ["It's SAM.", SAM_ANSWER], ["SAM.", SAM_ANSWER],
      ["SAM", lesson("entr-market-size", "b")],
      ["PRICE", PRICE_FN],
      ["SUMIFS", lesson("insc-excel", "a")],
      ["CustomerID", lesson("insc-sql", "a")],
      ["The NSF check.", lesson("acct-bankrec", "c")],
    ];
    expect(await wrong(cases, true)).toEqual([]);
  });
});

// =====================================================================================================================
// C. Nits.
// =====================================================================================================================
describe("L3b nit: the arm does not outlive a check line shown on screen only", () => {
  it("asked on screen only (no voice line), then 1.5 s later a different spoken line: a short answer after it opens nothing", async () => {
    // Either fix is fine: Ears ties the arm to the line it was asked for (a later line never picks it up), or App.tsx
    // say() cancels the arm (answerAsked(null)) on its quiet / on-screen-only path. The case runs through real Ears;
    // if Ears alone still opens the window, App's quiet path must be the one that cancels it.
    const { e, got } = mic(STATS);
    asks(e, STATS); // App.tsx finish(): answerAsked, then say("Your turn...") takes the quiet path: no mute at all
    feed(e, secs(1.5), quiet);
    hisLine(e); // a different line of his, spoken
    feed(e, secs(1), quiet);
    await student(e, "point six nine");
    const earsSafe = got.lines.length === 0 && answerCtxs(got).length === 0;
    const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "App.tsx"), "utf8");
    const sayAt = app.indexOf("const say = useCallback(");
    const quietAt = app.indexOf("homeQuietUntil.current) {", sayAt);
    const quietEnd = app.indexOf("return;", quietAt);
    const quietBranch = sayAt > 0 && quietAt > sayAt && quietEnd > quietAt ? app.slice(quietAt, quietEnd) : "";
    expect(quietBranch, "(guard) found say()'s quiet / on-screen-only branch in App.tsx").toContain("say_quiet");
    const appCancels = /answerAsked\(\s*null\s*\)/.test(quietBranch);
    expect({ earsSafe, appCancels }, "real Ears opened a window for a line that was not the check line, and App's quiet path does not cancel the arm").not.toEqual({ earsSafe: false, appCancels: false }); // today: both false
  });
  it("(guard) the check line itself, spoken right after answerAsked, still opens the window", async () => {
    const { e, got } = mic(STATS);
    asks(e, STATS);
    hisLine(e);
    feed(e, secs(1), quiet);
    await student(e, "point six nine");
    expect(got.lines).toEqual(["point six nine"]);
  });
});

describe("L3b nit: a lone 'turn' right after the check line (his own 'Your turn' coming back) is dropped", () => {
  it("the gate drops 'turn' in the window, even when his check question starts with 'Your turn'", async () => {
    const lines = ["turn", "Turn.", "turn?", "Turn!", "um, turn", "your turn"];
    expect(await wrong(each(lines, [TURNQ, STATS, lesson("acct-adjusting", "d")]), false)).toEqual([]); // today: "turn" passes in TURNQ
  });
  it("real Ears: 'Turn.' heard 0.3 s after 'Your turn. What do you get?' does not reach the lesson", async () => {
    const { e, got } = mic(TURNQ);
    asks(e, TURNQ);
    hisLine(e);
    feed(e, secs(0.3), quiet);
    await student(e, "Turn.");
    expect(got.lines).toEqual([]); // today: ["Turn."]
  });
});

// =====================================================================================================================
// D. Real answers that pass on 8e8b9cf and must still pass.
// =====================================================================================================================
/** [lesson, what whisper writes]. Spring parts are "id label"; the rest name a lesson above. */
const REAL: [string, string][] = [
  // Accounting: numbers, right and wrong-but-right-size, dollars, word numbers, a negative
  ["acct-adjusting a", "2,400"], ["acct-adjusting a", "$2,400"], ["acct-adjusting a", "twenty four hundred"], ["acct-adjusting a", "I got 7,200."], ["acct-adjusting a", "It's 2,200."],
  ["acct-adjusting b", "4,500"], ["acct-adjusting b", "Forty five hundred dollars."], ["acct-adjusting b", "I got 6,000."], ["acct-adjusting b", "It's 5,250."],
  ["acct-adjusting c", "3,200"], ["acct-adjusting c", "thirty two hundred"], ["acct-adjusting c", "I got 1,600."],
  ["acct-adjusting d", "$2,850"], ["acct-adjusting d", "twenty eight fifty"], ["acct-adjusting d", "I think it's 2,850."], ["acct-adjusting d", "2,700"], ["acct-adjusting d", "It's $4,750."],
  ["acct-adjusting e", "Negative 6,550."], ["acct-adjusting e", "minus 6,550"], ["acct-adjusting e", "minus sixty five fifty"], ["acct-adjusting e", "Negative 3,350."],
  ["acct-inventory a", "9,490"], ["acct-inventory b", "It's $10,160."], ["acct-inventory c", "3,808"], ["acct-inventory c", "I got 3,920."], ["acct-inventory d", "eighty five ten"], ["acct-inventory e", "670 dollars"], ["acct-inventory e", "$670"],
  ["acct-bankrec a", "17,655"], ["acct-bankrec a", "I got 17,601."], ["acct-bankrec b", "791"], ["acct-bankrec b", "$737"],
  ["acct-bankrec c", "The NSF check."], ["acct-bankrec c", "the service charge"], ["acct-bankrec c", "the collected note"],
  // Marketing: cents, percents, said-like-a-price, months
  ["mark-channel-breakeven a", "$1.71"], ["mark-channel-breakeven a", "one seventy one"], ["mark-channel-breakeven a", "1.94"],
  ["mark-channel-breakeven b", "Point five six."], ["mark-channel-breakeven b", "0.56"], ["mark-channel-breakeven b", "56 cents"],
  ["mark-channel-breakeven c", "331,977 cans"], ["mark-channel-breakeven c", "I got 331,978."], ["mark-channel-breakeven d", "421,218"],
  ["mark-clv a", "$24.18"], ["mark-clv a", "twenty four eighteen"], ["mark-clv b", "Um, 324.70."], ["mark-clv b", "$324.70"], ["mark-clv c", "229.70"], ["mark-clv d", "16.67 months"], ["mark-clv d", "sixteen point six seven months"], ["mark-clv d", "17 months"],
  ["mark-positioning a", "Demographic and geographic."], ["mark-positioning a", "geographic"], ["mark-positioning a", "behavioral"], ["mark-positioning b", "speed"], ["mark-positioning c", "suburban parents"],
  // Business Information Systems: caps terms from the answer, word numbers, percents
  ["insc-excel a", "SUMIFS"], ["insc-excel a", "It's SUMIFS."], ["insc-excel b", "COUNTIF"], ["insc-excel c", "8%"],
  ["insc-excel d", "three seventy"], ["insc-excel d", "$370"], ["insc-excel d", "I got 592."], ["insc-excel e", "Eight hundred dollars."], ["insc-excel e", "$500"],
  ["insc-sql a", "CustomerID"], ["insc-sql a", "the foreign key"], ["insc-sql a", "the primary key"], ["insc-sql a", "OrderID"], ["insc-sql c", "An update anomaly."], ["insc-sql c", "normalization"],
  ["insc-bits a", "182"], ["insc-bits a", "one eighty two"], ["insc-bits b", "Forty seven."], ["insc-bits b", "47"], ["insc-bits c", "Ten minutes."], ["insc-bits c", "10 minutes"], ["insc-bits d", "62"], ["insc-bits d", "64"], ["insc-bits d", "sixty two"],
  // English Comp 2: written terms from the answer
  ["engl-rhetorical a", "late night service"], ["engl-rhetorical b", "nineteen years"], ["engl-rhetorical b", "212,000"],
  ["engl-rhetorical c", "false dilemma"], ["engl-rhetorical c", "A false dilemma."], ["engl-rhetorical c", "sweeping generalization"],
  ["engl-source a", "It's biased."], ["engl-source b", "A peer reviewed study."], ["engl-thesis a", "It's vague."], ["engl-thesis a", "vague"],
  // Entrepreneurship: scale words, counts with units, ratios, a yes/no
  ["entr-market-size a", "130.2 million"], ["entr-market-size a", "$130,200,000"], ["entr-market-size b", "11,718,000"], ["entr-market-size b", "11.7 million"], ["entr-market-size c", "1,674 customers"], ["entr-market-size c", "1,674"], ["entr-market-size d", "703,080"],
  ["entr-unit-economics a", "sixteen fifty"], ["entr-unit-economics a", "$16.50"], ["entr-unit-economics b", "3.88 months"], ["entr-unit-economics b", "four months"], ["entr-unit-economics c", "206.25"], ["entr-unit-economics d", "3.22"], ["entr-unit-economics d", "three point two two"],
  ["entr-coffee-cart a", "1,165 cups"], ["entr-coffee-cart a", "1,164"], ["entr-coffee-cart b", "45 cups"], ["entr-coffee-cart b", "forty five"], ["entr-coffee-cart c", "$1,151.80"], ["entr-coffee-cart d", "$397"], ["entr-coffee-cart e", "No."], ["entr-coffee-cart e", "$1,800"],
  // percents and decimals across the two forms
  ["RATE_DEC", "35 percent"], ["RATE_PCT", "point three five"], ["STATS", "point six nine"], ["STATS", "69 percent"], ["STATS", "I got 0.69."],
  // "X or Y" picks
  ["MAFIC", "felsic"], ["MAFIC", "It's mafic."], ["DEBIT", "credit"], ["DEBIT", "debit"],
  // lettered options where they are printed
  ["ROCKS", "B"], ["ROCKS", "Option B."], ["ROCKS", "the second one"], ["ROCKS", "It's C."], ["ROCKS", "basalt"], ["LIAB", "B"], ["LIAB", "option B"], ["LIAB", "unearned revenue"], ["QOPTS", "B"],
];
const NAMED: Record<string, Lesson> = { RATE_DEC, RATE_PCT, STATS, MAFIC, DEBIT, ROCKS, LIAB, QOPTS };
const realLesson = (k: string) => NAMED[k] ?? lesson(k.split(" ")[0], k.split(" ")[1]);

describe("L3b regression: real answers that pass on 8e8b9cf still pass (and still need the window)", () => {
  it(`${REAL.length} real answers over the open spring parts, and the lettered / 'X or Y' shapes, all pass in the window`, async () => {
    expect(REAL.length).toBeGreaterThanOrEqual(60);
    const parts = new Set(REAL.map(([k]) => k).filter((k) => !NAMED[k]));
    expect(parts.size).toBeGreaterThanOrEqual(40); // most of the 56 open parts
    for (const k of parts) expect(springProblems.find((p) => p.id === k.split(" ")[0])?.held, k).not.toBe(true);
    expect(await wrong(REAL.map(([k, s]) => [s, realLesson(k)] as [string, Lesson]), true)).toEqual([]);
  });
  it("and every one of them is still dropped with no window (today's rule outside the 5 s)", async () => {
    const leaked: string[] = [];
    for (const [k, said] of REAL) {
      const l = realLesson(k);
      const r = await gate(said, { lesson: true, waiting: false, barged: true, about: l.about });
      if (isSaidR(r)) leaked.push(`"${said}" in ${l.name}`);
    }
    expect(leaked).toEqual([]);
  });
  it("with the chain used up (answerOnly), the same real answers still pass", async () => {
    expect(await wrong(REAL.map(([k, s]) => [s, realLesson(k)] as [string, Lesson]), true, { answerOnly: true })).toEqual([]);
  });
});
