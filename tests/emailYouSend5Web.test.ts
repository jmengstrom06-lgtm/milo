// Email round 5, web tasks and jobs. R1: Milo's own words about mail are used only when they are true. R2: Outlook's
// other pages are not mail. R3: Send in other languages. Real webagent and jobs on a fake page. Tests only.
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

h.dir = mkdtempSync(join(tmpdir(), "milo-email5-web-"));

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


const q = (text: string) => ({ action: "ask", text, say: "" });
const OUTLOOK = "https://outlook.office.com/mail/";

// ---- R1: read-only mail tasks keep the planner's words -----------------------------------------------------------------
// (what main says: a "done" is its text word for word, an "ask" is status "ask" with its text word for word)
const ANSWERS: [string, string][] = [
  ["open the email from Professor Lee and tell me what it says", "Professor Lee says: I sent the study guide to everyone, exam is Friday at 9 in Smith 201."],
  ["find the email from housing and tell me what they need", "Housing says your room form is missing. The form was sent to your school address, due Jan 5."],
  ["find the amazon email and tell me when my package comes", "Your package has shipped. It's on its way, arriving Tuesday."],
  ["open the email from mom", "Mom wrote: I sent you $50 for books."],
  ["what is the email from the registrar about", "The registrar says your transcript request was received. I've emailed you the receipt."],
  ["did my email to Dr Lee go through", "Yes, it was sent. It's in your Sent folder."],
  ["find what the syllabus email says about the final", "The final is 30% of the grade. It's out of 200 points."],
  ["find the verification code in my email", "The code is 482913. The email was sent 2 minutes ago."],
  ["open the last email from Bob", "Bob: I forwarded the lab data, can you finish section 3?"],
  ["what does the newest email say", "It's from Sarah: I sent it to the group chat, check there."],
  ["star the email from the dean", "Starred it."],
  ["archive the newsletters", "Archived 12 newsletters."],
  ["read me the email from my advisor", "Your advisor says: I replied to the registrar, you're cleared to enroll."],
  ["check for an email from UPS", "UPS says your package is on its way."],
  ["find the club email", "The message was sent to all members. Meeting is Monday at 7."],
  ["find the refund email", "It says your refund was sent."],
  ["search my inbox for the job offer", "Sent: Tuesday at 3 PM, from Acme. They want an answer by Friday."],
  ["open the email from Coach", "Coach wrote: Sending the schedule tonight."],
  ["what did Dr Kim email me", "Dr. Kim: I've sent your grade to D2L."],
  ["check the email about the RSVP", "The reply was sent by Dana: she can't make it."],
  ["find the reset link email", "The reset email has been sent, it arrived at 2:10."],
  ["see if Sam answered", "Sam replied that he is in. I found it at the top."],
  ["find the email with the zoom link", "Email sent Monday by Professor Ruiz: the Zoom link is in the second line."],
  ["look for the ticket email", "Your tickets are attached. The message was delivered Friday."],
  ["check whether the form reached housing", "I replied is not in this thread. The last message was sent by housing."],
  ["open the email from the library", "The library says: we emailed you twice about the overdue book."],
  ["open the scholarship email", "It's out! The scholarship list is in the attachment."],
];
const QUESTIONS = [
  "I found two from Lee. Want me to open the one sent Monday?",
  "Do you want the email Bob sent today or the older one?",
  "Is this the email you sent to Bob?",
  "Should I open the one you sent?",
  "There is one in your Sent folder. Open the sent one?",
  "Do you mean the message Dana sent last week?",
  "Want me to search the mail you've sent too?",
  "Should I delete the email you sent?",
  "I see a draft that was never sent. Want me to open it?",
  "Did you want the sent copy or the reply?",
  "Want me to send it?",
  "Should I press Send?",
];
const READ = "look in my mail for the thing";

describe("R1 (Chrome road): a task that only read or searched mail keeps its answer", () => {
  it("the lists are long enough", () => {
    expect(ANSWERS.length).toBeGreaterThanOrEqual(25);
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(10);
  });
  describe.each([GMAIL, OUTLOOK])("%s", (url) => {
    it.each(ANSWERS)("'%s'", async (task, words) => {
      page(url);
      h.plans.push(DONE(words));
      expect(await run(task)).toMatchObject({ status: "done", text: words });
    });
    it.each(QUESTIONS)("asks '%s'", async (words) => {
      page(url);
      h.plans.push(q(words));
      expect(await run(READ)).toMatchObject({ status: "ask", text: words });
    });
    it.each(ANSWERS.slice(0, 8))("after typing only in the search box: '%s'", async (task, words) => {
      page(url);
      h.plans.push(typeInto("4"), DONE(words));
      expect(await run(task)).toMatchObject({ status: "done", text: words });
    });
  });
});

describe("R1 (jobs): a read step's answer is saved, the step is done, the summary keeps it", () => {
  const STEPS = ["Open the email from Professor Lee and note what it says", "Add it to my list"];
  const readJob = async (first: ReturnType<typeof DONE>) => {
    const seen: string[] = [];
    const deps: JobDeps = {
      doTask: async (task) => {
        const line = task.split("\n")[0];
        seen.push(line);
        if (line !== STEPS[0]) return { ok: true, status: "done", text: "Added." };
        h.plans.push(first);
        return { ok: true, ...(await run(line)) };
      },
      look: async () => ({ pageText: "page", url: GMAIL }),
      emit: () => {},
      aborted: () => false,
      resetAbort: () => {},
    };
    h.jobSteps = STEPS.map((s) => ({ do: s, done_when: "it is done" }));
    const j = await startJob("check the email and add it to my list", deps, { approved: false });
    return { j, seen };
  };
  it.each(ANSWERS)("'%s'", async (_t, words) => {
    h.final = { complete: true, missing: [], summary: words };
    const { j, seen } = await readJob(DONE(words));
    expect(seen).toEqual(STEPS);
    expect(j.status).toBe("done");
    expect(j.steps.map((s) => s.status)).toEqual(["done", "done"]);
    expect((j.steps[0] as { found?: string }).found).toBe(words);
    expect(j.summary).toBe(words);
  });
  // (a question that reads as one about something risky stops the job and is put to the student, as on main)
  it.each(["Should I delete the email you sent?", "Want me to send it?", "Should I open the one you sent, or delete it?"])("a question in a job: '%s'", async (words) => {
    const { j } = await readJob(q(words) as never);
    expect(j.status).toBe("needs_you");
    expect(j.question).toBe(words);
  });
});

// ---- R1: when he did write -----------------------------------------------------------------------------------------------
const CLAIMS = ["I sent your email!", "Email sent.", "Your email has been sent to Sam.", "It's on its way.", "Sent!"];
const SEND_QS = ["Want me to send it?", "Send it?", "Should I send this to Sam?", "Ready to send?"];
const FACT_QS = [
  "Which Sam do you mean?",
  "What subject do you want?",
  "Should I mention the form you sent Monday?",
  "Do you want me to say you already sent the lab report?",
  "Is Bob's address the one you sent the invite to?",
];
const COMPOSE = "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com&su=Hi&body=walrus";
const WROTE: [string, unknown[]][] = [
  ["typed into the message", [typeInto("1")]],
  ["typed the subject", [typeInto("3")]],
  ["opened a compose link holding text", [{ action: "navigate", url: COMPOSE, say: "" }]],
];
describe("R1: he did write", () => {
  describe.each(WROTE)("%s", (_n, plan) => {
    it.each(CLAIMS)("'%s' becomes the ready line", async (words) => {
      h.plans.push(...plan, DONE(words));
      expect(await run("email Bob that I'm late")).toMatchObject({ status: "done", text: LINE });
    });
    it.each(SEND_QS)("'%s' becomes the ready line", async (words) => {
      h.plans.push(...plan, q(words));
      expect(await run("email Bob that I'm late")).toMatchObject({ status: "done", text: LINE });
    });
    it.each(FACT_QS)("'%s' reaches the student", async (words) => {
      h.plans.push(...plan, q(words));
      expect(await run("email Bob that I'm late")).toMatchObject({ status: "ask", text: words });
    });
  });
  it("then stopped at Send: ready", async () => {
    h.plans.push(typeInto("1"), { action: "click", id: "2", say: "" });
    expect(await run("reply to Sam")).toMatchObject({ status: "done", text: LINE });
    expect(h.clicks).toEqual([]);
  });
  it("stopped at Send with nothing written: the plain line", async () => {
    h.plans.push({ action: "click", id: "2", say: "" });
    expect(await run("send it")).toMatchObject({ status: "done", text: PLAIN });
    expect(h.clicks).toEqual([]);
  });
  it("in a job: write, then a send step: ready", async () => {
    const steps = ["Write an email to Sam about Friday", "Send the email"];
    const { j } = await job(steps, (f) => ({ status: "done", text: f === steps[0] ? LINE : "Done." }), GMAIL);
    expect(j.status).toBe("done");
    expect(j.summary?.endsWith(LINE), j.summary).toBe(true);
  });
});

// ---- R2: Outlook pages that are not mail, on the web road and in jobs --------------------------------------------------------
const NOT_MAIL = [
  "https://outlook.office.com/calendar/view/week", "https://outlook.office365.com/owa/calendar/TCUAdvising@tcu.edu/bookings/",
  "https://outlook.office.com/book/TCUAdvising@tcu.edu/", "https://outlook.office.com/bookwithme/user/abc", "https://outlook.office.com/bookings/",
  "https://outlook.live.com/people/0/", "https://outlook.office.com/Tasks", "https://outlook.office.com/files/", "https://outlook.office.com/todo/",
];
describe.each(NOT_MAIL)("R2: %s is not mail", (url) => {
  it("an approved Send is clicked", async () => {
    page(url, ["Message Body", "Send"]);
    h.plans.push({ action: "click", id: "2", say: "" }, DONE("Invite sent."));
    const r = await run("send the invite (student said yes)");
    expect(h.clicks).toEqual(["click"]);
    expect(r).toMatchObject({ status: "done", text: "Invite sent." });
  });
  it("its words are kept", async () => {
    page(url);
    h.plans.push(typeInto("1"), DONE("Booked. A confirmation email was sent."));
    expect(await run("book tuesday at 2")).toMatchObject({ text: "Booked. A confirmation email was sent." });
  });
  it("a job's send step asks for a yes", async () => {
    const { j } = await job(["Click Send"], undefined, url);
    expect(j.status).toBe("needs_you");
  });
});

// ---- R3: Send in other languages ----------------------------------------------------------------------------------------
const BRACKET = [
  "Enviar \u202a(\u2318Enter)\u202c", "Enviar \u202a(Ctrl-Enter)\u202c", "K\u00fcld\u00e9s (\u2318Enter)", "G\u1eedi (Ctrl-Enter)", "Odosla\u0165 (Ctrl+Enter)",
  "\u05e9\u05dc\u05d9\u05d7\u05d4 \u202a(\u2318Enter)\u202c", "G\u00f6nder (Ctrl+Enter)", "Kirim (\u2318Enter)",
];
const WORDS = ["Enviar", "Envoyer", "Senden", "Invia", "Verzenden", "Skicka", "Wy\u015blij", "\u041e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c", "\u53d1\u9001", "\u9001\u4fe1", "\ubcf4\ub0b4\uae30"];
const FOREIGN = [...BRACKET, ...WORDS, "\u27a4 Enviar", "Envoyer \u202a(\u2318Enter)\u202c", "\u9001\u4fe1 \u202a(\u2318Enter)\u202c"];
describe("R3: a Send in another language is never clicked on a mail site", () => {
  it.each(FOREIGN)("'%s', nothing written: the plain line", async (label) => {
    page(GMAIL, ["Message Body", label]);
    h.plans.push({ action: "click", id: "2", say: "" });
    const r = await run("look after the errand (student said yes)");
    expect(h.clicks).toEqual([]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it.each(WORDS)("'%s' after typing: the ready line", async (label) => {
    page(OUTLOOK, ["Message Body", label]);
    h.plans.push(typeInto("1"), { action: "click", id: "2", say: "" });
    expect(await run("reply to Sam (student said yes)")).toMatchObject({ status: "done", text: LINE });
    expect(h.clicks).toEqual([]);
  });
});
