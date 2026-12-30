// The phone's engine (mobile/src/core), two of them and the student's Mac on one account, against the stand-in server.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { macApp, newWorld, phone, signIn, until, type Mac, type Phone } from "../mobile/test/phone";
// @ts-ignore (plain JavaScript, so it runs with nothing installed)
import { serve } from "../mobile/test/serve.mjs";

let S: any, phones: Phone[] = [], macs: Mac[] = [];
beforeEach(async () => void (S = await serve()));
afterEach(async () => { for (const p of phones) p.kill(); for (const m of macs) m.close(); (phones = []), (macs = []); await S.close(); });
const open = async (w = newWorld()) => { const p = await phone(S.url, w); phones.push(p); return p; };
const maya = async (email = "maya@tcu.edu", w = newWorld()) => { const p = await open(w); await signIn(p, email); p.core.account.setName("Maya"); p.core.account.consent(true); return p; };
const mac = async (email = "maya@tcu.edu") => { const m = await macApp(S.url, email); macs.push(m); return m; };
const texts = (p: Phone, id: string) => p.core.chats.use().find((c) => c.id === id)?.messages.map((m) => m.text);

describe("the phone, alone", () => {
  it("asks, streams, and keeps the answer", async () => {
    const p = await maya(), r = p.core.chats.send({ text: "What is marginal cost?" });
    expect(texts(p, r.chatId)).toEqual(["What is marginal cost?"]);
    expect(await r.done).toEqual({ ok: true });
    const l = texts(p, r.chatId)!;
    expect(l).toHaveLength(2);
    expect(l[1]).toContain("$$MC");
    expect(p.core.chats.useLive(r.chatId)).toBeNull();
    const b = S.bodies.at(-1);
    expect(JSON.stringify(b.system)).toContain("IPHONE");
    expect(JSON.stringify(b.system)).toContain("Maya");
    const again = await p.reopen();
    phones.push(again);
    expect(texts(again, r.chatId)).toHaveLength(2);
  });
});
