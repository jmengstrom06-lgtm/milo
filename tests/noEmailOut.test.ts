// No student email leaves the Mac with analytics or a crash report (src/main/telemetry.ts). Feedback is the one thing they chose to send, and
// keeps it. fetch is a stand-in: nothing leaves this computer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dir: "" }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-telemetry-"));
vi.mock("electron", async () => ({ ...(await vi.importActual<object>("./stubs/electron")), app: { isPackaged: false, getVersion: () => "0.0.0", getPath: () => h.dir, getAppPath: () => h.dir, on: () => {} } }));

const EMAIL = "jane.doe+milo@my.tcu.edu";
let sent: { url: string; body: string }[] = [];
// (loaded anew each time: who is signed in is kept in the module)
const load = async () => (vi.resetModules(), (await import("../src/main/telemetry")) as any);
const events = () => sent.filter((s) => s.url.endsWith("/batch/")).flatMap((s) => JSON.parse(s.body).batch as { event: string; distinct_id: string; properties: Record<string, any> }[]);
const envelope = () => JSON.parse(sent.find((s) => s.url.includes("/envelope/"))!.body.split("\n")[2]);

beforeEach(() => {
  sent = [];
  vi.stubEnv("MILO_NO_TELEMETRY", "");
  vi.stubGlobal("fetch", async (u: string, i: { body: string }) => (sent.push({ url: String(u), body: i.body }), new Response("{}")));
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(h.dir, { recursive: true, force: true });
});

describe("sign-in links the install to the account's id, and nothing else", () => {
  it("no email goes along, also when one is handed in", async () => {
    const t = await load();
    t.identify("account-1", EMAIL);
    await t.flush();
    const [e] = events();
    expect([e.event, e.distinct_id]).toEqual(["$identify", "account-1"]);
    expect(e.properties.$anon_distinct_id).toBeTruthy();
    expect(e.properties.$set?.email).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain("jane.doe");
  });
  it("main.ts hands it none", () => {
    const calls = fs.readFileSync(path.join(__dirname, "../src/main/main.ts"), "utf8").split("\n").filter((l) => /\bidentify\(/.test(l));
    expect(calls.length).toBeGreaterThan(0);
    for (const l of calls) expect(l).not.toMatch(/email/i);
  });
});

describe("withoutEmails", () => {
  it("replaces an email in any string, also nested and in lists, and keeps everything else", async () => {
    const { withoutEmails } = await load();
    const given = { who: EMAIL, deep: { list: ["a_b@tcu.edu", 7, { more: "X.Y@Example.CO.UK" }] }, n: 3, yes: true, nothing: null, kind: "route_ai" };
    const before = JSON.stringify(given);
    expect(withoutEmails(given)).toEqual({ who: "[email]", deep: { list: ["[email]", 7, { more: "[email]" }] }, n: 3, yes: true, nothing: null, kind: "route_ai" });
    expect(JSON.stringify(given)).toBe(before); // (pure)
  });
  it("one in the middle of words goes too", async () => {
    const { withoutEmails } = await load();
    const out = withoutEmails({ a: `no account for ${EMAIL} here`, b: `<${EMAIL}>`, c: "one@x.edu, two@y.org" });
    for (const v of Object.values(out)) expect(v).toContain("[email]");
    expect(JSON.stringify(out)).not.toMatch(/jane\.doe|tcu\.edu|one@|two@|x\.edu|y\.org/);
  });
  it("what only has an @ in it stays", async () => {
    const { withoutEmails } = await load();
    const p = { a: "meet @ 5", b: "@mention", c: "user@", d: "@tcu.edu", e: "" };
    expect(withoutEmails(p)).toEqual(p);
  });
});

describe("no later call can leak one", () => {
  it("track replaces it before it is queued", async () => {
    const t = await load(), props = { detail: EMAIL, deep: { to: [EMAIL] }, kind: "chat" };
    t.track("something", props);
    props.deep.to[0] = "changed@x.edu"; // (what was queued is not the caller's own object)
    await t.flush();
    expect(events()[0].properties).toMatchObject({ detail: "[email]", deep: { to: ["[email]"] }, kind: "chat", app_version: "0.0.0" });
    expect(JSON.stringify(sent)).not.toMatch(/jane\.doe|changed@/);
  });
  it("a crash report: an email in the error's message", async () => {
    const t = await load();
    t.captureError(new Error(`no profile for ${EMAIL}`), "test");
    await t.flush();
    expect(envelope().exception.values[0].value).toContain("[email]");
    expect(JSON.stringify(sent)).not.toContain("jane.doe");
  });
  it("also thrown as a plain string, and where the message is cut short", async () => {
    const t = await load();
    t.captureError(`${"x".repeat(485)} ${EMAIL}`, "test");
    await t.flush();
    expect(JSON.stringify(sent)).not.toContain("jane.doe");
  });
});

it("feedback keeps the email they are signed in with: they chose to write to us", async () => {
  const t = await load();
  expect(await t.sendFeedback("it broke", { email: EMAIL })).toBe(true);
  expect([envelope().user.email, envelope().contexts.feedback.contact_email]).toEqual([EMAIL, EMAIL]);
});
