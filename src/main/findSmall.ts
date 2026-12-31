// Looking for sources on the web is reading and copying, not writing: the small model can do it for about the price of the searches.
// What it hands over is checked by code (only addresses the search itself returned), and with too few of them the big one looks,
// as always. Switch: SEARCH_SMALL (costPlan.ts).
import { log as bb } from "./blackbox";
import { callClaude, type ApiErr, type ApiOk } from "./brain";
import { saves } from "./costPlan";
import { models } from "./gateway";

type Block = { type: string; text?: string; name?: string; input?: unknown };
/** How long the small one may look: papers and slides have a time limit of their own, and the big one may still have to. */
const SMALL_MS = 30_000;
/** An address without what doesn't matter. What stands after "?" does: on many sites it is the page. (pure) */
export function bareUrl(u: string): string {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(?:utm_\w+|gclid|fbclid|msclkid|mc_[ce]id)$/i.test(k)) x.searchParams.delete(k);
    return `${x.host.toLowerCase().replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}${x.search}${/^#[/!]/.test(x.hash) ? x.hash : ""}`; // (some sites name the page after "#")
  } catch {
    return "";
  }
}
/** The addresses the search really returned. (pure) */
export const shownIn = (blocks: unknown[]): Set<string> =>
  new Set((blocks as { type: string; content?: unknown }[]).filter((b) => b?.type === "web_search_tool_result" && Array.isArray(b.content)).flatMap((b) => (b.content as { url?: string }[]).map((x) => bareUrl(String(x?.url ?? "")))));

/** callClaude for a search that ends in the tool `name` with a list of `sources`. `least`: with fewer good ones from the small
 *  model, the big one is asked. */
export async function searchWith(body: Record<string, unknown>, name: string, least: number, signal?: AbortSignal, ask: typeof callClaude = callClaude): Promise<ApiOk<Block[]> | ApiErr> {
  if (saves("SEARCH_SMALL")) {
    const late = AbortSignal.timeout(SMALL_MS), r = await ask({ ...body, model: models.fast() }, signal ? AbortSignal.any([signal, late]) : late);
    if (r.ok) {
      const seen = shownIn(r.data), use = r.data.find((b) => b.type === "tool_use" && b.name === name) as { input?: { sources?: unknown } } | undefined;
      const all = Array.isArray(use?.input?.sources) ? (use.input.sources as { url?: unknown; notes?: unknown }[]) : [];
      const had = new Set<string>(); // (the same page twice is one)
      const good = all.filter((s) => { const u = s && typeof s.url === "string" ? bareUrl(s.url) : ""; return !!u && seen.has(u) && String(s.notes ?? "").trim().length > 20 && !had.has(u) && !!had.add(u); });
      bb("research", "small_search", { found: all.length, good: good.length, enough: good.length >= least });
      if (good.length >= least) return { ...r, data: r.data.map((b) => (b === use ? { ...b, input: { ...(b.input as object), sources: good } } : b)) };
    }
    if (signal?.aborted) return { ok: false, text: "Stopped." };
  }
  return ask(body, signal);
}
