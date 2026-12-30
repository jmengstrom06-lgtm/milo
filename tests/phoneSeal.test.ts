// The seal between the phone and the Mac, and the rules of one job (docs/phone.md, section 4).
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonical, fromHex, hmac, linkedName, newCode, readCode, sha256, sign, signLink, toHex, utf8, verify } from "../src/main/phoneSeal";
import { emptyLog, JOB, jobLine, jobView, logged, macOn, macSays, mayStart, newJob, orders, withAnswer, withStop, type JobRow, type LinkRow } from "../src/main/phoneJobs";

const NOW = 1798600000000, rnd = () => new Uint8Array(randomBytes(32));

describe("the seal", () => {
  it("is the real SHA-256 and HMAC, at every length around a block", () => {
    expect(toHex(sha256(utf8("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    for (let n = 0; n < 200; n++) {
      const m = new Uint8Array(randomBytes(n)), k = new Uint8Array(randomBytes((n * 7) % 100));
      expect(toHex(sha256(m))).toBe(createHash("sha256").update(m).digest("hex"));
      expect(toHex(hmac(k, m))).toBe(createHmac("sha256", k).update(m).digest("hex"));
    }
    for (const s of ["", "é", "日本", "👩‍🎓 stats", "a\u2028b"]) expect(toHex(utf8(s))).toBe(Buffer.from(s, "utf8").toString("hex"));
  });
  it("signs what docs/phone.md says, whatever order the account keeps the keys in, and holds when anything is changed", () => {
    const l = newCode(rnd()), f = { secret: l.secret, linkId: l.linkId, jobId: randomUUID() };
    const e = sign("aevos-phone", f, { k: "start", n: 0, at: NOW, body: { text: "Do \"hw 4\" 👍\n", chatId: "c1", classId: null, files: ["b", "a"], until: 5, no: undefined } });
    expect(e.sig).toBe(createHmac("sha256", Buffer.from(l.secret, "hex")).update(JSON.stringify(["aevos-phone", 1, f.linkId, f.jobId, "start", 0, NOW, { chatId: "c1", classId: null, files: ["b", "a"], text: "Do \"hw 4\" 👍\n", until: 5 }]), "utf8").digest("hex"));
    const again = JSON.parse(JSON.stringify({ ...e, body: Object.fromEntries(Object.entries(e.body).reverse()) }));
    expect(verify("aevos-phone", f, again)).toBe(true);
    for (const bad of [{ ...e, n: 1 }, { ...e, at: NOW + 1 }, { ...e, k: "stop" }, { ...e, body: { ...e.body, text: "Drop all" } }, { ...e, sig: e.sig.replace(/^./, (c) => (c === "0" ? "1" : "0")) }, { ...e, sig: "" }, { ...e, v: 2 }, null, "x", {}, { ...e, body: [1] }]) expect(verify("aevos-phone", f, bad)).toBe(false);
    expect(verify("aevos-mac", f, e)).toBe(false); // (the phone's words are never the Mac's)
    expect(verify("aevos-phone", { ...f, jobId: randomUUID() }, e)).toBe(false);
    expect(verify("aevos-phone", { ...f, linkId: randomUUID() }, e)).toBe(false);
    expect(verify("aevos-phone", { ...f, secret: newCode(rnd()).secret }, e)).toBe(false);
    expect(verify("aevos-phone", { ...f, secret: "" }, e)).toBe(false);
    expect(() => sign("aevos-phone", { ...f, secret: "" }, e)).toThrow();
    expect(canonical("aevos-phone", "l", "j", "k", 0, 1, { b: 1, a: { d: 1, c: 2 } })).toBe('["aevos-phone",1,"l","j","k",0,1,{"a":{"c":2,"d":1},"b":1}]');
    // what the database would refuse or change is taken out before it is signed
    const odd = sign("aevos-phone", f, { k: "answer", n: 1, at: NOW, body: { text: "a\0b\ud83d c" } });
    expect(odd.body.text).toBe("ab c");
    expect(verify("aevos-phone", f, JSON.parse(JSON.stringify(odd)))).toBe(true);
  });
});

describe("the code on the Mac's screen", () => {
  it("is read back from the camera, and from however it is typed", () => {
    for (let i = 0; i < 200; i++) {
      const c = newCode(rnd());
      expect(c.letters).toMatch(/^([0-9A-HJKMNP-TV-Z]{4} ){13}[0-9A-HJKMNP-TV-Z]{4}$/);
      const want = { ok: true, secret: c.secret, linkId: c.linkId };
      expect(c.linkId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      for (const typed of [c.qr, c.letters, c.letters.toLowerCase(), c.letters.replace(/ /g, "-"), ` ${c.letters.replace(/ /g, "")}\n`, c.letters.replace(/0/g, "o").replace(/1/g, "l"), c.letters.replace(/0/g, "O").replace(/1/g, "I")]) expect(readCode(typed)).toEqual(want);
    }
  });
  it("a wrong letter or two swapped is caught, and says what is wrong", () => {
    let missed = 0;
    for (let i = 0; i < 300; i++) {
      const s = newCode(rnd()).letters.replace(/ /g, ""), at = i % 55, swapped = s.slice(0, at) + s[at + 1] + s[at] + s.slice(at + 2), other = s.slice(0, at) + (s[at] === "7" ? "8" : "7") + s.slice(at + 1);
      if (readCode(other).ok) missed++;
      if (swapped !== s && readCode(swapped).ok) missed++;
    }
    expect(missed).toBe(0);
    const s = newCode(rnd()).letters;
    expect(readCode(s.slice(0, -1))).toEqual({ ok: false, why: "short" });
    expect(readCode(s + "7")).toEqual({ ok: false, why: "long" });
    expect(readCode("https://example.com/menu?table=4")).toMatchObject({ ok: false, why: "not_ours" });
    expect(readCode(s.slice(0, -1) + "U").ok).toBe(false);
  });
  it("the phone's name counts only when the phone signed it", () => {
    const l = newCode(rnd()), e = signLink(l, "Jake's iPhone", NOW);
    expect(linkedName(l, JSON.parse(JSON.stringify(e)))).toBe("Jake's iPhone");
    expect(linkedName(l, { ...e, body: { name: "Someone" } })).toBeNull();
    expect(linkedName(newCode(rnd()), e)).toBeNull();
    expect(linkedName(l, sign("aevos-phone", { ...l, jobId: l.linkId }, { k: "start", n: 0, at: NOW, body: { name: "x" } }))).toBeNull();
  });
});

describe("one job", () => {
  const l = newCode(rnd()), link: LinkRow = { link_id: l.linkId, mac_name: "Mac", phone_name: "iPhone", created_at: new Date(NOW).toISOString(), linked_at: new Date(NOW).toISOString(), seen_at: new Date(NOW).toISOString(), ended_at: null };
  const row = (over: Partial<JobRow> = {}, text = "Do my stats homework 4"): JobRow => ({ ...newJob(l, randomUUID(), { chatId: "c1", text, classId: "k1", files: [randomUUID()] }, NOW), says: null, state: "waiting", ...over });
  const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

  it("starts once, from the student's own signed words, in the chat it names", () => {
    const r = wire(row());
    expect(mayStart(l, r, emptyLog(), NOW + 1000, false)).toMatchObject({ do: "start", body: { chatId: "c1", text: "Do my stats homework 4", classId: "k1" } });
    expect(mayStart(l, r, emptyLog(), NOW, true)).toEqual({ do: "wait" });
    expect(mayStart(l, r, logged(emptyLog(), r.id, NOW), NOW, false)).toEqual({ do: "no", why: "again" });
    expect(mayStart(l, r, logged(emptyLog(), r.id, NOW), NOW + 59 * 86400e3, false)).toMatchObject({ why: "again" });
    expect(mayStart(l, r, emptyLog(), NOW + JOB.most + 1, false)).toEqual({ do: "no", why: "late" });
  });
  it("refuses everything that isn't exactly that", () => {
    const r = row(), start = r.ask[0], f = { ...l, jobId: r.id }, no = (x: Partial<JobRow>, link = l) => expect(mayStart(link, wire({ ...r, ...x }), emptyLog(), NOW, false)).toEqual({ do: "no", why: "bad" });
    no({ ask: [{ ...start, body: { ...start.body, text: "Delete my essay" } }] });
    no({ ask: [] }), no({ ask: null as never }), no({ ask: [null as never] });
    no({ id: randomUUID() }); // (a good order put under another job)
    no({ chat_id: "c2" });
    no({}, newCode(rnd()));
    no({ link_id: randomUUID() });
    no({ ask: [sign("aevos-mac", f, start)] });
    no({ ask: [sign("aevos-phone", f, { ...start, n: 1 })] });
    no({ ask: [sign("aevos-phone", f, { ...start, body: { ...start.body, until: NOW + 13 * 3600e3 } })] });
    no({ ask: [sign("aevos-phone", f, { ...start, at: NOW + 3600e3, body: { ...start.body, until: NOW + 3600e3 } })] });
    no({ ask: [sign("aevos-phone", f, { ...start, body: { ...start.body, until: undefined } })] });
    expect(() => newJob(l, randomUUID(), { chatId: "c1", text: "  " }, NOW)).toThrow();
    expect(() => newJob(l, randomUUID(), { chatId: "../x", text: "hi" }, NOW)).toThrow();
  });
  it("twenty a day, and then no more until tomorrow", () => {
    let g = emptyLog();
    for (let i = 0; i < 20; i++) { expect(mayStart(l, row(), g, NOW + i, false).do).toBe("start"); g = logged(g, randomUUID(), NOW + i); }
    expect(mayStart(l, row(), g, NOW + 100, false)).toEqual({ do: "no", why: "many" });
    expect(mayStart(l, { ...row(), ...newJob(l, randomUUID(), { chatId: "c1", text: "x" }, NOW + 86400e3) }, g, NOW + 86400e3 + 50, false).do).toBe("start");
    expect(Object.keys(logged(g, "z", NOW + 61 * 86400e3).ids)).toEqual(["z"]);
  });
  it("answers and Stop: in order, each once; one that isn't signed is as good as not there, and never holds up a Stop", () => {
    const r = row();
    r.ask = withAnswer(l, r, "q1", "Yes", NOW + 1);
    r.ask = [...r.ask, { ...r.ask[1], n: 2, body: { to: "q2", text: "Yes" } }]; // (made up on the way)
    r.ask = withStop(l, r, NOW + 2);
    expect(orders(l, wire(r), 0)).toEqual([{ k: "answer", n: 1, to: "q1", text: "Yes" }, { k: "stop", n: 3 }]);
    expect(orders(l, r, 1)).toEqual([{ k: "stop", n: 3 }]);
    expect(orders(l, r, 3)).toEqual([]);
    expect(orders(l, { ...r, ask: [r.ask[0], r.ask[1], r.ask[1]] }, 0)).toHaveLength(1); // (the same one twice)
    expect(orders(newCode(rnd()), r, 0)).toEqual([]);
    expect(mayStart(l, r, emptyLog(), NOW + 5, false)).toEqual({ do: "no", why: "stopped" });
  });
  it("the phone shows only what the Mac signed, never an older word, and never says working when it isn't known", () => {
    const r = row(), says = (n: number, state: "working" | "asks" | "done", more = {}) => macSays(l, r.id, n, NOW + n, { state, steps: [{ text: "Reading problem 1", state: "doing" }], question: null, end: "", ...more });
    expect(jobView(l, { ...r, state: "done" }, link, NOW)).toMatchObject({ state: "waiting", over: false }); // (the column alone is not believed)
    expect(jobLine(jobView(l, r, link, NOW), true)).toBe("Waiting for your Mac to pick it up.");
    const w = jobView(l, wire({ ...r, says: says(1, "working") }), link, NOW);
    expect(w).toMatchObject({ state: "working", n: 1, steps: [{ text: "Reading problem 1", state: "doing" }], lost: false });
    expect(jobView(l, { ...r, says: { ...says(2, "done"), body: { ...says(2, "done").body, end: "Turned it in!" } } }, link, NOW, w)).toMatchObject({ state: "working", odd: true, n: 1 });
    expect(jobView(l, { ...r, says: says(0, "working") }, link, NOW, w).n).toBe(1);
    expect(jobView(l, { ...r, says: sign("aevos-phone", { ...l, jobId: r.id }, says(3, "done")) }, link, NOW)).toMatchObject({ state: "waiting", odd: true });
    expect(jobView(l, { ...r, says: macSays(l, randomUUID(), 1, NOW, { state: "done", steps: [], question: null, end: "x" }) }, link, NOW)).toMatchObject({ state: "waiting", odd: true });
    const asks = { ...r, says: says(3, "asks", { question: { id: "q1", text: "Is this a quiz?", choices: ["Yes", "No"] } }) };
    expect(jobView(l, asks, link, NOW)).toMatchObject({ state: "asks", question: { id: "q1", choices: ["Yes", "No"] }, answered: false });
    expect(jobView(l, { ...asks, ask: withAnswer(l, asks, "q1", "No", NOW) }, link, NOW).answered).toBe(true);
    expect(jobView(l, { ...asks, ask: withStop(l, asks, NOW) }, link, NOW).stopping).toBe(true);
    const later = jobView(l, { ...r, says: says(1, "working") }, link, NOW + 200e3);
    expect(later.lost).toBe(true);
    expect(jobLine(later, false)).toContain("lost touch");
    expect(jobView(l, r, link, NOW + JOB.most + 1).state).toBe("late");
    expect(jobView(l, r, { ...link, ended_at: link.created_at }, NOW).state).toBe("late");
    expect([macOn(link, NOW + 149e3), macOn(link, NOW + 151e3), macOn({ ...link, linked_at: null }, NOW), macOn({ ...link, ended_at: link.created_at }, NOW), macOn(null, NOW)]).toEqual([true, false, false, false, false]);
  });
  it("a phone's or a Mac's fractions of a millisecond never break a signature", () => {
    const r = { ...newJob(l, randomUUID(), { chatId: "c1", text: "x" }, NOW + 0.5), says: null, state: "waiting" } as JobRow;
    expect(mayStart(l, r, emptyLog(), NOW + 2, false).do).toBe("start");
    expect(fromHex("00ff")).toEqual(Uint8Array.from([0, 255]));
  });
});
