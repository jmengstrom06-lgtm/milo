// The AI in a dry run ($0): answers any call of the app in the shape its tool asks for, with a made-up count of tokens, whole or
// streamed. What it says means nothing. It is there to walk every step once.
import type { Body } from "./meter";

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; enum?: unknown[]; minItems?: number };
const WORDS = "The two sides of the question look different once the numbers are on the table and each claim has to stand on its own. ";
/** Something of the shape a tool asks for. (pure) */
export function shaped(s: Schema, name = "", depth = 0): unknown {
  const t = Array.isArray(s.type) ? s.type[0] : s.type;
  if (s.enum?.length) return s.enum[0];
  if (t === "object" || s.properties) return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, shaped(v, k, depth + 1)]));
  if (t === "array") return Array.from({ length: Math.max(s.minItems ?? 0, /choices/.test(name) ? 4 : depth > 2 ? 2 : 5) }, () => shaped(s.items ?? { type: "string" }, name.replace(/s$/, ""), depth + 1));
  if (t === "number" || t === "integer") return /words/.test(name) ? 250 : 1;
  if (t === "boolean") return true;
  return /^(?:cant|answer_part)$/.test(name) ? "" : /url/.test(name) ? "https://example.org/page" : /year|date/.test(name) ? "2024" : /report|body|summary|text|notes/.test(name) ? WORDS.repeat(3).trim() : /title|heading|head|topic|label/.test(name) ? "A short title" : "Something plain to say.";
}
let turn = 0;
function input(name: string, schema: Schema): unknown {
  turn++;
  if (name === "review") return turn % 2 ? { found_mistake: false, confidence: 0.2, hint: "" } : { found_mistake: true, confidence: 0.9, box: { x: 300, y: 200, width: 900, height: 100 }, hint: "Look at that line again." };
  if (name === "compute") return { code: "return [1];", parts: [], units: [""], checkable: true };
  const v = shaped(schema) as Record<string, unknown>;
  // (a post with a spot in it, and replies that are not the post again, or the app says it didn't come out right)
  if (name === "discussion_draft") return { ...v, body: `${WORDS.repeat(10)}[YOUR EXAMPLE: one thing of your own]`, replies: [0, 1].map((post) => ({ post, body: `That is a fair point, number ${post + 1}. What would change your mind about it?` })) };
  if (name === "spreadsheet") return { ...v, columns: ["Name", "Cost"], formats: ["text", "money"], rows: [["Rent", 0], ["Food", 0], ["Total", "=SUM(B2:B3)"]], chart: null, answer: "" };
  if (v.steps && "answer" in v) return { ...v, answer: "15", problem_text: "15. Find the length of x if it is 5 times 3.", others: [], parts: [] };
  if (name === "change") return /"slide"/.test(JSON.stringify(schema)) ? { ops: [{ op: "add", after: 2, slide: { kind: "points", title: "One more", items: [{ text: "a" }, { text: "b" }, { text: "c" }], notes: WORDS } }], say: "Added." } : { ops: [{ op: "set", n: 1, text: `${WORDS}there was` }], say: "Changed." };
  if (Array.isArray(v.sources) && v.sources[0] && typeof v.sources[0] === "object") return { ...v, sources: (v.sources as object[]).map((s, i) => ({ ...s, url: `https://example.org/page-${i}`, title: `Page ${i}` })) };
  return v;
}
export function standin(b: Body): Response {
  const tools = (b.tools ?? []).filter((t) => t.input_schema), search = (b.tools ?? []).some((t) => /^web_search/.test(t.type ?? "")), tool = tools.find((t) => t.name !== "ask_the_strong_model");
  const text = WORDS.repeat(12).trim(), made = tool ? input(String(tool.name), tool.input_schema as Schema) : null;
  const content = [
    ...(search ? [{ type: "web_search_tool_result", tool_use_id: "s", content: Array.from({ length: 6 }, (_, i) => ({ type: "web_search_result", url: `https://example.org/page-${i}`, title: `Page ${i}` })) }] : []),
    made ? { type: "tool_use", id: "t", name: tool!.name, input: made } : { type: "text", text },
  ];
  const pics = (JSON.stringify(b.messages).match(/"type":"image"/g) ?? []).length;
  const usage = { input_tokens: 900 + pics * 2000 + (search ? 30_000 : 0), output_tokens: 700 + Math.round(JSON.stringify(made ?? text).length / 4), cache_read_input_tokens: 0, cache_creation_input_tokens: 1200, ...(search ? { server_tool_use: { web_search_requests: 3 } } : {}) };
  if (!b.stream) return new Response(JSON.stringify({ content, stop_reason: "end_turn", usage }), { status: 200, headers: { "content-type": "application/json" } });
  const delta = made ? { type: "input_json_delta", partial_json: JSON.stringify(made) } : { type: "text_delta", text };
  const events = [
    { type: "message_start", message: { model: b.model, usage: { ...usage, output_tokens: 1, server_tool_use: undefined } } },
    { type: "content_block_start", index: 0, content_block: made ? { type: "tool_use", id: "t", name: tool!.name, input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta }, { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: usage.output_tokens, ...(search ? { server_tool_use: usage.server_tool_use } : {}) } }, { type: "message_stop" },
  ];
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
}
