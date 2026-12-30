// The Mac's half in the tests: its own files, put together as main.ts and HomeApp.tsx do (test/phone.ts, macApp).
import { randomBytes } from "node:crypto";
import { account, clockAhead, onAccountChange, restAs, sendCode, settleAccount, userId, verifyCode } from "../../src/main/account";
import { askFrom } from "../../src/main/chatSync";
import { chatFileStore, chatFileSync, syncChats, syncNow } from "../../src/main/sync";
import { newChatId, putRight, settle, takeIn, tidy, type Chat, type Msg } from "../../src/main/chatShape";
import { loadClasses, saveClasses } from "../../src/main/classes";
import { removedIds } from "../../src/main/classMerge";
import { addDate, dueItems, emptyDue, makeDueSync, tick, withSchool, schoolFrom, type DueBook } from "../../src/main/dueSync";
import { emptyNotes, makeNoteSync, putNote, type NoteBook } from "../../src/main/noteSync";
import * as library from "../../src/main/library";
import * as study from "../../src/main/studyStore";
import { work } from "../../src/main/work";
import { syncMemories, memories } from "../../src/main/memory";
import { voiceBook } from "../../src/main/ownVoiceIpc";
import { makePhoneLink, type PhoneDeps, type PhoneKept } from "../../src/main/phoneLink";
import { chatDriver, noteGone } from "../../src/renderer/home/base/chatDriver";
import { followClasses } from "../../src/renderer/home/base/chats";
export { library, study, work, chatFileStore, chatFileSync, memories, addDate, tick, schoolFrom, withSchool, dueItems, putNote, loadClasses, saveClasses, account, onAccountChange, voiceBook };

export let list: Chat[] = [];
export const books = { due: emptyDue() as DueBook, notes: emptyNotes() as NoteBook };
const who = () => { const id = userId(); return id ? { id, guest: account().guest } : null; }, kept: Record<string, unknown> = {};
const host = (n: string) => ({ who, rest: (p: string, i?: Parameters<typeof restAs>[1]) => restAs(p, i), load: () => kept[n] ?? null, save: (s: unknown) => void (kept[n] = s) });
const due = makeDueSync({ ...host("due"), mac: true, book: { get: () => books.due, set: (b) => ((books.due = b), true) } }), notes = makeNoteSync({ ...host("note"), book: { get: () => books.notes, set: (b) => ((books.notes = b), true) } });
const driver = chatDriver({
  ask: (a) => syncChats(askFrom(a)), chats: () => list, room: () => ({ most: 400, oldest: 0 }), wait: 1e6,
  clock: (ahead) => void (list = putRight(list, Date.now() + ahead, ahead)),
  take: (down, gone, done) => { list = takeIn(list, down, gone); done(); },
});
export async function signIn(email: string) {
  settleAccount();
  if (!(await sendCode(email)).ok || !(await verifyCode(email, "123456")).ok) throw new Error("the Mac couldn't sign in");
}
/** The sign-in is in the folder already. */
export function seated() { if (!settleAccount() || !account().signedIn) throw new Error("the Mac isn't signed in"); }
/** The Mac's own side of the phone link, over the real account. Its "window" is the test's. */
export function phoneLink(home: PhoneDeps["home"]) {
  let kept: PhoneKept | null = null;
  return makePhoneLink({ who, rest: (p, i) => restAs(p, i), now: () => Date.now() + (clockAhead() ?? 0), load: () => kept, save: (k) => ((kept = JSON.parse(JSON.stringify(k))), true), random: () => new Uint8Array(randomBytes(32)), macName: () => "Test Mac", here: () => true, cant: () => "", home, changed: () => {} });
}
export async function sync() {
  await driver.now();
  await syncNow("test");
  const l = loadClasses();
  list = followClasses(list, l.aka ?? {}, removedIds(l));
  await due(), await notes(), await syncMemories(), await driver.now(), await chatFileSync.look([...new Set(list.flatMap((c) => c.files?.map((f) => f.id) ?? []))]);
}
const edit = (f: (l: Chat[]) => Chat[]) => { const was = new Map(list.map((c) => [c.id, c])), next = f(list).map((c) => settle(was.get(c.id), c, Date.now(), clockAhead() ?? 0)); noteGone(list.filter((c) => !next.some((x) => x.id === c.id)).map((c) => c.id)); list = next; };
export function say(id: string | null, text: string, role: Msg["role"] = "user", more: Partial<Msg> = {}): string {
  const cid = id ?? newChatId(), m: Msg = { role, text, at: Date.now(), ...more };
  edit((l) => (l.some((c) => c.id === cid) ? l.map((c) => (c.id === cid ? { ...c, at: Date.now(), messages: [...c.messages, m] } : c)) : [tidy({ id: cid, title: text.slice(0, 60), classId: null, at: Date.now(), messages: [m] }), ...l]));
  return cid;
}
export const drop = (id: string) => edit((l) => l.filter((c) => c.id !== id));
export const rename = (id: string, title: string) => edit((l) => l.map((c) => (c.id === id ? { ...c, title } : c)));
export function addFile(id: string, f: { title: string; kind: string; parts: { label: string; text: string }[]; pics?: string[]; raw?: Buffer; name?: string }) {
  const fid = chatFileStore.put({ pics: [], ...f });
  if (!fid) throw new Error("not kept");
  edit((l) => l.map((c) => (c.id === id ? { ...c, filesAt: Date.now(), files: [...(c.files ?? []), { id: fid, title: f.title, at: Date.now() }] } : c)));
  return fid;
}
