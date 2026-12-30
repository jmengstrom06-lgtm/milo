// Milo's backend door. The app never holds AI keys: it signs in, then every paid call comes through here.
// Routes: /milo/claude, /milo/tts, /milo/stt, /milo/deepgram-token, /milo/usage, /milo/health,
//         /milo/room (one line from Milo in a study room; needs the study_rooms migration),
//         /milo/report, /milo/reports, /milo/report-delete ("Milo got this wrong", table wrong_reports)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { rateDecision, readCapped, REPORT_MAX_BYTES, validateReportBody } from "./reportCore.ts";
import { cleanShape, fromMilo, type Placed } from "./roomBoard.ts";
import { cleanBody, costMicros, MONTH_HEADER, monthHeader, monthOf, monthText, MOST, NONE, sizeOf, SMALL, StreamMeter, stoppedCost, tokensOf, worst, type Month, type Size, type Tokens } from "./spendCore.ts";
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
// Every AI call: hold the most it can cost, make it, settle what it did cost. No hold, no call. Not counted yet: tts, stt and
// deepgram-token have only their daily counts, so a student's voice is not part of the monthly limit.
type Call = { id: string; model: string; size: Size; held: number; month: Month | null; at: number };
type Body = Record<string, unknown> & { model: string };
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
/** Goes on after the answer has ended. */
const later = (p: Promise<unknown>) => {
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
};
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
const AI = "https://api.anthropic.com/v1/messages";
const aiHeaders = () => ({ "content-type": "application/json", "x-api-key": ANTHROPIC(), "anthropic-version": "2023-06-01" });
const withMonth = (res: Response, m: Month | null) => (m && res.headers.set(MONTH_HEADER, monthHeader(m)), res);

/** The AI service's own count of a long request (free, and it makes no answer). null: it couldn't say. */
async function counted(body: Body): Promise<number | null> {
  const { model, messages, system, tools, tool_choice } = body;
  try {
    const res = await fetch(`${AI}/count_tokens`, { method: "POST", headers: aiHeaders(), body: JSON.stringify({ model, messages, system, tools, tool_choice }), signal: AbortSignal.timeout(10_000) });
    const n = res.ok ? (await res.json())?.input_tokens : null;
    return typeof n === "number" && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Counts it for today and holds its most for this month. The body comes back with the model that really runs. */
async function hold(uid: string, feature: string, asked: Body): Promise<{ no: Response } | { call: Call; body: Body }> {
  if (!(await allow(uid, "claude", asked.model.includes("opus") ? 5 : 1))) return { no: json(429, { error: "limit", text: LIMIT_TEXT }) };
  const { exact, ...size } = sizeOf(asked);
  if (exact) {
    const n = await counted(asked);
    if (n) size.base = n + 500;
  }
  const small = asked.model === SMALL ? null : SMALL;
  const most = worst(asked.model, size), smallMost = small ? worst(small, size) : null;
  for (let i = 0; ; i++) {
    const { data, error } = await admin.rpc("spend_hold", { p_user: uid, p_feature: feature, p_model: asked.model, p_held: most, p_small_model: small, p_small_held: smallMost, p_most_open: MOST.open });
    const d = data as { state?: string; id?: string; model?: string } | null, month = monthOf(data);
    if (error || !month) {
      console.error("spend_hold", error?.message ?? "no answer");
      return { no: json(500, { error: "limit_check_failed", text: "I couldn't check your account just now. Try again in a moment." }) };
    }
    if (d?.state === "ok" && d.id && (d.model === asked.model || d.model === small)) {
      const model = d.model as string;
      return { call: { id: d.id, model, size, held: model === asked.model ? most : (smallMost as number), month, at: Date.now() }, body: { ...asked, model } };
    }
    if (d?.state === "month_limit") return { no: withMonth(json(429, { error: "month_limit", text: monthText(month), resets: month.resets }), month) };
    // busy: other calls of theirs are still running. They usually end soon.
    if (i >= 3) return { no: withMonth(json(429, { error: "busy", text: "I'm doing a lot at once. Give me a second." }), month) };
    await wait(1500);
  }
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

async function claude(req: Request, uid: string) {
  if (!ANTHROPIC()) return json(503, { error: "not_configured", text: "Milo's brain isn't set up on the server yet." });
  const big = () => json(413, { error: "too_big", text: "That's too much for me to read at once. Send me a smaller piece." });
  if (Number(req.headers.get("content-length") ?? 0) > MOST.body) return big();
  let raw = await readCapped(req.body, MOST.body);
  if (raw === null) return big();
  let given: unknown = null;
  try {
    given = JSON.parse(raw);
  } catch {
    /* refused below */
  }
  raw = "";
  const clean = cleanBody(given);
  if (!clean.ok) return json(400, { error: clean.error });
  const h = await hold(uid, "claude", clean.body);
  if ("no" in h) return h.no;
  const { call, body } = h, ms = () => Date.now() - call.at;

  const stop = new AbortController();
  let over = false; // (settled, or about to be: only the first one counts)
  const once = (go: () => Promise<void>) => {
    if (over) return;
    over = true;
    later(go());
  };
  let gone = () => once(() => settle(call.id, "cut", stoppedCost(call.model, call.size, ms(), call.held)));
  const left = () => (gone(), stop.abort());
  req.signal.addEventListener("abort", left);
  if (req.signal.aborted) return (once(() => settle(call.id, "released", 0)), json(499, { error: "stopped" }));

  let res: Response;
  try {
    res = await fetch(AI, { method: "POST", headers: aiHeaders(), body: JSON.stringify(body), signal: stop.signal });
  } catch (e) {
    once(() => settle(call.id, "released", 0)); // (nothing came back; when the student left, that was settled already)
    throw e;
  }
  const type = res.headers.get("content-type") ?? "application/json";
  if (!res.ok) {
    once(() => settle(call.id, "released", 0));
    // Anthropic said no: keep its reason in the function logs (no key, no prompt text) so a failing CI is explainable.
    const text = await res.text();
    console.error("anthropic_error", res.status, body.model, text.slice(0, 400));
    return withMonth(new Response(text, { status: res.status, headers: { "content-type": type } }), call.month);
  }
  if (!body.stream || !res.body) {
    const text = await res.text().catch((e) => (gone(), Promise.reject(e))); // (dropped halfway: what it may have cost)
    let d: unknown = null;
    try {
      d = JSON.parse(text);
    } catch {
      /* no count in it: all that was held */
    }
    once(() => settleWhole(call, d));
    return withMonth(new Response(text, { status: res.status, headers: { "content-type": type } }), call.month);
  }
  // Every piece goes on the moment it comes, as it came; the counts are read on the side.
  const meter = new StreamMeter(), reader = res.body.getReader();
  const end = (how: "end" | "cut" | "broke") =>
    once(() => {
      const s = meter.settle(how, call.model, call.size, ms(), call.held);
      return settle(call.id, s.status, s.cost, s.tokens);
    });
  gone = () => end("cut");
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
  return withMonth(new Response(out, { status: res.status, headers: { "content-type": type } }), call.month);
}

async function tts(req: Request, uid: string) {
  if (!ELEVEN()) return json(503, { error: "not_configured" });
  const b = await req.json().catch(() => null);
  const text = typeof b?.text === "string" ? b.text.trim() : "";
  if (!text || text.length > 2500) return json(400, { error: "bad_text" });
  if (!(await allow(uid, "tts_chars", text.length))) return json(429, { error: "limit", text: LIMIT_TEXT });
  const voice = typeof b.voice === "string" && /^[A-Za-z0-9]{10,40}$/.test(b.voice) ? b.voice : DEFAULT_VOICE;
  const payload: Record<string, unknown> = {
    text,
    model_id: typeof b.model_id === "string" ? b.model_id : "eleven_flash_v2_5",
    voice_settings: b.voice_settings ?? undefined,
  };
  if (typeof b.previous_text === "string") payload.previous_text = b.previous_text.slice(0, 1000);
  if (typeof b.next_text === "string") payload.next_text = b.next_text.slice(0, 1000);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": ELEVEN(), "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify(payload),
  });
  return new Response(res.body, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "audio/mpeg" } });
}

async function stt(req: Request, uid: string) {
  const audio = new Uint8Array(await req.arrayBuffer());
  if (!audio.length || audio.length > 15_000_000) return json(400, { error: "bad_audio" });
  if (!(await allow(uid, "stt", 1))) return json(429, { error: "limit", text: LIMIT_TEXT });
  if (DEEPGRAM()) {
    const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&language=en&keyterm=Milo", {
      method: "POST",
      headers: { Authorization: `Token ${DEEPGRAM()}`, "content-type": "audio/wav" },
      body: audio,
    });
    if (res.ok) {
      const d = await res.json();
      return json(200, { ok: true, text: (d?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim() });
    }
  }
  if (!ELEVEN()) return json(503, { error: "not_configured" });
  const form = new FormData();
  form.append("model_id", "scribe_v1");
  form.append("language_code", "en");
  form.append("tag_audio_events", "false");
  form.append("file", new Blob([audio], { type: "audio/wav" }), "speech.wav");
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": ELEVEN() }, body: form });
  if (!res.ok) return json(res.status, { ok: false, error: "stt_failed" });
  const d = await res.json();
  return json(200, { ok: true, text: (d?.text ?? "").trim() });
}

async function deepgramToken(uid: string) {
  if (!DEEPGRAM()) return json(503, { error: "not_configured" });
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
  const month = monthOf((await admin.rpc("spend_state", { p_user: uid })).data);
  return json(200, { usage: data ?? [], ...(month ? { month } : {}) });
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
  const h = await hold(uid, "room", { model: "claude-sonnet-5-5", output_config: { effort: "low" }, ...roomPrompt(seen, how, item || undefined) });
  if ("no" in h) return h.no;
  const { call, body } = h;
  const res = await fetch(AI, { method: "POST", headers: aiHeaders(), body: JSON.stringify(body) }).catch(() => null);
  if (!res?.ok) return (later(settle(call.id, "released", 0)), console.error("room", res?.status), withMonth(json(502, { error: "ai_failed" }), call.month));
  const answer = await res.json().catch(() => null);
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
    switch (route) {
      case "claude": return await claude(req, user.id);
      case "tts": return await tts(req, user.id);
      case "stt": return await stt(req, user.id);
      case "deepgram-token": return await deepgramToken(user.id);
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
