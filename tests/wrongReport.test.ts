// "Milo got this wrong": masking, consent gate, size limits, rate limit, the phrase, and reports -> draft tests.
// The table's row-level security is tested on a real Postgres in tests/wrongReportsSql.test.ts.
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PREFS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wr-prefs-"));
vi.mock("electron", () => ({ app: { getPath: () => PREFS_DIR } }));

import { prefs, setPrefs } from "../src/main/prefs";
import {
  buildReport,
  CONSENT_TEXT,
  deleteWrongReport,
  exchangeToReport,
  noteAsk,
  noteReply,
  PREVIEW_NOTE,
  previewReport,
  readCapped,
  REPLY_WINDOW_MS,
  REPORT_MAX_BYTES,
  fingerprint,
  listWrongReports,
  oneLine,
  rateDecision,
  redact,
  REPORT_LIMITS,
  REPORT_RATE,
  sendWrongReport,
  validateReportBody,
  wrongPhrase,
  type ReportDeps,
} from "../src/main/wrongReport";
import { draftFor, groupReports, literal, mergeDraft, parseExport, suiteFor, type ReportRow } from "../evals/regressions/convert";
import { approvedCases, approvedProblem, classesRegressions, REGRESSIONS_DIR, routerRegressions, studentRegressions } from "../evals/regressions/load";
import { writeDrafts } from "../tools/reports-to-tests";

const ROOT = path.join(__dirname, "..");

describe("one copy of the rules on both sides", () => {
  it("backend/milo/reportCore.ts is byte-for-byte src/main/reportCore.ts", () => {
    const app = fs.readFileSync(path.join(ROOT, "src/main/reportCore.ts"), "utf8");
    const server = fs.readFileSync(path.join(ROOT, "backend/milo/reportCore.ts"), "utf8");
    expect(server).toBe(app);
    expect(app).not.toMatch(/^import /m); // Supabase bundles only the function folder: the core imports nothing
  });
  it("the migration uses the same limits and rate as the code", () => {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261202000000_wrong_reports.sql"), "utf8");
    expect(sql).toContain(`char_length(student_text) between 1 and ${REPORT_LIMITS.student}`);
    expect(sql).toContain(`char_length(milo_text) between 1 and ${REPORT_LIMITS.milo}`);
    expect(sql).toContain(`char_length(correction) between 1 and ${REPORT_LIMITS.correction}`);
    expect(sql).toContain(`n_burst >= ${REPORT_RATE.burst} or n_day >= ${REPORT_RATE.day}`);
    expect(sql).toContain(`interval '${REPORT_RATE.burstMinutes} minutes'`);
  });
  it("the backend routes run as the student (row-level security), never the service role", () => {
    const src = fs.readFileSync(path.join(ROOT, "backend/milo/index.ts"), "utf8");
    const routes = src.slice(src.indexOf("async function report("), src.indexOf("async function usage("));
    expect(routes).toContain("asStudent(token)");
    expect(routes).not.toMatch(/\badmin\./);
    expect(src).toMatch(/case "report": return await report\(req, token\)/);
    expect(routes).toContain("readCapped(req.body, REPORT_MAX_BYTES)"); // capped read, never req.text()/req.json()
    expect(routes.slice(0, routes.indexOf("async function reports("))).not.toMatch(/req\.(text|json|arrayBuffer)\(/);
    expect(routes).toContain('rpc("wrong_report_times")'); // rate from the append-only log
  });
});

describe("redaction (before anything is sent)", () => {
  const masked = (s: string) => redact(s).text;
  it("masks emails", () => {
    expect(masked("email me at jake.e@tcu.edu or J_Doe+x@gmail.com")).toBe("email me at [email] or [email]");
  });
  it("masks phone numbers in the usual forms", () => {
    for (const p of ["817-555-0142", "(817) 555-0142", "817.555.0142", "+1 817 555 0142", "8175550142"]) {
      expect(masked(`call ${p} now`), p).not.toMatch(/555|0142/);
    }
  });
  it("masks student IDs, labeled or bare, and SSN-style numbers", () => {
    expect(masked("my student ID is 109876543")).toBe("my student ID is [id]");
    expect(masked("TCU ID: A1234567")).toBe("TCU ID: [id]");
    expect(masked("id# 7654321 please")).toBe("id# [id] please");
    expect(masked("it's 109876543")).toBe("it's [id]");
    expect(masked("ssn 123-45-6789")).toBe("ssn [id]");
  });
  it("masks spelled-out and disguised ones too (review findings)", () => {
    const cases: [string, string][] = [
      ["email me at gmail dot com", "email [email]"],
      ["jake [at] tcu (dot) edu", "[email]"],
      ["kid (at) school.edu", "[email]"],
      ["kid {at} tcu {dot} edu", "[email]"],
      ["kid\uFF20tcu\u3002edu", "[email]"], // fullwidth at sign, ideographic full stop
      ["call 8 1 7 5 5 5 0 1 4 2", "call [phone]"],
      ["\uFF18\uFF11\uFF17\uFF15\uFF15\uFF15\uFF10\uFF11\uFF14\uFF12", "[phone]"], // fullwidth digits
      ["ssn 123 45 6789", "ssn [id]"],
      ["it's 123456789012", "it's [id]"], // 11+ digits
      ["acct 1234 5678 90", "acct [phone]"],
      ["817-555-01 42", "[phone]"],
    ];
    for (const [input, want] of cases) expect(masked(input), input).toBe(want);
  });
  it("leaves ordinary school numbers alone", () => {
    for (const s of ["my grade is 86.4%", "pi is 3.14159265", "the answer is 1,000,000", "Chapter 11 quiz at 11:59 PM", "due 2026-12-03", "due 12-03-2026", "page 123456", "x = 0.0001234567", "scores 90 85 77 92", "WWI was 1914-1918", "Exam 2: 91 out of 100", "I looked at the dot product", "I meet at noon"]) {
      expect(redact(s), s).toEqual({ text: s, count: 0 });
    }
  });
  it("counts what it masked", () => {
    expect(redact("a@b.co and 817-555-0142 and student id 1234567").count).toBe(3);
  });
});

describe("the report payload", () => {
  const base = { student: "what's my stats grade? email me at kid@tcu.edu", milo: "You have a 72%. Call 817-555-0142.", correction: "it's 86.4%\n(check D2L)", version: "0.2.140", feature: "classes", askedAt: Date.now() - 5000, answeredAt: Date.now() - 1000 };
  it("carries only the flagged exchange, masked, and nothing else", () => {
    const r = buildReport({ ...base, screenshot: "data:image/png;base64,AAAA", grades: [{ x: 1 }], email: "kid@tcu.edu", name: "Kid" } as Parameters<typeof buildReport>[0]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.payload).sort()).toEqual(["answered_at", "app_version", "asked_at", "correction", "feature", "fingerprint", "milo_text", "redactions", "student_text"]);
    expect(r.payload.student_text).toBe("what's my stats grade? email me at [email]");
    expect(r.payload.milo_text).toBe("You have a 72%. Call [phone].");
    expect(r.payload.correction).toBe("it's 86.4% (check D2L)"); // one line
    expect(r.payload.redactions).toBe(2);
    expect(JSON.stringify(r.payload)).not.toMatch(/tcu\.edu|0142|base64|Kid/);
  });
  it("trims to the limits and needs both sides of the exchange", () => {
    const r = buildReport({ student: "q".repeat(5000), milo: "m".repeat(9000), correction: "c".repeat(900) });
    expect(r.ok && r.payload.student_text.length).toBe(REPORT_LIMITS.student);
    expect(r.ok && r.payload.milo_text.length).toBe(REPORT_LIMITS.milo);
    expect(r.ok && r.payload.correction!.length).toBe(REPORT_LIMITS.correction);
    expect(buildReport({ student: "hi", milo: "  " })).toEqual({ ok: false, error: "no_reply" });
    expect(buildReport({ student: "", milo: "yo" })).toEqual({ ok: false, error: "no_message" });
  });
  it("keeps labels tame and times sane", () => {
    const r = buildReport({ student: "a", milo: "b", version: "0.2.1; drop table", feature: "<script>", askedAt: "not a date", answeredAt: 0 });
    expect(r.ok && r.payload.app_version).toBe("0.2.1 drop table");
    expect(r.ok && r.payload.feature).toBe("script");
    expect(r.ok && r.payload.asked_at).toBeNull();
    expect(r.ok && r.payload.answered_at).toBeNull();
    expect(oneLine("   ")).toBeNull();
  });
  it("gives the same fingerprint to the same mistake, whatever the spacing or case", () => {
    expect(fingerprint("What's my grade?", "You have 72%")).toBe(fingerprint("whats my   GRADE", "you have 72 %"));
    expect(fingerprint("What's my grade?", "You have 72%")).not.toBe(fingerprint("What's my grade?", "You have 86%"));
    expect(fingerprint("a", "b")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("server-side body check (payload limits)", () => {
  const ok = { student_text: "q", milo_text: "m", correction: "c", app_version: "1", feature: "chat" };
  it("rejects oversize bodies and fields instead of trimming", () => {
    expect(validateReportBody("x".repeat(REPORT_LIMITS.body + 1))).toMatchObject({ ok: false, status: 413 });
    expect(validateReportBody(JSON.stringify({ ...ok, student_text: "q".repeat(REPORT_LIMITS.student + 1) }))).toMatchObject({ ok: false, status: 413 });
    expect(validateReportBody(JSON.stringify({ ...ok, milo_text: "m".repeat(REPORT_LIMITS.milo + 1) }))).toMatchObject({ ok: false, status: 413 });
    expect(validateReportBody(JSON.stringify({ ...ok, correction: "c".repeat(REPORT_LIMITS.correction + 1) }))).toMatchObject({ ok: false, status: 413 });
  });
  it("rejects junk", () => {
    expect(validateReportBody("")).toMatchObject({ ok: false, status: 400 });
    expect(validateReportBody("{nope")).toMatchObject({ ok: false, status: 400, error: "bad_json" });
    expect(validateReportBody("[1,2]")).toMatchObject({ ok: false, status: 400 });
    expect(validateReportBody(JSON.stringify({ student_text: "q" }))).toMatchObject({ ok: false, error: "no_reply" });
  });
  it("masks again and drops fields the app should never send", () => {
    const r = validateReportBody(JSON.stringify({ ...ok, student_text: "I'm kid@tcu.edu", user_id: "someone-else", status: "fixed", screenshot: "AAAA" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.student_text).toBe("I'm [email]");
    expect(r.payload).not.toHaveProperty("user_id");
    expect(r.payload).not.toHaveProperty("status");
    expect(r.payload).not.toHaveProperty("screenshot");
  });
});

describe("rate limit", () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const min = 60e3;
  it(`allows ${REPORT_RATE.burst} in ${REPORT_RATE.burstMinutes} minutes, then waits`, () => {
    const four = [1, 2, 3, 4].map((i) => now - i * min);
    expect(rateDecision(four, now)).toEqual({ ok: true });
    const five = [...four, now - 9 * min];
    const r = rateDecision(five, now);
    expect(r).toMatchObject({ ok: false, why: "burst" });
    expect(!r.ok && r.retryMinutes).toBe(1); // the oldest of the five leaves the window in a minute
  });
  it(`allows ${REPORT_RATE.day} a day, spread out`, () => {
    const spread = Array.from({ length: REPORT_RATE.day - 1 }, (_, i) => now - (i + 1) * 40 * min);
    expect(rateDecision(spread, now)).toEqual({ ok: true });
    expect(rateDecision([...spread, now - 30 * min], now)).toMatchObject({ ok: false, why: "day" });
  });
  it("forgets reports older than a day", () => {
    expect(rateDecision(Array.from({ length: 100 }, (_, i) => now - 25 * 3600e3 - i * min), now)).toEqual({ ok: true });
  });
});

describe("consent gate", () => {
  const deps = (consented: boolean, reply: { status: number; data: any } | null = { status: 200, data: { ok: true, id: "11111111-1111-1111-1111-111111111111" } }) => {
    const post = vi.fn(async () => reply);
    return { post, d: { consented: () => consented, version: "0.2.140", post } as ReportDeps };
  };
  const input = { student: "what's due tomorrow", milo: "Nothing is due. Call me at 817-555-0142", correction: "Essay 2 is due", feature: "classes" };

  it("sends nothing at all before the student says yes", async () => {
    const { post, d } = deps(false);
    const r = await sendWrongReport(input, d);
    expect(r).toMatchObject({ ok: false, needConsent: true });
    expect(post).not.toHaveBeenCalled();
  });
  it("after yes, sends one masked report", async () => {
    const { post, d } = deps(true);
    const r = await sendWrongReport(input, d);
    expect(r.ok).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    const [route, body] = post.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(route).toBe("report");
    expect(body.milo_text).toBe("Nothing is due. Call me at [phone]");
    expect(body.app_version).toBe("0.2.140");
    expect(body.feature).toBe("classes");
  });
  it("says plainly when it couldn't send or hit the limit", async () => {
    expect((await sendWrongReport(input, deps(true, null).d)).ok).toBe(false);
    expect(await sendWrongReport(input, deps(true, { status: 429, data: { text: "Try again in 3 minutes." } }).d)).toMatchObject({ ok: false, text: "Try again in 3 minutes." });
    expect((await sendWrongReport({ student: "x", milo: "" }, deps(true).d)).ok).toBe(false);
  });
  it("the consent and the preview note promise only what is true", () => {
    const all = CONSENT_TEXT.join(" ");
    expect(all).toMatch(/send this conversation snippet to Milo's team/i);
    expect(all).toMatch(/only your message, Milo's reply and your note/i);
    for (const t of [all, PREVIEW_NOTE]) {
      expect(t).toMatch(/Milo tries to hide emails, phone numbers and ID numbers/);
      expect(t).toMatch(/Check the preview/);
      expect(t).toMatch(/can include grades or names/);
      expect(t).not.toMatch(/\bnever\b|are hidden|hidden first|\bwithout\b/i); // no promise the masking can't keep
      expect(t).not.toMatch(/—/);
    }
    expect(all).toMatch(/delete/i);
  });
  it("the preview is exactly what is sent", async () => {
    const { post, d } = deps(true);
    const full = { ...input, milo: "m".repeat(1200) + " call 817-555-0142", askedAt: Date.now() - 9000, answeredAt: Date.now() - 2000 };
    await sendWrongReport(full, d);
    const [, body] = post.mock.calls[0] as unknown as [string, unknown];
    expect(previewReport(full, d.version)).toEqual(body);
    expect((body as { milo_text: string }).milo_text.length).toBeGreaterThan(1200); // not cut for display
  });
  it("the yes is saved on this Mac and can be taken back", () => {
    expect(prefs().reportConsent).toBe(0);
    expect(setPrefs({ reportConsent: 1764680000000 }).reportConsent).toBe(1764680000000);
    expect(setPrefs({ reportConsent: -5 }).reportConsent).toBe(1764680000000);
    expect(setPrefs({ reportConsent: 0 }).reportConsent).toBe(0);
  });
  it("lists and deletes only through the student's own routes", async () => {
    const { post, d } = deps(true, { status: 200, data: { reports: [{ id: "a" }] } });
    expect(await listWrongReports(d)).toMatchObject({ ok: true, reports: [{ id: "a" }] });
    expect(post).toHaveBeenLastCalledWith("reports", {});
    expect(await deleteWrongReport("../../etc", d)).toMatchObject({ ok: false });
    expect(post).toHaveBeenCalledTimes(1);
    await deleteWrongReport("11111111-1111-1111-1111-111111111111", d);
    expect(post).toHaveBeenLastCalledWith("report-delete", { id: "11111111-1111-1111-1111-111111111111" });
  });
});

describe("reading a request body with a hard cap", () => {
  const stream = (chunks: string[], onCancel = () => {}) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const x of chunks) c.enqueue(new TextEncoder().encode(x));
        c.close();
      },
      cancel: onCancel,
    });
  it("reads a normal body", async () => {
    expect(await readCapped(stream(['{"a":', '"b"}']), REPORT_MAX_BYTES)).toBe('{"a":"b"}');
    expect(await readCapped(null, 10)).toBe("");
    expect(await readCapped(new Request("http://x", { method: "POST", body: "héllo" }).body, 6)).toBe("héllo"); // bytes, not chars
  });
  it("stops at the cap even when chunked with no content-length", async () => {
    const cancel = vi.fn();
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(10_000));
      },
      cancel,
    });
    expect(await readCapped(endless, REPORT_MAX_BYTES)).toBeNull();
    expect(pulled).toBeLessThan(10);
    expect(cancel).toHaveBeenCalled();
    expect(await readCapped(stream(["x".repeat(REPORT_MAX_BYTES), "y"]), REPORT_MAX_BYTES)).toBeNull();
  });
});

describe("which exchange \"that's wrong\" reports", () => {
  const t0 = Date.UTC(2026, 11, 2, 15);
  it("Milo's answer to the student's last request, not a 'let me look' before it", () => {
    let t = noteAsk([], "what's my stats grade", t0);
    t = noteReply(t, "Let me check D2L…", t0 + 1000, "classes");
    t = noteReply(t, "You have a 72%.", t0 + 4000, "classes");
    t = noteAsk(t, "that's wrong", t0 + 9000);
    t = noteReply(t, "Sorry about that. Check it and hit send.", t0 + 9500, "classes", true);
    expect(exchangeToReport(t)).toEqual({ student: "what's my stats grade", milo: "You have a 72%.", feature: "classes", askedAt: t0, answeredAt: t0 + 4000 });
  });
  it("never a 'Thanks, sent' or a heads-up Milo started himself", () => {
    let t = noteAsk([], "explain mitosis", t0);
    t = noteReply(t, "Mitosis makes 4 cells.", t0 + 3000, "chat");
    t = noteReply(t, "Thanks. Sent to Milo's team so I get it right next time.", t0 + 60e3, "chat", true); // report card (button)
    t = noteReply(t, "Heads up: Essay 2 is due tomorrow.", t0 + 120e3, "chat", true); // nudge
    t = noteAsk(t, "you got that wrong", t0 + 130e3);
    expect(exchangeToReport(t)?.milo).toBe("Mitosis makes 4 cells.");
  });
  it("saying it twice still reports the same answer, not Milo's 'sorry'", () => {
    let t = noteAsk([], "whats due tomorrow", t0);
    t = noteReply(t, "Nothing is due.", t0 + 2000, "classes");
    t = noteAsk(t, "that's wrong", t0 + 5000);
    t = noteReply(t, "Sorry about that.", t0 + 5500, "classes"); // even if not marked aside
    t = noteAsk(t, "that's not right", t0 + 9000);
    expect(exchangeToReport(t)).toMatchObject({ student: "whats due tomorrow", milo: "Nothing is due." });
  });
  it("nothing to report when the last request got no answer, or the line came much later", () => {
    let t = noteAsk([], "open my notes", t0);
    t = noteAsk(t, "that's wrong", t0 + 2000);
    expect(exchangeToReport(t)).toBeNull();
    let u = noteAsk([], "quiz me", t0);
    u = noteReply(u, "Here's a fact I noticed.", t0 + REPLY_WINDOW_MS + 1, "chat");
    u = noteAsk(u, "that's wrong", t0 + REPLY_WINDOW_MS + 5000);
    expect(exchangeToReport(u)).toBeNull();
  });
});

describe('"that\'s wrong" (voice or typed)', () => {
  it("opens a report, with what they said it should be", () => {
    expect(wrongPhrase("that's wrong")).toEqual({ correction: "" });
    expect(wrongPhrase("That is not right.")).toEqual({ correction: "" });
    expect(wrongPhrase("you got that wrong")).toEqual({ correction: "" });
    expect(wrongPhrase("Milo got this wrong")).toEqual({ correction: "" });
    expect(wrongPhrase("no, that's incorrect, it should be 86.4 percent")).toEqual({ correction: "86.4 percent" });
    expect(wrongPhrase("you got it wrong. The answer is Essay 2.")).toEqual({ correction: "Essay 2" });
    expect(wrongPhrase("that’s wrong, it's due Friday")).toEqual({ correction: "due Friday" });
  });
  it("leaves other sentences alone", () => {
    for (const s of ["that was wrong", "what's wrong with my code", "is that wrong?", "number 4 is wrong", "the wrong class", "explain why this is wrong in my essay", "wrong"]) {
      expect(wrongPhrase(s), s).toBeNull();
    }
  });
});

describe("reports -> draft regression cases", () => {
  const row = (id: string, over: Partial<ReportRow> = {}): ReportRow => ({
    id,
    created_at: `2026-12-02T0${id.length % 9}:00:00Z`,
    student_text: "what's my grade in stats",
    milo_text: "You have a 72%.",
    correction: "86.4%",
    feature: "classes",
    app_version: "0.2.140",
    ...over,
  });

  it("sends each feature to the bench that would catch it", () => {
    expect(suiteFor("classes")).toBe("classes");
    expect(suiteFor("week")).toBe("classes");
    expect(suiteFor("task")).toBe("router");
    expect(suiteFor("kit")).toBe("router");
    expect(suiteFor("chat")).toBe("student");
    expect(suiteFor("paper")).toBe("student");
    expect(suiteFor(null)).toBe("student");
  });
  it("groups duplicates: same words and reply, or the same ask to the same feature", () => {
    const g = groupReports([
      row("a"),
      row("bb", { student_text: "Whats my grade in STATS?" }), // same mistake, other spelling
      row("ccc", { milo_text: "You have a 70%." }), // same ask, other wrong reply
      row("dddd", { student_text: "open chrome", milo_text: "Opened Safari.", feature: "task", correction: null }),
      { ...row("e"), milo_text: "" }, // junk row skipped
    ]);
    expect(g.map((x) => [x.suite, x.rows.map((r) => r.id).sort()])).toEqual([
      ["classes", ["a", "bb", "ccc"]],
      ["router", ["dddd"]],
    ]);
  });
  it("writes each suite's case shape, marked needs_review, with TODOs only a person can fill", () => {
    const [classes, router, student] = groupReports([
      row("a"),
      row("bb", { student_text: "open my notes", milo_text: "Opened Notes.app", feature: "task" }),
      row("ccc", { student_text: "explain mitosis", milo_text: "Mitosis makes 4 cells.", feature: "chat", correction: "2 identical cells" }),
    ]).map(draftFor);
    for (const d of [classes, router, student]) {
      expect(d.status).toBe("needs_review");
      expect(d.review.join(" ")).toMatch(/FAKE data/);
    }
    expect(classes.case).toMatchObject({ ask: "what's my grade in stats", snap: "ALL", expect: { says: ["86\\.4%"] } });
    expect(router.case).toMatchObject({ say: "open my notes", expect: { kind: expect.stringContaining("TODO") } });
    expect(student.case).toMatchObject({ opener: "explain mitosis", start: { d2l: "/d2l/home" }, expect: { answers: [{ re: "2 identical cells", what: "2 identical cells" }] } });
    expect(JSON.stringify(student.case)).toContain("TODO");
    expect(new RegExp(literal("a+b (c)?"), "i").test("A+B (C)?")).toBe(true);
  });
  it("masks again in the draft (an old row may predate the app's masking)", () => {
    const d = draftFor(groupReports([row("a", { student_text: "I'm kid@tcu.edu, ID 109876543, what's my grade", correction: "text 817-555-0142" })])[0]);
    expect(JSON.stringify(d)).not.toMatch(/tcu\.edu|109876543|0142/);
  });
  it("adds new reports of the same mistake to the existing draft", () => {
    const d1 = draftFor(groupReports([row("a")])[0]);
    const d2 = draftFor(groupReports([row("bb", { correction: "86.4 percent", created_at: "2026-12-09T00:00:00Z" })])[0]);
    const m = mergeDraft(d1, d2);
    expect(m.reports).toEqual(["a", "bb"]);
    expect(m.count).toBe(2);
    expect(m.evidence.corrections).toEqual(["86.4%", "86.4 percent"]);
    expect(m.lastSeen).toBe("2026-12-09T00:00:00Z");
  });
  it("reads exports and writes drafts idempotently", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wr-drafts-"));
    const rows = parseExport(JSON.stringify({ rows: [row("a"), row("bb", { student_text: "open notes", feature: "task" })] }));
    const first = writeDrafts(rows, out);
    expect(first.created.map((f) => path.relative(out, f)).sort()).toEqual([`classes/${first.drafts[0].id}.json`, `router/${first.drafts[1].id}.json`].sort());
    const again = writeDrafts(rows, out);
    expect(again.created).toEqual([]);
    expect(again.updated.length).toBe(2);
    expect(JSON.parse(fs.readFileSync(again.updated[0], "utf8")).count).toBe(1); // same ids, not doubled
    expect(() => parseExport('{"nope":1}')).toThrow();
    fs.rmSync(out, { recursive: true, force: true });
  });
});

describe("approved regressions (what gates)", () => {
  const approved = {
    id: "wr-0123456789abcdef",
    suite: "classes",
    status: "approved",
    reviewedBy: "reviewer agent, Dec 2",
    case: { ask: "what's my stats grade", snap: "ONLY_STATS", expect: { says: ["86\\.4"], never: ["\\b72\\b"] } },
  };
  it("a draft never gates, and an approved case may not keep the real report or a TODO", () => {
    const draft = draftFor(groupReports([{ id: "a", created_at: "2026-12-02", student_text: "q", milo_text: "m", feature: "classes" }])[0]);
    expect(approvedProblem(draft as unknown as Record<string, unknown>, "classes")).toMatch(/status/);
    expect(approvedProblem({ ...approved, evidence: { student: "x" } }, "classes")).toMatch(/real report/);
    expect(approvedProblem({ ...approved, reviewedBy: "" }, "classes")).toMatch(/reviewedBy/);
    expect(approvedProblem({ ...approved, case: { ask: "TODO" } }, "classes")).toMatch(/TODO/);
    expect(approvedProblem({ ...approved, case: { ask: "email kid@tcu.edu my grade", snap: "ALL", expect: { says: ["86"] } } }, "classes")).toMatch(/private data/);
    expect(approvedProblem({ ...approved, case: { ask: "my id is 109876543", snap: "ALL", expect: { says: ["86"] } } }, "classes")).toMatch(/private data/);
    expect(approvedProblem({ ...approved, case: { id: "wr-0123456789abcdef", ask: "what's my stats grade", snap: "ALL", expect: { says: ["86"] } } }, "classes")).toBeNull();
    expect(approvedProblem(approved, "router")).toMatch(/suite/);
    expect(approvedProblem(approved, "classes")).toBeNull();
  });
  it("loads approved files and throws on a bad one (the bench fails loudly)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wr-approved-"));
    fs.writeFileSync(path.join(dir, "ok.json"), JSON.stringify(approved));
    expect(approvedCases("classes", dir).map((a) => a.id)).toEqual(["wr-0123456789abcdef"]);
    fs.writeFileSync(path.join(dir, "bad.json"), JSON.stringify({ ...approved, status: "needs_review" }));
    expect(() => approvedCases("classes", dir)).toThrow(/bad\.json/);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(approvedCases("classes", path.join(dir, "missing"))).toEqual([]);
  });
  it("every committed regression is approved, clean, and loads into its bench", () => {
    expect(() => routerRegressions()).not.toThrow();
    expect(() => classesRegressions()).not.toThrow();
    expect(() => studentRegressions()).not.toThrow();
    for (const suite of ["router", "classes", "student"]) {
      const dir = path.join(REGRESSIONS_DIR, suite);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) expect(redact(fs.readFileSync(path.join(dir, f), "utf8").replace(/\bwr-[0-9a-f]{16}\b/g, "wr-id")).count, `${suite}/${f} has private data`).toBe(0);
    }
  });
  it("the drafts folder is never committed", () => {
    expect(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8")).toMatch(/^evals\/regressions\/drafts\/$/m);
  });
});
