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
