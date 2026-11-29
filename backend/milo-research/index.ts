// Research search for Milo, done on the server so the OpenAlex API key never ships inside the app.
// Since Feb 13 2026 OpenAlex needs a key: without one each computer gets about 10 searches a day, which a
// single paper uses up. Milo's key lives only here, in Supabase function secrets.
// Routes:
//   GET  /milo-research/config  -> { configured }
//   POST /milo-research/search  { query, per_page } -> { results: [...] }   (OpenAlex works, only the fields Milo uses)
// Secret (Supabase → Edge Functions → Secrets): OPENALEX_API_KEY.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const KEY = () => (Deno.env.get("OPENALEX_API_KEY") ?? "").trim();
const FIELDS = "title,doi,publication_year,publication_date,authorships,primary_location,biblio,cited_by_count,abstract_inverted_index";
const FILTER = "has_doi:true,type:article|review|book-chapter,language:en,is_paratext:false";

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

// the same search asked twice (another part, a resume, another student) is answered from memory for an hour
const cache = new Map<string, { at: number; body: unknown }>();

Deno.serve(async (req: Request) => {
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  if (route === "config") return json(200, { configured: !!KEY() });
  if (req.method !== "POST") return json(405, { error: "post_only" });
  if (!KEY()) return json(503, { error: "not_configured" });

  // only signed-in Milo students (not an open proxy)
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return json(401, { error: "signed_out" });

  if (route !== "search") return json(404, { error: "no_route" });
  const b = await req.json().catch(() => null);
  const query = typeof b?.query === "string" ? b.query.trim().slice(0, 200) : "";
  const per = Math.max(1, Math.min(25, Number(b?.per_page) || 20));
  if (!query) return json(400, { error: "bad_request" });

  const key = `${query.toLowerCase()}|${per}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 3600e3) return json(200, hit.body);

  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&filter=${FILTER}&sort=relevance_score:desc&per_page=${per}&select=${FIELDS}&api_key=${encodeURIComponent(KEY())}`;
  try {
    let r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    for (let i = 0; i < 2 && (r.status === 429 || r.status >= 500); i++) {
      await new Promise((ok) => setTimeout(ok, 800 * (i + 1)));
      r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    }
    if (!r.ok) {
      console.error("openalex", r.status, r.headers.get("x-ratelimit-remaining-usd"));
      return json(502, { error: "upstream", status: r.status });
    }
    const d = await r.json();
    const body = { results: d.results ?? [] };
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: Date.now(), body });
    return json(200, body);
  } catch (e) {
    console.error("search", (e as Error).message);
    return json(504, { error: "timeout" });
  }
});
