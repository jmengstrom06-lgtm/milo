import { describe, expect, it } from "vitest";
import { canReplay, parse } from "../src/renderer/commands";

// Nov 30, 18:48 UTC (session-2026-11-30-18-47-16): Jake said "Milo continue." during a one-at-a-time problem set.
// "continue" re-ran the last command, which was "continue." itself: 3,592 route_instant events in a second, three times,
// and a renderer crash each time (Sentry MILO-DESKTOP-Q, "An object could not be cloned"). He had to say "move to question two".
describe("'continue' never replays itself", () => {
  it("does not replay a resume command", () => {
    for (const prev of ["continue.", "Continue.", "continue", "keep going", "go on", "okay continue"]) expect(canReplay(prev, 0, 1000), prev).toBe(false);
  });
  it("replays the last real request once", () => {
    expect(canReplay("move to question two.", 0, 1000)).toBe(true);
  });
  it("never from inside a replay, never a stale request, never nothing", () => {
    expect(canReplay("move to question two.", 1, 1000)).toBe(false);
    expect(canReplay("move to question two.", 0, 121e3)).toBe(false);
    expect(canReplay(null, 0, 0)).toBe(false);
  });
  it("the Nov 30 loop: routing 'continue.' with last command 'continue.' runs once, not thousands of times", () => {
    let routed = 0;
    let depth = 0;
    const last = "continue.";
    const route = (text: string) => {
      routed++;
      if (routed > 50) throw new Error("loop");
      if (parse(text, { inLesson: true, awaitingAnswer: false, pendingAsk: false }).kind !== "resume") return;
      if (canReplay(last, depth, 1000)) {
        depth++;
        try {
          route(last);
        } finally {
          depth--;
        }
      }
    };
    route("continue.");
    expect(routed).toBe(1);
  });
});
