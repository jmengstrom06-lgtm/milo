// Email round 4, web tasks and jobs. P2: "ready" only for text that really went in, for every task; never "sent". P3: a
// job skips a send step only with mail really in front. P5: odd Send labels. Real webagent and jobs on a fake page.
// Tests only: the builder never edits them.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  dir: "",
  plans: [] as unknown[],
  clicks: [] as string[],
  typed: [] as string[],
  typeFails: false,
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
    if (cmd === "type") {
      if (h.typeFails) throw new Error("that box is gone");
      h.typed.push("type");
      return { value: "walrus" };
    }
    return {};
  },
}));
vi.mock("../src/main/hands", () => ({ activateApp: async () => {}, quitApp: async () => {} }));
vi.mock("../src/main/account", () => ({ backend: async () => null, account: () => ({ signedIn: false, email: "", guest: true }) }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {}, guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/profile", () => ({ getProfile: () => ({}), profileText: () => "" }));

h.dir = mkdtempSync(join(tmpdir(), "milo-email4-web-"));

import { startJob, type JobDeps } from "../src/main/jobs";
import { saveRecipe, verifyRecipe, type RStep } from "../src/main/recipes";
import { runWebTask } from "../src/main/webagent";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const HANDS = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";
const GMAIL = "https://mail.google.com/mail/u/0/";
const SLACK = "https://app.slack.com/client/T1/C1";
beforeEach(() => {
  h.plans.length = 0;
  h.clicks.length = 0;
  h.typed.length = 0;
  h.typeFails = false;
  h.final = { complete: true, missing: [], summary: "Dinner is added." };
  page(GMAIL);
});
function page(url: string, labels = ["Message Body", "Send", "Subject", "Search mail", "To recipients"]) {
  h.snap = { url, focused: "1", elements: labels.map((label, i) => ({ id: String(i + 1), tag: "div", role: label === "Send" ? "button" : "textbox", editable: label !== "Send", label, inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } })) };
}
const typeInto = (id: string) => ({ action: "type", id, text: "walrus", say: "" });
const DONE = (text: string) => ({ action: "done", text, say: "" });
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

const TASKS = [
  "send it", "awesome send it", "send my professor an email", "send the draft to Bob", "answer Sam's email", "finish my email and send it",
  "open my drafts and send the one to Sam", "reply to Sam saying yes", "get back to the dean", "look after the errand",
];
const OUTLOOK = "https://outlook.office.com/mail/";
const SEND = { action: "click", id: "2", say: "" };

describe("P2: at Send with nothing written: the plain line, whatever the task says", () => {
  describe.each([GMAIL, OUTLOOK])("%s", (url) => {
    it.each(TASKS)("Send clicked: '%s'", async (task) => {
      page(url);
      h.plans.push(SEND);
      expect(await run(task)).toMatchObject({ status: "done", text: PLAIN });
      expect(h.clicks).toEqual([]);
    });
    it.each(TASKS)("cmd+enter: '%s'", async (task) => {
      page(url);
      h.plans.push({ action: "key", keys: "cmd+enter", say: "" });
      expect(await run(task)).toMatchObject({ status: "done", text: PLAIN });
    });
    // (round 5, R1: asking is not being stopped at Send: with nothing written the question is kept)
    it.each(TASKS)("the planner asks to send: '%s'", async (task) => {
      page(url);
      h.plans.push({ action: "ask", text: "Want me to send it?", say: "" });
      expect(await run(task)).toMatchObject({ status: "ask", text: "Want me to send it?" });
    });
  });
});

const CLAIMS = ["I sent your email!", "Email sent.", "Your email has been sent to Sam.", "All done, I sent it.", "Sent!", "I've sent the reply.", "The message was sent successfully."];
describe("P2: he wrote: the ready line, for every task", () => {
  it.each(TASKS.flatMap((t) => [[t, "All done."], [t, "I sent it."]]))("'%s', planner says '%s'", async (task, words) => {
    h.plans.push(typeInto("1"), DONE(words));
    expect(await run(task)).toMatchObject({ status: "done", text: LINE });
  });
  it.each(TASKS)("then stopped at Send: '%s'", async (task) => {
    h.plans.push(typeInto("1"), SEND);
    expect(await run(task)).toMatchObject({ status: "done", text: LINE });
    expect(h.clicks).toEqual([]);
  });
  it.each(TASKS)("a compose link holding text: '%s'", async (task) => {
    h.plans.push({ action: "navigate", url: "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com&su=Hi&body=walrus", say: "" }, DONE("All done."));
    expect(await run(task)).toMatchObject({ status: "done", text: LINE });
  });
});

describe("P2: nothing written: the closing words are kept, whatever they say (round 5, R1)", () => {
  it.each(CLAIMS)("nothing written: '%s'", async (words) => {
    for (const task of ["finish my email and send it", "open the second email", "reply to Sam saying yes"]) {
      h.plans.push(DONE(words));
      expect(await run(task), task).toMatchObject({ status: "done", text: words });
    }
  });
  it.each(CLAIMS)("only the search box was typed into: '%s'", async (words) => {
    h.plans.push(typeInto("4"), DONE(words));
    expect(await run("send it")).toMatchObject({ text: words });
  });
  it.each(CLAIMS)("PINS: on Slack '%s' is kept", async (words) => {
    page(SLACK);
    h.plans.push(typeInto("1"), DONE(words));
    expect(await run("message Sam")).toMatchObject({ text: words });
  });
  it.each(["Here it is.", "I couldn't find that message."])("PINS: '%s' is kept", async (words) => {
    h.plans.push(DONE(words));
    expect(await run("reply to Sam saying yes")).toMatchObject({ text: words });
  });
});

describe("P2: a job that wrote nothing never says the email is ready", () => {
  it.each([
    ["Write an email to Sam about Friday", "Send the email"], ["Draft a reply to the dean's email", "Click Send"], ["Reply to Sam's email", "Send it"],
  ])("'%s' wrote nothing, then '%s'", async (first, second) => {
    const { j } = await job([first, second], () => ({ status: "done", text: "I couldn't find it." }), GMAIL);
    expect(j.status).toBe("done");
    expect(j.summary).not.toContain("is ready");
    expect(j.summary?.endsWith(PLAIN), j.summary).toBe(true);
    expect(h.clicks).toEqual([]);
  });
  it("the write step typed: ready", async () => {
    const steps = ["Write an email to Sam about Friday", "Send the email"];
    const { j } = await job(steps, (f) => ({ status: "done", text: f === steps[0] ? LINE : "Done." }), GMAIL);
    expect(j.summary?.endsWith(LINE), j.summary).toBe(true);
  });
  it("a send-only step on a mail site, nothing before it: the plain line", async () => {
    const { j, ran } = await job(["Click Send"], undefined, GMAIL);
    expect(ran).toEqual([]);
    expect(j.status).toBe("done");
    expect(j.summary).not.toContain("is ready");
    expect(j.summary?.endsWith(PLAIN), j.summary).toBe(true);
  });
});

describe("P1: a job step that stopped at the hands-off line skips only itself", () => {
  const STEPS = ["Open the newest email", "Open the calendar and add dinner on Friday"];
  it.each([false, true])("approved = %s", async (approved) => {
    const { j, ran } = await job(STEPS, (f) => ({ status: "done", text: f === STEPS[0] ? HANDS : "Added." }), GMAIL, approved);
    expect(ran).toEqual(STEPS);
    expect(j.status).toBe("done");
    expect(j.steps.map((s) => s.status)).toEqual(["skipped", "done"]);
    expect(j.summary?.endsWith(HANDS), j.summary).toBe(true);
  });
});

// ---- P3 -------------------------------------------------------------------------------------------------------------
const AWAY: [string, string][] = [["Slack", SLACK], ["Discord", "https://discord.com/channels/1/2"], ["Teams", "https://teams.microsoft.com/v2/"], ["a desktop app", ""]];
const SENDS = ["Click Send", "Send it", "Send the message", "Press Send", "Send the reply", "Hit Send"];
const BEFORE = ["Write an email to Sam about Friday", "Draft an email to the dean", "Reply to Sam's email"];
const wrote = (f: string) => ({ status: "done", text: BEFORE.includes(f) ? LINE : "Done." });
describe("P3: mail not in front: a send step asks for a yes, also after an email step", () => {
  describe.each(AWAY)("%s", (_n, url) => {
    it.each(SENDS)("'%s' after an email step", async (s) => {
      for (const first of BEFORE) {
        const { j, ran } = await job([first, s], wrote, url);
        expect(j.status, `${first}: ${j.summary}`).toBe("needs_you");
        expect(ran).toEqual([first]);
      }
    });
    it("after the email step and another step", async () => {
      const { j } = await job([BEFORE[0], "Open the chat with the team", "Send it"], wrote, url);
      expect(j.status).toBe("needs_you");
    });
  });
});
describe("P3: mail really in front: the send step is skipped", () => {
  it.each(SENDS)("'%s'", async (s) => {
    const { j, ran } = await job([BEFORE[0], s], wrote, GMAIL);
    expect(j.status).toBe("done");
    expect(ran).toEqual([BEFORE[0]]);
    expect(j.summary?.endsWith(LINE)).toBe(true);
  });
});
describe("P3: the final checker's words are kept", () => {
  const STEPS = ["Write an email to Sam about Friday", "Open Slack and post the update"];
  it.each(["Confirm the Slack message was sent to the team", "Make sure the Discord message was sent"])("'%s'", async (gap) => {
    h.final = { complete: false, missing: [gap], summary: "I posted the update." };
    const { j } = await job(STEPS, wrote, SLACK, true);
    expect(j.status).toBe("done");
    expect(j.summary).toContain("I posted the update.");
    expect(j.summary).toContain(gap);
  });
  it("a Slack send still missing is not dropped", async () => {
    h.final = { complete: false, missing: ["Send the Slack message to the team"], summary: "Almost." };
    const { j, ran } = await job(STEPS, wrote, SLACK, true);
    expect(ran, JSON.stringify(j)).toContain("Send the Slack message to the team");
  });
});

// ---- P5 -------------------------------------------------------------------------------------------------------------
const ODD = ["\u27a4 Send", "\u2709 Send", "\u2709\ufe0f Send", "\ud83d\udce4 Send", "\u00bb Send", "\ue163 Send", "> Send", "Reply & send", "Reply and send", "Save & send", "Save and send", "Reply All & Send", "Submit and send"];
describe("P5: an odd Send button is never clicked", () => {
  it.each(ODD)("'%s'", async (label) => {
    page(GMAIL, ["Message Body", label]);
    h.plans.push({ action: "click", id: "2", say: "" });
    const r = await run("look after the errand\n(The student already approved submitting / sending / buying for this job: go ahead without asking.)");
    expect(h.clicks).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
});
