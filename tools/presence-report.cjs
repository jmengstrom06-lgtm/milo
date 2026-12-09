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

/** The rows for one session's events. (pure: exported for the tests)
 *  A row is a line that was really for Milo: a wake, a lesson control, or a line he took (heard). A probable-name
 *  look that no wake followed is counted apart (falseMaybes), never as a line. `listen` is measured from the line's
 *  start to the body CHANGING into listen during it (a leftover listen look counts as 0 only if he was already
 *  waiting for this answer). Card outcomes are looked up only until the next line or card. */
function presenceRows(evs) {
  const rows = [];
  let falseMaybes = 0;
  let cur = null;
  let moment = "";
  const close = () => {
    if (cur && cur.real) rows.push(cur);
    else if (cur && cur.maybe) falseMaybes++;
    cur = null;
  };
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const k = `${e.src}:${e.ev}`;
    if (k === "look:moment") {
      const was = moment;
      moment = String(e.m || "");
      if (cur && moment === "listen" && was !== "listen" && cur.listen == null) cur.listen = e.at - cur.start;
      if (cur && cur.listen != null && cur.think == null && moment !== "listen" && cur.ended != null) cur.think = e.at - cur.ended;
      continue;
    }
    if (k === "ears:start") {
      if (cur && cur.real && cur.ended == null) continue; // the same line, restarted by the engine
      close();
      cur = { start: e.at, real: false, maybe: false, seen: null, how: "", listen: moment === "listen" ? 0 : null, think: null, ended: null, card: "" };
      continue;
    }
    if (!cur) continue;
    if (k === "app:maybe_name") {
      cur.maybe = true;
      if (cur.seen == null) (cur.seen = e.at - cur.start), (cur.how = "maybe");
    }
    if (k === "app:wake" || k === "ears:local_command") {
      cur.real = true;
      if (cur.seen == null) (cur.seen = e.at - cur.start), (cur.how = k === "app:wake" ? "wake" : "control");
    }
    if (k === "app:heard") {
      cur.real = cur.real || !!(e.addressed || e.followWindow || e.pushToTalk);
      cur.ended = e.at;
    }
    if (k === "app:card_shown") {
      cur.card = "stuck";
      for (const x of evs.slice(i + 1)) {
        if ((x.src === "ears" && x.ev === "start") || (x.src === "app" && x.ev === "card_shown")) break;
        if (x.src === "app" && /^card_(run|cancel|corrected)$/.test(x.ev)) {
          cur.card = x.ev === "card_run" ? (x.waitedMs != null ? `auto ${x.waitedMs}ms` : "ran") : x.ev.slice(5);
          break;
        }
      }
    }
  }
  close();
  rows.falseMaybes = falseMaybes;
  return rows;
}

/** Speed and box checks for one session's events (spec Dec 7, add-on D). (pure: exported for the tests)
 *  Each check: { name, ok, n, worst, target, note }. ok is null when the log has nothing to judge it by.
 *   name_confirmed  from "name_heard" to "name_confirmed" on this Mac        target <= 600 ms
 *   first_word      from "name_heard" to the first live word, for a line that said the name AND the request
 *                   together                                                 target <= 1200 ms
 *                   (Dec 8: "Milo" said alone, then a breath, then the request, was counted here too: the
 *                   student's own pause was being timed as Milo's delay. Those lines are judged by words_ready.)
 *   words_ready     from "name_heard" to the live words being open and listening (every named line)  target <= 1000 ms
 *   follow_word     a line with no name (an answer, a follow-up): start to first word   target <= 1000 ms
 *   box_redrawn     the longest the box can have been out of place after the page last moved (measured)  target <= 300 ms
 *   box_missing     a part shown with no box while the problem was on screen target 0
 *   sent_early      a name was heard, and sound left the Mac, the stream started or a word showed BEFORE it was
 *                   confirmed (target 0). Getting the connection ready early (stream_early) is allowed. A line with no name (an answer in his go-ahead window) is not judged
 *                   here: tests/wakeEngineEars.test.ts and tests/micPrivacy.test.ts hold that rule.
 *   box_watch       CPU the page watching took (share of one core)           target < 3 % */
const TARGETS = { name_confirmed: 600, first_word: 1200, words_ready: 1000, follow_word: 1000, box_redrawn: 300, box_watch: 3 };
function speedChecks(evs) {
  const confirm = [];
  const first = [];
  const follow = [];
  const redraw = [];
  const watch = [];
  let missing = 0;
  let early = 0;
  let heardAt = null; // a name was heard and is not yet confirmed or dropped
  let confirmed = false;
  let lineAt = null;
  let lineNamed = false;
  let alone = false; // the name was said by itself (the request comes after a breath)
  const ready = [];
  for (const e of evs) {
    const k = `${e.src}:${e.ev}`;
    if (heardAt != null && e.at - heardAt > 15000) (heardAt = null), (confirmed = false); // (a name nothing came of)
    if (k === "ears:start") (lineAt = e.at), (lineNamed = false);
    if (k === "ears:name_heard") (heardAt = e.at), (confirmed = false), (lineNamed = true), (alone = false);
    if (k === "ears:wake_check" && heardAt != null && e.result === "woke_alone") alone = true;
    if (k === "ears:stream_open" && heardAt != null && confirmed) ready.push(e.at - heardAt);
    if (k === "ears:name_confirmed") {
      if (heardAt != null) confirm.push(e.at - heardAt);
      confirmed = true;
      lineNamed = true;
    }
    // (Dec 7: the connection may be got ready at the probable name, logged as stream_early. Sound on it, or the
    // stream itself being started, before the confirm is the failure.)
    if ((k === "ears:stream_open" || k === "ears:audio_out") && heardAt != null && !confirmed) early++;
    if (k === "ears:first_word") {
      if (heardAt != null && !confirmed) early++;
      if (heardAt != null && confirmed && !alone) first.push(e.at - heardAt);
      else if (!lineNamed && lineAt != null) follow.push(e.at - lineAt);
      heardAt = null;
      confirmed = false;
    }
    if (k === "ears:end" || k === "ears:dropped") (heardAt = null), (confirmed = false);
    if (k === "app:box_redrawn" && e.after === "scroll" && typeof e.ms === "number") redraw.push(e.ms);
    if (k === "app:box_missing" || k === "lesson:box_missing") missing++;
    if (k === "app:box_watch" && typeof e.cpu_pct === "number") watch.push(e.cpu_pct);
  }
  const max = (a) => (a.length ? Math.max(...a) : null);
  const timed = (name, a) => ({ name, n: a.length, worst: max(a), target: TARGETS[name], ok: a.length ? max(a) <= TARGETS[name] : null });
  return [
    timed("name_confirmed", confirm),
    timed("first_word", first),
    timed("words_ready", ready),
    timed("follow_word", follow),
    timed("box_redrawn", redraw),
    { name: "box_missing", n: missing, worst: missing, target: 0, ok: missing === 0 },
    { name: "sent_early", n: early, worst: early, target: 0, ok: early === 0 },
    { name: "box_watch", n: watch.length, worst: max(watch), target: TARGETS.box_watch, ok: watch.length ? max(watch) < TARGETS.box_watch : null },
  ];
}
/** The lesson itself (Dec 7, Jake: a thin notebook, "next" that said nothing, long waits). From one session's
 *  events. Each check: { name, ok, n, worst, target, unit }. (pure: exported for the tests)
 *   next_spoke     every lesson move ("next", "go back", a part) had him talking within 3 s      target 0 silent
 *   lesson_rescue  times a move had to be picked up again (stale run, error, silence, no lines)  target 0
 *   parts_lines    printed parts that got no lines in a lesson                                   target 0
 *   notebook       the middle notebook line of a teach lesson, in characters                     target >= 60
 *   first_step     from the look starting to the first line of the lesson being ready            target <= 15000 ms
 *  Lesson texts are only measured (lengths, labels), never printed. */
function lessonChecks(evs) {
  let silent = 0, moves = 0, rescue = 0, noLines = 0, lessons = 0;
  const writes = [];
  const first = [];
  let goAt = null;
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const k = `${e.src}:${e.ev}`;
    if (k === "app:lesson_nav" && typeof e.to === "number") {
      moves++;
      let spoke = false;
      for (let j = i + 1; j < evs.length && evs[j].at - e.at <= 3000; j++) if (evs[j].src === "app" && (evs[j].ev === "say" || evs[j].ev === "say_quiet")) spoke = true;
      if (!spoke) silent++;
    }
    if (k === "app:lesson_recover" || k === "app:lesson_go_error") rescue++;
    // (counted from when the look began, "look_go": before that he may have been asking "teach it, or do it?" and
    // waiting for the answer. An older log without look_go: from the end of their words, as before.)
    if (k === "lat:look_go") goAt = e.at;
    if (k === "lat:first_step_ready" && typeof e.dt === "number") {
      first.push(goAt != null ? e.at - goAt : e.dt);
      goAt = null;
    }
    if (k === "ipc:look" && e.out && e.out.ok && e.out.lesson && Array.isArray(e.out.lesson.steps)) {
      lessons++;
      const L = e.out.lesson;
      const norm = (x) => String(x || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      const tagged = new Set(L.steps.map((st) => norm(st && st.part)).filter(Boolean));
      for (const p of Array.isArray(L.parts) ? L.parts : []) if (p && norm(p.label) && !tagged.has(norm(p.label))) noLines++;
      if (Array.isArray(e.args) && e.args[0] === "teach") for (const st of L.steps) writes.push(String((st && st.write) || "").length);
    }
  }
  const mid = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
  const max = (a) => (a.length ? Math.max(...a) : null);
  return [
    { name: "next_spoke", n: moves, worst: silent, target: "0 silent", ok: moves ? silent === 0 : null },
    { name: "lesson_rescue", n: rescue, worst: rescue, target: "0", ok: moves || lessons ? rescue === 0 : null },
    { name: "parts_lines", n: lessons, worst: noLines, target: "0 without", ok: lessons ? noLines === 0 : null },
    { name: "notebook", n: writes.length, worst: mid(writes), target: ">= 60 chars", ok: writes.length ? mid(writes) >= 60 : null },
    { name: "first_step", n: first.length, worst: max(first), target: "<= 15000 ms", ok: first.length ? max(first) <= 15000 : null },
  ];
}

/** PASS only when nothing failed AND the two things Jake reported were really measured. */
function verdict(checks) {
  if (checks.some((c) => c.ok === false)) return "FAIL";
  const need = ["name_confirmed", "words_ready"];
  return need.every((n) => checks.find((c) => c.name === n)?.ok === true) ? "PASS" : "NOT MEASURED";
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
  console.log(`  -> listen look missing on ${noListen} of ${rows.length}; stuck cards: ${stuck}; probable-name looks with no wake: ${rows.falseMaybes}`);
  const checks = speedChecks(readEvents(fs.readFileSync(file, "utf8")));
  console.log("  check            worst      target     times  result");
  for (const c of checks) {
    const unit = c.name === "box_watch" ? "%" : /missing|early/.test(c.name) ? "" : " ms";
    const worst = c.worst == null ? "-" : `${c.worst}${unit}`;
    console.log(`  ${c.name.padEnd(15)}  ${worst.padStart(8)}  ${`${c.name === "box_watch" ? "<" : "<="} ${c.target}${unit}`.padStart(9)}  ${String(c.n).padStart(5)}  ${c.ok == null ? "not measured" : c.ok ? "pass" : "FAIL"}`);
  }
  // how long one look at the page took (the screenshot is nearly all of it): the box can't follow faster than this
  const w = readEvents(fs.readFileSync(file, "utf8")).filter((e) => e.src === "app" && e.ev === "box_watch").pop();
  if (w && w.look_ms != null) console.log(`  one look at the page: ${w.look_ms} ms on average, ${w.look_max_ms} ms at worst (${w.quick} of ${w.checks} were the quick kind)`);
  const lesson = lessonChecks(readEvents(fs.readFileSync(file, "utf8")));
  for (const c of lesson) console.log(`  ${c.name.padEnd(15)}  ${String(c.worst == null ? "-" : c.worst).padStart(8)}  ${String(c.target).padStart(13)}  ${String(c.n).padStart(5)}  ${c.ok == null ? "not measured" : c.ok ? "pass" : "FAIL"}`);
  const feed = readEvents(fs.readFileSync(file, "utf8")).filter((e) => e.src === "app" && e.ev === "box_feed");
  if (feed.length) console.log(`  live screen feed: ${feed.map((e) => (e.on ? "on" : `off (${e.why})`)).join(", ")}`);
  // The scorecard: how many of the checks that could be measured in this run passed. One number to watch go up.
  const all = [...checks, ...lesson].filter((c) => c.ok != null);
  console.log(`  SCORE: ${all.filter((c) => c.ok).length} of ${all.length} checks passed`);
  const v0 = verdict(checks);
  const v = lesson.some((c) => c.ok === false) ? "FAIL" : v0;
  console.log(`  RESULT: ${v}${v === "NOT MEASURED" ? " (say \"Hey Milo\" and a request in this build first)" : ""}`);
  return v;
}

if (require.main === module) {
  let files = process.argv.slice(2);
  if (!files.length) {
    const dir = path.join(os.homedir(), "Milo Logs");
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^session-.*\.jsonl$/.test(f)).sort() : [];
    files = all.slice(-1).map((f) => path.join(dir, f));
  }
  if (!files.length) console.log("No session logs found.");
  const all = files.map((f) => report(f));
  if (all.includes("FAIL")) process.exitCode = 1;
}

module.exports = { presenceRows, readEvents, speedChecks, lessonChecks, verdict, TARGETS };
