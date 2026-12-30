// Who is signed in on this phone. The rules are the Mac's own (src/main/account.ts and owner.ts): one pass renewed at a time, a
// guest who signs in keeps what they made, another student never sees or sends the first one's things.
import fs from "../mac/fs";
import { disk } from "../mac/disk";
import { log } from "../mac/blackbox";
import { native } from "../mac/native";
import { secrets } from "../mac/secrets";
import { account as now, accessToken, backend, ensureAccount, noPassText, OFFLINE, onAccountChange, onOtherStudent, ownerId, sendCode, settleAccount, signInGoesOn, signInLink, signInWaits, signOut, SUPABASE_ANON, SUPABASE_URL, userId, verifyCode } from "../../../src/main/account";
import { ownerIn, STUDENT_THINGS } from "../../../src/main/owner";
import { setUserName } from "../../../src/main/brain";
import { noteUsage, monthNow } from "../../../src/main/monthLimit";
import { getProfile, setProfile } from "../../../src/main/profile";
import type { Account, Month, Say } from "./api";
import { alike, box } from "./box";
import { close, flush, keys } from "./store";

export const account = box<Account>({ state: "none", email: "", name: "" }, alike), consentAt = box(0), month = box<Month | null>(null, alike);
/** Nothing of theirs may be read: someone's things couldn't be put away at the start. */
export let stuck = false;
let restarting = false;

function look(): void {
  const a = now(), o = ownerIn("/data"), name = keys.get("name") ?? getProfile().name ?? "";
  // (signed out by the phone's own doing, with their things still here: an old backup, or a sign-in that ran out. Theirs stay theirs)
  const state: Account["state"] = a.signedIn ? (a.guest || !a.email ? "guest" : "in") : a.again || (o && !o.guest) ? "again" : "none";
  account.set({ state, email: a.email || a.again || "", name });
  month.set(monthNow(userId()));
}
export const lookMonth = () => month.set(monthNow(userId()));
async function restart(): Promise<void> {
  if (restarting) return;
  restarting = true;
  flush();
  close();
  await disk.settled();
  await native.reload().catch((e) => log("account", "reload_failed", { error: (e as Error).message }));
}

/** First of all, before anything of the student's is read. */
export function begin(): void {
  // a new install starts with nobody: the Keychain outlives the app, the files don't
  if (!disk.what("/data/.here")) {
    for (const k of ["account.json", "signin", "phone-link"]) secrets.cut(k);
    disk.mkdir("/data");
    disk.write("/data/.here", "1");
  }
  stuck = !settleAccount();
  onOtherStudent(() => void restart());
  onAccountChange(() => { if (now().signedIn) secrets.cut("signin"); look(); });
}
/** Then, with the student's things read. */
export function ready(): void {
  setUserName(keys.get("name") ?? "");
  consentAt.set(Number(keys.get("consent")) || 0);
  look();
  if (account.get().state === "none" && ownerIn("/data")?.guest) void ensureAccount(); // (a guest whose pass was lost gets a new one: what they made is still here)
  const w = secrets.get("signin");
  if (w) try { signInGoesOn(JSON.parse(w) as Parameters<typeof signInGoesOn>[0]); } catch { secrets.cut("signin"); }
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
export async function send(email: string): Promise<Say> {
  const r = await sendCode(email), w = signInWaits();
  if (r.ok && w) secrets.set("signin", JSON.stringify(w)); // (the app may be closed while they look for the email)
  return r.ok ? { ok: true } : { ok: false, text: r.text };
}
export async function verify(email: string, code: string): Promise<Say> {
  const r = await verifyCode(email, code);
  look();
  return r.ok ? { ok: true } : { ok: false, text: r.text };
}

let askedOut = 0;
/** `left`: what isn't in the account yet, in words ("" = nothing). `bye`: what has to be told to others first. */
export async function leave(left: () => Promise<string>, bye: () => Promise<void>): Promise<Say> {
  const st = account.get().state;
  if (st === "none") return { ok: true };
  if (Date.now() - askedOut > 60e3) {
    const text = await left();
    if (text) return (askedOut = Date.now()), { ok: false, text };
  }
  askedOut = 0;
  await Promise.race([bye().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  if (!signOut()) return { ok: false, text: "This phone couldn't write that down. It may be full. You're still signed in." };
  await wipe();
  return { ok: true };
}
/** This student's things leave the phone. (Another student's, put away here before, stay as they are.) */
async function wipe(): Promise<void> {
  close();
  for (const k of ["signin", "phone-link"]) secrets.cut(k);
  for (const n of [...STUDENT_THINGS, "tmp"]) for (const f of (fs.readdirSync("/data") as string[]).filter((x) => x === n || x.startsWith(`${n}.`))) fs.rmSync(`/data/${f}`, { recursive: true, force: true });
  account.set({ state: "none", email: "", name: "" });
  await disk.settled();
  await restart();
}
/** Delete my account: the server does it, all of it, and only then does the phone forget them. */
export async function remove(): Promise<Say> {
  const token = await accessToken().catch(() => null);
  if (!token) return { ok: false, text: noPassText() };
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/milo-account`, { method: "POST", signal: AbortSignal.timeout(60_000), headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON, "content-type": "application/json" }, body: JSON.stringify({ do: "delete", confirm: "delete my account" }) });
    const d = (await res.json().catch(() => null)) as { ok?: boolean; text?: string } | null;
    if (!res.ok || d?.ok !== true) return { ok: false, text: typeof d?.text === "string" ? d.text : "I couldn't delete it just now. Nothing on this phone changed. Try again in a minute." };
  } catch {
    return { ok: false, text: OFFLINE };
  }
  signOut();
  await wipe();
  return { ok: true };
}
/** Where the month stands, asked of the server. */
export async function askMonth(): Promise<void> {
  const st = account.get().state, who = userId();
  if (st !== "in" && st !== "guest") return;
  const res = await backend("usage", { body: "{}", signal: AbortSignal.timeout(8000) }).catch(() => null); // (offline: what it said last)
  if (res?.ok) noteUsage(who, ((await res.json().catch(() => null)) as { month?: unknown } | null)?.month);
  lookMonth();
}
export { ownerId, userId };
