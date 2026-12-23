// What an exam is called, and what is said after it. Pure, no imports that run: the window uses it too.
import type { Estimate } from "./studyPlan";

/** "Marketing midterm", "Marketing Exam 2": the exam's name after the class's. "Biology Midterm 2" says it already. */
export function examCalled(className: string, exam: string): string {
  const said = className.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 3 && exam.toLowerCase().includes(w));
  if (said) return exam;
  return `${className} ${/^(?:mid-?term|final)(?: exam)?(?: \d+)?$|^(?:exam|test)$/i.test(exam) ? exam.toLowerCase() : exam}`.trim();
}
export const inDays = (days: number): string => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

/** What was said and what came. */
export function scoreWords(said: Estimate, score: number | "skipped"): string {
  if (score === "skipped") return "No problem.";
  return said ? `I said ${said.low} to ${said.high}. You got ${score}.` : `You got ${score}. Thanks for telling me.`;
}
