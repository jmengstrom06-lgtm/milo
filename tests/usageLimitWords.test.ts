import { describe, it, expect } from "vitest";
import { brainTrouble } from "../src/main/brain";

const CREDITS = brainTrouble(400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}');
const REAL = '{"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}';

describe("a usage-limit error is said like out-of-credits, not 'try that again'", () => {
  it("the reference sentence is the out-of-credits one", () => expect(CREDITS).toMatch(/out of credits/));

  it("the real workspace-limit body gets the out-of-credits sentence", () => expect(brainTrouble(400, REAL)).toBe(CREDITS));
  it("the real body: no braces", () => expect(brainTrouble(400, REAL)).not.toMatch(/[{}]/));
  it("the real body: not told to try that again", () => expect(brainTrouble(400, REAL)).not.toMatch(/Try that again/i));
  it("the real body: the date and raw message are not read out", () => {
    const out = brainTrouble(400, REAL);
    expect(out).not.toMatch(/2027|UTC|regain|workspace|invalid_request/i);
  });

  it.each([
    [400, "You have reached your specified workspace API usage limits."],
    [400, "Your organization has reached its usage limit."],
    [400, "YOU HAVE REACHED YOUR USAGE LIMITS"],
    [400, "usage limit reached"],
    [429, "You have reached your specified workspace API usage limits."],
    [429, '{"error":{"message":"Organization usage limit reached"}}'],
    [429, "USAGE LIMITS"],
  ])("status %i: %s", (status, detail) => expect(brainTrouble(status, detail)).toBe(CREDITS));
});

describe("guards: other errors keep their own sentences", () => {
  it("credit balance", () => expect(CREDITS).toMatch(/out of credits/));
  it("401", () => expect(brainTrouble(401, '{"error":{"message":"invalid x-api-key"}}')).toMatch(/key stopped working/));
  it("429 rate_limit_error is overloaded, not credits", () => {
    const out = brainTrouble(429, '{"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}');
    expect(out).toMatch(/overloaded/);
    expect(out).not.toBe(CREDITS);
  });
  it("500", () => expect(brainTrouble(500, "boom")).toMatch(/hiccup/));
  it("plain unknown 400", () => expect(brainTrouble(400, '{"error":{"message":"messages: bad shape"}}')).toBe("Something went wrong on my end. Try that again."));
});
