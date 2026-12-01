import { describe, expect, it } from "vitest";
import { caseCandidates, fingerprint, mineSession, parseLines, report, summarize, type LogLine } from "../src/tools/logMiner";

const L = (ms: number, src: string, ev: string, more: Record<string, unknown> = {}): LogLine => ({ t: `00:00:${String(ms).padStart(6, "0")}`, ms, src, ev, ...more });

describe("log miner", () => {
  it("parses lines and skips torn ones", () => {
    const got = parseLines('{"src":"a","ev":"b"}\n{bad\n\n{"src":"c","ev":"d","x":1}\n');
    expect(got.map((l) => l.ev)).toEqual(["b", "d"]);
  });

  it("finds errors, high ones marked high, recoveries ignored", () => {
    const inc = mineSession(
      [L(1, "update", "error", { error: "ENOENT" }), L(2, "d2l", "chrome_retry_ok"), L(3, "research", "crossref_failed", { status: 400 }), L(4, "bridge", "extension_disconnected")],
      "s1"
    );
    expect(inc.map((i) => [i.event, i.severity])).toEqual([
      ["update:error", "high"],
      ["research:crossref_failed", "medium"],
    ]);
  });

  it("ties a failure to what the student said", () => {
    const inc = mineSession([L(1, "app", "heard", { text: "open my paper" }), L(2, "app", "route_ai", { text: "open my paper", failed: true })], "s");
    expect(inc[0]).toMatchObject({ kind: "router_failed", heard: "open my paper" });
    expect(caseCandidates(inc)).toEqual([{ say: "open my paper", kind: "router_failed", detail: expect.any(String), session: "s" }]);
  });

  it("flags slow first replies", () => {
    const inc = mineSession([L(0, "app", "heard", { text: "hi" }), L(25_000, "app", "say", { text: "hey" })], "s");
    expect(inc).toHaveLength(1);
    expect(inc[0]).toMatchObject({ kind: "slow", severity: "high" });
    expect(mineSession([L(0, "app", "heard", { text: "hi" }), L(2_000, "app", "say", { text: "hey" })], "s")).toEqual([]);
  });

  // Nov 30: "Hello, Milo." got the chime and "Yeah?" (no speech, by design); the next spoken line came 24s later after
  // the student picked an area, and the miner called it a 24s reply to "Hello, Milo."
  it("a bare 'Hey Milo' is not a request to time", () => {
    for (const hi of ["Hello, Milo.", "Hey, Milo.", "Milo.", "Hi Milo!", "Okay, Milo"]) {
      expect(mineSession([L(0, "app", "heard", { text: hi, addressed: true }), L(24_000, "app", "say", { text: "What should I do for you?" })], "s"), hi).toEqual([]);
    }
    expect(mineSession([L(0, "app", "heard", { text: "Hello, Milo. What's due?", addressed: true }), L(24_000, "app", "say", { text: "x" })], "s")).toHaveLength(1);
  });

  it("ignores background talk not said to Milo", () => {
    const inc = mineSession([L(0, "app", "heard", { text: "bro where is ethan", addressed: false, direct: false }), L(30_000, "app", "say", { text: "x" }), L(31_000, "update", "error")], "s");
    expect(inc.map((i) => i.kind)).toEqual(["error"]);
    expect(inc[0].heard).toBeUndefined();
    const yes = mineSession([L(0, "app", "heard", { text: "milo help", addressed: true }), L(30_000, "app", "say", { text: "x" })], "s");
    expect(yes[0]).toMatchObject({ kind: "slow", heard: "milo help" });
  });

  it("flags loops once", () => {
    const lines = Array.from({ length: 100 }, (_, i) => L(i * 100, "app", "continue_tick"));
    const inc = mineSession(lines, "s");
    expect(inc.filter((i) => i.kind === "loop")).toHaveLength(1);
  });

  it("flags a sweep that filled nothing, and frustration", () => {
    const inc = mineSession(
      [L(1, "app", "sweep_done", { fill: true, n: 13, missed: Array.from({ length: 13 }, (_, i) => String(i + 1)) }), L(2, "app", "frustration", { was: "a", now: "b", secondsLater: 16 })],
      "s"
    );
    expect(inc.map((i) => i.kind)).toEqual(["missed_all", "frustration"]);
  });

  it("groups the same bug across sessions, worst first", () => {
    const a = mineSession([L(1, "research", "crossref_failed", { status: 400 })], "s1");
    const b = mineSession([L(5, "research", "crossref_failed", { status: 404 })], "s2");
    const c = mineSession([L(1, "update", "error", { error: "x" })], "s2");
    expect(fingerprint(a[0])).toBe(fingerprint(b[0]));
    const sigs = summarize([...a, ...b, ...c]);
    expect(sigs[0].event).toBe("update:error");
    expect(sigs[1]).toMatchObject({ count: 2, sessions: ["s1", "s2"] });
    expect(report(sigs, 2)).toContain("## High (1)");
  });
});
