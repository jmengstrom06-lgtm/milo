// Streaming a tool call: the AI's answer arrives a few characters at a time, and every finished item in an
// array (e.g. each action in a plan) is handed over the moment its closing brace arrives, so the student
// sees changes appear while the rest is still being written.

import { CUT_OFF } from "./limitWords";
import { anthropic, limitText } from "./gateway";
import { log as bb } from "./blackbox";

/** Every complete object inside the top-level array `key` of a partial JSON text. (pure) */
export function completedItems<T = unknown>(partial: string, key: string): T[] {
  const k = partial.indexOf(`"${key}"`);
  if (k < 0) return [];
  const open = partial.indexOf("[", k);
  if (open < 0) return [];
  const out: T[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = open + 1; i < partial.length; i++) {
    const c = partial[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") {
      if (depth === 0 && c === "{") start = i;
      depth++;
    } else if (c === "}" || c === "]") {
      if (depth === 0 && c === "]") break; // end of the array
      depth--;
      if (depth === 0 && c === "}" && start >= 0) {
        try {
          out.push(JSON.parse(partial.slice(start, i + 1)) as T);
        } catch {
          /* not valid JSON: skip it */
        }
        start = -1;
      }
    }
  }
  return out;
}

/** Has the top-level array `key` been closed in this partial JSON text (every item written)? (pure) */
export function arrayClosed(partial: string, key: string): boolean {
  const k = partial.indexOf(`"${key}"`);
  if (k < 0) return false;
  const open = partial.indexOf("[", k);
  if (open < 0) return false;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open + 1; i < partial.length; i++) {
    const c = partial[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      if (depth === 0 && c === "]") return true;
      depth--;
    }
  }
  return false;
}

/** The answer was longer than there is room for: asking the same again gives the same. */
export const TOO_LONG = "the answer was too long to finish";
/** Call a tool with streaming; `onPartial` gets the tool input's JSON text as it grows. Returns the full input. */
export async function streamTool<T>(body: Record<string, unknown>, toolName: string, onPartial: (json: string) => void, signal?: AbortSignal, o: { /** hand every field over while it is being written */ eager?: boolean } = {}): Promise<{ ok: true; data: T } | { ok: false; text: string }> {
  let res: Response;
  // auto, not a forced tool choice: the newest models refuse a forced one with a 400 (Dec 3 2026)
  const rule = `Always respond by calling the ${toolName} tool exactly once. Do not reply with plain text.`;
  const system = Array.isArray(body.system) ? [...(body.system as object[]), { type: "text", text: `\n\n${rule}` }] : `${body.system ?? ""}\n\n${rule}`;
  try {
    // Without this flag the API holds every field back until it is whole: the lesson's "steps" is one field, so the first line
    // came with the last one (Dec 8 to 27: 12 to 17 s to a line that was written after 3). No check on its side then: the
    // finished text is parsed below, and a broken one is a failure as before.
    const tools = (body.tools as Record<string, unknown>[] | undefined)?.map((t) => (o.eager && t.name === toolName ? { ...t, eager_input_streaming: true } : t));
    res = await anthropic({ ...body, ...(tools ? { tools } : {}), system, stream: true, tool_choice: { type: "auto" } }, signal);
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  }
  if (!res.ok || !res.body) {
    const limit = await limitText(res).catch(() => null);
    return { ok: false, text: limit ?? `stream failed (${res.status})` };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let json = "";
  let idx = -1;
  let lastSent = 0;
  let full = false; // he ran out of room before the end
  for (;;) {
    let value: Uint8Array | undefined;
    let done = false;
    try {
      ({ value, done } = await reader.read());
    } catch (e) {
      return { ok: false, text: signal?.aborted ? "stopped" : (e as Error).message }; // (stopped on purpose, or the connection dropped)
    }
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("");
      if (!data) continue;
      let evt: { type: string; index?: number; content_block?: { type: string; name?: string }; delta?: { type: string; partial_json?: string; stop_reason?: string }; error?: { message?: string } };
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }
      if (evt.type === "content_block_start" && evt.content_block?.type === "tool_use" && evt.content_block.name === toolName) idx = evt.index ?? 0;
      else if (evt.type === "content_block_delta" && evt.index === idx && evt.delta?.type === "input_json_delta") {
        json += evt.delta.partial_json ?? "";
        // hand over growing text, but not on every few characters
        if (json.length - lastSent > 40) {
          lastSent = json.length;
          onPartial(json);
        }
      } else if (evt.type === "message_delta") full ||= evt.delta?.stop_reason === "max_tokens";
      else if (evt.type === "error") {
        bb("stream", "error", { message: evt.error?.message?.slice(0, 160) });
        return { ok: false, text: evt.error?.message ?? "stream error" };
      }
    }
  }
  // answered in plain text without calling the tool: a failure, so the caller's plain call takes over
  if (idx < 0) return { ok: false, text: "no tool call in the answer" };
  onPartial(json);
  try {
    return { ok: true, data: JSON.parse(json || "{}") as T };
  } catch {
    return { ok: false, text: full ? TOO_LONG : "the answer came back cut off" };
  }
}

export { CUT_OFF };
/** His first words, kept back until there are enough of them: "let me check that" and then the way out to the stronger model
 *  (chatRoute.ts, ASK_STRONG) is never seen or heard. A whole first sentence and this many letters, or all of it. `keep` 0: every
 *  piece goes on at once. */
export const FIRST_WORDS = 160;
const SENTENCE = /[.!?:]["')\]*]*\s|\n/;
export function firstWords(on: (piece: string) => void, keep = FIRST_WORDS) {
  let held = "", out = !keep;
  const let_go = () => {
    if (out || !held.trim()) return;
    out = true;
    on(held);
  };
  return { put: (t: string) => (out ? on(t) : ((held += t), held.trim().length >= keep && (SENTENCE.test(held.trimStart()) || held.length > keep * 3) && let_go())), /** no way back from here */ let_go, /** has anything been shown? */ shown: () => out };
}
/** Read a plain text answer as it streams (SSE): onText gets each new piece. Returns the whole text. One that stops before
 *  its end is a failure, never half an answer passed on as a whole one.
 *  `out`: the name of the tool that passes the question on. Then the answer is "", also when words went to onText already: those are
 *  not the answer. (What is left of that call is a few tokens: it runs out by itself, so it is counted right.) */
export async function streamText(body: Record<string, unknown>, onText: (piece: string) => void, signal?: AbortSignal, out?: string): Promise<{ ok: true; text: string } | { ok: false; text: string }> {
  let res: Response;
  try {
    res = await anthropic({ ...body, stream: true }, signal);
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  }
  if (!res.ok || !res.body) {
    const limit = await limitText(res).catch(() => null);
    return { ok: false, text: limit ?? `stream failed (${res.status})` };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let ended = false; // the service said that this was all of it
  const words = firstWords(onText, out ? FIRST_WORDS : 0);
  let full = false;
  for (;;) {
    let value: Uint8Array | undefined;
    let done = false;
    try {
      ({ value, done } = await reader.read());
    } catch (e) {
      return { ok: false, text: signal?.aborted ? "stopped" : (e as Error).message };
    }
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("");
      if (!data) continue;
      let evt: { type: string; content_block?: { type: string; name?: string }; delta?: { type: string; text?: string; stop_reason?: string }; error?: { message?: string } };
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }
      if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta" && evt.delta.text) {
        text += evt.delta.text;
        words.put(evt.delta.text);
      } else if (out && evt.type === "content_block_start" && evt.content_block?.type === "tool_use" && evt.content_block.name === out) {
        void reader.cancel().catch(() => {});
        return { ok: true, text: "" };
      } else if (evt.type === "message_delta") full ||= evt.delta?.stop_reason === "max_tokens";
      else if (evt.type === "message_stop") ended = true;
      else if (evt.type === "error") {
        bb("stream", "error", { message: evt.error?.message?.slice(0, 160) });
        return { ok: false, text: evt.error?.message ?? "stream error" };
      }
    }
  }
  if (!ended) {
    bb("stream", "cut_off", { chars: text.length });
    return { ok: false, text: "the answer came back cut off" };
  }
  words.let_go();
  if (full && text.trim()) (onText(`\n\n${CUT_OFF}`), (text = `${text.trimEnd()}\n\n${CUT_OFF}`));
  return { ok: true, text };
}
