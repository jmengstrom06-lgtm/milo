// Sign-in hand-off for Milo. The emailed link lands here (from any device, phone included) with a one-time
// PKCE code. We park the code under the app's random pair id; the Milo app on the Mac picks it up and
// trades it for a session using its secret verifier. The code alone can't sign anyone in.
// No JWT here: the browser that opens the link isn't signed in yet. Checks are the pair id + PKCE.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const PAIR = /^[a-f0-9]{32,128}$/;
const MAX_AGE_MIN = 60; // matches how long the email link lasts

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);

  // 1) The email link, opened in any browser.
  if (req.method === "GET") {
    const pair = url.searchParams.get("pair") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const err = url.searchParams.get("error_description");
    if (err) return text(400, `That sign-in link didn't work: ${err.slice(0, 200)}.\n\nSend a new one from Milo.`);
    if (!PAIR.test(pair) || !code || code.length > 200) return text(400, "That sign-in link looks broken. Send a new one from Milo.");
    const { error } = await admin.from("auth_pairs").upsert({ pair, code, created_at: new Date().toISOString() });
    if (error) {
      console.error("store", error.message);
      return text(500, "Something went wrong. Send a new link from Milo.");
    }
    return text(200, "You're signed in to Aevos. Go back to Aevos on your phone or your computer. You can close this page.");
  }

  // 2) The Milo app asking whether its link has been clicked yet.
  if (req.method === "POST") {
    const body = await req.json().catch(() => null);
    const pair = typeof body?.pair === "string" ? body.pair : "";
    if (!PAIR.test(pair)) return json(400, { error: "bad_pair" });
    const cutoff = new Date(Date.now() - MAX_AGE_MIN * 60_000).toISOString();
    await admin.from("auth_pairs").delete().lt("created_at", cutoff);
    const { data } = await admin.from("auth_pairs").delete().eq("pair", pair).select("code").maybeSingle();
    return json(200, { code: data?.code ?? null });
  }

  return text(405, "Not allowed.");
});
