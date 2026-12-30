// The account and the phone, kept the same. The Mac's own files do it (sync.ts, chatDriver.ts, dueSync.ts ...); here is only when:
// on opening, on coming to the front, a few seconds after a change, and now and then while the app is in use (every 20 seconds
// for two minutes after something happened, then once a minute). Never while the app is put away, never in a tight loop.
import { onTold } from "../mac/electron";
import { disk } from "../mac/disk";
import { log } from "../mac/blackbox";
import { native } from "../mac/native";
import { accountFull, mine, onAccountChange, rest, restAs, userId, account as session } from "../../../src/main/account";
import { chatFileStore, chatFileSync, classesNow, syncChats, syncNow } from "../../../src/main/sync";
import { askFrom } from "../../../src/main/chatSync";
import { putRight, stamp, takeIn, type Chat } from "../../../src/main/chatShape";
import { removedIds } from "../../../src/main/classMerge";
import { loadClasses, onClassesChange, setClassClock } from "../../../src/main/classes";
import { librarySyncRows, onLibraryChange } from "../../../src/main/library";
import { onStudyChange, studyAka, studySyncRows } from "../../../src/main/studyStore";
import { makeDueSync, moveDates } from "../../../src/main/dueSync";
import { makeNoteSync, putNote } from "../../../src/main/noteSync";
import { makeVoiceSync } from "../../../src/main/voiceSync";
import { memories, syncMemories } from "../../../src/main/memory";
import type { RowSaid } from "../../../src/main/rowSync";
import { onWorkChange, work } from "../../../src/main/work";
import { readSafe, writeSafe } from "../../../src/main/safeFile";
import { chatDriver, dueLook, type Driver } from "../../../src/renderer/home/base/chatDriver";
import { followClasses } from "../../../src/renderer/home/base/chats";
import type { FileRow, Net } from "./api";
import { account, askMonth, onSignInBack } from "./account";
import { alike, box } from "./box";
import { chatOf, chats, DIR, dueBook, KEEP, noteBook, putChats, refresh, serverNow, setDue, setNotes, voiceCameIn, voiceNow, whenBooksChange, whenChatsChange } from "./store";

export const net = box<Net>({ online: true, synced: 0, full: false }, alike);
/** Something came in, or was sent: the screens that read files or study look again. */
export const beat = box(0), remembered = box(0);
let memoryAt = 0;
const who = () => { const id = userId(); return id && mine() ? { id, guest: !!session().guest || !session().email } : null; };
const host = (name: string) => ({
  who, rest: (p: string, i?: Parameters<typeof restAs>[1]) => restAs(p, i), now: serverNow, log: (what: string, d: Record<string, unknown>) => log("sync", what, d),
  load: () => readSafe(`${DIR}/${name}-sync.json`), save: (s: unknown) => { try { writeSafe(`${DIR}/${name}-sync.json`, JSON.stringify(s)); } catch { /* looked at again next time */ } },
});
const due = makeDueSync({ ...host("due"), mac: false, book: { get: dueBook.get, set: (b) => setDue(b, false) } });
const notes = makeNoteSync({ ...host("note"), book: { get: noteBook.get, set: (b) => setNotes(b, false) } });
const voices = makeVoiceSync({ ...host("voice"), book: { get: voiceNow, set: voiceCameIn } });

let driver: Driver | null = null, front = true, used = 0, last = 0, running: Promise<void> | null = null, again = false, said: RowSaid["state"] | "" = "", rowsOff = false, chatSaid = "", soon: ReturnType<typeof setTimeout> | null = null;
const more: (() => Promise<void> | void)[] = [];
/** Looked at in the same round (the Mac's jobs). */
export const alsoLook = (f: () => Promise<void> | void) => void more.push(f);
export const inFront = () => front;
/** The phone itself says it has no internet. (A server that doesn't answer is another thing.) */
let cable = true;
export const noCable = () => !cable;

/** A class that goes by another id, or was removed: its chats, dates and notes follow. */
function lineUp(): void {
  const l = loadClasses(), aka = l.aka ?? {}, off = removedIds(l);
  studyAka(aka);
  const next = followClasses(chats.get(), aka, off);
  if (next !== chats.get()) putChats(next);
  let b = dueBook.get(), n = noteBook.get();
  for (const [from, to] of [...Object.keys(aka).map((id) => [id, l.classes.find((c) => c.id === aka[id])?.id ?? null] as const), ...off.map((id) => [id, null] as const)]) {
    b = moveDates(b, from, to);
    for (const [id, x] of Object.entries(n.notes)) if (x.classId === from) n = putNote(n, id, { title: x.title, classId: to, body: x.body }, serverNow());
  }
  setDue(b, false), setNotes(n, false);
}
async function round(): Promise<void> {
  last = Date.now();
  const st = account.get().state;
  if (st !== "in" && st !== "guest") return;
  await driver?.now();
  await syncNow("phone");
  lineUp();
  refresh();
  if (st === "in") {
    said = (await due()).state;
    const n = await notes(), v = await voices();
    rowsOff = [said, n.state, v.state].includes("off");
    if ([n, v].some((x) => x.full)) net.set((x) => ({ ...x, full: true }));
    if (Date.now() - memoryAt > 5 * 60e3) (memoryAt = Date.now()), await syncMemories(), remembered.set((n) => n + 1);
  } else said = (await rest("sync_items?select=item_id&limit=1").catch(() => null)) === null ? "off" : "ok";
  for (const f of more) await f();
  const off = said === "off" || chatSaid === "off";
  net.set((x) => ({ online: off ? x.online && !off : true, synced: off ? x.synced : Date.now(), full: accountFull() || chatFileSync.isFull() }));
  beat.set((n) => n + 1);
}
/** Look now. One at a time; asked again meanwhile, it looks once more after. */
export function look(): Promise<void> {
  if (running) return (again = true), running;
  return (running = (async () => {
    do { again = false; await round().catch((e) => log("sync", "round_failed", { error: (e as Error).message })); } while (again);
  })().finally(() => (running = null)));
}
/** Something changed here. */
export function changed(ms = 3000): void {
  used = Date.now();
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => { soon = null; if (front) void look(); }, ms);
}
export const use = () => { used = Date.now(); };

export function start(): void {
  setClassClock(serverNow);
  driver = chatDriver({
    ask: (a) => syncChats(askFrom(a)),
    chats: chats.get,
    room: () => ({ most: KEEP, oldest: chats.get().length >= KEEP ? chats.get()[KEEP - 1].at : 0 }),
    state: (s, full) => { chatSaid = s; if (full) net.set((x) => ({ ...x, full: true })); },
    clock: (ahead) => { const next = putRight(chats.get(), Date.now() + ahead, ahead); if (next !== chats.get()) putChats(next); },
    take: (down, gone, done) => {
      const next = takeIn(chats.get(), down, gone), left = new Set(next.flatMap((c) => c.files?.map((f) => f.id) ?? []));
      const files = chats.get().filter((c) => gone.includes(c.id)).flatMap((c) => c.files?.map((f) => f.id) ?? []).filter((id) => !left.has(id));
      if (files.length) chatFileStore.drop(files);
      if (next !== chats.get()) putChats(next);
      done();
    },
  });
  whenChatsChange(() => changed());
  whenBooksChange(() => changed());
  onLibraryChange(() => changed());
  onStudyChange(() => changed());
  onWorkChange(() => changed());
  onClassesChange(() => changed(1500));
  onAccountChange(() => { use(); void look(); void askMonth(); });
  onSignInBack(() => { use(); void look(); void askMonth(); });
  onTold((channel) => { if (channel === "milo:sync-now") refresh(); });
  native.onFront((f) => {
    if (f === front) return;
    front = f;
    if (f) use(), void look(), void askMonth();
  });
  native.network?.addNetworkStateListener((e) => {
    const online = e.isConnected !== false && e.isInternetReachable !== false, was = net.get().online;
    cable = online;
    net.set((x) => ({ ...x, online }));
    if (online && !was && front) void look();
  });
  setInterval(() => { if (front && dueLook(Date.now(), { used, last }, true)) void look(); }, 5000);
  lineUp();
  use();
  void look();
  void askMonth();
}

// ---- the files in the chats ----
/** What is known about a file of a chat, for the row under it. */
export function fileRows(c: Chat | undefined): FileRow[] {
  const there = readSafe<{ uid: string; there: Record<string, 0 | 1> }>("/data/chat-files-sync.json"), up = account.get().state === "in";
  return (c?.files ?? []).map((f) => {
    const k = chatFileStore.get(f.id), whole = !!k && !!chatFileStore.original(f.id);
    return { id: f.id, title: f.title, kind: k?.kind ?? guess(f.title), at: f.at ?? 0, state: !k ? "away" : whole && up && there?.there?.[f.id] === 0 && !came.has(f.id) ? "going" : whole ? "here" : k.ext ? "away" : "words" };
  });
}
/** Brought here from the account just now: those aren't on their way to it. */
export const came = new Set<string>();
const guess = (t: string) => (/\.(?:jpe?g|png|heic|webp|gif)$/i.test(t) ? "picture" : /\.pdf$/i.test(t) ? "pdf" : /\.pptx?$/i.test(t) ? "slides" : /\.docx?$/i.test(t) ? "word" : /\.(?:xlsx?|csv)$/i.test(t) ? "sheet" : "");

/** What this phone has that the account doesn't, after a last look. "" when there is nothing. What is compared is what is in it, never
 *  only that it is there: an edit that didn't go up is as easily lost as a new thing. */
export async function notUpYet(): Promise<string> {
  const some = (o: object) => Object.keys(o).length > 0;
  if (account.get().state === "guest") return chats.get().length || librarySyncRows().some((r) => !r.deleted) || some(noteBook.get().notes) || some(dueBook.get().mine) || loadClasses().classes.length || memories().length || voiceNow().samples.length ? "You're looking around without an account, so your things are only on this phone and nobody can get them back after this. Signing out deletes all of them. Sign in with your email to keep them." : "";
  const NO = "I can't reach your account right now, so something from this phone may not be in it yet. Signing out deletes what is on this phone.";
  const looked = await Promise.race([look().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 15_000))]);
  if (!looked || rowsOff || chatSaid === "off") return NO;
  const left: string[] = [], add = (n: number, one: string, many: string) => { if (n) left.push(n === 1 ? `1 ${one}` : `${n} ${many}`); };
  const [there, k, facts] = await Promise.all([
    rest("sync_items?select=item_id,updated,kind&kind=in.(library,work)&limit=5000").catch(() => null) as Promise<{ item_id: string; updated: number | string; kind: string }[] | null>,
    classesNow().catch(() => "off" as const), // (sends what isn't there yet, and says "off" when it couldn't)
    rest("memories?select=fact&limit=1000").catch(() => null) as Promise<{ fact: string }[] | null>,
  ]);
  if (!Array.isArray(there) || !Array.isArray(facts) || k === "off") return NO;
  const sent = readSafe<{ sent?: Record<string, string> }>("/data/chat-sync.json")?.sent ?? {};
  add(chats.get().filter((c) => sent[c.id] !== stamp(c)).length, "chat", "chats");
  const at = new Map(there.map((r) => [`${r.kind} ${r.item_id}`, Number(r.updated)])), late = (kind: string, l: { id: string; updated: number; deleted?: boolean }[]) => l.filter((r) => !r.deleted && (at.get(`${kind} ${r.id}`) ?? -1) < r.updated).length;
  add(late("library", librarySyncRows()), "thing in your Library", "things in your Library");
  add(late("work", work.list()), "homework", "pieces of homework");
  if (late("library", studySyncRows())) left.push("your last study answers");
  const files = readSafe<{ there?: Record<string, 0 | 1> }>("/data/chat-files-sync.json")?.there ?? {};
  add(new Set(chats.get().flatMap((c) => c.files ?? []).map((f) => f.id).filter((id) => chatFileStore.get(id) && files[id] !== 1)).size, "file", "files");
  const dates = due.pending();
  add(notes.pending().length, "note", "notes");
  add(dates.filter((id) => id !== "marks").length, "date", "dates");
  if (dates.includes("marks")) left.push("what you ticked off");
  if (voices.pending().length) left.push("your Write Like Me changes");
  const known = new Set(facts.map((f) => f.fact));
  add(memories().filter((f) => !known.has(f)).length, "thing Milo remembers", "things Milo remembers");
  await disk.settled();
  return left.length ? `Not in your account yet: ${left.join(", ")}. Signing out deletes ${left.length === 1 && /^1 /.test(left[0]) ? "it" : "them"} from this phone.` : "";
}
export { chatFileStore, chatFileSync, chatOf };
