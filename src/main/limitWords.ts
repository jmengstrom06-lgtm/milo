/** When today's limit starts over, as the clock on their Mac shows it. The server counts days in UTC, so in Fort Worth that is
 *  6 or 7 in the evening, never midnight. Pure (tests/healthWork.test.ts). */
export function resetsAt(now = new Date(), timeZone?: string): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).replace(/\u202f/g, " ").replace(":00", "");
}
/** The server's own line says midnight: here it says the hour it really is. */
export const realReset = (t: string, now = new Date()): string => t.replace(/\bat midnight\b/g, `at ${resetsAt(now)}`);
