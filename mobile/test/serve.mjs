// A stand-in for Milo's server, for trying and testing the phone app: accounts, rows with the server's own rules
// (supabase/migrations), files, and a brain that answers from a script. In memory, on this computer only; no key, no paid AI, no
// real account. It also serves the web build of the app.
//
//   node mobile/test/serve.mjs [port] [folder of the web build]      codes for any email: 123456
//   POST /test/click {"email":"..."}   the email's link was tapped      POST /test/mac {"email":"..."}   a pretend Mac: see macFor()
//   POST /test/month {"email":"...","percent":80,"level":"warn","everyday":"on"}       POST /test/seed {"email":"...","rows":[{kind,item_id,data}]}
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const OWN = ["chat", "work", "due", "voice", "note"], OPEN = ["waiting", "got", "working", "asks"], OPEN_END = (r) => !["done", "stopped", "failed", "refused", "late"].includes(r.says?.body?.state);
class Say extends Error { constructor(status, body) { super(body?.message ?? String(status)); this.status = status; this.body = body; } }
const no = (status, message, code = "") => new Say(status, { code, message });
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

// ---------- the brain ----------
const LAST = (b) => { const m = b.messages?.at(-1), c = m?.content; return typeof c === "string" ? c : (c ?? []).filter((x) => x.type === "text" && !x.text.startsWith("<app_notes>")).map((x) => x.text).join("\n"); };
const RESULTS = (b) => { const c = b.messages?.at(-1)?.content; return Array.isArray(c) ? c.filter((x) => x.type === "tool_result") : []; };
let made = 0;
const use = (name, input) => ({ type: "tool_use", id: `toolu_${++made}`, name, input });
const text = (t) => ({ type: "text", text: t });
/** The stand-in's own answers: enough for every place in the app. A test gives its own instead (server.ai = ...). */
export function script(b) {
  const tools = (b.tools ?? []).map((t) => t.name), has = (n) => tools.includes(n), said = LAST(b), low = said.toLowerCase();
  if (has("study_set")) {
    const cards = /flashcards \(kind card\)/i.test(said), n = Number(/Make (\d+) items/.exec(said)?.[1] ?? 4);
    const l = [["Mean", "Find the mean of 4, 8, 9 and 11.", "8"], ["z-scores", "Scores have $\\mu = 70$ and $\\sigma = 5$. What is the z-score of 78?", "1.6"], ["Median", "Find the median of 3, 9, 4, 12 and 7.", "7"], ["Range", "What is the range of 2, 8 and 11?", "9"]];
    return [use("study_set", { title: "Statistics: the basics", subject: "Statistics", say: `${n} to work on.`, ...(/lesson\.points/.test(said) ? { lesson: { points: [{ say: "The mean is the balance point.", write: "$\\bar{x} = \\frac{\\sum x}{n}$" }] } } : {}), items: Array.from({ length: n }, (_, i) => { const [skill, prompt, answer] = l[i % l.length]; return { kind: cards ? "card" : "problem", skill, prompt, answer, hint: "Write down what you know first.", steps: [{ say: "Work it out.", write: `$${answer}$` }], graph: null }; }) })];
  }
  if (has("sketch")) return [use("sketch", { title: "y = x^2 - 3", say: "It crosses the x-axis at about 1.73 on both sides.", graph: { type: "function", exprs: ["x^2-3"], xmin: -5, xmax: 5 }, svg: null, image_prompt: null })];
  const theirs = /student said: "([\s\S]*)"/i.exec(said)?.[1] ?? "";
  if (has("check")) return [use("check", { correct: /1\.6|one point six/i.test(theirs), feedback: /1\.6|one point six/i.test(theirs) ? "Yes, 1.6." : "Not yet: subtract the mean first." })];
  if (has("save_facts")) return [use("save_facts", { facts: [] })];
  if (has("pages")) return [use("pages", { pages: [{ page: 1, text: "Problem 1. A sample has a mean of 70 and a standard deviation of 5. Find the z-score of 78." }] })];
  if (has("voice_card")) return [use("voice_card", { card: ["Short sentences."] })];
  if (has("paper_plan")) return [use("paper_plan", { title: "What a Test Paper Shows", thesis: "A paper made on a phone can be handed in.", sections: [{ heading: "Introduction", goal: "Say why.", words: 200 }, { heading: "Body", goal: "Show it.", words: 300 }, { heading: "Conclusion", goal: "Close.", words: 100 }], searches: ["phones and papers"] })];
  if (has("paper_sources")) return [use("paper_sources", { sources: [] })];
  if (/You write one section of a college/.test(JSON.stringify(b.system ?? ""))) return [text("This section says one thing plainly, with enough words to count as a section. A paper that is made on a phone has to be a whole paper: a name block, a title and paragraphs a student can read, change and save.")];
  if (has("document")) return [use("document", { title: "Sleep and Memory", look: "MLA", head: [], blocks: [{ t: "p", text: "Sleep is when the day is filed away. Students who sleep eight hours remember more of what they read than those who stay up with it." }, { t: "h1", text: "Why it works" }, { t: "p", text: "During deep sleep the brain goes over what is new. [YOUR EXAMPLE: a night before a test] shows it." }], say: "One spot is in yellow for you to fill in." })];
  if (has("slides")) return [use("slides", { title: "Sleep Is Study Time", theme: "ocean", slides: [{ kind: "title", title: "Sleep Is Study Time", sub: "What a night does for a test", notes: "Hello everyone." }, { kind: "points", title: "Three things a night does", items: [{ head: "Files", text: "It stores the day" }, { head: "Clears", text: "It makes room" }, { head: "Links", text: "It ties ideas together" }], notes: "Take them one by one." }], say: "Two slides." })];
  if (has("spreadsheet")) return [use("spreadsheet", { title: "Monthly budget", columns: ["Item", "Cost"], formats: ["text", "money"], rows: [["Rent", 700], ["Food", 300], ["Total", "=SUM(B2:B3)"]], chart: null, say: "It adds up by itself." })];
  if (has("change")) return [use("change", { ops: [{ op: "set", n: 1, text: "Sleep files the day away. That is why it belongs in a study plan." }], say: "I made the first paragraph shorter." })];
  if (!has("make_file")) return [text("Okay.")];
  // ---- a chat on the phone ----
  const back = RESULTS(b);
  if (back.length) return [text(back.some((x) => x.is_error) ? `That didn't go through: ${String(back[0].content).slice(0, 200)}` : /card with the button/.test(String(back[0].content)) ? "I can do that on your Mac, in your own browser. Tap the button, and you check it and hand it in yourself." : `Done. ${String(back[0].content).slice(0, 300)}`)];
  if (/\b(?:my homework|problem set|on my mac|worksheet)\b/.test(low) && !/<file/.test(low)) return [use("offer_mac", {})];
  if (/\b(?:slides|presentation)\b/.test(low)) return [use("make_file", { what: "slides", kind: "slides", ask: said })];
  if (/\b(?:budget|spreadsheet)\b/.test(low)) return [use("make_file", { what: "sheet", kind: "budget", ask: said })];
  if (/\b(?:flash ?cards|practice|quiz me)\b/.test(low)) return [use("make_study_set", { request: said, mode: /cards/.test(low) ? "cards" : "practice", count: 4 })];
  if (/\b(?:graph|draw)\b/.test(low)) return [use("draw", { request: said })];
  if (/\b(?:shorter|change)\b/.test(low)) return [use("change_file", { id: /- id (\S+): (?:doc|slides|sheet)/.exec(JSON.stringify([b.system, b.messages]))?.[1] ?? "", ask: said })];
  if (/\b(?:essay|letter|report)\b/.test(low) && /\b(?:write|make)\b/.test(low)) return [use("make_file", { what: "doc", kind: "document", ask: said })];
  if (/\bremember\b/.test(low)) return [use("remember", { fact: "Likes a worked example first." })];
  if (/\bis due\b.*\b(?:friday|tomorrow|monday)\b|\badd .*due\b/.test(low)) return [use("add_due_date", { title: "Lab report", date: new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10), time: "", class_name: "", kind: "assignment" })];
  if (/\blook (?:it )?up\b|\blatest\b/.test(low)) return [{ type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: said.slice(0, 60) } }, { type: "web_search_tool_result", tool_use_id: "srv_1", content: [{ type: "web_search_result", url: "https://www.example.edu/article", title: "An article about it", encrypted_content: "x" }] }, { type: "text", text: "It went up by 3% this year.", citations: [{ type: "web_search_result_location", url: "https://www.example.edu/article", title: "An article about it", cited_text: "3%" }] }];
  if (/<file|"image"/.test(JSON.stringify(b.messages.at(-1)))) return [text("I read it. It asks for the z-score of 78 when the mean is 70 and the standard deviation is 5.\n\n1. Take the mean away: $78 - 70 = 8$\n2. Divide by the standard deviation: $z = \\frac{8}{5} = 1.6$\n\n**1.6**: that's 1.6 standard deviations above the mean.")];
  return [text("Here's the short way to see it.\n\nThe **marginal cost** is what one more unit costs you:\n\n$$MC = \\frac{\\Delta TC}{\\Delta Q}$$\n\n- Making 10 mugs costs $50\n- Making 11 mugs costs $54\n- So the 11th mug costs $4\n\n| Mugs | Cost |\n| --- | --- |\n| 10 | $50 |\n| 11 | $54 |")];
}

// ---------- the server ----------
export async function serve(o = {}) {
  const users = new Map(), tokens = new Map(), refresh = new Map(), otps = new Map(), pairs = new Map(), rows = new Map(), files = new Map(), going = new Map(), memories = [], links = [], jobs = [], months = new Map(), hits = [], reports = [], macs = new Map();
  let clock = 0, last = 0;
  const S = { ai: script, delay: o.delay ?? 0, hits, users, rows, files, memories, links, jobs, reports, months, /** the internet of everyone here */ down: false, /** stands in the way of one request: (method, path, body) => status or undefined */ inTheWay: null, bodies: [], whats: [] };
  const stamp = () => { const t = Math.max(Date.now() + clock, last + 0.001); last = t; return new Date(Math.floor(t)).toISOString().replace("Z", `${String(Math.floor((t % 1) * 1000)).padStart(3, "0")}Z`); };
  const now = () => Date.now() + clock;
  S.ahead = (ms) => { clock = ms; last = 0; };
  const userOf = (email) => { const e = email.toLowerCase(); let u = [...users.values()].find((x) => x.email === e); if (!u) users.set((u = { id: randomUUID(), email: e, is_anonymous: false }).id, u); return u; };
  const session = (u) => { const a = randomUUID(), r = randomUUID(); tokens.set(a, u.id); refresh.set(r, u.id); return { access_token: a, refresh_token: r, expires_in: o.expires ?? 3600, token_type: "bearer", user: u }; };
  S.userOf = userOf;
  S.expire = (email) => { const u = userOf(email); for (const m of [tokens, refresh]) for (const [k, id] of m) if (id === u.id) m.delete(k); };
  /** their passes stop working, but can be renewed */
  S.dropPasses = (email) => { const u = userOf(email); for (const [k, id] of tokens) if (id === u.id) tokens.delete(k); };
  S.click = (email) => { const p = otps.get(email.toLowerCase()); if (!p) return false; const code = randomUUID(); pairs.set(p.pair, { code, email: email.toLowerCase(), challenge: p.challenge }); return true; };
  const of = (table) => (table === "sync_items" ? [...rows.values()] : table === "mac_links" ? links : table === "mac_jobs" ? jobs : table === "memories" ? memories : null);

  // ---- rows, with the rules of the triggers ----
  const keyOf = (r) => `${r.user_id} ${r.kind} ${r.item_id}`, size = (d) => (d == null ? 0 : JSON.stringify(d).length);
  const most = (kind, guest) => [guest ? 2000 : kind === "classes" ? 200 : kind === "due" ? 2000 : kind === "voice" ? 2 : 20000, guest ? 30e6 : ["classes", "voice", "due"].includes(kind) ? 5e6 : kind === "gameplan" ? 30e6 : o.room ?? 200e6];
  function writeSync(was, r) {
    const guest = !!users.get(r.user_id)?.is_anonymous, own = OWN.includes(r.kind);
    if (!["library", "classes", "gameplan", ...OWN].includes(r.kind)) throw no(400, "check", "23514");
    if (was) {
      if (was.deleted && !r.deleted && (["chat", "work", "note"].includes(was.kind) || (was.kind === "due" && was.item_id.startsWith("my-")))) return null;
    }
    if (own) {
      if (guest) throw no(403, "guest", "42501");
      if (r.deleted) r.data = null;
      if ((r.kind === "voice" && r.item_id !== "mine") || (r.kind === "due" && !["school", "marks"].includes(r.item_id) && !/^my-[0-9a-f-]{36}$/.test(r.item_id)) || (r.kind === "note" && !/^[A-Za-z0-9_-]{1,60}$/.test(r.item_id))) throw no(400, "no such row", "22023");
      if (r.item_id === "~forgot") r.updated = Math.min(r.updated, now());
      const head = r.item_id.split("/")[0];
      if (r.kind === "chat" && head !== r.item_id && rows.get(`${r.user_id} chat ${head}`)?.deleted) return null;
    }
    if (size(r.data) >= (r.kind === "library" ? 3e6 : r.kind === "due" ? 3e5 : 6e5)) throw no(400, "too big", "23514");
    if (!was || (!r.deleted && size(r.data) > size(was.data))) {
      const mine = [...rows.values()].filter((x) => x.user_id === r.user_id && x.kind === r.kind), [n, b] = most(r.kind, guest);
      if ((!was && mine.length >= n * (r.deleted ? 2 : 1)) || (!r.deleted && mine.reduce((a, x) => a + size(x.data), 0) + size(r.data) - size(was?.data) > b)) throw no(413, "full", "PT413");
    }
    const next = { user_id: r.user_id, kind: r.kind, item_id: r.item_id, updated: Math.round(Number(r.updated)), deleted: !!r.deleted, data: r.data ?? null, rev: was ? was.rev + 1 : 1, synced_at: stamp() };
    rows.set(keyOf(next), next);
    if (next.kind === "chat" && next.deleted) for (const [k, x] of rows) if (x.user_id === next.user_id && x.kind === "chat" && x.item_id.startsWith(`${next.item_id}/`)) rows.delete(k);
    return next;
  }
  const only = (body, l) => { for (const k of Object.keys(body)) if (!l.includes(k)) throw no(403, `permission denied for column ${k}`, "42501"); };
  const endLink = (l) => { l.ended_at = stamp(); for (const j of jobs) if (j.user_id === l.user_id && j.link_id === l.link_id && OPEN.includes(j.state)) j.state = "stopped", j.rev++; };
  function insert(table, u, r, prefer) {
    if (table === "memories") { const x = { fact: r.fact, user_id: u.id, created_at: stamp() }; memories.push(x); return x; }
    if (r.user_id !== undefined && r.user_id !== u.id) throw no(403, "row-level security", "42501");
    if (table === "sync_items") {
      const was = rows.get(keyOf({ ...r, user_id: u.id }));
      if (was && /ignore-duplicates/.test(prefer)) return null;
      if (was && !/merge-duplicates/.test(prefer)) throw no(409, "duplicate", "23505");
      return writeSync(was, { deleted: false, ...r, user_id: u.id });
    }
    if (u.is_anonymous) throw no(403, "guest", "42501");
    if (table === "mac_links") {
      only(r, ["user_id", "link_id", "mac_name"]);
      for (const l of links) if (l.user_id === u.id && !l.ended_at && !l.linked_at) l.ended_at = stamp();
      const x = { user_id: u.id, link_id: r.link_id, mac_name: r.mac_name ?? "", phone_name: null, claim: null, created_at: stamp(), linked_at: null, seen_at: null, phone_at: null, ended_at: null };
      return links.push(x), x;
    }
    if (table === "mac_jobs") {
      only(r, ["user_id", "id", "link_id", "chat_id", "expires_at", "ask"]);
      if (jobs.some((j) => j.id === r.id && j.user_id === u.id)) throw no(409, "duplicate", "23505");
      const l = links.find((x) => x.user_id === u.id && x.link_id === r.link_id && x.linked_at && !x.ended_at), mine = jobs.filter((j) => j.user_id === u.id);
      if (!l) throw no(400, "not connected", "22023");
      if (r.ask?.length !== 1 || r.ask[0].k !== "start") throw no(400, "not a job", "22023");
      if (mine.filter((j) => OPEN.includes(j.state) && Date.parse(j.expires_at) > now()).length >= 6 || mine.length >= 60) throw no(413, "full", "PT413");
      l.phone_at = stamp();
      const x = { user_id: u.id, id: r.id, link_id: r.link_id, chat_id: r.chat_id, created_at: stamp(), expires_at: r.expires_at, ask: r.ask, says: null, state: "waiting", rev: 1, updated_at: stamp() };
      return jobs.push(x), x;
    }
    throw no(404, "no table");
  }
  function update(table, r, b) {
    if (table === "sync_items") return writeSync(r, { ...r, ...b, user_id: r.user_id, kind: r.kind, item_id: r.item_id });
    if (table === "mac_links") {
      only(b, ["phone_name", "claim", "seen_at", "phone_at", "ended_at"]);
      if (r.ended_at) return null;
      const changed = ("claim" in b || "phone_name" in b) && !same([b.claim ?? r.claim, b.phone_name ?? r.phone_name], [r.claim, r.phone_name]);
      if (changed && (r.linked_at || !b.claim || Date.parse(r.created_at) < now() - 5 * 60e3)) return null;
      if (b.seen_at) r.seen_at = stamp();
      if (b.phone_at) r.phone_at = stamp();
      if (changed) { Object.assign(r, { claim: b.claim, phone_name: b.phone_name, linked_at: stamp(), phone_at: stamp() }); }
      if (b.ended_at) endLink(r);
      return r;
    }
    if (table === "mac_jobs") {
      only(b, ["ask", "says", "state"]);
      // over is over; only the Mac's last word still comes in, once
      if (!OPEN.includes(r.state) && (!OPEN_END(r) || (b.ask && !same(b.ask, r.ask)) || !b.says || OPEN.includes(b.state ?? r.state))) return null;
      if ((b.state === "waiting" && r.state !== "waiting")) return null;
      if (b.ask && !same(b.ask, r.ask) && (b.ask.length <= r.ask.length || !same(b.ask.slice(0, r.ask.length), r.ask))) return null;
      if (b.says && !same(b.says, r.says) && b.says.n <= (r.says?.n ?? -1)) return null;
      return Object.assign(r, b, { rev: r.rev + 1, updated_at: stamp() });
    }
    throw no(405, "no update");
  }
  // ---- PostgREST, as far as the app speaks it ----
  const plain = (v) => (/^".*"$/.test(v) ? v.slice(1, -1) : v);
  const cmp = (a, b) => (typeof a === "number" ? a - Number(b) : /^\d{4}-\d\d-\d\dT/.test(String(a)) ? (String(a) < iso(b) ? -1 : String(a) > iso(b) ? 1 : 0) : String(a) < b ? -1 : String(a) > b ? 1 : 0);
  const iso = (b) => (/\.\d{3}Z$/.test(b) ? b.replace("Z", "000Z") : b);
  function test(r, col, how) {
    const m = /^(not\.)?(eq|gt|gte|lt|lte|in|like|is)\.([\s\S]*)$/.exec(how);
    if (!m) throw no(400, `bad filter ${how}`);
    if (!(col in r)) throw no(400, `column ${col} does not exist`, "42703");
    const v = plain(m[3]), x = r[col], ok = m[2] === "in" ? m[3].slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g)?.map(plain).includes(String(x)) ?? false : m[2] === "is" ? String(x) === v : m[2] === "like" ? new RegExp(`^${v.replace(/\\_/g, "_").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "s").test(String(x)) : m[2] === "eq" ? (typeof x === "boolean" ? String(x) === v : cmp(x, v) === 0) : { gt: (n) => n > 0, gte: (n) => n >= 0, lt: (n) => n < 0, lte: (n) => n <= 0 }[m[2]](cmp(x, v));
    return m[1] ? !ok : ok;
  }
  const split = (s) => { const out = []; let d = 0, q = false, at = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '"') q = !q; else if (!q && c === "(") d++; else if (!q && c === ")") d--; else if (!q && !d && c === ",") out.push(s.slice(at, i)), (at = i + 1); } return [...out, s.slice(at)]; };
  const either = (r, s) => split(s.slice(1, -1)).some((x) => (x.startsWith("and(") ? split(x.slice(4, -1)).every((y) => one(r, y)) : one(r, x)));
  const one = (r, x) => { const i = x.indexOf("."); return test(r, x.slice(0, i), x.slice(i + 1)); };
  const pick = (r, sel) => { if (!sel || sel === "*") return r; return Object.fromEntries(sel.split(",").map((c) => { if (!(c in r)) throw no(400, `column ${c} does not exist`, "42703"); return [c, r[c]]; })); };
  function rest(method, table, q, body, prefer, u) {
    const all = of(table);
    if (!all) throw no(404, "no such table", "PGRST205");
    const sel = q.get("select"), back = /return=representation/.test(prefer);
    if (method === "POST") {
      const l = (Array.isArray(body) ? body : [body]), before = new Map(rows), out = [];
      try { for (const r of l) { const x = insert(table, u, r, prefer); if (x) out.push(x); } } catch (e) { if (table === "sync_items") { rows.clear(); for (const [k, v] of before) rows.set(k, v); } throw e; }
      return { status: 201, data: back ? out.map((r) => pick(r, sel)) : null };
    }
    let l = all.filter((r) => r.user_id === u.id);
    for (const [k, v] of q) if (!["select", "order", "limit", "on_conflict"].includes(k)) l = l.filter((r) => (k === "or" ? either(r, v) : test(r, k, v)));
    if (method === "DELETE") { if (table !== "memories") throw no(403, "no delete", "42501"); for (const r of l) memories.splice(memories.indexOf(r), 1); return { status: 204, data: null }; }
    if (method === "PATCH") return { status: 200, data: l.flatMap((r) => { const x = update(table, r, body); return x ? [pick(x, sel)] : []; }) };
    for (const c of (q.get("order") ?? "").split(",").filter(Boolean).reverse()) { const [k, d] = c.split("."); l.sort((a, b) => cmp(a[k], b[k]) * (d === "desc" ? -1 : 1)); }
    return { status: 200, data: l.slice(0, Number(q.get("limit") ?? 1000)).map((r) => pick(r, sel)) };
  }
  const usesFile = (u, id) => [...rows.values()].some((r) => r.user_id === u.id && r.kind === "chat" && !r.deleted && r.data?.files?.some((f) => f.id === id));
  const total = (u) => [...files].filter(([k]) => k.startsWith(`${u.id}/`)).reduce((n, [, f]) => n + f.body.length, 0);
  function rpc(name, b, u) {
    if (name === "chat_file_start") {
      if (u.is_anonymous) return "guest";
      if (!usesFile(u, b.p_id)) return "no_chat";
      const k = `${u.id}/${b.p_id}`;
      if (going.get(k) === "there" && files.has(`${k}/kept.json`)) return "have";
      if (total(u) + Number(b.p_bytes) > (o.fileRoom ?? 500e6)) return "full";
      return going.set(k, "open"), "ok";
    }
    if (name === "chat_file_done") { const k = `${u.id}/${b.p_id}`; if (!files.has(`${k}/kept.json`) || !usesFile(u, b.p_id)) return false; return going.set(k, "there"), true; }
    if (name === "chat_files_spare") return [...new Set([...files.keys(), ...going.keys()].filter((k) => k.startsWith(`${u.id}/`)).map((k) => k.split("/")[1]))].filter((id) => !usesFile(u, id));
    if (name === "chat_file_gone") return b.p_ids.filter((id) => ![...files.keys()].some((k) => k.startsWith(`${u.id}/${id}/`)) && going.delete(`${u.id}/${id}`));
    if (name === "mac_look") {
      const l = links.find((x) => x.user_id === u.id && x.link_id === b.p_link);
      if (!l) return null;
      if (b.p_here && !l.ended_at) l.seen_at = stamp();
      return { claim: l.claim, linked: !!l.linked_at, ended: !!l.ended_at, phone: !!l.phone_at && now() - Date.parse(l.phone_at) < 600e3, jobs: l.linked_at ? jobs.filter((j) => j.user_id === u.id && j.link_id === l.link_id && (OPEN.includes(j.state) || (j.state === "stopped" && OPEN_END(j)))).slice(0, 10) : [] };
    }
    throw no(404, "no such function", "PGRST202");
  }
  function storage(method, p, raw, type, u) {
    const e = (code, message) => ({ status: 400, data: { statusCode: String(code), message } });
    if (method === "DELETE") { const l = JSON.parse(raw.toString()).prefixes.filter((k) => k.startsWith(`${u.id}/`) && files.delete(k)); return { status: 200, data: l.map((name) => ({ name })) }; }
    const k = decodeURIComponent(p.replace(/^object\/(?:authenticated\/)?chat-files\//, ""));
    if (!k.startsWith(`${u.id}/`)) return e(method === "GET" ? 404 : 403, "not yours");
    if (method === "GET") { const f = files.get(k); return f ? { status: 200, raw: f.body, type: f.type } : e(404, "Object not found"); }
    if (files.has(k)) return e(409, "Duplicate");
    if (raw.length > 20971520) return e(413, "too big");
    if (going.get(k.split("/").slice(0, 2).join("/")) !== "open" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(?:original|kept\.json)$/.test(k)) return e(403, "row-level security");
    return files.set(k, { body: raw, type }), { status: 200, data: { Key: k } };
  }
  // the 1st of next month in Chicago, as the real server says it: a fixed date here stopped being in the future on Jan 1 2027
  const resets = (() => { const [y, m] = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; })();
  const monthOf = (u) => months.get(u.id) ?? { percent: 3, level: "ok", resets };
  const head = (u) => { const m = monthOf(u); return { "x-milo-month": `percent=${m.percent}; level=${m.level}; resets=${m.resets}`, ...(m.everyday ? { "x-milo-everyday": m.everyday } : {}) }; };
  // everyday: "on" | "day" | "out" | "none", as the real server says it (nothing: a server from before it)
  S.month = (email, percent, level = "ok", everyday = undefined) => months.set(userOf(email).id, { percent, level, resets, ...(everyday ? { everyday } : {}) });
  // about what the real one takes when the month is used up (backend/milo/spendCore.ts, everyday): a chat without a picture or a file
  const quick = (b, label) => (!label || label === "chat") && b.stream && (b.max_tokens ?? 0) <= 6000 && !/"type":"(?:image|document)"/.test(JSON.stringify(b.messages));

  async function brain(req, res, b, u) {
    const m = monthOf(u);
    if (m.level === "paused" && !(m.everyday === "on" && quick(b, req.headers["x-milo-what"]))) return send(res, 429, { error: "month_limit", why: "month_limit", text: m.everyday === "on" ? "You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again January 1." : "You've used all of this month's AI. It starts again January 1.", resets: m.resets, ...(m.everyday ? { everyday: m.everyday } : {}) }, head(u));
    S.bodies.push(b); S.whats.push({ stream: !!b.stream, what: req.headers["x-milo-what"] });
    let blocks;
    try { blocks = await S.ai(b, u); } catch (e) { return send(res, 500, { error: String(e?.message ?? e) }); }
    if (typeof blocks === "number") return send(res, blocks, { type: "error", error: { type: "api_error", message: "made up trouble" } }, head(u));
    const stop = blocks.stop ?? (blocks.some((x) => x.type === "tool_use") ? "tool_use" : "end_turn"), usage = { input_tokens: 10, output_tokens: 10 };
    if (!b.stream) return send(res, 200, { id: "msg", type: "message", role: "assistant", model: b.model, content: blocks, stop_reason: stop, usage }, head(u));
    res.writeHead(200, { "content-type": "text/event-stream", ...CORS, ...head(u) });
    let gone = false;
    req.on("close", () => (gone = true)), res.on("close", () => (gone = true));
    const say = (type, d) => { if (!gone) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`); }, pause = () => (S.delay ? new Promise((r) => setTimeout(r, S.delay)) : null);
    say("message_start", { message: { id: "msg", type: "message", role: "assistant", model: b.model, content: [], usage } });
    for (const [index, x] of blocks.entries()) {
      if (gone) return S.left?.();
      const { text: t, citations, input, ...rest1 } = x;
      say("content_block_start", { index, content_block: x.type === "text" ? { type: "text", text: "" } : /tool_use$/.test(x.type) ? { ...rest1, input: {} } : x });
      if (x.type === "text") {
        for (const w of t.match(/\s*\S+|\s+$/g) ?? []) { if (gone) return S.left?.(); say("content_block_delta", { index, delta: { type: "text_delta", text: w } }); await pause(); }
        for (const c of citations ?? []) say("content_block_delta", { index, delta: { type: "citations_delta", citation: c } });
      } else if (/tool_use$/.test(x.type)) for (const w of JSON.stringify(input).match(/[\s\S]{1,60}/g) ?? []) say("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: w } });
      say("content_block_stop", { index });
      if (blocks.cutAfter === index) return res.destroy();
    }
    say("message_delta", { delta: { stop_reason: stop }, usage });
    say("message_stop", {});
    res.end();
  }
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*", "access-control-max-age": "600" };
  function send(res, status, d, more = {}) {
    if (res.headersSent) return;
    const b = Buffer.isBuffer(d) ? d : d === null || d === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(d));
    res.writeHead(status, { "content-type": "application/json", ...CORS, date: new Date(now()).toUTCString(), ...more });
    res.end(status === 204 ? undefined : b);
  }
  const TYPE = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", ico: "image/x-icon", svg: "image/svg+xml", ttf: "font/ttf", woff2: "font/woff2", map: "application/json", jpg: "image/jpeg" };
  function page(res, p) {
    if (!o.web) return send(res, 404, { message: "no page here" });
    const root = path.resolve(o.web), at = path.join(root, path.normalize(decodeURIComponent(p)));
    const f = [at, `${at}.html`, path.join(at, "index.html"), path.join(root, "index.html")].find((x) => x.startsWith(root) && fs.existsSync(x) && fs.statSync(x).isFile());
    if (!f) return send(res, 404, { message: "not built" });
    res.writeHead(200, { "content-type": TYPE[path.extname(f).slice(1)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(fs.readFileSync(f));
  }

  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts), url = new URL(req.url, "http://x"), p = url.pathname, method = req.method;
    if (method === "OPTIONS") return send(res, 204, null);
    const json = () => { try { return JSON.parse(raw.toString() || "null"); } catch { throw no(400, "not JSON"); } };
    hits.push({ method, path: p + url.search, at: Date.now() });
    try {
      if (S.down && !p.startsWith("/test/")) return req.socket.destroy();
      const way = await S.inTheWay?.(method, p + url.search, raw);
      if (typeof way === "number") return way ? send(res, way, { message: "in the way" }) : req.socket.destroy();
      if (p.startsWith("/test/")) return send(res, 200, await control(p.slice(6), json() ?? {}));
      const u = users.get(tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, "")) ?? "");
      if (p.startsWith("/auth/v1/")) {
        const what = p.slice(9), b = json() ?? {};
        if (what === "otp") {
          if (!/@/.test(b.email)) throw no(400, "bad email");
          otps.set(b.email.toLowerCase(), { pair: new URL(url.searchParams.get("redirect_to")).searchParams.get("pair"), challenge: b.code_challenge, hash: randomUUID() });
          return send(res, 200, {});
        }
        if (what === "verify") {
          const e = b.token_hash ? [...otps].find(([, x]) => x.hash === b.token_hash)?.[0] : b.email?.toLowerCase();
          if (!e || !otps.has(e) || (!b.token_hash && b.token !== "123456")) return send(res, 403, { msg: "Token has expired or is invalid" });
          otps.delete(e);
          return send(res, 200, session(userOf(e)));
        }
        if (what === "signup") { const g = { id: randomUUID(), email: "", is_anonymous: true }; users.set(g.id, g); return send(res, 200, session(g)); }
        if (what === "user") return u ? send(res, 200, u) : send(res, 401, { msg: "no" });
        if (what === "token" && url.searchParams.get("grant_type") === "pkce") {
          const x = [...pairs.values()].find((y) => y.code === b.auth_code);
          if (!x || createHash("sha256").update(b.code_verifier).digest("base64url") !== x.challenge) return send(res, 400, { msg: "bad code" });
          return send(res, 200, session(userOf(x.email)));
        }
        if (what === "token") { const id = refresh.get(b.refresh_token); if (!id || !users.has(id)) return send(res, 400, { error_code: "refresh_token_not_found" }); refresh.delete(b.refresh_token); return send(res, 200, session(users.get(id))); }
        throw no(404, "no such door");
      }
      if (p === "/functions/v1/milo-auth") { const x = pairs.get(json()?.pair); return send(res, 200, { code: x?.code ?? null }); }
      if (!p.startsWith("/rest/v1/") && !p.startsWith("/storage/v1/") && !p.startsWith("/functions/v1/")) return page(res, p);
      if (!u) return send(res, 401, { message: "JWT expired" });
      // (big jobs, when a test wants them: (what is asked) => the answer. Else there is no such door, as on an older server)
      if (p === "/functions/v1/milo/job" && S.job) return send(res, 200, S.job(json()), head(u));
      if (p === "/functions/v1/milo/claude") return await brain(req, res, json(), u);
      if (p === "/functions/v1/milo/usage") return send(res, 200, { usage: [], month: monthOf(u) });
      if (p === "/functions/v1/milo/health") return send(res, 200, { ok: true });
      if (p === "/functions/v1/milo/report") { const b = json(); reports.push(b); return send(res, 200, { ok: true, id: randomUUID() }); }
      if (p === "/functions/v1/milo-account") {
        if (S.cantDelete) return send(res, 503, S.cantDelete); // (what the real one says when a step fails)
        if (json()?.confirm !== "delete my account") return send(res, 400, { ok: false });
        if (S.stuck) return send(res, 503, { ok: false, step: "files", more: true, text: "I couldn't delete all of your files yet. Try again in a minute." });
        for (const m of [files, going]) for (const k of [...m.keys()]) if (k.startsWith(`${u.id}/`)) m.delete(k);
        for (const [k, r] of rows) if (r.user_id === u.id) rows.delete(k);
        for (const l of [memories, links, jobs]) for (const r of l.filter((x) => x.user_id === u.id)) l.splice(l.indexOf(r), 1);
        users.delete(u.id);
        return send(res, 200, { ok: true });
      }
      if (p.startsWith("/rest/v1/rpc/")) return send(res, 200, rpc(p.slice(13), json() ?? {}, u));
      if (p.startsWith("/rest/v1/")) { const r = rest(method, p.slice(9), url.searchParams, method === "GET" ? null : json(), String(req.headers.prefer ?? ""), u); return send(res, r.status, r.data); }
      if (p.startsWith("/storage/v1/")) { const r = storage(method, p.slice(12), raw, String(req.headers["content-type"] ?? ""), u); return send(res, r.status, r.raw ?? r.data, r.type ? { "content-type": r.type } : {}); }
      return send(res, 404, { message: "no such function" });
    } catch (e) {
      if (e instanceof Say) return send(res, e.status, e.body);
      console.error("stand-in server", method, p, e);
      return send(res, 500, { message: String(e?.message ?? e) });
    }
  });
  async function control(what, b) {
    if (what === "log") return console.log(`APP ${b.where}: ${b.text}\n${b.stack}`), { ok: true };
    if (what === "click") return { ok: S.click(b.email) };
    if (what === "month") return S.month(b.email, b.percent, b.level, b.everyday), { ok: true };
    if (what === "delay") return (S.delay = Number(b.ms) || 0), { ok: true };
    if (what === "down") return (S.down = b.down === true), { ok: true };
    if (what === "stuck") return (S.stuck = b.on === true), { ok: true };
    if (what === "expire") return S.expire(b.email), { ok: true };
    if (what === "seed") { const u = userOf(b.email); for (const r of b.rows ?? []) { const was = rows.get(keyOf({ ...r, user_id: u.id })); writeSync(was, { updated: now(), deleted: false, ...r, user_id: u.id }); } return { ok: true, id: u.id }; }
    if (what === "mac") return await o.mac?.(S, b) ?? { ok: false, text: "no pretend Mac in this one" };
    if (what === "rows") { const u = userOf(b.email); return [...rows.values()].filter((r) => r.user_id === u.id && (!b.kind || r.kind === b.kind)); }
    return { ok: false };
  }
  await new Promise((r) => server.listen(o.port ?? 0, o.host ?? "127.0.0.1", r));
  S.url = `http://127.0.0.1:${server.address().port}`;
  S.close = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  return S;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pretendMac } = await import("./pretendMac.mjs").catch(() => ({}));
  const s = await serve({ port: Number(process.argv[2]) || 8787, web: process.argv[3], delay: 25, mac: pretendMac });
  console.log(`The stand-in server is at ${s.url} (any email, code 123456). It is all made up and gone when this stops.`);
}
