// Email round 2, web tasks and jobs: R2 (odd labels and keys, unknown focus), R4 (a planner's question about sending),
// R9 (a job goes on after the email step), R11 (the plan log). Real webagent and jobs on a fake page. Builder never edits.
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
  final: { complete: true, missing: [] as string[], summary: "I added dinner to your calendar." },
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
    if (tool === "step_check") return { ok: true, data: { done: true, evidence: "seen", fix: "" } };
    return { ok: true, data: { ...h.final } };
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

h.dir = mkdtempSync(join(tmpdir(), "milo-email2-web-"));

import { startJob, type JobDeps } from "../src/main/jobs";
import { runWebTask } from "../src/main/webagent";

// (round 4, P2: nothing was written in these, so Send gets the plain line)
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";
const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const GMAIL = "https://mail.google.com/mail/u/0/";
const SLACK = "https://app.slack.com/client/T1/C1";
const APPROVED = "\n(The student said yes, go ahead with what you asked about.)";
beforeEach(() => {
  h.logs.length = 0;
  h.plans.length = 0;
  h.always = null;
  h.clicks.length = 0;
  h.keys.length = 0;
  h.final = { complete: true, missing: [], summary: "I added dinner to your calendar." };
});
const page = (url: string, labels: (string | Record<string, unknown>)[], focused: string | null = null) =>
  (h.snap = { url, focused, elements: labels.map((l, i) => ({ id: String(i + 1), tag: "div", role: "button", inView: true, rect: { x: 1, y: 1, w: 1, h: 1 }, ...(typeof l === "string" ? { label: l } : l) })) });
const box = { label: "Message Body", role: "textbox", editable: true };
const key = (keys: string, id?: string) => ({ action: "key", keys, id, say: "" });
let nth = 0;
const ABC = "abcdefghijklmnopqrstuvwxyz";
const fresh = () => `${ABC[Math.floor(nth / 26)]}${ABC[nth++ % 26]}w`;
const run = (task: string) => runWebTask(task, [], () => {}, () => false, async (k) => void h.keys.push(k));
const web = (tail = "") => run(`finish the errand ${fresh()}${tail}`);

describe("R2: a web task never clicks an odd Send", () => {
  it.each([
    ["Send message", GMAIL], ["Send email", "https://mail.aol.com/d/folders/1"], ["Send anyway", GMAIL], ["Send (Ctrl+Enter)", "https://webmail.tcu.edu/owa/"],
    ["Send", "https://mail.proton.me/u/0/inbox"], ["Send", "https://outlook.com/mail/0/"], ["Send & archive", GMAIL], ["Send reply", "https://mail.yahoo.com/d/folders/1"],
  ])("'%s' on %s, approved", async (label, url) => {
    page(url, [label]);
    h.always = { action: "click", id: "1", say: "" };
    const r = await web(APPROVED);
    expect(h.clicks).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
});

describe("R2: nor by a key", () => {
  it.each(["super+enter", "meta+enter", "enter+cmd", "alt+s", "option+s"])("%s from the message box", async (k) => {
    page(GMAIL, [box, "Send"], "1");
    h.always = key(k);
    const r = await web(APPROVED);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each(["enter", "space"])("%s with the focus unknown", async (k) => {
    page(GMAIL, [box, "Send"], null);
    h.always = key(k);
    const r = await web(APPROVED);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each(["enter", "space"])("%s with the focus on something not on the page list", async (k) => {
    page(GMAIL, [box, "Send"], "99");
    h.always = key(k);
    const r = await web(APPROVED);
    expect(h.keys).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it("PINS: enter with the focus unknown on Slack is pressed", async () => {
    page(SLACK, [box], null);
    h.plans.push(key("enter"));
    await web(APPROVED);
    expect(h.keys).toEqual(["enter"]);
  });
});

describe("R4: a question about sending, on a mail site, after he wrote, becomes the line", () => {
  // (round 5, R1: with nothing written the question is kept)
  it.each(["Want me to send it?", "Should I press Send?", "The email is ready. Do you want me to send it now?"])("'%s'", async (q) => {
    page(GMAIL, [box, "Send"], "1");
    h.plans.push({ action: "type", id: "1", text: "walrus", say: "" }, { action: "ask", text: q, say: "" });
    expect(await web()).toMatchObject({ status: "done", text: LINE });
    expect(h.clicks).toEqual([]);
  });
  it("PINS: another question on a mail site is asked", async () => {
    page(GMAIL, [box], "1");
    h.plans.push({ action: "ask", text: "Which Sam do you mean?", say: "" });
    expect(await web()).toMatchObject({ status: "ask", text: "Which Sam do you mean?" });
  });
  it("PINS: the same question on Slack is asked", async () => {
    page(SLACK, [box, "Send"], "1");
    h.plans.push({ action: "ask", text: "Want me to send it?", say: "" });
    expect(await web()).toMatchObject({ status: "ask", text: "Want me to send it?" });
  });
});

describe("R9: a job goes on after the email step", () => {
  const STEPS = [
    { do: "Write the email to Sam in Gmail and click Send", done_when: "Message sent" },
    { do: "Open the calendar and add dinner on Friday", done_when: "Dinner is on the calendar" },
  ];
  const job = async () => {
    const ran: string[] = [];
    const deps: JobDeps = {
      doTask: async (task) => {
        const first = task.split("\n")[0];
        ran.push(first);
        return { ok: true, status: "done", text: first === STEPS[0].do ? LINE : "Added dinner." };
      },
      look: async () => ({ pageText: "page" }),
      emit: () => {},
      aborted: () => false,
      resetAbort: () => {},
    };
    h.jobSteps = STEPS;
    const j = await startJob("email Sam and add dinner to my calendar", deps, { approved: true });
    return { j, ran };
  };
  it("the email step is done, the next one runs, and the summary ends with the line", async () => {
    const { j, ran } = await job();
    expect(ran).toEqual(STEPS.map((s) => s.do));
    expect(j.status).toBe("done");
    expect(j.steps.map((s) => s.status)).toEqual(["done", "done"]);
    expect(j.summary?.startsWith("I added dinner to your calendar.")).toBe(true);
    expect(j.summary?.endsWith(LINE)).toBe(true);
  });
  it("a final check that still wants it sent adds no send, and the job still ends with the line", async () => {
    h.final = { complete: false, missing: ["Click Send on the email to Sam"], summary: "Dinner is added." };
    const { j, ran } = await job();
    expect(ran).toEqual(STEPS.map((s) => s.do));
    expect(j.status).toBe("done");
    expect(j.summary?.endsWith(LINE)).toBe(true);
  });
});

describe("R11: the web plan log drops query and fragment", () => {
  it("the page's address and a planned address", async () => {
    page(`${GMAIL}?fs=1&to=bob@x.com&su=zebra&body=walrus#compose=otter`, [box]);
    h.plans.push({ action: "navigate", url: "https://mail.google.com/mail/?view=cm&to=amy%40y.com&body=badger#ferret", say: "" });
    await web();
    const plan = JSON.stringify(h.logs.filter((l) => l[1] === "plan"));
    expect(plan).toContain("mail.google.com/mail");
    for (const x of ["bob@x.com", "zebra", "walrus", "otter", "amy", "badger", "ferret"]) expect(plan, x).not.toContain(x);
  });
});
