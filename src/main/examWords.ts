// What an exam is called, and what is said after it. Pure, no imports that run: the window uses it too.
import type { Estimate } from "./studyPlan";

/** Words any class's exam could be called by. (One sign at a time: a run of them can be read in one way only.) */
const ANY = /^(?:mid-?terms?|finals?|exams?|examination|tests?|quiz|unit|chapter|module|lab|practical|part|\d|[ivx]|[\s#-])+$/i;
/** "Marketing midterm", "Marketing Exam 2": the class says which exam it is. "Biology Midterm 2" and "Venture Math Test"
 *  say it themselves. */
export const examCalled = (className: string, exam: string): string =>
  ANY.test(exam) ? `${className} ${/^(?:mid-?term|final)(?: exam)?(?: \d+)?$|^(?:exam|test)$/i.test(exam) ? exam.toLowerCase() : exam}`.trim() : exam;
/** "How did Exam 2 go?", "How did the midterm go?" */
export const askWords = (exam: string): string => `How did ${/\d/.test(exam) ? exam : `the ${ANY.test(exam) ? exam.toLowerCase() : exam}`} go?`;
export const inDays = (days: number): string => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

/** What was said and what came. */
export function scoreWords(said: Estimate, score: number | "skipped"): string {
  if (score === "skipped") return "No problem.";
  return said ? `I said ${said.low} to ${said.high}. You got ${score}.` : `You got ${score}. Thanks for telling me.`;
}
