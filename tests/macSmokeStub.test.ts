// The Mac smoke test's stand-in server (tests-e2e/stubServer.ts): it must answer the app's calls the way
// Milo expects, so a failure in the nightly smoke run means Milo broke, not the stand-in.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answer, minimal, startStub, STUB_PLAN, STUB_REPLY } from "../tests-e2e/stubServer";

describe("smoke stand-in brain", () => {
  it("routes everything to chat and answers chat with the known reply", () => {
    expect(answer({ tools: [{ name: "route" }], tool_choice: { type: "auto" } })).toEqual([{ type: "tool_use", id: "toolu_smoke_route", name: "route", input: { kind: "chat" } }]);
    expect(answer({})).toEqual([{ type: "text", text: STUB_REPLY }]);
  });

  it("plans one real change for the doc agent, so a pasted paper opens the review panel", () => {
    const out = answer({ tools: [{ name: "doc_plan" }] });
    expect(out[0]).toMatchObject({ type: "tool_use", name: "doc_plan", input: STUB_PLAN });
    expect(STUB_PLAN.ops).toHaveLength(1);
    expect(STUB_PLAN.ops[0]).toMatchObject({ op: "rewrite_paragraph", para: 1 });
  });

  it("fills a forced tool's required fields with valid empty values", () => {
    const schema = { type: "object", properties: { facts: { type: "array" }, kind: { type: "string", enum: ["a", "b"] }, n: { type: "number" }, skip: { type: "string" } }, required: ["facts", "kind", "n"] };
    expect(minimal(schema)).toEqual({ facts: [], kind: "a", n: 0 });
    const out = answer({ tools: [{ name: "x" }, { name: "save_facts", input_schema: schema }], tool_choice: { type: "tool", name: "save_facts" } });
    expect(out[0]).toMatchObject({ type: "tool_use", name: "save_facts", input: { facts: [], kind: "a", n: 0 } });
  });
});

describe("smoke stand-in server", () => {
  let stub: Awaited<ReturnType<typeof startStub>>;
  beforeAll(async () => {
    stub = await startStub();
  });
  afterAll(() => stub.close());

  it("gives a guest session, answers chat, records every call, and says no to the rest", async () => {
    const signup = await (await fetch(`${stub.url}/auth/v1/signup`, { method: "POST", body: "{}" })).json();
    expect(signup.access_token).toBeTruthy();
    expect(signup.user.is_anonymous).toBe(true);
    const chat = await (await fetch(`${stub.url}/functions/v1/milo/claude`, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) })).json();
    expect(chat.content[0].text).toBe(STUB_REPLY);
    const sse = await (await fetch(`${stub.url}/functions/v1/milo/claude`, { method: "POST", body: JSON.stringify({ stream: true, messages: [] }) })).text();
    expect(sse).toContain("message_stop");
    expect(sse).toContain(JSON.stringify(STUB_REPLY).slice(1, -1));
    expect((await fetch(`${stub.url}/rest/v1/memories?select=*`)).status).toBe(200);
    expect((await fetch(`${stub.url}/functions/v1/milo/tts`, { method: "POST", body: "{}" })).status).toBe(404);
    expect(stub.hits.map((h) => h.path)).toEqual(["/auth/v1/signup", "/functions/v1/milo/claude", "/functions/v1/milo/claude", "/rest/v1/memories", "/functions/v1/milo/tts"]);
    expect(stub.hits[1].tool).toBe("text");
  });
});
