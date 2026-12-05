import { describe, expect, it, vi } from "vitest";

// Real use, Dec 3 2026: every "check my paper" ask streamed its plan with tool_choice {type:"tool"}, the
// newest models refused it (Supabase: /milo/claude 400 x3, log: docwork stream_fallback "stream failed (400)"),
// so edits never showed live and the first answer took 47s. A forced tool choice must never leave the app.

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" } }));
import { safeToolChoice } from "../src/main/gateway";

describe("no forced tool choice is ever sent", () => {
  it('turns {type:"tool"} into auto, with a rule to call that tool', () => {
    const out = safeToolChoice({ system: "You edit docs.", tools: [{ name: "doc_plan" }], tool_choice: { type: "tool", name: "doc_plan" }, messages: [] });
    expect(out.tool_choice).toEqual({ type: "auto" });
    expect(JSON.stringify(out.system)).toContain("doc_plan");
  });
  it('turns {type:"any"} into auto', () => {
    expect(safeToolChoice({ tool_choice: { type: "any" }, messages: [] }).tool_choice).toEqual({ type: "auto" });
  });
  it("keeps a block system prompt's blocks and adds the rule last", () => {
    const out = safeToolChoice({ system: [{ type: "text", text: "a", cache_control: { type: "ephemeral" } }], tool_choice: { type: "tool", name: "t" } });
    const sys = out.system as { text: string; cache_control?: unknown }[];
    expect(sys[0]).toEqual({ type: "text", text: "a", cache_control: { type: "ephemeral" } });
    expect(sys[sys.length - 1].text).toContain("t tool");
  });
  it("leaves auto and no tool choice alone, and never changes the original", () => {
    const auto = { tool_choice: { type: "auto" }, system: "x" };
    expect(safeToolChoice(auto)).toEqual(auto);
    const body = { system: "x", tool_choice: { type: "tool", name: "t" } };
    safeToolChoice(body);
    expect(body.tool_choice).toEqual({ type: "tool", name: "t" });
  });
});
