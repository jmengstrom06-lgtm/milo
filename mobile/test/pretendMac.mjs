// A pretend Mac for the stand-in server: it shows a code, sees the phone, and "does" what the phone asks, signed the way the real
// one signs (src/main/phoneSeal.ts, phoneJobs.ts). It never does anything but answer.
//   POST /test/mac {"email","do":"code"} -> {letters, qr}      {"email","do":"on"}   seen now, and takes the jobs that wait
//   {"email","do":"say","state":"working","steps":[...],"question":{...}|null,"end":""}   says that about the newest job
//   {"email","do":"school","items":[...]}   writes what is due, as read just now
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { build } from "esbuild";
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/main");
let rules = null;
export async function sharedRules() {
  if (rules) return rules;
  const r = await build({ stdin: { contents: 'export * from "./phoneSeal"; export * from "./phoneJobs"; export * from "./dueSync";', resolveDir: src, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral" });
  return (rules = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].contents).toString("base64")}`));
}
const macs = new Map();
export async function pretendMac(S, b) {
  const R = await sharedRules(), u = S.userOf(b.email), iso = () => new Date().toISOString(), m = macs.get(u.id);
  if (b.do === "code") {
    const c = R.newCode(new Uint8Array(randomBytes(32)));
    for (const l of S.links) if (l.user_id === u.id && !l.ended_at && !l.linked_at) l.ended_at = iso();
    S.links.push({ user_id: u.id, link_id: c.linkId, mac_name: b.name ?? "Maya's MacBook Air", phone_name: null, claim: null, created_at: iso(), linked_at: null, seen_at: iso(), phone_at: null, ended_at: null });
    macs.set(u.id, { link: { secret: c.secret, linkId: c.linkId }, log: R.emptyLog(), n: new Map(), last: new Map() });
    return { ok: true, letters: c.letters, qr: c.qr };
  }
  if (b.do === "school") {
    const now = Date.now(), data = R.schoolFrom({ read: b.read ?? now, from: b.from ?? "Maya's MacBook Air", host: b.host ?? "d2l.tcu.edu", items: b.items ?? [] }), key = `${u.id} due school`, was = S.rows.get(key);
    S.rows.set(key, { user_id: u.id, kind: "due", item_id: "school", updated: data.read, deleted: false, data, rev: (was?.rev ?? 0) + 1, synced_at: iso() });
    return { ok: true, n: data.items.length };
  }
  if (!m) return { ok: false, text: "ask for a code first" };
  const row = S.links.find((l) => l.link_id === m.link.linkId), mine = S.jobs.filter((j) => j.user_id === u.id && j.link_id === m.link.linkId);
  const say = (j, body) => { const n = (m.n.get(j.id) ?? 0) + 1; m.n.set(j.id, n); Object.assign(j, { says: R.macSays(m.link, j.id, n, Date.now(), { steps: [], question: null, end: "", ...body }), state: body.state, rev: j.rev + 1, updated_at: iso() }); };
  if (b.do === "on") {
    row.seen_at = iso();
    const took = [];
    for (const j of mine.filter((x) => x.state === "waiting")) {
      const r = R.mayStart(m.link, j, m.log, Date.now(), false);
      if (r.do === "start") (m.log = R.logged(m.log, j.id, Date.now())), say(j, { state: "got" }), took.push(r.body);
      else if (r.do === "no") say(j, { state: r.why === "stopped" ? "stopped" : "refused", end: R.NO_WORDS[r.why] });
    }
    return { ok: true, name: R.linkedName(m.link, row.claim), took };
  }
  if (b.do === "say") { const j = mine.at(-1); if (!j) return { ok: false }; row.seen_at = iso(); say(j, b); return { ok: true, id: j.id }; }
  if (b.do === "orders") { const j = mine.at(-1), l = j ? R.orders(m.link, j, m.last.get(j.id) ?? 0) : []; if (l.length) m.last.set(j.id, l.at(-1).n); return { ok: true, orders: l }; }
  if (b.do === "sleep") return (row.seen_at = new Date(Date.now() - 10 * 60e3).toISOString()), { ok: true };
  if (b.do === "end") return (row.ended_at = iso()), { ok: true };
  return { ok: false };
}
