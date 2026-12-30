// The Mac writes a log file; the phone keeps the last lines in memory, to look at while building. Never a student's words, and never sent.
export const lines: { at: number; area: string; what: string; d?: unknown }[] = [];
export function log(area: string, what: string, d?: unknown): void {
  lines.push({ at: Date.now(), area, what, d });
  if (lines.length > 300) lines.splice(0, 100);
}
export const redactWords = (x: unknown) => x, quietWords = () => {};
