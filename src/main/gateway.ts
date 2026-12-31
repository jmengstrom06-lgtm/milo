// One door for every Claude call.
// - Signed in: goes through Milo's backend (keys stay on the server, daily limits apply).
// - Not signed in but a local ANTHROPIC_API_KEY exists (development): calls Anthropic directly.
// Also turns on prompt caching and picks the right model tier.

import { realReset } from "./limitWords";
import { saves, thinksLess, whatOf, type What } from "./costPlan";
import { backend, noPassText, OFFLINE, userId } from "./account";
import { idOf, jobNow } from "./bigJob";
import { log as bb } from "./blackbox";
import { noteRefused, stillRefused } from "./monthLimit";
import { guard, record } from "./usage";

/** Model tiers. Fast = quick decisions and simple replies. Smart = vision, teaching, building. */
export const models = {
  fast: () => process.env.MILO_FAST_MODEL || process.env.MILO_ROUTER_MODEL || "claude-haiku-5-5",
  smart: () => process.env.MILO_MODEL || "claude-sonnet-5-5",
};

type Body = Record<string, unknown>;

/** `pace: "quick"` on a request: the student is watching and waiting, so think briefly, not deeply. (The newest models think
 *  before they answer, on "high", unless told otherwise: seconds of silence before the first word.) Never sent as is: it
 *  becomes the setting of the model that really takes the call, and nothing at all for a model it isn't known to work with.
 *  `effort: "low" | "medium"`: the same for work that doesn't need the deepest thinking (a switch, costPlan.ts). Keep one for
 *  each kind of call: changing it between two calls throws the cached front away.
 *  Nothing said: the big model's own "high", unless this kind of work is switched to medium (THINK_..., costPlan.ts). (pure) */
export function paced(body: Body, what: What = "other"): Body {
  const { pace, effort, ...rest } = body;
  const e = pace === "quick" ? "low" : (effort === "low" || effort === "medium") && saves("EFFORT") ? effort : effort === undefined && !rest.output_config && /^claude-sonnet-/.test(String(rest.model)) && thinksLess(what) ? "medium" : null;
  return e && /^claude-(?:sonnet|haiku)-5-5\b/.test(String(rest.model)) ? { ...rest, output_config: { ...(rest.output_config as object | undefined), effort: e } } : rest;
}
type Block = Record<string, unknown>;

/**
 * Put this in a system prompt between its stable front (rules that are the same on every call) and a part that
 * changes per call (a skip list, today's time, what the student just asked). Only the stable front is cached,
 * so the changing part no longer throws away (and re-pays for) the whole prompt. Removed before sending.
 */
export const CACHE_BREAK = "<<<milo-cache-break>>>";
const MAX_BREAKPOINTS = 4; // the API's limit per request
const EPHEMERAL = { type: "ephemeral" } as const;

const marked = (b: unknown) => !!b && typeof b === "object" && "cache_control" in (b as Block);
function countMarks(body: Body): number {
  let n = 0;
  if (Array.isArray(body.tools)) n += (body.tools as unknown[]).filter(marked).length;
  if (Array.isArray(body.system)) n += (body.system as unknown[]).filter(marked).length;
  if (Array.isArray(body.messages))
    for (const m of body.messages as { content?: unknown }[]) if (Array.isArray(m?.content)) n += (m.content as unknown[]).filter(marked).length;
  return n;
}
/** A system prompt as blocks, split at CACHE_BREAK (the marker itself removed). Empty pieces are dropped. */
function systemBlocks(sys: string | Block[]): { blocks: Block[]; split: boolean } {
  const list: Block[] = typeof sys === "string" ? [{ type: "text", text: sys }] : sys.map((b) => ({ ...b }));
  const out: Block[] = [];
  let split = false;
  for (const b of list) {
    if (b.type !== "text" || typeof b.text !== "string" || !b.text.includes(CACHE_BREAK)) {
      out.push(b);
      continue;
    }
    const [front, ...rest] = b.text.split(CACHE_BREAK);
    const back = rest.join("");
    const { cache_control: _cc, ...plain } = b;
    if (front.trim() && back.trim()) {
      out.push({ ...plain, text: front, cache_control: EPHEMERAL }, { ...plain, text: back });
      split = true;
    } else out.push({ ...b, text: front + back });
  }
  return { blocks: out, split };
}

/**
 * Prompt caching: mark the stable front of the request so repeat calls read it from cache (about a tenth of the
 * price, and a faster first token) instead of paying for it again.
 *   - the tool definitions (cached on their own, so they still hit when the system prompt changes per call)
 *   - the system prompt: all of it, or only the part before CACHE_BREAK when the rest changes per call
 *   - a conversation (3+ messages): everything up to the newest message, so the next turn reads the history
 * Blocks the caller already marked (e.g. a big data block before a per-call question) are kept and counted
 * against the API's limit of 4. Prompts under the model's minimum size simply aren't cached; nothing breaks.
 * Never changes the original request. (pure)
 */
export function withCache(body: Body): Body {
  const out: Body = { ...body };
  let left = MAX_BREAKPOINTS - countMarks(body);
  if (Array.isArray(out.tools) && out.tools.length && !(out.tools as unknown[]).some(marked) && left > 0) {
    const tools = (out.tools as Block[]).map((t) => ({ ...t }));
    tools[tools.length - 1].cache_control = EPHEMERAL;
    out.tools = tools;
    left--;
  }
  const sys = out.system;
  if ((typeof sys === "string" && sys.trim()) || (Array.isArray(sys) && sys.length)) {
    const { blocks, split } = systemBlocks(sys as string | Block[]);
    if (split) left--;
    else if (!blocks.some(marked) && left > 0) {
      blocks[blocks.length - 1].cache_control = EPHEMERAL;
      left--;
    }
    out.system = blocks;
  }
  const msgs = out.messages as { role: string; content: unknown }[] | undefined;
  if (Array.isArray(msgs) && msgs.length >= 3 && left > 0 && countMarks({ messages: msgs }) === 0) {
    const copy = msgs.map((m) => ({ ...m }));
    const last = copy[copy.length - 1];
    const content: Block[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : Array.isArray(last.content) ? (last.content as Block[]).map((b) => ({ ...b })) : [];
    const i = content.length - 1;
    if (i >= 0 && !(content[i].type === "text" && !String(content[i].text ?? "").trim())) {
      content[i].cache_control = EPHEMERAL;
      last.content = content;
      out.messages = copy;
    }
  }
  return out;
}

/**
 * The newest models refuse a forced tool choice ({type:"tool"} or {type:"any"}) with a 400 (Dec 3 2026: every
 * streamed doc plan failed this way). Send auto instead, with a system rule to call the tool; callers already
 * check that the tool was called. Never changes the original request. (pure)
 */
export function safeToolChoice(body: Body): Body {
  const tc = body.tool_choice as { type?: string; name?: string } | undefined;
  if (!tc || (tc.type !== "tool" && tc.type !== "any")) return body;
  const rule = tc.type === "tool" && tc.name ? `Always respond by calling the ${tc.name} tool exactly once. Do not reply with plain text.` : "Always respond by calling one of your tools. Do not reply with plain text.";
  const sys = body.system;
  const system = Array.isArray(sys) ? [...(sys as Block[]), { type: "text", text: `\n\n${rule}` }] : `${typeof sys === "string" ? sys : ""}\n\n${rule}`.trim();
  return { ...body, system, tool_choice: { type: "auto" } };
}

/** Its message is a line for the student. */
export class NoBrainError extends Error {}

// ---- no call waits for good ----
// An answer that comes whole gets time by how long it may be (big jobs keep up to 10 minutes). One that streams may take
// as long as it likes, as long as something keeps coming: the service sends a sign of life every few seconds.
export const TOO_SLOW = "That took too long. Try again.";
export const FIRST_WORD_MS = 120_000;
export const SILENCE_MS = 60_000;
/** How long a whole answer may take. (pure) */
export function answerMs(body: Body): number {
  const tools = Array.isArray(body.tools) ? (body.tools as { type?: unknown }[]) : [];
  const searches = tools.some((t) => /^web_(?:search|fetch)/.test(String(t?.type ?? "")));
  return Math.min(600_000, 90_000 + (Number(body.max_tokens) || 1000) * 40 + (searches ? 180_000 : 0));
}
/** The same stream, ended with TOO_SLOW when nothing comes for `ms`. */
function kept(body: ReadableStream<Uint8Array>, stop: AbortController, ms: number): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let t: ReturnType<typeof setTimeout> | undefined;
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const next = await Promise.race([reader.read(), new Promise<never>((_, no) => (t = setTimeout(() => no(new NoBrainError(TOO_SLOW)), ms)))]);
        if (next.done) c.close();
        else c.enqueue(next.value);
      } catch (e) {
        if (e instanceof NoBrainError) (bb("gateway", "silent_stream", { ms }), stop.abort(e));
        c.error(e);
      } finally {
        clearTimeout(t);
      }
    },
    cancel: (why) => reader.cancel(why),
  });
}

/** How long a call waits at most for his other calls to end: two minutes, and a whole answer as long as it may take itself (the
 *  third wave of a paper's parts waits for two others). (pure) */
export const busyMs = (body: Body): number => (body.stream ? 120_000 : Math.max(120_000, answerMs(body)));
/** The server says "busy": how long to wait before asking again. 0: it said something else. */
async function busyFor(res: Response): Promise<number> {
  if (res.status !== 429 || !res.headers.has("retry-after")) return 0;
  const d = (await res.clone().json().catch(() => null)) as { error?: unknown } | null; // (the AI's own 429 has an object there)
  return d?.error === "busy" ? Math.min(10, Math.max(1, Number(res.headers.get("retry-after")) || 3)) * 1000 + Math.random() * 500 : 0;
}

/** POST to Claude's Messages API. Returns the raw Response (works for streaming too). */
export async function anthropic(said: Body, signal?: AbortSignal): Promise<Response> {
  const { what: label, ...body } = said, what = whatOf(label), job = jobNow(what);
  // the job it is part of cost as much as it may: the server is not asked again
  if (job?.stop) return refusal("job_limit", job.stop);
  const asked = withCache(safeToolChoice({ model: models.smart(), ...body }));
  let full = paced(asked, what);
  let payload = JSON.stringify(full);
  // Cost guardrails (usage.ts): none for a student whose month the server counts. Else over today's soft budget the small model
  // takes anything without a picture; over the hard budget, no new heavy work today.
  const hasImage = payload.includes('"type":"image"');
  const g = guard(String(full.model), hasImage, full.tools ? "work" : "chat");
  if (g.refuse) return refusal("limit", g.refuse);
  if (g.model !== full.model) {
    full = paced({ ...asked, model: g.model }, what);
    payload = JSON.stringify(full);
  }
  // the server said this month has no room for it: it is never asked again and again (a job has room of its own)
  const noRoom = job?.at === "on" ? null : stillRefused(userId(), payload);
  if (noRoom) return refusal("month_limit", noRoom.text, { resets: noRoom.resets });
  let stop: AbortController, limit: ReturnType<typeof setTimeout>, res: Response;
  for (const from = Date.now(); ; ) {
    const s = (stop = new AbortController());
    limit = setTimeout(() => s.abort(new NoBrainError(TOO_SLOW)), full.stream ? FIRST_WORD_MS : answerMs(full));
    limit.unref?.();
    try {
      res = await send(payload, what, job, signal ? AbortSignal.any([signal, stop.signal]) : stop.signal);
    } catch (e) {
      clearTimeout(limit);
      throw e;
    }
    // his other calls are still running and hold what is left this month: this one waits for them, then runs as it is
    const wait = Date.now() - from < busyMs(full) ? await busyFor(res) : 0;
    if (!wait) break;
    clearTimeout(limit);
    bb("gateway", "waits_its_turn", { ms: wait });
    await new Promise<void>((go) => {
      const t = setTimeout(done, wait);
      function done() {
        clearTimeout(t);
        signal?.removeEventListener("abort", done);
        go();
      }
      signal?.addEventListener("abort", done);
    });
    if (signal?.aborted) throw new NoBrainError("Stopped.");
  }
  if (job && res.ok) job.calls++;
  if (full.stream) clearTimeout(limit); // (a whole answer is still being read: its clock runs on until it is there)
  // Meter what it cost. Non-streaming answers carry their token counts; a stream carries them in its
  // message_start / message_delta events, read from a copy of the stream so the caller's reading is untouched.
  if (res.ok && !full.stream)
    res
      .clone()
      .json()
      .then((d: { usage?: Record<string, number> }) => record(String(full.model), d?.usage, hasImage, false, what))
      .catch(() => {})
      .finally(() => clearTimeout(limit));
  if (res.ok && full.stream && res.body) {
    const [mine, theirs] = kept(res.body, stop, SILENCE_MS).tee();
    void streamUsage(mine).then((u) => u && record(u.model || String(full.model), u.usage, hasImage, true, what));
    return new Response(theirs, { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  return res;
}

/** The token counts of a streamed answer (SSE), or null if the stream had none. Never throws. */
export async function streamUsage(body: ReadableStream<Uint8Array>): Promise<{ model: string; usage: Record<string, number> & { server_tool_use?: { web_search_requests: number } } } | null> {
  const usage: Record<string, number> = {};
  let searches = 0; // (a count inside an object of its own; the last one is the whole answer's)
  let model = "";
  let seen = false;
  const take = (u: unknown) => {
    if (!u || typeof u !== "object") return;
    for (const [k, v] of Object.entries(u as Record<string, unknown>)) if (typeof v === "number") ((usage[k] = v), (seen = true));
    searches = Math.max(searches, Number((u as { server_tool_use?: { web_search_requests?: unknown } | null }).server_tool_use?.web_search_requests) || 0);
  };
  try {
    const reader = body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const line = (l: string) => {
      if (!l.startsWith("data:")) return;
      try {
        const e = JSON.parse(l.slice(5).trim()) as { type?: string; message?: { model?: string; usage?: unknown }; usage?: unknown };
        if (e.type === "message_start") ((model = e.message?.model ?? ""), take(e.message?.usage));
        else if (e.type === "message_delta") take(e.usage); // output_tokens so far (final on the last delta)
      } catch {
        /* not JSON: skip */
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, i).trimEnd());
        buf = buf.slice(i + 1);
      }
    }
    line(buf.trim());
  } catch {
    /* the caller stopped or the network dropped: count what we saw */
  }
  return seen ? { model, usage: (searches ? { ...usage, server_tool_use: { web_search_requests: searches } } : usage) as Record<string, number> & { server_tool_use?: { web_search_requests: number } } } : null;
}

const refusal = (error: string, text: string, more: object = {}) => new Response(JSON.stringify({ error, text, ...more }), { status: 429, headers: { "content-type": "application/json" } });
async function send(payload: string, what: string, job: ReturnType<typeof jobNow>, signal?: AbortSignal): Promise<Response> {
  let trouble = "";
  const viaBackend = await backend("claude", { body: payload, what, signal, job: idOf(job) }).catch((e) => {
    bb("gateway", "backend_network_error", { error: (e as Error).message });
    // stopped, out of time, or no connection: never "sign in" to someone who is
    const by = signal?.aborted ? (signal.reason as Error) : (e as Error);
    trouble = by instanceof NoBrainError ? by.message : by?.name === "TimeoutError" ? TOO_SLOW : signal?.aborted ? "Stopped." : OFFLINE;
    return null;
  });
  if (viaBackend) {
    // Server not set up yet (no key stored there): fall back to the local key if there is one.
    if (viaBackend.status === 429) {
      const d = (await viaBackend.clone().json().catch(() => null)) as { error?: unknown; text?: unknown; resets?: unknown } | null;
      // over its ceiling, or (rare) the month got smaller meanwhile: the job can't finish, and says why in the server's words
      if (job && (d?.error === "job_limit" || (d?.error === "month_limit" && job.at === "on"))) job.stop = typeof d.text === "string" && d.text ? d.text : JOB_LIMIT;
      else if (d?.error === "month_limit") noteRefused(userId(), payload, d);
    }
    // (the account is being deleted: nothing more is asked for this job)
    if (job && viaBackend.status === 403) job.stop = (await limitText(viaBackend)) ?? "";
    if (viaBackend.status !== 503 || !process.env.ANTHROPIC_API_KEY) return viaBackend;
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || signal?.aborted) throw new NoBrainError(trouble || noPassText());
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: payload,
  });
}

const JOB_LIMIT = "This got much bigger than it should have, so I stopped it before it used up your month.";
/** Turn a refusal of our server into words Milo can say. */
export async function limitText(res: Response): Promise<string | null> {
  if (res.status === 413 || res.status === 422) {
    const d = (await res.clone().json().catch(() => null)) as { error?: unknown; text?: unknown } | null; // (our server's own words: too big, a PDF it can't read)
    return typeof d?.error === "string" && typeof d.text === "string" ? d.text : null;
  }
  if (res.status === 403) {
    const d = (await res.clone().json().catch(() => null)) as { error?: unknown; text?: unknown } | null;
    return d?.error === "closing" && typeof d.text === "string" ? d.text : null;
  }
  if (res.status !== 429) return null;
  try {
    const d = (await res.clone().json()) as { error?: string; text?: string };
    if (d.error === "job_limit") return d.text || JOB_LIMIT;
    if (d.error === "month_limit") return d.text || "You've used all of this month's AI.";
    if (d.error === "limit") return realReset(d.text || "You've hit today's limit. It resets at midnight.");
    return "I'm getting a lot of requests. Give me a second.";
  } catch {
    return "I'm getting a lot of requests. Give me a second.";
  }
}
