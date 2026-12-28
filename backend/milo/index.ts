// Milo's backend door. The app never holds AI keys: it signs in, then every paid call comes through here.
// Routes: /milo/claude, /milo/tts, /milo/stt, /milo/deepgram-token, /milo/usage, /milo/health,
//         /milo/room (one line from Milo in a study room; needs the study_rooms migration),
//         /milo/report, /milo/reports, /milo/report-delete ("Milo got this wrong", table wrong_reports)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { rateDecision, readCapped, REPORT_MAX_BYTES, validateReportBody } from "./reportCore.ts";
import { cleanShape, fromMilo, type Placed } from "./roomBoard.ts";
import { PICTURE, ROOM_HOWS, roomLine, roomPrompt, viewOf, type RoomHow, type RoomSeen } from "./roomMilo.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const ANTHROPIC = () => (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim();
const ELEVEN = () => (Deno.env.get("ELEVENLABS_API_KEY") ?? "").trim();
const DEEPGRAM = () => (Deno.env.get("DEEPGRAM_API_KEY") ?? "").trim();

const MODEL_OK = /^claude-(haiku|sonnet|opus)-[a-z0-9.-]+$/;
const MAX_TOKENS = 16000;
const DEFAULT_VOICE = "bIHbv24MWmeRgasZH58o";

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

const LIMIT_TEXT = "You've hit today's limit. It resets at midnight.";

async function allow(uid: string, kind: string, amount: number): Promise<boolean> {
  const { data, error } = await admin.rpc("bump_usage", { p_user: uid, p_kind: kind, p_amount: Math.max(0, Math.round(amount)) });
  if (error) console.error("bump_usage", error.message);
  return !error && data === true;
}

async function claude(req: Request, uid: string) {
  if (!ANTHROPIC()) return json(503, { error: "not_configured", text: "Milo's brain isn't set up on the server yet." });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.model !== "string" || !MODEL_OK.test(body.model)) return json(400, { error: "bad_model" });
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 60) return json(400, { error: "bad_messages" });
  body.max_tokens = Math.min(Number(body.max_tokens) || 1024, MAX_TOKENS);
  const cost = body.model.includes("opus") ? 5 : 1;
  if (!(await allow(uid, "claude", cost))) return json(429, { error: "limit", text: LIMIT_TEXT });
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": ANTHROPIC(), "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // Anthropic said no: keep its reason in the function logs (no key, no prompt text) so a failing CI is explainable.
    const text = await res.text();
    console.error("anthropic_error", res.status, body.model, text.slice(0, 400));
    return new Response(text, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
  }
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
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
  return json(200, { usage: data ?? [] });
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
  if (!(await allow(uid, "claude", 1))) return json(429, { error: "limit", text: LIMIT_TEXT });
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
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": ANTHROPIC(), "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", output_config: { effort: "low" }, ...roomPrompt(seen, how, item || undefined) }),
  });
  if (!res.ok) return (console.error("room", res.status), json(502, { error: "ai_failed" }));
  const did = fromMilo((await res.json()).content, board, { view: viewOf(b.view), batch: crypto.randomUUID().slice(0, 8), me: people[1]?.user_id === uid ? 1 : 0, both: how === "duet", ...(how === "over" ? { over: item } : {}) });
  const line = roomLine(did.say) || (did.shapes.length ? "It's on the screen." : "");
  if (!line) return json(502, { error: "ai_failed" });
  if (!(await inRoom()).some((m) => m.user_id === uid)) return json(403, { error: "not_in_room" }); // left while he was thinking
  if (did.shapes.length) {
    const put = await admin.from("study_room_board").insert(did.shapes.map((s) => ({ room_id: id, id: s.id, data: s.data })));
    if (put.error) return json(409, { error: /^(not_in_room|screen_full)$/.test(put.error.message) ? put.error.message : "server_error" });
  }
  const { error } = await admin.from("study_room_messages").insert({ room_id: id, kind: "milo", body: line });
  if (error) return json(409, { error: /^(not_in_room|too_many_messages)$/.test(error.message) ? error.message : "server_error" });
  return json(200, { ok: true });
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
