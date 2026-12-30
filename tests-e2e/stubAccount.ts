// A student's account in memory, for the smoke test's stand-in server: the few tables the phone and the Mac meet in, with the rules
// of the migrations that matter to them (tests/phonePg.test.ts and chatSyncPg.test.ts have the real ones). Off until it is asked for.
type Row = Record<string, unknown>;
export const ACCOUNT_ID = "00000000-0000-4000-8000-0000000a11ce";
export function makeAccount() {
  const t: Record<string, Row[]> = { sync_items: [], mac_links: [], mac_jobs: [] };
  const key: Record<string, string[]> = { sync_items: ["user_id", "kind", "item_id"], mac_links: ["link_id"], mac_jobs: ["id"] };
  const iso = () => new Date().toISOString(), over = (j: Row) => ["done", "stopped", "failed", "refused", "late"].includes(String(j.state));
  const fits = (r: Row, q: URLSearchParams) =>
    [...q].every(([k, v]) => {
      if (["select", "order", "limit", "on_conflict", "or"].includes(k)) return true;
      const op = v.slice(0, v.indexOf(".")), x = v.slice(v.indexOf(".") + 1), have = String(r[k] ?? "");
      if (op === "eq") return have === x;
      if (op === "is") return (r[k] ?? null) === null;
      if (op === "neq") return have !== x;
      if (op === "in") return x.slice(1, -1).split(",").map((s) => s.replace(/^"|"$/g, "")).includes(have);
      if (op === "like") return new RegExp(`^${x.replace(/[.\\]/g, (c) => (c === "\\" ? "" : "\\.")).replace(/\*/g, ".*")}$`).test(have);
      const [a, b] = k === "synced_at" ? [Date.parse(have), Date.parse(x)] : isNaN(Number(x)) ? [have, x] : [Number(have), Number(x)];
      return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : true;
    });
  function add(name: string, r: Row): Row | null {
    if (t[name].some((x) => key[name].every((k) => x[k] === r[k]))) return null;
    if (name === "sync_items") r = { ...r, rev: 1, synced_at: iso() };
    if (name === "mac_links") {
      for (const l of t.mac_links) if (!l.linked_at) l.ended_at ??= iso();
      r = { ...r, created_at: iso(), linked_at: null, seen_at: null, phone_at: null, ended_at: null, claim: null, phone_name: null };
    }
    if (name === "mac_jobs") r = { ...r, says: null, state: "waiting", rev: 1, created_at: iso() };
    t[name].push(r);
    return r;
  }
  function change(name: string, r: Row, b: Row): Row | null {
    if (name === "mac_links") {
      if (r.ended_at) return null;
      if (b.claim) { if (r.linked_at) return null; r.linked_at = r.phone_at = iso(); }
      return Object.assign(r, b);
    }
    if (name === "mac_jobs") {
      const ask = b.ask as unknown[] | undefined, was = r.ask as unknown[];
      if (over(r) || (ask && JSON.stringify(ask.slice(0, was.length)) !== JSON.stringify(was))) return null;
    } else if (r.deleted && b.deleted === false) return null;
    return Object.assign(r, b, { rev: Number(r.rev) + 1, ...(name === "sync_items" ? { synced_at: iso() } : {}) });
  }
  return {
    on: false,
    t,
    /** One request to /rest/v1. null: not one of these tables. */
    ask(method: string, url: URL, body: string, prefer: string): { status: number; data: unknown } | null {
      const name = url.pathname.replace("/rest/v1/", ""), q = url.searchParams, b = body ? (JSON.parse(body) as Row | Row[]) : null, back = prefer.includes("representation");
      if (name === "rpc/mac_look") {
        const a = b as { p_link: string; p_here: boolean }, l = t.mac_links.find((x) => x.link_id === a.p_link);
        if (l && a.p_here && !l.ended_at) l.seen_at = iso();
        return { status: 200, data: l ? { claim: l.claim, linked: !!l.linked_at, ended: !!l.ended_at, phone: true, jobs: l.linked_at ? t.mac_jobs.filter((j) => j.link_id === a.p_link && !over(j)) : [] } : null };
      }
      if (!t[name]) return null;
      if (method === "GET") return { status: 200, data: t[name].filter((r) => fits(r, q)).sort((x, y) => (String(x.item_id ?? x.id) < String(y.item_id ?? y.id) ? -1 : 1)).slice(0, Number(q.get("limit")) || 1000) };
      if (method === "POST") {
        const l = (b as Row[]).map((r) => add(name, { ...r }) ?? (prefer.includes("merge") ? change(name, t[name].find((x) => key[name].every((k) => x[k] === r[k]))!, r) : null)).filter(Boolean);
        return { status: 201, data: back ? l : null };
      }
      if (method === "PATCH") { const l = t[name].filter((r) => fits(r, q)).map((r) => change(name, r, b as Row)).filter(Boolean); return { status: 200, data: back ? l : null }; }
      return { status: 200, data: [] };
    },
  };
}
