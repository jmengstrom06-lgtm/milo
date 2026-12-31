// Between the app and the AI while it is measured: waits until every call of a step has ended, counts the ones that gave no count
// back, and gives each job a cold cache of its own. The app's own functions make the calls; nothing of what they ask is changed but
// one short mark in front of it.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import { countCall } from "../../src/main/evalSpendCap";
import { costOf } from "../../src/main/usage";
import type { Line } from "./runner";

export type Body = { model?: string; max_tokens?: number; stream?: boolean; tools?: { type?: string; name?: string; description?: string; max_uses?: number; input_schema?: unknown }[]; system?: unknown; messages?: unknown };
export type Found = { model: string; sources: { title?: string; url?: string; notes?: string }[] };
const AI = "https://api.anthropic.com/v1/messages";

/** Where a test run without a server of ours is sent: a name that never resolves (supabaseTarget.ts). */
const NOWHERE = /^https?:\/\/[^/]+\.invalid(?:[/:]|$)/;
/** An AI call that wouldn't go straight to the AI, or a sign-in on a server of ours, after which all of them wouldn't: where it was
 *  going. Else "". (pure) */
export function strays(url: string, body: unknown): string {
  if (url === AI || NOWHERE.test(url)) return "";
  const ai = typeof body === "string" && /"model"\s*:/.test(body) && /"messages"\s*:/.test(body);
  return ai || /\/(?:functions\/v1|auth\/v1)\//.test(url) || /^https?:\/\/[^/]*anthropic\.com/.test(url) ? url.replace(/[?#].*$/, "").slice(0, 120) : "";
}
/** The mark goes into what the cache reads first: the first tool of ours, else the rules. (pure) */
export function stamped(b: Body, mark: string): Body {
  if (!mark) return b;
  if (b.tools?.[0] && typeof b.tools[0].description === "string") return { ...b, tools: b.tools.map((t, i) => (i ? t : { ...t, description: `[${mark}] ${t.description}` })) };
  const sys = b.system;
  if (Array.isArray(sys) && sys[0] && typeof (sys[0] as { text?: unknown }).text === "string") return { ...b, system: sys.map((s, i) => (i ? s : { ...(s as object), text: `[${mark}]\n${(s as { text: string }).text}` })) };
  return typeof sys === "string" ? { ...b, system: `[${mark}]\n${sys}` } : b;
}
/** What a call that never told its price can have cost, on the high side: all of the answer and all of the searches it had room for. (pure) */
export function guessed(b: Body): Line {
  let pics = 0;
  const words = JSON.stringify({ t: b.tools, s: b.system, m: b.messages }, (_k, v) => (typeof v === "string" && v.length > 2000 && !/\s/.test(v.slice(0, 2000)) ? (pics++, "") : v));
  const u = { input_tokens: Math.ceil(words.length / 3.5) + pics * 2500, output_tokens: b.max_tokens ?? 1000 }, searches = b.tools?.find((t) => /^web_search/.test(t.type ?? ""))?.max_uses ?? 0;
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
  const whose = new AsyncLocalStorage<object>();
  let job = { over: false, stop: new AbortController() }, open = new Set<Body>(); // (the step that runs, and its calls without an answer yet)
  let mark = "", from = readLines(file).length, last = 0, answered: Body[] = [], lost: Body[] = [], found: Promise<Found | null>[] = [];
  let off = ""; // an AI call was going somewhere else: from then on nothing goes out at all
  let short = 0; // answers that were still being read when their job was stopped: what they told by then isn't their price
  const halt = () => { if (!job.stop.signal.aborted) (short = answered.length - (readLines(file).length - from)), job.stop.abort(new Error("over its time")); };
  const meant = (input: unknown) => String(input instanceof Request ? input.url : input);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    // (the same way in a dry run: what stops a paid run stops it too)
    off ||= strays(meant(input), init?.body);
    if (off) throw new Error(`an AI call was going to ${off}`);
    if (NOWHERE.test(meant(input))) throw new TypeError("fetch failed"); // (no server of ours: at once, without waiting for the name)
    if (meant(input) !== AI) return o.fake ? new Response("not found", { status: 404 }) : real(input, init);
    const body = stamped(JSON.parse(String(init?.body)) as Body, mark);
    const mine = (whose.getStore() ?? job) as typeof job, now = () => mine === job && open.has(body);
    if (mine !== job || mine.over) throw new Error("its job is over"); // (given up on: it pays for nothing more, and not on the next one's bill)
    open.add(body);
    try {
      const res = o.fake ? await o.fake(body) : await real(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, mine.stop.signal]) : mine.stop.signal, body: JSON.stringify(body) });
      if (!now()) throw new Error("its job is over"); // (counted already, at its most)
      if (res.ok) answered.push(body);
      if (res.ok && !body.stream && body.tools?.some((t) => /^web_search/.test(t.type ?? "")))
        found.push(res.clone().json().then((d: { content?: { type: string; name?: string; input?: { sources?: Found["sources"] } }[] }) => { const s = d.content?.find((b) => b.type === "tool_use" && Array.isArray(b.input?.sources)); return s ? { model: String(body.model), sources: s.input!.sources! } : null; }).catch(() => null));
      return res;
    } catch (e) {
      if (now()) lost.push(body); // stopped or cut off on the way: it may still be billed
      throw e;
    } finally {
      if (open.delete(body)) last = Date.now();
    }
  }) as typeof fetch;
  return {
    begin(m: string) {
      (job = { over: false, stop: new AbortController() }), (open = new Set()), (short = 0), (mark = m), (from = readLines(file).length), (answered = []), (lost = []), (found = []);
    },
    within: <T>(run: () => Promise<T>): Promise<T> => whose.run(job, run),
    giveUp: () => ((job.over = true), halt()),
    async settle(): Promise<Line[]> {
      const until = Date.now() + most;
      const busy = () => open.size > 0 || readLines(file).length - from < answered.length || Date.now() - last < quiet;
      while (busy() && Date.now() < until) await new Promise((go) => setTimeout(go, 50));
      // it has had its time: whatever is still open is stopped here, and counted
      if (busy()) (halt(), await new Promise((go) => setTimeout(go, quiet)));
      job.over = true;
      lost.push(...open), open.clear();
      const none = Math.max(short, answered.length - (readLines(file).length - from));
      // which of the answered ones gave no count isn't known: the dearest ones, to be on the safe side
      const guesses = [...lost.map(guessed), ...(none > 0 ? answered.map(guessed).sort((a, b) => b.usd - a.usd).slice(0, none) : [])];
      for (const g of guesses) {
        fs.appendFileSync(file, `${JSON.stringify(g)}\n`);
        countCall(g.usd);
      }
      return readLines(file).slice(from);
    },
    /** where an AI call was going that didn't go straight to the AI, or "" */
    strayed: () => off,
    /** what the searches of this step handed over, the last one last */
    found: async (): Promise<Found[]> => (await Promise.all(found)).filter((x): x is Found => !!x),
    end: () => void (globalThis.fetch = real),
  };
}
