// Milo's checks fail CLOSED (RC4). A check that errors, times out or can't decide is never a pass: the work is
// shown as "not checked" (a highlight, a "couldn't check" line, a job that isn't called done), never as fact.
// Shared pieces for every check. Pure except `within` (a timer).

/** What a check concluded. "unknown" = it errored, timed out or couldn't decide: treated like a fail for what the
 *  student is told, never like a pass. */
export type Verdict = "pass" | "fail" | "unknown";

/** How a check's call ended. An error can be tried again; a timeout can't (the call may still be running). */
export type Settled<T> = { status: "ok"; value: T } | { status: "error"; error: string } | { status: "timeout" };
/** Wait for a check's call, at most `ms`. Never rejects; says whether it answered, failed, or ran out of time. */
export function settle<T>(p: Promise<T>, ms: number): Promise<Settled<T>> {
  return new Promise((done) => {
    const t = setTimeout(() => done({ status: "timeout" }), ms);
    p.then(
      (value) => (clearTimeout(t), done({ status: "ok", value })),
      (e) => (clearTimeout(t), done({ status: "error", error: String((e as Error)?.message ?? e).slice(0, 200) }))
    );
  });
}
/** A check's promise, or `fallback` when it takes longer than `ms` or throws. Never rejects. (Use `settle` when an
 *  error and a timeout must be told apart.) */
export async function within<T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  const r = await settle(p, ms);
  return r.status === "ok" ? r.value : fallback;
}

/** What `within` gives back on a timeout when the caller must tell it from an error: the timed-out call may still be
 *  running (and billing), so it is never called again at once. */
export const TIMED_OUT = Symbol("timed out");

/** How long a single check may take before it counts as "couldn't check". */
export const CHECK_MS = 25_000;

/** The lines a student hears when a check couldn't run. Short, plain, no em dashes. */
export const COULDNT = {
  selfCheck: "Milo couldn't run his last check against the instructions: read it over before you turn it in",
  selfCheckParts: (parts: string[]) => `Not checked against the instructions: ${parts.join(", ")} (read ${parts.length > 1 ? "them" : "it"} over)`,
  docCheck: "I couldn't double-check the changes against what you asked, so look them over",
  noAssignments: "I couldn't load your assignments from D2L, so I did this without the instructions and rubric. Ask me again in a minute if you want it checked against them.",
  noPick: "I couldn't check which assignment this is for, so I did this without the instructions and rubric. Ask me again in a minute if you want it checked against them.",
  jobCheck: "I did every step, but I couldn't check the finished result. Take a look before you count on it.",
  readBack: "I couldn't read the page back to check them, so look them over before you submit.",
  rules: "I couldn't check your class rules for this just now, so I held off. Try again in a moment.",
  stepCheck: "I did that step, but I couldn't check it worked. Take a look, then say keep going.",
  ranOut: "I ran out of steps before I could tell it's finished. Take a look and tell me what's left.",
} as const;
