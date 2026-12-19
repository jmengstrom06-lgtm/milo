// The words on the "not sure what kind of work this is" card. Pure, so a free test can pin them (Dec 19).
export type AskKind = "writing" | "problems" | "other";
const KINDS: readonly string[] = ["writing", "problems", "other"];
const SAY: Record<AskKind, string> = { writing: "writing", problems: "problem work", other: "something else" };

/** The two kinds in the order they are asked and shown: "something else" always last. A bad pair (not two different
 *  known kinds) falls back to writing / problems. (pure) */
export function askOrder(kinds: readonly unknown[] | null | undefined): [AskKind, AskKind] {
  const [a, b] = kinds ?? [];
  if (kinds?.length !== 2 || !KINDS.includes(a as string) || !KINDS.includes(b as string) || a === b) return ["writing", "problems"];
  return a === "other" ? [b as AskKind, "other"] : [a as AskKind, b as AskKind];
}
/** "Is this writing, or problem work?" / "Is this writing, or something else?" (pure) */
export function askQuestion(kinds: readonly unknown[] | null | undefined): string {
  const [a, b] = askOrder(kinds);
  return `Is this ${SAY[a]}, or ${SAY[b]}?`;
}
/** What he says out loud with the card. (pure) */
export const askLine = (name: string, kinds: readonly unknown[] | null | undefined) => `I'm not sure what ${name} needs. ${askQuestion(kinds)}`;
