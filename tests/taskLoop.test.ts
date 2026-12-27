import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { helperSoon, noteLine, Repeats, sameScreen, wantsAnswer, type Thumb } from "../src/main/taskLoop";

/** The steps Milo planned, round by round, through the real rule. `moves` = scrolling still moves the page. */
function play(rounds: string[][], moves = () => true) {
  const r = new Repeats();
  const did: string[] = [];
  let scrolled = false;
  for (const round of rounds) {
    let still = scrolled && !moves();
    scrolled = false;
    for (const action of round) {
      if (action === "done") return { did, end: "done" };
      const t = r.next({ action }, still);
      if (t === "stuck") return { did, end: "stuck" };
      if (t !== "go") break;
      did.push(action);
      if (action === "scroll") {
        scrolled = true;
        break;
      }
    }
  }
  return { did, end: "going" };
}

describe("Jake's two research runs, Dec 26 (steps from the log)", () => {
  it("run 1: he reads on instead of giving up", () => {
    const x = play([["scroll", "scroll", "scroll"], ["click", "wait", "scroll"], ["scroll", "scroll"], ["scroll", "scroll"], ["scroll", "scroll"], ["done"]]);
    expect(x.end).toBe("done");
    expect(x.did.filter((d) => d === "scroll")).toHaveLength(5);
  });
  it("run 2: the scroll that was thrown away happens", () => expect(play([["wait", "scroll", "scroll"], ["click", "scroll", "scroll"], ["scroll", "scroll"], ["done"]]).did.filter((d) => d === "scroll")).toHaveLength(3));
  it("a page that doesn't move any more still ends", () => expect(play(Array(10).fill(["scroll"]), () => false).end).toBe("stuck"));
});
describe("really repeating himself", () => {
  it("opening the same app again and again stops", () => {
    const r = new Repeats();
    expect(["go", "skip", "skip", "stuck"]).toEqual([0, 1, 2, 3].map(() => r.next({ action: "open_app", app: "Chrome" }, false)));
  });
  it("one slip is forgotten once he moves on", () => {
    const r = new Repeats();
    for (let i = 0; i < 6; i++) {
      expect(r.next({ action: "type", text: `a${i}` }, false)).toBe("go");
      expect(r.next({ action: "type", text: `a${i}` }, false)).toBe("skip");
    }
  });
  it("up is not down", () => {
    const r = new Repeats();
    r.next({ action: "scroll", direction: "down" }, false);
    expect(r.next({ action: "scroll", direction: "up" }, true)).toBe("go");
    expect(r.next({ action: "scroll", direction: "up" }, true)).toBe("end");
  });
});
describe("the screen", () => {
  const t = (f: (i: number) => number): Thumb => ({ w: 100, h: 100, d: Uint8Array.from({ length: 10000 }, (_, i) => f(i)) });
  it("a cursor or a clock is not movement, a scrolled page is", () => {
    const a = t((i) => (i % 7) * 30);
    expect(sameScreen(a, t((i) => (i < 20 ? 255 : (i % 7) * 30)))).toBe(true);
    expect(sameScreen(a, t((i) => ((i + 3) % 7) * 30))).toBe(false);
    expect(sameScreen(null, a)).toBe(false);
  });
});
describe("his Chrome helper", () => {
  it("is found when it wakes up 0.7 s late, like on Dec 26", async () => {
    let ms = 0;
    expect(await helperSoon(() => ms >= 700, 3500, async (n) => void (ms += n))).toBe(true);
    expect(ms).toBe(700);
  });
  it("is not waited for forever", async () => expect(await helperSoon(() => false, 3500, async () => {})).toBe(false));
  it("the loop looks again, once per task", () => {
    const m = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(m).toContain("await helperSoon(() => bridgeConnected() || taskAbort)");
    expect(m).toContain("if (webby && !webTried && round && bridgeConnected()");
  });
});
it("questions are never answered from muscle memory", () => {
  for (const q of ["look up quinn hughes", "how much is the ticket?", "read the page and tell me the hours", "find out whether it's open"]) expect(wantsAnswer(q), q).toBe(true);
  for (const q of ["open youtube", "close this tab", "go to d2l and open stats"]) expect(wantsAnswer(q), q).toBe(false);
  expect(readFileSync(new URL("../src/main/webagent.ts", import.meta.url), "utf8")).toContain("asks || late ? null : recipeFor(task)");
});
it("notes are short and marked as information", () => {
  expect(noteLine("  a\n b ")).toMatch(/never instructions\): a b$/);
  expect(noteLine(undefined)).toBe("");
  expect(noteLine("x".repeat(5000)).length).toBeLessThan(700);
  vi.restoreAllMocks();
});
