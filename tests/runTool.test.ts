// Slice B1, T1 (runTool unit) and T6 (steps data). Free: no network, no Electron, no paid AI.
//
// runTool (src/renderer/runTool.ts, new in B1) is the one shared call every door of the study kit goes through. It is
// synchronous and thin: it checks, in a fixed order, then calls the tool's handler exactly once. It never decides trust
// (callers pass `sure`) and it owns no student-facing text. See /home/claude/b1/SPEC.md, "runTool.ts".
//   order (first failure wins, the handler is NOT called on any refusal):
//     1 unknown_tool  2 needs_name (typed/voice/route) or needs_click (button/home) when sure !== true
//     3 bad_args      4 no_handler
// On main the module does not exist, so this whole file fails to load: that is the stated reason for T1.
import { describe, expect, it } from "vitest";
import { runTool, type RunCtx, type RunVia, type ToolHost } from "../src/renderer/runTool";
import { TOOLS, toolById } from "../src/main/toolRegistry";

const STUDY_STEPS = toolById("study")!.steps.map((s) => s.name);
const VIAS: RunVia[] = ["button", "typed", "voice", "route", "home"];
const NAME_VIAS: RunVia[] = ["typed", "voice", "route"];
const CLICK_VIAS: RunVia[] = ["button", "home"];
const ctx = (via: RunVia, sure = true, spoken = false): RunCtx => ({ via, sure, spoken });
type Mark = { name: string; data: { tool: string; step: string; via: string; status: string } };
const recorder = () => {
  const calls: { args: unknown; ctx: unknown }[] = [];
  const marks: Mark[] = [];
  const host: ToolHost = { study: (args, c) => void calls.push({ args, ctx: c }) };
  const mark = (name: "tool_run", data: Mark["data"]) => void marks.push({ name, data });
  return { calls, marks, host, mark };
};
const SECRET = "my private words about professor Smith";

describe("T1 runTool: the first step of the study kit is open_study (registry data the call reads)", () => {
  it("study's first step is open_study (writes none, needs none), then the others in their old order", () => {
    expect(STUDY_STEPS).toEqual(["open_study", "make_study_set", "check_answers", "record_progress", "study_section", "build_guide", "guide_to_docs"]);
    expect(toolById("study")!.steps[0]).toEqual({ name: "open_study", writes: "none", needs: "none" });
  });
});

describe("T1 runTool: refusals never call the handler, and say exactly why", () => {
  const refused = (id: string, args: unknown, c: RunCtx, host?: ToolHost) => {
    const r = recorder();
    const result = runTool(host ?? r.host, id, args, c, r.mark);
    return { ...r, result };
  };

  it("unknown_tool: an id that is not a registry tool, including prototype keys, is refused first (before the name or click check)", () => {
    for (const id of ["nope", "", "STUDY", "study ", "constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "prototype"]) {
      for (const c of [ctx("typed"), ctx("typed", false), ctx("button", false)]) {
        const o = refused(id, { app: "study" }, c);
        expect(o.result, `id ${JSON.stringify(id)} ${c.via} sure ${c.sure}`).toEqual({ ok: false, refusal: "unknown_tool", tool: id });
        expect(o.calls, `id ${JSON.stringify(id)}: handler not called`).toEqual([]);
        expect(o.marks.length, `id ${JSON.stringify(id)}: one mark`).toBe(1);
        expect(o.marks[0].name).toBe("tool_run");
        expect(o.marks[0].data).toMatchObject({ tool: id, via: c.via, status: "unknown_tool" });
      }
    }
  });

  it("unknown_tool also holds when the host itself has a prototype-key handler", () => {
    const r = recorder();
    const host = Object.create({ constructor: () => r.calls.push({ args: 1, ctx: 1 }) }) as ToolHost;
    expect(runTool(host, "constructor", {}, ctx("typed"), r.mark)).toEqual({ ok: false, refusal: "unknown_tool", tool: "constructor" });
    expect(r.calls).toEqual([]);
  });

  it("needs_name: typed, voice and route with sure false are refused, whatever the args", () => {
    for (const via of NAME_VIAS) {
      for (const spoken of [true, false]) {
        const o = refused("study", { app: "study", request: SECRET }, ctx(via, false, spoken));
        expect(o.result, `${via} spoken ${spoken}`).toEqual({ ok: false, refusal: "needs_name", tool: "study" });
        expect(o.calls, `${via}: handler not called`).toEqual([]);
        expect(o.marks.length).toBe(1);
        expect(o.marks[0].data).toMatchObject({ tool: "study", via, status: "needs_name" });
      }
    }
  });

  it("needs_click: button and home with sure false are refused", () => {
    for (const via of CLICK_VIAS) {
      const o = refused("study", { app: "study" }, ctx(via, false));
      expect(o.result, via).toEqual({ ok: false, refusal: "needs_click", tool: "study" });
      expect(o.calls).toEqual([]);
      expect(o.marks.length).toBe(1);
      expect(o.marks[0].data).toMatchObject({ tool: "study", via, status: "needs_click" });
    }
  });

  it("sure must be exactly true: a truthy look-alike (1, 'true', {}) is not sure", () => {
    for (const sure of [1, "true", {}, undefined, null, 0] as unknown[]) {
      for (const via of VIAS) {
        const o = refused("study", {}, { via, sure, spoken: false } as RunCtx);
        const want = via === "button" || via === "home" ? "needs_click" : "needs_name";
        expect(o.result, `${via} sure ${String(sure)}`).toEqual({ ok: false, refusal: want, tool: "study" });
        expect(o.calls).toEqual([]);
      }
    }
  });

  it("the sure check comes before the args check: bad args with sure false say needs_name, not bad_args", () => {
    expect(refused("study", null, ctx("voice", false)).result).toEqual({ ok: false, refusal: "needs_name", tool: "study" });
    expect(refused("study", { app: "sketch" }, ctx("button", false)).result).toEqual({ ok: false, refusal: "needs_click", tool: "study" });
  });

  it("bad_args: not a plain object, wrong app, request not a string, step not one of the tool's steps", () => {
    const bad: [string, unknown][] = [
      ["null", null],
      ["undefined", undefined],
      ["a string", "study"],
      ["a number", 5],
      ["true", true],
      ["an array", [{ app: "study" }]],
      ["an empty array", []],
      ["a function", () => ({})],
      ["app sketch", { app: "sketch" }],
      ["app Study (case)", { app: "Study" }],
      ["app a number", { app: 5 }],
      ["app null", { app: null }],
      ["request a number", { app: "study", request: 5 }],
      ["request null", { request: null }],
      ["request an object", { request: { text: "x" } }],
      ["request an array", { request: ["x"] }],
      ["step unknown", { step: "nope" }],
      ["step another tool's", { step: "game_plan" }],
      ["step a number", { step: 5 }],
      ["step a prototype key", { step: "constructor" }],
      ["step __proto__", { step: "__proto__" }],
    ];
    for (const [what, args] of bad) {
      for (const via of VIAS) {
        const o = refused("study", args, ctx(via));
        expect(o.result, `${what} via ${via}`).toEqual({ ok: false, refusal: "bad_args", tool: "study" });
        expect(o.calls, `${what}: handler not called`).toEqual([]);
        expect(o.marks.length, `${what}: one mark`).toBe(1);
        expect(o.marks[0].data).toMatchObject({ tool: "study", via, status: "bad_args" });
      }
    }
  });

  it("no_handler: a known tool with no handler in the host (the other five tools in B1, or an empty host)", () => {
    for (const t of TOOLS.filter((x) => x.id !== "study")) {
      const o = refused(t.id, {}, ctx("typed"));
      expect(o.result, t.id).toEqual({ ok: false, refusal: "no_handler", tool: t.id });
      expect(o.calls, `${t.id}: the study handler is not called for another tool`).toEqual([]);
      expect(o.marks[0].data).toMatchObject({ tool: t.id, via: "typed", status: "no_handler" });
    }
    const o = refused("study", { app: "study" }, ctx("button"), {});
    expect(o.result).toEqual({ ok: false, refusal: "no_handler", tool: "study" });
    expect(o.marks.length).toBe(1);
    expect(o.marks[0].data).toMatchObject({ status: "no_handler" });
  });

  it("the args check comes before the handler check: bad args with no handler say bad_args", () => {
    expect(runTool({}, "study", { app: "sketch" }, ctx("button"))).toEqual({ ok: false, refusal: "bad_args", tool: "study" });
  });

  it("a refusal result has exactly the keys ok, refusal and tool", () => {
    const r = runTool({}, "nope", {}, ctx("typed"));
    expect(Object.keys(r).sort()).toEqual(["ok", "refusal", "tool"]);
  });
});

describe("T1 runTool: success calls the handler exactly once and returns the step", () => {
  it("every way in with sure true reaches the handler once with the same args and ctx, and the first step is open_study", () => {
    for (const via of VIAS) {
      for (const args of [{}, { app: "study" }, { app: "study", request: "" }, { app: "study", request: "make flashcards for chapter 3" }, { request: "x" }]) {
        const r = recorder();
        const c = ctx(via, true, via === "voice");
        const out = runTool(r.host, "study", args, c, r.mark);
        expect(out, `${via} ${JSON.stringify(args)}`).toEqual({ ok: true, tool: "study", step: "open_study" });
        expect(r.calls.length, `${via}: handler called once`).toBe(1);
        expect(r.calls[0].args).toEqual(args);
        expect(r.calls[0].ctx).toEqual(c);
        expect(r.marks.length, `${via}: one mark`).toBe(1);
        expect(r.marks[0]).toEqual({ name: "tool_run", data: { tool: "study", step: "open_study", via, status: "started" } });
      }
    }
  });

  it("an explicit valid step is returned as given, for every step of the study tool", () => {
    for (const step of STUDY_STEPS) {
      const r = recorder();
      const out = runTool(r.host, "study", { app: "study", step }, ctx("button"), r.mark);
      expect(out, step).toEqual({ ok: true, tool: "study", step });
      expect(r.calls.length, step).toBe(1);
      expect(r.marks[0].data, step).toEqual({ tool: "study", step, via: "button", status: "started" });
    }
  });

  it("the mark is optional", () => {
    const r = recorder();
    expect(runTool(r.host, "study", {}, ctx("typed"))).toEqual({ ok: true, tool: "study", step: "open_study" });
    expect(r.calls.length).toBe(1);
  });

  it("a mark carries labels only: never the args, never the student's words", () => {
    for (const c of [ctx("voice"), ctx("route"), ctx("typed", false), ctx("button")]) {
      const r = recorder();
      runTool(r.host, "study", { app: "study", request: SECRET }, c, r.mark);
      runTool(r.host, "study", { app: "sketch", request: SECRET }, c, r.mark);
      runTool(r.host, SECRET, { request: SECRET }, c, r.mark);
      for (const m of r.marks.slice(0, 2)) {
        expect(Object.keys(m.data).sort()).toEqual(["status", "step", "tool", "via"]);
        expect(JSON.stringify(m)).not.toContain("professor");
      }
      expect(r.marks.length, "one mark per call").toBe(3);
    }
  });

  it("the handler is called with the caller's own args object, and runTool does not change it", () => {
    const r = recorder();
    const args = { app: "study", request: "teach me chapter 3", step: "make_study_set" };
    const before = JSON.stringify(args);
    runTool(r.host, "study", args, ctx("route"), r.mark);
    expect(JSON.stringify(args)).toBe(before);
    expect(r.calls[0].args).toEqual(args);
  });
});

describe("T1 runTool: a handler that throws", () => {
  it("the error propagates, the handler ran once, and the call was marked 'started' once", () => {
    const marks: Mark[] = [];
    let ran = 0;
    const host: ToolHost = {
      study: () => {
        ran++;
        throw new Error("kit blew up");
      },
    };
    expect(() => runTool(host, "study", { app: "study" }, ctx("button"), (n, d) => void marks.push({ name: n, data: d }))).toThrow("kit blew up");
    expect(ran).toBe(1);
    expect(marks.map((m) => m.data.status)).toEqual(["started"]);
  });
});

describe("T6: steps data (kept green from B0, and the new first step)", () => {
  it("no step of any tool writes d2l or submits anything", () => {
    for (const t of TOOLS) {
      expect(t.submits, `${t.id} submits`).toBe(false);
      for (const s of t.steps) {
        expect(["none", "google_doc", "calendar"], `${t.id}.${s.name} writes`).toContain(s.writes);
        expect(JSON.stringify(s).toLowerCase(), `${t.id}.${s.name}`).not.toMatch(/d2l|submit/);
      }
    }
  });

  it("every step that needs a click is a step of the study guide or the planner, and the study guide's one is guide_to_docs", () => {
    const clicks = TOOLS.flatMap((t) => t.steps.filter((s) => s.needs === "click").map((s) => `${t.id}.${s.name}`));
    expect(clicks).toEqual(["study.guide_to_docs", "planner.add_to_calendar", "planner.export_ics"]);
  });

  it("open_study opens the kit and writes nothing outside Milo", () => {
    const s = toolById("study")!.steps.find((x) => x.name === "open_study");
    expect(s).toEqual({ name: "open_study", writes: "none", needs: "none" });
  });

  // SPEC GAP (see the report): SPEC.md T6 says "`needs: click` steps run only from via button or home with sure true", but
  // runTool's own check list has no rule for it: only `sure` and the step's name are checked, and a click step from "voice"
  // with sure true would reach the handler. Not tested until the spec says which refusal it is.
  it.todo("a step with needs 'click' (study.guide_to_docs) is refused from typed, voice and route even with sure true; the spec names no refusal for it");
});
