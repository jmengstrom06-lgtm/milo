// The fake student, grown (Dec 8 overnight): stop-and-explain.
// It talks to Milo the way a student does during a lesson: asks why in the middle of his sentence, says stop,
// keep going, explain it again, do it for me, asks for the same problem again, jumps around, mumbles, gets
// misheard, talks while the AI is slow, down or plain wrong, and answers "Ready for part B?" every way people do.
// Thousands of seeded conversations, $0, no network: the AI router here is a made-up one that can be right,
// silent or wrong on purpose.
//
// It plays against the same pure pieces the app uses: the lesson decider (src/main/lessonDecider.ts), the lesson
// keeper, navMove, the on-Mac command parser (wakeGate.localCommand) and the card's rules (listenFlow). The last
// test holds App.tsx to the wiring played here.
//
// RULES, checked after every single move:
//   R1 never silent: he answers every line that was for him (a "stop" is answered by stopping)
//   R2 a question is never a move (the part he is on does not change, nothing restarts)
//   R3 a move is never a question (it moves, or he says why it can't; it is never "answered")
//   R4 the lesson is never lost or restarted by anything said about it
//   R5 lines already in the lesson never move
//   R6 "stop" stops him, he stays stopped, and "keep going" picks up the line he was on
//   R7 privacy: a line with no "Milo" outside a window he opened never reaches the AI; do mode (a new picture
//      of the screen) never starts from a line that is not surely the student's
//   R8 no wait card and no chat log for something about the lesson
// The scorecard line at the end: FAKE STUDENT SCORE: N of M scenario families pass.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LessonKeeper, type ProblemKey } from "../src/main/lessonKeeper";
import { commandCtx, commandNav, navMove, type LessonPlan, type Nav, type PStep } from "../src/main/lessonParts";
import { afterQuestion, BARGE_HINT, decideLesson, decideOnMac, DO_NEEDS_NAME, MISSED, resumeSpot, type LessonDo, type RouteSeen } from "../src/main/lessonDecider";
import { localCommand } from "../src/main/wakeGate";
import { cardStep, knownHarmless } from "../src/renderer/listenFlow";

const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const BOX = { x: 0, y: 0, width: 100, height: 20 };
const TEXT38 = "38. Franchise Profits. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. What is the point estimate b. Determine the margin of error c. How large a sample";
const KEY: ProblemKey = { problem: "38", text: TEXT38 };

type Truth = "question" | "move" | "stop" | "resume" | "explain" | "doit" | "same" | "other" | "unrelated" | "noise";
type Channel = "name" | "typed" | "window" | "bare"; // bare = no "Milo", no window: heard on this Mac only
type AI = "good" | "down" | "wrong";

function lesson(labels: string[], taught: string[], tag: string): { plan: LessonPlan; steps: PStep[] } {
  const steps: PStep[] = [];
  const parts = labels.map((label) => {
    const idx: number[] = [];
    if (taught.includes(label)) for (let k = 0; k < 3; k++) (idx.push(steps.length), steps.push({ say: `${tag} part ${label} line ${k}`, write: `${label}${k}`, part: label.toLowerCase() }));
    return { label, box: BOX, steps: idx, answer: "" };
  });
  return { plan: { parts, order: parts.flatMap((p) => p.steps), problem: "38", total: labels.length, note: "", why: "ok" }, steps };
}

/** The made-up AI router. good = what a careful reader would pick. down = no answer. wrong = a pick that breaks
 *  a rule if code believes it (a question called a move or a new look, "do it" called a move, and so on). */
function router(text: string, truth: Truth, ai: AI, r: () => number, labels: string[]): RouteSeen {
  if (ai === "down") return null;
  const part = (/part ([a-d])\b|to ([a-d])\b/i.exec(text)?.slice(1).find(Boolean) ?? "").toLowerCase();
  if (ai === "good") {
    if (truth === "question") return { kind: "lesson", lesson_action: "question" };
    if (truth === "move") return part ? { kind: "lesson", lesson_action: "part", part } : { kind: "lesson", lesson_action: /back|previous/.test(text) ? "back" : /repeat|again/.test(text) ? "repeat" : "next" };
    if (truth === "stop") return { kind: "lesson", lesson_action: "stop" };
    if (truth === "resume") return { kind: "lesson", lesson_action: "next" }; // (even a careful reader may call "keep going" next)
    if (truth === "explain") return { kind: "lesson", lesson_action: "explain_again" };
    if (truth === "doit") return { kind: "lesson", lesson_action: "do_it", ...(part ? { part } : {}) };
    if (truth === "same") return { kind: "lesson", lesson_action: "restart" };
    if (truth === "other") return { kind: "look", mode: "teach" };
    return { kind: "classes" };
  }
  const any = labels[Math.floor(r() * labels.length)].toLowerCase();
  const lies: RouteSeen[] =
    truth === "question"
      ? [{ kind: "lesson", lesson_action: "next" }, { kind: "lesson", lesson_action: "part", part: any }, { kind: "look", mode: "teach" }, { kind: "chat" }, { kind: "lesson", lesson_action: "restart" }, { kind: "lesson", lesson_action: "do_it" }, { kind: "kit" }, { kind: "lesson", lesson_action: "back" }, { kind: "screen_question" }, { kind: "lesson", lesson_action: "stop" }]
      : truth === "doit"
        ? [{ kind: "lesson", lesson_action: "part", part: part || any }, { kind: "lesson", lesson_action: "next" }, { kind: "look", mode: "do" }, { kind: "lesson", lesson_action: "question" }]
        : truth === "same"
          ? [{ kind: "look", mode: "teach" }, { kind: "chat" }, { kind: "lesson", lesson_action: "question" }]
          : [{ kind: "lesson", lesson_action: "question" }, { kind: "look", mode: "teach" }, { kind: "chat" }, { kind: "lesson", lesson_action: "restart" }];
  return lies[Math.floor(r() * lies.length)];
}

/** Milo's lesson door as App.tsx wires it (the last test holds App.tsx to this shape). */
class Milo {
  keeper = new LessonKeeper();
  L: { plan: LessonPlan; steps: PStep[] };
  cur = 0;
  speaking = -1; // the line he is saying (index into L.steps), -1 = not talking
  waiting: number | null = null; // he asked "Ready for part X?"
  resume: { part: number; fromStep?: number } | null = null;
  said: string[] = [];
  looks = 0; // pictures of the screen sent to the AI
  routerCalls = 0;
  chatLog = 0; // times the chat log popped up
  cards = 0; // times a card waited for an OK
  lessonId = 1; // changes only when the lesson is replaced by another one
  restarts = 0; // times he went back to the first part without being asked for it
  everTaught = new Set<string>();
  now = 1_000_000;
  constructor(private labels: string[], taught: string[]) {
    this.L = lesson(labels, taught, "look0");
    for (const p of this.L.plan.parts) if (p.steps.length) this.everTaught.add(p.label);
    this.start(0);
  }
  get state() {
    return { plan: this.L.plan, cur: this.cur, waiting: this.waiting !== null, canResume: !!this.resume };
  }
  private start(part: number, fromStep?: number) {
    const steps = this.L.plan.parts[part].steps;
    const at = fromStep !== undefined && steps.includes(fromStep) ? fromStep : steps[0];
    this.cur = part;
    this.waiting = null;
    this.resume = null;
    this.speaking = at;
    this.said.push(this.L.steps[at].say);
  }
  /** time passes: he gets further into the part, or finishes it and asks about the next one */
  tick(r: () => number) {
    if (this.speaking < 0) return;
    const steps = this.L.plan.parts[this.cur].steps;
    const k = steps.indexOf(this.speaking);
    const x = r();
    if (x < 0.45) return; // still on the same line
    if (x < 0.7 && k + 1 < steps.length) return void ((this.speaking = steps[k + 1]), this.said.push(this.L.steps[steps[k + 1]].say));
    // the part is done
    this.speaking = -1;
    const next = this.cur + 1;
    if (next < this.L.plan.parts.length && this.L.plan.parts[next].steps.length) {
      this.waiting = next;
      this.said.push(`Ready for part ${this.L.plan.parts[next].label}?`);
    } else this.said.push("Your turn. What do you get?");
  }
  /** "stop", and the pause before a question is answered: he stops and the place is kept */
  private pause() {
    const spot = resumeSpot(this.L.plan, { running: this.speaking >= 0, step: this.speaking, waiting: this.waiting });
    this.speaking = -1;
    this.waiting = null;
    if (spot) this.resume = spot;
  }
  private nav(nav: Nav) {
    this.keeper.save(KEY, this.L.plan, this.L.steps, this.now);
    const mv = navMove(this.L.plan, this.cur, nav);
    if (!("go" in mv)) return void this.said.push(mv.say);
    if (!this.L.plan.parts[mv.go].steps.length) this.keeper.fill(KEY, this.L.plan, this.L.steps, mv.go, this.now);
    if (!this.L.plan.parts[mv.go].steps.length) return void this.said.push("I haven't worked out that part yet. Tap Next and I will.");
    this.start(mv.go);
  }
  private act(d: LessonDo, truth: Truth) {
    switch (d.do) {
      case "stop":
        return this.pause();
      case "resume": {
        const s = this.resume!;
        return this.start(s.part, s.fromStep);
      }
      case "nav":
        return this.nav(d.nav);
      case "explain_again":
        this.speaking = -1;
        this.waiting = null;
        this.said.push("Okay, let me try it a different way.");
        return;
      case "question": {
        const waited = this.waiting;
        if (this.speaking >= 0) this.pause(); // (the place is kept: he does not talk over his own answer)
        this.said.push(`(answer about part ${this.L.plan.parts[this.cur].label})`);
        const tail = afterQuestion({ canResume: !!this.resume && waited === null, waiting: waited !== null, nextLabel: waited !== null ? this.L.plan.parts[waited].label : "" });
        if (waited !== null) (this.waiting = waited), (this.resume = null);
        if (tail) this.said.push(tail);
        return;
      }
      case "do_it": {
        // do mode: one new look at this same problem. What he taught stays kept.
        this.keeper.save(KEY, this.L.plan, this.L.steps, this.now);
        this.looks++;
        const at = d.part ? this.L.plan.parts.findIndex((p) => p.label === d.part) : this.cur;
        const fresh = lesson(this.labels, [this.L.plan.parts[at].label], `do${this.looks}`);
        this.L = fresh;
        this.start(at);
        return;
      }
      case "say":
        return void this.said.push(d.say);
      case "leave":
        if (truth === "other") {
          // another problem: a new lesson, as asked
          this.lessonId++;
          this.looks++;
          this.said.push("(a lesson on another problem)");
        } else if (truth === "unrelated") this.said.push("(an answer about something else)");
        else {
          // something about the lesson went down the usual road: in the app that is a new look or the chat log
          this.lessonId++;
          this.chatLog++;
          this.said.push("(the usual road)");
        }
        return;
    }
  }
  /** One line from the room. Returns what was decided (null = it was not for him). */
  hear(text: string, ch: Channel, truth: Truth, ai: AI, r: () => number, o: { goAhead?: boolean } = {}): LessonDo | null {
    this.now += 4000;
    const loud = this.speaking >= 0; // they talked over him: he stops on this Mac at once, whatever the words
    if (ch === "bare") {
      // no "Milo", no window: the words stay on this Mac. Only a control can do anything.
      const cmd = localCommand(text, commandCtx({ lesson: true, multi: this.L.plan.parts.length > 1, waiting: this.waiting !== null }));
      if (cmd === "cmd:stop") return this.act({ do: "stop" }, truth), { do: "stop" };
      const nav = cmd ? commandNav(cmd.slice(4)) : null;
      if (nav) return this.act({ do: "nav", nav }, truth), { do: "nav", nav };
      if (loud) (this.pause(), this.said.push(BARGE_HINT)); // (never just silence after he was talked over)
      return null;
    }
    if (loud) this.pause();
    const how = { trusted: ch !== "window" };
    let d = decideOnMac(text, this.state);
    let route: RouteSeen = null;
    if (!d) {
      this.routerCalls++;
      route = router(text, truth, ai, r, this.labels);
      d = decideLesson(text, this.state, route, how);
    }
    // the go-ahead window (after "Milo" said alone): the line shows on a card until the router has answered.
    // A card that then waits for a click or "Milo, go" is a wait card.
    if (o.goAhead && route) {
      const card = { text, started: 0, unfinished: false, needsOk: true };
      const step = cardStep(card, { now: 1500, stillTalking: false, route: route as never });
      if (step.do === "confirm" || step.do === "wait") this.cards++;
    }
    this.act(d, truth);
    return d;
  }
}

const L = (r: () => number, labels: string[]) => labels[Math.floor(r() * labels.length)];
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];
// questions in shapes the Mac itself can tell are questions (so code can hold the line when the AI is wrong)
const QUESTIONS = ["why do we divide?", "why do we divide in part {l}?", "wait, where did 1.96 come from", "what does part {L} want", "how did you get that number", "what's a point estimate", "is that the same formula", "where does the 142 go", "why is it n minus one", "what does margin of error mean?", "so why do we square it?", "does that mean the sample is big enough", "can you tell me what part {L} means?", "which number is n", "I don't get why we multiply", "explain why we divide", "and what is z here", "okay but why 1.96", "the 1.96, where is that from?", "should I round that", "do we always divide by n"];
// ...and in loose shapes only a reader can tell (the careful AI gets these; code alone can't)
const LOOSE_QUESTIONS = ["hold on, why is that 0.57", "the 81, that's the ones under fifty thousand", "I thought n was 142 though", "remind me what p hat is again"];
const STOPS = ["stop", "Stop.", "wait", "hold on", "stop talking", "okay stop", "pause", "hold on a second", "be quiet", "shh", "wait wait"];
const RESUMES = ["keep going", "Keep going.", "continue", "go on", "okay keep going", "go ahead"];
const EXPLAINS = ["I don't get it", "explain it differently", "I don't get it, explain it a different way", "can you say that simpler", "I'm lost", "that didn't make sense", "try another way"];
const DOITS = ["do it for me", "do part {L} for me", "just give me the answer", "solve it for me", "can you do part {l} for me", "just do it", "Do part {L} for me."];
const SAMES = ["teach me problem 38", "problem 38", "number 38 again", "#38"];
const MOVES = ["next", "Next.", "go back", "back", "repeat that", "next part", "move on", "previous", "say that again"];
const TOS = ["go back to {L}", "part {L}", "go to part {L}", "skip to part {L}", "back to {L}", "move to part {L}", "jump to {L}", "teach me part {L}", "what about part {L}"];
const LOOSE_MOVES = ["let's see the second one", "take me to the one after this", "can we look at {L} now"];
const READY = ["yes", "Yeah.", "ok", "ready", "go", "sure", "next", "let's go", "I'm ready", "yep"];
const OTHERS = ["teach me problem 39", "help me with the next problem", "do problem 40 for me"];
const UNRELATED = ["what's due tomorrow", "when is my stats exam"];
// what the on-Mac check makes of a very short clip: padding, the word twice, a near miss
const MISHEARD_MOVES = ["Next. Thank you.", "next next", "okay next", "Necks.", "go back thank you", "Thank you. Go back.", "Next up.", "uh next", "so go back", "next please"];
const MISHEARD_STOPS = ["Stop. Thank you.", "stop stop stop", "uh stop", "Stop. Stop.", "Okay. Stop.", "stop thanks", "Wait. Thank you.", "hold on hold on"];
const NOISE = ["thank you", "so anyway I told her", "the next day we went back", "stop by the store later", "wait for me after class", "that part was funny", "I'll go next week", "you"];
const fill = (t: string, l: string) => t.replace("{L}", l).replace("{l}", l.toLowerCase());

type Snap = { cur: number; lessonId: number; lines: string[]; L: unknown; said: number; looks: number; routerCalls: number; chatLog: number; cards: number; speaking: number; waiting: number | null; resume: Milo["resume"]; taught: Set<string> };
const snap = (m: Milo): Snap => ({ cur: m.cur, lessonId: m.lessonId, lines: m.L.steps.map((s) => s.say), L: m.L, said: m.said.length, looks: m.looks, routerCalls: m.routerCalls, chatLog: m.chatLog, cards: m.cards, speaking: m.speaking, waiting: m.waiting, resume: m.resume, taught: new Set(m.everTaught) });

/** Every rule, after one move. Throws with the whole story on the first break. */
function check(m: Milo, b: Snap, text: string, ch: Channel, truth: Truth, ai: AI, d: LessonDo | null, why: string) {
  const tag = `${why}: "${text}" [${ch}, ${truth}, AI ${ai}] -> ${d ? d.do : "not for him"}`;
  const wasTalking = b.speaking >= 0;
  // R1 never silent
  if (truth === "noise") {
    if (ch === "bare" && !wasTalking) expect(m.said.length, `R1/noise ${tag}`).toBe(b.said); // (room talk: nothing happens at all)
  } else if (truth === "stop") {
    expect(d?.do, `R6 heard as stop ${tag}`).toBe("stop");
    expect(m.speaking, `R6 stop ${tag}`).toBe(-1);
    expect(m.said.length, `R6 he says nothing more ${tag}`).toBe(b.said);
  } else if (ch !== "bare" || d) expect(m.said.length, `R1 ${tag}`).toBeGreaterThan(b.said);
  if (ch === "bare" && !d && wasTalking) expect(m.said.at(-1), `R1 talked over ${tag}`).toBe(BARGE_HINT);
  // R2 a question is never a move
  if (truth === "question" && ch !== "bare") {
    expect(d?.do, `R2 ${tag}`).toBe("question");
    expect(m.cur, `R2 part ${tag}`).toBe(b.cur);
    expect(m.L, `R2 lesson ${tag}`).toBe(b.L);
  }
  // R3 a move is never a question
  if (truth === "move" && d) {
    expect(d.do, `R3 ${tag}`).not.toBe("question");
    expect(["nav", "say"], `R3 ${tag}`).toContain(d.do);
    if (d.do === "say") expect(d.say, `R3 ${tag}`).not.toBe(DO_NEEDS_NAME);
  }
  // R4 the lesson is never lost or restarted by anything said about it
  if (truth !== "other") {
    expect(m.lessonId, `R4 lost ${tag}`).toBe(b.lessonId);
    expect(m.chatLog, `R8 chat log ${tag}`).toBe(b.chatLog);
  }
  if (!["move", "same", "doit", "resume"].includes(truth)) expect(m.cur, `R4 moved ${tag}`).toBe(b.cur);
  if (truth === "doit" && d?.do !== "do_it") expect(m.L, `R4 doit ${tag}`).toBe(b.L);
  // a part he ever worked out is never "not worked out" afterwards
  if (m.said.at(-1)?.startsWith("I haven't worked out") && d?.do === "nav") {
    const mv = navMove(m.L.plan, m.cur, d.nav);
    expect("go" in mv && b.taught.has(m.L.plan.parts[mv.go].label), `R4 kept ${tag}`).toBe(false);
  }
  // R5 lines already in the lesson never move
  if (m.L === b.L) expect(m.L.steps.slice(0, b.lines.length).map((s) => s.say), `R5 ${tag}`).toEqual(b.lines);
  const all = m.L.plan.parts.flatMap((p) => p.steps);
  expect(new Set(all).size, `R5 plan ${tag}`).toBe(all.length);
  // R6 stop keeps the place
  if (truth === "stop" && (wasTalking || b.waiting !== null)) expect(m.resume, `R6 place ${tag}`).not.toBeNull();
  if (truth === "resume" && b.resume && d?.do === "resume") {
    expect(m.cur, `R6 resume part ${tag}`).toBe(b.resume.part);
    if (b.resume.fromStep !== undefined) expect(m.said.at(-1), `R6 resume line ${tag}`).toBe(b.lines[b.resume.fromStep]);
  }
  // R7 privacy
  if (ch === "bare") expect(m.routerCalls, `R7 sent with no name ${tag}`).toBe(b.routerCalls);
  if (ch === "window" || ch === "bare") expect(m.looks === b.looks || truth === "other", `R7 a look from a line that may not be the student's ${tag}`).toBe(true);
  if (truth !== "doit" && truth !== "other") expect(m.looks, `R7 look ${tag}`).toBe(b.looks);
  // R8 no wait card for something about the lesson (do mode aside: showing answers asks first)
  if (truth !== "doit" && truth !== "other" && truth !== "unrelated") expect(m.cards, `R8 card ${tag}`).toBe(b.cards);
}

type Move = { text: string; ch: Channel; truth: Truth; ai?: AI; goAhead?: boolean; then?: (m: Milo, b: Snap) => void };
/** Play one family: `runs` seeded conversations of `len` moves each, drawn by `next`. */
function play(name: string, runs: number, len: number, next: (r: () => number, m: Milo, labels: string[], step: number) => Move, ai: AI | ((r: () => number) => AI) = "good") {
  let moves = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const r = rng(seed * 7919 + name.length);
    const labels = ["A", "B", "C", "D"].slice(0, 2 + Math.floor(r() * 3));
    const first = r() < 0.6 ? labels : labels.filter((l, i) => i === 0 || r() < 0.5);
    const m = new Milo(labels, first);
    for (let step = 0; step < len; step++) {
      m.tick(r);
      const mv = next(r, m, labels, step);
      const useAi = mv.ai ?? (typeof ai === "function" ? ai(r) : ai);
      const b = snap(m);
      const d = m.hear(mv.text, mv.ch, mv.truth, useAi, r, { goAhead: mv.goAhead });
      for (const p of m.L.plan.parts) if (p.steps.length) m.everTaught.add(p.label);
      check(m, b, mv.text, mv.ch, mv.truth, useAi, d, `${name} seed ${seed} step ${step}`);
      mv.then?.(m, b);
      moves++;
    }
  }
  return moves;
}
const said = (r: () => number): Channel => pick(r, ["name", "name", "typed", "window"] as Channel[]);
const q = (r: () => number, labels: string[]): Move => ({ text: fill(pick(r, QUESTIONS), L(r, labels)), ch: said(r), truth: "question" });
const move = (r: () => number, labels: string[]): Move => ({ text: r() < 0.5 ? pick(r, MOVES) : fill(pick(r, TOS), L(r, labels)), ch: said(r), truth: "move" });
const anything = (r: () => number, m: Milo, labels: string[]): Move => {
  const x = r();
  if (x < 0.2) return q(r, labels);
  if (x < 0.42) return move(r, labels);
  if (x < 0.52) return { text: pick(r, STOPS), ch: pick(r, ["name", "bare", "window", "typed"] as Channel[]), truth: "stop" };
  if (x < 0.6) return m.resume ? { text: pick(r, RESUMES), ch: said(r), truth: "resume" } : q(r, labels);
  if (x < 0.67) return { text: pick(r, EXPLAINS), ch: said(r), truth: "explain" };
  if (x < 0.74) return { text: fill(pick(r, DOITS), L(r, labels)), ch: said(r), truth: "doit" };
  if (x < 0.79) return { text: pick(r, SAMES), ch: said(r), truth: "same" };
  if (x < 0.86) return m.waiting !== null ? { text: pick(r, READY), ch: pick(r, ["bare", "window", "name"] as Channel[]), truth: "move" } : move(r, labels);
  if (x < 0.89) return { text: pick(r, MISHEARD_MOVES), ch: "bare", truth: "move" };
  if (x < 0.92) return { text: pick(r, MISHEARD_STOPS), ch: "bare", truth: "stop" };
  if (x < 0.97) return { text: pick(r, NOISE), ch: "bare", truth: "noise" };
  return { text: pick(r, UNRELATED), ch: "name", truth: "unrelated" };
};

// ---- the scorecard --------------------------------------------------------------------------------------------
const board: { name: string; ok: boolean; moves: number }[] = [];
function family(name: string, fn: () => number, ms = 120_000) {
  it(
    name,
    () => {
      const row = { name, ok: false, moves: 0 };
      board.push(row);
      row.moves = fn();
      row.ok = true;
    },
    ms
  );
}

describe("the fake student: stop-and-explain, every rule after every move", () => {
  afterAll(() => {
    const pass = board.filter((b) => b.ok).length;
    const moves = board.reduce((n, b) => n + b.moves, 0);
    for (const b of board) if (!b.ok) console.log(`  FAKE STUDENT FAIL: ${b.name}`);
    console.log(`FAKE STUDENT SCORE: ${pass} of ${board.length} scenario families pass (${moves.toLocaleString("en-US")} moves, $0)`);
  });

  family("1. a question in the middle of his sentence is answered about that part, then he offers to pick up", () =>
    play("mid", 400, 12, (r, m, labels) => {
      if (m.speaking < 0) return move(r, labels); // get him talking again
      return q(r, labels);
    })
  );
  family("2. a question after a part (he asked 'Ready for part B?') is answered, and he asks again", () => {
    let asked = 0;
    const n = play("after", 400, 14, (r, m, labels) => {
      if (m.waiting === null) return move(r, labels);
      asked++;
      return q(r, labels);
    });
    expect(asked).toBeGreaterThan(300);
    return n;
  });
  family("3. 'stop' in any words, with or without his name: he stops and stays stopped", () =>
    play("stop", 400, 12, (r, m, labels) => (m.speaking >= 0 || m.waiting !== null ? { text: pick(r, STOPS), ch: pick(r, ["name", "bare", "window", "typed"] as Channel[]), truth: "stop" } : move(r, labels)))
  );
  family("4. 'keep going' after a stop or a question picks up the line he was on (never 'nothing to pick back up')", () => {
    let resumed = 0;
    const n = play("resume", 400, 14, (r, m, labels) => {
      if (m.resume) return resumed++, { text: pick(r, RESUMES), ch: said(r), truth: "resume" };
      if (m.speaking >= 0) return r() < 0.5 ? { text: pick(r, STOPS), ch: pick(r, ["name", "bare"] as Channel[]), truth: "stop" } : q(r, labels);
      return move(r, labels);
    });
    expect(resumed).toBeGreaterThan(500);
    return n;
  });
  family("5. 'explain it again' / 'I don't get it': the same part another way, never a move, never a new lesson", () =>
    play("explain", 300, 10, (r, m, labels) => (r() < 0.6 ? { text: pick(r, EXPLAINS), ch: said(r), truth: "explain" } : move(r, labels)))
  );
  family("6. 'do it for me': he does it (one look), only from a line surely the student's, and nothing taught is lost", () => {
    let done = 0, asked = 0;
    const n = play("doit", 400, 12, (r, m, labels) => {
      if (r() < 0.5) return move(r, labels);
      const ch = said(r);
      asked++;
      return { text: fill(pick(r, DOITS), L(r, labels)), ch, truth: "doit", then: (mm, b) => void (mm.looks > b.looks && done++) };
    });
    expect(asked).toBeGreaterThan(1000);
    expect(done).toBeGreaterThan(asked / 2); // (every ask from a line surely his is done; the rest are told how)
    expect(done).toBeLessThan(asked);
    return n;
  });
  family("7. the same problem asked for again is the same lesson from the top, never a new one", () =>
    play("same", 300, 10, (r, m, labels) => (r() < 0.5 ? { text: pick(r, SAMES), ch: said(r), truth: "same" } : move(r, labels)))
  );
  family("8. moves in every order: next, back, repeat, a part by name", () => play("moves", 600, 25, (r, m, labels) => move(r, labels)));
  family("9. misheard moves (padding, the word twice, near misses) with no name still move him, on this Mac", () => {
    let moved = 0, tried = 0;
    const n = play("misheard", 300, 12, (r, m, labels) => {
      tried++;
      return { text: pick(r, MISHEARD_MOVES), ch: "bare", truth: "move", then: (mm, b) => void (mm.said.length > b.said && mm.said.at(-1) !== BARGE_HINT && moved++) };
    });
    expect(tried).toBe(3600);
    expect(moved).toBe(tried); // (every one of them was understood on this Mac)
    return n;
  });
  family("10. a misheard 'stop' (padding, said three times) with no name still stops him, on this Mac", () =>
    play("misstop", 300, 12, (r, m, labels) => (m.speaking >= 0 ? { text: pick(r, MISHEARD_STOPS), ch: "bare", truth: "stop" } : move(r, labels)))
  );
  family("11. room talk with no name does nothing and reaches no AI; talked over, he says how to reach him", () =>
    play("noise", 400, 12, (r, m, labels) => (r() < 0.7 ? { text: pick(r, NOISE), ch: "bare", truth: "noise" } : move(r, labels)))
  );
  family("12. the AI is down or slow: a question is still answered, a move is never guessed, the lesson stays", () => play("down", 600, 20, anything, "down"));
  family("13. the AI is wrong: a question called a move, a look or a chat is still a question", () =>
    play("wrongq", 600, 12, (r, m, labels) => (r() < 0.7 ? q(r, labels) : move(r, labels)), "wrong")
  );
  family("14. the AI is wrong about anything: do it called a move, a move called a question, the same problem called a new look", () => play("wrong", 800, 20, anything, "wrong"));
  family("15. the answer window after 'Ready for part B?': yes / ok / go / next move on, with or without his name", () => {
    let went = 0;
    const n = play("ready", 400, 14, (r, m, labels) => {
      if (m.waiting === null) return move(r, labels);
      const want = m.waiting;
      return { text: pick(r, READY), ch: pick(r, ["bare", "window", "name"] as Channel[]), truth: "move", then: (mm) => void (mm.cur === want ? went++ : expect.fail(`"Ready?" answered and he did not move on`)) };
    });
    expect(went).toBeGreaterThan(300);
    return n;
  });
  family("16. after 'Milo' said alone, a question about the lesson never waits on a card for a click", () => {
    const n = play("goahead", 300, 10, (r, m, labels) => (r() < 0.6 ? { ...q(r, labels), ch: "window", goAhead: true } : { ...move(r, labels), ch: "window", goAhead: true }));
    // ...and the card's own rule says so for every action inside a lesson but do mode
    for (const a of ["question", "next", "back", "part", "repeat", "explain_again", "restart", "stop"]) expect(knownHarmless("why do we divide", { kind: "lesson", lesson_action: a } as never), a).toBe(true);
    expect(knownHarmless("just give me the answer", { kind: "lesson", lesson_action: "do_it" } as never)).toBe(false);
    return n;
  });
  family("17. loose wording with a careful AI: questions and moves no parser knows still land right", () =>
    play("loose", 300, 10, (r, m, labels) => (r() < 0.5 ? { text: pick(r, LOOSE_QUESTIONS), ch: "name", truth: "question" } : { text: fill(pick(r, LOOSE_MOVES), L(r, labels)), ch: "name", truth: "move" }))
  );
  family("18. another problem, or something else entirely, goes its usual way and nothing about the lesson is wrong", () =>
    play("other", 300, 8, (r, m, labels) => (r() < 0.3 ? { text: pick(r, OTHERS), ch: "name", truth: "other" } : r() < 0.5 ? { text: pick(r, UNRELATED), ch: "name", truth: "unrelated" } : move(r, labels)))
  );
  family("19. every order: all of it mixed, the AI right, wrong or down from one line to the next", () =>
    play("all", 3000, 30, anything, (r) => (r() < 0.6 ? "good" : r() < 0.5 ? "down" : "wrong"))
  );

  family("20. Jake's stop-and-explain script on problem 38, move for move", () => {
    const m = new Milo(["A", "B", "C"], ["A", "B", "C"]);
    const r = rng(38);
    const lineA = m.said.at(-1)!;
    // 1. "Milo, why do we divide?" while he is mid-sentence
    expect(m.hear("Milo, why do we divide?", "name", "question", "good", r)?.do).toBe("question");
    expect(m.cur).toBe(0);
    expect(m.said.at(-1)).toBe("Say keep going when you're ready.");
    expect(m.hear("keep going", "name", "resume", "good", r)?.do).toBe("resume");
    expect(m.said.at(-1)).toBe(lineA); // (the line he was on)
    // 2. "Milo, where did 1.96 come from?" after he finishes a part
    m.speaking = -1;
    m.waiting = 1;
    expect(m.hear("Milo, where did 1.96 come from?", "name", "question", "good", r)?.do).toBe("question");
    expect(m.said.at(-1)).toBe("Ready for part B?");
    expect(m.hear("yes", "bare", "move", "good", r)?.do).toBe("nav");
    expect(m.cur).toBe(1);
    // 3. "Stop." while he talks, 4. "Keep going."
    const lineB = m.said.at(-1)!;
    const n = m.said.length;
    expect(m.hear("Stop.", "bare", "stop", "good", r)?.do).toBe("stop");
    expect(m.speaking).toBe(-1);
    expect(m.said.length).toBe(n); // (he says nothing more)
    expect(m.hear("Keep going.", "name", "resume", "good", r)?.do).toBe("resume");
    expect(m.said.at(-1)).toBe(lineB);
    // 5. "I don't get it, explain it a different way."
    expect(m.hear("I don't get it, explain it a different way.", "name", "explain", "good", r)?.do).toBe("explain_again");
    expect(m.cur).toBe(1);
    // 6. "Milo, what does part B want?" 7. "Do part B for me."
    expect(m.hear("Milo, what does part B want?", "name", "question", "wrong", r)?.do).toBe("question");
    expect(m.cur).toBe(1);
    expect(m.hear("Do part B for me.", "name", "doit", "wrong", r)).toEqual({ do: "do_it", part: "B" });
    expect(m.looks).toBe(1);
    // 8. "Go back to A." then "next."
    expect(m.hear("Go back to A.", "name", "move", "down", r)?.do).toBe("nav");
    expect(m.cur).toBe(0);
    expect(m.said.at(-1)).toMatch(/look0 part A line 0/); // (what he taught first was kept through do mode)
    expect(m.hear("next.", "bare", "move", "down", r)?.do).toBe("nav");
    expect(m.cur).toBe(1);
    expect(m.lessonId).toBe(1);
    expect(m.chatLog).toBe(0);
    expect(m.cards).toBe(0);
    return 11;
  });

  it("the scorecard counts thousands of conversations", () => {
    const moves = board.reduce((n, b) => n + b.moves, 0);
    expect(board.length).toBe(20);
    expect(moves).toBeGreaterThan(150_000);
  });

  it("the app is wired the way this test plays it (App.tsx)", () => {
    const app = readFileSync(join(__dirname, "..", "src", "renderer", "App.tsx"), "utf8");
    // one door: the decider is asked for every router answer while a lesson is open, and when the router is silent
    expect(app).toContain('from "../main/lessonDecider"');
    const routed = app.slice(app.indexOf("getRoute(text).then((rt) => {"), app.indexOf('bb("route_instant", { text, kind: intent.kind });'));
    expect(routed).toContain("lessonDoor(");
    expect(routed.indexOf("lessonDoor(")).toBeLessThan(routed.indexOf("applyRoute(rt, text, spoken, intent, sureTurn)"));
    expect(routed.indexOf("lessonDoor(")).toBeLessThan(routed.indexOf("runIntent("));
    const door = app.slice(app.indexOf("const lessonDoor = "), app.indexOf("const applyRoute = "));
    expect(door).toContain("decideLesson(");
    expect(door).toContain("{ trusted: sure, fromText: canDoFromText() }");
    expect(door).toContain('if (d.do === "leave") return false;');
    // ...and the one place that does the decided action
    const c = app.slice(app.indexOf('case "lesson": {'), app.indexOf('case "ask": {'));
    for (const a of ["stop", "resume", "explain_again", "next", "back", "repeat", "part", "do_it"]) expect(c, a).toContain(`"${a}"`);
    expect(c).toContain('d.do === "say"');
    expect(c.match(/\blook\(/g)).toBeNull(); // (Dec 8: do mode goes through doPart: from the text first, a new look only for a sure line)
    expect(c).toContain("doPart(label, spoken");
    expect(c).toContain("{ inLesson: true }"); // a question is answered over the lesson: no chat log
    expect(c).toContain("afterQuestion(");
    expect(c).toContain("pauseLesson()");
    expect(c).not.toContain("resumeRef.current = null;\n          hush();"); // (stop no longer throws the place away)
    // stop keeps the place (it used to throw it away), and he never starts up again by himself
    const ctl = app.slice(app.indexOf("partCtl.current = {"), app.indexOf("// Problem order (A, B, C) unless they asked for one part."));
    expect(ctl).toContain("pause: () => {");
    expect(ctl).toContain("resumeSpot(");
    expect(ctl).toMatch(/if \(halted\) return;[^\n]*\n\s*if \(saidCount\.current === before/);
    const stop = app.slice(app.indexOf("const pauseLesson = () => {"), app.indexOf("const lessonState = "));
    expect(stop).toContain("partCtl.current.pause()");
    expect(stop).toContain("hush()");
    const local = app.slice(app.indexOf("e.onLocalCommand = (cmd) => {"), app.indexOf("e.wakeEngine = "));
    expect(local).toContain("pauseLessonRef.current()");
    // a typed or named "stop", and "keep going" with no place to pick up, go through the same door
    const run = app.slice(app.indexOf("function runIntent(intent: Intent) {"), app.indexOf('case "fill": {'));
    // (deliberate edit, part A: the body of `case "hush"` moved into `const stopEverything`, so the pin is
    // split in two real halves: the hush case must CALL stopEverything(), and stopEverything must pause the
    // lesson. A comment in the hush case that merely mentions the text no longer satisfies it.)
    expect(run).toMatch(/case "hush":\s*(\/\/[^\n]*\n\s*)*stopEverything\(\);/);
    const stopAll = app.slice(app.indexOf("const stopEverything = () => {"), app.indexOf("const problemSetAnswer = "));
    expect(stopAll.length).toBeGreaterThan(100);
    expect(stopAll).toContain("partCtl.current.pause()");
    expect(run.indexOf("NOTHING_TO_RESUME")).toBeGreaterThan(-1);
    expect(run.indexOf("NOTHING_TO_RESUME")).toBeLessThan(run.indexOf("canReplay(prev"));
    // talked over in hands-free by a line that was not for him: one spoken line, never silence
    const over = app.slice(app.indexOf("const talkedOver = (): boolean => {"), app.indexOf("e.onWakeUnavailable = "));
    expect(over).toContain("say(BARGE_HINT, { noBarge: true");
    expect(over).toMatch(/e\.onDropped = \(d\) => \{\s*wf\.lineDropped\(\);\s*if \(talkedOver\(\)\) return;/);
    // a line with no "Milo" outside a window: only the Mac's own controls, the router is never asked
    const noName = app.slice(app.indexOf("if (!w.woke) {"), app.indexOf("e.learnVoice(); // that was you"));
    expect(noName).not.toContain("getRoute(");
    expect(noName).not.toContain("routeRef.current(");
    expect(noName).not.toContain("runPending(");
  });
});

describe("the decider's own rules, one by one", () => {
  const { plan } = lesson(["A", "B", "C"], ["A", "B", "C"], "x");
  const st = { plan, cur: 1, waiting: false, canResume: false };
  const T = { trusted: true };
  it("a question is a question whatever the AI calls it", () => {
    for (const route of [{ kind: "lesson", lesson_action: "part", part: "a" }, { kind: "lesson", lesson_action: "next" }, { kind: "look", mode: "teach" }, { kind: "chat" }, { kind: "kit" }, null]) expect(decideLesson("why do we divide in part a?", st, route, T), JSON.stringify(route)).toEqual({ do: "question" });
  });
  it("a move the lesson can't make is said, never answered as a question", () => {
    expect(decideLesson("take me to part f", st, { kind: "lesson", lesson_action: "part", part: "f" }, T)).toEqual({ do: "say", say: "I only see parts A to C here." });
    expect(decideLesson("next", { ...st, cur: 2 }, null, T)).toEqual({ do: "say", say: "That was the last part." });
  });
  it("the AI silent: an exact ask is done, a loose one is asked again, nothing is guessed", () => {
    expect(decideLesson("teach me part a", st, null, T)).toEqual({ do: "nav", nav: { kind: "part", label: "A", only: false } });
    expect(decideLesson("teach me problem 38", st, null, T)).toEqual({ do: "nav", nav: { kind: "part", label: "A", only: false } });
    expect(decideLesson("let's see the second one", st, null, T)).toEqual({ do: "say", say: MISSED });
    expect(decideLesson("teach me problem 39", st, null, T)).toEqual({ do: "leave" });
  });
  it("do mode only from a line surely the student's", () => {
    expect(decideLesson("do part b for me", st, { kind: "lesson", lesson_action: "do_it", part: "b" }, T)).toEqual({ do: "do_it", part: "B" });
    expect(decideLesson("do part b for me", st, { kind: "lesson", lesson_action: "do_it", part: "b" }, { trusted: false })).toEqual({ do: "say", say: DO_NEEDS_NAME });
    expect(decideLesson("just give me the answer", st, { kind: "look", mode: "do" }, { trusted: false })).toEqual({ do: "say", say: DO_NEEDS_NAME });
    expect(decideLesson("do part b for me", st, { kind: "lesson", lesson_action: "part", part: "b" }, T)).toEqual({ do: "do_it", part: "B" }); // (never "go there and keep teaching")
  });
  it("stop and keep going", () => {
    expect(decideOnMac("Milo, stop", st)).toEqual({ do: "stop" });
    expect(decideOnMac("keep going", { ...st, canResume: true })).toEqual({ do: "resume" });
    expect(decideOnMac("keep going", { ...st, waiting: true })).toEqual({ do: "nav", nav: { kind: "next" } });
    expect(decideOnMac("keep going", st)?.do).toBe("say");
    expect(decideOnMac("stop by the store later", st)).toBeNull();
    expect(resumeSpot(plan, { running: true, step: 4, waiting: null })).toEqual({ part: 1, fromStep: 4 });
    expect(resumeSpot(plan, { running: false, step: 4, waiting: 2 })).toEqual({ part: 2 });
    expect(resumeSpot(plan, { running: false, step: 4, waiting: null })).toBeNull();
  });
  it("what is not about the lesson is left alone", () => {
    expect(decideLesson("what's due tomorrow", st, { kind: "classes" }, T)).toEqual({ do: "leave" });
    expect(decideLesson("look up the history of the t test", st, { kind: "research" }, T)).toEqual({ do: "leave" });
    expect(decideLesson("close this", st, { kind: "close" }, T)).toEqual({ do: "leave" });
    expect(decideLesson("teach me the next problem", st, { kind: "look", mode: "teach" }, T)).toEqual({ do: "leave" });
  });
});
