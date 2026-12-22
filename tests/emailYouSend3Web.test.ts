// Email round 3 (last), web tasks and jobs: Q5 (only its own step is skipped), Q6 (a job never asks to send), Q6/Q7
// (the planner's short questions and its last words). Real webagent and jobs on a fake page. Builder never edits.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  dir: "",
  plans: [] as unknown[],
  clicks: [] as string[],
  snap: { url: "", focused: null as string | null, elements: [] as unknown[] },
  jobSteps: [] as { do: string; done_when: string }[],
  final: { complete: true, missing: [] as string[], summary: "Dinner is added." },
}));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  webActions: async () => {
    const next = h.plans.shift() ?? { action: "done", say: "", text: "Done." };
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
  call: async (cmd: string) => {
    if (cmd === "snapshot") return { tabId: 1, title: "t", total: 1, text: "", canvasHeavy: false, scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 0, zoom: 1 }, ...h.snap };
    if (cmd === "tabs") return [];
    if (cmd === "click") h.clicks.push("click");
    return {};
  },
}));
vi.mock("../src/main/hands", () => ({ activateApp: async () => {}, quitApp: async () => {} }));
vi.mock("../src/main/account", () => ({ backend: async () => null, account: () => ({ signedIn: false, email: "", guest: true }) }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {}, guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/profile", () => ({ getProfile: () => ({}), profileText: () => "" }));

h.dir = mkdtempSync(join(tmpdir(), "milo-email3-web-"));

import { startJob, type JobDeps } from "../src/main/jobs";
import { runWebTask } from "../src/main/webagent";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const CANT = "I can't write in your email this way. Tell me who it's for and what to say, and I'll open a draft for you.";
const GMAIL = "https://mail.google.com/mail/u/0/";
const SLACK = "https://app.slack.com/client/T1/C1";
beforeEach(() => {
  h.plans.length = 0;
  h.clicks.length = 0;
  h.final = { complete: true, missing: [], summary: "Dinner is added." };
  page(GMAIL);
});
function page(url: string) {
  h.snap = { url, focused: "1", elements: ["Message Body", "Send"].map((label, i) => ({ id: String(i + 1), tag: "div", role: "button", label, inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } })) };
}
let nth = 0;
const ABC = "abcdefghijklmnopqrstuvwxyz";
const fresh = () => `${ABC[Math.floor(nth / 26)]}${ABC[nth++ % 26]}q`;
const run = (task: string) => runWebTask(`${task} ${fresh()}`, [], () => {}, () => false, async () => {});

// ---- jobs ------------------------------------------------------------------------------------------------------------
type Out = { status?: string; text: string };
const job = async (steps: string[], out: (first: string) => Out = () => ({ status: "done", text: "Done." }), url = "https://example.com/", approved = false) => {
  const ran: string[] = [];
  const deps: JobDeps = {
    doTask: async (task) => {
      const first = task.split("\n")[0];
      ran.push(first);
      return { ok: true, ...out(first) };
    },
    look: async () => ({ pageText: "page", url }),
    emit: () => {},
    aborted: () => false,
    resetAbort: () => {},
  };
  h.jobSteps = steps.map((s) => ({ do: s, done_when: "it is done" }));
  const j = await startJob("do my errands", deps, { approved });
  return { j, ran };
};

describe("Q5: 'I can't write in your email' skips only its own step", () => {
  const STEPS = ["Reply to Sam's email", "Open the calendar and add dinner on Friday", "Open my notes"];
  const out = (first: string) => ({ status: "done", text: first === STEPS[0] ? CANT : "Added." });
  it.each([false, true])("the other steps go on, and the end says so (approved = %s)", async (approved) => {
    const { j, ran } = await job(STEPS, out, GMAIL, approved);
    expect(ran).toEqual(STEPS);
    expect(j.status).toBe("done");
    expect(j.steps.map((s) => s.status)).toEqual(["skipped", "done", "done"]);
    expect(j.summary?.startsWith("Dinner is added.")).toBe(true);
    expect(j.summary?.endsWith(CANT)).toBe(true);
  });
  it("in the middle of a job", async () => {
    const steps = ["Open my notes", "Forward the syllabus email to mom", "Open the calendar and add dinner on Friday"];
    const { j, ran } = await job(steps, (f) => ({ status: "done", text: f === steps[1] ? CANT : "Done." }), GMAIL);
    expect(ran).toEqual(steps);
    expect(j.steps.map((s) => s.status)).toEqual(["done", "skipped", "done"]);
    expect(j.summary?.endsWith(CANT)).toBe(true);
  });
  it("a final check that still wants the reply does not redo it", async () => {
    h.final = { complete: false, missing: ["Reply to Sam's email"], summary: "Dinner is added." };
    const { j, ran } = await job(STEPS, out, GMAIL);
    expect(ran).toEqual(STEPS);
    expect(j.status).toBe("done");
    expect(j.summary?.endsWith(CANT)).toBe(true);
  });
});

const SEND_ONLY = [
  "Click Send", "Send the email", "Send it", "Press Send in Gmail", "Hit the Send button", "Click the Send button to send the email",
  "Send the email to Sam",
];
describe("Q6: a job never asks permission to send an email", () => {
  const noAsk = (j: Awaited<ReturnType<typeof job>>["j"]) => {
    expect(j.question ?? "").toBe("");
    expect(j.status).toBe("done");
    expect(j.summary?.endsWith(LINE), j.summary).toBe(true);
    expect(h.clicks).toEqual([]);
  };
  const sent = (f: string) => ({ status: "done", text: /\bsend\b/i.test(f) && !/write|draft/i.test(f) ? LINE : "Done." });
  it.each(SEND_ONLY)("on a mail site: '%s'", async (s) => {
    noAsk((await job([s], sent, GMAIL)).j);
  });
  it.each(SEND_ONLY)("after writing the email in the same job: '%s'", async (s) => {
    noAsk((await job(["Write an email to Sam about Friday", s], sent)).j);
  });
  it("the steps after it still run", async () => {
    const steps = ["Draft an email to Sam about Friday", "Send the email", "Open the calendar and add dinner on Friday"];
    const { j, ran } = await job(steps, sent, GMAIL);
    expect(ran.at(-1)).toBe(steps[2]);
    noAsk(j);
  });
  it("PINS: a Slack message still asks", async () => {
    const { j } = await job(["Write a message to Sam in Slack", "Click Send"], undefined, SLACK);
    expect(j.status).toBe("needs_you");
  });
  it("PINS: a form's Submit still asks", async () => {
    const { j } = await job(["Submit the RSVP form"], undefined);
    expect(j.status).toBe("needs_you");
  });
});

// ---- Q6: the planner's short questions -------------------------------------------------------------------------------
const MAY = [
  "Send it?", "Send this to Sam?", "Good to send?", "Want this sent?", "Ready for me to send?", "Ready to send?", "Send now?", "Send the email?",
  "Send it now?", "OK to send?", "Shall I send it?", "Should I send this to Sam?", "Can I send it?", "Want me to send it?", "Should this be sent?",
  "Would you like it sent?", "The draft is written. Send it?", "Okay to send this email?",
];
const FACTS = [
  "Who should I send it to?", "Which address should I send it to?", "What should the email I send say?", "What subject do you want before I send it?",
  "Which Sam do you mean?", "What time should I say in the email?",
];
describe("Q6: a question about sending, in any short form, on a mail site", () => {
  const ask = async (url: string, q: string) => {
    page(url);
    h.plans.push({ action: "ask", text: q, say: "" });
    return run("look after the errand");
  };
  it.each(MAY)("'%s' becomes the line", async (q) => expect(await ask(GMAIL, q)).toMatchObject({ status: "done", text: LINE }));
  it.each(FACTS)("PINS: '%s' reaches the student", async (q) => expect(await ask(GMAIL, q)).toMatchObject({ status: "ask", text: q }));
  it.each(MAY)("PINS: '%s' on Slack is asked", async (q) => expect(await ask(SLACK, q)).toMatchObject({ status: "ask", text: q }));
});

// ---- Q7 --------------------------------------------------------------------------------------------------------------
const WRITES = [
  "reply to Sam's email saying yes", "respond to the dean's email", "forward the syllabus email to mom", "email Sam that I'm late",
  "write an email to Bob about the lab", "draft an email to the dean", "send an email to Sam saying hi",
];
const WORDS = ["I sent your email!", "All done.", "Done.", "I typed the reply. Just hit send whenever."];
describe("Q7: a web task that wrote an email on a mail site ends with the line", () => {
  it.each(WRITES.flatMap((t) => WORDS.map((w) => [t, w])))("'%s', planner says '%s'", async (task, words) => {
    h.plans.push({ action: "done", text: words, say: "" });
    expect(await run(task)).toMatchObject({ status: "done", text: LINE });
  });
  it.each(["open the second email", "delete the spam email", "check my inbox for the syllabus"])("PINS: '%s' keeps the planner's words", async (task) => {
    h.plans.push({ action: "done", text: "Here it is.", say: "" });
    expect(await run(task)).toMatchObject({ status: "done", text: "Here it is." });
  });
  it.each(["reply to Sam on Slack saying yes", "message Sam that I'm here"])("PINS: off a mail site '%s' keeps the planner's words", async (task) => {
    page(SLACK);
    h.plans.push({ action: "done", text: "Posted.", say: "" });
    expect(await run(task)).toMatchObject({ status: "done", text: "Posted." });
  });
});
