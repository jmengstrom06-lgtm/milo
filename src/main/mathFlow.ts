// The calculator check around a lesson and around "do part B for me": what happens after checkMath answers. Moved
// here unchanged from src/main/main.ts (lookFull and the fast look's finish; for milo:part-do, the text the
// calculator gets and the line he adds) so the app and the headless Milo the fake student talks to
// (evals/student/milo.ts) run the very same steps and can't drift apart.
// No Electron here: the caller hands in its own lesson call (teachFromScreen with its picture and hints).
import type { TeachResult } from "./brain";
import { checkMath, isQuantitative, mathNote, type MathVerdict } from "./mathcheck";

type Step = { say: string; write: string };
type Lesson = { ok: true; data: TeachResult };
type Teach = (request: string) => Promise<Lesson | { ok: false; text: string }>;

/** What the lesson call is asked when the calculator disagrees: re-work it with the computed value. (pure) */
export const mathRedoRequest = (request: string, computed: number[], answer: string) =>
  `${request}\n(A calculator check of this problem computed ${computed.join(", ")} for the final answer, which doesn't match "${answer}". Re-work it carefully. If the calculator is right, fix your steps and answer.)`;

/** The quantitative lessons get the check (pure). */
const checkable = (L: TeachResult) => !!(L.found && L.answer && isQuantitative(`${L.topic} ${L.steps.map((s) => s.write).join(" ")}`, L.answer));
const verdict = (L: TeachResult, jpeg: string | undefined): Promise<MathVerdict> =>
  checkMath(`${L.topic}. ${L.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, L.answer, jpeg, undefined, String(L.problem_text ?? "")).catch(() => ({ status: "unchecked" as const }));

/** main.ts lookFull: work the answer out in code before saying it. Wrong? Redo it once with the computed value (the
 *  redo replaces the lesson). Not confirmed (couldn't check, or the redo still disagrees): he says so, in the lesson
 *  itself (RC4). */
export async function checkLessonMath(lesson: Lesson, request: string, jpeg: string | undefined, redo: Teach): Promise<Lesson> {
  const L = lesson.data;
  if (!checkable(L)) return lesson;
  const v = await verdict(L, jpeg);
  if (v.status === "mismatch" && v.computed) {
    const r = await redo(mathRedoRequest(request, v.computed, L.answer));
    if (r.ok && r.data.found) lesson = r;
  }
  const note = mathNote(v, lesson.data.answer);
  if (note) lesson = { ...lesson, data: { ...lesson.data, steps: [...lesson.data.steps, note], summary: [lesson.data.summary, note.say].filter(Boolean).join(" ") } };
  return lesson;
}

/** The fast look's finish: he is already talking, so a fix is said as one more line, never a silent swap. Returns
 *  the lesson (answer and summary fixed) and the lines to add. */
export async function checkStreamedMath(L: TeachResult, request: string, jpeg: string | undefined, redo: Teach): Promise<{ lesson: TeachResult; extra: Step[] }> {
  const extra: Step[] = [];
  if (!checkable(L)) return { lesson: L, extra };
  const v = await verdict(L, jpeg);
  let fixed = false;
  if (v.status === "mismatch" && v.computed) {
    const r = await redo(mathRedoRequest(request, v.computed, L.answer));
    if (r.ok && r.data.found && r.data.answer && !mathNote(v, r.data.answer)) {
      fixed = true;
      extra.push({ say: "Quick fix: my calculator check caught a slip, so the final answer changed. The corrected one is in your notebook.", write: `Corrected answer: ${r.data.answer}` });
      L = { ...L, answer: r.data.answer, summary: r.data.summary || L.summary };
    }
  }
  const note = fixed ? null : mathNote(v, L.answer);
  if (note) {
    extra.push(note);
    L = { ...L, summary: [L.summary, note.say].filter(Boolean).join(" ") };
  }
  return { lesson: L, extra };
}

/** What he adds to a part whose answer the calculator could not check. */
export const PART_UNCHECKED = "I couldn't double-check that one with my calculator, so check the last number yourself.";
/** What the calculator is given for one part (main.ts milo:part-do). (pure) */
export const partCheckText = (topic: unknown, problem: string, part: string, steps: Step[]) => `${topic ?? ""}\n${problem}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`;

/** milo:part-do's check, for the headless Milo: always the calculator (Dec 8 to 9: a shortcut that let a part's
 *  answer stand on its lesson's check handed over wrong answers as checked; it is gone). steps = null: a mismatch
 *  (or no steps), so the caller looks again the full way, never a wrong answer said as checked. Could not be
 *  checked: he says so, as a lesson does. main.ts milo:part-do runs the same three lines with the same text and
 *  line from here; its own copy of them stays in the handler, where tests/lessonLine.test.ts pins them. */
export async function checkPartMath(topic: unknown, problem: string, part: string, steps: Step[], answer: string): Promise<{ status: MathVerdict["status"]; steps: Step[] | null }> {
  const v = await checkMath(partCheckText(topic, problem, part, steps), answer, undefined, undefined, problem).catch(() => ({ status: "unchecked" as const }));
  if (v.status === "mismatch" || !steps.length) return { status: v.status, steps: null };
  return { status: v.status, steps: v.status === "unchecked" ? [...steps, { say: PART_UNCHECKED, write: "" }] : steps };
}
