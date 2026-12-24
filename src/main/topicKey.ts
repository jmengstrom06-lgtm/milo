// One name for one topic: "Z-Scores " and "z scores" are the same thing to the student, so they are the same key.
// Pure and with no imports: the window uses it too (the mastery bars look topics up by this key).

const MAX = 80;

/** Lower case words with one space between them. "+" and "#" stay (C++ is not C). "" when nothing is left. */
export function topicKey(s: unknown): string {
  return String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim()
    .slice(0, MAX)
    .trim();
}
