// Work from the student's phone, as it goes in Aevos: what is told to the phone at each moment, read from the same things the
// student would see here (his steps, his words in the chat, what he asks). Pure (tests/phoneRun.test.ts).
import { idOf } from "../../../main/chatShape";
import type { SaysBody, Step } from "../../../main/phoneJobs";
import { sha256, toHex, utf8 } from "../../../main/phoneSeal";
import { IS_IT_REAL } from "../../../main/testWord";
import type { ChatMsg } from "./chats";

export type Run = { id: string; chatId: string; text: string; steps: Step[]; /** when it was sent */ started: number; /** since when his next words count: when it was sent, or their last answer */ from: number; /** he is held: the student used their Mac, or it locked */ held: { id: string; text: string } | null; /** the question that is open, and since when */ asked: { id: string; text: string; at: number } | null; over: boolean; /** Stop came */ stopped: boolean };
export const newRun = (id: string, chatId: string, text: string, now: number): Run => ({ id, chatId, text, steps: [], started: now, from: now, held: null, asked: null, over: false, stopped: false });
export type Now = {
  /** What Milo on THIS Mac wrote in the chat since the job came, as he wrote it. Never the chat itself: a line can come into that from
   *  another device, or from anyone who is signed in as them, and the Mac would sign it as its own word. */
  wrote: ChatMsg[];
  /** he is doing something, anywhere */ busy: boolean;
  /** how long nothing has changed */ quiet: number;
  steps: { text: string; state: string; wait?: true }[];
  /** homework he is filling in */ sweep: { done: number; of: number } | null;
  /** a long computer task, and when it last changed */ job: { status: string; question?: string; at?: number } | null;
  now: number;
};
export const KEEP = "Keep going", STOP = "Stop", SIGNED_IN = "I'm signed in";
const TEST = IS_IT_REAL.split(". ")[1], SETTLE = 3000, NO_ANSWER = 15 * 60e3, NO_WORD = 25 * 60e3;
export const UNHEARD = "I asked you something and didn't hear back, so I stopped there. Answer in the chat when you're ready.";
/** Nothing at all happened for a long time: never "working" for ever, and never "done". */
export const LOST = "I lost track of this one. Look on your Mac to see how far I got.";
/** What he is asking, and what they can tap. null: he isn't asking anything. */
export function askOf(text: string, job: Now["job"]): { text: string; choices: string[] } | null {
  const t = text.trim(), last = t.split(/(?<=[.!?])\s+/).at(-1) ?? "";
  if (t.includes(TEST)) return { text: t, choices: ["It's practice", "My teacher allows it", "It's a real test"] };
  if (job?.status === "needs_you") return { text: job.question || t, choices: ["Yes", "No"] };
  if (/\bsign(?:ed)?[ -]?(?:back )?in\b/i.test(t) && /\b(?:ran out|signed (?:me |you )?out|sign (?:back )?in to|sign in (?:again|first)|need you to sign)\b/i.test(t)) return { text: t, choices: [SIGNED_IN, STOP] };
  if (!/\?["')\]]*$/.test(t)) return job?.status === "stuck" ? { text: job.question || t, choices: [] } : null;
  return { text: t, choices: /^(?:so,? |and )?(?:do|does|did|is|are|was|were|should|shall|can|could|would|will|want|ready|have|has)\b/i.test(last) && !/\bor\b/i.test(last) ? ["Yes", "No"] : [] };
}
const FAILED = /^(?:I (?:couldn't|can't|could not|didn't get an answer)|That didn't work|Something went wrong)/i, STOPPED = /^(?:Okay, I stopped|Stopped)/i;
/** The steps so far, with what is on the page now added at the end. */
export function moreSteps(had: Step[], n: Pick<Now, "steps" | "sweep">): Step[] {
  const out = had.map((x) => ({ ...x }));
  const add = (text: string, key = text) => {
    const l = out.at(-1);
    if (l && (l.text === text || (key !== text && l.text.startsWith(key)))) return void ((l.text = text), (l.state = "doing"));
    if (l) l.state = "done";
    out.push({ text, state: "doing" });
  };
  const fresh = n.steps.filter((s) => !s.wait && s.text.trim()), at = fresh.findIndex((s) => s.text === out.at(-1)?.text);
  for (const s of at >= 0 ? fresh.slice(at) : fresh) if (!out.slice(-12).some((x) => x.text === s.text && x !== out.at(-1))) add(s.text);
  if (n.sweep?.of) add(`Answering your homework: ${n.sweep.done} of ${n.sweep.of}`, "Answering your homework");
  return out.slice(-30);
}
/** What the phone is told now. */
export function sayOf(r: Run, now: Now): SaysBody {
  const n = { ...now, job: now.job && (now.job.at ?? Infinity) >= r.started ? now.job : null }; // (one from before has nothing to do with it)
  r.steps = moreSteps(r.steps, n);
  const at = (state: SaysBody["state"], o: Partial<SaysBody> = {}): SaysBody => ({ state, steps: r.steps.map((s) => ({ ...s, state: state === "working" || s.state !== "doing" ? s.state : state === "failed" ? "failed" : "done" })), question: null, end: "", ...o });
  const end = (state: SaysBody["state"], words: string) => ((r.over = true), at(state, { end: words }));
  if (r.held) return at("asks", { question: { id: r.held.id, text: r.held.text, choices: [KEEP, STOP] } });
  const his = n.wrote.filter((m) => m.role === "milo" && m.at >= r.from - 50), last = his.at(-1) ?? (n.job?.status === "needs_you" && n.job.question && (n.job.at ?? 0) >= r.from ? { role: "milo" as const, text: n.job.question, at: n.job.at! } : undefined);
  if (r.stopped) return n.busy && n.quiet < 10_000 ? at("working") : end("stopped", last && STOPPED.test(last.text) ? last.text : "Okay, I stopped.");
  if (n.quiet > NO_WORD) return end("failed", LOST);
  if (n.busy || n.quiet < SETTLE || !last) return (r.asked = null), at("working");
  const q = askOf(last.text, n.job);
  if (q) {
    const id = `q${toHex(sha256(utf8(JSON.stringify([idOf(last), q.text, r.from])))).slice(0, 24)}`; // (another question, or the same one after an answer, is another one)
    if (r.asked?.id !== id) r.asked = { id, text: q.text, at: n.now };
    if (n.now - r.asked.at > NO_ANSWER) return end("done", UNHEARD);
    return at("asks", { question: { id, ...q } });
  }
  return end(STOPPED.test(last.text) ? "stopped" : FAILED.test(last.text) || n.job?.status === "failed" ? "failed" : "done", last.text);
}
/** The student's answer from the phone, as it is typed here. His question about a test waits only a few minutes here; after that
 *  the whole ask is said again with the answer in it. */
export function answerWords(r: Run, text: string, now: number): string {
  return r.asked?.text.includes(TEST) && now - r.asked.at > 2.5 * 60e3 ? `${r.text.replace(/[.\s]+$/, "")}. ${text}` : text;
}
/** "Keep going", after he stepped aside: on from where he was. The whole ask again only when nothing was made of it yet. */
export function goOn(r: Run, n: Pick<Now, "wrote" | "job">): { say: string } | { end: string } {
  if (n.job && (n.job.at ?? 0) >= r.started && ["stopped", "paused"].includes(n.job.status)) return { say: KEEP };
  if (n.wrote.some((m) => m.made)) return { end: "What you asked for was already made before I stopped. It's in the chat." };
  const done = r.steps.map((s) => /^Answering your homework: (\d+) of/.exec(s.text)).find((m) => m && Number(m[1]) > 0);
  return { say: done ? "Now do the rest of it." : r.text }; // (homeworkAsk.ts knows what "the rest" is; filled in answers are left alone)
}
export const OPENED = "That's open on your Mac now.";
