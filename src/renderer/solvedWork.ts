// A finished lesson as a piece of work for Home base (src/main/work.ts), when the student presses Save. Pure.
import type { WorkLine } from "../main/work";

export type Solved = { topic?: string; problem_text?: string; steps: { write?: string; say?: string }[]; answer?: string };
export function solvedLines(l: Solved): WorkLine[] {
  const line = (label: string, answer: string) => ({ label, answer: answer.trim(), filled: false });
  return [
    ...(l.problem_text?.trim() ? [line("The problem", l.problem_text)] : []),
    ...l.steps.map((s, i) => line(`Step ${i + 1}`, s.write?.trim() || s.say || "")),
    ...(l.answer?.trim() ? [line("Answer", l.answer)] : []),
  ].filter((x) => x.answer);
}
export const solvedTitle = (l: Solved) => (l.topic?.trim() || l.problem_text?.trim().split("\n")[0] || "Problem").slice(0, 120);
/** The same problem, looked at again (another way of teaching it), or not. */
export const solvedKey = (l: { steps: unknown } | null | undefined) => (l as Solved | null | undefined)?.problem_text?.trim() ?? "";
