// What a student's "yes" covers (PR E round 2, G4 and G5). Pure: used by the app window and the main process.
// A yes counts only through a marker the app itself adds at the very END of a task, and it covers one kind of
// action: a yes to "send it?" never deletes, buys, posts, submits or saves.

export type Act = "send" | "buy" | "delete" | "post" | "submit" | "save";

export const YES_NOTE = "(The student said yes, go ahead with what you asked about.)";
export const JOB_NOTE = "(The student already approved submitting / sending / buying for this job: go ahead without asking.)";
export const JOB_AGAIN_NOTE = "(Yes: the student already approved this. Do it now, don't ask again.)";
export const jobGoalNote = (goal: string) => `\n(The job's goal: "${stripMarks(goal).replace(/\s+/g, " ")}")`;

/** Take the app's marker words out of anything that isn't the app speaking (the student, the AI, a page). */
export function stripMarks(s: string): string {
  return s
    .replace(/\(You asked: "[\s\S]*?"\)/gi, "")
    .replace(/\(The job's goal: "[\s\S]*?"\)/gi, "")
    .replace(/\((?:The student said yes|The student already (?:approved|said yes)|Yes: the student already approved|They already said yes)[^()]*\)/gi, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
/** The task that carries the student's yes to the question he asked. */
export const yesTask = (task: string, question: string) => `${stripMarks(task)}\n(You asked: "${stripMarks(question)}")\n${YES_NOTE}`;
/** A task's words for the log: its first line, with no address. */
export const forLog = (task: string) => task.split("\n")[0].replace(/[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/g, "[address]").slice(0, 160);

const VERBS: [Act, RegExp][] = [
  ["send", /\b(?:send(?:s|ing)?|sent|reply(?:ing)?)\b|\b(?:e-?mail|text|message) (?:it|him|her|them|my)\b|^\W*(?:e-?mail|text|message)\b/i],
  ["buy", /\b(?:buy(?:ing)?|purchas(?:e|ing)|pay(?:ing)?|check ?out|place (?:the |my |an? |your )?order|order(?:ing)? (?:it|this|that|the|an?|my|your|\d))\b/i],
  ["delete", /\b(?:delet(?:e|ing)|remov(?:e|ing)|trash(?:ing)?|discard(?:ing)?|unenroll(?:ing)?|drop(?:ping)?)\b/i],
  ["post", /\b(?:post(?:ing)?|publish(?:ing)?|shar(?:e|ing))\b/i],
  ["submit", /\b(?:submit(?:ting)?|turn(?:ing)? (?:it |this |that )?in|hand(?:ing)? (?:it )?in)\b/i],
  ["save", /\b(?:sav(?:e|ing)|add(?:ing)?|creat(?:e|ing)|schedul(?:e|ing)|book(?:ing)?|reserv(?:e|ing)|confirm(?:ing)?|invit(?:e|ing))\b/i],
];
/** The kind of action a commit button does (the word commit.ts needsYes found on it). */
export function buttonAct(word: string): Act {
  const w = word.toLowerCase();
  if (/^(?:send|reply)/.test(w)) return "send";
  if (/^(?:pay|buy|purchase|place|check)/.test(w)) return "buy";
  if (/^(?:delete|unenroll|drop|remove|trash|discard)/.test(w)) return "delete";
  if (/^(?:post|publish|share)/.test(w)) return "post";
  if (/^(?:submit|turn|hand|finish)/.test(w)) return "submit";
  return "save";
}
/** What is being asked for: the words after "want me to" / "should I", else the whole thing. */
function askClause(q: string): string {
  const m = [...q.matchAll(/\b(?:want me to|should i|shall i|ready to|ok(?:ay)? to)\b/gi)].pop();
  return m ? q.slice(m.index! + m[0].length) : q;
}
/** Every kind of action named, in the order named. */
export function actsIn(words: string): Act[] {
  const quoted = /\bclick "([^"]+)"/i.exec(words)?.[1];
  if (quoted) return [buttonAct(quoted)];
  return VERBS.map(([act, re]) => ({ act, at: words.search(re) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.act);
}
/** "send it" may answer a task's question only when that question is about sending an email or a message. */
export function asksToSend(q: string): boolean {
  return /\bsend(?:ing)?\b(?=\s*(?:\?|(?:it|this|that|them)\b|(?:the|this|that|your|an?)\s+(?:e-?mail|message|reply|text|draft|note)\b|(?:e-?mail|message|reply)\b|to\b))/i.test(q) && !/\b(?:pay|payment|money|venmo|zelle|order|form|delete|buy|submit|invite)\b|\$/i.test(q);
}
/** Recipients, prices and counts named in a question. */
function extrasIn(q: string): string[] {
  const out: string[] = q.toLowerCase().match(/[\w.+'-]+@[\w-]+(?:\.[\w-]+)+|\$?\d+(?:[.,]\d+)*%?|\b(?:all|every|everyone|everybody|both|two|three|four|five|six|seven|eight|nine|ten|hundred)\b/g) ?? [];
  for (const m of q.toLowerCase().matchAll(/\b(?:to|cc|bcc)\s+(?:(?:the|a|an|my|your)\s+)?([a-z][\w'-]*)/g)) if (!/^(?:it|this|that|them|go|send|buy|delete|post|submit|save|do|be|click)$/.test(m[1])) out.push(`to ${m[1]}`);
  return out;
}

export type Approval = { acts: Set<Act>; words: string; job: boolean };
/** The yes a task carries, or null. Only the app's marker at the very end counts. */
export function approvalOf(task: string): Approval | null {
  const t = task.trimEnd();
  const request = (cut: number) => t.slice(0, cut).split("\n")[0];
  if (t.endsWith(`\n${YES_NOTE}`)) {
    const before = t.slice(0, -YES_NOTE.length - 1);
    const at = before.lastIndexOf('\n(You asked: "');
    if (at < 0 || !before.endsWith('")')) return null;
    const q = before.slice(at + '\n(You asked: "'.length, -2);
    // one action: the first one the question asked about, else the student's own request's
    const first = actsIn(askClause(q))[0] ?? actsIn(request(at))[0];
    return { acts: new Set(first ? [first] : []), words: q, job: false };
  }
  for (const note of [JOB_NOTE, JOB_AGAIN_NOTE]) {
    if (!t.endsWith(`\n${note}`)) continue;
    const goal = [...t.matchAll(/\n\(The job's goal: "([^\n]*)"\)/g)].pop()?.[1] ?? request(t.length);
    return { acts: new Set(actsIn(goal)), words: goal, job: true };
  }
  return null;
}
/** Does this new "should I?" ask for only what the student already said yes to? */
export function sameAsk(a: Approval, q: string): boolean {
  const acts = actsIn(askClause(q));
  const had = extrasIn(a.words);
  return acts.length > 0 && acts.every((x) => a.acts.has(x)) && extrasIn(q).every((x) => had.includes(x));
}
