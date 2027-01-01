// What Milo says when a new discussion draft is on the card: only what is really there, and what is left for the student.
import { wordsWritten } from "../main/paperFormat";

type Drafted = { topic: string; voice: boolean; repliesOnly?: boolean; req: { replies: number }; draft: { body: string; replies: { to: string }[]; spots: number } };
/** (pure) */
export function draftLine({ topic, voice, repliesOnly, req, draft }: Drafted): string {
  const n = draft.replies.length, want = req.replies, { spots } = draft, yours = voice ? ", in your own voice" : "";
  const here = repliesOnly
    ? `Here ${n === 1 ? `is your reply to ${draft.replies[0].to.split(" ")[0] || "your classmate"}` : `are ${n} replies`} for ${topic}${yours}.`
    : `Here's your post for ${topic}: ${wordsWritten(draft.body)} words${want && n ? ` and ${n === 1 ? "1 reply to a classmate" : `${n} replies to classmates`}` : ""}${yours}.`;
  const missing = n < want ? ` It needs ${want} ${want === 1 ? "reply" : "replies"}, and ${n ? `I only have ${n}` : want === 1 ? "I don't have it yet" : "I don't have any yet"}.` : "";
  const open = spots ? ` There ${spots === 1 ? "is 1 spot" : `are ${spots} spots`} in [brackets] only you can fill in.` : "";
  return `${here}${missing}${open} ${open ? "Do that first, then post it." : repliesOnly ? "Change anything, then post." : "Change anything, then post it."}`;
}
