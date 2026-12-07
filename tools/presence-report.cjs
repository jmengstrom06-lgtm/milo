// Did Milo LOOK like he was listening every time the student talked to him? From session logs (JSONL). Free: no
// AI, no network. Plain Node, no install.
// Usage: node tools/presence-report.cjs [session.jsonl ...]   (no files: the newest log in ~/Milo Logs)
//
// One row per line the student said to Milo (a wake, a line in an answer or follow-up window, a lesson control):
//   start      the mic heard them start (ears start)
//   seen       first sign he heard: a probable-name look (app maybe_name), a wake (app wake), or a lesson control
//   listen     the body switched to the listen moment (look moment m=listen)
//   think      the body left listening for think / read / weave / resonance after the line
//   card       the "Got it" card: ran by itself (auto), cancelled, or stuck (shown and nothing after it)
// Targets (spec Dec 7): seen <= 300 ms after the name, listen shown on every line, cards never stuck.
// Prints labels and milliseconds only, never what was said.
const fs = require("fs");
const os = require("os");
const path = require("path");

function clock(t) {
  const m = /^(\d\d):(\d\d):(\d\d)\.(\d{1,3})$/.exec(String(t || ""));
  if (!m) return null;
  return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4].padEnd(3, "0");
}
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
    const c = clock(e.t);
    if (c == null) continue;
    if (last != null && c + dayAdd < last - 6 * 3600e3) dayAdd += 24 * 3600e3;
    e.at = c + dayAdd;
    last = e.at;
    out.push(e);
  }
  return out;
}

/** The rows for one session's events. (pure: exported for the tests) */
function presenceRows(evs) {
  const rows = [];
  let cur = null;
  let moment = "";
  const close = () => {
    if (cur) rows.push(cur);
    cur = null;
  };
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const k = `${e.src}:${e.ev}`;
    if (k === "look:moment") {
      moment = String(e.m || "");
      if (cur && moment === "listen" && cur.listen == null) cur.listen = e.at - cur.start;
      if (cur && cur.listen != null && cur.think == null && moment !== "listen" && cur.ended) cur.think = e.at - cur.ended;
      continue;
    }
    if (k === "ears:start") {
      // a new line; one already about Milo stays its own row
      if (cur && !cur.forMilo) cur = null;
      else close();
      cur = { start: e.at, forMilo: false, seen: null, how: "", listen: moment === "listen" ? 0 : null, think: null, ended: null, card: "" };
      continue;
    }
    if (!cur) continue;
    if (k === "app:maybe_name" || k === "app:wake" || k === "ears:local_command") {
      cur.forMilo = true;
      if (cur.seen == null) {
        cur.seen = e.at - cur.start;
        cur.how = k === "app:maybe_name" ? "maybe" : k === "app:wake" ? "wake" : "control";
      }
    }
    if (k === "app:heard") {
      cur.forMilo = cur.forMilo || e.addressed || e.followWindow || e.pushToTalk;
      cur.ended = e.at;
    }
    if (k === "ears:end" && cur.ended == null) cur.ended = e.at;
    if (k === "ears:dropped" && !cur.forMilo) cur = null;
    if (k === "app:card_shown") {
      cur.card = "stuck";
      const next = evs.slice(i + 1).find((x) => x.src === "app" && /^card_(run|cancel|corrected)$/.test(x.ev));
      if (next) cur.card = next.ev === "card_run" ? (next.waitedMs != null ? `auto ${next.waitedMs}ms` : "ran") : next.ev.slice(5);
    }
  }
  close();
  return rows.filter((r) => r.forMilo);
}

function report(file) {
  const rows = presenceRows(readEvents(fs.readFileSync(file, "utf8")));
  const ms = (v) => (v == null ? "-" : `${Math.round(v)}`);
  console.log(`\n${path.basename(file)}: ${rows.length} lines to Milo`);
  console.log("  start-to-seen  how      listen  card");
  let noListen = 0;
  let stuck = 0;
  for (const r of rows) {
    if (r.listen == null) noListen++;
    if (r.card === "stuck") stuck++;
    console.log(`  ${ms(r.seen).padStart(8)} ms  ${r.how.padEnd(7)}  ${r.listen == null ? "NO    " : `${ms(r.listen)} ms`.padEnd(6)}  ${r.card}`);
  }
  console.log(`  -> listen look missing on ${noListen} of ${rows.length}; stuck cards: ${stuck}`);
}

if (require.main === module) {
  let files = process.argv.slice(2);
  if (!files.length) {
    const dir = path.join(os.homedir(), "Milo Logs");
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^session-.*\.jsonl$/.test(f)).sort() : [];
    files = all.slice(-1).map((f) => path.join(dir, f));
  }
  if (!files.length) console.log("No session logs found.");
  for (const f of files) report(f);
}

module.exports = { presenceRows, readEvents };
