// The student's and the judge's AI calls: the same door Milo uses (src/main/gateway.ts), so they are metered
// with everything else and count toward the run's budget. Cheapest model that works (the fast tier).
// Replies are read the way the app reads them (src/main/brain.ts toolInput + unwrapJsonFields): a tool call, or
// JSON written as text. A tool call missing a required field (cut off at the token limit) is never the answer:
// it is asked again with more room.
import { toolInput, unwrapJsonFields } from "../../src/main/brain";
import { anthropic, models } from "../../src/main/gateway";
import { costOf } from "../../src/main/usage";
import type { ModelCall, Usage } from "./types";

// The harness models (never Milo's own): HARNESS_MODEL sets the fake student and the judge, HARNESS_JUDGE_MODEL
// the judge alone. Unset = exactly as before (STUDENT_MODEL, else Milo's fast tier). Switch the judge only after
// `npm run eval:calibrate-judge` agrees with the current judge on 90%+ of real transcripts
// (docs/engineering/AI_TEST_COSTS.md).
export const studentModel = (env: Record<string, string | undefined> = process.env) => env.HARNESS_MODEL || env.STUDENT_MODEL || models.fast();
export const judgeModel = (env: Record<string, string | undefined> = process.env) => env.HARNESS_JUDGE_MODEL || studentModel(env);

type Tool = { name: string; description: string; input_schema: Record<string, unknown> };
type Schema = { properties?: Record<string, { type?: string | string[] }>; required?: string[] };

/** The least room a harness answer gets (CI: answers cut off at 200 and 300), and the most a retry asks for. */
export const MIN_TOKENS = 700;
const MAX_TOKENS = 2000;

/** A tool answer as the model may hand it back: as asked, nested under the tool's own name, or as a JSON string
 *  under it ({ verdict: '{"score": 8}' }). JSON strings in list/object fields are unwrapped by the app's own rule.
 *  (pure) */
export function toolAnswer(input: Record<string, unknown>, tool: Tool): Record<string, unknown> {
  const props = (tool.input_schema as Schema).properties ?? {};
  let out: Record<string, unknown> = { ...(input ?? {}) };
  if (!(tool.name in props) && tool.name in out) {
    // (the app's unwrapJsonFields, with the tool's name as one object field)
    const wrapped = unwrapJsonFields({ ...out }, { properties: { [tool.name]: { type: "object", properties: props } } });
    const inner = wrapped[tool.name];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) out = { ...(inner as Record<string, unknown>) };
  }
  return unwrapJsonFields(out, tool.input_schema);
}

/** The required fields that are missing, or not a number where the schema wants one. (An empty string is an
 *  answer: the student's "done" turn has an empty message. So is no message at all when done is true: the student
 *  tool says "Then message is empty", so { done: true } is a whole answer, never a cut-off one.) (pure) */
export function missingFields(input: Record<string, unknown>, schema: Record<string, unknown>): string[] {
  const s = schema as Schema;
  return (s.required ?? []).filter((k) => {
    if (k === "message" && input.done === true) return false;
    const v = input[k];
    if (v === undefined || v === null) return true;
    const t = s.properties?.[k]?.type;
    const types = Array.isArray(t) ? t : t ? [t] : [];
    if ((types.includes("integer") || types.includes("number")) && !types.includes("string")) return (typeof v === "string" && !v.trim()) || !Number.isFinite(Number(v));
    return false;
  });
}

/** Fields that only explain an answer (the judge's one-line reason). Missing on the first tries, the answer may be
 *  cut off, so it is asked again with more room; still missing on the last try, the answer is taken without it
 *  (the caller writes "(no reason given)"). The answer itself (a score) is never made up. */
export const EXPLAINS = new Set(["reason"]);

type Reply = { content?: { type: string; text?: string; name?: string; input?: unknown }[]; usage?: Usage; stop_reason?: string };

export function realModel(model = studentModel()): ModelCall {
  return async ({ system, user, tool, maxTokens }) => {
    let room = Math.max(maxTokens, MIN_TOKENS);
    let last = "";
    let shape = "";
    let spent = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const body = { model, max_tokens: room, system: `${system}\n\nAlways answer by calling the ${tool.name} tool exactly once.`, tools: [tool], tool_choice: { type: "tool", name: tool.name }, messages: [{ role: "user", content: user }] };
      const res = await anthropic(body);
      if (!res.ok) {
        last = `${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
          continue;
        }
        throw new Error(`AI call failed: ${last}`);
      }
      const data = (await res.json()) as Reply;
      const usage = data.usage ?? {};
      spent += costOf(model, usage);
      const blocks = data.content ?? [];
      // the shape of the reply, never its words: what the next CI run shows when nothing usable came back
      shape = `stop_reason ${data.stop_reason ?? "?"}, blocks [${blocks.map((b) => b.type).join(", ") || "none"}]`;
      const raw = toolInput<Record<string, unknown>>(blocks, tool.name);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const input = toolAnswer(raw, tool);
        const missing = missingFields(input, tool.input_schema);
        if (!missing.length || (attempt === 2 && missing.every((k) => EXPLAINS.has(k)))) return { input, usage, usd: spent };
        last = `the ${tool.name} answer was missing ${missing.join(", ")}`;
      } else last = "no tool call in the answer";
      room = Math.min(MAX_TOKENS, room * 2); // most likely cut off at the limit: the next try gets more room
    }
    console.warn(`[harness ai] no usable ${tool.name} answer from ${model} after 3 tries: ${last} (${shape || "no reply"})`);
    throw new Error(`AI call failed: ${last}${shape ? ` (${shape})` : ""}`);
  };
}
