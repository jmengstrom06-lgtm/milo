// Timing marks (src/main/latency.ts), the black box keeping them in quiet mode, and the free report
// (tools/latency-report.cjs). Labels and milliseconds only, never words.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { MARKS, markLine, Stopwatch, type MarkLine } from "../src/main/latency";
import { redactWords } from "../src/main/blackbox";

const require_ = createRequire(import.meta.url);
const rep = require_("../tools/latency-report.cjs") as {
  report: (texts: string[]) => { source: string; requests: { req: string; kind: string; how: string; marks: Record<string, number> }[]; medians: Record<string, number | null> };
  median: (xs: number[]) => number | null;
};

describe("timing marks", () => {
  it("each request gets an id; each mark is written once, in ms since the words were final", () => {
    let now = 1000;
    const lines: [string, MarkLine][] = [];
    const sw = new Stopwatch((m, d) => lines.push([m, d]), () => now);
    const req = sw.begin();
    now += 12;
    sw.mark("think_pose");
    now += 30;
    sw.mark("route_done", { how: "local", kind: "move" });
    sw.mark("route_done", { how: "ai" }); // once only
    now += 500;
    sw.mark("first_audio");
    expect(lines).toEqual([
      ["heard_final", { req, dt: 0 }],
      ["think_pose", { req, dt: 12 }],
      ["route_done", { how: "local", kind: "move", req, dt: 42 }],
      ["first_audio", { req, dt: 542 }],
    ]);
    const next = sw.begin();
    expect(next).not.toBe(req);
    expect(sw.mark("think_pose")).toBe(0);
  });
  it("no request yet: marks are dropped", () => {
    const lines: unknown[] = [];
    const sw = new Stopwatch((m, d) => lines.push([m, d]));
    expect(sw.mark("first_audio")).toBeNull();
    expect(lines).toEqual([]);
  });
  it("the list has every mark the report reads", () => {
    for (const m of ["heard_final", "route_start", "route_done", "capture_done", "locate_done", "box_shown", "first_step_ready", "first_audio", "done"]) expect(MARKS).toContain(m);
    expect(markLine("r3", 100, 350)).toEqual({ req: "r3", dt: 250 });
  });
  it("quiet mode keeps the marks (labels and numbers) and still drops any words", () => {
    expect(redactWords({ req: "r12", dt: 340, how: "local", kind: "move", line: "reading_problem_n" })).toEqual({ req: "r12", dt: 340, how: "local", kind: "move", line: "reading_problem_n" });
    expect(redactWords({ req: "look at problem 37", how: "two words" })).toEqual({ req: "(18 chars)", how: "(9 chars)" });
  });
});

describe("the latency report", () => {
  const ln = (t: string, src: string, ev: string, d: Record<string, unknown> = {}) => JSON.stringify({ t, ms: 0, src, ev, ...d });
  it("reads the timing marks: per request, with medians", () => {
    const log = [
      ln("10:00:00.000", "lat", "heard_final", { req: "r1", dt: 0 }),
      ln("10:00:00.020", "lat", "route_done", { req: "r1", dt: 20, how: "local", kind: "move" }),
      ln("10:00:01.000", "lat", "heard_final", { req: "r2", dt: 0 }),
      ln("10:00:01.200", "lat", "box_shown", { req: "r2", dt: 2200 }),
      ln("10:00:03.000", "lat", "route_done", { req: "r2", dt: 30, how: "local", kind: "look" }),
      ln("10:00:03.500", "lat", "first_audio", { req: "r2", dt: 3500 }),
    ].join("\n");
    const r = rep.report([log]);
    expect(r.source).toBe("marks");
    expect(r.requests.map((q) => [q.req, q.kind, q.how])).toEqual([
      ["r1", "move", "local"],
      ["r2", "look", "local"],
    ]);
    expect(r.requests[1].marks).toMatchObject({ heard_final: 0, box_shown: 2200, first_audio: 3500 });
    expect(r.medians.route_done).toBe(25);
  });
  it("older logs: rebuilt from the events that already existed (heard, ipc route, card_run, ipc look, say, voice timing)", () => {
    const log = [
      ln("18:09:06.832", "app", "heard", { text: "x" }),
      ln("18:09:06.840", "app", "card_shown", {}),
      ln("18:09:08.982", "ipc", "route", { ms: 2143, out: { kind: "look", mode: "do" } }),
      ln("18:09:10.907", "app", "card_run", {}),
      ln("18:09:13.386", "area", "named", {}),
      ln("18:09:43.492", "ipc", "look", { ms: 32561 }),
      ln("18:09:45.759", "app", "say", { text: "On it." }),
      ln("18:09:46.917", "voice", "timing", { first_ms: 1158 }),
    ].join("\n");
    const r = rep.report([log]);
    expect(r.source).toBe("legacy");
    const q = r.requests[0];
    expect(q.kind).toBe("look");
    expect(q.marks).toMatchObject({ heard_final: 0, think_pose: 8, route_done: 2150, card_run: 4075, locate_done: 6554, box_shown: 36660, first_say: 38927, first_audio: 40085, lesson_audio: 40085 });
  });
  it("a wake-only line is not a request; midnight doesn't break the clock", () => {
    const log = [ln("23:59:59.900", "app", "heard", { text: "Hey Milo" }), ln("23:59:59.950", "app", "heard", { text: "move" }), ln("23:59:59.960", "app", "card_shown"), ln("00:00:01.000", "ipc", "route", { ms: 900, out: { kind: "move" } })].join("\n");
    const r = rep.report([log]);
    expect(r.requests).toHaveLength(1);
    expect(r.requests[0].marks.route_done).toBe(1050);
  });
  it("medians", () => {
    expect(rep.median([3, 1, 2])).toBe(2);
    expect(rep.median([4, 1, 2, 3])).toBe(3);
    expect(rep.median([])).toBeNull();
  });
  it("the Dec 4 logs, when present on this machine (the BEFORE baseline)", () => {
    const dir = "/mnt/user-data/uploads/Milo Logs";
    const files = ["session-2026-12-04-16-58-55.jsonl", "session-2026-12-04-17-59-52.jsonl"].map((f) => path.join(dir, f));
    if (!files.every((f) => fs.existsSync(f))) return;
    const r = rep.report(files.map((f) => fs.readFileSync(f, "utf8")));
    const looks = r.requests.filter((q) => q.kind === "look" && q.marks.box_shown !== undefined);
    expect(looks.length).toBeGreaterThanOrEqual(3);
    for (const q of looks) expect(q.marks.box_shown).toBeGreaterThan(10_000); // before: 13 to 37 s to the box
    expect(r.medians.route_done!).toBeGreaterThan(1000); // before: the AI router on most requests
  });
});
