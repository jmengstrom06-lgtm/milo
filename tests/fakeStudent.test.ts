// The fake student (claude/milo-reliability-plan.md, layer 2), first version: lessons.
// It plays thousands of whole lesson conversations, in every order and many wordings, against the same pure
// pieces the app uses (parseLessonNav, navMove, samePart, LessonKeeper), and checks the rules after every move.
// $0: no AI, no screen. A lesson the "AI" returns here is made up, and is sometimes missing parts on purpose,
// because that is what the real one does (Dec 7, Jake's Mac: "teach me part A" came back with part A only).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LessonKeeper, samePart, sameProblem, type ProblemKey } from "../src/main/lessonKeeper";
import { navMove, parseLessonNav, type LessonPlan, type PStep } from "../src/main/lessonParts";

const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const BOX = { x: 0, y: 0, width: 100, height: 20 };
const TEXT38 = "38. Franchise Profits. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. What is the point estimate b. Determine the margin of error c. How large a sample";
const KEY: ProblemKey = { problem: "38", text: TEXT38 };

/** A lesson as a look returns it: the plan lists every printed part; only `taught` have lines. */
function lesson(labels: string[], taught: string[], tag: string): { plan: LessonPlan; steps: PStep[] } {
  const steps: PStep[] = [];
  const parts = labels.map((label) => {
    const idx: number[] = [];
    if (taught.includes(label)) for (let k = 0; k < 2; k++) (idx.push(steps.length), steps.push({ say: `${tag} part ${label} line ${k}`, write: `${label}${k}`, part: label.toLowerCase() }));
    return { label, box: BOX, steps: idx, answer: "" };
  });
  return { plan: { parts, order: parts.flatMap((p) => p.steps), problem: "38", total: labels.length, note: "", why: "ok" }, steps };
}

/** The app's lesson door and move handler, as App.tsx wires them (tests below hold App.tsx to this shape). */
class Milo {
  keeper = new LessonKeeper();
  cur = 0;
  now = 1_000_000;
  looks = 0;
  said: string[] = [];
  everTaught = new Set<string>();
  constructor(public L: { plan: LessonPlan; steps: PStep[] }, private r: () => number, private labels: string[]) {
    this.note();
  }
  private note() {
    for (const p of this.L.plan.parts) if (p.steps.length) this.everTaught.add(p.label);
  }
  private keep() {
    this.keeper.save(KEY, this.L.plan, this.L.steps, this.now);
  }
  /** a spoken move: next / back / part */
  nav(text: string): "spoke" | "edge" | "missing" | "not_worked_out" {
    const nav = parseLessonNav(text, {});
    if (!nav) throw new Error(`not a lesson move: ${text}`);
    this.keep();
    const mv = navMove(this.L.plan, this.cur, nav);
    if (!("go" in mv)) return void this.said.push(mv.say), "edge" in mv ? "edge" : "missing";
    if (!this.L.plan.parts[mv.go].steps.length) this.keeper.fill(KEY, this.L.plan, this.L.steps, mv.go, this.now);
    if (!this.L.plan.parts[mv.go].steps.length) return void this.said.push("I haven't worked out that part yet. Tap Next and I will."), "not_worked_out";
    this.cur = mv.go;
    this.said.push(this.L.steps[this.L.plan.parts[mv.go].steps[0]].say);
    return "spoke";
  }
  /** a request that would start a look ("teach me part A"): the door decides */
  ask(text: string): "moved" | "looked" {
    this.keep();
    const want = samePart(text, this.L.plan);
    const at = want ? this.L.plan.parts.findIndex((p) => p.label === want.label) : -1;
    if (want && at >= 0 && (this.L.plan.parts[at].steps.length > 0 || this.keeper.has(KEY, want.label, this.now))) {
      this.nav(`part ${want.label}`);
      return "moved";
    }
    // a new look: the AI teaches the part asked for, and sometimes the others too
    this.looks++;
    const one = want?.label ?? this.labels[Math.floor(this.r() * this.labels.length)];
    const taught = this.labels.filter((l) => l === one || this.r() < 0.3);
    this.L = lesson(this.labels, taught, `look${this.looks}`);
    this.cur = this.L.plan.parts.findIndex((p) => p.label === one);
    this.note();
    this.said.push(this.L.steps[this.L.plan.parts[this.cur].steps[0]].say);
    return "looked";
  }
}

const MOVES = ["next", "Next.", "go back", "back", "repeat", "next part", "move on", "previous"];
const TO = ["go back to {L}", "part {L}", "go to part {L}", "skip to part {L}", "back to {L}", "move to part {L}", "jump to {L}"];
const ASK = ["teach me part {L}", "Read Teach Me Part {L}", "move to part {L}.", "can you do part {L}", "explain part {L} again", "just do part {L}", "help me with part {L}", "what about part {L}"];

describe("the fake student: thousands of lesson conversations, the rules checked after every move", () => {
  it("3,000 conversations: once a part has been taught, moving to it always speaks its lines, and nothing is ever lost", () => {
    let moves = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const r = rng(seed);
      const labels = ["A", "B", "C", "D"].slice(0, 2 + Math.floor(r() * 3));
      // the first lesson: usually every part, sometimes only some (the real AI does both)
      const first = r() < 0.6 ? labels : labels.filter((l, i) => i === 0 || r() < 0.5);
      const milo = new Milo(lesson(labels, first, "look0"), r, labels);
      for (let step = 0; step < 25; step++) {
        const L = labels[Math.floor(r() * labels.length)];
        const pick = r();
        const before = { steps: milo.L.steps.map((s) => s.say), L: milo.L };
        const taughtBefore = new Set(milo.everTaught);
        const said = milo.said.length;
        let out: string;
        let text: string;
        if (pick < 0.45) out = milo.nav((text = MOVES[Math.floor(r() * MOVES.length)]));
        else if (pick < 0.75) out = milo.nav((text = TO[Math.floor(r() * TO.length)].replace("{L}", L)));
        else out = milo.ask((text = ASK[Math.floor(r() * ASK.length)].replace("{L}", L)));
        moves++;
        const why = `seed ${seed} step ${step}: "${text}" -> ${out}`;
        // RULE 1: never silent. Every move ends with him saying something.
        expect(milo.said.length, why).toBeGreaterThan(said);
        // RULE 2: a part that was taught before on this problem is never "not worked out", and never costs a new look.
        const target = /part ([A-D])\b|to ([A-D])\b/i.exec(text);
        const want = (target?.[1] ?? target?.[2] ?? "").toUpperCase();
        if (want && taughtBefore.has(want)) {
          expect(out, why).not.toBe("not_worked_out");
          expect(out, why).not.toBe("looked");
        }
        if (out === "not_worked_out") {
          const mv = navMove(milo.L.plan, milo.cur, parseLessonNav(text, {})!);
          expect("go" in mv && taughtBefore.has(milo.L.plan.parts[mv.go].label), why).toBe(false);
        }
        // RULE 3: inside one lesson nothing moves: lines already there keep their place (he may be saying one).
        if (milo.L === before.L) expect(milo.L.steps.slice(0, before.steps.length).map((s) => s.say), why).toEqual(before.steps);
        // RULE 4: the plan is whole: every line belongs to exactly one part, and the order lists them all.
        const all = milo.L.plan.parts.flatMap((p) => p.steps);
        expect(new Set(all).size, why).toBe(all.length);
        expect([...milo.L.plan.order].sort((a, b) => a - b), why).toEqual([...all].sort((a, b) => a - b));
        for (const p of milo.L.plan.parts) for (const i of p.steps) expect(milo.L.steps[i].part, why).toBe(p.label.toLowerCase());
      }
    }
    expect(moves).toBe(75_000);
  }, 120_000);

  it("Dec 7, Jake's run, move for move: all three parts taught, 'teach me part A', 'next', 'move to part C', 'go back'", () => {
    const milo = new Milo(lesson(["A", "B", "C"], ["A", "B", "C"], "look0"), rng(1), ["A", "B", "C"]);
    expect(milo.ask("Read Teach Me Part A")).toBe("moved"); // (it started a new one-part lesson)
    expect(milo.nav("Next.")).toBe("spoke");
    expect(milo.said.at(-1)).toMatch(/part B/); // (it was "I haven't worked out part C yet")
    expect(milo.ask("Move to part c.")).toBe("moved");
    expect(milo.nav("go back")).toBe("spoke"); // (it was "I haven't worked out part B yet. Tap Next and I will.")
    expect(milo.said.at(-1)).toMatch(/part B/);
    expect(milo.looks).toBe(0);
  });

  it("a lesson that comes back with one part gets the others back from what he already worked out", () => {
    const k = new LessonKeeper();
    const full = lesson(["A", "B", "C"], ["A", "B", "C"], "first");
    k.save(KEY, full.plan, full.steps, 1000);
    const thin = lesson(["A", "B", "C"], ["C"], "second");
    expect(k.fill(KEY, thin.plan, thin.steps, 1, 2000)).toBe(2);
    expect(thin.plan.parts[1].steps.map((i) => thin.steps[i].say)).toEqual(["first part B line 0", "first part B line 1"]);
    expect(k.fill(KEY, thin.plan, thin.steps, 1, 2000)).toBe(0); // (already there: never twice)
    expect(k.fill(KEY, thin.plan, thin.steps, 2, 2000)).toBe(0); // (part C has its own, newer lines)
  });

  it("another problem is never filled from this one: the number AND the printed text must match, and it ages out", () => {
    const k = new LessonKeeper();
    const full = lesson(["A", "B"], ["A", "B"], "first");
    k.save(KEY, full.plan, full.steps, 1000);
    const other = lesson(["A", "B"], ["A"], "other");
    expect(k.fill({ problem: "39", text: TEXT38 }, other.plan, other.steps, 1, 2000)).toBe(0);
    expect(k.fill({ problem: "38", text: "38. A bag holds 5 red and 7 blue marbles. Two are drawn without replacement. a. Find the probability both are red b. Find" }, other.plan, other.steps, 1, 2000)).toBe(0);
    expect(k.fill({ problem: "38", text: "" }, other.plan, other.steps, 1, 2000)).toBe(0); // (text not known: not known to be the same)
    expect(k.fill(KEY, other.plan, other.steps, 1, 1000 + LessonKeeper.KEEP_MS + 1)).toBe(0);
    expect(sameProblem(KEY, { problem: "38", text: TEXT38.replace("Franchise Profits. ", "").replace("$50,000", "50000") })).toBe(true); // (copied a little differently)
    expect(k.fill(KEY, other.plan, other.steps, 1, 2000)).toBe(2);
  });

  it("the door: a part of THIS problem is a move; another problem, or no part, is the usual road", () => {
    const { plan } = lesson(["A", "B", "C"], ["A", "B", "C"], "x");
    for (const t of ["teach me part A", "Read Teach Me Part A", "explain part a again", "problem 38 part a", "number 38, part A"]) expect(samePart(t, plan), t).toEqual({ label: "A", only: false });
    expect(samePart("just do part b", plan)).toEqual({ label: "B", only: true });
    for (const t of ["teach me problem 39 part a", "number 12 part b", "do part a of the next problem", "help me with this one", "teach me z scores", "part f", "what's due tomorrow"]) expect(samePart(t, plan), t).toBeNull();
    expect(samePart("teach me part a", lesson(["A"], ["A"], "x").plan)).toBeNull(); // (no parts: nothing to move between)
  });

  it("the app is wired the way this test plays it (App.tsx)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "renderer", "App.tsx"), "utf8");
    const look = src.slice(src.indexOf("const look = useCallback("), src.indexOf("lookRef.current = look;"));
    // the door comes before anything of the lesson that is up is torn down
    expect(look.indexOf("keepNow();")).toBeGreaterThan(-1);
    expect(look.indexOf("samePart(request, planRef.current)")).toBeLessThan(look.indexOf("++runId.current"));
    expect(look.indexOf("keepNow();")).toBeLessThan(look.indexOf("samePart(request, planRef.current)"));
    // a move to a part with no lines tries what he already worked out BEFORE "I haven't worked out part..."
    const nav = src.slice(src.indexOf("nav: (nav, byHand = false) => {"), src.indexOf("// Problem order (A, B, C) unless they asked for one part."));
    expect(nav.indexOf("keeper.current.fill(")).toBeGreaterThan(-1);
    expect(nav.indexOf("keeper.current.fill(")).toBeLessThan(nav.indexOf("I haven't worked out part"));
    expect(nav.indexOf("keepNow();")).toBeLessThan(nav.indexOf("session.move(nav)"));
  });
});
