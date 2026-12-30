/** When today's limit starts over, as the clock on their Mac shows it. The server counts days in UTC, so in Fort Worth that is
 *  6 or 7 in the evening, never midnight. Pure (tests/healthWork.test.ts). */
export function resetsAt(now = new Date(), timeZone?: string): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).replace(/\u202f/g, " ").replace(":00", "");
}
/** What is said under an answer that ran out of room, and the words that ask for the rest of it. */
export const CUT_OFF = "(I ran out of room there. Say “go on” for the rest.)";
export const asksForRest = (said: string, last: string): boolean => last.trimEnd().endsWith(CUT_OFF) && /^\W*(?:(?:ok(?:ay)?|yes|please|milo|hey|and)\W+)*(?:go on|keep going|continue|carry on|(?:give me |show me |what'?s )?the rest(?: of it)?|finish(?: it| that)?)(?: (?:please|then|milo))?\W*$/i.test(said);
/** The server's own line says midnight: here it says the hour it really is. */
export const realReset = (t: string, now = new Date()): string => t.replace(/\bat midnight\b/g, `at ${resetsAt(now)}`);
/** What goes along with a question, so a long conversation (or a pasted paper) isn't paid for again on every turn: the newest
 *  20 messages, up to about 48,000 letters. The question, and the question and answer before it, always go ("go on" needs them). Starts with a line of theirs. */
export function talkThatFits<T extends { role: string; content: string }>(all: T[], most = 48_000): T[] {
  const l = all.filter((m) => m.content.trim()).slice(-20);
  let from = Math.max(0, l.length - 3), n = l.slice(from).reduce((k, m) => k + m.content.length, 0);
  while (from > 0 && (n += l[from - 1].content.length) <= most) from--;
  const out = l.slice(from), first = out.findIndex((m) => m.role === "user");
  return first > 0 ? out.slice(first) : out;
}
/** The start of the short note on their other chats that goes along with a question (chats.ts, elsewhere). Never learned from again. */
export const FROM_ELSEWHERE = "(For your memory, from my other chats with you. Use it only where it helps, don't bring it up otherwise, and answer what I ask below.)";
/** What was said before in one chat in Aevos, without the question just typed in it (Home writes that down first). */
export function talkBefore(messages: { role: string; text: string }[]): { role: "user" | "assistant"; content: string }[] {
  const l = messages.filter((m) => m.role !== "work" && m.text);
  const asked = l.at(-1)?.role === "user" ? l.slice(0, -1) : l;
  return asked.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }));
}
