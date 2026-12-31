// The real thing: each part of api.ts, put together from its own file.
import { disk } from "../mac/disk";
import { log } from "../mac/blackbox";
import { native } from "../mac/native";
import { randomUUID } from "../mac/crypto";
import { backend } from "../../../src/main/account";
import { classById, loadClasses, saveClasses } from "../../../src/main/classes";
import { nowId } from "../../../src/main/classMerge";
import { COLORS, MAX_CLASSES, SUBJECT_WORDS, type Subject } from "../../../src/main/subjects";
import { deleteItem, listItems, moveItem } from "../../../src/main/library";
import { memories, forget, forgetAll } from "../../../src/main/memory";
import { addDate, dropDate, editDate, tick } from "../../../src/main/dueSync";
import { dropNote, putNote } from "../../../src/main/noteSync";
import { sendWrongReport } from "../../../src/main/wrongReport";
import { learnCard } from "../../../src/main/voiceCard";
import { work } from "../../../src/main/work";
import { newChatId, type Chat } from "../../../src/main/chatShape";
import { findChats, forgotNow } from "../../../src/renderer/home/base/chats";
import type { Core, LibItem, NewFile, Say } from "./api";
import * as who from "./account";
import { alike, box } from "./box";
import { openFile } from "./files";
import { endLink, macCore, start as startMac } from "./mac";
import { again, cantAsk, keepNow, lives, offers, pickUp, send, stop } from "./milo";
import { jobsByLabel, sweep as endOldJobs } from "../../../src/main/bigJob";
import { fileOf } from "./made";
import { pageOf } from "./page";
import { remind, reset, setRemind, start as startRemind } from "./remind";
import { chats, chatOf, className, classes, close, dueAll, dueBook, editChats, flush, keys, library, load, localStore, noteBook, noteList, refresh, serverNow, setDue, setNotes, voice as voiceStore, voiceKept, works } from "./store";
import { lookToday, study, today } from "./study";
import { JOB } from "../../../src/main/phoneJobs";
import { isReview, setReview } from "./review";
import { beat, changed, chatFileStore, fileRows, look, net, notUpYet, remembered, start as startSync } from "./sync";
import { voice } from "./voice";

const ok: Say = { ok: true }, no = (text: string): Say => ({ ok: false, text });
const inClass = <T extends { classId: string | null }>(f?: { classId?: string | null }) => (l: T[]) => (f?.classId === undefined ? l : l.filter((x) => x.classId === f.classId));
const facts = box<string[]>([], alike), shared = box<ReturnType<Core["shared"]["use"]>>(null), files = box(0);
const none: never[] = [];

/** Something came from another app's share button. */
async function lookShared(): Promise<void> {
  const s = native.sharing;
  if (!s) return;
  try {
    if (!s.getSharedPayloads().length) return;
    const l = await s.getResolvedSharedPayloadsAsync(), text: string[] = [], got: NewFile[] = [];
    for (const x of l.slice(0, 10)) {
      if (x.contentUri && x.contentType !== "website" && x.shareType !== "text" && x.shareType !== "url") got.push({ uri: x.contentUri, name: x.originalName || x.contentUri.split("/").pop() || "File", type: x.contentMimeType ?? x.mimeType });
      else if (x.value) text.push(x.value.slice(0, 20_000));
    }
    if (text.length || got.length) shared.set({ text: text.join("\n"), files: got });
  } catch (e) {
    log("share", "failed", { error: (e as Error).message });
  }
}
let started: Promise<void> | null = null;
async function begin(): Promise<void> {
  Object.defineProperty(globalThis, "localStorage", { value: localStore, configurable: true, writable: true }); // (what the Mac's window files keep goes with the student's things)
  await disk.ready();
  who.begin();
  if (who.stuck) return close();
  load();
  pickUp();
  startRemind();
  who.ready();
  jobsByLabel(); // (an iPhone can't carry a job through its waits: bigJob.ts)
  void endOldJobs(); // (the app was closed in the middle of one)
  facts.set(memories());
  remembered.on(() => facts.set(memories()));
  lookToday();
  startMac();
  const ring = () => { lookToday(); void reset(dueAll(dueBook.get(), classes.get()), today.get().length); };
  beat.on(() => { ring(); files.set((n) => n + 1); });
  dueBook.on(ring);
  lives.on(() => facts.set(memories())); // (he may have been told something to remember)
  chats.on(() => files.set((n) => n + 1));
  native.onFront((front) => (front ? void lookShared() : (keepNow(), flush())));
  startSync();
  void lookShared();
}
const newClass = (name: string): Subject => (Object.keys(SUBJECT_WORDS) as Subject[]).find((s) => s !== "other" && SUBJECT_WORDS[s].test(name)) ?? "other";
const saved = (l: { id: string }[], want: boolean, id: string): Say => (l.some((c) => c.id === id) === want ? ok : no("This phone couldn't save that. It may be full."));

export const real: Core = {
  start: () => (started ??= begin()),
  demo: { use: () => false, leave: async () => {} },
  keep: { get: (k) => keys.get(`k ${k}`), set: (k, v) => keys.set(`k ${k}`, v, true) },
  account: { use: who.account.use, setName: who.setName, guest: who.guest, sendCode: (e) => (isReview(e) ? Promise.resolve(ok) : who.send(e)), verify: async (e, code) => { if (!isReview(e)) return who.verify(e, code); setReview(true); await who.restart(); return ok; }, useConsent: who.consentAt.use, consent: who.consent, useMonth: who.month.use, signOut: () => who.leave(notUpYet, endLink), remove: who.remove },
  net: { use: net.use, syncNow: look },
  chats: {
    use: chats.use, useLive: (c) => lives.part(`l${c}`, (l) => (c && l[c]) || null), useOffer: (c) => { const files = chats.part(`n${c}`, (l) => Math.min(JOB.files, l.find((x) => x.id === c)?.files?.length ?? 0)); return offers.part(`o${c} ${files}`, (l) => (c && l[c] ? { ...l[c], ...(files ? { files } : {}) } : null)); },
    send, stop, again,
    rename: (id, title) => { const t = title.replace(/\s+/g, " ").trim().slice(0, 200); if (t) editChats((l) => l.map((c) => (c.id === id ? { ...c, title: t } : c))); },
    move: (id, classId) => editChats((l) => l.map((c) => (c.id === id ? { ...c, classId, set: true as const } : c))),
    remove: (id) => {
      stop(id);
      const gone = chatOf(id)?.files?.map((f) => f.id) ?? [];
      editChats((l) => l.filter((c) => c.id !== id));
      const left = new Set(chats.get().flatMap((c) => c.files?.map((f) => f.id) ?? []));
      chatFileStore.drop(gone.filter((f) => !left.has(f)));
      for (const k of ["how", "add"]) keys.set(`${k} ${id}`, null);
    },
    search: (q) => findChats(chats.get(), q, className).slice(0, 60).map((f) => ({ chat: f.chat, line: `${f.before}${f.hit}${f.after}` })),
    async wrong(chatId, msgId, note) {
      const l = chatOf(chatId)?.messages ?? [], at = l.findIndex((m) => m.id === msgId), asked = l.slice(0, at).reverse().find((m) => m.role === "user");
      if (at < 0 || !asked) return no("I couldn't tell which answer you mean.");
      const r = await sendWrongReport({ student: asked.text, milo: l[at].text, correction: note, feature: "iphone", askedAt: asked.at, answeredAt: l[at].at }, { consented: () => true /* (the button says what is sent, and this is their tap on it) */, version: `iphone ${process.env.EXPO_PUBLIC_AEVOS_VERSION || "1.0.0"}`, post: async (route, body) => { const res = await backend(route, { body: JSON.stringify(body) }); return res ? { status: res.status, data: await res.json().catch(() => null) } : null; } });
      return r.ok ? ok : no(r.text);
    },
  },
  files: { use: (id) => { files.use(); return chats.part(`f${id} ${files.get()}`, () => fileRows(chatOf(id))); }, open: async (id) => { const r = await openFile(id); files.set((n) => n + 1); return r; }, drop: (chatId, id) => { editChats((l) => l.map((c) => (c.id === chatId ? { ...c, files: (c.files ?? []).filter((f) => f.id !== id) } : c))); if (!chats.get().some((c) => c.files?.some((f) => f.id === id))) chatFileStore.drop([id]); } },
  classes: {
    use: classes.use,
    add(name, code = "") {
      const s = loadClasses(), n = name.replace(/\s+/g, " ").trim().slice(0, 80), id = newChatId().replace(/^c/, "k");
      if (!n) return no("Give it a name first.");
      if (s.classes.some((c) => c.name.toLowerCase() === n.toLowerCase())) return no(`You have ${n} already.`);
      if (s.classes.length >= MAX_CLASSES) return no(`${MAX_CLASSES} classes is the most. Take one out first.`);
      const l = saveClasses({ ...s, classes: [...s.classes, { id, name: n, code: code.trim().slice(0, 24), subject: newClass(`${n} ${code}`), color: COLORS.find((c) => !s.classes.some((k) => k.color === c)) ?? COLORS[s.classes.length % COLORS.length] }] });
      return refresh(), saved(l.classes, true, id);
    },
    rename(id, name) {
      const s = loadClasses(), n = name.replace(/\s+/g, " ").trim().slice(0, 80), at = classById(id)?.id;
      if (!n) return no("Give it a name first.");
      if (!at) return no("That class isn't there any more.");
      const l = saveClasses({ ...s, classes: s.classes.map((c) => (c.id === at ? { ...c, name: n, subject: newClass(`${n} ${c.code}`) } : c)) });
      return refresh(), saved(l.classes, true, at);
    },
    remove(id) { const s = loadClasses(), at = nowId(s.aka, id); saveClasses({ ...s, classes: s.classes.filter((c) => c.id !== at) }); refresh(); changed(500); },
  },
  library: {
    use: (f) => library.part(`${f?.classId}`, inClass(f)), useWork: (f) => works.part(`${f?.classId}`, inClass(f)),
    move: (id, c) => void moveItem(id, c), remove: (id) => void deleteItem(id), removeWork: (id) => void work.remove(id),
    change(id, ask) {
      const it = listItems({}).find((x) => x.id === id), c = chats.get().find((x) => x.messages.some((m) => m.made?.id === id));
      if (c || !it) return send({ chatId: c?.id, text: it ? `Change “${it.title}”: ${ask}` : ask });
      // no chat knows it (it was made on another device a long time ago): a new one, that starts with it
      const cid = newChatId(), at = Date.now();
      editChats((l) => [{ id: cid, title: it.title.slice(0, 60), classId: it.classId, at, messages: [{ role: "milo", text: `Here's “${it.title}”.`, at, made: { id: it.id, app: it.app, title: it.title, classId: it.classId } }] } as Chat, ...l]);
      return send({ chatId: cid, text: ask });
    },
    file: (id, as) => fileOf(listItems({}).find((x) => x.id === id), as),
    page: (id) => { const it = listItems({}).find((x) => x.id === id) as LibItem | undefined; return it ? pageOf(it) : ""; },
  },
  notes: {
    use: (f) => { const k = classes.use(); return noteBook.part(`${f?.classId} ${k.map((c) => `${c.id} ${c.name}`).join()}`, (b) => inClass<ReturnType<typeof noteList>[number]>(f)(noteList(b, k))); },
    save(n) {
      const id = n.id ?? randomUUID(), had = noteBook.get().notes[id], classId = n.classId === undefined ? had?.classId ?? null : n.classId;
      setNotes(putNote(noteBook.get(), id, { title: (n.title ?? had?.title ?? "").trim() || n.body.trim().split("\n")[0].replace(/^[#\-\s]+/, "").slice(0, 80) || "Untitled", classId, course: className(classId) || n.course || had?.course || "", body: n.body }, serverNow()));
      return noteList(noteBook.get(), classes.get()).find((x) => x.id === id) ?? { id, title: n.title ?? "", classId, course: "", body: n.body, at: Date.now() };
    },
    remove: (id) => void setNotes(dropNote(noteBook.get(), id, serverNow())),
  },
  study,
  due: {
    use: () => { const k = classes.use(); return dueBook.part(k.map((c) => `${c.id} ${c.name}`).join() || "-", (b) => dueAll(b, k)); },
    add: (d) => { const r = addDate(dueBook.get(), { title: d.title, classId: d.classId, due: d.due, allDay: d.allDay, kind: d.kind }, randomUUID(), serverNow()); if (r) setDue(r.book); },
    edit: (key, d) => void setDue(editDate(dueBook.get(), key, { ...(d.title !== undefined ? { title: d.title } : {}), ...(d.classId !== undefined ? { classId: d.classId } : {}), ...(d.due ? { due: d.due } : {}), ...(d.allDay !== undefined ? { allDay: d.allDay } : {}), ...(d.kind !== undefined ? { kind: d.kind } : {}), ...(d.done !== undefined ? { done: d.done } : {}) }, serverNow())),
    done: (key, yes) => void setDue(tick(dueBook.get(), key, yes, serverNow())),
    remove: (key) => void setDue(dropDate(dueBook.get(), key, serverNow())),
    useRemind: remind.use, setRemind: (r) => setRemind(r, dueAll(dueBook.get(), classes.get()), today.get().length),
  },
  mac: macCore,
  voice,
  memory: {
    use: facts.use,
    forget: (f) => { void forget(f).catch(() => {}); facts.set(memories()); },
    async forgetAll() {
      forgotNow(); // (he doesn't look back in any chat at what was said before now, on every device)
      await forgetAll().catch(() => {});
      facts.set(memories());
      changed(300);
      return ok;
    },
    useVoice: () => voiceKept.part("v", (v) => ({ on: v ? v.on !== false : true, card: v?.card ?? none, samples: (v?.samples ?? []).map((s) => ({ id: s.id, title: s.title, words: s.words })) })),
    async addTalk(text) {
      const r = voiceStore().add("talk", "From your iPhone", text);
      if (!r.ok) return no(r.why.replace("this Mac", "this phone"));
      // (what he notices about it comes a moment later. A card they changed by hand stays theirs)
      if (!cantAsk() && !voiceStore().get().edited) void learnCard(voiceStore().get().samples).then((c) => c.ok && !voiceStore().get().edited && voiceStore().learned(c.card)).catch(() => {});
      return ok;
    },
    setVoice: (on) => void voiceStore().set({ on }), dropSample: (id) => void voiceStore().remove(id),
  },
  shared: { use: shared.use, clear: () => { shared.set(null); try { native.sharing?.clearSharedPayloads(); } catch { /* none */ } } },
};
