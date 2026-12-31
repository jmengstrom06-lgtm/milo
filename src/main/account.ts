// Milo accounts (Supabase Auth, email code sign-in) and the backend door.
// No SDK: plain fetch, so there's nothing native to install. The anon key (supabaseTarget.ts) is public by
// design; it can only do what row-level security allows a signed-in student to do.

import { app } from "electron";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { isSomeoneElse, othersHere, ownedBy, ownerIn, putAway, settleOwner, takeOver, type Who } from "./owner";
import { forgetReadOnce } from "./readOnce";
import { readSafe, writeSafe } from "./safeFile";
import { onTestServer, resolveSupabaseTarget } from "./supabaseTarget";
import { noteMonth } from "./monthLimit";

// Which project: live for students, the test copy in any test run (throws if a test run points at live).
const TARGET = resolveSupabaseTarget();
export const SUPABASE_URL = TARGET.url;
export const SUPABASE_ANON = TARGET.anon;

type Session = { access_token: string; refresh_token: string; expires_at: number; email: string; user_id: string; guest?: boolean };

let session: Session | null = null;
let loaded = false;
/** The email of a real account whose sign-in ran out. Milo asks them to sign in again; he never makes a guest instead. */
let lapsed = "";
/** Someone else than the owner of what is on this Mac has signed in: nothing goes to the server until Milo has restarted
 *  with their own things (owner.ts). */
let leaving = false;
/** Why there was no pass the last time one was asked for. */
let why: "" | "offline" | "server" = "";
export const OFFLINE = "I can't reach the internet right now. Check your connection and try again.";
// Test runs keep their own sign-in, so a test-copy token never replaces (or signs out) the real one.
const file = () => path.join(app.getPath("userData"), TARGET.mode === "test" ? "account-test.json" : "account.json");

/** The place the sign-in is kept in can't be read just now (the phone's Keychain before the first unlock). Never on a Mac. */
let unread = () => false;
export const mayBeUnread = (f: () => boolean) => void (unread = f);
function load() {
  if (loaded) return;
  if (unread()) return; // (that isn't "signed out": it is read again next time)
  loaded = true;
  const s = readSafe<Session & { lapsed?: string }>(file);
  if (typeof s?.lapsed === "string") lapsed = s.lapsed;
  else session = s?.refresh_token ? s : null;
}
function save() {
  loaded = true; // (what is here now is what counts)
  try {
    if (session || lapsed) writeSafe(file(), JSON.stringify(session ?? { lapsed }));
    else fs.rmSync(file(), { force: true });
  } catch (e) {
    bb("account", "save_failed", { error: (e as Error).message });
  }
}

// ---- whose things are on this Mac (owner.ts) ----
// (a test run signs in to the test copy: it never says whose the things here are, and never moves them)
const OWNED = TARGET.mode !== "test" || onTestServer(); // (`npm run dev:test` has a folder of its own, and works there like the real one)
const dir = () => app.getPath("userData");
const whoIs = (s: Session): Who => ({ id: s.user_id, guest: !!s.guest || !s.email });
/** First thing at startup, before any file of the student's is read. False: someone's things could not be put away or brought
 *  back, and nothing may be opened yet. */
export function settleAccount(): boolean {
  load();
  if (!OWNED) return true;
  const how = settleOwner(dir(), session && session.user_id ? whoIs(session) : null);
  if (how !== "same") bb("account", "owner", { how });
  return how !== "failed";
}
/** Are the things on this Mac this account's? Only then do they go to it. */
export const mine = () => (load(), !leaving) && (!OWNED || ownedBy(dir(), session?.user_id ?? null));
/** The student whose things these are, also while they are signed out (or a guest account stands in for them). */
export const ownerId = (): string | null => (OWNED ? ownerIn(dir())?.id ?? null : null);
let onSwitch: () => void = () => {};
/** Someone else signed in: Milo has to start again, with their own things. */
export const onOtherStudent = (fn: () => void) => void (onSwitch = fn);

/** How far the server's clock is ahead of this Mac's (ms), from the Date on its answers. Undefined until one came. Under 5 seconds is none. */
let ahead: number | undefined;
export const clockAhead = () => ahead;
/** fetch, to Milo's server. */
async function ask(url: string, init: RequestInit): Promise<Response> {
  const t = Date.now(), res = await fetch(url, init), at = Date.parse(res.headers?.get("date") ?? ""), now = Date.now();
  if (at && now - t < 20_000) ahead = Math.abs(at + 500 - (t + now) / 2) < 5000 ? 0 : Math.round(at + 500 - (t + now) / 2);
  return res;
}

async function auth(pathname: string, body: unknown) {
  const res = await ask(`${SUPABASE_URL}/auth/v1/${pathname}`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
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
  lapsed = why = "";
  save();
  if (!OWNED || !session.user_id) return;
  try {
    if (isSomeoneElse(dir(), whoIs(session))) {
      const already = leaving;
      leaving = true;
      bb("account", "other_student", {});
      if (!already) onSwitch();
    } else takeOver(dir(), whoIs(session));
  } catch (e) {
    bb("account", "owner_failed", { error: (e as Error).message }); // (then nothing here is theirs yet: nothing is sent)
  }
}
const signedInText = () => (leaving ? `Signed in as ${session!.email}. Milo is restarting, so your things and the last student's stay apart.` : `Signed in as ${session!.email}.`);

// ---- sign-in ----------------------------------------------------------------------------
// The email has a "Log In" link (and, once custom email is set up, a 6-digit code too).
// The link opens the browser, Supabase sends it back to a tiny page Milo serves on this Mac,
// and that page hands the session to Milo. Pasting the link or typing the code also works.

export const CALLBACK_PORT = Number(process.env.MILO_AUTH_PORT || 47323);
export const CALLBACK_URL = `http://127.0.0.1:${CALLBACK_PORT}/auth`;

const changeListeners: (() => void)[] = [];
/** Told, every one of them and in order, when the account changes (a sign-in by link or code, one that ran out). */
export function onAccountChange(fn: () => void) {
  changeListeners.push(fn);
}
function onChange() {
  forgetReadOnce(); // (maybe someone else now)
  for (const fn of changeListeners) {
    try {
      fn();
    } catch (e) {
      bb("account", "listener_failed", { error: (e as Error).message });
    }
  }
}

const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>Milo</title>
<body style="font-family:-apple-system,system-ui;background:#16121f;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 id="t">Signing you in…</h1><p id="s" style="opacity:.7"></p></div>
<script>
const h = new URLSearchParams(location.hash.slice(1));
const q = new URLSearchParams(location.search);
const err = h.get("error_description") || q.get("error_description");
const t = document.getElementById("t"), s = document.getElementById("s");
if (err) { t.textContent = "That link didn't work"; s.textContent = err + ". Send a new one from Milo."; }
else fetch("/auth/done", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ access_token: h.get("access_token"), refresh_token: h.get("refresh_token"), expires_in: h.get("expires_in"),
    token_hash: q.get("token_hash"), type: q.get("type") }) })
  .then(r => r.json()).then(d => { t.textContent = d.ok ? "You're signed in to Milo" : "That link didn't work";
    s.textContent = d.ok ? "You can close this tab." : "Send a new one from Milo."; history.replaceState(null, "", "/auth"); })
  .catch(() => { t.textContent = "Couldn't reach Milo"; s.textContent = "Make sure Milo is running, then click the link again."; });
</script></body>`;

let server: import("node:http").Server | null = null;
export async function startCallbackServer() {
  if (server) return;
  const http = await import("node:http");
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", CALLBACK_URL);
    if (req.method === "GET" && url.pathname === "/auth") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(CALLBACK_PAGE);
    }
    if (req.method === "POST" && url.pathname === "/auth/done") {
      // only from the page Milo serves himself, never from another site or program
      if (req.headers.origin !== new URL(CALLBACK_URL).origin || !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
        bb("account", "callback_refused", {});
        res.writeHead(403).end();
        return void req.resume();
      }
      let body = "";
      req.on("data", (c) => (body += c).length > 20_000 && req.destroy());
      req.on("end", async () => {
        let ok = false;
        try {
          const d = JSON.parse(body);
          const asked = waiting && Date.now() < waiting.until ? waiting.email : ""; // only while a sign-in started on this Mac waits, and only for that email
          if (!asked) ok = false;
          else if (d.access_token && d.refresh_token) ok = await acceptTokens(d.access_token, d.refresh_token, Number(d.expires_in) || 3600, asked);
          else if (d.token_hash) ok = (await verifyHash(d.token_hash, d.type || "magiclink", asked)).ok;
        } catch {
          ok = false;
        }
        bb("account", "verify", { ok, via: "browser" });
        if (ok) (stopWaiting(), onChange());
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  server.on("error", (e) => {
    bb("account", "callback_server_error", { error: (e as Error).message });
    server = null;
  });
  server.listen(CALLBACK_PORT, "127.0.0.1");
}

/** Tokens straight from the browser: check them with Supabase before trusting them. */
async function acceptTokens(access: string, refresh: string, expiresIn: number, email: string): Promise<boolean> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { signal: AbortSignal.timeout(15_000), headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${access}` } });
  if (!res.ok) return false;
  const user = (await res.json()) as { id?: string; email?: string };
  if (!user.id || user.email?.toLowerCase() !== email) return false;
  take({ access_token: access, refresh_token: refresh, expires_in: expiresIn, user });
  return true;
}

async function verifyHash(tokenHash: string, type: string, email?: string): Promise<{ ok: boolean; text: string }> {
  const r = await auth("verify", { type, token_hash: tokenHash });
  if (!r.ok || !r.data.access_token) return { ok: false, text: "That link didn't work (they expire after an hour). Send a new one." };
  if (email && String(r.data.user?.email ?? "").toLowerCase() !== email) return { ok: false, text: "That link is for another email. Send a new one." };
  take(r.data);
  return { ok: true, text: signedInText() };
}

// ---- sign-in from any device (PKCE + pairing) --------------------------------------------
// The email link can be tapped anywhere (usually a phone). It lands on our milo-auth function with a
// one-time code, parked under a random pair id. Milo polls for it and trades it for a session using a
// secret verifier that never leaves this Mac, so the code is useless to anyone else.

export const PAIR_URL = `${SUPABASE_URL}/functions/v1/milo-auth`;
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let waiting: { email: string; pair: string; verifier: string; until: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

function stopWaiting() {
  if (waiting?.timer) clearTimeout(waiting.timer);
  waiting = null;
}

async function pollPair() {
  const w = waiting;
  if (!w) return;
  if (Date.now() > w.until) return stopWaiting();
  try {
    const res = await fetch(PAIR_URL, { method: "POST", signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/json" }, body: JSON.stringify({ pair: w.pair }) });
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

/** The sign-in that waits for its email, to be kept by an app that can be closed meanwhile (the phone). The verifier is a secret. */
export const signInWaits = () => (waiting && Date.now() < waiting.until ? { email: waiting.email, pair: waiting.pair, verifier: waiting.verifier, until: waiting.until } : null);
/** It goes on after the app was opened again. */
export function signInGoesOn(w: { email: string; pair: string; verifier: string; until: number }): void {
  if (waiting || Date.now() > w.until) return;
  waiting = { ...w, timer: null };
  void pollPair();
}
/** The email's link, opened in this app itself. Only while a sign-in that was started here waits, and only for that email. */
export async function signInLink(tokenHash: string, type: string): Promise<{ ok: boolean; text: string }> {
  if (!signInWaits()) return { ok: false, text: "Send yourself a new sign-in email first." };
  const r = await verifyHash(tokenHash, type || "magiclink", waiting!.email).catch(() => ({ ok: false, text: OFFLINE }));
  if (r.ok) (stopWaiting(), onChange());
  return r;
}

/** Step 1: email the student a sign-in link. Tapping it on any device signs Milo in here. */
export async function sendCode(email: string): Promise<{ ok: boolean; text: string }> {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, text: "That doesn't look like an email." };
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const pair = randomBytes(24).toString("hex");
  const redirect = `${PAIR_URL}?pair=${pair}`;
  const r = await auth(`otp?redirect_to=${encodeURIComponent(redirect)}`, {
    email: e,
    create_user: true,
    code_challenge: challenge,
    code_challenge_method: "s256",
  }).catch(() => null);
  if (!r) return { ok: false, text: OFFLINE };
  bb("account", "send_code", { ok: r.ok, status: r.status });
  if (r.ok) {
    stopWaiting();
    waiting = { email: e, pair, verifier, until: Date.now() + 60 * 60_000, timer: null };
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
    result = token ? await verifyHash(token, type).catch(() => ({ ok: false, text: OFFLINE })) : { ok: false, text: "That link doesn't look right. Copy the Log In link from the email." };
  } else {
    const r = await auth("verify", { type: "email", email: email.trim().toLowerCase(), token: raw.replace(/\s/g, "") }).catch(() => null);
    result = !r ? { ok: false, text: OFFLINE } : r.ok && r.data.access_token ? (take(r.data), { ok: true, text: signedInText() }) : { ok: false, text: "That code didn't work. Check it, or send a new one." };
  }
  bb("account", "verify", { ok: result.ok, via: "manual" });
  if (result.ok) (stopWaiting(), onChange());
  return result;
}

let guestTry: Promise<boolean> | null = null;
/** No account yet: make a quiet one for this Mac (an anonymous account), so Milo can talk and think from the
 *  first second with no sign-up form. Google or an email can be added later. Safe to call often. */
export function ensureAccount(): Promise<boolean> {
  load();
  if (session) return Promise.resolve(true);
  if (!loaded && ownerIn(dir())) return Promise.resolve(false); // (somebody's things are here, and their sign-in can't be read yet: never a new guest)
  if (lapsed || leaving) return Promise.resolve(false); // (they have an account: they sign in to it again)
  return (guestTry ??= (async () => {
    try {
      const r = await auth("signup", { data: { via: "milo-app" } });
      if (session) return true; // (they signed in with their email meanwhile)
      if (leaving) return false;
      if (r.ok && r.data.access_token) {
        take(r.data);
        bb("account", "guest_ok", {});
        onChange();
        return true;
      }
      bb("account", "guest_failed", { status: r.status, why: String(r.data.error_code ?? r.data.msg ?? "").slice(0, 80) });
      why = "server";
      return false;
    } catch (e) {
      why = "offline";
      bb("account", "guest_failed", { why: (e as Error).message.slice(0, 80) });
      return false;
    } finally {
      guestTry = null;
    }
  })());
}

/** They pressed Sign out. Their things are put away first, whole, which takes a restart (owner.ts). False: this Mac couldn't
 *  write that down (it may be full), and they are still signed in. */
export function signOut(/** the account is deleted: what is here goes too, instead of being put away */ forget = false): boolean {
  load();
  let away = false;
  try {
    away = OWNED && !!session && putAway(dir(), whoIs(session), forget);
  } catch (e) {
    bb("account", "put_away_failed", { error: (e as Error).message });
    return false;
  }
  stopWaiting();
  if (away) leaving = true;
  dropSession();
  if (away) onSwitch();
  return true;
}
/** Delete the account, on the server (backend/milo-account), and then what is on this Mac. Nothing is taken away here until the
 *  server says it is done; when it isn't, it says why, and asking again goes on where it stopped. */
export async function deleteAccount(confirm: string, before: () => Promise<void>): Promise<{ ok: boolean; text: string }> {
  const token = await accessToken().catch(() => null);
  if (!token || !session || session.guest || !session.email) return { ok: false, text: session ? "There is no account to delete: you're not signed in with an email." : noPassText() };
  const res = await fetch(`${SUPABASE_URL}/functions/v1/milo-account`, { method: "POST", signal: AbortSignal.timeout(170_000), headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON, "content-type": "application/json" }, body: JSON.stringify({ do: "delete", confirm }) }).catch(() => null);
  const r = (await res?.json().catch(() => null)) as { ok?: boolean; text?: string } | null;
  if (!res || !r) return { ok: false, text: "I couldn't reach Aevos's server, so I don't know if it's done. Check your internet and try again." };
  if (!r.ok) return { ok: false, text: r.text || "That didn't work. Try again in a minute." };
  await before().catch(() => {});
  bb("account", "deleted", {});
  if (signOut(true)) return { ok: true, text: "Your account is deleted. Aevos is starting fresh." };
  dropSession();
  return { ok: true, text: "Your account is deleted. I couldn't clear everything on this Mac: it may be full." };
}
/** Every way out goes through here: signed out, deleted, or a sign-in that ran out. */
function dropSession() {
  forgetReadOnce();
  session = null;
  lapsed = "";
  save();
}

/** again: the email of an account whose sign-in ran out ("sign in again"). restarting: signed out or in as someone else, and
 *  about to start again. others: another student's things are kept on this Mac. */
export function account(): { signedIn: boolean; email: string; guest: boolean; again?: string; restarting?: true; others?: true; /** `npm run dev:test` */ test?: true } {
  load();
  return { signedIn: !!session, email: session?.email ?? "", guest: !!session?.guest, ...(lapsed ? { again: lapsed } : {}), ...(leaving ? { restarting: true as const } : {}), ...(OWNED && othersHere(dir()) ? { others: true as const } : {}), ...(onTestServer() ? { test: true as const } : {}) };
}
/** Why Milo has no pass to his server right now, in words for the student. */
export function noPassText(): string {
  if (lapsed) return "Your sign-in ran out. Sign in again in Aevos: Settings, Account.";
  if (leaving) return "Milo is restarting. Try again in a moment.";
  if (!loaded && !session) return "Your iPhone hasn't let me open your sign-in yet. Unlock it, open Aevos again and try once more.";
  if (why === "offline") return OFFLINE;
  if (session || why === "server") return "My server is having a hiccup. Try again in a moment.";
  return "Sign in to Milo to wake up my brain.";
}

/** A fresh access token, refreshing if it's about to expire. Null when signed out. */
export async function accessToken(): Promise<string | null> {
  load();
  if (leaving) return null;
  if (!session && !(await ensureAccount())) return null;
  if (!session || leaving) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  return renewOnce(session);
}
function renewOnce(was: Session): Promise<string | null> {
  if (renewing?.of !== was) renewing = { of: was, done: renew(was).finally(() => (renewing = null)) };
  return renewing.done;
}
let refusals: number[] = []; // (when a 401 made him renew: twice in 5 minutes at most, or a server that says no to everything would be asked for ever)
/** The server said 401 to a pass whose hour isn't over (signed out everywhere, or the account is deleted). That isn't "no internet": the
 *  pass is renewed once, and when that is refused too they are asked to sign in again. The new pass, or null. */
export async function passRefused(pass: string): Promise<string | null> {
  if (!session || leaving) return null;
  if (session.access_token !== pass) return session.access_token; // (renewed meanwhile)
  if (renewing?.of !== session) {
    refusals = refusals.filter((t) => Date.now() - t < 5 * 60e3);
    if (refusals.length >= 2) return null; // (new ones, and still no: it isn't the pass)
    refusals.push(Date.now());
  }
  return renewOnce(session).catch(() => null);
}
/** One request with their pass, and once more with a new one after a 401. */
async function withPass(token: string, ask1: (token: string) => Promise<Response>): Promise<Response> {
  const res = await ask1(token), next = res.status === 401 ? await passRefused(token) : null;
  return next ? ask1(next) : res;
}
/** One at a time: a pass can be renewed only once, and everyone who asks waits for that one. */
let renewing: { of: Session; done: Promise<string | null> } | null = null;
async function renew(was: Session): Promise<string | null> {
  const r = await auth("token?grant_type=refresh_token", { refresh_token: was.refresh_token }).catch((e) => {
    why = "offline";
    throw e;
  });
  if (session !== was) return leaving ? null : (session as Session | null)?.access_token ?? null; // (signed out, or in as someone else, meanwhile)
  if (!r.ok || !r.data.access_token) {
    bb("account", "refresh_failed", { status: r.status });
    why = "server";
    if (r.status === 400 || r.status === 401) {
      // revoked or expired. What is on this Mac stays as it is; a real account is asked to sign in again
      const email = whoIs(was).guest ? "" : was.email;
      dropSession();
      if (email) ((lapsed = email), save(), onChange());
    }
    return null;
  }
  take(r.data);
  return session!.access_token;
}

export function userId(): string | null {
  load();
  return session?.user_id ?? null;
}

/** Call the backend function. */
export async function backend(route: string, init: { body: BodyInit; contentType?: string; signal?: AbortSignal; /** what an AI call is for (costPlan.ts). In a header: a server from before the labels sends an unknown field in the body on, and the AI refuses it */ what?: string; /** the big job it is part of (bigJob.ts) */ job?: string }): Promise<Response | null> {
  const token = await accessToken();
  if (!token) return null;
  const who = userId();
  const res = await withPass(token, (pass) => fetch(`${SUPABASE_URL}/functions/v1/milo/${route}`, {
    method: "POST",
    signal: init.signal ?? AbortSignal.timeout(60_000), // (a server that never answers is never waited on for good)
    headers: { Authorization: `Bearer ${pass}`, apikey: SUPABASE_ANON, "content-type": init.contentType ?? "application/json", "x-milo-month": "1", ...(init.what ? { "x-milo-what": init.what } : {}), ...(init.job ? { "x-milo-job": init.job } : {}) }, // (this app knows a month_limit)
    body: init.body,
  }));
  if (res.status === 401 && !session) return null; // (their sign-in is over: noPassText says so)
  noteMonth(who, res.headers?.get("x-milo-month"), res.headers?.get("x-milo-everyday"));
  return res;
}

/** Milo's Google sign-in helper on the server (keeps the Google client secret off students' Macs). */
export async function googleBackend(route: "config" | "token" | "refresh", body?: unknown): Promise<{ status: number; data: any } | null> {
  const token = await accessToken();
  if (!token) return null;
  const res = await withPass(token, (pass) => fetch(`${SUPABASE_URL}/functions/v1/milo-google/${route}`, {
    method: body === undefined ? "GET" : "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${pass}`, apikey: SUPABASE_ANON, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })).catch(() => null);
  if (!res) return null;
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

/** The server said there is no room for more of the student's things. Until they delete something, or the next start. */
let full = false;
/** Only his own word for it: a proxy or a school's network can say 413 to anything. */
const noteFull = (status: number, data: unknown) => { if (status === 413 && (data as { message?: unknown } | null)?.message === "full") full = true; };
export const accountFull = () => full;
export const roomAgain = () => void (full = false);
/** Read/write the student's own rows (row-level security keeps it to them). */
export async function rest(pathAndQuery: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<any> {
  const token = await accessToken();
  if (!token) return null;
  const res = await withPass(token, (pass) => ask(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    method: init.method ?? "GET",
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${pass}`,
      apikey: SUPABASE_ANON,
      "content-type": "application/json",
      ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }));
  if (!res.ok) {
    if (res.status === 413) noteFull(413, await res.json().catch(() => null));
    bb("account", "rest_error", { path: pathAndQuery.split("?")[0], status: res.status });
    return null;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : true;
}

/** The student's own folder in the account's storage (files in their chats). status 0: no connection. */
export async function storageAs(pathname: string, init: { method: "GET" | "POST" | "DELETE"; body?: Buffer | object; type?: string }): Promise<{ status: number; body: Buffer }> {
  const token = await accessToken().catch(() => null);
  if (!token) return { status: session ? 0 : 401, body: Buffer.alloc(0) };
  try {
    const raw = Buffer.isBuffer(init.body);
    const res = await withPass(token, (pass) => fetch(`${SUPABASE_URL}/storage/v1/${pathname}`, {
      method: init.method,
      signal: AbortSignal.timeout(5 * 60_000),
      headers: { Authorization: `Bearer ${pass}`, apikey: SUPABASE_ANON, ...(init.body ? { "content-type": raw ? init.type ?? "application/octet-stream" : "application/json" } : {}), ...(raw ? { "cache-control": "no-store" } : {}) }, // (never kept on the way: a deleted file is gone at once)
      body: init.body === undefined ? undefined : raw ? new Uint8Array(init.body as Buffer) : JSON.stringify(init.body),
    }));
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  } catch {
    return { status: 0, body: Buffer.alloc(0) };
  }
}

/** Like rest(), but says what went wrong: the status (0 = no connection) and the server's own answer. */
export async function restAs(pathAndQuery: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<{ status: number; data: unknown }> {
  const token = await accessToken().catch(() => null);
  if (!token) return { status: session ? 0 : 401, data: null };
  try {
    const res = await withPass(token, (pass) => ask(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
      method: init.method ?? "GET",
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${pass}`, apikey: SUPABASE_ANON, "content-type": "application/json", ...(init.prefer ? { Prefer: init.prefer } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }));
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON (a proxy's page): the status says enough */
    }
    noteFull(res.status, data);
    if (!res.ok) bb("account", "rest_error", { path: pathAndQuery.split("?")[0], status: res.status });
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}
