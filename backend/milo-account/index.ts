// Delete my account. JWT ON: only the signed-in student, only themselves. The steps are in accountCore.ts.
//   POST { "do": "delete", "confirm": "delete my account" }
//   -> 200 { ok: true } | 400 not confirmed | 401 signed out | 503 { ok: false, step, text }: safe to ask again
// Run migration 20270101000000_phone.sql FIRST: without it the oldest tables keep a user from being deleted.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { deleteAccount, emailMark, SAID, typedIt } from "./accountCore.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (status: number, obj: unknown) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "post_only" });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return json(401, { error: "signed_out", text: "Sign in first, then delete your account." });
  const b = await req.json().catch(() => null);
  if (b?.do !== "delete" || !typedIt(b?.confirm)) return json(400, { error: "not_confirmed", text: "Nothing was deleted." });
  const uid = data.user.id, files = admin.storage.from("chat-files");
  const say = (what: string, e: { message: string } | null) => (e && console.error(what, e.message), !e);
  try {
    const r = await deleteAccount(
      {
        signOutOthers: async () => say("sign out", (await admin.auth.admin.signOut(token, "others")).error),
        list: async (prefix, most) => { const x = await files.list(prefix, { limit: most }); return say("list", x.error) ? (x.data ?? []).map((f) => f.name) : null; },
        remove: async (names) => say("remove", (await files.remove(names)).error),
        keepSpend: async () => { if (data.user.email) say("keep spend", (await admin.rpc("spend_keep", { p_user: uid, p_who: await emailMark(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, data.user.email) })).error); },
        deleteUser: async () => { const { error: e } = await admin.auth.admin.deleteUser(uid); return e?.status === 404 || say("delete user", e); },
      },
      uid,
    );
    if (r.ok) return r.left && console.error("files left after the account", uid), json(200, { ok: true });
    return json(503, { ok: false, step: r.step, more: !!r.more, text: r.more ? SAID.more : SAID[r.step] });
  } catch (e) {
    console.error("delete", (e as Error).message);
    return json(503, { ok: false, step: "account", text: "That didn't finish. Try again in a minute." });
  }
});
