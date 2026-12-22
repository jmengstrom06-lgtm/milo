// PR E round 2, G1: the extension's read-only "gmail_compose" command, run as shipped (extension/background.js) on a
// fake of the real Gmail compose layout. Tests only: the builder never edits them.
//
// run("gmail_compose", { tabId }) returns
//   { ok: true, account, draft, to: string[], cc: string[], bcc: string[], typed: boolean, unknown: number, subject,
//     sendId, sent: false }
//   or { ok: false, sent: boolean } (no compose, two composes, not https://mail.google.com/, not exactly one Send).
//   sent = Gmail's own "Message sent" notice is showing (never words in the email itself).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUTTONS, DRAFT_ID, FakeGmail, ME, SEND_LABEL, TAB, type Compose } from "./liveEmailFakeGmail";

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());

type Read = { ok: boolean; account?: string; draft?: string; to?: string[]; cc?: string[]; bcc?: string[]; typed?: boolean; unknown?: number; subject?: string; sendId?: string; sent: boolean };
const run = async <T,>(p: Promise<T>) => {
  p.catch(() => {}); // (awaited below: a rejection while the clock runs isn't "unhandled")
  await vi.advanceTimersByTimeAsync(10_000);
  return p;
};
const read = async (g: FakeGmail) => {
  g.tab();
  return (await run(g.call("gmail_compose", { tabId: TAB }))) as Read;
};
const low = (a?: string[]) => (a ?? []).map((x) => x.toLowerCase()).sort();

describe("G1: gmail_compose", () => {
  it("the fake is the real layout: no 'To' or 'Subject' words, chips of size 0", () => {
    const g = new FakeGmail();
    const main = g.tab().doc.querySelector("[role=main]")!;
    expect(main.innerText).toBe(`Draft saved\njake (${ME})\ntest\nSend`);
    expect(main.innerText).not.toMatch(/\b(To|Subject)\b/);
    expect(main.querySelector('div[name="to"] [role="option"]')!.getBoundingClientRect().width).toBe(0);
  });
  it("reads the whole draft", async () => {
    const r = await read(new FakeGmail({ to: [ME], cc: ["prof@tcu.edu"], bcc: ["bob@x.com"] }));
    expect(r).toMatchObject({ ok: true, account: ME, draft: DRAFT_ID, typed: false, unknown: 0, subject: "zebra budget", sent: false });
    expect(low(r.to)).toEqual([ME]);
    expect(low(r.cc)).toEqual(["prof@tcu.edu"]);
    expect(low(r.bcc)).toEqual(["bob@x.com"]);
    expect(typeof r.sendId).toBe("string");
  });
  it("more people than the collapsed row shows: all of them", async () => {
    const r = await read(new FakeGmail({ to: ["a@x.com", "b@y.com", "c@z.com"], bcc: ["d@w.com"] }));
    expect(low(r.to)).toEqual(["a@x.com", "b@y.com", "c@z.com"]);
    expect(low(r.bcc)).toEqual(["d@w.com"]);
  });
  it("empty To: nobody, whatever the URL, the account or the body say", async () => {
    const r = await read(new FakeGmail({ to: [], body: "write bob@x.com back", account: ME }));
    expect(r).toMatchObject({ ok: true, to: [], cc: [], bcc: [] });
  });
  it("only chips inside the three boxes are recipients", async () => {
    const g = new FakeGmail({ to: [ME] });
    const main = g.tab().doc.querySelector("[role=main]")!;
    const draw = g.tab().draw.bind(g.tab());
    g.tab().draw = () => {
      draw();
      main.append(new (main.constructor as typeof import("./liveEmailFakeGmail").El)("div", { role: "option", "data-hovercard-id": "suggested@x.com" }, "Suggested"));
    };
    expect(low((await read(g)).to)).toEqual([ME]);
  });
  it.each([
    ["no data-hovercard-id", null],
    ["a name", "Professor Weltman"],
    ["words around an address", `Bob (${ME}'s dad)`],
    ["junk after it", `${ME}\u00e9.com`],
    ["empty", ""],
  ])("a chip with %s is 'unknown', never dropped or trimmed into someone", async (_n, id) => {
    const r = await read(new FakeGmail({ to: [ME, { id, name: "Someone" }] }));
    expect(r.unknown).toBe(1);
    expect(low(r.to)).toEqual([ME]);
  });
  it.each(["o\u0308jake@tcu.edu", "\u00f6jake@tcu.edu", "mr&jake@tcu.edu", "x!jake@tcu.edu"])("'%s' is never reported as jake@tcu.edu", async (a) => {
    const r = await read(new FakeGmail({ to: [a] }));
    expect(low(r.to)).not.toContain(ME);
    expect((r.to?.length ?? 0) + (r.unknown ?? 0)).toBe(1);
  });
  it.each(["to", "cc", "bcc"] as const)("something still typed in the %s box: typed", async (k) => {
    expect((await read(new FakeGmail({ typed: { [k]: "bo" } }))).typed).toBe(true);
  });
  it.each([
    ["no compose", { composes: 0 }],
    ["two composes", { composes: 2 }],
    ["a look-alike host", { url: "https://mail.google.com.evil.example/mail/u/0/?fs=1&tf=cm" }],
    ["another site", { url: "https://d2l.tcu.edu/d2l/home" }],
    ["not https", { url: "http://mail.google.com/mail/u/0/?fs=1&tf=cm" }],
    ["no Send button", { buttons: ["More send options", "Schedule send"] }],
    ["only look-alikes", { buttons: ["Send later", "Send feedback", "Schedule send", "More send options"] }],
    ["two Send buttons", { buttons: [SEND_LABEL, "Send"] }],
    ["still loading", { loadingMs: 60_000 }],
  ])("%s: ok false", async (_n, over) => {
    const r = await read(new FakeGmail(over as Partial<Compose>));
    expect(r.ok).toBe(false);
    expect(r.sent).toBe(false);
    expect(r.sendId).toBeFalsy();
  });
  it("is read-only: nothing on the page is clicked", async () => {
    const g = new FakeGmail();
    await read(g);
    expect(g.tab().doc.all().reduce((n, e) => n + e.clicks, 0)).toBe(0);
  });
  it("sendId + the normal click command presses Send once, then it reads as sent", async () => {
    const g = new FakeGmail({ buttons: ["Send feedback", "Schedule send", ...BUTTONS] });
    g.tab().doc.dataset.miloNext = "40";
    const r = await read(g);
    await run(g.call("click", { tabId: TAB, id: r.sendId }));
    expect(g.sendClicks).toBe(1);
    expect(await read(g)).toMatchObject({ ok: false, sent: true });
  });
  it("sendId is not an id something else on the page already has", async () => {
    const g = new FakeGmail();
    g.tab().doc.querySelector('[aria-label="More send options"]')!.dataset.miloId = "1";
    const r = await read(g);
    expect(r.sendId).toBeTruthy();
    expect(g.tab().doc.querySelectorAll(`[data-milo-id="${r.sendId}"]`).map((e) => e.getAttribute("aria-label"))).toEqual([SEND_LABEL]);
  });
  it("'Message sent' written in the email is not Gmail's notice", async () => {
    expect((await read(new FakeGmail({ body: "Message sent", subject: "Message sent" }))).sent).toBe(false);
  });
  it("the manifest version is bumped", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const v = String(JSON.parse(readFileSync(resolve(root, "extension/manifest.json"), "utf8")).version);
    expect(v.localeCompare("0.1.0", undefined, { numeric: true })).toBeGreaterThan(0);
  });
});
