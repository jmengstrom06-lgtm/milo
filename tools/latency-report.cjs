// How long Milo takes after the student stops talking, per request, from session logs (JSONL). Free: no AI, no
// network. Plain Node, no install.
// Usage: node tools/latency-report.cjs [session.jsonl ...]   (no files: the newest log in ~/Milo Logs)
//
// Two sources, both read:
// - the timing marks (src "lat": heard_final, route_start, route_done, capture_done, locate_done, box_shown,
//   first_step_ready, first_audio, progress_line, done), each tagged with a request id. Exact.
// - older logs without marks: rebuilt from the events that already existed (app heard, card_shown, card_run,
//   ipc route, route_ai / route_instant, area named / focus, ipc look, app say, voice timing). Close, not exact:
//   "first audio" there is the say line plus the voice's own first_ms.
// Prints labels and milliseconds only, never what was said.
const fs = require("fs");
const os = require("os");
const path = require("path");

/** "16:58:55.024" -> ms of the day. */
function clock(t) {
  const m = /^(\d\d):(\d\d):(\d\d)\.(\d{1,3})$/.exec(String(t || ""));
  if (!m) return null;
  return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4].padEnd(3, "0");
}

/** Parse JSONL text into events with an absolute time (ms), keeping order. Midnight wraps forward. */
function readEvents(text) {
  const out = [];
  let dayAdd = 0;
  let last = null;
  for (const line of String(text || "").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    let at = clock(e.t);
    if (at === null) continue;
    if (last !== null && at + dayAdd < last - 12 * 3600e3) dayAdd += 24 * 3600e3;
    at += dayAdd;
    last = at;
    out.push({ ...e, at });
  }
  return out;
}

const MARKS = ["heard_final", "think_pose", "route_start", "route_done", "capture_done", "locate_done", "box_shown", "first_step_ready", "first_audio", "progress_line", "done"];

/** Requests from the new timing marks: { req, how, kind, marks: { label: ms since heard_final } } */
function fromMarks(events) {
  const reqs = new Map();
  for (const e of events) {
    if (e.src !== "lat" || !e.req) continue;
    let r = reqs.get(e.req);
    if (!r) reqs.set(e.req, (r = { req: e.req, source: "marks", kind: "", how: "", t0: null, marks: {} }));
    if (e.ev === "heard_final") r.t0 = e.at;
    if (e.kind && !r.kind) r.kind = String(e.kind);
    if (e.how && !r.how) r.how = String(e.how);
    const dt = typeof e.dt === "number" ? e.dt : r.t0 !== null ? e.at - r.t0 : null;
    if (dt !== null && r.marks[e.ev] === undefined) r.marks[e.ev] = dt;
  }
  // a line that went nowhere (a bare "Hey Milo", room talk) has only its heard_final: not a request
  return [...reqs.values()].filter((r) => Object.keys(r.marks).length > 1);
}

/** A line said this long after the request is not its answer (a later heads-up, a nudge). */
const LEGACY_WINDOW_MS = 60_000;

/** Requests rebuilt from the events older versions already logged. */
function fromLegacy(events) {
  const out = [];
  let cur = null;
  const close = () => {
    if (cur && (cur.isCommand || Object.keys(cur.marks).length > 1)) out.push(cur);
    cur = null;
  };
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.src === "lat") continue;
    if (e.src === "app" && e.ev === "heard") {
      close();
      cur = { req: `L${out.length + 1}`, source: "legacy", kind: "", how: "", t0: e.at, isCommand: false, marks: { heard_final: 0 }, sayAt: null, lookDone: null, lookSayAt: null };
      continue;
    }
    if (!cur) continue;
    const dt = e.at - cur.t0;
    const set = (k, v = dt) => {
      if (cur.marks[k] === undefined) cur.marks[k] = v;
    };
    if (e.src === "app" && (e.ev === "card_shown" || e.ev === "card_skipped")) set("think_pose"), (cur.isCommand = true);
    else if (e.src === "app" && e.ev === "card_run") set("card_run"), set("think_pose"), (cur.isCommand = true);
    else if (e.src === "ipc" && e.ev === "route") {
      // the line is written when the router answered; its "ms" is how long that call took
      set("route_done");
      if (typeof e.ms === "number") set("route_start", Math.max(0, dt - e.ms));
      if (e.out && e.out.kind && !cur.kind) cur.kind = e.out.kind;
      cur.how = cur.how || "ai";
      cur.isCommand = true;
    } else if (e.src === "app" && (e.ev === "route_ai" || e.ev === "route_instant")) {
      if (!cur.kind && e.kind) cur.kind = e.kind;
      if (e.ev === "route_instant") {
        cur.how = cur.how || "local";
        set("route_done");
      }
      cur.isCommand = true;
    } else if (e.src === "area" && e.ev === "named") set("locate_done");
    else if (e.src === "ipc" && e.ev === "look") {
      // older versions drew the box when the whole lesson came back
      set("box_shown");
      set("first_step_ready");
      if (typeof e.ms === "number") set("capture_start_est", Math.max(0, dt - e.ms));
      cur.lookDone = e.at;
      if (!cur.kind) cur.kind = "look";
    } else if (e.src === "app" && e.ev === "say") {
      if (dt > LEGACY_WINDOW_MS) continue; // a heads-up long after: not this request's answer
      if (cur.sayAt === null) cur.sayAt = e.at;
      if (cur.lookDone !== null && cur.lookSayAt === null) cur.lookSayAt = e.at;
      set("first_say");
    } else if (e.src === "voice" && e.ev === "timing" && typeof e.first_ms === "number" && cur.sayAt !== null && cur.marks.first_audio === undefined) {
      // the first line's sound started first_ms after it was asked for
      set("first_audio", cur.sayAt - cur.t0 + e.first_ms);
      if (cur.lookSayAt !== null) set("lesson_audio", cur.lookSayAt - cur.t0 + e.first_ms);
    } else if (e.src === "voice" && e.ev === "timing" && typeof e.first_ms === "number" && cur.lookSayAt !== null && cur.marks.lesson_audio === undefined) {
      set("lesson_audio", cur.lookSayAt - cur.t0 + e.first_ms);
    }
  }
  close();
  return out;
}

function median(xs) {
  const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

const COLS = ["think_pose", "route_done", "card_run", "locate_done", "box_shown", "first_step_ready", "first_say", "first_audio", "lesson_audio", "progress_line", "done"];

/** Everything the report says, as data (tests use this). */
function report(texts) {
  const events = texts.flatMap((t) => readEvents(t));
  const marked = fromMarks(events);
  const legacy = marked.length ? [] : fromLegacy(events);
  const reqs = marked.length ? marked : legacy;
  const cols = [...new Set([...MARKS.filter((m) => m !== "heard_final"), ...COLS])].filter((c) => reqs.some((r) => r.marks[c] !== undefined));
  const medians = {};
  for (const c of cols) medians[c] = median(reqs.map((r) => r.marks[c]));
  const byKind = {};
  for (const r of reqs) {
    const k = r.kind || "?";
    (byKind[k] = byKind[k] || []).push(r);
  }
  const kinds = {};
  for (const [k, rs] of Object.entries(byKind)) {
    kinds[k] = { n: rs.length };
    for (const c of cols) {
      const m = median(rs.map((r) => r.marks[c]));
      if (m !== null) kinds[k][c] = m;
    }
  }
  return { source: marked.length ? "marks" : "legacy", requests: reqs, cols, medians, kinds };
}

const fmt = (v) => (typeof v === "number" ? (v / 1000).toFixed(2) + "s" : "-");

function print(r, write = (s) => process.stdout.write(s + "\n")) {
  write(`Source: ${r.source === "marks" ? "timing marks" : "rebuilt from older events (approximate)"}. Times are seconds after the student's words were final.`);
  write("");
  write(["req", "kind", "how", ...r.cols].map((c) => c.padEnd(12)).join(""));
  for (const q of r.requests) write([q.req, q.kind || "?", q.how || "", ...r.cols.map((c) => fmt(q.marks[c]))].map((c) => String(c).slice(0, 11).padEnd(12)).join(""));
  write("");
  write(["MEDIAN", "", "", ...r.cols.map((c) => fmt(r.medians[c]))].map((c) => String(c).padEnd(12)).join(""));
  write("");
  write("Median by kind:");
  for (const [k, v] of Object.entries(r.kinds)) write(`  ${k} (n=${v.n}): ` + r.cols.filter((c) => v[c] !== undefined).map((c) => `${c} ${fmt(v[c])}`).join(", "));
}

function newestLog() {
  const dir = path.join(os.homedir(), "Milo Logs");
  const files = fs.readdirSync(dir).filter((f) => /^session-[\d-]+\.jsonl$/.test(f)).sort();
  return files.length ? [path.join(dir, files[files.length - 1])] : [];
}

if (require.main === module) {
  const files = process.argv.slice(2).length ? process.argv.slice(2) : newestLog();
  if (!files.length) {
    console.error("No session logs given or found in ~/Milo Logs.");
    process.exit(1);
  }
  print(report(files.map((f) => fs.readFileSync(f, "utf8"))));
}

module.exports = { readEvents, fromMarks, fromLegacy, report, median, print, clock };
