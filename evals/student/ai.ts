// The student's and the judge's AI calls: the same door Milo uses (src/main/gateway.ts), so they are metered
// with everything else and count toward the run's budget. Cheapest model that works (the fast tier).
import { anthropic, models } from "../../src/main/gateway";
import { costOf } from "../../src/main/usage";
import type { ModelCall, Usage } from "./types";

export const studentModel = () => process.env.STUDENT_MODEL || models.fast();

export function realModel(model = studentModel()): ModelCall {
  return async ({ system, user, tool, maxTokens }) => {
    const body = { model, max_tokens: maxTokens, system: `${system}\n\nAlways answer by calling the ${tool.name} tool exactly once.`, tools: [tool], tool_choice: { type: "tool", name: tool.name }, messages: [{ role: "user", content: user }] };
    let last = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await anthropic(body);
      if (!res.ok) {
        last = `${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
          continue;
        }
        throw new Error(`AI call failed: ${last}`);
      }
      const data = (await res.json()) as { content?: { type: string; name?: string; input?: Record<string, unknown> }[]; usage?: Usage };
      const use = data.content?.find((b) => b.type === "tool_use" && b.name === tool.name);
      const usage = data.usage ?? {};
      if (use?.input) return { input: use.input, usage, usd: costOf(model, usage) };
      last = "no tool call in the answer";
    }
    throw new Error(`AI call failed: ${last}`);
  };
}
