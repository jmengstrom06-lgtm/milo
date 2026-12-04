// Milo accounts (Supabase Auth, email code sign-in) and the backend door.
// No SDK: plain fetch, so there's nothing native to install. The anon key (supabaseTarget.ts) is public by
// design; it can only do what row-level security allows a signed-in student to do.

import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { resolveSupabaseTarget } from "./supabaseTarget";

// Which project: live for students, the test copy in any test run (throws if a test run points at live).
const TARGET = resolveSupabaseTarget();
export const SUPABASE_URL = TARGET.url;
export const SUPABASE_ANON = TARGET.anon;

type Session = { access_token: string; refresh_token: string; expires_at: number; email: string; user_id: string; guest?: boolean };

let session: Session | null = null;
let loaded = false;
// Test runs keep their own sign-in, so a test-copy token never replaces (or signs out) the real one.
const file = () => path.join(app.getPath("userData"), TARGET.mode === "test" ? "account-test.json" : "account.json");

function load() {
  if (loaded) return;
  loaded = true;
  try {
    session = JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    session = null;
  }
}
function save() {
  try {
    if (session) fs.writeFileSync(file(), JSON.stringify(session), { mode: 0o600 });
    else fs.rmSync(file(), { force: true });
  } catch (e) {
    bb("account", "save_failed", { error: (e as Error).message });
  }
}

async function auth(pathname: string, body: unknown) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${pathname}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { ok: res.ok, status: res.status, data };
}

function take(data: Record<string, any>) {
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
    email: data.user?.email ?? session?.email ?? "",
    user_id: data.user?.id ?? session?.user_id ?? "",
    guest: data.user ? !!data.user.is_anonymous : session?.guest,
  };
  save();
}

// ---- sign-in ----------------------------------------------------------------------------
// The email has a "Log In" link (and, once custom email is set up, a 6-digit code too).
// The link works on any device: see "sign-in from any device" below. Pasting the link or typing the code
// also works. (There is no always-open sign-in address on this Mac: nothing else can hand Milo a session.)

let onChange: () => void = () => {};
/** Tell the window when sign-in finishes from the browser. */
export function onAccountChange(fn: () => void) {
  onChange = fn;
}

async function verifyHash(tokenHash: string, type: string): Promise<{ ok: boolean; text: string }> {
  const r = await auth("verify", { type, token_hash: tokenHash });
  if (!r.ok || !r.data.access_token) return { ok: false, text: "That link didn't work (they expire after an hour). Send a new one." };
  take(r.data);
  return { ok: true, text: `Signed in as ${session!.email}.` };
}

// ---- sign-in from any device (PKCE + pairing) --------------------------------------------
// The email link can be tapped anywhere (usually a phone). It lands on our milo-auth function with a
// one-time code, parked under a random pair id. Milo polls for it and trades it for a session using a
// secret verifier that never leaves this Mac, so the code is useless to anyone else.

export const PAIR_URL = `${SUPABASE_URL}/functions/v1/milo-auth`;
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let waiting: { pair: string; verifier: string; until: number; timer: NodeJS.Timeout | null } | null = null;

function stopWaiting() {
  if (waiting?.timer) clearTimeout(waiting.timer);
  waiting = null;
}

async function pollPair() {
  const w = waiting;
  if (!w) return;
  if (Date.now() > w.until) return stopWaiting();
  try {
    const res = await fetch(PAIR_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pair: w.pair }) });
    const d = (await res.json().catch(() => ({}))) as { code?: string | null };
    if (d.code && waiting === w) {
      const r = await auth("token?grant_type=pkce", { auth_code: d.code, code_verifier: w.verifier });
      stopWaiting();
      bb("account", "verify", { ok: r.ok && !!r.data.access_token, via: "link" });
      if (r.ok && r.data.access_token) {
        take(r.data);
        onChange();
      }
      return;
    }
  } catch (e) {
    bb("account", "pair_poll_error", { error: (e as Error).message });
  }
  if (waiting === w) w.timer = setTimeout(pollPair, 2000);
}

/** Step 1: email the student a sign-in link. Tapping it on any device signs Milo in here. */
export async function sendCode(email: string): Promise<{ ok: boolean; text: string }> {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, text: "That doesn't look like an email." };
  const crypto = await import("node:crypto");
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const pair = crypto.randomBytes(24).toString("hex");
  const redirect = `${PAIR_URL}?pair=${pair}`;
  const r = await auth(`otp?redirect_to=${encodeURIComponent(redirect)}`, {
    email: e,
    create_user: true,
    code_challenge: challenge,
    code_challenge_method: "s256",
  });
  bb("account", "send_code", { ok: r.ok, status: r.status });
  if (r.ok) {
    stopWaiting();
    waiting = { pair, verifier, until: Date.now() + 60 * 60_000, timer: null };
    waiting.timer = setTimeout(pollPair, 2000);
    return { ok: true, text: "Check your email and tap Log In, on your phone or here. Milo signs in on his own." };
  }
  if (r.status === 429) return { ok: false, text: "Email limit hit. The free email service only sends a couple per hour. Try again later." };
  return { ok: false, text: r.data.msg || r.data.error_description || "I couldn't send the email." };
}

/** Step 2 (by hand): a 6-digit code, or the Log In link pasted in. */
export async function verifyCode(email: string, input: string): Promise<{ ok: boolean; text: string }> {
  const raw = input.trim();
  let result: { ok: boolean; text: string };
  if (/^https?:\/\//i.test(raw)) {
    let token = "";
    let type = "magiclink";
    try {
      const u = new URL(raw);
      token = u.searchParams.get("token") || u.searchParams.get("token_hash") || "";
      type = u.searchParams.get("type") || type;
    } catch {
      /* not a URL */
    }
    result = token ? await verifyHash(token, type) : { ok: false, text: "That link doesn't look right. Copy the Log In link from the email." };
  } else {
    const r = await auth("verify", { type: "email", email: email.trim().toLowerCase(), token: raw.replace(/\s/g, "") });
    result = r.ok && r.data.access_token ? (take(r.data), { ok: true, text: `Signed in as ${session!.email}.` }) : { ok: false, text: "That code didn't work. Check it, or send a new one." };
  }
  bb("account", "verify", { ok: result.ok, via: "manual" });
  return result;
}

let guestTry: Promise<boolean> | null = null;
/** No account yet: make a quiet one for this Mac (an anonymous account), so Milo can talk and think from the
 *  first second with no sign-up form. Google or an email can be added later. Safe to call often. */
export function ensureAccount(): Promise<boolean> {
  load();
  if (session) return Promise.resolve(true);
  return (guestTry ??= (async () => {
    try {
      const r = await auth("signup", { data: { via: "milo-app" } });
      if (r.ok && r.data.access_token) {
        take(r.data);
        bb("account", "guest_ok", {});
        onChange();
        return true;
      }
      bb("account", "guest_failed", { status: r.status, why: String(r.data.error_code ?? r.data.msg ?? "").slice(0, 80) });
      return false;
    } catch (e) {
      bb("account", "guest_failed", { why: (e as Error).message.slice(0, 80) });
      return false;
    } finally {
      guestTry = null;
    }
  })());
}

export function signOut() {
  session = null;
  save();
}

export function account(): { signedIn: boolean; email: string; guest: boolean } {
  load();
  return { signedIn: !!session, email: session?.email ?? "", guest: !!session?.guest };
}

/** A fresh access token, refreshing if it's about to expire. Null when signed out. */
export async function accessToken(): Promise<string | null> {
  load();
  if (!session && !(await ensureAccount())) return null;
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  const r = await auth("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
  if (!r.ok || !r.data.access_token) {
    bb("account", "refresh_failed", { status: r.status });
    if (r.status === 400 || r.status === 401) signOut(); // refresh token revoked or expired
    return null;
  }
  take(r.data);
  return session.access_token;
}

export function userId(): string | null {
  load();
  return session?.user_id ?? null;
}

/** Call the backend function. */
export async function backend(route: string, init: { body: BodyInit; contentType?: string; signal?: AbortSignal }): Promise<Response | null> {
  const token = await accessToken();
  if (!token) return null;
  return fetch(`${SUPABASE_URL}/functions/v1/milo/${route}`, {
    method: "POST",
    signal: init.signal,
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON, "content-type": init.contentType ?? "application/json" },
    body: init.body,
  });
}

/** Milo's Google sign-in helper on the server (keeps the Google client secret off students' Macs). */
export async function googleBackend(route: "config" | "token" | "refresh", body?: unknown): Promise<{ status: number; data: any } | null> {
  const token = await accessToken();
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/functions/v1/milo-google/${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!res) return null;
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

/** Read/write the student's own rows (row-level security keeps it to them). */
export async function rest(pathAndQuery: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<any> {
  const token = await accessToken();
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: SUPABASE_ANON,
      "content-type": "application/json",
      ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) {
    bb("account", "rest_error", { path: pathAndQuery.split("?")[0], status: res.status });
    return null;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : true;
}
