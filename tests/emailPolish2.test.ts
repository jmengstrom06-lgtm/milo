// Email polish, round 2 (G1 to G5). Real webagent, commit.ts and App's calendar road. Tests only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dir: "", plans: [] as unknown[], snap: { url: "", focused: "1", elements: [] as unknown[] } }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  webActions: async () => ({ ok: true, data: [h.plans.shift() ?? { action: "done", say: "", text: "Done." }] }),
  callTool: async () => ({ ok: false, text: "" }),
}));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => true,
  call: async (cmd: string) => {
    if (cmd === "snapshot") return { tabId: 1, title: "t", total: 1, text: "", canvasHeavy: false, scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 0, zoom: 1 }, ...h.snap };
    if (cmd === "tabs") return [];
    if (cmd === "type") return { value: "walrus" };
    return {};
  },
}));
vi.mock("../src/main/hands", () => ({ activateApp: async () => {}, quitApp: async () => {} }));
vi.mock("../src/main/account", () => ({ backend: async () => null, account: () => ({ signedIn: false, email: "", guest: true }) }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {}, guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/profile", () => ({ getProfile: () => ({}), profileText: () => "" }));
h.dir = mkdtempSync(join(tmpdir(), "milo-polish2-"));

import { runWebTask } from "../src/main/webagent";
import { isMailWindow } from "../src/main/commit";
import { flush, mount, pttLine, roads, setMode, settle, type World } from "./emailYouSendHarness";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
let nth = 0;
const ABC = "abcdefghijklmnopqrstuvwxyz";
const fresh = () => `${ABC[Math.floor(nth / 26)]}${ABC[nth++ % 26]}q`;
/** He types into the box with this label, on this page, then says he is done. */
const typeIn = async (url: string, labels: string[], label: string) => {
  h.plans.length = 0;
  h.snap = { url, focused: "1", elements: labels.map((l, i) => ({ id: String(i + 1), tag: "div", role: "textbox", editable: true, label: l, inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } })) };
  h.plans.push({ action: "type", id: String(labels.indexOf(label) + 1), text: "walrus", say: "" }, { action: "done", text: "All set.", say: "" });
  return (await runWebTask(`do the writing ${fresh()}`, [], () => {}, () => false, async () => {})).text;
};

// an address that only has "settings" or "options" in it: mail like any other
const MAIL_PAGES = [
  "https://mail.google.com/mail/u/0/#search/settings/FMfcgzQXJ",
  "https://mail.google.com/mail/u/0/#label/school/options/FMfcg",
  "https://outlook.office.com/mail/inbox/id/AAQk/options",
  "https://mail.yahoo.com/d/search/keyword=settings/messages/12",
  "https://webmail.tcu.edu/owa/#path=/mail/search/settings",
];
const SETTINGS_PAGES = [
  "https://mail.google.com/mail/u/0/#settings/general",
  "https://outlook.office.com/mail/options/mail/automaticReplies",
  "https://outlook.office.com/owa/?path=/options/mail/automaticReplies",
];
const OWN_NAMES = ["Vacation responder message", "Automatic replies message", "Out of office message", "Signature"];

describe("G1: the box decides, not a word in the address", () => {
  it.each(MAIL_PAGES)("'Message Body' on %s is an email", async (url) => {
    expect(await typeIn(url, ["Message Body", "Subject"], "Message Body")).toBe(LINE);
  });
  it.each(MAIL_PAGES)("the vacation box on %s is not", async (url) => {
    expect(await typeIn(url, ["Vacation responder message"], "Vacation responder message")).toBe("All set.");
  });
  it.each(SETTINGS_PAGES)("the responder's own box on %s is not", async (url) => {
    expect(await typeIn(url, ["Message"], "Message")).toBe("All set.");
    for (const n of OWN_NAMES) expect(await typeIn(url, [n], n), n).toBe("All set.");
  });
  it.each(SETTINGS_PAGES)("'Message Body' on %s (a compose window) is an email", async (url) => {
    expect(await typeIn(url, ["Message Body", "Subject", "Message"], "Message Body")).toBe(LINE);
  });
  it.each(OWN_NAMES)("'%s' on the inbox is not an email", async (n) => {
    expect(await typeIn("https://mail.google.com/mail/u/0/#inbox", [n], n)).toBe("All set.");
  });
});

const isMail = (app: string, title: string) => isMailWindow({ app, title });
const chrome = (t: string) => isMail("Google Chrome", `${t} - Google Chrome`);
describe("G2: only the exact other-page titles are no mail", () => {
  it.each([
    "Calendar - Jake Engstrom - Outlook", "People - Jake - Outlook", "Contacts - Jake - Outlook", "Tasks - Jake - Outlook", "To Do - Jake - Outlook",
    "Bookings - Jake - Outlook", "Files - Jake - Outlook", "Calendar - Outlook", "To Do - Outlook",
  ])("not mail: '%s'", (t) => expect(chrome(t)).toBe(false));
  it.each([
    "Notes - chapter 4 - Jake Engstrom - Outlook", "Calendar - invite for Friday - Jake Engstrom - Outlook", "Files - for Monday - Jake Engstrom - Outlook",
    "Tasks - this week - Jake Engstrom - Outlook", "jake@tcu.edu - Calendar - Outlook",
  ])("mail: '%s'", (t) => expect(chrome(t)).toBe(true));
});

describe("G4: '- hey' and '- gmx' count only in a known browser", () => {
  it.each(["Imbox - HEY", "Inbox - GMX", "Text Sam - hey", "Speed test - GMX"])("'%s'", (t) => {
    expect(chrome(t)).toBe(true);
    for (const app of ["SigmaOS", "Ladybird", "Some Player"]) expect(isMail(app, t), app).toBe(false);
  });
});

// ---- G3 and G5: the calendar -----------------------------------------------------------------------------------------
const NOW = new Date(2027, 0, 2, 10, 0, 0);
const answered = async (line: string, start: string) => {
  const w: World = await mount();
  vi.setSystemTime(NOW);
  w.env.isFrustrated = () => false;
  w.env.say = async (...args: unknown[]) => {
    w.log.push({ what: "say", args });
    w.env.lastSaid.current = String(args[0]);
  };
  const rec = (what: string, ret: () => unknown) => async (...args: unknown[]) => {
    w.log.push({ what, args });
    return ret();
  };
  (w.env.window as { milo: Record<string, unknown> }).milo.google = {
    eventParse: rec("g_event_parse", () => ({ ok: true, ev: { title: "Dinner", start }, text: "Add dinner to your calendar?" })),
    eventAdd: rec("g_event_add", () => ({ ok: true, text: "Added." })),
  };
  const done = new Set<unknown[]>();
  let i = 0;
  const press = async (text: string) => {
    await vi.advanceTimersByTimeAsync(6_000);
    await flush();
    await setMode(w.e, "once", { auto: true });
    await flush();
    await pttLine(w, text, i++);
    await settle(w, done);
    await flush();
  };
  await press("add dinner to my calendar tuesday");
  const before = w.calls("say").length;
  await press(line);
  return { w, added: w.calls("g_event_add").map((a) => (a[0] as { start: string }).start), said: w.calls("say").slice(before).map((a) => String(a[0])) };
};

describe("G3: twelve said again is the same time", () => {
  afterEach(() => void vi.useRealTimers());
  it.each([
    ["yes at 12 am", "2027-01-05T00:00:00"], ["yes, at midnight", "2027-01-05T00:00:00"], ["yes at noon", "2027-01-05T12:00:00"], ["yes at 12 pm", "2027-01-05T12:00:00"],
  ])("'%s' (%s)", async (line, start) => {
    const r = await answered(line, start);
    expect(r.added, roads(r.w)).toEqual([start]);
  });
});

describe("G5: a time or day that is not clear: he asks which, adds nothing", () => {
  afterEach(() => void vi.useRealTimers());
  it.each(["yes, half past", "yes the 32nd"])("'%s'", async (line) => {
    const r = await answered(line, "2027-01-05T19:00:00");
    expect(r.added, roads(r.w)).toEqual([]);
    expect(r.said.filter((s) => /(\b(what|which) (time|day)\b|\bwhen\b)[^?]*\?/i.test(s)).length, roads(r.w)).toBe(1);
  });
});
