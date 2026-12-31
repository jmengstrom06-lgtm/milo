// "Delete my account": the steps and their order (docs/phone.md, section 5). Pure: Supabase is handed in, so it can be tested.
// 1. Every other device is signed out (this one stays until the end: when a step fails, the student can simply ask again).
// 2. Every file under <user id>/ in chat-files goes, through the Storage API, until the list is empty.
// 3. How much AI this month used is kept under a mark of the email until the month is over, so a new sign-up isn't a new month.
//    Tried three times. When it can't be written down, the account stays, and the student can press again.
// 4. The user goes, and with it every row that is theirs. 5. A file another device put up meanwhile goes too.
// A step that fails stops it, and nothing is ever told as done that isn't.
export const WORDS = "delete my account";
/** Typed by the student: capitals, spaces around it and a full stop at the end don't matter. */
export const typedIt = (v: unknown): boolean => typeof v === "string" && v.toLowerCase().replace(/\s+/g, " ").replace(/[.!]\s*$/, "").trim() === WORDS;

export type Steps = {
  signOutOthers: () => Promise<boolean>;
  /** the names right under `prefix` (folders and files), at most `most`. null: it didn't work */
  list: (prefix: string, most: number) => Promise<string[] | null>;
  /** delete these files. false: it didn't work */
  remove: (names: string[]) => Promise<boolean>;
  /** the month's AI, kept under a mark of the email (true also when there is no email). false: it didn't work */
  keepSpend: () => Promise<boolean>;
  /** true also when there is no such user any more */
  deleteUser: () => Promise<boolean>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};
export type Deleted = { ok: true; left?: true } | { ok: false; step: "signins" | "files" | "account"; /** it was only a lot: ask again and it goes on */ more?: true };
const PAGE = 100, LIMIT = 100_000, USER = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

async function clearFiles(d: Steps, uid: string, until: number, now: () => number): Promise<"empty" | "failed" | "time"> {
  let before = "";
  for (;;) {
    const l = await d.list(uid, PAGE);
    if (!l) return "failed";
    if (!l.length) return "empty";
    if (now() > until) return "time";
    // a file has two names. The same folders again: something else is in them, so look inside
    const again = l.join() === before, names: string[] = [];
    before = l.join();
    for (const f of l) {
      if (!again) { names.push(`${uid}/${f}/original`, `${uid}/${f}/kept.json`); continue; }
      const inside = await d.list(`${uid}/${f}`, PAGE);
      if (!inside) return "failed";
      names.push(...(inside.length ? inside.map((x) => `${uid}/${f}/${x}`) : [`${uid}/${f}`]));
    }
    if (!(await d.remove(names))) return "failed";
    if (again && (await d.list(uid, PAGE))?.join() === before) return "failed"; // (nothing gets it away: never go on as if it were gone)
  }
}
export async function deleteAccount(d: Steps, uid: string): Promise<Deleted> {
  const now = d.now ?? Date.now, until = now() + LIMIT;
  if (!USER.test(uid)) return { ok: false, step: "account" }; // (an empty id would be everyone's folder)
  if (!(await d.signOutOthers())) return { ok: false, step: "signins" };
  const files = await clearFiles(d, uid, until, now);
  if (files !== "empty") return { ok: false, step: "files", ...(files === "time" ? { more: true as const } : {}) };
  let kept = false;
  for (let i = 0; i < 3 && !kept; i++) {
    if (i) await (d.wait ?? ((ms) => new Promise<void>((go) => setTimeout(go, ms))))(500 * i);
    kept = await d.keepSpend().catch(() => false);
  }
  if (!kept) return { ok: false, step: "account" };
  if (!(await d.deleteUser())) return { ok: false, step: "account" };
  return (await clearFiles(d, uid, until + 20_000, now)) === "empty" ? { ok: true } : { ok: true, left: true };
}
/** What the student reads when it didn't work. */
export const SAID: Record<"signins" | "files" | "account" | "more", string> = {
  signins: "I couldn't start deleting your account. Nothing was deleted. Try again in a minute.",
  files: "I couldn't delete all of your files, so your account is still there. Try again in a minute and I'll go on where I stopped.",
  more: "You have a lot of files, and I'm not through yet. Your account is still there. Press delete again and I'll go on.",
  account: "Your files are deleted, but I couldn't delete the account itself. Try again in a minute.",
};
/** What is kept of a deleted account's email for the rest of the month: a mark nobody can turn back, made with the key the server's
 *  functions have anyway (nothing new to set). The same in backend/milo and backend/milo-account (a test checks). */
export async function emailMark(key: string, email: string): Promise<string> {
  const e = new TextEncoder(), k = await crypto.subtle.importKey("raw", e.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, e.encode(`aevos month ${email.trim().toLowerCase()}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
