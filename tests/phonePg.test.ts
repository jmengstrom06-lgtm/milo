// Aevos on iPhone, the account's side: dates, notes and Write Like Me on two devices, and the letter box between the phone and
// the Mac, over the real tables and rules on a throwaway Postgres.
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { addDate, cleanDue, dropDate, dueItems, dueKey, editDate, emptyDue, makeDueSync, moveDates, readHow, schoolFrom, tick, withSchool, type DueBook } from "../src/main/dueSync";
import { dropNote, emptyNotes, makeNoteSync, putNote, type NoteBook } from "../src/main/noteSync";
import { EMPTY, type VoiceState } from "../src/main/ownVoice";
import { emptyLog, jobView, macOn, macSays, mayStart, newJob, orders, withAnswer, withStop, type JobRow, type LinkRow } from "../src/main/phoneJobs";
import { linkedName, newCode, readCode, signLink } from "../src/main/phoneSeal";
import { makeVoiceSync, voiceChanged, type VoiceKept } from "../src/main/voiceSync";
import { keyOf } from "../src/renderer/radar";
import { pgBin } from "./helpers/roomsPg";
import { id, MIGRATION, PHONE, restOn, startSync, type Pg } from "./helpers/syncPg";

const DAY = 86400e3;
describe.runIf(!!pgBin())("Aevos on iPhone, the account", () => {
  let pg: Pg;
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.sql("delete from public.sync_items; delete from public.mac_links; update auth.users set is_anonymous = false"));
  let clock = 1798600000000;
  const tickClock = () => (clock += 1000);

  function device(n = "a", mac = false) {
    const d = { online: true, guest: false, full: false, asked: 0, writes: 0, during: null as null | ((m: string) => Promise<unknown>), due: emptyDue() as DueBook, notes: emptyNotes() as NoteBook, voice: { ...EMPTY } as VoiceKept };
    const disk: Record<string, string> = {};
    const host = (k: string) => ({
      who: () => ({ id: id(n), guest: d.guest }), now: () => clock,
      rest: async (p: string, i?: { method?: string; body?: unknown; prefer?: string }) => { d.asked++; if (i?.method) d.writes++; await d.during?.(i?.method ?? "GET"); return d.online ? restOn(pg, () => n)(p, i) : { status: 0, data: null }; },
      load: () => (disk[k] ? JSON.parse(disk[k]) : null), save: (s: unknown) => void (disk[k] = JSON.stringify(s)),
    });
    const book = <K extends "due" | "notes" | "voice">(k: K) => ({ get: () => d[k], set: (v: (typeof d)[K]) => !d.full && ((d[k] = structuredClone(v)), true) });
    const due = makeDueSync({ ...host("due"), mac, book: book("due") }), notes = makeNoteSync({ ...host("notes"), book: book("notes") }), voice = makeVoiceSync({ ...host("voice"), book: book("voice") });
    return Object.assign(d, { syncDue: due, syncNotes: notes, syncVoice: voice, say: (v: VoiceState) => void (d.voice = voiceChanged(d.voice, v, tickClock())) });
  }
  const read = (over: Partial<Parameters<typeof schoolFrom>[0]> = {}) => schoolFrom({ read: tickClock(), from: "Jake's MacBook Air", host: "d2l.tcu.edu", items: [{ title: "Problem Set 4", course: "Statistics", classId: "k1", due_iso: "2027-01-19T23:59", dueAt: clock + 3 * DAY, kind: "assignment", url: "https://d2l.tcu.edu/x" }], ...over });

  it("what the Mac read from the school shows on the phone, once, with typed dates beside it; ticks go both ways", async () => {
    const mac = device("a", true), phone = device();
    mac.due = withSchool(mac.due, read());
    expect(await mac.syncDue()).toMatchObject({ state: "ok" });
    expect(await phone.syncDue()).toEqual({ state: "ok", changed: true });
    const k = dueItems(phone.due)[0];
    expect(k).toMatchObject({ title: "Problem Set 4", classId: "k1", done: false, typed: false, key: keyOf("Statistics", "Problem Set 4", "2027-01-19T23:59") });
    phone.due = tick(phone.due, k.key, true, tickClock());
    const add = addDate(phone.due, { title: "Essay", classId: "k1", due: new Date(clock + DAY).toISOString(), allDay: true }, randomUUID(), tickClock())!;
    phone.due = add.book;
    await phone.syncDue(), await mac.syncDue();
    expect(dueItems(mac.due, [{ id: "k1", name: "Stats" }]).map((x) => [x.title, x.course, x.done, x.typed, x.allDay])).toEqual([["Essay", "Stats", false, true, true], ["Problem Set 4", "Stats", true, false, false]]);
    // un-ticked on the Mac, changed there too: the later one counts everywhere
    mac.due = editDate(tick(mac.due, k.key, false, tickClock()), add.id, { title: "Essay 2", done: true }, tickClock());
    await mac.syncDue(), await phone.syncDue();
    expect(dueItems(phone.due).map((x) => [x.title, x.done])).toEqual([["Essay 2", true], ["Problem Set 4", false]]);
    // quiet once both have the same
    const w = mac.writes + phone.writes, a = mac.asked;
    for (let i = 0; i < 3; i++) await mac.syncDue(), await phone.syncDue();
    expect([mac.writes + phone.writes - w, mac.asked - a]).toEqual([0, 3]);
    // deleted on one: gone on both, also when the other changed it meanwhile without internet
    phone.due = dropDate(phone.due, add.id, tickClock());
    mac.due = editDate(mac.due, add.id, { title: "Essay 3" }, tickClock());
    await phone.syncDue(), await mac.syncDue(), await phone.syncDue();
    expect([mac, phone].map((d) => dueItems(d.due).map((x) => x.title))).toEqual([["Problem Set 4"], ["Problem Set 4"]]);
  });

  it("a phone never writes what the school said; the later read wins, whichever Mac sends first; an older Mac's late one doesn't win", async () => {
    const m1 = device("a", true), m2 = device("a", true), phone = device();
    const old = read({ items: [] }), fresh = read();
    m1.due = withSchool(m1.due, fresh), m2.due = withSchool(m2.due, old);
    await m1.syncDue(), await m2.syncDue(), await phone.syncDue();
    expect([m2, phone].map((d) => d.due.school?.read)).toEqual([fresh.read, fresh.read]);
    phone.due = withSchool(phone.due, read({ from: "a phone" }));
    await phone.syncDue();
    expect(await pg.sql("select data ->> 'from' from public.sync_items where item_id = 'school'")).toBe("Jake's MacBook Air");
    expect(readHow(phone.due, clock).how).toBe("fresh");
    expect(readHow(phone.due, clock + 2 * DAY).how).toBe("old");
    expect(readHow(emptyDue(), clock).how).toBe("none");
  });

  it("both change the same row at the same moment: nothing is lost, and both end up the same", async () => {
    const a = device("a", true), b = device();
    a.due = tick(a.due, "s|one", true, tickClock()), b.due = tick(b.due, "s|two", true, tickClock());
    let once = true;
    a.during = async (m) => { if (m === "POST" && once) (once = false), await b.syncDue(); };
    await a.syncDue(), await b.syncDue();
    expect(once).toBe(false);
    expect(Object.keys(a.due.marks).sort()).toEqual(["s|one", "s|two"]);
    expect(b.due.marks).toEqual(a.due.marks);
  });

  it("offline, guest, a disk that is full, signed-out-by-now: nothing is lost and nothing is sent", async () => {
    const a = device(), b = device();
    a.due = addDate(a.due, { title: "Quiz", due: new Date(clock).toISOString() }, randomUUID(), clock)!.book;
    a.online = false;
    expect((await a.syncDue()).state).toBe("off");
    a.online = true, a.guest = true;
    expect(await a.syncDue()).toEqual({ state: "guest", changed: false });
    expect(a.asked).toBe(1);
    a.guest = false;
    await a.syncDue();
    b.full = true;
    expect((await b.syncDue()).state).toBe("off");
    b.full = false;
    await b.syncDue(); // (what couldn't be written down is asked for again)
    expect(dueItems(b.due).map((x) => x.title)).toEqual(["Quiz"]);
  });

  it("what the list keeps out: other addresses, things far away, junk; and one thing is one thing", () => {
    const now = clock, at = now + 2 * DAY, s = read({ read: now, items: [
      { title: "A", course: "Bio", dueAt: at, url: "https://evil.example/x" }, { title: "B", course: "Bio", dueAt: at, url: "http://d2l.tcu.edu/x" }, { title: "C", course: "Bio", dueAt: at, url: "https://d2l.tcu.edu@evil.example/" }, { title: "D", course: "Bio", dueAt: at, url: "javascript:alert(1)" },
      { title: "Far", course: "Bio", dueAt: now + 201 * DAY }, { title: "Old", course: "Bio", dueAt: now - 31 * DAY }, { title: "No date", course: "Bio" }, { title: "A", course: "Bio", dueAt: at },
    ] });
    expect(s.items.map((x) => [x.title, x.url])).toEqual([["A", undefined], ["B", undefined], ["C", undefined], ["D", undefined]]);
    const many = read({ read: now, items: Array.from({ length: 260 }, (_, i) => ({ title: `T${i}`, course: "Bio", dueAt: now + (i - 100) * 3600e3 })) });
    expect(many.items).toHaveLength(200);
    expect(many.items[0].title).toBe("T100"); // (what is coming up goes first)
    let b = withSchool(emptyDue(), read({ read: now, items: [{ title: "Lab 3", course: "Biology", classId: "k1", dueAt: at }] }));
    b = addDate(b, { title: "lab 3", classId: "k1", due: new Date(at + 3600e3).toISOString() }, randomUUID(), now)!.book;
    b = addDate(b, { title: "Lab 3", classId: "k2", due: new Date(at).toISOString() }, randomUUID(), now)!.book;
    expect(dueItems(b).map((x) => [x.title, x.classId, x.typed])).toEqual([["Lab 3", "k1", false], ["Lab 3", "k2", true]].sort());
    expect(dueItems(moveDates(b, "k2", null)).find((x) => x.typed)?.classId).toBeNull();
    expect(addDate(b, { title: " ", due: new Date(at).toISOString() }, randomUUID(), now)).toBeNull();
    expect(addDate(b, { title: "x", due: "soon" }, randomUUID(), now)).toBeNull();
    expect(cleanDue({ v: 1, mine: { __proto__: null, "my-x": {} }, school: { v: 9 }, marks: [] })).toEqual(emptyDue());
    expect(dueKey("Intro: Bio", "Lab #3", "2027-01-19T23:59")).toBe(keyOf("Intro: Bio", "Lab #3", "2027-01-19T23:59"));
  });

  it("notes: the newest edit wins, a delete stays, and a note here isn't written over by an older one", async () => {
    const a = device(), b = device();
    a.notes = putNote(a.notes, "n1", { title: "Cells", course: "Biology", classId: "k1", body: "one\n\ntwo" }, tickClock());
    await a.syncNotes(), await b.syncNotes();
    expect(b.notes.notes.n1).toMatchObject({ title: "Cells", body: "one\n\ntwo", classId: "k1" });
    b.notes = putNote(b.notes, "n1", { title: "Cells", body: "older" }, tickClock());
    a.notes = putNote(a.notes, "n1", { title: "Cells", body: "newer" }, tickClock());
    await a.syncNotes(), await b.syncNotes(), await a.syncNotes();
    expect([a.notes.notes.n1.body, b.notes.notes.n1.body]).toEqual(["newer", "newer"]);
    a.notes = dropNote(a.notes, "n1", tickClock());
    b.notes = putNote(b.notes, "n1", { title: "Cells", body: "again" }, tickClock());
    await a.syncNotes(), await b.syncNotes(), await a.syncNotes();
    // (the edit that lost is a note of its own, the same one on both; the deleted one stays deleted)
    const [copy, ...more] = Object.keys(a.notes.notes);
    expect([more, Object.keys(b.notes.notes), copy === "n1"]).toEqual([[], [copy], false]);
    expect(b.notes.notes[copy]).toMatchObject({ title: "Cells (from your other device)", body: "older" });
    expect(await pg.sql("select deleted, data is null from public.sync_items where kind = 'note' and item_id = 'n1'")).toBe("t|t");
    expect(await pg.asUser("a", "with d as (update public.sync_items set deleted = false, data = '{}' where kind = 'note' and item_id = 'n1' returning 1) select count(*) from d")).toBe("0");
    // one with what a database can't keep in it still goes
    a.notes = putNote(a.notes, "n2", { title: "x\0", body: "half \ud83d" }, tickClock());
    await a.syncNotes(), await b.syncNotes();
    expect(b.notes.notes.n2.body).toBe("half ");
  });

  it("more than a thousand notes all come down", async () => {
    await pg.sql(`insert into public.sync_items (user_id, kind, item_id, updated, data) select '${id("a")}', 'note', 'n' || g, g, json_build_object('v', 1, 'title', 'N' || g, 'body', 'b', 'at', g, 'course', 'General', 'classId', null) from generate_series(1, 1203) g`);
    const a = device();
    expect(await a.syncNotes()).toEqual({ state: "ok", changed: true });
    expect(Object.keys(a.notes.notes)).toHaveLength(1203);
    expect(a.writes).toBe(1203 - 1203);
  }, 120_000);

  it("Write Like Me: what each device was given is on both, what was taken out stays out, and the later card counts", async () => {
    const a = device(), b = device(), s = (x: string, at: number) => ({ id: x, kind: "paper" as const, title: x, text: `text of ${x}`, words: 3, at });
    await a.syncVoice();
    expect(a.writes).toBe(0); // (nothing given: nothing sent)
    a.say({ ...a.voice, samples: [s("v1", 1), s("v2", 2)], card: ["Plain."], learned: clock });
    b.say({ ...b.voice, samples: [s("v3", 3)] });
    await a.syncVoice(), await b.syncVoice(), await a.syncVoice();
    expect([a, b].map((d) => [d.voice.samples.map((x) => x.id), d.voice.card])).toEqual([[["v1", "v2", "v3"], ["Plain."]], [["v1", "v2", "v3"], ["Plain."]]]);
    b.say({ ...b.voice, samples: b.voice.samples.filter((x) => x.id !== "v1"), learned: 0 });
    a.say({ ...a.voice, on: false });
    await b.syncVoice(), await a.syncVoice(), await b.syncVoice();
    expect([a, b].map((d) => [d.voice.samples.map((x) => x.id), d.voice.on])).toEqual([[["v2", "v3"], false], [["v2", "v3"], false]]);
    a.say({ ...EMPTY, card: [], samples: [] }); // (forget it all)
    await a.syncVoice(), await b.syncVoice();
    expect([b.voice.samples, b.voice.card]).toEqual([[], []]);
    const w = a.writes + b.writes;
    await a.syncVoice(), await b.syncVoice();
    expect(a.writes + b.writes).toBe(w);
  });

  it("a server from before this keeps everything here and is left alone; a newer Aevos's row is never written over", async () => {
    const old = await startSync(true, false);
    try {
      let asked = 0;
      let book = emptyDue();
      for (let i = 0; i < 9; i++) book = addDate(book, { title: "x", due: new Date(clock).toISOString() }, randomUUID(), clock)!.book;
      const sync = makeDueSync({ mac: true, who: () => ({ id: id("a"), guest: false }), now: () => clock, rest: (p, i) => (asked++, restOn(old, () => "a")(p, i)), load: () => null, save: () => {}, book: { get: () => book, set: (b) => ((book = b), true) } });
      await sync(), await sync(), await sync();
      expect(asked).toBeLessThan(4);
      expect(dueItems(book)).toHaveLength(9);
    } finally {
      old.stop();
    }
    await pg.sql(`insert into public.sync_items (user_id, kind, item_id, updated, data) values ('${id("a")}', 'due', 'school', 9e14, '{"v":2,"new":true}')`);
    const m = device("a", true);
    m.due = withSchool(m.due, read());
    await m.syncDue(), await m.syncDue();
    expect(await pg.sql("select data ->> 'v' from public.sync_items where item_id = 'school'")).toBe("2");
  }, 90_000);

  it("another student and a guest can do nothing with these rows; odd names are refused", async () => {
    const a = device();
    a.due = tick(a.due, "x", true, clock), a.notes = putNote(a.notes, "n1", { title: "Mine", body: "secret" }, clock);
    await a.syncDue(), await a.syncNotes();
    expect(await pg.asUser("b", "select count(*) from public.sync_items")).toBe("0");
    expect((await restOn(pg, () => "b")(`sync_items?user_id=eq.${id("a")}&kind=eq.note&select=rev`, { method: "PATCH", body: { data: { v: 1 } }, prefer: "return=representation" })).data).toEqual([]);
    const add = (n: string, kind: string, item: string, as = n) => restOn(pg, () => n)("sync_items?on_conflict=user_id,kind,item_id", { method: "POST", body: [{ user_id: id(as), kind, item_id: item, updated: 1, deleted: false, data: { v: 1 } }], prefer: "resolution=ignore-duplicates" });
    expect((await add("b", "note", "n9", "a")).status).toBe(403);
    for (const [k, i] of [["due", "other"], ["due", "my-x"], ["voice", "yours"], ["note", "a/b"], ["else", "x"]]) expect((await add("a", k, i)).status, `${k} ${i}`).toBe(400);
    await pg.guest("c");
    for (const [k, i] of [["due", "school"], ["voice", "mine"], ["note", "n1"]]) expect((await add("c", k, i)).status).toBe(403);
    expect((await add("c", "library", "l1")).status).toBe(200);
  });

  // ---------- the letter box ----------
  const L = () => newCode(new Uint8Array(randomBytes(32)));
  const as = (n: string) => restOn(pg, () => n);
  const show = (l: ReturnType<typeof L>, n = "a") => as(n)("mac_links", { method: "POST", body: [{ user_id: id(n), link_id: l.linkId, mac_name: "Jake's Mac" }], prefer: "return=minimal" });
  const claim = async (l: ReturnType<typeof L>, n = "a") => ((await as(n)(`mac_links?link_id=eq.${l.linkId}&select=link_id,linked_at`, { method: "PATCH", body: { phone_name: "iPhone", claim: signLink(l, "iPhone", clock) }, prefer: "return=representation" })).data as unknown[] | null)?.length ?? 0;
  const link = async (n = "a") => { const l = L(); expect((await show(l, n)).status).toBe(200); expect(await claim(l, n)).toBe(1); return l; };
  const look = async (l: { linkId: string }, here = true, n = "a") => (await as(n)("rpc/mac_look", { method: "POST", body: { p_link: l.linkId, p_here: here } })).data as { claim: unknown; linked: boolean; ended: boolean; phone: boolean; jobs: JobRow[] } | null;
  const send = (l: ReturnType<typeof L>, text = "Do my stats homework", n = "a", now = Date.now()) => { const j = newJob(l, randomUUID(), { chatId: "c1", text }, now); return as(n)("mac_jobs", { method: "POST", body: [{ user_id: id(n), ...j }], prefer: "return=minimal" }).then((r) => ({ ...r, job: j })); };
  const get = async (jid: string, n = "a") => ((await as(n)(`mac_jobs?select=id,link_id,chat_id,expires_at,ask,says,state,rev&id=eq.${jid}`)).data as JobRow[])[0];
  const patch = async (jid: string, body: object, n = "a") => ((await as(n)(`mac_jobs?id=eq.${jid}&select=rev`, { method: "PATCH", body, prefer: "return=representation" })).data as unknown[] | null)?.length ?? -1;

  it("the whole way: code, order, his question, the answer, the end; nothing in the database can sign for either of them", async () => {
    const shown = L();
    await show(shown);
    expect(await look(shown)).toMatchObject({ linked: false, ended: false, jobs: [] });
    const typed = readCode(shown.letters.toLowerCase());
    if (!typed.ok) throw new Error("code");
    expect(await claim({ ...shown, ...typed })).toBe(1);
    const saw = await look(shown);
    expect(saw).toMatchObject({ linked: true, phone: true });
    expect(linkedName(shown, saw!.claim)).toBe("iPhone");
    expect(await pg.sql("select count(*) from public.mac_links where mac_links::text like '%" + shown.secret + "%'")).toBe("0");
    const { job } = await send(shown);
    const [j] = (await look(shown))!.jobs, m = mayStart(shown, j, emptyLog(), Date.now(), false);
    expect(m).toMatchObject({ do: "start", body: { text: "Do my stats homework" } }); // (the account's own order of keys breaks nothing)
    expect(await patch(j.id, { says: macSays(shown, j.id, 0, clock, { state: "asks", steps: [], question: { id: "q1", text: "Is it a quiz?", choices: ["Yes", "No"] }, end: "" }), state: "asks" })).toBe(1);
    let row = await get(job.id);
    const [lr] = (await as("a")("mac_links?select=link_id,mac_name,phone_name,created_at,linked_at,seen_at,ended_at&ended_at=lt.infinity")).data as LinkRow[];
    expect(lr).toBeUndefined();
    const linkRow = JSON.parse(await pg.sql("select row_to_json(l) from public.mac_links l")) as LinkRow;
    expect(macOn(linkRow, Date.now())).toBe(true);
    expect(jobView(shown, row, linkRow, Date.now())).toMatchObject({ state: "asks", question: { id: "q1" } });
    expect(await patch(j.id, { ask: withAnswer(shown, row, "q1", "No", clock) })).toBe(1);
    row = (await look(shown))!.jobs[0];
    expect(orders(shown, row, 0)).toEqual([{ k: "answer", n: 1, to: "q1", text: "No" }]);
    expect(await patch(j.id, { says: macSays(shown, j.id, 1, clock, { state: "done", steps: [], question: null, end: "All 10 are done." }), state: "done" })).toBe(1);
    expect((await look(shown))!.jobs).toEqual([]);
    expect(jobView(shown, await get(j.id), linkRow, Date.now())).toMatchObject({ state: "done", end: "All 10 are done.", over: true });
  });

  it("a code is good for five minutes and one phone; connecting ends the one before; showing a code doesn't", async () => {
    const one = await link(), late = L();
    await show(late);
    expect((await look(one))!.ended).toBe(false);
    await pg.sql(`alter table public.mac_links disable trigger mac_links_write; update public.mac_links set created_at = now() - interval '6 minutes' where link_id = '${late.linkId}'; alter table public.mac_links enable trigger mac_links_write`);
    expect(await claim(late)).toBe(0);
    const j = (await send(one)).job, two = await link();
    // (a claim ends nobody: anyone signed in could make one up. The Mac does, once it saw that the phone knows the secret)
    expect((await look(one))!.ended).toBe(false);
    await as("a")(`mac_links?link_id=neq.${two.linkId}&ended_at=is.null`, { method: "PATCH", body: { ended_at: new Date().toISOString() } });
    expect([(await look(one))!.ended, (await look(two))!.ended]).toEqual([true, false]);
    expect((await get(j.id)).state).toBe("stopped");
    expect(await claim(two)).toBe(1); // (the very same words again, when the phone didn't hear the answer: fine)
    clock += 5;
    expect(await claim(two)).toBe(0); // (another phone with the same code: no)
    expect((await send(one)).status).toBe(400);
    // turned off: over for good
    expect(((await as("a")(`mac_links?link_id=eq.${two.linkId}&select=link_id`, { method: "PATCH", body: { ended_at: "2020-01-01T00:00:00Z" }, prefer: "return=representation" })).data as unknown[]).length).toBe(1);
    expect(((await as("a")(`mac_links?link_id=eq.${two.linkId}&select=link_id`, { method: "PATCH", body: { ended_at: null }, prefer: "return=representation" })).data as unknown[]).length).toBe(0);
    expect((await look(two))!.ended).toBe(true);
    expect(await pg.sql("select count(*) from public.mac_links where ended_at is null and linked_at is not null")).toBe("0");
  });

  it("orders are only added to, words only get newer, and what is over is over", async () => {
    const l = await link(), { job } = await send(l), row = await get(job.id), says = (n: number, state: "working" | "done") => ({ says: macSays(l, job.id, n, clock, { state, steps: [], question: null, end: "" }), state });
    expect(await patch(job.id, { ask: [] })).toBe(0);
    expect(await patch(job.id, { ask: [{ ...row.ask[0], at: 5 }, row.ask[0]] })).toBe(0);
    expect(await patch(job.id, { ask: [row.ask[0], ...Array(200).fill(row.ask[0])] })).toBe(0);
    expect(await patch(job.id, { ask: withStop(l, row, clock) })).toBe(1);
    expect(await patch(job.id, { ask: withAnswer(l, row, "q", "Yes", clock) })).toBe(0); // (another write came between: read it again)
    expect(await patch(job.id, says(3, "working"))).toBe(1);
    expect(await patch(job.id, says(2, "working"))).toBe(0);
    expect(await patch(job.id, { says: null })).toBe(0);
    expect(await patch(job.id, { state: "waiting" })).toBe(0);
    expect(await patch(job.id, says(4, "done"))).toBe(1);
    expect(await patch(job.id, says(5, "working"))).toBe(0);
    expect(await patch(job.id, says(6, "done"))).toBe(0); // (its last word was said)
    // a number no Mac would ever get to is refused
    const k = (await send(l)).job;
    expect(await patch(k.id, { says: { v: 1, k: "says", n: 9007199254740991, at: 1, body: {}, sig: "" }, state: "working" })).toBe(-1);
    // Stop that no longer fits in the list: the phone ends it on the account, the Mac sees it, and signs its last word, once
    expect(await patch(k.id, { state: "stopped" })).toBe(1);
    expect((await look(l))!.jobs.map((j) => [j.id, j.state])).toEqual([[k.id, "stopped"]]);
    expect(await patch(k.id, { ask: withStop(l, await get(k.id), clock) })).toBe(0);
    expect(await patch(k.id, { says: macSays(l, k.id, 0, clock, { state: "stopped", steps: [], question: null, end: "Okay, I stopped." }), state: "stopped" })).toBe(1);
    expect((await look(l))!.jobs).toEqual([]);
    for (const body of [{ chat_id: "c2" }, { link_id: randomUUID() }, { rev: 1 }, { expires_at: "2099-01-01" }]) expect((await as("a")(`mac_jobs?id=eq.${job.id}`, { method: "PATCH", body })).status).toBe(403);
    expect((await as("a")(`mac_links?link_id=eq.${l.linkId}`, { method: "PATCH", body: { linked_at: "2099-01-01" } })).status).toBe(403);
    // times are the server's
    await as("a")(`mac_links?link_id=eq.${l.linkId}`, { method: "PATCH", body: { seen_at: "2099-01-01" } });
    expect(await pg.sql("select seen_at <= now() from public.mac_links")).toBe("t");
  });

  it("not too many, not too big, and old ones go", async () => {
    const l = await link();
    for (let i = 0; i < 6; i++) expect((await send(l)).status).toBe(200);
    expect((await send(l)).status).toBe(413);
    await pg.sql("alter table public.mac_jobs disable trigger mac_jobs_write; update public.mac_jobs set expires_at = now() - interval '1 minute', created_at = now() - interval '31 days'; alter table public.mac_jobs enable trigger mac_jobs_write");
    expect((await send(l)).status).toBe(200);
    expect(await pg.sql("select count(*) from public.mac_jobs")).toBe("1");
    const j = newJob(l, randomUUID(), { chatId: "c1", text: "x" }, Date.now()), post = (o: object) => as("a")("mac_jobs", { method: "POST", body: [{ user_id: id("a"), ...j, ...o }] });
    const noise = randomBytes(300_000).toString("base64");
    for (const bad of [{ ask: [{ ...j.ask[0], body: { text: noise } }] }, { ask: [j.ask[0], j.ask[0]] }, { ask: [{ k: "stop" }] }, { ask: {} }, { chat_id: "../x" }, { link_id: randomUUID() }]) expect((await post(bad)).status, Object.keys(bad)[0]).toBe(400);
    expect((await post({ expires_at: "2099-01-01T00:00:00Z" })).status).toBe(200);
    expect(await pg.sql(`select expires_at < now() + interval '13 hours' from public.mac_jobs where id = '${j.id}'`)).toBe("t");
    expect(await patch(j.id, { says: { n: 1, x: noise }, state: "working" })).toBe(-1);
  });

  it("another student sees and changes nothing, a guest and a stranger get nothing at all", async () => {
    const l = await link(), { job } = await send(l);
    expect(await look(l, true, "b")).toBeNull();
    expect(await get(job.id, "b")).toBeUndefined();
    expect(await patch(job.id, { state: "stopped" }, "b")).toBe(0);
    expect(await claim(l, "b")).toBe(0);
    for (const t of ["mac_links", "mac_jobs"]) {
      expect(await pg.asUser("b", `select count(*) from public.${t}`)).toBe("0");
      await expect(pg.asUser("b", `select count(*) from public.${t}`, "anon")).rejects.toThrow(/permission denied/);
      await expect(pg.asUser("a", `delete from public.${t}`)).rejects.toThrow(/permission denied/);
      await expect(pg.asUser("a", `truncate public.${t}`)).rejects.toThrow(/permission denied/);
    }
    expect((await as("b")("mac_links", { method: "POST", body: [{ user_id: id("a"), link_id: randomUUID(), mac_name: "x" }] })).status).toBe(403);
    expect((await as("b")("mac_jobs", { method: "POST", body: [{ user_id: id("a"), ...newJob(l, randomUUID(), { chatId: "c1", text: "x" }, Date.now()) }] })).status).toBe(403);
    // the same link id under another student is another link
    expect((await show(l, "b")).status).toBe(200);
    expect((await look(l))!.jobs).toHaveLength(1);
    expect((await look(l, true, "b"))!.jobs).toEqual([]);
    await pg.guest("c");
    expect((await show(L(), "c")).status).toBe(403);
    await expect(pg.asUser("c", `select public.mac_look('${l.linkId}', true)`, "anon")).rejects.toThrow(/permission denied/);
  });

  it("an account that is deleted takes all of it along; the undo note really undoes it, and it can be put back", async () => {
    const p2 = await startSync();
    try {
      const l = L(), r = restOn(p2, () => "b");
      await r("mac_links", { method: "POST", body: [{ user_id: id("b"), link_id: l.linkId, mac_name: "x" }] });
      await r(`mac_links?link_id=eq.${l.linkId}`, { method: "PATCH", body: { phone_name: "p", claim: signLink(l, "p", 1) } });
      await r("mac_jobs", { method: "POST", body: [{ user_id: id("b"), ...newJob(l, randomUUID(), { chatId: "c1", text: "x" }, Date.now()) }] });
      await r("sync_items", { method: "POST", body: [{ user_id: id("b"), kind: "library", item_id: "l", updated: 1, data: {} }] });
      await p2.sql(`insert into public.usage (user_id, day, kind, amount) values ('${id("b")}', current_date, 'claude', 1)`);
      expect(await p2.sql("select count(*) from public.mac_jobs")).toBe("1");
      await p2.sql(`delete from auth.users where id = '${id("b")}'`);
      expect(await p2.sql(`select (select count(*) from public.mac_jobs) + (select count(*) from public.mac_links) + (select count(*) from public.sync_items) + (select count(*) from public.usage) + (select count(*) from public.profiles where id = '${id("b")}')`)).toBe("0");
      const text = fs.readFileSync(PHONE, "utf8"), note = text.split("-- To undo")[1].split("\n\n")[0].split("\n").slice(1).map((x) => x.replace(/^--\s*/, "")).filter((x) => /;$/.test(x)).join("\n");
      const old = fs.readFileSync(MIGRATION, "utf8"), fn = (n: string) => new RegExp(`create function public\\.${n}[^]*?\\n(?:end )?\\$\\$;`).exec(old)![0].replace("create function", "create or replace function");
      await p2.sql(`${note}\n${fn("sync_most")}\n${fn("sync_items_write")}`);
      expect(await p2.sql("select count(*) from information_schema.tables where table_name like 'mac_%'")).toBe("0");
      await p2.sql(text);
    } finally {
      p2.stop();
    }
  }, 90_000);
});
