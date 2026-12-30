// A stand-in for Milo's server, for the Mac smoke test. Runs on 127.0.0.1 only.
// The real app is pointed here with MILO_SUPABASE_URL, so the smoke test needs no account, no keys and no network:
// - sign-up hands back a fake guest session,
// - every AI call ("claude") gets a canned answer (the router always picks "chat"; chat gets STUB_REPLY; the doc
//   agent's plan makes one change, so a pasted paper opens the review panel with something in it),
// - everything else answers "not here" (Milo already handles that like a server that is down).
// Every request is recorded, so the test can prove the chat reply came from here.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { ACCOUNT_ID, makeAccount } from "./stubAccount";

export const STUB_REPLY = "Smoke check: the stand-in brain hears you loud and clear.";

export const STUB_ASKS = "Smoke check. Should I go on?";

export type Hit = { method: string; path: string; status: number; tool?: string };

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[]; items?: Schema };

/** The smallest valid value for a tool's input schema (so any forced tool call parses). */
export function minimal(s: Schema | undefined): unknown {
  if (!s) return {};
  if (s.enum?.length) return s.enum[0];
  switch (s.type) {
    case "string":
      return "";
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
    default: {
      const out: Record<string, unknown> = {};
      for (const k of s.required ?? []) out[k] = minimal(s.properties?.[k]);
      return out;
    }
  }
}

type Tool = { name: string; input_schema?: Schema };
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };

/** The doc agent's plan for a pasted paper: one rewrite of its first paragraph (enough to open the review panel). */
export const STUB_PLAN = {
  understood: "Fix the grammar in the paper.",
  answer: "",
  ops: [{ op: "rewrite_paragraph", para: 1, text: "Smoke check: Milo rewrote this paragraph so the review panel has a change to show.", why: "smoke check" }],
  summary: "Smoke check: one change.",
  cant: "",
  notes: ["Smoke check: this is where the things only you can fix go."],
};

export const STUB_QUIZ = { title: "Smoke quiz", questions: [{ q: "What is 1 + 1?", options: ["2", "3", "4", "5"] }, { q: "What is 2 + 2?", options: ["3", "4", "5", "6"] }] };

export const STUB_PAPER = { title: "Why the Smoke Paper Stands", thesis: "A paper that is made in the chat can be handed in.", sections: [{ heading: "Introduction", goal: "Say why.", words: 300 }, { heading: "Body", goal: "Show it.", words: 500 }, { heading: "Conclusion", goal: "Close.", words: 200 }], searches: ["smoke"] };
const STUB_SECTION = "The smoke paper has words in it, enough of them to count as a section, and they say one thing plainly. A chat that can make a paper has to give the whole paper back, on a page, with a name block, a title and paragraphs that a student can read, change and save as a real file.";
export const STUB_SLIDES = { title: "Smoke slides", theme: "purple", slides: [{ kind: "title", title: "Smoke slides stand up", sub: "A check", notes: "Hello." }, { kind: "points", title: "Three things hold", items: [{ text: "They open" }, { text: "They are real" }, { text: "They can be changed" }], notes: "Say all three." }, { kind: "chart", title: "One bar is taller", chart: { type: "bar", labels: ["A", "B"], series: [{ name: "n", values: [1, 2] }] }, take: "B is taller.", notes: "Point at B." }], say: "Three slides." };
export const STUB_SHEET = { title: "Smoke budget", columns: ["Item", "Cost"], formats: ["text", "money"], rows: [["Rent", 700], ["Food", 300], ["Total", "=SUM(B2:B3)"]], say: "It adds up." };
/** What the stand-in brain answers for one Messages API request. */
/** What Milo shows on the open screen in Friends. */
const STUB_BOARD = { say: STUB_REPLY, show: [{ who: "a", do: "title", text: "Bar charts" }, { who: "b", do: "boxes", boxes: [{ id: "a", text: "One group", col: 0, row: 0 }, { id: "b", text: "One bar", col: 1, row: 0 }], arrows: [{ from: "a", to: "b", text: "" }] }] };
/** A drawing he makes. */
export const STUB_SKETCH = { title: "Smoke cell", say: "Here's the smoke cell.", graph: null, svg: '<svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg"><circle cx="200" cy="150" r="90" fill="none" stroke="#8b6cff" stroke-width="4"/><text x="200" y="155" text-anchor="middle" fill="#fff">Cell</text></svg>', image_prompt: null };
export function answer(req: { messages?: unknown; tools?: Tool[]; tool_choice?: { type?: string; name?: string } }): Block[] {
  const tools = Array.isArray(req.tools) ? req.tools : [];
  // (one line is routed as the real one would: a drawing)
  if (tools.some((t) => t.name === "route") && /draw me a cell/i.test(JSON.stringify(Array.isArray(req.messages) ? req.messages.at(-1) : ""))) return [{ type: "tool_use", id: "toolu_smoke_route", name: "route", input: { kind: "kit", app: "sketch", request: "draw me a cell" } }];
  if (tools.some((t) => t.name === "route")) return [{ type: "tool_use", id: "toolu_smoke_route", name: "route", input: { kind: "chat" } }];
  if (tools.some((t) => t.name === "doc_plan")) return [{ type: "tool_use", id: "toolu_smoke_plan", name: "doc_plan", input: STUB_PLAN }];
  const named = (n: string) => tools.some((t) => t.name === n);
  if (named("paper_plan")) return [{ type: "tool_use", id: "toolu_smoke_paper", name: "paper_plan", input: STUB_PAPER }];
  if (named("slides")) return [{ type: "tool_use", id: "toolu_smoke_slides", name: "slides", input: STUB_SLIDES }];
  if (named("spreadsheet")) return [{ type: "tool_use", id: "toolu_smoke_sheet", name: "spreadsheet", input: STUB_SHEET }];
  if (named("document")) return [{ type: "tool_use", id: "toolu_smoke_doc", name: "document", input: { title: "Smoke lab", look: "plain", head: [], blocks: [{ t: "h1", text: "Purpose" }, { t: "p", text: "To see that the smoke lab is made." }, { t: "chart", text: "Figure 1", chart: { type: "bar", labels: ["A", "B"], series: [{ name: "n", values: [1, 2] }] } }], say: "Here's the smoke lab." } }];
  if (named("change")) return [{ type: "tool_use", id: "toolu_smoke_change", name: "change", input: { ops: [{ op: "set", n: 1, text: "Smoke check: this paragraph was changed, and nothing else was." }], say: "I changed the first paragraph." } }];
  if (!tools.length && /You write one section of a college/.test(JSON.stringify((req as { system?: unknown }).system ?? ""))) return [{ type: "text", text: STUB_SECTION }];
  // (a Friends room's quiz: two questions)
  if (tools.some((t) => t.name === "make")) return [{ type: "tool_use", id: "toolu_smoke_make", name: "make", input: STUB_QUIZ }];
  if (tools.some((t) => t.name === "board")) return [{ type: "tool_use", id: "toolu_smoke_board", name: "board", input: STUB_BOARD }];
  if (tools.some((t) => t.name === "sketch")) return [{ type: "tool_use", id: "toolu_smoke_sketch", name: "sketch", input: STUB_SKETCH }];
  if (tools.length) {
    const forced = req.tool_choice?.type === "tool" ? req.tool_choice.name : undefined;
    const t = tools.find((x) => x.name === forced) ?? tools[0];
    return [{ type: "tool_use", id: "toolu_smoke_tool", name: t.name, input: minimal(t.input_schema) }];
  }
  // (one line gets a question back, and what they answer to it the known reply)
  if (/ask me back/i.test(JSON.stringify(Array.isArray(req.messages) ? req.messages.at(-1) : ""))) return [{ type: "text", text: STUB_ASKS }];
  return [{ type: "text", text: STUB_REPLY }];
}

const USER = { id: "00000000-0000-4000-8000-000000005e0e", email: "", is_anonymous: true };
const SESSION = { access_token: "smoke-access-token", refresh_token: "smoke-refresh-token", expires_in: 3600, token_type: "bearer", user: USER };

function sse(res: http.ServerResponse, blocks: Block[], model: string) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("message_start", { type: "message_start", message: { id: "msg_smoke", type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } });
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    send("content_block_stop", { type: "content_block_stop", index });
  });
  send("message_delta", { type: "message_delta", delta: { stop_reason: blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } });
  send("message_stop", { type: "message_stop" });
  res.end();
}

export async function startStub(): Promise<{ url: string; hits: Hit[]; /** a student signed in with an email, once it is `on` */ account: ReturnType<typeof makeAccount>; close: () => Promise<void> }> {
  const hits: Hit[] = [], account = makeAccount();
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const p = url.pathname;
      const hit: Hit = { method: req.method ?? "GET", path: p, status: 200 };
      hits.push(hit);
      const json = (status: number, data: unknown) => {
        hit.status = status;
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (account.on && p === "/auth/v1/token") return json(200, { ...SESSION, user: { id: ACCOUNT_ID, email: "smoke@example.edu", is_anonymous: false } });
      const kept = account.on && p.startsWith("/rest/v1/") ? account.ask(req.method ?? "GET", url, body, String(req.headers.prefer ?? "")) : null;
      if (kept) return json(kept.status, kept.data);
      if (p === "/auth/v1/signup" || p === "/auth/v1/token") return json(200, SESSION);
      if (p === "/auth/v1/user") return json(200, USER);
      if (p === "/functions/v1/milo/health") return json(200, { ok: true, anthropic: true });
      if (p === "/functions/v1/milo/claude") {
        let parsed: Record<string, any> = {};
        try {
          parsed = JSON.parse(body || "{}");
        } catch {
          return json(400, { error: "bad json" });
        }
        const blocks = answer(parsed);
        const tool = blocks.find((b) => b.type === "tool_use") as { name: string } | undefined;
        hit.tool = tool?.name ?? "text";
        const model = String(parsed.model ?? "claude-smoke");
        if (parsed.stream) return sse(res, blocks, model);
        return json(200, {
          id: "msg_smoke",
          type: "message",
          role: "assistant",
          model,
          content: blocks,
          stop_reason: tool ? "tool_use" : "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
        });
      }
      if (p.startsWith("/rest/v1/study_room")) return json(404, { code: "PGRST205", message: "not in the schema cache" }); // (Friends is not switched on, as on the live server)
      if (p.startsWith("/rest/v1/")) return req.method === "GET" ? json(200, []) : json(201, []);
      return json(404, { error: "not_in_smoke_stub" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    account,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
