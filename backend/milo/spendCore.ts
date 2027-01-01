// What one AI call can cost at most, what it did cost, and what a student may ask for. Pure: no keys, no network, no database
// (tests/spendCore.test.ts). index.ts holds the most a call can cost before it is made and settles the true cost after it.
// Money is whole micro-dollars: a price of $2 per million tokens is 2 micro-dollars per token.

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** $ per million tokens: the same numbers as src/main/usage.ts (a test holds them together). A 1 hour cache write costs twice
 *  the input price. `long`: what every Haiku price is multiplied by for a prompt over 100,000 tokens. */
const PRICES = {
  haiku: { in: 0.1, out: 0.5, read: 0.01, write: 0.125, long: 5 },
  sonnet: { in: 2, out: 10, read: 0.1, write: 2.5, long: 1 },
};
const LONG_PROMPT = 100_000;
const SEARCH = 10_000; // $10 per 1,000 web searches
export const SMALL = "claude-haiku-5-5";
const MODELS: Record<string, keyof typeof PRICES> = { "claude-haiku-5-5": "haiku", "claude-sonnet-5-5": "sonnet" }; // (the app never asks for a dearer one)
export const knownModel = (m: unknown): m is string => typeof m === "string" && Object.hasOwn(MODELS, m);

/** Voice, in micro-dollars, on the high side. ESTIMATES from the public price pages on Dec 30 2026, to confirm on the first bill:
 *  ElevenLabs Flash $0.04 per 1,000 letters; Deepgram Nova-3 with a keyterm $0.0061 a minute; ElevenLabs Scribe, the way back,
 *  $0.20 an hour now and perhaps $0.40 for the older one used here. */
/** `lecture`: Nova-3 without a keyterm, about $0.0043 a minute. */
export const VOICE = { letter: 40, second: 120, lecture: 80 };
/** Seconds of class in one call, at most (the recorder sends 2 minutes). 300 minutes a month: spend_hold. */
export const LECTURE_CALL = 300;
/** What the app sends at most, and what the server takes (each clearly above it):
 *  body: two 8 MB PDFs are 21.4 MB as text. bigAtOnce: one of those takes about 100 MB here, of the 256 a function has. max_tokens: 20,000 (a paper's long part). Searches: 5 in one call.
 *  At once: a big practice set (5 writers) with its checks, or a paper (3 parts, research and its checks): about 10.
 *  messages: 22. */
export const MOST = { body: 24_000_000, big: 4_000_000, bigAtOnce: 2, tokens: 24_000, searches: 8, open: 24, messages: 60, tools: 64 };

export type Tokens = { in: number; out: number; read: number; write: number; writeHour: number; searches: number };
export const NONE: Tokens = { in: 0, out: 0, read: 0, write: 0, writeHour: 0, searches: 0 };

/** Micro-dollars for these tokens, rounded up. */
export function costMicros(model: string, t: Tokens): number {
  const p = PRICES[MODELS[model]];
  const k = t.in + t.read + t.write + t.writeHour > LONG_PROMPT ? p.long : 1;
  const usd = (t.in * p.in + t.out * p.out + t.read * p.read + t.write * p.write + t.writeHour * p.in * 2) * k + t.searches * SEARCH;
  return Math.ceil(Math.round(usd * 1000) / 1000); // (0.1 + 0.2 must not round up to one more)
}

/** The AI service's own count of a finished call. null: there was none. */
export function tokensOf(u: unknown): Tokens | null {
  if (!obj(u) || (typeof u.input_tokens !== "number" && typeof u.output_tokens !== "number")) return null;
  const c = obj(u.cache_creation) ? u.cache_creation : {};
  const write = num(u.cache_creation_input_tokens), hour = Math.min(num(c.ephemeral_1h_input_tokens), write);
  return { in: num(u.input_tokens), out: num(u.output_tokens), read: num(u.cache_read_input_tokens), write: write - hour, writeHour: hour, searches: num(obj(u.server_tool_use) ? u.server_tool_use.web_search_requests : 0) };
}

// ---- what may be asked ----
const EFFORT = ["low", "medium", "high"];
/** The request as it is sent on: only the fields the app uses. Everything else is dropped, because it can cost more than was held
 *  (a faster lane, other regions, tools that run on their side) or is refused by a model (temperature, thinking). The small model
 *  takes every field that is left. Never changes what was given. */
export function cleanBody(b: unknown): { ok: true; body: Obj & { model: string; max_tokens: number } } | { ok: false; error: string } {
  const no = (error: string) => ({ ok: false as const, error });
  if (!obj(b) || !knownModel(b.model)) return no("bad_model");
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > MOST.messages || !b.messages.every(obj)) return no("bad_messages");
  const body: Obj & { model: string; max_tokens: number } = { model: b.model, max_tokens: Math.min(num(Number(b.max_tokens)) || 1024, MOST.tokens), messages: b.messages };
  if (b.stream === true) body.stream = true;
  for (const k of ["system", "tool_choice", "stop_sequences"]) if (b[k] !== undefined) body[k] = b[k];
  if (obj(b.output_config) && EFFORT.includes(String(b.output_config.effort))) body.output_config = { effort: b.output_config.effort };
  if (b.tools !== undefined) {
    if (!Array.isArray(b.tools) || b.tools.length > MOST.tools || !b.tools.every(obj)) return no("bad_tools");
    let web = 0;
    for (const t of b.tools as Obj[]) if (t.type !== undefined && t.type !== "custom" && (t.type !== "web_search_20250305" || ++web > 1)) return no("bad_tools");
    body.tools = (b.tools as Obj[]).map((t) => (t.type === "web_search_20250305" ? { type: t.type, name: t.name, ...(t.cache_control ? { cache_control: t.cache_control } : {}), max_uses: Math.min(num(Number(t.max_uses)) || MOST.searches, MOST.searches) } : t));
  }
  return look(body).elsewhere ? no("bad_messages") : { ok: true, body };
}

/** The same request for the small model. Its documented rules (platform.claude.com, thinking configuration and blocks, Dec 30 2026):
 *  effort low, medium and high work (nothing else is let through above); thinking blocks of another model are dropped by the
 *  service at no charge, and taking them out here can break a conversation, so they stay. A forced tool is refused by the newest
 *  models and not documented for this one: it becomes a rule in words, as the app itself does (gateway.ts, safeToolChoice). */
export function forSmall(body: Obj & { model: string }): Obj & { model: string } {
  const out = { ...body, model: SMALL }, tc = body.tool_choice;
  if (!obj(tc) || (tc.type !== "tool" && tc.type !== "any")) return out;
  const rule = { type: "text", text: tc.type === "tool" && typeof tc.name === "string" ? `Always respond by calling the ${tc.name.slice(0, 80)} tool exactly once. Do not reply with plain text.` : "Always respond by calling one of your tools. Do not reply with plain text." };
  const system = Array.isArray(body.system) ? [...body.system, rule] : typeof body.system === "string" && body.system ? [{ type: "text", text: body.system }, rule] : [rule];
  return { ...out, system, tool_choice: { type: "auto" } };
}

// ---- the most it can cost ----
/** About how many tokens a text is, on the high side: normal English comes out about a third too high, digits, signs, other
 *  alphabets and long strings without words are counted for what they can cost. */
export function textTokens(s: string): number {
  let n = 0, run = 0, caps = 0, gap = 0, prevLow = false;
  const word = () => {
    if (run) n += run > 20 ? Math.ceil(run / 1.5) : caps > 1 && caps * 2 > run ? Math.ceil(run / 2) : Math.ceil(run / 3);
    run = caps = 0;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), low = c >= 97 && c <= 122, up = c >= 65 && c <= 90;
    if (low || up) {
      if (up && prevLow) word();
      if (up) caps++;
      run++;
    } else {
      word();
      if (c === 32 || c === 9 || c === 10 || c === 13) n += c === 10 || gap % 4 === 1 ? 1 : 0;
      else n += c < 0x800 || (c >= 0x2000 && c <= 0x206f) ? 1 : 1.5;
    }
    gap = c === 32 || c === 9 ? gap + 1 : 0;
    prevLow = low;
  }
  word();
  return Math.ceil(n);
}
const PICTURE = 4800; // the most one picture is
const PLAIN = ["text", "thinking", "redacted_thinking", "tool_use", "tool_result", "server_tool_use", "web_search_tool_result"];
const PDF_GUESS = 250_000; // 50 full pages: never what is held, a PDF that can't be counted is refused (index.ts)

type Seen = { tokens: number; pictures: number; pdfs: number; hour: boolean; cached: boolean; /** a file that is somewhere else: its size is unknown */ elsewhere: boolean; /** only words, tools and what tools said: no picture, no file, nothing unknown */ plain: boolean };
/** Goes through a request once. A picture or PDF only counts as one where the AI service reads it as one: the same words inside
 *  a tool's input are text, and cost what text costs. */
function look(body: Obj): Seen {
  const s: Seen = { tokens: 0, pictures: 0, pdfs: 0, hour: false, cached: false, elsewhere: false, plain: true };
  const mark = (b: Obj) => {
    if (!obj(b.cache_control)) return;
    s.cached = true;
    if (b.cache_control.ttl !== undefined && b.cache_control.ttl !== "5m") s.hour = true;
  };
  const text = (v: unknown): void => {
    if (typeof v === "string") s.tokens += textTokens(v);
    else if (Array.isArray(v)) for (const x of v) (s.tokens++, text(x));
    else if (obj(v)) for (const k of Object.keys(v)) ((s.tokens += 3 + textTokens(k)), text(v[k]));
    else s.tokens += v === null || v === undefined ? 1 : String(v).length;
  };
  const content = (c: unknown): void => {
    if (!Array.isArray(c)) return text(c);
    for (const b of c) {
      if (!obj(b)) { text(b); continue; }
      s.tokens += 8;
      mark(b);
      if (!PLAIN.includes(String(b.type))) s.plain = false;
      if ((b.type === "image" || b.type === "document") && obj(b.source)) {
        const { source, type: _t, cache_control: _c, ...rest } = b;
        if (source.type === "base64") {
          const { data: _d, ...more } = source;
          if (b.type === "image") s.pictures++;
          else s.pdfs++;
          text(more);
        } else if (b.type === "document" && source.type === "text") text(source.data);
        else if (b.type === "document" && source.type === "content") content(source.content);
        else s.elsewhere = true;
        text(rest);
      } else if (b.type === "tool_result") {
        const { content: inner, ...rest } = b;
        text(rest);
        content(inner ?? "");
      } else text(b);
    }
  };
  content(body.system ?? "");
  for (const m of body.messages as Obj[]) ((s.tokens += 8), content(m.content));
  if (Array.isArray(body.tools)) {
    s.tokens += 700; // (their own words about tools)
    for (const t of body.tools as Obj[]) (mark(t), text(t));
  }
  if (Array.isArray(body.stop_sequences)) text(body.stop_sequences);
  return s;
}

export type Size = { base: number; cache: "" | "5m" | "1h"; searches: number; maxTokens: number };
/** How big a (clean) request is. `exact`: worth asking the AI service for its own free count first. A PDF must be counted (nobody
 *  can tell its pages from its bytes). A longer text is, unless its answer is streamed or short: there the student is waiting, and only
 *  a very long one is. `pictures`: it can't go to the small model. */
export function sizeOf(body: Obj): Size & { exact: "" | "must" | "try"; pictures: boolean } {
  const s = look(body);
  const base = s.tokens + s.pictures * PICTURE + s.pdfs * PDF_GUESS;
  const web = Array.isArray(body.tools) ? (body.tools as Obj[]).find((t) => t.type === "web_search_20250305") : undefined;
  return { base, cache: s.hour ? "1h" : s.cached ? "5m" : "", searches: web ? num(web.max_uses) : 0, maxTokens: num(body.max_tokens), exact: s.pdfs ? "must" : base > (body.stream || num(body.max_tokens) <= 1000 ? 40_000 : 3000) ? "try" : "", pictures: s.pictures > 0 };
}

// ---- the everyday lane ----
/** What a question in it may be (docs/cost-plan.md). The dearest one costs under 6,000 micro-dollars, the number spend_look counts with. */
export const EVERY = { tokens: 1500, big: 6000, input: 40_000 };
const WEB = "web_search_20250305";
const NO_WEB = "You can't look anything up on the web right now. If this needs it, say so in a few words, and help with what you know. One of the student's AI limits is reached for now, so you are the quicker version: if they want a whole piece of work (homework, an essay, a long list of problems), say that first in a few words and help with one part of it.";
const CUT_TALK = " The start of this talk was too long to come along: if you need something from it, say so and ask them for it.";
/** The rule every job of the app that must get a tool's answer sends (callTool, streamTool, safeToolChoice): a forced tool in words. */
const MUST_CALL = /Always respond by calling (?:the \S+ tool exactly once|one of your tools)\. Do not reply with plain text\./;
const wordsOf = (system: unknown): string => (typeof system === "string" ? system : Array.isArray(system) ? system.map((b) => (obj(b) && typeof b.text === "string" ? b.text : "")).join("\n") : "");
/** May this (clean) request run outside the month? Decided from the request alone. `first`: it goes there before the month is asked,
 *  as it is. Else `body` is what it becomes when the month has no room: a small model's answer without the web. null: neither.
 *  Only a chat becomes smaller, never a job: a job here isn't streamed, or must get a tool's answer, or is there to look things up
 *  (the web is its only tool), or says that it is one. That label only ever keeps a request out: without one, or with "chat", all the
 *  rest still has to be so. A small model that does a job badly without saying so is worse than "not this month". */
export function everyday(body: Obj & { model: string; max_tokens: number }, label: string | null = null): { first: boolean; body: Obj & { model: string; max_tokens: number } } | null {
  const s = look(body), tools = Array.isArray(body.tools) ? (body.tools as Obj[]) : [], web = tools.some((t) => t.type === WEB), tc = body.tool_choice;
  if (!s.plain || s.hour) return null;
  if (body.model === SMALL && !web && body.max_tokens <= EVERY.tokens && s.tokens <= EVERY.input) return { first: true, body };
  const forced = (obj(tc) && (tc.type === "tool" || tc.type === "any")) || MUST_CALL.test(wordsOf(body.system)), messages = body.messages as Obj[];
  if ((label !== null && label !== "chat") || body.stream !== true || body.max_tokens > EVERY.big || forced || (web && tools.length === 1) || messages.at(-1)?.role !== "user") return null;
  const rest = tools.filter((t) => t.type !== WEB), { tools: _t, tool_choice, ...more } = body;
  const system = Array.isArray(body.system) ? body.system : typeof body.system === "string" && body.system ? [{ type: "text", text: body.system }] : [];
  const talk = messages.map(bare);
  const small = (from: number): Obj & { model: string; max_tokens: number } => ({
    ...more,
    model: SMALL,
    max_tokens: Math.min(body.max_tokens, EVERY.tokens),
    output_config: { effort: "low" }, // (it thinks inside max_tokens: on "high" there could be no room left for the answer)
    system: [...system, { type: "text", text: NO_WEB + (from ? CUT_TALK : "") }],
    messages: talk.slice(from),
    ...(rest.length ? { tools: rest, ...(tool_choice !== undefined ? { tool_choice } : {}) } : {}),
  });
  // a long talk: the oldest questions go, each with everything that came of it, until the rest fits. The newest always stays whole
  const size = talk.map((m) => look({ messages: [m] }).tokens);
  let left = size.reduce((a, b) => a + b, 0);
  for (let from = 0; from < talk.length; left -= size[from++]) {
    if (!asks(talk[from])) continue;
    if (look({ ...small(from), messages: [] }).tokens + left <= EVERY.input) return { first: false, body: small(from) };
  }
  return null;
}
/** A question of theirs, not what a tool gave back: a talk can start there. */
const asks = (m: Obj): boolean => m.role === "user" && !(Array.isArray(m.content) && m.content.some((b) => obj(b) && b.type === "tool_result"));
/** An answer of his without the thinking and the searches in it. Thinking belongs to the very request it was made in, and the tools and
 *  the rules are others now. The web is not among the tools any more, and their results can only be read by the service
 *  itself. What he wrote from them stays, without the marks that point into them. */
function bare(m: Obj): Obj {
  if (m.role !== "assistant" || !Array.isArray(m.content)) return m;
  const gone = (b: unknown) => obj(b) && ["thinking", "redacted_thinking", "server_tool_use", "web_search_tool_result"].includes(String(b.type));
  if (!m.content.some((b) => gone(b) || (obj(b) && b.citations !== undefined))) return m;
  const content = (m.content as Obj[]).filter((b) => !gone(b)).map((b) => {
    const { citations: _c, ...plain } = b;
    return plain;
  });
  return { ...m, content: content.some((b) => b.type === "text" || b.type === "tool_use") ? content : [...content, { type: "text", text: "(I was working on that.)" }] };
}

const FOUND = 9000; // tokens one search brings back
/** With searches the model reads everything again after each one, what it found before too. */
const again = (base: number, searches: number) => base * searches + (FOUND * searches * (searches + 1)) / 2;
export function worst(model: string, z: Size, out = z.maxTokens, searches = z.searches): number {
  const first = z.cache === "1h" ? { writeHour: z.base } : z.cache ? { write: z.base } : { in: z.base };
  const t = { ...NONE, ...first, out, searches };
  return costMicros(model, { ...t, in: t.in + again(z.base, searches) });
}

// ---- a call that was stopped halfway ----
/** The most words a model writes in a second: what it may have written that never reached us (thinking is not shown). */
const SPEED = { haiku: 250, sonnet: 120 };
const written = (model: string, ms: number, chars: number, most: number) => Math.min(most, Math.ceil(Math.max(chars / 2.5, (Math.max(0, ms) / 1000) * SPEED[MODELS[model]])));
export const BEAT_MS = 20_000;
/** What a call that is still running can have cost by the next time this is written down: all it reads, what it can have written,
 *  and a search every 4 seconds. */
export function soFar(model: string, z: Size, ms: number, held: number): number {
  const t = ms + BEAT_MS;
  return Math.min(held, worst(model, z, written(model, t, 0, z.maxTokens), Math.min(z.searches, Math.ceil(t / 4000))));
}

/** Reads the counts of a streamed answer on the side. Never throws, never keeps the words. */
export class StreamMeter {
  private dec = new TextDecoder();
  private buf = "";
  private skip = false; // (a line too long to keep: up to its end)
  private usage: Obj = {};
  private started = false;
  private finished = false;
  private wrong = false;
  private chars = 0;
  private searches = 0;
  feed(bytes: Uint8Array): void {
    this.buf += this.dec.decode(bytes, { stream: true });
    let from = 0;
    for (let i: number; (i = this.buf.indexOf("\n", from)) >= 0; from = i + 1) {
      if (!this.skip) this.line(this.buf.slice(from, i));
      this.skip = false;
    }
    this.buf = this.buf.slice(from);
    if (this.buf.length > 4_000_000) ((this.buf = ""), (this.skip = true));
  }
  private line(l: string): void {
    if (!l.startsWith("data:")) return;
    let e: unknown;
    try {
      e = JSON.parse(l.slice(5));
    } catch {
      return;
    }
    if (!obj(e)) return;
    const take = (u: unknown) => obj(u) && Object.entries(u).forEach(([k, v]) => v !== null && (this.usage[k] = v));
    if (e.type === "message_start" && obj(e.message)) ((this.started = true), take(e.message.usage));
    else if (e.type === "message_delta") {
      take(e.usage);
      if (obj(e.usage) && typeof e.usage.output_tokens === "number" && obj(e.delta) && e.delta.stop_reason) this.finished = true;
    } else if (e.type === "content_block_start" && obj(e.content_block)) {
      this.chars++;
      if (e.content_block.type === "server_tool_use") this.searches++;
    } else if (e.type === "content_block_delta" && obj(e.delta)) for (const k of ["text", "partial_json", "thinking"]) this.chars += typeof e.delta[k] === "string" ? (e.delta[k] as string).length : 0;
    else if (e.type === "error") this.wrong = true;
  }
  /** How it is settled. end: it came to its end. cut: the student stopped or went away. broke: the AI service dropped it. */
  settle(how: "end" | "cut" | "broke", model: string, z: Size, ms: number, held: number): { status: "done" | "cut" | "released"; cost: number; tokens: Tokens } {
    if (this.buf) (this.skip || this.line(this.buf), (this.buf = ""));
    const t = tokensOf(this.usage);
    if (this.finished && t) return { status: "done", cost: costMicros(model, t), tokens: t };
    if (!this.chars && (this.wrong || how === "broke")) return { status: "released", cost: 0, tokens: NONE };
    if (!this.started && how === "end") return { status: "cut", cost: held, tokens: NONE }; // (no count at all: what was held)
    const out = written(model, ms, this.chars, z.maxTokens), n = Math.min(this.searches, z.searches);
    if (!t) return { status: "cut", cost: Math.min(held, worst(model, z, out, n)), tokens: { ...NONE, in: z.base, out, searches: n } };
    const tokens = { ...t, in: t.in + again(z.base, n), out: Math.max(out, t.out), searches: Math.max(n, t.searches) };
    return { status: "cut", cost: Math.min(held, costMicros(model, tokens)), tokens };
  }
}

// ---- what the student is told ----
export type Level = "ok" | "warn" | "small" | "paused";
/** The everyday lane: it has room, today's is used up, this month's is, or there is none. */
export const EVERYDAY = ["on", "day", "out", "none"] as const;
export type Everyday = (typeof EVERYDAY)[number];
export type Month = { percent: number; level: Level; resets: string; /** a guest account */ guest?: boolean; /** not there: a database from before it */ everyday?: Everyday };
export const levelOf = (percent: number): Level => (percent >= 100 ? "paused" : percent >= 90 ? "small" : percent >= 75 ? "warn" : "ok");
/** From the database's answer. null: it is not one. */
export function monthOf(d: unknown): Month | null {
  if (!obj(d) || typeof d.percent !== "number" || typeof d.resets !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d.resets)) return null;
  const percent = Math.min(100, Math.max(0, Math.floor(d.percent)));
  return { percent, level: levelOf(percent), resets: d.resets, ...(d.guest === true ? { guest: true } : {}), ...(EVERYDAY.includes(d.every as Everyday) ? { everyday: d.every as Everyday } : {}) };
}
export const MONTH_HEADER = "x-milo-month";
export const EVERYDAY_HEADER = "x-milo-everyday"; // (one of its own: older apps read the other one whole)
export const monthHeader = (m: Month): string => `percent=${m.percent}; level=${m.level}; resets=${m.resets}`;
const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
/** When the day of the everyday lane is over: the server's day ends at midnight UTC, told in the clock of the first school. */
function dayEnds(now: Date): string {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)), zone = { timeZone: "America/Chicago" };
  const hour = end.toLocaleTimeString("en-US", { ...zone, hour: "numeric" }).replace(/\u202f/g, " ");
  return `${end.toLocaleDateString("en-CA", zone) === now.toLocaleDateString("en-CA", zone) ? "today" : "tomorrow"} at ${hour} Texas time`;
}
/** Why it stops, in the student's words. "this month's AI" is in every line: the app knows a limit by it (outOfAI). `heard`: they talked
 *  to him, or he was about to listen. */
export function monthText(m: Month, now = new Date(), heard = false): string {
  const day = dayWords(m.resets);
  if (m.guest) return "You've used this month's AI for trying Milo without an account. Sign in with your email in Settings, Account, and we can keep going.";
  if (m.percent < 100) return `There isn't enough left of this month's AI for that. It starts again ${day}.`;
  if (heard && m.everyday === "on") return `You've used this month's AI for talking. Type to me instead: quick questions still work. Talking starts again ${day}.`;
  if (m.everyday === "on") return `You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again ${day}.`;
  if (m.everyday === "day") return `You've used this month's AI for big jobs, and today's quick questions too. Quick questions start again ${dayEnds(now)}. Everything else starts again ${day}.`;
  return `You've used all of this month's AI. It starts again ${day}.`;
}
/** Today's part of the month outside big jobs is used (loose_day_micros). "today's limit" is how the app knows a limit (outOfAI). */
export const looseText = (m: Month, now = new Date()): string => `That was a lot of AI for one day, so today's limit outside big jobs is reached. Big jobs, like a whole homework or a paper, still work${m.everyday === "on" ? ", and so do quick questions" : ""}. The rest starts again ${dayEnds(now)}.`;
export const lectureText = (m: Month): string => `I've heard all the class time that this month's AI has room for. It starts again ${dayWords(m.resets)}.`;

// ---- big jobs ----
/** The one table of what a kind of big job costs (docs/jobs-and-budgets.md), in micro-dollars. MEASURED with real AI on Jan 1 2027: `usual` of
 *  homework, paper, study_set, practice_exam, study_guide, deck and research. Still ESTIMATES: every other row (fill, long_paper, reading, book,
 *  mac_job, other), and every high and last. Those come from aevos-system-costs-dec31 and the cost brief, and from what each job really asks for
 *  in the app (how many calls, how long an answer may be; tests/jobRuns.test.ts plays them). View spend_by_job shows what they really cost.
 *  usual: a middling one. high: a dear but normal one. last: the most that ONE more call of it can hold at the end. page: pages, screens or
 *  pictures that go along whole, on top.
 *  Two numbers come out of it. room = high + last: must be free to start, and is kept for it. stop = 3 times that, but never more than $2.50
 *  above it (all that can be given back in a month): only a loop gets there. */
type Kind = { unit: string | null; std: number; usual: [number, number]; high: [number, number]; last: number; page?: { std: number; usual: number; high: number }; /** never offered in part */ whole?: true; /** fewer of it have fewer pages too */ along?: true };
export const JOBS: Record<string, Kind> = {
  homework: { unit: "problems", std: 15, usual: [8000, 3500], high: [0, 0], last: 0, page: { std: 5, usual: 5000, high: 0 } }, // (room: homeworkRoom)
  fill: { unit: "problems", std: 15, usual: [0, 8000], high: [0, 12_000], last: 75_000, page: { std: 5, usual: 16_000, high: 18_000 }, along: true }, // filling in on screen: one call a screen, no screen is read twice
  paper: { unit: "pages", std: 5, usual: [180_000, 30_000], high: [490_000, 62_000], last: 150_000 }, // sources are looked for even for one page
  long_paper: { unit: "pages", std: 20, usual: [310_000, 62_000], high: [500_000, 75_000], last: 230_000 }, // measured once: about $1.55
  study_set: { unit: "items", std: 12, usual: [20_000, 3500], high: [60_000, 29_000], last: 150_000, page: { std: 0, usual: 7000, high: 10_000 } },
  practice_exam: { unit: "questions", std: 20, usual: [20_000, 3500], high: [60_000, 30_000], last: 150_000, page: { std: 0, usual: 7000, high: 10_000 } },
  study_guide: { unit: null, std: 1, usual: [100_000, 0], high: [400_000, 0], last: 160_000, page: { std: 0, usual: 7000, high: 10_000 } },
  reading: { unit: "pages", std: 40, usual: [40_000, 5200], high: [80_000, 10_900], last: 80_000 }, // 90 pages a call; a dense page is 5,000 tokens
  book: { unit: "pages", std: 300, usual: [40_000, 5200], high: [80_000, 10_900], last: 80_000 }, // about $1.60
  deck: { unit: "slides", std: 10, usual: [60_000, 13_000], high: [60_000, 14_000], last: 190_000 },
  research: { unit: null, std: 1, usual: [230_000, 0], high: [650_000, 0], last: 130_000 },
  mac_job: { unit: "actions", std: 30, usual: [20_000, 7000], high: [30_000, 23_000], last: 40_000, whole: true },
  other: { unit: null, std: 1, usual: [100_000, 0], high: [250_000, 0], last: 150_000 },
};
/** Homework: 6 problems a call, and every call reads all the pages. The list of its questions was made before the job began. From 5 pages on the
 *  first group goes alone when the cache is cold (homeworkRun.ts): so the pages are written once, and read by the others at a 25th of the price.
 *  The last call holds as if it wrote them too. Fewer pages: the 4 that run at once can each write them. A large page is 4,800 tokens.
 *  Only one call: its hold is all there is. */
const homeworkRoom = (n: number, p: number): number => {
  const g = Math.ceil(n / 6), writes = p < 5 ? Math.min(g, 4) + 1 : 2;
  return g === 1 ? 140_000 + 12_500 * p : writes * p * 12_000 + g * (45_000 + 500 * p) + 95_000;
};
const BIGGEST = 10_000, BACK_MOST = 2_500_000;
export type Job = { kind: string; size: number; pages: number; usual: number; room: number; stop: number };
/** What a job of this kind and size may cost. No size, or an odd one: the usual size. Never cut: a very large one is as dear as it is, and
 *  then doesn't fit. null: no such kind. */
export function jobOf(kind: unknown, size?: unknown, pages?: unknown): Job | null {
  if (typeof kind !== "string" || !Object.hasOwn(JOBS, kind)) return null;
  const k = JOBS[kind], n = k.unit ? Math.min(BIGGEST, num(size) || k.std) : 1, p = k.page ? Math.min(BIGGEST, pages === 0 ? 0 : num(pages) || k.page.std) : 0;
  const room = kind === "homework" ? homeworkRoom(n, p) : k.high[0] + k.high[1] * n + p * (k.page?.high ?? 0) + k.last;
  return { kind, size: n, pages: p, usual: k.usual[0] + k.usual[1] * n + p * (k.page?.usual ?? 0), room, stop: Math.min(3 * room, room + BACK_MOST) };
}
/** What the measured kinds were thought to cost before Jan 1 2027: to start, each unit, each page. Only for a guest's room: the first call of a job
 *  holds the most it can cost, not what it will, so twice the measured cost would let a job start and then refuse that call. */
const BEFORE: Record<string, [number, number, number]> = {
  homework: [10_000, 5000, 6000], paper: [260_000, 45_000, 0], study_set: [40_000, 12_500, 7000], practice_exam: [40_000, 13_000, 7000],
  study_guide: [180_000, 0, 7000], deck: [30_000, 7000, 0], research: [400_000, 0, 0],
};
/** What must be free for it to start. A guest has $0.50 in all and is promised nothing back: twice the usual cost (of the kinds in BEFORE: as it
 *  was then) is enough there, or they could never try a whole homework. */
export function roomOf(j: Job, guest = false): number {
  const b = BEFORE[j.kind];
  return guest ? Math.min(j.room, 2 * (b ? b[0] + b[1] * j.size + b[2] * j.pages : j.usual)) : j.room;
}
/** How much of this job would fit in `free`: a number of its units, never more than was asked. 0: none, or it has no parts. The pages stay as they
 *  are (one problem of a homework reads all of it), but filling in on screen has fewer screens for fewer problems. */
export function fitsOf(j: Job, free: number, guest = false): number {
  const k = JOBS[j.kind];
  if (!k.unit || k.whole) return 0;
  let lo = 0, hi = j.size; // (more never costs less)
  while (lo < hi) {
    const n = Math.ceil((lo + hi) / 2);
    if (roomOf(jobOf(j.kind, n, k.along ? Math.ceil((j.pages * n) / j.size) : j.pages) as Job, guest) <= free) lo = n;
    else hi = n - 1;
  }
  return lo;
}
/** About how many of each kind could still be done one after the other in `free` (what is left, less what runs now keeps): each costs the
 *  usual, and the last must still fit whole. */
export const leftOf = (free: number, guest = false): Record<string, number> =>
  Object.fromEntries(Object.keys(JOBS).filter((k) => k !== "other" && k !== "fill").map((k) => { const j = jobOf(k) as Job; return [k, free < roomOf(j, guest) ? 0 : Math.floor((free - roomOf(j, guest)) / j.usual) + 1]; }));
export const JOB_HEADER = "x-milo-job";
export const HOWS = ["done", "stopped", "failed"];
export type Why = "room" | "busy" | "paused" | "guest" | "day" | "used" | "closing";
/** Why a job doesn't start, in the student's words. "this month's AI" is how the app knows a limit (see monthText). */
export function jobText(why: Why, m: Month, j: Job, fits: number, again = m.resets): string {
  const unit = JOBS[j.kind].unit, day = dayWords(again), some = fits > 0 && fits < j.size ? ` There is enough for ${unit === "problems" || unit === "questions" || unit === "pages" ? `the first ${fits === 1 ? unit.slice(0, -1) : `${fits} ${unit}`}` : `${fits} ${fits === 1 ? unit?.slice(0, -1) : unit}`}, if you want that.` : "";
  if (why === "guest") return `There isn't enough left of this month's AI for trying Milo without an account.${some} Sign in with your email in Settings, Account, and we can do it all.`;
  if (why === "room") return `There isn't enough left of this month's AI for all of that.${some} It starts again ${day}.`;
  if (why === "busy") return `The job I'm on needs what's left of this month's AI. When it's done there may be room for this one too.${some}`;
  if (why === "paused") return `This kind of job didn't work out for you lately, so I'm not starting another one until ${day}. I don't want it to use up your month. Everything else still works.`;
  if (why === "day") return "That's a lot of big jobs for one day. I can start more tomorrow. Quick questions still work.";
  if (why === "closing") return CLOSING_TEXT;
  return "That one is over already. Ask me again and I'll start a new one.";
}
export const CLOSING_TEXT = "This account is being deleted, so I'm not starting anything new. If it's still here in two minutes, ask me again.";
export const JOB_LIMIT_TEXT = "This got much bigger than it should have, so I stopped it before it used up your month.";
export const GIVEN_TEXT = { all: "That didn't work out, so it didn't use any of your month.", part: "That didn't work out, so I gave you back a part of what it used.", none: "" };

// ---- what a call was for ----
/** The app's own labels (src/main/costPlan.ts, a test holds them together). Kept with the call's cost and never sent on. */
export const WHATS = ["chat", "router", "homework", "screen", "paper", "study", "make", "lookup", "classes", "files", "lecture", "room", "other"];
export const WHAT_HEADER = "x-milo-what";
/** null: an app from before the labels. */
export const whatOf = (v: unknown): string | null => (v === undefined || v === null ? null : typeof v === "string" && WHATS.includes(v) ? v : "other");

// ---- voice ----
export const VOICE_MODEL = "eleven_flash_v2_5";
/** Only these settings, only in their range; the app's own when one is missing or odd. */
export function voiceSettings(v: unknown): { stability: number; similarity_boost: number; style: number; use_speaker_boost: boolean; speed: number } {
  const g = obj(v) ? v : {};
  const n = (k: string, or: number, lo = 0, hi = 1) => (typeof g[k] === "number" && Number.isFinite(g[k]) ? Math.min(hi, Math.max(lo, g[k] as number)) : or);
  return { stability: n("stability", 0.4), similarity_boost: n("similarity_boost", 0.8), style: n("style", 0.35), use_speaker_boost: g.use_speaker_boost !== false, speed: n("speed", 1.05, 0.7, 1.2) };
}
/** Seconds of sound in a WAV as the app makes them (plain 16-bit PCM), from its own header and its real length. null: it is
 *  something else, for which nobody could tell how long it plays. */
export function wavSeconds(b: Uint8Array): number | null {
  if (b.length < 46) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt ") return null;
  const channels = v.getUint16(22, true), rate = v.getUint32(24, true);
  if (v.getUint32(16, true) < 16 || v.getUint16(20, true) !== 1 || v.getUint16(34, true) !== 16 || channels < 1 || channels > 2 || rate < 8000 || rate > 48_000) return null;
  return (b.length - 44) / (rate * channels * 2);
}
/** What is kept of a deleted account's email for the rest of the month: a mark nobody can turn back, made with the key the server's
 *  functions have anyway (nothing new to set). The same in backend/milo and backend/milo-account (a test checks). */
export async function emailMark(key: string, email: string): Promise<string> {
  const e = new TextEncoder(), k = await crypto.subtle.importKey("raw", e.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, e.encode(`aevos month ${email.trim().toLowerCase()}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
