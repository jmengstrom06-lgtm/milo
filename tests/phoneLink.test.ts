// The Mac's side of the phone link, over the real tables: the code, one job at a time, only what the phone signed, and honest words.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { jobView, macOn, newJob, withAnswer, withStop, type JobRow, type JobView, type LinkRow, type StartBody } from "../src/main/phoneJobs";
import { CUT, makePhoneLink, WHY, type PhoneKept } from "../src/main/phoneLink";
import { newCode, readCode, signLink, type Link } from "../src/main/phoneSeal";
import { pgBin } from "./helpers/roomsPg";
import { id, restOn, startSync, type Pg } from "./helpers/syncPg";

describe.runIf(!!pgBin())("the Mac and the student's iPhone", () => {
  let pg: Pg;
  beforeAll(async () => void (pg = await startSync()), 90_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.sql("delete from public.mac_links; update auth.users set is_anonymous = false"));

  function mac(n = "a", disk: { v: string | null } = { v: null }) {
    const m = { online: true, guest: false, who: n as string | null, full: false, here: true, cant: "", ahead: 0, asked: [] as string[], did: [] as string[], opens: true as true | string, started: [] as { id: string; body: StartBody }[] };
    const make = () => makePhoneLink({
      who: () => (m.who ? { id: id(m.who), guest: m.guest } : null), now: () => Date.now() + m.ahead,
      rest: async (p, i) => (m.asked.push(`${i?.method ?? "GET"} ${p}`), m.online ? restOn(pg, () => m.who)(p, i) : { status: 0, data: null }),
      load: () => (disk.v ? (JSON.parse(disk.v) as PhoneKept) : null), save: (k) => !m.full && ((disk.v = JSON.stringify(k)), true),
      random: () => new Uint8Array(randomBytes(32)), macName: () => "Jake's Mac", here: () => m.here, cant: () => m.cant, changed: () => {},
      home: { start: async (jid, body) => (m.started.push({ id: jid, body }), m.did.push(`start ${body.text}`), m.opens), answer: (_j, to, t) => void m.did.push(`answer ${to} ${t}`), stop: () => void m.did.push("stop") },
    });
    return Object.assign(m, { disk, link: make(), again: () => void (m.link = make()) });
  }
  type Mac = ReturnType<typeof mac>;
  const as = (n = "a") => restOn(pg, () => n);
  const settle = () => new Promise((r) => setTimeout(r, 400));
  /** The phone, as the app does it with the shared files. */
  async function phone(m: Mac, n = "a") {
    await m.link.connect();
    const said = m.link.said().code!, read = readCode(said.letters.toLowerCase());
    if (!read.ok) throw new Error("code");
    const l: Link = { secret: read.secret, linkId: read.linkId };
    const claimed = ((await as(n)(`mac_links?link_id=eq.${l.linkId}&select=link_id`, { method: "PATCH", body: { phone_name: "Jake's iPhone", claim: signLink(l, "Jake's iPhone", Date.now()) }, prefer: "return=representation" })).data as unknown[] | null)?.length;
    expect(claimed).toBe(1);
    await m.link.tick();
    const p = {
      l, heard: new Map<string, JobView>(),
      send: async (text: string, over: Partial<JobRow> = {}) => { const j = newJob(l, randomUUID(), { chatId: "c1", text }, Date.now()); const r = await as(n)("mac_jobs", { method: "POST", body: [{ user_id: id(n), ...j, ...over }] }); expect(r.status).toBe(200); return j.id; },
      row: async (j: string) => ((await as(n)(`mac_jobs?select=id,link_id,chat_id,expires_at,ask,says,state,rev&id=eq.${j}`)).data as JobRow[])[0],
      linkRow: async () => JSON.parse(await pg.sql(`select row_to_json(l) from public.mac_links l where link_id = '${l.linkId}'`)) as LinkRow,
      see: async (j: string) => { const v = jobView(l, await p.row(j), await p.linkRow(), Date.now(), p.heard.get(j)); p.heard.set(j, v); return v; },
      add: async (j: string, f: (r: JobRow) => unknown) => as(n)(`mac_jobs?id=eq.${j}&select=rev`, { method: "PATCH", body: { ask: f(await p.row(j)) }, prefer: "return=representation" }),
      answer: (j: string, to: string, t: string) => p.add(j, (r) => withAnswer(l, r, to, t, Date.now())),
      stop: (j: string) => p.add(j, (r) => withStop(l, r, Date.now())),
    };
    return p;
  }

  it("the whole way: the code, the words in the right chat, his question, their answer, the end", async () => {
    const m = mac(), p = await phone(m);
    expect(m.link.said()).toMatchObject({ linked: { name: "Jake's iPhone" }, code: null, job: null });
    expect(macOn(await p.linkRow(), Date.now())).toBe(true);
    const j = await p.send("Do my stats homework 4");
    expect(await m.link.tick()).toBe(5000);
    expect(m.started).toEqual([{ id: j, body: expect.objectContaining({ chatId: "c1", text: "Do my stats homework 4" }) }]);
    expect(await p.see(j)).toMatchObject({ state: "got" });
    m.link.hear(j, { state: "asks", steps: [{ text: "Opened homework 4", state: "done" }], question: { id: "q1", text: "Is it practice?", choices: ["It's practice"] }, end: "" });
    await new Promise((r) => setTimeout(r, 1700));
    expect(await p.see(j)).toMatchObject({ state: "asks", question: { id: "q1" }, steps: [{ text: "Opened homework 4", state: "done" }] });
    await p.answer(j, "q0", "to nothing"), await p.answer(j, "q1", "It's practice");
    await m.link.tick(), await m.link.tick();
    expect(m.did).toEqual(["start Do my stats homework 4", "answer q1 It's practice"]); // (once, and only to the question that is open)
    m.link.hear(j, { state: "done", steps: [], question: null, end: "All 10 are filled in. You turn it in." });
    await settle();
    expect(await p.see(j)).toMatchObject({ state: "done", end: "All 10 are filled in. You turn it in.", over: true });
    expect(m.link.said().job).toBeNull();
    // the secret is nowhere on the account
    expect(await pg.sql("select count(*) from public.mac_links l full join public.mac_jobs j on true where coalesce(l::text, '') || coalesce(j::text, '') like '%" + p.l.secret + "%'")).toBe("0");
  }, 30_000);

  it("ended on the account after Aevos was closed in the middle of it: never said to have been stopped before it started", async () => {
    const m = mac(), p = await phone(m), j = await p.send("Read chapter 3");
    await m.link.tick();
    expect(m.started).toHaveLength(1);
    m.again(); // (closed, and opened again)
    await as()(`mac_jobs?id=eq.${j}&select=rev`, { method: "PATCH", body: { state: "stopped" }, prefer: "return=representation" });
    await m.link.tick();
    expect(await p.see(j)).toMatchObject({ state: "stopped", end: CUT });
    const k = await p.send("Read chapter 4");
    await as()(`mac_jobs?id=eq.${k}&select=rev`, { method: "PATCH", body: { state: "stopped" }, prefer: "return=representation" });
    await m.link.tick();
    expect((await p.see(k)).end).toBe("Stopped before I started.");
  });

  it("one at a time; Stop is Stop, also before it started", async () => {
    const m = mac(), p = await phone(m), one = await p.send("first"), two = await p.send("second"), three = await p.send("third");
    await p.stop(three);
    await m.link.tick();
    expect(m.did).toEqual(["start first"]);
    expect([(await p.see(two)).state, (await p.see(three)).state]).toEqual(["waiting", "stopped"]);
    await p.stop(one);
    await m.link.tick();
    expect(m.did).toEqual(["start first", "stop"]);
    m.link.hear(one, { state: "stopped", steps: [], question: null, end: "Okay, I stopped." });
    await settle(), await m.link.tick();
    expect(m.did).toEqual(["start first", "stop", "start second"]);
    expect(await p.see(one)).toMatchObject({ state: "stopped", end: "Okay, I stopped." });
  });

  it("what the phone didn't sign is never done: a made up job, a changed one, another student's, an answer or stop put in on the way", async () => {
    const m = mac(), p = await phone(m), fake = newCode(new Uint8Array(randomBytes(32)));
    const bad = await p.send("x", { ask: newJob({ secret: fake.secret, linkId: p.l.linkId }, randomUUID(), { chatId: "c1", text: "delete my essay" }, Date.now()).ask });
    const good = newJob(p.l, randomUUID(), { chatId: "c1", text: "do hw" }, Date.now()), moved = randomUUID();
    await as()("mac_jobs", { method: "POST", body: [{ user_id: id("a"), ...good, id: moved }] });
    await m.link.tick();
    expect(m.did).toEqual([]);
    expect([(await p.see(bad)).state, (await p.see(moved)).state]).toEqual(["refused", "refused"]);
    const j = await p.send("do hw");
    await m.link.tick();
    m.link.hear(j, { state: "asks", steps: [], question: { id: "q1", text: "?", choices: [] }, end: "" });
    await p.add(j, (r) => [...r.ask, { v: 1, k: "answer", n: 1, at: 1, body: { to: "q1", text: "yes" }, sig: "00" }, { v: 1, k: "stop", n: 2, at: 1, body: {}, sig: "" }]);
    await m.link.tick();
    expect(m.did).toEqual(["start do hw"]);
  });

  it("closed in the middle, or before it could say so: never done twice, and it says so", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw");
    await m.link.tick();
    m.again(); // (Aevos was closed and opened)
    expect(m.link.said().linked?.name).toBe("Jake's iPhone");
    await m.link.tick();
    expect(m.did).toEqual(["start do hw"]);
    expect(await p.see(j)).toMatchObject({ state: "failed", end: CUT });
  });

  it("paused or locked: it says so and starts when it can; too late: never", async () => {
    const m = mac(), p = await phone(m);
    m.cant = "Milo is paused on your Mac.", m.here = false;
    const j = await p.send("do hw");
    await m.link.tick(), await m.link.tick();
    expect(await p.see(j)).toMatchObject({ state: "got", end: "Milo is paused on your Mac.", n: 0 }); // (told once)
    m.cant = "";
    await m.link.tick();
    expect(m.did).toEqual(["start do hw"]);
    const m2 = mac("b"), p2 = await phone(m2, "b"), late = await p2.send("do hw");
    m2.ahead = 13 * 3600e3;
    await m2.link.tick();
    expect(m2.did).toEqual([]);
    expect((await p2.row(late)).state).toBe("late");
  });

  it("the disk is full, or Aevos can't open: not started, and it says why", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw");
    m.full = true;
    await m.link.tick();
    expect(m.did).toEqual([]);
    expect(await p.see(j)).toMatchObject({ state: "failed", end: expect.stringContaining("couldn't write this down") });
    m.full = false, m.opens = "I couldn't open Aevos on your Mac.";
    const k = await p.send("do hw 2");
    await m.link.tick();
    expect(await p.see(k)).toMatchObject({ state: "failed", end: "I couldn't open Aevos on your Mac." });
  });

  it("turned off on either side: at once, both ways, and what was going stops", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw");
    await m.link.tick();
    await as()(`mac_links?link_id=eq.${p.l.linkId}`, { method: "PATCH", body: { ended_at: new Date().toISOString() } });
    await m.link.tick();
    expect([m.did, m.link.said().linked]).toEqual([["start do hw", "stop"], null]);
    expect(m.disk.v).not.toContain(p.l.secret);
    expect((await p.row(j)).state).toBe("stopped");
    expect(await m.link.tick()).toBeNull(); // (nothing to look for: it doesn't ask any more)
    // from the Mac, without internet: off here at once, and the account hears it later
    const q = await phone(m);
    m.online = false;
    await m.link.off();
    expect([m.link.said().linked, m.disk.v!.includes(q.l.secret)]).toEqual([null, false]);
    m.online = true;
    m.again();
    await m.link.tick();
    expect((await q.linkRow()).ended_at).not.toBeNull();
  });

  it("the code: another one replaces it, it runs out, a wrong answer to it connects nothing, and the phone before stays until a new one is really there", async () => {
    const m = mac(), p = await phone(m);
    await m.link.connect();
    const c1 = m.link.said().code!;
    expect(m.link.said().linked).not.toBeNull();
    // someone signed in as this student says "it's me" without knowing the secret
    const r = readCode(c1.qr);
    if (!r.ok) throw new Error();
    await as()(`mac_links?link_id=eq.${r.linkId}`, { method: "PATCH", body: { phone_name: "Evil", claim: { v: 1, k: "link", n: 0, at: 1, body: { name: "Evil" }, sig: "00" } } });
    await m.link.tick();
    expect(m.link.said()).toMatchObject({ code: null, why: WHY.wrong });
    await m.link.connect();
    m.ahead = 6 * 60e3;
    await m.link.tick();
    expect(m.link.said()).toMatchObject({ code: null, why: WHY.old });
    m.ahead = 0;
    await m.link.connect(), await m.link.cancel();
    expect(await pg.sql("select count(*) from public.mac_links where ended_at is null and linked_at is null")).toBe("0");
    // all that time, the real phone stayed connected and its work is done
    expect((await p.linkRow()).ended_at).toBeNull();
    expect(m.link.said().linked?.name).toBe("Jake's iPhone");
    await p.send("still here"), await m.link.tick();
    expect(m.did).toEqual(["start still here"]);
    // a phone that knows the secret: then the one before is over
    const q = await phone(m);
    expect([(await p.linkRow()).ended_at === null, (await q.linkRow()).ended_at]).toEqual([false, null]);
  });

  it("a list so full of junk that Stop doesn't fit: ended on the account, the work stops here, and the Mac says so, signed", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw");
    await m.link.tick();
    await p.add(j, (r) => [...r.ask, ...Array(199).fill({ k: "junk" })]);
    expect((await p.stop(j)).data).toEqual([]);
    await as()(`mac_jobs?id=eq.${j}`, { method: "PATCH", body: { state: "stopped" } });
    await m.link.tick();
    expect([m.did, m.link.said().job]).toEqual([["start do hw", "stop"], null]);
    expect(await p.see(j)).toMatchObject({ state: "stopped", over: true });
    // ended before the Mac ever saw it: never started, and said
    const k = await p.send("do hw 2");
    await as()(`mac_jobs?id=eq.${k}`, { method: "PATCH", body: { state: "stopped" } });
    await m.link.tick(), await m.link.tick();
    expect(m.did).toHaveLength(2);
    expect((await p.see(k)).state).toBe("stopped");
  });

  it("the sign-in runs out or changes in the middle: the work stops at once, since nobody would hear Stop any more", async () => {
    for (const change of [(m: Mac) => (m.who = null), (m: Mac) => (m.who = "b"), (m: Mac) => (m.guest = true)]) {
      const m = mac(), p = await phone(m);
      await p.send("do hw");
      await m.link.tick();
      change(m);
      await m.link.tick();
      expect([m.did, m.link.said().job]).toEqual([["start do hw", "stop"], null]);
      await pg.sql("delete from public.mac_links");
    }
  });

  it("words that aren't the Mac's in its place: he doesn't work where nobody could hear him, before he starts or in the middle", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw"), junk = (id: string, n: unknown) => as()(`mac_jobs?id=eq.${id}&select=rev`, { method: "PATCH", body: { says: { v: 1, k: "says", n, at: 1, body: { state: "done", end: "x" }, sig: "00" }, state: "working" }, prefer: "return=representation" });
    for (const n of [9007199254740991, 1e300, "x", -4, 1.5]) expect((await junk(j, n)).status, String(n)).toBe(400);
    expect((await junk(j, 41)).status).toBe(200);
    await m.link.tick();
    expect(m.did).toEqual([]);
    expect((await p.row(j)).state).toBe("refused");
    const k = await p.send("do hw 2");
    await m.link.tick();
    await junk(k, 900);
    m.link.hear(k, { state: "working", steps: [], question: null, end: "" });
    await new Promise((r) => setTimeout(r, 2000)), await m.link.tick();
    expect([m.did, m.link.said().job]).toEqual([["start do hw 2", "stop"], null]);
  });

  it("no email, signed out, someone else signed in, no internet: nothing is asked or shown that isn't theirs", async () => {
    const m = mac(), p = await phone(m);
    m.guest = true;
    await m.link.connect();
    expect(m.link.said().why).toBe(WHY.guest);
    m.guest = false, m.online = false;
    await m.link.connect();
    expect(m.link.said().why).toBe(WHY.net);
    m.online = true, m.who = "b";
    const n = m.asked.length;
    expect(m.link.said().linked).toBeNull();
    expect(await m.link.tick()).toBeNull();
    m.who = null;
    expect(await m.link.tick()).toBeNull();
    expect(m.asked.length).toBe(n);
    expect(p.l.secret).toHaveLength(64);
  });

  it("no internet for a while in the middle: the newest word gets there when it is back", async () => {
    const m = mac(), p = await phone(m), j = await p.send("do hw");
    await m.link.tick();
    m.online = false;
    m.link.hear(j, { state: "working", steps: [{ text: "a", state: "doing" }], question: null, end: "" });
    await new Promise((r) => setTimeout(r, 1700));
    m.link.hear(j, { state: "done", steps: [{ text: "a", state: "done" }], question: null, end: "Done." });
    await settle();
    expect(m.link.said().job).not.toBeNull();
    m.online = true;
    await m.link.tick();
    expect(await p.see(j)).toMatchObject({ state: "done", end: "Done." });
    expect(m.link.said().job).toBeNull();
  });
});
