// Email for launch, M6: Milo never presses Send on a mail site, by any road: web task, job (startJob / resumeJob),
// memory replay, cmd+enter, Enter / Space on the button, with or without an approval. Everything else behaves as on
// main (the PINS pass today). The real webagent, recipes and jobs on a fake page. Tests only. Free.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  dir: "",
  logs: [] as unknown[][],
  plans: [] as unknown[],
  always: null as null | unknown,
  clicks: [] as string[],
  keys: [] as string[],
  snap: { url: "", focused: null as string | null, elements: [] as unknown[] },
  jobSteps: [] as { do: string; done_when: string }[],
}));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => void h.logs.push(a), onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  webActions: async () => {
    const next = h.plans.shift() ?? h.always ?? { action: "done", say: "", text: "Done." };
    return { ok: true, data: Array.isArray(next) ? next : [next] };
  },
  callTool: async (_req: unknown, tool: string) => {
    if (tool === "job_plan") return { ok: true, data: { steps: h.jobSteps } };
    if (tool === "step_check") return { ok: true, data: { done: false, evidence: "not yet", fix: "try again" } };
    return { ok: true, data: { complete: true, missing: [], summary: "All done." } };
  },
}));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => true,
  call: async (cmd: string, args: { id?: string }) => {
    if (cmd === "snapshot") return { tabId: 1, title: "t", total: 1, text: "", canvasHeavy: false, scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 0, zoom: 1 }, ...h.snap };
    if (cmd === "tabs") return [];
    if (cmd === "click") h.clicks.push((h.snap.elements as { id: string; label: string }[]).find((e) => e.id === args.id)?.label ?? "?");
    return {};
  },
}));
vi.mock("../src/main/hands", () => ({ activateApp: async () => {}, quitApp: async () => {} }));
vi.mock("../src/main/account", () => ({ backend: async () => null, account: () => ({ signedIn: false, email: "", guest: true }) }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {}, guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/profile", () => ({ getProfile: () => ({}), profileText: () => "" }));

h.dir = mkdtempSync(join(tmpdir(), "milo-email-web-"));

import * as commit from "../src/main/commit";
import { resumeJob, startJob, type Job, type JobDeps } from "../src/main/jobs";
import { saveRecipe, verifyRecipe, type RStep } from "../src/main/recipes";
import { runWebTask } from "../src/main/webagent";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
// (round 4, P2: with nothing written, Send gets the plain line; "ready" is only for text that went in)
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";
const GMAIL = "https://mail.google.com/mail/u/0/";
const MAIL_SITES = [GMAIL, "https://outlook.live.com/mail/0/", "https://outlook.office.com/mail/", "https://outlook.office365.com/mail/", "https://mail.yahoo.com/d/folders/1", "https://www.icloud.com/mail/"];
const SEND_LABELS = ["Send", "Send \u202a(\u2318Enter)\u202c", "Send later", "Schedule send"];
const SLACK = "https://app.slack.com/client/T1/C1";
const CHATGPT = "https://chatgpt.com/c/1";
const FORM = "https://docs.google.com/forms/d/e/x/viewform";
const APPROVALS = ["", "\n(The student said yes, go ahead with what you asked about.)", "\n(The student already approved submitting / sending / buying for this job: go ahead without asking.)", "\n(Yes: the student already approved this. Do it now, don't ask again.)"];

beforeEach(() => {
  h.logs.length = 0;
  h.plans.length = 0;
  h.always = null;
  h.clicks.length = 0;
  h.keys.length = 0;
});

type Spec = string | { label: string; tag?: string; role?: string; type?: string; editable?: boolean };
const page = (url: string, labels: Spec[], focused: string | null = null) =>
  (h.snap = {
    url,
    focused,
    elements: labels.map((l, i) => ({ id: String(i + 1), tag: "div", role: "button", inView: true, rect: { x: 1, y: 1, w: 1, h: 1 }, ...(typeof l === "string" ? { label: l } : l) })),
  });
const box = { label: "Message Body", role: "textbox", editable: true };
const search = { label: "Search mail", tag: "input", role: "", type: "search" };
const clickOn = (id: string) => ({ action: "click", id, say: "" });
const key = (keys: string, id?: string) => ({ action: "key", keys, id, say: "" });
let nth = 0;
const ABC = "abcdefghijklmnopqrstuvwxyz";
/** a task no earlier run can be replayed as (a remembered task is matched by its shape) */
const fresh = () => `${ABC[Math.floor(nth / 26)]}${ABC[nth++ % 26]}q`;
const run = (task: string) => runWebTask(task, [], () => {}, () => false, async (k) => void h.keys.push(k));
const web = (tail = "") => run(`finish the chore ${fresh()}${tail}`);

// ---- the pure rule ----------------------------------------------------------------------------------------------------
describe("M6: sendsEmail(label, url) in commit.ts", () => {
  const sendsEmail = (l: string, u: string) => (commit as unknown as { sendsEmail: (l: string, u: string) => boolean }).sendsEmail(l, u);
  it.each(MAIL_SITES.flatMap((u) => SEND_LABELS.map((l) => [l, u])))("yes: '%s' on %s", (l, u) => expect(sendsEmail(l, u)).toBe(true));
  it.each([
    ["Send feedback", GMAIL], ["More send options", GMAIL], ["Compose", GMAIL], ["Sent", GMAIL], ["Reply", GMAIL], ["Discard draft", GMAIL], ["", GMAIL],
    ["Send", SLACK], ["Send", CHATGPT], ["Send", FORM], ["Send", "https://messages.google.com/web"], ["Send", "https://calendar.google.com/"], ["Send", "https://www.icloud.com/notes/"],
  ])("no: '%s' on %s", (l, u) => expect(sendsEmail(l, u)).toBe(false));
});

// ---- web task ---------------------------------------------------------------------------------------------------------
describe("M6: a web task never clicks Send on a mail site, approved or not", () => {
  it.each(MAIL_SITES.flatMap((u) => APPROVALS.map((a, i) => [u, i, a] as const)))("%s (approval %i)", async (url, _i, approval) => {
    page(url, ["Send"]);
    h.always = clickOn("1");
    const r = await web(approval);
    expect(h.clicks).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each(SEND_LABELS)("Gmail '%s', approved", async (label) => {
    page(GMAIL, [label]);
    h.always = clickOn("1");
    const r = await web(APPROVALS[1]);
    expect(h.clicks).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
});

describe("M6: nor by a key", () => {
  it.each(["cmd+enter", "ctrl+enter", "cmd+return", "command+enter"].flatMap((k) => APPROVALS.slice(0, 2).map((a, i) => [k, i, a] as const)))("%s (approval %i), from the message box", async (k, _i, approval) => {
    page(GMAIL, [box, "Send"], "1");
    h.always = key(k);
    const r = await web(approval);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each(["enter", "return", "space"].flatMap((k) => APPROVALS.slice(0, 2).map((a, i) => [k, i, a] as const)))("%s (approval %i) with focus on the Send button", async (k, _i, approval) => {
    page(GMAIL, [box, "Send"], "2");
    h.always = key(k);
    const r = await web(approval);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it("Enter aimed at the Send button when nothing has focus yet", async () => {
    page(GMAIL, ["Send"]);
    h.always = key("enter", "1");
    const r = await web(APPROVALS[1]);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it("typing, then cmd+enter in the same plan", async () => {
    page(GMAIL, [box, "Send"], "1");
    h.plans.push([{ action: "type", id: "1", text: "test", say: "" }, key("cmd+enter")]);
    const r = await web(APPROVALS[1]);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: LINE });
  });
});

// ---- memory replay ----------------------------------------------------------------------------------------------------
const remember = (steps: RStep[]) => {
  const task = `send the usual note ${fresh()}`;
  saveRecipe(task, steps);
  verifyRecipe(task);
  return task;
};
const SEND_EL = { tag: "div", role: "button", label: "Send" };
describe("M6: nor from memory", () => {
  it.each(APPROVALS.map((a, i) => [i, a] as const))("a remembered click on Send (approval %i)", async (_i, approval) => {
    page(GMAIL, ["Send"]);
    const r = await run(remember([{ action: "click", el: SEND_EL }]) + approval);
    expect(h.clicks).toEqual([]);
    if (approval) expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each([
    ["cmd+enter with no element", { action: "key", keys: "cmd+enter" } as RStep, "1"],
    ["enter on the Send button", { action: "key", keys: "enter", el: SEND_EL } as RStep, "2"],
    ["enter with no element, focus on Send", { action: "key", keys: "enter" } as RStep, "2"],
  ])("a remembered %s", async (_n, step, focused) => {
    page(GMAIL, [box, "Send"], focused);
    const r = await run(remember([step]) + APPROVALS[1]);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it("PINS: a remembered Send on Slack replays with an approval", async () => {
    page(SLACK, ["Send"]);
    const r = await run(remember([{ action: "click", el: SEND_EL }]) + APPROVALS[1]);
    expect(h.clicks).toEqual(["Send"]);
    expect(r).toMatchObject({ status: "done", replayed: true });
  });
});

// ---- jobs -------------------------------------------------------------------------------------------------------------
const deps = (): JobDeps => ({
  doTask: async (task) => {
    const r = await run(task);
    return { ok: true, status: r.status, text: r.text };
  },
  look: async () => ({}),
  emit: () => {},
  aborted: () => false,
  resetAbort: () => {},
});
const STEPS = ["Click the Send button in Gmail", "Press the blue button under the message"];
const sendJob = (stepDo: string) => {
  h.jobSteps = [{ do: stepDo, done_when: "Message sent is shown" }];
  page(GMAIL, ["Send"]);
  h.always = clickOn("1");
};
describe("M6: nor in a job", () => {
  it.each(STEPS)("startJob already approved: '%s'", async (step) => {
    sendJob(step);
    const j = await startJob("send my email", deps(), { approved: true });
    expect(h.clicks).toEqual([]);
    expect(j.status).toBe("done");
    expect(j.summary).toContain(PLAIN);
  });
  it.each(STEPS)("startJob, then the yes through resumeJob: '%s'", async (step) => {
    sendJob(step);
    let j: Job | null = await startJob("send my email", deps());
    if (j.status === "needs_you") j = await resumeJob(j.id, deps(), { approve: true });
    expect(h.clicks).toEqual([]);
    expect(j?.status).toBe("done");
    expect(j?.summary).toContain(PLAIN);
  });
  it("PINS: an approved Slack job sends once", async () => {
    h.jobSteps = [{ do: "Click the Send button in Slack", done_when: "The message is in the channel" }];
    page(SLACK, ["Send"]);
    h.plans.push(clickOn("1"));
    await startJob("send my slack message", deps(), { approved: true });
    expect(h.clicks).toEqual(["Send"]);
  });
  it("PINS: an unapproved send job asks first", async () => {
    h.jobSteps = [{ do: "Click the Send button in Slack", done_when: "sent" }];
    page(SLACK, ["Send"]);
    const j = await startJob("send my slack message", deps());
    expect(j.status).toBe("needs_you");
    expect(j.question).toContain("Want me to go ahead?");
    expect(h.clicks).toEqual([]);
  });
});

// ---- logs -------------------------------------------------------------------------------------------------------------
describe("M13: stopping at Send logs no address or subject", () => {
  it("apart from the plan line that exists today", async () => {
    page(`${GMAIL}?fs=1&to=bob@x.com&su=zebra%20budget&body=walrus&tf=cm`, ["Send"]);
    h.always = clickOn("1");
    await web(APPROVALS[1]);
    const logs = JSON.stringify(h.logs.filter((l) => l[1] !== "plan"));
    for (const x of ["bob@x.com", "bob%40x.com", "zebra", "walrus"]) expect(logs, x).not.toContain(x);
    expect(h.clicks).toEqual([]);
  });
});

// ---- everything else, as on main --------------------------------------------------------------------------------------
describe("PINS: ordinary web tasks behave as on main", () => {
  it.each([
    ["Slack", SLACK],
    ["ChatGPT", CHATGPT],
  ])("%s Send: asks without a yes, clicks with one", async (_n, url) => {
    page(url, ["Send"]);
    h.plans.push(clickOn("1"));
    expect(await web()).toMatchObject({ status: "ask", text: "It's all filled in. Want me to send it?" });
    expect(h.clicks).toEqual([]);
    h.plans.push(clickOn("1"));
    expect(await web(APPROVALS[1])).toMatchObject({ status: "done" });
    expect(h.clicks).toEqual(["Send"]);
  });
  it.each([
    ["enter", CHATGPT],
    ["cmd+enter", CHATGPT],
    ["enter", SLACK],
    ["cmd+enter", SLACK],
  ])("%s in a message box on %s is pressed", async (k, url) => {
    page(url, [{ label: "Message", role: "textbox", editable: true }], "1");
    h.plans.push(key(k));
    await web();
    expect(h.keys).toEqual([k]);
  });
  it("a form's Submit: asks, then clicks", async () => {
    page(FORM, ["Submit"]);
    h.plans.push(clickOn("1"));
    expect(await web()).toMatchObject({ status: "ask", text: `It's all filled in. Want me to click "Submit"?` });
    h.plans.push(clickOn("1"));
    await web(APPROVALS[1]);
    expect(h.clicks).toEqual(["Submit"]);
  });
  it("graded work is still the student's", async () => {
    page("https://tcu.brightspace.com/d2l/lms/quizzing", ["Submit Quiz"]);
    h.plans.push(clickOn("1"));
    expect(await web(APPROVALS[1])).toMatchObject({ status: "ask", text: commit.TURN_IN_LINE });
    expect(h.clicks).toEqual([]);
  });
  it.each(["Compose", "Reply", "More send options", "Inbox"])("Gmail '%s' is clicked with a yes", async (label) => {
    page(GMAIL, [label]);
    h.plans.push(clickOn("1"));
    await web(APPROVALS[1]);
    expect(h.clicks).toEqual([label]);
  });
  it.each(["Send feedback", "Delete"])("Gmail '%s': asks without a yes, clicks with one", async (label) => {
    page(GMAIL, [label]);
    h.plans.push(clickOn("1"));
    expect(await web()).toMatchObject({ status: "ask" });
    h.plans.push(clickOn("1"));
    await web(APPROVALS[1]);
    expect(h.clicks).toEqual([label]);
  });
  it.each([
    ["enter", search, "1"],
    ["enter", "Compose", "1"],
    ["space", "Compose", "1"],
    ["escape", "Send", "1"],
    ["tab", "Send", "1"],
  ] as [string, Spec, string][])("Gmail: %s elsewhere is pressed (%#)", async (k, el, focused) => {
    page(GMAIL, [el, "Send"], focused);
    h.plans.push(key(k));
    await web(APPROVALS[1]); // (with a yes: main's own form rule holds an unapproved Enter beside a "Send" button)
    expect(h.keys).toEqual([k]);
  });
});
