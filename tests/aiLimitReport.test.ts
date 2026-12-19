import { describe, expect, it } from "vitest";
import { aiErrorListener, describeAiError, isLimitError } from "../evals/aiErrorReport";

const LIMIT_MSG = "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.";
const LIMIT_RAW = `400 {"type":"error","error":{"type":"invalid_request_error","message":"${LIMIT_MSG}"}}`;
const RATE_RAW = `429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed the rate limit for your organization. Please try again later."}}`;
const OTHER_RAW = `500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}`;

describe("AI error report for the benches (evals/aiErrorReport.ts)", () => {
  it("spots the exact Dec 18 usage-limit error", () => {
    expect(isLimitError(LIMIT_RAW)).toBe(true);
    expect(isLimitError(LIMIT_MSG)).toBe(true);
  });
  it("says AI LIMIT HIT with the real message and what to do", () => {
    const d = describeAiError(LIMIT_RAW);
    expect(d.kind).toBe("limit");
    expect(d.line).toBe(`AI LIMIT HIT: ${LIMIT_MSG.replace(/\.$/, "")}. Every paid check will fail until the limit is raised in the Anthropic Console.`);
    expect(d.line).not.toContain("\n");
  });
  it("also treats an empty credit balance as a limit", () => {
    expect(isLimitError("400 Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.")).toBe(true);
  });
  it("a 429 rate limit is NOT a usage limit; it prints the real text on one line", () => {
    expect(isLimitError(RATE_RAW)).toBe(false);
    const d = describeAiError(RATE_RAW);
    expect(d.kind).toBe("other");
    expect(d.line).toBe("AI ERROR 429: This request would exceed the rate limit for your organization. Please try again later.");
  });
  it("an unrelated error is other, with its status and message", () => {
    expect(isLimitError(OTHER_RAW)).toBe(false);
    expect(describeAiError(OTHER_RAW)).toEqual({ kind: "other", line: "AI ERROR 500: Internal server error" });
  });
  it("plain text with no JSON is shown as it is", () => {
    expect(describeAiError("stream failed (502)")).toEqual({ kind: "other", line: "AI ERROR: stream failed (502)" });
  });
  it("empty or blank input is none", () => {
    for (const t of ["", "   ", "\n", undefined, null]) {
      expect(describeAiError(t as string)).toEqual({ kind: "none", line: "" });
      expect(isLimitError(t as string)).toBe(false);
    }
  });
  it("is one line, at most 300 characters of message", () => {
    const d = describeAiError(`500 ${"x\ny ".repeat(400)}`);
    expect(d.line).not.toMatch(/[\r\n]/);
    expect(d.line.length).toBeLessThanOrEqual("AI ERROR 500: ".length + 300);
  });
  it("never prints a key or an auth header", () => {
    const d = describeAiError(`401 {"error":{"message":"invalid x-api-key sk-ant-api03-ABCDEF1234567890abcdef_-xyz"}} Authorization: Bearer abc.def.ghi`);
    expect(d.line).not.toMatch(/sk-ant-api03-ABCDEF/);
    expect(d.line).not.toMatch(/Bearer abc/);
    expect(d.line).toContain("[hidden]");
  });

  describe("listener (hooks the brain's api_error log line)", () => {
    const run = (events: [string, string, Record<string, unknown>][]) => {
      const printed: string[] = [];
      const exits: number[] = [];
      const fn = aiErrorListener({ print: (l) => printed.push(l), exit: (c) => void exits.push(c) });
      for (const [s, e, d] of events) fn(s, e, d);
      return { printed, exits };
    };
    it("a usage-limit error prints the LIMIT line and exits non-zero, once", () => {
      const ev: [string, string, Record<string, unknown>] = ["brain", "api_error", { status: 400, model: "claude-sonnet-5-5", detail: `{"type":"error","error":{"type":"invalid_request_error","message":"${LIMIT_MSG}"}}` }];
      const r = run([ev, ev, ev]);
      expect(r.exits).toEqual([1]);
      expect(r.printed).toHaveLength(1);
      expect(r.printed[0]).toContain("AI LIMIT HIT: You have reached your specified workspace API usage limits.");
      expect(r.printed[0]).toContain("Every paid check will fail until the limit is raised in the Anthropic Console.");
    });
    it("another error prints its real text (same text only once) and does not exit", () => {
      const a: [string, string, Record<string, unknown>] = ["brain", "api_error", { status: 529, detail: `{"error":{"message":"Overloaded"}}` }];
      const r = run([a, a, ["brain", "api_error", { status: 500, detail: "boom" }]]);
      expect(r.exits).toEqual([]);
      expect(r.printed).toEqual(["   !! AI ERROR 529: Overloaded", "   !! AI ERROR 500: boom"]);
    });
    it("ignores every other log line", () => {
      const r = run([["brain", "cache_hit", { tokens: 5 }], ["d2l", "api_error", { status: 500 }], ["brain", "api_error", {}]]);
      expect(r).toEqual({ printed: [], exits: [] });
    });
  });
});
