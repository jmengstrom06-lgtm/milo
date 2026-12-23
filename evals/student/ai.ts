// The student's and the judge's AI calls: the same door Milo uses (src/main/gateway.ts), so they are metered
// with everything else and count toward the run's budget. Cheapest model that works (the fast tier).
import { anthropic, models } from "../../src/main/gateway";
import { costOf } from "../../src/main/usage";
import { cameBack } from "./agent";
import type { ModelCall, Usage } from "./types";

// The harness models (never Milo's own): HARNESS_MODEL sets the fake student and the judge, HARNESS_JUDGE_MODEL
// the judge alone. Unset = exactly as before (STUDENT_MODEL, else Milo's fast tier). Switch the judge only after
// `npm run eval:calibrate-judge` agrees with the current judge on 90%+ of real transcripts
// (docs/engineering/AI_TEST_COSTS.md).
export const studentModel = (env: Record<string, string | undefined> = process.env) => env.HARNESS_MODEL || env.STUDENT_MODEL || models.fast();
export const judgeModel = (env: Record<string, string | undefined> = process.env) => env.HARNESS_JUDGE_MODEL || studentModel(env);

export function realModel(model = studentModel()): ModelCall {
  return async ({ system, user, tool, maxTokens }) => {
    const body = { model, system: `${system}\n\nAlways answer by calling the ${tool.name} tool exactly once.`, tools: [tool], tool_choice: { type: "tool", name: tool.name }, messages: [{ role: "user", content: user }] };
    let last = "";
    let room = maxTokens; // doubled after an answer the token limit cut off (the same request would be cut again)
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await anthropic({ ...body, max_tokens: room });
      if (!res.ok) {
        last = `${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
          continue;
        }
        throw new Error(`AI call failed: ${last}`);
      }
      const data = (await res.json()) as { content?: { type: string; name?: string; input?: Record<string, unknown> }[]; usage?: Usage; stop_reason?: string };
      const use = data.content?.find((b) => b.type === "tool_use" && b.name === tool.name);
      const usage = data.usage ?? {};
      const cut = data.stop_reason === "max_tokens";
      if (use?.input && !(cut && Object.keys(use.input).length === 0)) return { input: use.input, usage, usd: costOf(model, usage), stop: data.stop_reason };
      last = `${use?.input ? "empty tool call" : "no tool call"} in the answer ${cameBack(data.stop_reason, usage)}`;
      if (cut) room *= 2;
    }
    throw new Error(`AI call failed: ${last}`);
  };
}
