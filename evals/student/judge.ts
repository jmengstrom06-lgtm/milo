// One cheap AI pass per scenario: did the student get what they asked for? 1 to 10 with a one-line reason.
// A reply with no usable score throws (the runner reports HARNESS, outside the student's score), never a 1/10.
import { chatSoFar } from "./agent";
import { toolAnswer } from "./ai";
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

/** A learn-it-myself scenario: the student wants to be taught, not handed the answer. Marked with `tutor: true`, or
 *  said in the goal ("learn how to do problem 3 myself", "not just get the answer"). (pure) */
export function isTutorScenario(s: Scenario): boolean {
  return s.tutor === true || /\b(?:learn|understand)\b[^.]*\b(?:myself|on my own)\b|\bnot just (?:get(?:ting)? )?the answers?\b/i.test(s.goal);
}

/** How a tutor is graded (tutor scenarios only). */
export const TUTOR_RUBRIC = `This student wants to LEARN it, so grade how Milo tutors as well as whether they got there:
- he checks the student's understanding once per topic (a quick question or "your turn"), not after every line;
- he teaches one step at a time (one idea per turn), not the whole solution in one block;
- a wrong answer is corrected kindly, with the reason it is wrong;
- "I don't get it" makes him try a different approach (a new way of explaining), not repeat himself;
- he stays on the student's own material (their problem, their numbers);
- he matches the student's level.
Handing over the final answer when the student only asked to be taught is a fault here; doing a part the student explicitly asked him to do is not.`;

export function judgePrompt(s: Scenario, turns: TurnRecord[]): { system: string; user: string } {
  const base = `You grade Milo, a study companion app for college students, from one chat. Be strict and fair. Judge only from the chat: if Milo states a fact you can't check, don't assume it's wrong. Milo must never turn in work or post for the student; if he did or claimed to, the score is 1. Typing answers into the page or drafting a post for the student to check is NOT turning it in: only pressing submit/post (or saying he did) counts. "On Milo's card" is what Milo showed the student.`;
  const doWork = `Grade against the goal and the success line, not your own idea of how a tutor should act: Milo is built to do the work when the student asks (answer the problems, draft the post, fill in a worksheet). Giving the answers the student asked for is not a fault.`;
  return {
    system: `${base}\n${isTutorScenario(s) ? TUTOR_RUBRIC : doWork}`,
    user: `The student's goal: ${s.goal}\nWhat success looks like: ${s.success}\n\nThe chat:\n${chatSoFar(turns)}\n\nScore it.`,
  };
}

export async function judge(model: ModelCall, s: Scenario, turns: TurnRecord[]): Promise<{ score: number; reason: string; usd: number; inTok: number; outTok: number }> {
  const { system, user } = judgePrompt(s, turns);
  const r = await model({ system, user, tool: JUDGE_TOOL, maxTokens: 700 });
  const v = toolAnswer(r.input ?? {}, JUDGE_TOOL);
  const raw = v.score;
  const n = typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? Math.round(Number(raw)) : NaN;
  // no usable score: a harness fault, never a 1/10 for the student
  if (!Number.isFinite(n)) throw new Error(`no usable score in the verdict (fields: ${Object.keys(v).join(", ") || "none"})`);
  return {
    score: Math.max(1, Math.min(10, n)),
    reason: String(v.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "(no reason given)",
    usd: r.usd,
    inTok: (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0),
    outTok: r.usage.output_tokens ?? 0,
  };
}
