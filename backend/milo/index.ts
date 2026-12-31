// Milo's backend door. The app never holds AI keys: it signs in, then every paid call comes through here.
// Routes: /milo/claude, /milo/tts, /milo/stt, /milo/lecture-stt, /milo/deepgram-token, /milo/usage, /milo/health,
//         /milo/job (a big job starts and ends: docs/jobs-and-budgets.md; needs 20270103000000_plans_jobs.sql),
//         /milo/room (one line from Milo in a study room; needs the study_rooms migration),
//         /milo/report, /milo/reports, /milo/report-delete ("Milo got this wrong", table wrong_reports)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { rateDecision, readCapped, REPORT_MAX_BYTES, validateReportBody } from "./reportCore.ts";
import { cleanShape, fromMilo, type Placed } from "./roomBoard.ts";
import { BEAT_MS, cleanBody, CLOSING_TEXT, costMicros, everyday, EVERYDAY_HEADER, fitsOf, forSmall, GIVEN_TEXT, HOWS, JOB_HEADER, JOB_LIMIT_TEXT, jobOf, JOBS, jobText, LECTURE_CALL, lectureText, leftOf, looseText, MONTH_HEADER, monthHeader, monthOf, monthText, MOST, NONE, roomOf, sizeOf, SMALL, soFar, StreamMeter, tokensOf, VOICE, VOICE_MODEL, voiceSettings, WHAT_HEADER, wavSeconds, whatOf, worst, type Month, type Size, type Tokens, type Why, emailMark } from "./spendCore.ts";
import { PICTURE, ROOM_HOWS, roomLine, roomPrompt, viewOf, type RoomHow, type RoomSeen } from "./roomMilo.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ANTHROPIC = () => (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim();
const ELEVEN = () => (Deno.env.get("ELEVENLABS_API_KEY") ?? "").trim();
const DEEPGRAM = () => (Deno.env.get("DEEPGRAM_API_KEY") ?? "").trim();

const DEFAULT_VOICE = "bIHbv24MWmeRgasZH58o";

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

const LIMIT_TEXT = "You've hit today's limit. It resets at midnight.";

async function allow(uid: string, kind: string, amount: number): Promise<boolean> {
  const { data, error } = await admin.rpc("bump_usage", { p_user: uid, p_kind: kind, p_amount: Math.max(0, Math.round(amount)) });
  if (error) console.error("bump_usage", error.message);
  return !error && data === true;
}

// ---- the monthly limit (spendCore.ts, supabase/migrations/20261230000000_spend_limits.sql) ----
// Every AI call, and every line spoken or heard here: hold the most it can cost, make it, settle what it did cost. No hold, no
// call. Not counted: what goes to Deepgram straight from the Mac with a pass from deepgram-token (his ears, and class recordings).
// None is given out once the month is used up.
// A pass lasts 10 minutes but a line opened with it can stay open longer, and nobody tells us how long: only the daily count of
// passes holds that. To close it, the sound would have to go through a server of ours, or Deepgram's own usage be read back.
type Call = { id: string; model: string; size: Size; held: number; month: Month | null; at: number; /** it counted in the student's open job */ job?: boolean };
type Body = Record<string, unknown> & { model: string };
// Small questions have an allowance of their own, outside the month (spendCore.ts, everyday; 20270102000000_everyday.sql).
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
/** Goes on after the answer has ended, or the student has left. */
const later = (p: Promise<unknown>) => {
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
  else void p.catch(() => {});
};
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
const AI = "https://api.anthropic.com/v1/messages";
const aiHeaders = () => ({ "content-type": "application/json", "x-api-key": ANTHROPIC(), "anthropic-version": "2023-06-01" });
const withJob = (res: Response, c: Call) => (c.job && res.headers.set(JOB_HEADER, "in"), withMonth(res, c.month));
const withMonth = (res: Response, m: Month | null) => (m && (res.headers.set(MONTH_HEADER, monthHeader(m)), m.everyday && res.headers.set(EVERYDAY_HEADER, m.everyday)), res);

/** The AI service's own count of a request (free, and it makes no answer). null: it couldn't say. */
async function counted(body: Body, ms: number): Promise<number | null> {
  const { model, messages, system, tools, tool_choice } = forSmall(body); // (the same count for both models; a forced tool is refused here too)
  try {
    const res = await fetch(`${AI}/count_tokens`, { method: "POST", headers: aiHeaders(), body: JSON.stringify({ model, messages, system, tools, tool_choice }), signal: AbortSignal.timeout(ms) });
    const n = res.ok ? (await res.json())?.input_tokens : null;
    return typeof n === "number" && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** A refusal for this month. An app from before the monthly limit knows only "limit", and then says our words; any other word
 *  there made it say "give me a second". The new one says who it is. */
const noMonth = (req: Request, m: Month, heard = false) => withMonth(json(429, { error: req.headers.has(MONTH_HEADER) ? "month_limit" : "limit", why: "month_limit", text: monthText(m, new Date(), heard), resets: m.resets, ...(m.everyday ? { everyday: m.everyday } : {}) }), m);
const busy = (m: Month | null, seconds = 3) => {
  const res = withMonth(json(429, { error: "busy", text: "I'm doing a lot at once. Give me a second." }), m);
  res.headers.set("retry-after", String(seconds));
  return res;
};
type Ask = { feature: string; model: string; most: number; small?: string | null; smallMost?: number | null; kind: string; amount: number; /** the most it can cost in the everyday lane, when it may go there */ every?: number | null; everyFirst?: boolean; what?: string | null; /** the job it says it belongs to */ job?: string | null };
const looked = new Set<string>();
/** This email had an account that was deleted this month: its month goes on (milo-account, spend_left). Looked up once for each
 *  account while this function lives, before its first AI. It can't be looked up: he answers all the same. */
async function sameMonth(uid: string, email: string | undefined): Promise<void> {
  if (!email || looked.has(`${uid} ${email}`)) return;
  try {
    const { error } = await admin.rpc("spend_take", { p_user: uid, p_who: await emailMark(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, email) });
    if (error) return console.error("spend_take", error.message);
    if (looked.size > 20_000) looked.clear();
    looked.add(`${uid} ${email}`);
  } catch (e) {
    console.error("spend_take", (e as Error).message);
  }
}
/** Holds this much, and counts it for today, in one step. Waits a little while calls that are still running are in the way. */
async function reserve(req: Request, uid: string, a: Ask): Promise<{ no: Response } | { id: string; model: string; held: number; month: Month; /** paid by the everyday lane */ every: boolean; job: boolean }> {
  for (const from = Date.now(); ; ) {
    const { data, error } = await admin.rpc("spend_hold", { p_user: uid, p_feature: a.feature, p_model: a.model, p_held: a.most, p_small_model: a.small ?? null, p_small_held: a.smallMost ?? null, p_most_open: MOST.open, p_kind: a.kind, p_amount: a.amount, p_every_held: a.every ?? null, p_every_first: a.everyFirst ?? false, p_what: a.what ?? null, ...(a.job ? { p_job: a.job } : {}) }); // (no job, no word of it: works on a database from before jobs too)
    const d = data as { state?: string; id?: string; model?: string; bucket?: string; job?: boolean; why?: string } | null, month = monthOf(data);
    if (error || !month) {
      console.error("spend_hold", error?.message ?? "no answer");
      return { no: json(500, { error: "limit_check_failed", text: "I couldn't check your account just now. Try again in a moment." }) };
    }
    if (d?.state === "ok" && d.id && d.bucket === "every") return { id: d.id, model: SMALL, held: a.every as number, month, every: true, job: false };
    if (d?.state === "ok" && d.id) return { id: d.id, model: d.model ?? a.model, held: d.model === a.small && a.small ? (a.smallMost as number) : a.most, month, every: false, job: d.job === true };
    if (d?.state === "month_limit") return { no: noMonth(req, month, ["tts", "stt"].includes(a.feature)) };
    if (d?.state === "closing") return { no: json(403, { error: "closing", text: CLOSING_TEXT }) };
    // (no retry-after: asking again changes nothing. The app ends the job, and it is given back)
    if (d?.state === "job_limit") return { no: withMonth(json(429, { error: "job_limit", text: JOB_LIMIT_TEXT }), month) };
    if (d?.state === "busy" && d.why === "job") return { no: busy(month, 10) }; // (a job keeps that room, perhaps for long: nobody waits for it here)
    if (d?.state === "lecture_limit") return { no: withMonth(json(429, { error: "lecture_limit", text: lectureText(month), resets: month.resets }), month) };
    if (d?.state === "day_limit" && d.why === "loose") return { no: withMonth(json(429, { error: "limit", why: "day_money", text: looseText(month) }), month) };
    if (d?.state === "day_limit") return { no: withMonth(json(429, { error: a.feature === "lecture" ? "lecture_limit" : "limit", text: LIMIT_TEXT }), month) };
    if (Date.now() - from > 9000 || req.signal.aborted) return { no: busy(month) }; // (the app waits and asks again)
    await wait(1500);
  }
}
/** Holds an AI call. The body comes back as it goes to the model that really runs. */
async function hold(req: Request, uid: string, feature: string, asked: Body & { max_tokens: number }, what: string | null, job: string | null = null): Promise<{ no: Response } | { call: Call; body: Body }> {
  const { exact, pictures, ...size } = sizeOf(asked);
  if (exact) {
    const n = await counted(asked, exact === "must" ? 20_000 : 3000);
    if (n) size.base = n + 500;
    else if (exact === "must") return { no: json(422, { error: "pdf_not_counted", text: "I couldn't read that PDF just now. Try again in a minute, or send me fewer pages." }) };
  }
  const small = asked.model === SMALL || pictures ? null : SMALL; // (pictures stay on the big one, as in the app's own guard)
  const ev = feature === "claude" ? everyday(asked, what) : null, evSize: Size | null = ev && (ev.first ? size : sizeOf(ev.body)); // (priced as the body that is really sent)
  const r = await reserve(req, uid, { feature, what, job, every: evSize && worst(SMALL, evSize), everyFirst: ev?.first, model: asked.model, most: worst(asked.model, size), small, smallMost: small ? worst(small, size) : null, kind: "claude", amount: 1 });
  if ("no" in r) return r;
  if (r.every && ev && evSize) return { call: { ...r, size: evSize, at: Date.now() }, body: ev.body };
  return { call: { ...r, size, at: Date.now() }, body: r.model === asked.model ? asked : forSmall(asked) };
}
/** While it runs, what it can have cost so far is written down: that is charged if this function is killed. Ends by itself. */
function beating(c: Call, now: () => number = () => soFar(c.model, c.size, Date.now() - c.at, c.held)): () => void {
  const beat = () => later(Promise.resolve(admin.rpc("spend_beat", { p_id: c.id, p_micros: now() })).then(() => {}, () => {}));
  beat();
  const t = setInterval(beat, BEAT_MS);
  return () => clearInterval(t);
}
/** Never throws. If it can't be written down, the hold stays and is charged in full after 15 minutes. */
async function settle(id: string, status: "done" | "cut" | "released", cost: number, t: Tokens = NONE): Promise<void> {
  for (let i = 0; i < 4; i++) {
    if (i) await wait(400 * i);
    try {
      const { error } = await admin.rpc("spend_settle", { p_id: id, p_status: status, p_cost: cost, p_in: Math.round(t.in), p_out: t.out, p_read: t.read, p_write: t.write + t.writeHour, p_searches: t.searches });
      if (!error) return;
      console.error("spend_settle", error.message);
    } catch (e) {
      console.error("spend_settle", (e as Error).message);
    }
  }
}
/** A whole answer that came: its own count, or all that was held when it has none. */
const settleWhole = (c: Call, d: unknown) => {
  const t = tokensOf((d as { usage?: unknown } | null)?.usage);
  return settle(c.id, "done", t ? costMicros(c.model, t) : c.held, t ?? NONE);
};

let bigOpen = 0; // (big requests held in this function's memory right now)
async function claude(req: Request, uid: string) {
  if (!ANTHROPIC()) return json(503, { error: "not_configured", text: "Milo's brain isn't set up on the server yet." });
  if (Number(req.headers.get("content-length") ?? 0) > MOST.body) return tooBig();
  let mine = false; // (it has one of the big places)
  const sent = () => (mine && bigOpen--, (mine = false)); // once
  try {
    // Counted while it is read: the length it says it has may be missing on its way here, and a small one must never wait for that.
    let full = false;
    const raw = await readBody(req.body, () => (full = bigOpen >= MOST.bigAtOnce) ? false : (bigOpen++, (mine = true)));
    if (raw === null) return full ? busy(null, 10) : tooBig();
    return await claudeBody(req, uid, raw, sent);
  } finally {
    sent();
  }
}
const tooBig = () => json(413, { error: "too_big", text: "That's too much for me to read at once. Send me a smaller piece." });
/** The whole body, or null: too big, or `more` said no when it turned out to be a big one. */
async function readBody(body: ReadableStream<Uint8Array> | null, more: () => boolean): Promise<string | null> {
  if (!body) return "";
  const reader = body.getReader(), parts: Uint8Array[] = [];
  for (let n = 0, big = false; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MOST.body || (!big && n > MOST.big && !(big = more()))) return (void reader.cancel().catch(() => {}), null);
    parts.push(value);
  }
  return await new Blob(parts as BlobPart[]).text();
}

async function claudeBody(req: Request, uid: string, raw: string, sent: () => void) {
  let clean: ReturnType<typeof cleanBody>;
  try {
    clean = cleanBody(JSON.parse(raw));
  } catch {
    return json(400, { error: "bad_messages" });
  }
  if (!clean.ok) return json(400, { error: clean.error });
  const h = await hold(req, uid, "claude", clean.body, whatOf(req.headers.get(WHAT_HEADER)), jobId(req.headers.get(JOB_HEADER)));
  if ("no" in h) return h.no;
  const { call } = h, ms = () => Date.now() - call.at, streamed = h.body.stream === true;
  const payload = JSON.stringify(h.body);

  const stop = new AbortController(), still = beating(call);
  let over = false; // (settled, or about to be: only the first one counts)
  const once = (go: () => Promise<void>) => {
    if (over) return;
    over = true;
    still();
    later(go());
  };
  const meter = new StreamMeter();
  const end = (how: "end" | "cut" | "broke") =>
    once(() => {
      const s = meter.settle(how, call.model, call.size, ms(), call.held);
      return settle(call.id, s.status, s.cost, s.tokens);
    });
  const left = () => (end("cut"), stop.abort());
  // A streamed answer stops when the student does. A whole one can't be stopped at the AI's side for sure, and its price is only
  // known at its end: it is finished, and its true count settled, whether anyone still waits or not.
  if (streamed) req.signal.addEventListener("abort", left);
  if (req.signal.aborted) return (once(() => settle(call.id, "released", 0)), json(499, { error: "stopped" }));

  const ask = async (): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(AI, { method: "POST", headers: aiHeaders(), body: payload, signal: stop.signal });
    } catch (e) {
      once(() => settle(call.id, "released", 0)); // (nothing came back; when the student left, that was settled already)
      throw e;
    } finally {
      sent();
    }
    const type = res.headers.get("content-type") ?? "application/json";
    if (!res.ok) {
      once(() => settle(call.id, "released", 0));
      // Anthropic said no: keep its reason in the function logs (no key, no prompt text) so a failing CI is explainable.
      const text = await res.text();
      console.error("anthropic_error", res.status, call.model, text.slice(0, 400));
      return withJob(new Response(text, { status: res.status, headers: { "content-type": type } }), call);
    }
    if (!streamed || !res.body) {
      // (dropped halfway: what it can have cost by now)
      const text = await res.text().catch((e) => (once(() => settle(call.id, "cut", soFar(call.model, call.size, ms(), call.held))), Promise.reject(e)));
      let d: unknown = null;
      try {
        d = JSON.parse(text);
      } catch {
        /* no count in it: all that was held */
      }
      once(() => settleWhole(call, d));
      return withJob(new Response(text, { status: res.status, headers: { "content-type": type } }), call);
    }
    // Every piece goes on the moment it comes, as it came; the counts are read on the side.
    const reader = res.body.getReader();
    const out = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          try {
            const { done, value } = await reader.read();
            if (done) return (end("end"), c.close());
            c.enqueue(value);
            meter.feed(value);
          } catch (e) {
            end("broke");
            c.error(e);
          }
        },
        cancel: left,
      },
      { highWaterMark: 0 },
    );
    return withJob(new Response(out, { status: res.status, headers: { "content-type": type } }), call);
  };
  const work = ask();
  if (!streamed) later(work.catch(() => {}));
  return await work;
}

/** Voice: the price is known before the call. Held, then paid when it worked. */
async function voiceHold(req: Request, uid: string, feature: string, micros: number, amount: number) {
  const r = await reserve(req, uid, { feature, model: feature, most: Math.ceil(micros), kind: feature === "tts" ? "tts_chars" : feature, amount });
  return "no" in r ? r : { ok: (worked: boolean) => later(settle(r.id, worked ? "done" : "released", worked ? r.held : 0)) };
}

async function tts(req: Request, uid: string) {
  if (!ELEVEN()) return json(503, { error: "not_configured" });
  const raw = await readCapped(req.body, 100_000);
  let b: Record<string, unknown> | null = null;
  try {
    b = raw ? JSON.parse(raw) : null;
  } catch {
    /* refused below */
  }
  const text = typeof b?.text === "string" ? b.text.trim() : "";
  if (!b || !text || text.length > 2500) return json(400, { error: "bad_text" });
  const h = await voiceHold(req, uid, "tts", text.length * VOICE.letter, text.length);
  // (not a 429: the app asks again and again on those, and this one stays. It reads the word "limit" and falls silent.)
  if ("no" in h) return h.no.status !== 429 || h.no.headers.has("retry-after") ? h.no : json(403, { ...(await h.no.json()), error: "limit" });
  const voice = typeof b.voice === "string" && /^[A-Za-z0-9]{10,40}$/.test(b.voice) ? b.voice : DEFAULT_VOICE;
  // the model and the settings are ours: another model can cost several times as much
  const payload: Record<string, unknown> = { text, model_id: VOICE_MODEL, voice_settings: voiceSettings(b.voice_settings) };
  if (typeof b.previous_text === "string") payload.previous_text = b.previous_text.slice(0, 1000);
  if (typeof b.next_text === "string") payload.next_text = b.next_text.slice(0, 1000);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": ELEVEN(), "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify(payload),
  }).catch(() => null);
  h.ok(!!res?.ok);
  if (!res) return json(502, { error: "tts_failed" });
  return new Response(res.body, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "audio/mpeg" } });
}

async function stt(req: Request, uid: string) {
  if (!DEEPGRAM() && !ELEVEN()) return json(503, { error: "not_configured" });
  if (Number(req.headers.get("content-length") ?? 0) > 15_000_000) return json(400, { error: "bad_audio" });
  const audio = new Uint8Array(await req.arrayBuffer());
  const seconds = audio.length > 15_000_000 ? null : wavSeconds(audio);
  if (seconds === null) return json(400, { error: "bad_audio" });
  const h = await voiceHold(req, uid, "stt", seconds * VOICE.second, 1);
  if ("no" in h) return h.no;
  let text: string | null = null, status = 502;
  try {
    if (DEEPGRAM()) {
      const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&language=en&keyterm=Milo", {
        method: "POST",
        headers: { Authorization: `Token ${DEEPGRAM()}`, "content-type": "audio/wav" },
        body: audio,
      });
      if (res.ok) text = ((await res.json())?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim();
    }
    if (text === null && ELEVEN()) {
      const form = new FormData();
      form.append("model_id", "scribe_v1");
      form.append("language_code", "en");
      form.append("tag_audio_events", "false");
      form.append("file", new Blob([audio], { type: "audio/wav" }), "speech.wav");
      const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": ELEVEN() }, body: form });
      if (res.ok) text = ((await res.json())?.text ?? "").trim();
      else status = res.status;
    }
  } catch (e) {
    console.error("stt", (e as Error).message);
  }
  h.ok(text !== null);
  return text === null ? json(status, { ok: false, error: "stt_failed" }) : json(200, { ok: true, text });
}

/** A piece of a class, for a Mac that can't hear it itself: a WAV in, its words out, in paragraphs. Counts in the month, and 300
 *  minutes a month at most (spend_hold counts the seconds from what was held and paid). Email accounts only. */
async function lectureStt(req: Request, uid: string, guest: boolean) {
  if (!DEEPGRAM()) return json(503, { error: "not_configured" });
  if (guest) return json(429, { error: "lecture_limit", why: "guest", text: "Sign in with your email in Settings, Account, and I can turn your classes into notes this way." });
  if (Number(req.headers.get("content-length") ?? 0) > 15_000_000) return json(413, { error: "too_big" });
  const audio = new Uint8Array(await req.arrayBuffer());
  const seconds = audio.length > 15_000_000 ? null : wavSeconds(audio);
  if (seconds === null) return json(400, { error: "bad_audio" });
  if (seconds > LECTURE_CALL) return json(413, { error: "too_long" });
  const h = await voiceHold(req, uid, "lecture", seconds * VOICE.lecture, 1);
  if ("no" in h) return h.no;
  let text: string | null = null;
  try {
    const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&paragraphs=true&language=en", {
      method: "POST",
      headers: { Authorization: `Token ${DEEPGRAM()}`, "content-type": "audio/wav" },
      body: audio,
      signal: AbortSignal.timeout(80_000), // (the app waits 90)
    });
    if (res.ok) {
      const alt = (await res.json())?.results?.channels?.[0]?.alternatives?.[0];
      text = String(alt?.paragraphs?.transcript ?? alt?.transcript ?? "").trim();
    } else console.error("lecture-stt", res.status);
  } catch (e) {
    console.error("lecture-stt", (e as Error).message);
  }
  h.ok(text !== null);
  return text === null ? json(502, { error: "stt_failed" }) : json(200, { ok: true, text });
}

async function deepgramToken(req: Request, uid: string) {
  if (!DEEPGRAM()) return json(503, { error: "not_configured" });
  const month = monthOf((await admin.rpc("spend_state", { p_user: uid })).data);
  if (!month) return json(500, { error: "limit_check_failed" });
  if (month.percent >= 100) return noMonth(req, month, true); // (what a pass is used for can't be counted here: none without room)
  if (!(await allow(uid, "deepgram_token", 1))) return json(429, { error: "limit", text: LIMIT_TEXT });
  const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: { Authorization: `Token ${DEEPGRAM()}`, "content-type": "application/json" },
    body: JSON.stringify({ ttl_seconds: 600 }),
  });
  if (!res.ok) return json(res.status, { error: "grant_failed" });
  const d = await res.json();
  return json(200, { access_token: d.access_token, expires_in: d.expires_in ?? 600 });
}

// ---- "Milo got this wrong" reports -----------------------------------------------------------------------------
// Every report call runs as the STUDENT (their token, row-level security on), never the service role: the table's
// policies keep each student to their own rows even if this code had a bug. The table also has its own size checks
// and rate-limit trigger (supabase/migrations/20261202000000_wrong_reports.sql).
const asStudent = (token: string) =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function report(req: Request, token: string) {
  if (Number(req.headers.get("content-length") ?? 0) > REPORT_MAX_BYTES) return json(413, { error: "too_big" });
  // hard cap while reading, even for a chunked body with no (or a false) content-length
  const raw = await readCapped(req.body, REPORT_MAX_BYTES);
  if (raw === null) return json(413, { error: "too_big" });
  const v = validateReportBody(raw); // size limits, masking again, unknown fields dropped
  if (!v.ok) return json(v.status, { error: v.error });
  const db = asStudent(token);
  // the student's report times from the append-only log (deleting reports doesn't reset them)
  const { data: recent, error: readErr } = await db.rpc("wrong_report_times");
  if (readErr) return json(500, { error: "server_error" });
  const rate = rateDecision(((recent ?? []) as string[]).map((t) => Date.parse(t)), Date.now());
  if (!rate.ok) return json(429, { error: "rate_limited", text: `That's a lot of reports. Try again in ${rate.retryMinutes} minute${rate.retryMinutes === 1 ? "" : "s"}.` });
  const { data, error } = await db.from("wrong_reports").insert(v.payload).select("id").single();
  if (error) return json(error.message.includes("rate_limited") ? 429 : 400, { error: error.message.includes("rate_limited") ? "rate_limited" : "rejected" });
  return json(200, { ok: true, id: data?.id });
}

async function reports(token: string) {
  const { data, error } = await asStudent(token)
    .from("wrong_reports")
    .select("id, created_at, student_text, milo_text, correction, feature")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return json(500, { error: "server_error" });
  return json(200, { reports: data ?? [] });
}

async function reportDelete(req: Request, token: string) {
  const b = await req.json().catch(() => null);
  const id = typeof b?.id === "string" ? b.id : "";
  if (!UUID.test(id)) return json(400, { error: "bad_id" });
  const { error } = await asStudent(token).from("wrong_reports").delete().eq("id", id);
  if (error) return json(500, { error: "server_error" });
  return json(200, { ok: true });
}

async function usage(uid: string) {
  const { data } = await admin.from("usage").select("kind, amount").eq("user_id", uid).eq("day", new Date().toISOString().slice(0, 10));
  const state = (await admin.rpc("spend_state", { p_user: uid })).data as { limit?: unknown; spent?: unknown; held?: unknown; reserved?: unknown } | null, month = monthOf(state);
  const left = Number(state?.limit) - Number(state?.spent) - (Number(state?.held) || 0) - (Number(state?.reserved) || 0); // (what runs now keeps its room)
  return json(200, { usage: data ?? [], ...(month ? { month } : {}), ...(month && Number.isFinite(left) ? { left: leftOf(Math.max(0, left), month.guest === true) } : {}) });
}

/** A uuid as the app makes one, or null: then the call is one like any other. */
const jobId = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);
/** A big job starts (is there room for all it may cost?) or ends (a failed one is given back). The rules: spend_job_open, spend_job_end. */
const SETTLING_MS = 700, LOOK_MS = 200;
async function job(req: Request, uid: string, guest: boolean) {
  const from = Date.now();
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse((await readCapped(req.body, 2000)) ?? "null");
  } catch {
    /* refused below */
  }
  const id = jobId(b?.id);
  if (b?.op === "open" && id) {
    const j = jobOf(b.kind, b.size, b.pages);
    if (!j) return json(400, { error: "bad_kind" });
    const need = roomOf(j, guest), open = () => admin.rpc("spend_job_open", { p_user: uid, p_id: id, p_kind: j.kind, p_size: j.size, p_usual: j.usual, p_room: need, p_stop: j.stop });
    type Opened = { state?: string; free?: number; held?: number; again?: string } | null;
    let { data, error } = await open();
    // The call just before it (the first look at a page, the list of a homework) is answered, and holds its room a moment longer: then it isn't
    // full, and looked at again. Not for long: the app waits 1 s for this answer, and goes on without it.
    // The same when it is too much for the month all the same: what it held is a part of "the first 5 problems".
    const inTheWay = (d: Opened) => {
      const free = Number(d?.free) || 0, held = Number(d?.held) || 0;
      return d?.state === "busy" ? free + held >= need : d?.state === "room" && held > 0 && fitsOf(j, free + held, guest) > fitsOf(j, free, guest);
    };
    for (let d = data as Opened; !error && inTheWay(d) && Date.now() - from + LOOK_MS <= SETTLING_MS; d = data as Opened) {
      await wait(LOOK_MS);
      ({ data, error } = await open());
    }
    const month = monthOf(data), d = data as Opened;
    if (error || !month || !d?.state) return console.error("spend_job_open", error?.message ?? "no answer"), json(500, { error: "limit_check_failed" });
    if (d.state === "ok") return withMonth(json(200, { ok: true, id, month }), month);
    const why = d.state as Why, fits = ["room", "busy", "guest"].includes(why) ? fitsOf(j, Number(d.free) || 0, guest) : 0, resets = d.again ?? month.resets;
    return withMonth(json(200, { ok: false, why, text: jobText(why, month, j, fits, resets), ...(fits ? { fits, unit: JOBS[j.kind].unit } : {}), resets, month }), month);
  }
  if (b?.op === "end" && id && HOWS.includes(String(b.how))) {
    const { data, error } = await admin.rpc("spend_job_end", { p_user: uid, p_id: id, p_how: b.how });
    const month = monthOf(data), d = data as { state?: string; how?: string; given?: "all" | "part" | "none" } | null;
    if (error || !month || !d) return console.error("spend_job_end", error?.message ?? "no answer"), json(500, { error: "limit_check_failed" });
    if (d.state !== "ended" || !d.given) return withMonth(json(200, { ok: false, why: "unknown", month }), month);
    return withMonth(json(200, { ok: true, how: d.how, given: d.given, ...(GIVEN_TEXT[d.given] ? { text: GIVEN_TEXT[d.given] } : {}), month }), month);
  }
  return json(400, { error: "bad_job" });
}

// ---- Milo in a study room ----------------------------------------------------------------------------------------
// Everything is read as the STUDENT who asked (row-level security: a room they aren't active in reads as nothing, and the
// other one's answer only once both are shown). Only the finished line is written with the service role, because no student
// may write as Milo. It counts against the asking student's day.
async function room(req: Request, token: string, uid: string) {
  const b = await req.json().catch(() => null);
  const how = b?.how as RoomHow, id = String(b?.room_id ?? ""), item = String(b?.item_id ?? "");
  if (!UUID.test(id) || !ROOM_HOWS.includes(how) || (item && !UUID.test(item)) || (how === "over" && !item)) return json(400, { error: "bad_request" });
  if (!ANTHROPIC()) return json(503, { error: "not_configured" });
  const db = asStudent(token);
  const inRoom = async () => (await db.from("study_room_members").select("user_id, display_name, status").eq("room_id", id).order("joined_at", { ascending: true })).data?.filter((m) => m.status === "active") ?? [];
  const people = await inRoom();
  if (!people.some((m) => m.user_id === uid)) return json(403, { error: "not_in_room" });
  const [r, lines, recent, one, answers, drawn] = await Promise.all([
    db.from("study_rooms").select("class_name, topic").eq("id", id).single(),
    db.from("study_room_messages").select("author_name, kind, body").eq("room_id", id).order("created_at", { ascending: false }).limit(40),
    db.from("study_room_items").select("id, added_by_name, kind, title, data, revealed_at").eq("room_id", id).order("created_at", { ascending: false }).limit(200), // (all of them: roomPrompt picks)
    item ? db.from("study_room_items").select("id, added_by_name, kind, title, data, revealed_at").eq("room_id", id).eq("id", item) : Promise.resolve({ data: [], error: null }),
    item ? db.from("study_room_answers").select("user_id, answer").eq("item_id", item) : Promise.resolve({ data: [], error: null }),
    db.from("study_room_board").select("id, added_by, data, rev").eq("room_id", id).eq("gone", "false").order("rev", { ascending: false }).limit(1000),
  ]);
  if (r.error || lines.error || recent.error || one.error || answers.error || drawn.error) return json(500, { error: "server_error" });
  const on = one.data[0], things = [...recent.data.filter((t) => t.id !== item).reverse(), ...one.data];
  if (item && (!on || (how === "over" && !on.revealed_at))) return json(409, { error: "not_ready" });
  const nameOf = (u: string) => people.find((m) => m.user_id === u)?.display_name ?? "someone who left";
  const board = drawn.data.reverse().flatMap((x): Placed[] => {
    const data = cleanShape(x.data); // (a changed app can store any object: only real shapes count)
    return data ? [{ id: x.id, by: x.added_by ? nameOf(x.added_by) : "Milo", milo: !x.added_by, data }] : [];
  });
  const picture = typeof b.picture === "string" && PICTURE.test(b.picture) ? b.picture : undefined;
  const seen: RoomSeen = {
    board,
    picture,
    asker: nameOf(uid),
    className: r.data.class_name,
    topic: r.data.topic ?? "",
    names: people.map((m) => m.display_name),
    lines: lines.data.reverse().map((l) => ({ by: l.author_name, milo: l.kind === "milo", body: l.body })),
    things: things.map((t) => ({ id: t.id, by: t.added_by_name, kind: t.kind, title: t.title, data: t.data })),
    answers: answers.data.map((a) => ({ by: nameOf(a.user_id), answer: a.answer })),
  };
  const h = await hold(req, uid, "room", { model: "claude-sonnet-5-5", output_config: { effort: "low" }, ...roomPrompt(seen, how, item || undefined) }, "room");
  if ("no" in h) return h.no;
  const { call, body } = h, still = beating(call);
  const res = await fetch(AI, { method: "POST", headers: aiHeaders(), body: JSON.stringify(body) }).catch(() => null);
  if (!res?.ok) return (still(), later(settle(call.id, "released", 0)), console.error("room", res?.status), withMonth(json(502, { error: "ai_failed" }), call.month));
  const answer = await res.json().catch(() => null);
  still();
  later(settleWhole(call, answer));
  if (!answer) return withMonth(json(502, { error: "ai_failed" }), call.month);
  const did = fromMilo(answer.content, board, { view: viewOf(b.view), batch: crypto.randomUUID().slice(0, 8), me: people[1]?.user_id === uid ? 1 : 0, both: how === "duet", ...(how === "over" ? { over: item } : {}) });
  const line = roomLine(did.say) || (did.shapes.length ? "It's on the screen." : "");
  if (!line) return json(502, { error: "ai_failed" });
  if (!(await inRoom()).some((m) => m.user_id === uid)) return json(403, { error: "not_in_room" }); // left while he was thinking
  if (did.shapes.length) {
    const put = await admin.from("study_room_board").insert(did.shapes.map((s) => ({ room_id: id, id: s.id, data: s.data })));
    if (put.error) return json(409, { error: /^(not_in_room|screen_full)$/.test(put.error.message) ? put.error.message : "server_error" });
  }
  const { error } = await admin.from("study_room_messages").insert({ room_id: id, kind: "milo", body: line });
  if (error) return json(409, { error: /^(not_in_room|too_many_messages)$/.test(error.message) ? error.message : "server_error" });
  return withMonth(json(200, { ok: true }), call.month);
}

Deno.serve(async (req: Request) => {
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  // Which keys are stored (yes/no only). Makes no paid calls.
  if (route === "health") return json(200, { anthropic: !!ANTHROPIC(), elevenlabs: !!ELEVEN(), deepgram: !!DEEPGRAM() });
  if (req.method !== "POST") return json(405, { error: "post_only" });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data, error } = await admin.auth.getUser(token);
  const user = data?.user;
  if (error || !user) return json(401, { error: "signed_out", text: "Sign in to Milo first." });

  try {
    if (["claude", "tts", "stt", "lecture-stt", "deepgram-token", "usage", "room", "job"].includes(route ?? "")) await sameMonth(user.id, user.email);
    switch (route) {
      case "claude": return await claude(req, user.id);
      case "tts": return await tts(req, user.id);
      case "stt": return await stt(req, user.id);
      case "lecture-stt": return await lectureStt(req, user.id, user.is_anonymous === true);
      case "deepgram-token": return await deepgramToken(req, user.id);
      case "job": return await job(req, user.id, user.is_anonymous === true);
      case "usage": return await usage(user.id);
      case "room": return await room(req, token, user.id);
      case "report": return await report(req, token);
      case "reports": return await reports(token);
      case "report-delete": return await reportDelete(req, token);
      default: return json(404, { error: "no_route" });
    }
  } catch (e) {
    console.error(route, (e as Error).message);
    return json(500, { error: "server_error" });
  }
});
