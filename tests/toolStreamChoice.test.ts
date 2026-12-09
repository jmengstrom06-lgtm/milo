import { describe, it, expect, vi } from "vitest";

// Dec 3 2026 real use: the streamed doc plan forced tool_choice and got a 400 every time. The stream must ask
// with auto, and an answer that never calls the tool must count as a failure (so the plain call takes over),
// never as an empty plan.
const sent: Record<string, unknown>[] = [];
let reply: "tool" | "text" = "tool";
function sse(): Response {
  const events: unknown[] =
    reply === "tool"
      ? [
          { type: "message_start", message: {} },
          { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "doc_plan", id: "t" } },
          { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"ops":[]}' } },
          { type: "message_stop" },
        ]
      : [
          { type: "message_start", message: {} },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Here is what I'd change..." } },
          { type: "message_stop" },
        ];
  return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { status: 200 });
}
vi.mock("../src/main/gateway", () => ({
  anthropic: async (body: Record<string, unknown>) => (sent.push(body), sse()),
  limitText: async () => null,
  models: { fast: () => "f", smart: () => "s" },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

describe("streaming a plan asks the way the models accept", () => {
  it("never sends a forced tool choice", async () => {
    const { streamTool } = await import("../src/main/toolStream");
    reply = "tool";
    const r = await streamTool({ model: "s", system: "x", tools: [{ name: "doc_plan" }], messages: [] }, "doc_plan", () => {});
    expect(r.ok).toBe(true);
    const tc = sent[sent.length - 1].tool_choice as { type: string } | undefined;
    expect(tc?.type ?? "auto").toBe("auto");
  });
  it("a reply with no tool call is a failure, not an empty plan", async () => {
    const { streamTool } = await import("../src/main/toolStream");
    reply = "text";
    const r = await streamTool({ model: "s", system: "x", tools: [{ name: "doc_plan" }], messages: [] }, "doc_plan", () => {});
    expect(r.ok).toBe(false);
  });
});
