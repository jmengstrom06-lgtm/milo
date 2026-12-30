// The spending limits on the real TEST server (docs/supabase-test-copy.md), never live. Free: every request here is refused before
// any AI is asked. Run by hand on GitHub: preflight-eval, bench "limits".
const url = process.env.MILO_SUPABASE_URL ?? "", anon = process.env.MILO_SUPABASE_ANON ?? "", ref = process.env.MILO_SUPABASE_TEST_REF ?? "";
if (!ref || new URL(url).hostname.split(".")[0] !== ref || ref === "ptfvptkhzxnpvdhgnfcp") throw new Error("only on the test project");
let bad = 0;
const check = (what, ok, saw) => (ok || bad++, console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : ` | saw ${JSON.stringify(saw).slice(0, 300)}`}`));
const go = async (path, token, body, more = {}) => {
  const r = await fetch(`${url}${path}`, { method: more.method ?? "POST", headers: { apikey: anon, ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json", "x-milo-month": "1", ...more.headers }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const text = await r.text();
  let d = null;
  try { d = JSON.parse(text); } catch { /* not json */ }
  return { s: r.status, d, h: r.headers.get("x-milo-month") };
};
const guest = async () => { const r = await go("/auth/v1/signup", null, { data: { via: "milo-limits-check" } }); if (!r.d?.access_token) throw new Error(`no guest: ${r.s}`); return { t: r.d.access_token, id: r.d.user.id }; };
const milo = (t, route, body) => go(`/functions/v1/milo/${route}`, t, body);
const say = (text, model = "claude-haiku-5-5", max_tokens = 50) => ({ model, max_tokens, messages: [{ role: "user", content: text }] });

const a = await guest(), b = await guest();
let r = await milo(a.t, "usage", {});
check("a new guest sees their month: 0%, a guest, a reset date", r.s === 200 && r.d.month?.percent === 0 && r.d.month.guest === true && /^\d{4}-\d\d-01$/.test(r.d.month.resets), r);
check("no dollars are told to the app", r.s === 200 && !/spent|micros|"limit"|"held"/.test(JSON.stringify(r.d.month)), r.d?.month);
for (const m of ["claude-opus-5-5", "claude-sonnet-9", "gpt-5"]) { r = await milo(a.t, "claude", say("hi", m)); check(`${m} is refused`, r.s === 400, r); }
r = await milo(a.t, "claude", "{nope"); check("a broken request is refused", r.s === 400, r);
r = await milo(a.t, "claude", say("x".repeat(26_000_000))); // (413 from us, or 502 when Supabase's own door drops the line because we answered before reading it all)
check("a 26 MB request is refused", r.s === 413 || r.s === 502, r);
r = await milo(a.t, "usage", {}); check("and the server still answers right after it", r.s === 200, r);
// about 2 million tokens: more than a guest's whole month on either model, so it stops before the AI
r = await milo(a.t, "claude", say("lorem ipsum dolor sit amet ".repeat(300_000)));
check("an ask that costs more than what is left: month_limit, kind words, a date", r.s === 429 && r.d.error === "month_limit" && /email/i.test(r.d.text) && !!r.d.resets && !!r.h, r);
r = await milo(a.t, "usage", {});
check("a refused ask costs nothing, and uses up no count", r.d.month?.percent === 0 && !(r.d.usage ?? []).some((u) => u.kind === "claude" && Number(u.amount) > 0), r);
r = await milo("nonsense", "claude", say("hi")); check("not signed in: refused", r.s === 401, r);
// a student who skips the app and talks to the database
const rpc = (t, f, body) => go(`/rest/v1/rpc/${f}`, t, body);
for (const [f, body] of [["bump_usage", { p_user: a.id, p_kind: "claude", p_amount: -400 }], ["spend_state", { p_user: b.id }], ["spend_beat", { p_id: a.id, p_micros: 0 }], ["is_guest", { p_user: b.id }], ["spend_settle", { p_id: a.id, p_status: "done", p_cost: 0, p_in: 0, p_out: 0, p_read: 0, p_write: 0, p_searches: 0 }]]) {
  r = await rpc(a.t, f, body); check(`a student can't run ${f}`, r.s >= 400, r);
}
for (const t of ["spend_limits", "spend_overrides", "spend_pools", "spend_calls"]) { r = await go(`/rest/v1/${t}?select=*`, a.t, undefined, { method: "GET" }); check(`a student can't read ${t}`, r.s >= 400, r); }
r = await go("/rest/v1/spend_months?select=user_id", a.t, undefined, { method: "GET" }); check("a student reads only their own month", r.s === 200 && r.d.every((x) => x.user_id === a.id), r);
r = await go("/rest/v1/spend_overrides", a.t, { user_id: a.id, monthly_micros: 9e9 }); check("a student can't raise their limit", r.s >= 400, r);
r = await go(`/rest/v1/spend_months?user_id=eq.${a.id}`, a.t, { spent_micros: 0 }, { method: "PATCH", headers: { Prefer: "return=representation" } }); check("a student can't reset their month", r.s >= 400 || r.d?.length === 0, r);
r = await go(`/rest/v1/profiles?id=eq.${a.id}`, a.t, { plan: "dev" }, { method: "PATCH", headers: { Prefer: "return=representation" } }); check("a student can't change their plan", r.s >= 400 || r.d?.length === 0, r);
console.log(bad ? `LIMITS FAILED ${bad}` : "LIMITS OK");
process.exit(bad ? 1 : 0);
