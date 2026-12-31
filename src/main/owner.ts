// Whose things are on this Mac. Everything a student makes or tells Milo sits in the app's folder; owner.json says which
// account it belongs to. When a DIFFERENT real account signs in, the things of the one before go, whole, into a folder of
// their own (students/<account id>) and come back when that student does. Nothing is ever deleted or mixed.
//
// - A guest who signs in with an email keeps everything: it was theirs all along.
// - Signing out puts their things away in the same way (the button says so), so nobody after them sees or adds to them. What
//   is made signed out is the guest's: a new student who signs in takes it along; when one who has a folder here comes back,
//   it goes to the guest's own folder and is there again at the next sign-out.
// - A sign-in that ran out moves nothing: they are asked to sign in again.
// - The move is made at startup, before anything reads a file or a window opens: every cache in the app (and what the
//   windows keep) starts from the right student. A sign-in as someone else therefore restarts Milo (main.ts).
// - It is a row of renames with a note of where it is (owner-switch.json), so a crash half way is finished at the next start.
import fs from "node:fs";
import path from "node:path";
import { readSafe, writeSafe } from "./safeFile";

export type Who = { id: string; guest: boolean };

/** The student's own things in the app's folder. (tests/healthConnections.test.ts fails when a new store is in neither list.) */
export const STUDENT_THINGS = [
  // what they made, and what Milo knows of their classes
  "library.json", "library-deleted.json", "notes.json", "pocket.json", "work.json", "work-deleted.json", "work-sync.json", "due.json", "due-sync.json", "notes-gone.json", "notes-meta.json", "notes-sync.json", "voice-sync.json", "phone.bin", "writing-in-progress.json", "made-from", "chat-files", "chat-sync.json", "chat-files-sync.json", "screens", "lectures",
  "classes.json", "class-rules.json", "class-files.json", "material-index", "syllabi", "read-once.json", "grades.json", "gradebook.json", "home-grades.json",
  "study-memory.json", "study-v2.json", "study-v2.bad.json", "study-today", "study-today.json", "exam-map", "exam-scores.json", "lesson-places.json",
  // about them
  "memories.json", "profile.json", "voice.json", "prefs.json", "activity.json", "jobs.json", "recipes.json", "usage.json", "month.json", "open-jobs.json",
  // their sign-ins: Google, D2L with the school's login, and Friends in a friend's test build
  "google.bin", "Partitions", "account-friends-test.json",
  // what the windows keep: chats, game plans, the due list, their name, the school's address
  "Local Storage", "Session Storage", "IndexedDB",
] as const;
/** This Mac's, whoever uses it. */
export const MAC_THINGS = [
  ".env", ".first-run-done", "Chrome Extension", "models", "install-id", "metrics.json", "pause.json", "whisper-quick-ok", "update", "account.json", "account-test.json",
  "owner.json", "owner-switch.json", "students",
  "Milo Logs", // (only `npm run dev:test`, which keeps its log in its own folder)
  "memories-forget.json", // (which accounts asked to forget everything, by their id: each only finishes its own)
] as const;
/** Settings about how this Mac's Milo looks and sounds: a new student starts with those, and never with a yes or a no the
 *  one before gave (recording a class, sending reports). */
const MAC_PREFS = ["newMilo", "newHome", "miloBody", "voiceEngine", "kokoroVoice", "talkSpeed", "localLecture"];

/** Whoever uses Milo here without signing in: one folder, whatever the guest account of the day is called. */
const GUEST: Who = { id: "guest", guest: true };
type Switch = { from: string; to: Who; phase: "out" | "in"; /** that account was deleted: its things go, once they are out of the way */ forget?: true };
const at = (dir: string, ...p: string[]) => path.join(dir, ...p);
const folderOf = (dir: string, id: string) => at(dir, "students", id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "unknown");
const isWho = (v: unknown) => !!v && typeof (v as Who).id === "string" && !!(v as Who).id;

export function ownerIn(dir: string): Who | null {
  const o = readSafe<Who>(at(dir, "owner.json"), isWho);
  return o ? { id: o.id, guest: !!o.guest } : null;
}
const own = (dir: string, w: Who) => writeSafe(at(dir, "owner.json"), JSON.stringify({ id: w.id, guest: w.guest }));

/** What there is of the student's in `from`: the things in the list, and what was set aside or half written beside them. */
function thingsIn(from: string): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(from);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return names.filter((n) => STUDENT_THINGS.some((t) => n === t || (n.startsWith(`${t}.`) && /\.(?:bad|tmp|kept-\w+)$/.test(n))));
}
/** Move them all. Something already there under the same name is kept beside it, never written over. */
function moveAll(from: string, to: string, now: number): void {
  const names = thingsIn(from);
  if (!names.length) return;
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const n of names) {
    if (fs.existsSync(at(to, n))) fs.renameSync(at(to, n), at(to, `${n}.kept-${now.toString(36)}`));
    fs.renameSync(at(from, n), at(to, n));
  }
}

function run(dir: string, s: Switch, now: number): void {
  const note = at(dir, "owner-switch.json");
  if (s.phase === "out") {
    for (const n of thingsIn(dir)) if (n.startsWith("read-once.json")) fs.rmSync(at(dir, n), { force: true }); // (only saves reading a file twice: never put away)
    const looks = readSafe<Record<string, unknown>>(at(dir, "prefs.json"));
    if (looks) writeSafe(at(dir, "students", "looks.json"), JSON.stringify(Object.fromEntries(MAC_PREFS.filter((k) => k in looks).map((k) => [k, looks[k]]))));
    moveAll(dir, folderOf(dir, s.from), now);
    s = { ...s, phase: "in" };
    writeSafe(note, JSON.stringify(s)); // (from here on, what is in the app's folder is the new student's)
  }
  moveAll(folderOf(dir, s.to.id), dir, now);
  const looks = readSafe<Record<string, unknown>>(at(dir, "students", "looks.json"));
  if (looks && !fs.existsSync(at(dir, "prefs.json"))) writeSafe(at(dir, "prefs.json"), JSON.stringify(looks));
  own(dir, s.to);
  if (s.forget && s.from && s.from !== s.to.id && s.from !== GUEST.id) fs.rmSync(folderOf(dir, s.from), { recursive: true, force: true });
  fs.rmSync(note, { force: true });
}

/** They pressed Sign out: written down here, and done at the next start (which is right away), before anything reads a file.
 *  False: nothing here is theirs, so there is nothing to put away. Throws when it can't be written: then they aren't out. */
export function putAway(dir: string, who: Who, forget = false): boolean {
  if (who.guest || !ownedBy(dir, who.id)) return false;
  writeSafe(at(dir, "owner-switch.json"), JSON.stringify({ from: who.id, to: GUEST, phase: "out", ...(forget ? { forget: true as const } : {}) } satisfies Switch));
  return true;
}
/** Has another student's folder been left here? */
export const othersHere = (dir: string): boolean => {
  try {
    return fs.readdirSync(at(dir, "students"), { withFileTypes: true }).some((f) => f.isDirectory() && f.name !== GUEST.id);
  } catch {
    return false;
  }
};

/** At startup, before anything else reads a file: the things on this Mac are made those of the account that is signed in.
 *  `who`: that account, or null when nobody is. Never throws. "failed": some could not be moved. The next start goes on
 *  with it, and until then nobody works here (main.ts says so and opens nothing): what one made now would be filed as another's. */
export function settleOwner(dir: string, who: Who | null, now = Date.now()): "same" | "switched" | "failed" {
  try {
    let moved = false;
    const half = readSafe<Switch>(at(dir, "owner-switch.json"), (v) => isWho((v as Switch)?.to) && typeof (v as Switch).from === "string" && /^(?:out|in)$/.test((v as Switch).phase));
    if (half) (run(dir, half, now), (moved = true));
    const o = ownerIn(dir);
    if (who && needsSwitch(dir, o, who)) {
      const s: Switch = { from: o?.guest ? GUEST.id : o?.id ?? `unknown-${now.toString(36)}`, to: who, phase: "out" };
      writeSafe(at(dir, "owner-switch.json"), JSON.stringify(s));
      run(dir, s, now);
      moved = true;
    } else if (who) {
      try {
        takeOver(dir, who);
      } catch {
        /* (a full disk: nothing had to move. Written down at the next start) */
      }
    }
    return moved ? "switched" : "same";
  } catch {
    return "failed";
  }
}
/** A real account that isn't the owner. (Nobody's yet, or a guest's: it becomes theirs. Unless others have been here and
 *  the owner's name was lost: then it may be anyone's.) */
function needsSwitch(dir: string, o: Who | null, who: Who): boolean {
  if (who.guest || o?.id === who.id) return false;
  if (o) return !o.guest || fs.existsSync(folderOf(dir, who.id));
  return fs.existsSync(at(dir, "students")) && thingsIn(dir).length > 0;
}
export const isSomeoneElse = (dir: string, who: Who) => needsSwitch(dir, ownerIn(dir), who);

/** Nobody's things, or a guest's, become this account's. A guest never takes over a student's. */
export function takeOver(dir: string, who: Who): void {
  const o = ownerIn(dir);
  if (o && o.id === who.id && o.guest === who.guest) return;
  if (o && !o.guest) return;
  if (!o && who.guest && fs.existsSync(at(dir, "students"))) return;
  own(dir, who);
}
/** Do the things on this Mac belong to this account? Only then may they be sent to it. */
export function ownedBy(dir: string, id: string | null): boolean {
  return !!id && !fs.existsSync(at(dir, "owner-switch.json")) && ownerIn(dir)?.id === id;
}
