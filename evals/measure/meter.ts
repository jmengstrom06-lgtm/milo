// Between the app and the AI while it is measured: waits until every call of a step has ended, counts the ones that gave no count
// back, and gives each job a cold cache of its own. The app's own functions make the calls; nothing of what they ask is changed but
// one short mark in front of it.
import fs from "node:fs";
import { countCall } from "../../src/main/evalSpendCap";
import { costOf } from "../../src/main/usage";
import type { Line } from "./runner";

export type Body = { model?: string; max_tokens?: number; stream?: boolean; tools?: { type?: string; name?: string; description?: string; max_uses?: number; input_schema?: unknown }[]; system?: unknown; messages?: unknown };
export type Found = { model: string; sources: { title?: string; url?: string; notes?: string }[] };
const AI = "https://api.anthropic.com/v1/messages";

/** The mark goes into what the cache reads first: the first tool of ours, else the rules. (pure) */
export function stamped(b: Body, mark: string): Body {
  if (!mark) return b;
  if (b.tools?.[0] && typeof b.tools[0].description === "string") return { ...b, tools: b.tools.map((t, i) => (i ? t : { ...t, description: `[${mark}] ${t.description}` })) };
  const sys = b.system;
  if (Array.isArray(sys) && sys[0] && typeof (sys[0] as { text?: unknown }).text === "string") return { ...b, system: sys.map((s, i) => (i ? s : { ...(s as object), text: `[${mark}]\n${(s as { text: string }).text}` })) };
  return typeof sys === "string" ? { ...b, system: `[${mark}]\n${sys}` } : b;
}
/** What a call that never told its price can have cost, on the high side: half of the answer it had room for. (pure) */
export function guessed(b: Body): Line {
  let pics = 0;
  const words = JSON.stringify({ t: b.tools, s: b.system, m: b.messages }, (_k, v) => (typeof v === "string" && v.length > 2000 && !/\s/.test(v.slice(0, 2000)) ? (pics++, "") : v));
  const u = { input_tokens: Math.ceil(words.length / 3.5) + pics * 2500, output_tokens: Math.ceil((b.max_tokens ?? 1000) / 2) }, searches = b.tools?.find((t) => /^web_search/.test(t.type ?? ""))?.max_uses ?? 0;
  return { model: String(b.model), what: "other", usd: costOf(String(b.model), u) + searches * 0.01, in: u.input_tokens, out: u.output_tokens, read: 0, write: 0, ...(searches ? { searches } : {}), guess: true };
}
export const readLines = (file: string): Line[] => {
  try {
    return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l) as Line]; } catch { return []; } });
  } catch {
    return [];
  }
};

export function meter(file: string, o: { /** a stand-in for the AI: then nothing at all goes to the network */ fake?: (b: Body) => Response | Promise<Response>; quietMs?: number; waitMs?: number } = {}) {
  const real = globalThis.fetch, quiet = o.quietMs ?? 300, most = o.waitMs ?? 180_000;
  let mark = "", from = readLines(file).length, open = 0, last = 0, answered: Body[] = [], lost: Body[] = [], found: Promise<Found | null>[] = [];
  const meant = (input: unknown) => String(input instanceof Request ? input.url : input);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!meant(input).startsWith(AI)) return o.fake ? new Response("not found", { status: 404 }) : real(input, init);
    const body = stamped(JSON.parse(String(init?.body)) as Body, mark);
    open++;
    try {
      const res = o.fake ? await o.fake(body) : await real(input, { ...init, body: JSON.stringify(body) });
      if (res.ok) answered.push(body);
      if (res.ok && !body.stream && body.tools?.some((t) => /^web_search/.test(t.type ?? "")))
        found.push(res.clone().json().then((d: { content?: { type: string; name?: string; input?: { sources?: Found["sources"] } }[] }) => { const s = d.content?.find((b) => b.type === "tool_use" && Array.isArray(b.input?.sources)); return s ? { model: String(body.model), sources: s.input!.sources! } : null; }).catch(() => null));
      return res;
    } catch (e) {
      lost.push(body); // stopped or cut off on the way: it may still be billed
      throw e;
    } finally {
      open--;
      last = Date.now();
    }
  }) as typeof fetch;
  return {
    begin(m: string) {
      (mark = m), (from = readLines(file).length), (answered = []), (lost = []), (found = []);
    },
    async settle(): Promise<Line[]> {
      const until = Date.now() + most;
      const busy = () => open > 0 || readLines(file).length - from < answered.length || Date.now() - last < quiet;
      while (busy() && Date.now() < until) await new Promise((go) => setTimeout(go, 50));
      const none = answered.length - (readLines(file).length - from);
      // which of the answered ones gave no count isn't known: the dearest ones, to be on the safe side
      const guesses = [...lost.map(guessed), ...(none > 0 ? answered.map(guessed).sort((a, b) => b.usd - a.usd).slice(0, none) : [])];
      for (const g of guesses) {
        fs.appendFileSync(file, `${JSON.stringify(g)}\n`);
        countCall(g.usd);
      }
      return readLines(file).slice(from);
    },
    /** what the searches of this step handed over, the last one last */
    found: async (): Promise<Found[]> => (await Promise.all(found)).filter((x): x is Found => !!x),
    end: () => void (globalThis.fetch = real),
  };
}
