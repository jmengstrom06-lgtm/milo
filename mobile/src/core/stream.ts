// One answer of the model as it comes, through the Mac's own door (gateway.ts: limits, the month, pacing). The words go on at once;
// the tools he asks for, and what a web search found, come back whole at the end, ready to be handed back to him.
import { anthropic, limitText } from "../../../src/main/gateway";
import { brainTrouble } from "../../../src/main/brain";
import { FIRST_WORDS, firstWords } from "../../../src/main/toolStream";
export type Block = { type: string; [k: string]: any };
export type Source = { url: string; title: string };
export type Turn = { ok: true; blocks: Block[]; stop: string } | { ok: false; text: string; stopped?: true };
type On = { words: (t: string) => void; search?: (q: string) => void; tool?: (name: string) => void };

/** Where he stopped when he passed the question on (`out`: the name of that tool) before any word or other tool of his: nothing of it
 *  is shown or told. Later on, that call is left out as if it wasn't there. */
export const PASSED_ON = "passed_on";
export async function streamTurn(body: Record<string, unknown>, on: On, signal: AbortSignal, out?: string): Promise<Turn> {
  const cut = (e: unknown): Turn => (signal.aborted ? { ok: false, text: "Stopped.", stopped: true } : { ok: false, text: (e as Error)?.name === "NoBrainError" || /too long|internet|sign in|hiccup/i.test(String((e as Error)?.message)) ? (e as Error).message : "I got cut off. Check your connection and try again." });
  let res: Response;
  try {
    res = await anthropic({ ...body, stream: true }, signal);
  } catch (e) {
    return signal.aborted ? cut(e) : { ok: false, text: (e as Error).message };
  }
  if (!res.ok || !res.body) {
    const limit = await limitText(res).catch(() => null);
    return { ok: false, text: limit ?? brainTrouble(res.status, await res.text().catch(() => "")) };
  }
  const reader = res.body.getReader(), dec = new TextDecoder(), blocks: Block[] = [], json = new Map<number, string>();
  const words = firstWords(on.words, out ? FIRST_WORDS : 0);
  let buf = "", stop = "", ended = false, bad = "", passed = false, began = false;
  const take = (e: { type: string; index?: number; content_block?: Block; delta?: any; error?: { message?: string } }) => {
    const i = e.index ?? 0, b = blocks[i];
    if (e.type === "content_block_start" && e.content_block) {
      blocks[i] = { ...e.content_block };
      if (/tool_use$/.test(e.content_block.type)) json.set(i, "");
      if (e.content_block.type === "tool_use" && !(out && e.content_block.name === out && (passed = !words.shown() && !began, true))) (began = true), words.let_go(), on.tool?.(String(e.content_block.name));
    } else if (e.type === "content_block_delta" && b) {
      const d = e.delta;
      if (d.type === "text_delta") (b.text = (b.text ?? "") + d.text), words.put(d.text);
      else if (d.type === "input_json_delta") json.set(i, (json.get(i) ?? "") + d.partial_json);
      else if (d.type === "citations_delta") b.citations = [...(b.citations ?? []), d.citation];
      else if (d.type === "thinking_delta") b.thinking = (b.thinking ?? "") + d.thinking;
      else if (d.type === "signature_delta") b.signature = (b.signature ?? "") + d.signature;
    } else if (e.type === "content_block_stop" && b && json.has(i)) {
      try { b.input = JSON.parse(json.get(i) || "{}"); } catch { b.input = {}; b.broken = true; }
      if (b.type === "server_tool_use" && b.input.query) on.search?.(String(b.input.query));
    } else if (e.type === "message_delta") stop = e.delta?.stop_reason ?? stop;
    else if (e.type === "message_stop") ended = true;
    else if (e.type === "error") bad = e.error?.message ?? "stream error";
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (let i: number; (i = buf.indexOf("\n\n")) >= 0; ) {
        const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
        buf = buf.slice(i + 2);
        if (!data) continue;
        let e;
        try { e = JSON.parse(data); } catch { continue; }
        take(e);
        if (passed) return void reader.cancel().catch(() => {}), { ok: true, blocks: [], stop: PASSED_ON };
      }
    }
  } catch (e) {
    return cut(e);
  }
  if (signal.aborted) return cut(null);
  if (bad) return { ok: false, text: brainTrouble(529, bad) };
  if (!ended) return cut(null);
  words.let_go();
  return { ok: true, blocks: blocks.filter((b) => b && !(out && b.type === "tool_use" && b.name === out)).map(({ broken: _b, ...b }) => b as Block), stop };
}
const link = (u: unknown): u is string => typeof u === "string" && /^https?:\/\/[^\s)]+$/.test(u) && u.length < 600;
/** The pages he used, each once; none named, the first few he looked at. */
export function sourcesOf(all: Block[]): Source[] {
  const cited = all.flatMap((b) => (b.type === "text" ? (b.citations ?? []) : [])).filter((c: any) => link(c?.url)), seen = all.flatMap((b) => (b.type === "web_search_tool_result" && Array.isArray(b.content) ? b.content : [])).filter((r: any) => link(r?.url));
  const out = new Map<string, string>();
  for (const x of cited.length ? cited : seen.slice(0, 4)) if (!out.has(x.url)) out.set(x.url, String(x.title || x.url).replace(/[[\]\n]/g, " ").trim().slice(0, 120));
  return [...out].slice(0, 8).map(([url, title]) => ({ url, title }));
}
