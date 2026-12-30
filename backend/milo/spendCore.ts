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
  opus: { in: 4, out: 20, read: 0.2, write: 5, long: 1 },
};
const LONG_PROMPT = 100_000;
const SEARCH = 10_000; // $10 per 1,000 web searches
export const SMALL = "claude-haiku-5-5";
const MODELS: Record<string, keyof typeof PRICES> = { "claude-haiku-5-5": "haiku", "claude-sonnet-5-5": "sonnet", "claude-opus-5-5": "opus" };
export const knownModel = (m: unknown): m is string => typeof m === "string" && Object.hasOwn(MODELS, m);

/** What the app sends at most, and what the server takes (each clearly above it):
 *  body: two 8 MB PDFs are 21 MB as text; the AI service itself takes 32 MB. max_tokens: 20,000 (a paper's long part). Searches: 5 in one call.
 *  At once: a big practice set (5 writers) with its checks, or a paper (3 parts, research and its checks): about 10.
 *  messages: 22. */
export const MOST = { body: 32_000_000, tokens: 24_000, searches: 8, open: 24, messages: 60, tools: 64 };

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
    body.tools = (b.tools as Obj[]).map((t) => (t.type === "web_search_20250305" ? { ...t, max_uses: Math.min(num(Number(t.max_uses)) || MOST.searches, MOST.searches) } : t));
  }
  return look(body).elsewhere ? no("bad_messages") : { ok: true, body };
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
const PDF_GUESS = 250_000; // 50 full pages: only when the AI service could not count it (index.ts)

type Seen = { tokens: number; pictures: number; pdfs: number; hour: boolean; cached: boolean; /** a file that is somewhere else: its size is unknown */ elsewhere: boolean };
/** Goes through a request once. A picture or PDF only counts as one where the AI service reads it as one: the same words inside
 *  a tool's input are text, and cost what text costs. */
function look(body: Obj): Seen {
  const s: Seen = { tokens: 0, pictures: 0, pdfs: 0, hour: false, cached: false, elsewhere: false };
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
/** How big a (clean) request is. `exact`: worth asking the AI service for its own free count first, because it has a PDF
 *  (nobody can tell its pages from its bytes) or is long. */
export function sizeOf(body: Obj): Size & { exact: boolean } {
  const s = look(body);
  const base = s.tokens + s.pictures * PICTURE + s.pdfs * PDF_GUESS;
  const web = Array.isArray(body.tools) ? (body.tools as Obj[]).find((t) => t.type === "web_search_20250305") : undefined;
  return { base, cache: s.hour ? "1h" : s.cached ? "5m" : "", searches: web ? num(web.max_uses) : 0, maxTokens: num(body.max_tokens), exact: s.pdfs > 0 || base > 40_000 };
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
const SPEED = { haiku: 250, sonnet: 120, opus: 100 };
const written = (model: string, ms: number, chars: number, most: number) => Math.min(most, Math.ceil(Math.max(chars / 2.5, (Math.max(0, ms) / 1000) * SPEED[MODELS[model]])));
/** A whole answer nobody waited for. With searches nothing is known: all that was held. */
export const stoppedCost = (model: string, z: Size, ms: number, held: number): number => (z.searches ? held : Math.min(held, worst(model, z, written(model, ms, 0, z.maxTokens))));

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
export type Month = { percent: number; level: Level; resets: string };
export const levelOf = (percent: number): Level => (percent >= 100 ? "paused" : percent >= 90 ? "small" : percent >= 75 ? "warn" : "ok");
/** From the database's answer. null: it is not one. */
export function monthOf(d: unknown): Month | null {
  if (!obj(d) || typeof d.percent !== "number" || typeof d.resets !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d.resets)) return null;
  const percent = Math.min(100, Math.max(0, Math.floor(d.percent)));
  return { percent, level: levelOf(percent), resets: d.resets };
}
export const MONTH_HEADER = "x-milo-month";
export const monthHeader = (m: Month): string => `percent=${m.percent}; level=${m.level}; resets=${m.resets}`;
const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
export const monthText = (m: Month): string => (m.percent >= 100 ? `You've used all of this month's AI. It starts again ${dayWords(m.resets)}.` : `There isn't enough left of this month's AI for that. It starts again ${dayWords(m.resets)}.`);
