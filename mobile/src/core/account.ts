// Who is signed in on this phone. The rules are the Mac's own (src/main/account.ts and owner.ts): one pass renewed at a time, a
// guest who signs in keeps what they made, another student never sees or sends the first one's things.
import fs from "../mac/fs";
import { disk } from "../mac/disk";
import { log } from "../mac/blackbox";
import { native } from "../mac/native";
import { secrets } from "../mac/secrets";
import { account as now, accessToken, backend, ensureAccount, mayBeUnread, mine, noPassText, onAccountChange, onOtherStudent, ownerId, sendCode, settleAccount, signInGoesOn, signInLink, signInWaits, signOut, SUPABASE_ANON, SUPABASE_URL, userId, verifyCode } from "../../../src/main/account";
import { ownerIn, STUDENT_THINGS } from "../../../src/main/owner";
import { setUserName } from "../../../src/main/brain";
import { noteUsage, monthNow } from "../../../src/main/monthLimit";
import { getProfile, setProfile } from "../../../src/main/profile";
import type { Account, Month, Say } from "./api";
import { alike, box } from "./box";
import { chats, classes, close, dueBook, flush, keys, library, noteBook } from "./store";

export const account = box<Account>({ state: "none", email: "", name: "" }, alike), consentAt = box(0), month = box<Month | null>(null, alike);
/** Nothing of theirs may be read: someone's things couldn't be put away at the start. */
export let stuck = false;
let restarting = false;

/** The Keychain won't let the sign-in be read. Then nobody is "signed out": who these things belong to is on the phone, and that is shown. */
const shut = () => !now().signedIn && secrets.unread("account.json") && !!ownerIn("/data");
let shutFor = 0; // (seconds with the app in front. After a minute they are asked to sign in again, or they could never go on)
function look(): void {
  const a = now(), o = ownerIn("/data"), closed = shut() && shutFor < 60, name = keys.get("name") ?? getProfile().name ?? "";
  // (signed out by the phone's own doing, with their things still here: an old backup, or a sign-in that ran out. Theirs stay theirs)
  const state: Account["state"] = a.signedIn ? (a.guest || !a.email ? "guest" : "in") : closed ? (o!.guest ? "guest" : "in") : a.again || (o && !o.guest) ? "again" : "none";
  if (a.email) keys.set("email", a.email);
  account.set({ state, email: a.email || a.again || (state === "in" || state === "again" ? keys.get("email") : "") || "", name });
  month.set(monthNow(userId()));
}
export const lookMonth = () => month.set(monthNow(userId()));
export async function restart(): Promise<void> {
  if (restarting) return;
  restarting = true;
  flush();
  close();
  await disk.settled();
  await native.reload().catch((e) => log("account", "reload_failed", { error: (e as Error).message }));
}

// ---- "Delete my account", when the app is closed in the middle ----
// Written down before the server is asked, and again when it said it is done. So the next start knows: done, then this phone is cleared
// first of all. Asked and no answer seen: the server is asked if the account is still there. It never deletes anything by itself.
const MARK = "/data/.deleting";
type Mark = { uid: string; gone: boolean };
const mark = (): Mark | null => { try { return disk.what(MARK) === "file" ? (JSON.parse(disk.text(MARK)) as Mark) : null; } catch { return null; } };
const setMark = (m: Mark | null) => { if (m) disk.write(MARK, JSON.stringify(m)); else if (disk.what(MARK)) disk.remove(MARK); };
/** Is the account that was to be deleted gone? null: can't tell now. */
async function isGone(): Promise<boolean | null> {
  const token = await accessToken().catch(() => undefined);
  if (token === undefined || shut()) return null;
  if (!token) return now().signedIn ? null : true; // (the server took the pass back: there is nobody to renew it for)
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { signal: AbortSignal.timeout(15_000), headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${token}` } }).catch(() => null);
  return !r ? null : r.ok ? false : [401, 403, 404].includes(r.status) ? true : null;
}
let looking = false, deleting = false;
async function finishDelete(): Promise<void> {
  const m = mark();
  if (!m || m.gone || looking || deleting) return;
  if ((userId() ?? ownerId()) !== m.uid) return setMark(null);
  looking = true;
  const gone = await isGone().finally(() => (looking = false));
  if (gone === false) setMark(null);
  if (gone) setMark({ ...m, gone: true }), signOut(true), await wipe();
}

const FRESH = ["account.json", "signin", "phone-link"], backs: (() => void)[] = [];
/** The Keychain answers again, and the sign-in is here. */
export const onSignInBack = (f: () => void) => void backs.push(f);
let front = true;
/** What the Keychain refused is tried again: when the app comes to the front, and every 3 seconds while something is behind. */
function catchUp(): void {
  if (!secrets.behind()) return void (disk.what("/data/.here") || disk.write("/data/.here", "1"));
  const was = shut();
  if (was && front) shutFor += 3;
  const all = secrets.retry();
  if (all && !disk.what("/data/.here")) disk.write("/data/.here", "1");
  if (was && !shut()) {
    shutFor = 0;
    if (now().signedIn && !mine()) return void restart(); // (someone else's things are out: started again, they are put right)
    look();
    goOn();
    void finishDelete();
    for (const f of backs) f();
  } else if (was) look();
}
/** The sign-in that waited for its email when the app was closed. */
function goOn(): void {
  const w = now().signedIn ? null : secrets.get("signin");
  if (w) try { signInGoesOn(JSON.parse(w) as Parameters<typeof signInGoesOn>[0]); } catch { secrets.cut("signin"); }
}

/** First of all, before anything of the student's is read. */
export function begin(): void {
  mayBeUnread(() => secrets.unread("account.json"));
  // a new install starts with nobody: the Keychain outlives the app, the files don't
  if (!disk.what("/data/.here")) {
    for (const k of FRESH) secrets.cut(k);
    disk.mkdir("/data");
    if (!secrets.behind()) disk.write("/data/.here", "1"); // (else once they are really gone: catchUp)
  }
  if (mark()?.gone) { secrets.cut("account.json"); clear(); for (const n of ["owner.json", "owner-switch.json", `students/${mark()!.uid}`]) fs.rmSync(`/data/${n}`, { recursive: true, force: true }); if (!secrets.behind()) setMark(null); } // (closed between the server's yes and the clearing)
  stuck = !settleAccount();
  onOtherStudent(() => void restart());
  onAccountChange(() => { if (now().signedIn) secrets.cut("signin"); look(); });
}
/** Then, with the student's things read. */
export function ready(): void {
  setUserName(keys.get("name") ?? "");
  consentAt.set(Number(keys.get("consent")) || 0);
  look();
  native.onFront((f) => { front = f; if (f) (shutFor = 0), catchUp(), void finishDelete(); });
  setInterval(catchUp, 3000);
  if (mark()) void finishDelete();
  else if (account.get().state === "none" && ownerIn("/data")?.guest && (chats.get().length || library.get().length || classes.get().length || Object.keys(noteBook.get().notes).length || Object.keys(dueBook.get().mine).length)) void ensureAccount(); // (a guest whose pass was lost gets a new one: what they made is still here. Nothing here: signed out, and it stays that way)
  goOn();
  native.onLink((url) => {
    // aevos://auth?token_hash=...&type=...: the email's link, when it opens the app itself. Only for the sign-in that waits here
    const m = /^aevos:\/\/\/?auth\/?\?(.+)$/i.exec(url), q = m && new URLSearchParams(m[1]), t = q?.get("token_hash");
    if (t) void signInLink(t, q!.get("type") ?? "magiclink");
  });
}

export const setName = (n: string) => { const v = n.trim().slice(0, 40); keys.set("name", v || null); setProfile({ name: v }); setUserName(v); look(); };
export const consent = (yes: boolean) => { const at = yes ? Date.now() : 0; keys.set("consent", at ? String(at) : null); consentAt.set(at); };
export async function guest(): Promise<Say> {
  if (stuck) return { ok: false, text: "I couldn't open this phone's storage. Close Aevos and open it again." };
  const ok = await ensureAccount();
  look();
  return ok ? { ok: true } : { ok: false, text: noPassText() };
}
/** A Keychain that keeps nothing, and another student's things here: a sign-in as someone else needs a restart, and would be lost in it. */
const cantSwitch = (email: string): Say | null => {
  const o = ownerIn("/data");
  return o && !o.guest && email.trim().toLowerCase() !== (keys.get("email") ?? "").toLowerCase() && !secrets.works() ? { ok: false, text: "Your iPhone isn't letting me keep a sign-in right now. Unlock your iPhone and try again." } : null;
};
export async function send(email: string): Promise<Say> {
  const no = cantSwitch(email);
  if (no) return no;
  const r = await sendCode(email), w = signInWaits();
  if (r.ok && w) secrets.set("signin", JSON.stringify(w)); // (the app may be closed while they look for the email)
  return r.ok ? { ok: true } : { ok: false, text: r.text };
}
export async function verify(email: string, code: string): Promise<Say> {
  const no = cantSwitch(email);
  if (no) return no;
  const r = await verifyCode(email, code);
  look();
  return r.ok ? { ok: true } : { ok: false, text: r.text };
}

let askedOut = 0;
/** `left`: what isn't in the account yet, in words ("" = nothing). `bye`: what has to be told to others first. */
export async function leave(left: () => Promise<string>, bye: () => Promise<void>): Promise<Say> {
  const st = account.get().state;
  if (st === "none") return { ok: true };
  if (shut() && shutFor < 60) return { ok: false, text: noPassText() }; // (nothing is cleared because of a sign-in that can't be read just now)
  if (Date.now() - askedOut > 60e3) {
    const text = await left();
    if (text) return (askedOut = Date.now()), { ok: false, text };
  }
  askedOut = 0;
  // a guest's account has no name and no way back in: it is deleted, or it would stay on the server for ever
  if (st === "guest") { const r = await remove(); if (!r.ok) askedOut = Date.now(); return r; } // (they said yes to it already: trying again tries again)
  await Promise.race([bye().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  if (!signOut()) return { ok: false, text: "This phone couldn't write that down. It may be full. You're still signed in." };
  await wipe();
  return { ok: true };
}
/** This student's things leave the phone. (Another student's, put away here before, stay as they are.) */
function clear(): void {
  for (const k of ["signin", "phone-link"]) secrets.cut(k);
  for (const n of [...STUDENT_THINGS, "tmp"]) for (const f of (fs.readdirSync("/data") as string[]).filter((x) => x === n || x.startsWith(`${n}.`))) fs.rmSync(`/data/${f}`, { recursive: true, force: true });
}
async function wipe(): Promise<void> {
  close();
  clear();
  secrets.cut("account.json");
  if (secrets.behind() && disk.what("/data/.here")) disk.remove("/data/.here"); // (not really gone yet: the next start takes them out first)
  account.set({ state: "none", email: "", name: "" });
  await disk.settled();
  await restart();
}
/** Delete my account, or a guest's nameless one: the server does it, all of it, and only then does the phone forget them. */
export async function remove(): Promise<Say> {
  const UNSURE = "I couldn't reach Aevos's server, so I don't know if it's deleted. Nothing on this phone changed. Check your connection and try again.";
  if (deleting) return { ok: false, text: "It's being deleted. Give it a moment." };
  deleting = true;
  try {
    const token = await accessToken().catch(() => null), uid = userId();
    if (!token || !uid) return { ok: false, text: noPassText() };
    setMark({ uid, gone: false });
    const res = await fetch(`${SUPABASE_URL}/functions/v1/milo-account`, { method: "POST", signal: AbortSignal.timeout(120_000), headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON, "content-type": "application/json" }, body: JSON.stringify({ do: "delete", confirm: "delete my account" }) }).catch(() => null);
    if (!res) return { ok: false, text: UNSURE }; // (the mark stays: the next start asks if it is gone)
    const d = (await res.json().catch(() => null)) as { ok?: boolean; text?: string } | null;
    // (401: it was done an earlier time, and the answer got lost)
    if (!(res.ok && d?.ok === true) && !(res.status === 401 && (await isGone()) === true)) {
      setMark(null);
      return { ok: false, text: typeof d?.text === "string" ? d.text : "I couldn't delete it just now. Nothing on this phone changed. Try again in a minute." };
    }
    setMark({ uid, gone: true });
    signOut(true);
    await wipe();
    return { ok: true };
  } finally {
    deleting = false;
  }
}
/** Where the month stands, asked of the server. */
export async function askMonth(): Promise<void> {
  const st = account.get().state, who = userId();
  if (st !== "in" && st !== "guest") return;
  const res = await backend("usage", { body: "{}", signal: AbortSignal.timeout(8000) }).catch(() => null); // (offline: what it said last)
  if (res?.ok) { const d = (await res.json().catch(() => null)) as { month?: unknown; left?: unknown } | null; noteUsage(who, d?.month, d?.left); }
  lookMonth();
}
export { ownerId, userId };
