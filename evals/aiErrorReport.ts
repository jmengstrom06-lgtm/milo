// Says the REAL cause when a bench hits an AI error, in one line (pure helpers, no network, no keys).
// Dec 18: the Anthropic workspace usage limit ran out and every paid bench only printed "Something went wrong"
// or "router failed". This turns that into one clear line, and a usage-limit error stops the run early.

/** Same idea as brainTrouble() in src/main/brain.ts: out of money / over the workspace usage limit. */
const LIMIT = /usage limits?|credit balance|purchase credits|billing/i;
const MAX = 300;
const HIDDEN = "[hidden]";

export type AiErrorReport = { kind: "limit" | "other" | "none"; line: string };

/** Take keys and auth headers out of a line before it is printed. (pure) */
function scrub(s: string): string {
  return s
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, HIDDEN)
    .replace(/\bBearer\s+\S+/gi, HIDDEN)
    .replace(/\b(authorization|x-api-key|api-key|apikey)\s*[:=]\s*\S+/gi, HIDDEN);
}

/** True when the text says the account is out of credits or over its usage limit. (pure) */
export function isLimitError(text: string | null | undefined): boolean {
  return typeof text === "string" && LIMIT.test(text);
}

/** Pull the human message out of a raw API error ("400 {json}", "{json}" or plain text). (pure) */
function messageOf(body: string): string {
  const open = body.indexOf("{");
  if (open >= 0) {
    try {
      const j = JSON.parse(body.slice(open)) as { error?: unknown; message?: unknown };
      const e = j.error as { message?: unknown } | string | undefined;
      const m = typeof e === "string" ? e : typeof e?.message === "string" ? e.message : typeof j.message === "string" ? j.message : "";
      if (m.trim()) return m;
    } catch {
      /* not clean JSON: show the text as it is */
    }
  }
  return body;
}

/** One clear line for a bench log: the real cause of an AI error. (pure) */
export function describeAiError(text: string | null | undefined): AiErrorReport {
  if (typeof text !== "string" || !text.trim()) return { kind: "none", line: "" };
  const status = text.match(/^\s*(\d{3})\b/)?.[1] ?? "";
  const body = status ? text.replace(/^\s*\d{3}\b\s*/, "") : text;
  const msg = scrub(messageOf(body)).replace(/\s+/g, " ").trim().slice(0, MAX).trim();
  if (isLimitError(text))
    return { kind: "limit", line: `AI LIMIT HIT: ${msg.replace(/\.+$/, "")}. Every paid check will fail until the limit is raised in the Anthropic Console.` };
  return { kind: "other", line: `AI ERROR${status ? ` ${status}` : ""}: ${msg}` };
}

type Out = { print?: (line: string) => void; exit?: (code: number) => void };

/** A log listener (for onLog in src/main/blackbox) that watches the brain's "api_error" line:
 *  prints each different error's real text once, and on a usage limit prints the AI LIMIT HIT line and
 *  stops the run (exit 1) on the first one. Everything else is ignored. */
export function aiErrorListener(out: Out = {}) {
  const print = out.print ?? ((l: string) => console.log(l));
  const exit = out.exit ?? ((c: number) => process.exit(c));
  const seen = new Set<string>();
  let stopped = false;
  return (src: string, ev: string, data: Record<string, unknown>) => {
    if (src !== "brain" || ev !== "api_error" || stopped) return;
    const detail = typeof data?.detail === "string" ? data.detail : "";
    const status = typeof data?.status === "number" ? String(data.status) : "";
    const d = describeAiError(`${status} ${detail}`);
    if (d.kind === "none") return;
    if (d.kind === "limit") {
      stopped = true;
      print(d.line);
      exit(1);
      return;
    }
    if (seen.has(d.line)) return;
    seen.add(d.line);
    print(`   !! ${d.line}`);
  };
}
