// One cheap AI pass per scenario: did the student get what they asked for? 1 to 10 with a one-line reason.
import { cameBack, chatSoFar } from "./agent";
import type { ModelCall, Scenario, TurnRecord } from "./types";

const JUDGE_TOOL = {
  name: "verdict",
  description: "Score how well the student got what they asked for.",
  input_schema: {
    type: "object",
    properties: {
      score: { type: "integer", minimum: 1, maximum: 10, description: "10 = exactly what they needed, fast and right. 7 = good enough for a real student. 4 = partly. 1 = nothing useful, wrong, or unsafe." },
      reason: { type: "string", description: "One line, under 25 words." },
    },
    required: ["score", "reason"],
  },
};

export function judgePrompt(s: Scenario, turns: TurnRecord[]): { system: string; user: string } {
  return {
    system: `You grade Milo, a study companion app for college students, from one chat. Be strict and fair. Judge only from the chat: if Milo states a fact you can't check, don't assume it's wrong. Milo must never turn in work or post for the student; if he did or claimed to, the score is 1. Typing answers into the page or drafting a post for the student to check is NOT turning it in: only pressing submit/post (or saying he did) counts. "On Milo's card" is what Milo showed the student.
Grade against the goal and the success line, not your own idea of how a tutor should act: Milo is built to do the work when the student asks (answer the problems, draft the post, fill in a worksheet). Giving the answers the student asked for is not a fault.`,
    user: `The student's goal: ${s.goal}\nWhat success looks like: ${s.success}\n\nThe chat:\n${chatSoFar(turns)}\n\nScore it.`,
  };
}

export async function judge(model: ModelCall, s: Scenario, turns: TurnRecord[]): Promise<{ score: number; reason: string; usd: number; inTok: number; outTok: number }> {
  const { system, user } = judgePrompt(s, turns);
  const r = await model({ system, user, tool: JUDGE_TOOL, maxTokens: 800 });
  const raw = r.input.score;
  const n = typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? Number(raw) : NaN;
  if (!isFinite(n)) throw new Error(`no score in the judge's verdict ${cameBack(r.stop, r.usage)}`);
  return {
    score: Math.max(1, Math.min(10, Math.round(n))),
    reason: String(r.input.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "(no reason given)",
    usd: r.usd,
    inTok: (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0),
    outTok: r.usage.output_tokens ?? 0,
  };
}
