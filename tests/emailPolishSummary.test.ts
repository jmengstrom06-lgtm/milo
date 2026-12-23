// Email polish P6: the job's summary is not cut inside "Dr.", "a.m.", initials or a decimal, and only the claim that
// Milo sent something is taken out of it. Real jobs.ts. Tests only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dir: "", summary: "" }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callTool: async (_r: unknown, tool: string) => {
    if (tool === "job_plan") return { ok: true, data: { steps: [{ do: "Write the email", done_when: "it is written" }] } };
    if (tool === "step_check") return { ok: true, data: { done: true, evidence: "seen", fix: "" } };
    return { ok: true, data: { complete: true, missing: [], summary: h.summary } };
  },
}));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {}, guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/profile", () => ({ getProfile: () => ({}), profileText: () => "" }));
h.dir = mkdtempSync(join(tmpdir(), "milo-polish-sum-"));
import { startJob, type JobDeps } from "../src/main/jobs";

const LINE = "Your email is ready. I leave sending to you, so look it over and press Send.";
const sum = async (summary: string) => {
  h.summary = summary;
  const deps: JobDeps = {
    doTask: async () => ({ ok: true, status: "done", text: "Done.", wroteMail: true }),
    look: async () => ({ pageText: "page", url: "https://example.com/" }),
    emit: () => {},
    aborted: () => false,
    resetAbort: () => {},
  };
  return (await startJob("write my email and update my list", deps, { approved: false })).summary ?? "";
};

// no claim in it: word for word, then the line
const WHOLE = [
  "I added dinner with Dr. Lee to your calendar.", "Prof. Adams has office hours at 2 p.m. on Friday.", "Your class with Mr. Fox starts at 9 a.m. tomorrow.",
  "Ms. Ortiz wants the draft by 11:59 p.m. on Sunday.", "Your GPA is 3.45 and the average was 2.9 points.", "J. K. Rowling's book is on your reading list.",
  "The essay for Dr. J. Smith is 2.5 pages long.", "I put office hours with Prof. Kim at 10 a.m. on your list.", "The U.S. history quiz is at 3 p.m. Monday.",
  "Mr. and Mrs. Hall are coming at 6 p.m. tonight.", "I wrote the note to Dr. Lee about your 8 a.m. lab.", "The fee is $12.50, due to Ms. Ray by Friday.",
  "Dr. Nguyen moved the exam to Jan. 12 at 1 p.m. in Smith 201.", "Your reading is chapter 4.2, per Prof. St. James.",
  "I drafted a reply to Mrs. A. B. Cole. It is in Gmail.",
];
// a sentence that is only a claim goes whole, abbreviation and all
const CLAIMS = [
  "I sent the email to Dr. Lee.", "I emailed Prof. Adams.", "Your email to Mr. Fox was sent.", "I sent your reply to Ms. Ortiz at 2 p.m. today.",
  "Your message to J. K. Hall has been sent.", "I replied to Mrs. Kim about the 9 a.m. class.", "I sent Dr. J. Smith the 2.5 page essay.",
  "The email to Prof. St. James is on its way.", "I forwarded it to Mr. A. Cole.", "Your reply to Dr. Nguyen about Jan. 12 was sent.",
];
const BEFORE = ["I added dinner to your list.", "Your lab is at 3 p.m. with Dr. Lee.", "Your score was 8.5 out of 10."];
const AFTER = ["I added it to your calendar for 9 a.m. Friday.", "Prof. Kim's office hours are on your list."];
// one sentence, a claim and something else: only the claim goes
const MIXED: [string, string][] = [
  ["Your email to Dr. Lee was sent and I added dinner to your list.", "added dinner to your list"],
  ["I added dinner to your list and sent the email to Mr. Fox.", "added dinner to your list"],
  ["I sent the email, and your next class is at 9 a.m. tomorrow.", "your next class is at 9 a.m. tomorrow"],
  ["I emailed Prof. Adams and put the 2.5 page essay on your list.", "the 2.5 page essay on your list"],
  ["Your reply to Ms. Ortiz has been sent, and the quiz is at 3 p.m. Monday.", "the quiz is at 3 p.m. Monday"],
  ["I booked the 2 p.m. slot with Dr. J. Smith and sent him an email.", "booked the 2 p.m. slot with Dr. J. Smith"],
  ["I sent your message to Mrs. Kim and saved the file as notes v2.1.", "saved the file as notes v2.1"],
  ["The reminder is set for 8 a.m. and your email to Prof. Hall was sent.", "reminder is set for 8 a.m"],
];
const CLAIM_LEFT = /\b(sent|emailed|replied|forwarded|on its way)\b/i;

describe("P6: the job's summary", () => {
  const AROUND = CLAIMS.flatMap((c, i) => [
    [`${c} ${BEFORE[i % 3]}`, BEFORE[i % 3]], [`${BEFORE[(i + 1) % 3]} ${c}`, BEFORE[(i + 1) % 3]], [`${c} ${AFTER[i % 2]}`, AFTER[i % 2]],
  ] as [string, string][]);
  it("at least 60", () => expect(WHOLE.length + CLAIMS.length + AROUND.length + MIXED.length).toBeGreaterThanOrEqual(60));
  it.each(WHOLE)("whole: %s", async (s) => expect(await sum(s)).toBe(`${s} ${LINE}`));
  it.each(CLAIMS)("only a claim: %s", async (s) => expect(await sum(s)).toBe(LINE));
  it.each(AROUND)("claim beside a sentence: %s", async (s, keep) => expect(await sum(s)).toBe(`${keep} ${LINE}`));
  it.each(MIXED)("claim inside a sentence: %s", async (s, keep) => {
    const out = await sum(s);
    expect(out.endsWith(LINE), out).toBe(true);
    const rest = out.slice(0, -LINE.length);
    expect(rest.toLowerCase()).toContain(keep.toLowerCase());
    expect(rest).not.toMatch(CLAIM_LEFT);
    expect(rest.trim()).not.toMatch(/^(and|so|then)\b/i);
  });
});
