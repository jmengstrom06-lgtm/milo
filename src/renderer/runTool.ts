// The one shared call every door of a tool goes through (slice B1: the study kit). Pure and synchronous: no React, no
// window, no IPC, no timers. It checks, in a fixed order, then calls the tool's handler exactly once. It never decides
// trust (the caller passes `sure`) and it owns no student-facing text: a door that gets a refusal logs the mark and returns.
import { toolById, type ToolId } from "../main/toolRegistry";

export type RunVia = "button" | "typed" | "voice" | "route" | "home";
export type RunCtx = { via: RunVia; sure: boolean; spoken: boolean };
export type RunRefusal = "unknown_tool" | "no_handler" | "bad_args" | "needs_name" | "needs_click";
export type RunResult = { ok: true; tool: string; step: string } | { ok: false; refusal: RunRefusal; tool: string };
export type ToolHandler = (args: Record<string, unknown>, ctx: RunCtx) => void;
export type ToolHost = Partial<Record<ToolId, ToolHandler>>;
/** Labels only (tool, step, via, status): never the args, never the student's words. */
export type ToolMark = (name: "tool_run", data: { tool: string; step: string; via: RunVia; status: "started" | RunRefusal }) => void;

const isPlain = (x: unknown): x is Record<string, unknown> => {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
};

export function runTool(host: ToolHost, id: string, args: unknown, ctx: RunCtx, mark?: ToolMark): RunResult {
  const tool = toolById(id);
  const refuse = (refusal: RunRefusal, step: string): RunResult => {
    mark?.("tool_run", { tool: id, step, via: ctx.via, status: refusal });
    return { ok: false, refusal, tool: id };
  };
  if (!tool) return refuse("unknown_tool", "");
  const first = tool.steps[0].name;
  const named = isPlain(args) && typeof args.step === "string" ? tool.steps.find((s) => s.name === args.step) : undefined;
  const stepLabel = named ? named.name : first;
  if (!isPlain(args)) return refuse("bad_args", stepLabel);
  if (args.app !== undefined && args.app !== "study") return refuse("bad_args", stepLabel);
  if (args.request !== undefined && typeof args.request !== "string") return refuse("bad_args", stepLabel);
  if (args.step !== undefined && !named) return refuse("bad_args", stepLabel);
  const step = named ?? tool.steps[0];
  if (step.needs === "ask" && ctx.sure !== true) return refuse("needs_name", step.name);
  if (step.needs === "click" && !((ctx.via === "button" || ctx.via === "home") && ctx.sure === true)) return refuse("needs_click", step.name);
  const handler = Object.prototype.hasOwnProperty.call(host, id) ? host[id as ToolId] : undefined;
  if (typeof handler !== "function") return refuse("no_handler", step.name);
  mark?.("tool_run", { tool: id, step: step.name, via: ctx.via, status: "started" });
  handler(args, ctx);
  return { ok: true, tool: id, step: step.name };
}
