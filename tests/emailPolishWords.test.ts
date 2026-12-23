// Email polish P7, P8, P9: the closing words on the Chrome road (real webagent), in screen mode (main.ts's doTask), in
// jobs (real jobs.ts), and what counts as writing an email (writesEmail, App's "send it"). Tests only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  dir: "",
  plans: [] as unknown[],
  snap: { url: "", focused: null as string | null, elements: [] as unknown[] },
  jobSteps: [] as { do: string; done_when: string }[],
}));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  webActions: async () => ({ ok: true, data: [h.plans.shift() ?? { action: "done", say: "", text: "Done." }] }),
  callTool: async (_r: unknown, tool: string) => {
    if (tool === "job_plan") return { ok: true, data: { steps: h.jobSteps } };
    if (tool === "step_check") return { ok: true, data: { done: true, evidence: "seen", fix: "" } };
    return { ok: true, data: { complete: true, missing: [], summary: "All set." } };
  },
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
h.dir = mkdtempSync(join(tmpdir(), "milo-polish-words-"));

import { startJob, type JobDeps } from "../src/main/jobs";
import { runWebTask } from "../src/main/webagent";
import { writesEmail } from "../src/renderer/commands";
import { mainScope } from "./emailYouSendMainScope";
import { flush, mount, pttLine, roads, setMode, settle } from "./emailYouSendHarness";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const GMAIL = "https://mail.google.com/mail/u/0/#inbox";
const COMPOSE = "https://mail.google.com/mail/?view=cm&fs=1&to=sam%40x.com&su=Hi&body=walrus";
const page = (url: string) => {
  h.snap = { url, focused: "1", elements: ["Message Body", "Send", "Subject", "Message"].map((label, i) => ({ id: String(i + 1), tag: "div", role: "textbox", editable: label !== "Send", label, inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } })) };
};
beforeEach(() => {
  h.plans.length = 0;
  page(GMAIL);
});
let nth = 0;
const ABC = "abcdefghijklmnopqrstuvwxyz";
const fresh = () => `${ABC[Math.floor(nth / 26)]}${ABC[nth++ % 26]}q`;
const run = (task: string) => runWebTask(`${task} ${fresh()}`, [], () => {}, () => false, async () => {});
const open = { action: "navigate", url: COMPOSE, say: "" };
const done = (text: string) => ({ action: "done", text, say: "" });
const ask = (text: string) => ({ action: "ask", text, say: "" });

/** main.ts's own doTask in screen mode, Gmail in front. */
const screen = async (task: string, rounds: unknown[]) => {
  let looks = 0;
  const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/"))) as Record<string, unknown>;
  const scope = mainScope({
    ...(await load("emailWho")),
    ...(await load("commit")),
    plan: () => ({ steps: [], rest: "" }),
    bridgeConnected: () => false,
    frontApp: async () => "Google Chrome",
    activeTab: async () => ({ url: GMAIL, title: "Inbox - Gmail" }),
    frontWindow: async () => ({ app: "Google Chrome", title: "Inbox - Gmail", frame: null }),
    captureScreen: async () => ({ ok: true, shot: { full: {}, pxPerPt: 1, bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 } } }),
    toJpeg: () => ({ b64: "", size: { width: 1440, height: 900 }, k: 1 }),
    nextActions: async () => ({ ok: true, data: [rounds[looks++] ?? done("Done.")] }),
    openUrl: async () => {},
    sleep: async () => {},
    bb: () => {},
    sendStep: () => {},
    did: () => "a1",
    overlay: null,
    globalShortcut: { register: () => {}, unregister: () => {} },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }) },
  });
  return (await (new Function("scope", "with (scope) { return (t) => doTask(t); }")(scope) as (t: string) => Promise<{ status?: string; text: string }>)(task));
};

// [task, the planner's last words, what of the answer must stay]
const READ_AND_WRITE: [string, string, string][] = [
  ["read Sam's last email, tell me what it says and reply that I'm in", "Sam says practice moved to Friday at 6. I wrote your reply.", "practice moved to Friday at 6"],
  ["what time is the exam in Prof. Kim's email? reply thanks", "The exam is at 9 a.m. in Smith 201.", "The exam is at 9 a.m. in Smith 201."],
  ["check what Dr. Lee asked for and email him that I'll bring it", "Dr. Lee asked for the signed form. I sent your reply.", "Dr. Lee asked for the signed form."],
  ["find the due date in the syllabus email and write mom about it", "It's due Jan. 12. Your email to mom is ready.", "It's due Jan. 12."],
  ["read the newest email and answer it", "Sam says the test is Friday, and I sent your reply.", "Sam says the test is Friday"],
];
const kept = (text: string, keep: string) => {
  expect(text).toContain(keep);
  expect(text.endsWith(LINE), text).toBe(true);
  expect(text).not.toMatch(/\bI sent\b/i);
};
describe("P7: a task that reads and writes keeps its answer, then the Send line", () => {
  it.each(READ_AND_WRITE)("Chrome road: %s", async (task, words, keep) => {
    h.plans.push(open, done(words));
    const r = await run(task);
    expect(r.status).toBe("done");
    kept(r.text!, keep);
  });
  it.each(READ_AND_WRITE)("screen mode: %s", async (task, words, keep) => {
    const r = await screen(task, [{ action: "open_url", url: COMPOSE, say: "" }, done(words)]);
    expect(r.status).toBe("done");
    kept(r.text, keep);
  });
  it("a job: the step is done once, keeps what was read, and the end has the line", async () => {
    let tries = 0;
    const deps: JobDeps = {
      doTask: async () => (tries++, { ok: true, status: "done", text: `Sam says practice moved to Friday. ${LINE}` }),
      look: async () => ({ pageText: "page", url: GMAIL }),
      emit: () => {},
      aborted: () => false,
      resetAbort: () => {},
    };
    h.jobSteps = [{ do: "Read Sam's email and write the reply", done_when: "it is written" }];
    const j = await startJob("answer Sam", deps, { approved: false });
    expect(tries).toBe(1);
    expect(j.steps[0].status).toBe("done");
    expect(j.steps[0].found).toContain("practice moved to Friday");
    expect(j.summary?.endsWith(LINE), j.summary).toBe(true);
  });
});

const SEND_UNSAID = [
  "Should I go ahead?", "Good to go?", "Want me to go ahead?", "Shall I go ahead?", "Should I go ahead now?", "Are we good to go?", "Is it good to go?",
  "Shall I proceed?", "Ready to go?", "OK to go ahead?", "Want me to fire it off?", "It looks ready. Should I go ahead?",
];
const FACTS = ["Which Sam do you mean?", "What subject should it have?", "Who else should be on it?"];
describe("P8: asking to send without the word is never asked at an email", () => {
  it.each(SEND_UNSAID)("Chrome road: '%s'", async (q) => {
    h.plans.push(open, ask(q));
    expect(await run("email Sam that I'm late")).toMatchObject({ status: "done", text: LINE });
  });
  it.each(SEND_UNSAID)("screen mode: '%s'", async (q) => {
    expect(await screen("email Sam that I'm late", [{ action: "open_url", url: COMPOSE, say: "" }, ask(q)])).toMatchObject({ status: "done", text: LINE });
  });
  it.each(SEND_UNSAID)("a later step of a job: '%s'", async (q) => {
    const deps: JobDeps = {
      doTask: async (t) => (/^Write/.test(t) ? { ok: true, status: "done", text: LINE, wroteMail: true } : { ok: true, status: "ask", text: q }),
      look: async () => ({ pageText: "page", url: GMAIL }),
      mailInFront: async () => true,
      emit: () => {},
      aborted: () => false,
      resetAbort: () => {},
    } as JobDeps;
    h.jobSteps = ["Write an email to Sam", "Check the draft looks right"].map((s) => ({ do: s, done_when: "it is done" }));
    const j = await startJob("email Sam", deps, { approved: false });
    expect(j.status, j.question).toBe("done");
    expect(j.summary?.endsWith(LINE), j.summary).toBe(true);
  });
  it.each(FACTS)("PINS: a question that needs a fact still reaches the student: '%s'", async (q) => {
    h.plans.push(open, ask(q));
    expect(await run("email Sam that I'm late")).toMatchObject({ status: "ask", text: q });
  });
  it("PINS: nothing written: 'Should I go ahead?' stays", async () => {
    h.plans.push(ask("Should I go ahead?"));
    expect(await run("look for Sam's email")).toMatchObject({ status: "ask", text: "Should I go ahead?" });
  });
});

const SETTINGS_TASKS = [
  "turn on my Gmail vacation responder saying I'm away until Monday", "set up a vacation responder in Gmail", "set my Gmail vacation responder to say I'm out this week",
  "turn off my Gmail vacation responder", "change the vacation responder in my Gmail to say I'm back Friday", "turn on the email vacation responder saying I'm on break",
  "set an automatic reply in my email saying I'm away", "turn on out of office in Gmail saying I'm gone", "turn off email notifications in Gmail",
  "open Gmail settings and change my email signature", "change my email settings so replies go to the top",
];
const SETTINGS_PAGES = [
  "https://mail.google.com/mail/u/0/#settings/general", "https://mail.google.com/mail/u/1/#settings/accounts",
  "https://outlook.office.com/mail/options/accounts/automaticReplies",
];
describe("P9: the vacation responder and mail settings are not writing an email", () => {
  it.each(SETTINGS_TASKS)("writesEmail: no for '%s'", (t) => expect(writesEmail(t)).toBe(false));
  it.each(["email Bob that my vacation starts Friday", "write an email to Sam about the Gmail settings", "reply to Sam's email"])("PINS: writesEmail: yes for '%s'", (t) => expect(writesEmail(t)).toBe(true));
  it.each(SETTINGS_PAGES)("typing in %s gives no ready line", async (url) => {
    for (const id of ["3", "4"]) {
      h.plans.length = 0;
      page(url);
      // (round 2, G1: the settings page holds only the responder's own boxes, no compose window)
      h.snap.elements = (h.snap.elements as { label: string }[]).filter((e) => e.label === "Subject" || e.label === "Message");
      h.plans.push({ action: "type", id, text: "walrus", say: "" }, done("Your vacation responder is on."));
      expect(await run("turn on my vacation responder")).toMatchObject({ status: "done", text: "Your vacation responder is on." });
    }
  });
  it("PINS: typing in a compose still gives the line", async () => {
    h.plans.push({ action: "type", id: "1", text: "walrus", say: "" }, done("Done."));
    expect(await run("email Sam that I'm late")).toMatchObject({ text: LINE });
  });
  describe("App: 'send it' after it", () => {
    afterEach(() => void vi.useRealTimers());
    it.each(SETTINGS_TASKS.slice(0, 4))("'%s' left no email to speak of", async (cmd) => {
      const w = await mount();
      w.env.isFrustrated = () => false;
      w.env.say = async (...args: unknown[]) => void w.log.push({ what: "say", args });
      w.env.lastCommand.current = cmd;
      w.env.lastCommandAt.current = Date.now();
      w.env.lastCommandSure.current = true;
      w.env.lastRun.current = { text: cmd, at: Date.now(), sure: true };
      await vi.advanceTimersByTimeAsync(6_000);
      await setMode(w.e, "once", { auto: true });
      await flush();
      await pttLine(w, "send it", 0);
      await settle(w);
      await flush();
      expect(w.calls("say").map((a) => String(a[0])), roads(w)).not.toContain("I don't have an email ready. Tell me who it's for and what to say.");
    });
  });
});
