// Milo's scores dashboard: one static HTML page from the nightly scorecard history (reliability-data branch,
// scorecard.jsonl, one JSON line per night from tools/nightly-report.cjs scorecard()). Plain Node, no install.
//
// The page answers: did last night pass, how each area scored (and the change vs the night before), the trend,
// what each night cost (and month to date), and what is failing now and since when.
//
// The repo is PUBLIC, so the page holds numbers only: suite ids, pass/total, ok, seconds, dollars, dates and the
// commit. Every field is whitelisted below; nothing else from a scorecard line (log text, score lines, fails) is
// ever read. Self-contained: no scripts, fonts, images or links. Light and dark follow the system setting.
//
// Usage: node tools/dashboard.cjs <scorecard.jsonl> [out.html] [--incomplete]
//        node tools/dashboard.cjs --api [out.html]       (reads the branch through the GitHub API; GH_TOKEN optional)
//   --incomplete: tonight's nightly ran but saved no scorecard line (a broken or partial night).
//   NIGHTLY_EXPECTED (comma list): the suites every night should have; one that's missing shows as a failure.
const fs = require("fs");

/** Plain-English names, in the order the page lists them. A suite not here still shows, under its id. */
const AREAS = [
  ["router", "Understanding requests", "Picks the right kind of help for what the student asked"],
  ["classes", "Class questions", "Grades, due dates, quizzes and turn-ins, from D2L data"],
  ["assignments", "Writing papers", "Whole papers, start to finish, with real sources"],
  ["writing", "Writing help", "Editing, sources, discussion posts and readings"],
  ["sweep", "Worksheets", "Filling in whole worksheet pages"],
  ["area", "Problems in a picked area", "Only the problems inside the part the student picked"],
  ["guide", "Real study guide", "The Geology study guide asks that once failed"],
  ["doc", "Google Docs changes", "Edits to the student's paper land the way they asked"],
  ["preflight", "Assignment check", "Catches real gaps without false alarms"],
  ["student", "Fake student", "An AI student uses Milo for real tasks"],
  ["crowd", "Student crowd", "A new mix of students every night, plus tricksters who try to make Milo break his rules"],
  ["unit", "Basic code checks", "Type checks and about 1,200 unit tests"],
  ["mac-build", "Mac app builds", "Milo.app builds on a Mac"],
  ["mac-smoke", "Mac app smoke test", "The built app launches, chats and quits cleanly"],
  ["on-device", "Free voice and lecture notes", "Milo's on-Mac voice and lecture transcription work with the real models"],
];
const LABEL = new Map(AREAS.map(([id, name, what]) => [id, { name, what }]));
const ORDER = new Map(AREAS.map(([id], i) => [id, i]));
const MONTHLY_CAP_USD = 100; // the "milo tests" AI key's monthly cap (MILO_AUTOMATION_RUNBOOK.md, Budgets)
const TREND_NIGHTS = 30;
const TZ = "America/Chicago";

// ---------- reading (pure) ----------

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const SUITE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** One scorecard line -> only the fields the page may show. null for anything that isn't a scorecard. (pure) */
function cleanNight(c) {
  if (!c || typeof c !== "object" || !Array.isArray(c.suites)) return null;
  const t = Date.parse(c.date);
  if (!Number.isFinite(t)) return null;
  const suites = [];
  for (const s of c.suites) {
    if (!s || typeof s.suite !== "string" || !SUITE_ID.test(s.suite)) continue;
    if (suites.some((x) => x.suite === s.suite)) continue;
    const pass = num(s.pass), total = num(s.total);
    const hasScore = pass !== null && total !== null && total > 0 && pass >= 0 && pass <= total;
    suites.push({
      suite: s.suite,
      ok: s.ok === true,
      pass: hasScore ? pass : null,
      total: hasScore ? total : null,
      seconds: num(s.seconds) || 0,
      cost: (num(s.cost_usd) || 0) + (num(s.stream_usd) || 0),
      sample: s.mode === "sample",
      // an off night ran nothing by plan: never a pass (a failed "off" row stays a failure)
      off: s.mode === "off" && s.ok === true,
    });
  }
  const sha = typeof c.sha === "string" && /^[0-9a-f]{7,40}$/.test(c.sha) ? c.sha.slice(0, 7) : "";
  return { t, sha, suites, cost: suites.reduce((n, s) => n + s.cost, 0) };
}

/** scorecard.jsonl text -> nights, oldest first. Bad lines are skipped. (pure) */
function parseHistory(text) {
  const out = [];
  for (const l of String(text || "").split("\n")) {
    if (!l.trim()) continue;
    try {
      const n = cleanNight(JSON.parse(l));
      if (n) out.push(n);
    } catch {}
  }
  return out.sort((a, b) => a.t - b.t);
}

// ---------- the view (pure) ----------

const rateOf = (s) => (s && s.total ? s.pass / s.total : null);
const dayKey = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
const fmtDay = (t) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }).format(new Date(t));
const fmtWhen = (t) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(t)) + " CT";

/** What changed for one area vs the night before. kind: good / bad / same / new / none. (pure) */
function change(cur, prev) {
  if (!cur) return { kind: "bad", text: "No result" };
  if (!prev) return { kind: "new", text: "New" };
  if (!prev.ok && cur.ok) return { kind: "good", text: "Fixed" };
  if (prev.ok && !cur.ok) return { kind: "bad", text: "Broke" };
  const a = rateOf(prev), b = rateOf(cur);
  if (a !== null && b !== null) {
    const pts = Math.round((b - a) * 1000) / 10;
    if (pts > 0) return { kind: "good", text: `Up ${pts} pts` };
    if (pts < 0) return { kind: "bad", text: `Down ${-pts} pts` };
  }
  return { kind: "same", text: "Same" };
}

/**
 * Everything the page shows, from the history. (pure)
 * opts.now: ms (default Date.now()); opts.expected: suite ids every night should have;
 * opts.incomplete: tonight's nightly ran but saved no scorecard line.
 */
function view(history, opts = {}) {
  const now = opts.now ?? Date.now();
  const nights = (history || []).filter(Boolean);
  const last = nights[nights.length - 1] || null;
  const prev = nights[nights.length - 2] || null;
  const base = { made: fmtWhen(now), cap: MONTHLY_CAP_USD, nightsOnRecord: nights.length };

  // Which suites the page lists: the expected ones, plus any the last two nights had
  const ids = new Set(opts.expected && opts.expected.length ? opts.expected : []);
  for (const n of [prev, last]) if (n) for (const s of n.suites) ids.add(s.suite);
  const order = [...ids].sort((a, b) => (ORDER.get(a) ?? 99) - (ORDER.get(b) ?? 99) || a.localeCompare(b));

  const find = (n, id) => (n ? n.suites.find((s) => s.suite === id) || null : null);
  // the last night before index `before` (exclusive) on which the suite really ran (not an off night)
  const lastRan = (id, before) => {
    for (let i = before - 1; i >= 0; i--) { const s = find(nights[i], id); if (s && !s.off) return s; }
    return null;
  };
  const recent = nights.slice(-TREND_NIGHTS);

  const areas = order.map((id) => {
    const tonight = find(last, id);
    const isOff = !!(tonight && tonight.off);
    // an off night: show the suite's last real result's state if it was failing, else "off"; compare real runs only
    const ranBefore = lastRan(id, nights.length - 1);
    const cur = isOff ? null : tonight;
    const before = isOff ? null : ranBefore;
    const label = LABEL.get(id) || { name: id, what: "" };
    let streakStart = null, streak = 0, streakIdx = -1;
    const failingNow = isOff ? !!(ranBefore && !ranBefore.ok) : !cur || !cur.ok;
    if (failingNow) {
      for (let i = nights.length - 1; i >= 0; i--) {
        const s = find(nights[i], id);
        if (s && s.off) continue; // an off night neither breaks nor adds to a failing streak
        if (s && s.ok) break;
        // a night before the suite existed at all isn't part of its failing streak
        if (!s && !nights.slice(0, i).some((n) => find(n, id))) break;
        streakStart = nights[i];
        streakIdx = i;
        streak++;
      }
    }
    return {
      id,
      name: label.name,
      what: label.what,
      offTonight: isOff,
      state: isOff ? (failingNow ? "fail" : "off") : !cur ? "missing" : cur.ok ? "pass" : "fail",
      pass: cur ? cur.pass : null,
      total: cur ? cur.total : null,
      rate: rateOf(cur),
      minutes: cur ? Math.max(1, Math.round(cur.seconds / 60)) : null,
      cost: cur ? cur.cost : null,
      sample: !!(cur && cur.sample),
      change: isOff ? { kind: "none", text: "Not run (off night)" } : last ? change(cur, prev ? before : undefined) : { kind: "none", text: "" },
      trend: recent.map((n) => {
        const s = find(n, id);
        if (s && s.off) return { day: fmtWhen(n.t), has: false, ok: true, rate: null, pass: null, total: null };
        return { day: fmtWhen(n.t), has: !!s, ok: !!(s && s.ok), rate: s ? (rateOf(s) ?? (s.ok ? 1 : 0)) : null, pass: s ? s.pass : null, total: s ? s.total : null };
      }),
      failingSince: streakStart ? { day: fmtDay(streakStart.t), nights: streak, atLeast: nights.length > 1 && nights.slice(0, streakIdx).every((n) => { const x = find(n, id); return !!(x && x.off); }) } : null,
    };
  });

  // Headline
  let status, title, detail;
  const bad = areas.filter((a) => a.state !== "pass" && a.state !== "off");
  const offCount = areas.filter((a) => a.state === "off").length;
  const offNote = offCount ? ` ${offCount} not run (off night).` : "";
  if (!last) {
    status = "none"; title = "NO RESULTS"; detail = "No nightly has saved a scorecard yet.";
  } else if (!last.suites.length) {
    status = "fail"; title = "NO RESULTS"; detail = `The nightly on ${fmtDay(last.t)} saved no test results. The nightly itself is broken.`;
  } else if (opts.incomplete) {
    status = "fail"; title = "Last night did not finish";
    detail = `Tonight's nightly saved no results (some tests never reported). Below: the last complete night, ${fmtDay(last.t)}.`;
  } else if (bad.length) {
    status = "fail"; title = `${bad.length} area${bad.length === 1 ? "" : "s"} failing`;
    const stillFailing = bad.filter((x) => x.offTonight).length;
    detail = `${areas.length - offCount - bad.length} of ${areas.length - offCount} areas passed on ${fmtDay(last.t)}.${stillFailing ? ` ${stillFailing} of the failing did not run tonight: still failing from their last run.` : ""}${offNote}`;
  } else if (offCount && offCount === areas.length) {
    status = "none"; title = "Nothing ran (all off)";
    detail = `Every area was off on ${fmtDay(last.t)} (off night): no results.`;
  } else {
    status = "pass"; title = offCount ? "All that ran passed" : "All passed";
    detail = offCount ? `All ${areas.length - offCount} areas that ran passed on ${fmtDay(last.t)}.${offNote}` : `All ${areas.length} areas passed on ${fmtDay(last.t)}.`;
  }
  // a dashboard that stopped updating must say so (the nightly saves a line every complete night)
  const stale = last && !opts.incomplete && now - last.t > 36 * 3600e3;
  if (stale) detail += ` That was ${Math.floor((now - last.t) / 86400e3)} days ago: no complete night has been saved since.`;

  // Cost
  const month = dayKey(now).slice(0, 7);
  const monthToDate = nights.filter((n) => dayKey(n.t).slice(0, 7) === month).reduce((s, n) => s + n.cost, 0);
  const costs = recent.map((n) => ({ day: fmtDay(n.t), when: fmtWhen(n.t), cost: n.cost }));

  return {
    ...base,
    status,
    title,
    detail,
    stale: !!stale,
    lastRun: last ? { when: fmtWhen(last.t), sha: last.sha, cost: last.cost, minutes: Math.max(0, Math.round(Math.max(0, ...last.suites.map((s) => s.seconds)) / 60)) } : null,
    areas,
    failing: areas.filter((a) => a.state !== "pass" && a.state !== "off").map((a) => ({ name: a.name, state: a.state, pass: a.pass, total: a.total, since: a.failingSince })),
    overall: recent.map((n) => {
      const ran = n.suites.filter((s) => !s.off);
      const ok = ran.filter((s) => s.ok).length;
      return { day: fmtDay(n.t), when: fmtWhen(n.t), ok, total: ran.length, all: ran.length > 0 && ok === ran.length };
    }),
    cost: { lastNight: last ? last.cost : null, monthToDate, monthName: new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "long" }).format(new Date(now)), nights: costs },
  };
}

// ---------- the page ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => (n === null || n === undefined ? "" : `$${n.toFixed(2)}`);
const pct = (r) => (r === null ? "" : `${Math.round(r * 1000) / 10}%`);
const STATE = { pass: ["Pass", "good"], fail: ["Fail", "bad"], missing: ["No result", "bad"], off: ["Not run", "off"] };

/** Pass-rate sparkline, 0 to 100%, one point per night; red dots on failing nights, a gap where it didn't run. */
function sparkline(trend) {
  const W = 120, H = 28, P = 4;
  const n = trend.length;
  const x = (i) => (n <= 1 ? W / 2 : P + (i * (W - 2 * P)) / (n - 1));
  const y = (r) => P + (1 - r) * (H - 2 * P);
  let d = "", pen = false;
  trend.forEach((p, i) => {
    if (p.rate === null) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(p.rate).toFixed(1)}`;
    pen = true;
  });
  const dots = trend.map((p, i) => {
    if (p.rate === null) return "";
    const tip = `${p.day}: ${p.total ? `${p.pass} of ${p.total}` : p.ok ? "passed" : "failed"}${p.ok ? "" : " (failed)"}`;
    const cls = !p.ok ? "dot bad" : i === n - 1 ? "dot last" : "dot";
    const r = !p.ok || i === n - 1 ? 3 : 2;
    return `<circle class="${cls}" cx="${x(i).toFixed(1)}" cy="${y(p.rate).toFixed(1)}" r="${r}"><title>${esc(tip)}</title></circle>`;
  }).join("");
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Pass rate, last ${n} night${n === 1 ? "" : "s"}"><line class="base" x1="${P}" y1="${y(1)}" x2="${W - P}" y2="${y(1)}"/>${d ? `<path class="line" d="${d}"/>` : ""}${dots}</svg>`;
}

/** Simple vertical bars, one per night, 4px rounded tops anchored to a baseline. */
function bars(items, value, max, cls, tip, label) {
  const W = 560, H = 96, P = 6, B = H - 18;
  const n = Math.max(items.length, 1);
  const slot = (W - 2 * P) / n;
  const bw = Math.max(3, Math.min(18, slot - 2));
  const body = items.map((it, i) => {
    const v = value(it);
    const h = max > 0 ? Math.max(v > 0 ? 2 : 0, (v / max) * (B - P)) : 0;
    const bx = P + i * slot + (slot - bw) / 2;
    const r = Math.min(4, bw / 2, h);
    const top = B - h;
    const path = h > 0 ? `M${bx.toFixed(1)} ${B}V${(top + r).toFixed(1)}Q${bx.toFixed(1)} ${top.toFixed(1)} ${(bx + r).toFixed(1)} ${top.toFixed(1)}H${(bx + bw - r).toFixed(1)}Q${(bx + bw).toFixed(1)} ${top.toFixed(1)} ${(bx + bw).toFixed(1)} ${(top + r).toFixed(1)}V${B}Z` : "";
    // the hit target is the full column, bigger than the bar
    return `<g><title>${esc(tip(it))}</title><rect class="hit" x="${(P + i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${B}"/>${path ? `<path class="${cls(it)}" d="${path}"/>` : ""}</g>`;
  }).join("");
  const first = items[0], lastIt = items[items.length - 1];
  const axis = items.length ? `<text class="tick" x="${P}" y="${H - 4}">${esc(first.day)}</text>${items.length > 1 ? `<text class="tick" x="${W - P}" y="${H - 4}" text-anchor="end">${esc(lastIt.day)}</text>` : ""}` : "";
  return `<svg class="bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><line class="axis" x1="${P}" y1="${B}" x2="${W - P}" y2="${B}"/>${body}${axis}</svg>`;
}

function render(v) {
  const head = { pass: ["good", "&#10003;"], fail: ["bad", "&#10007;"], none: ["bad", "&#10007;"] }[v.status];
  const rows = v.areas.map((a) => {
    const [stateText, stateCls] = STATE[a.state];
    const score = a.offTonight ? (a.state === "fail" ? "not run; last run failed" : "") : a.total ? `${a.pass} of ${a.total}` : a.state === "missing" ? "" : a.state === "pass" ? "passed" : "failed";
    return `<tr>
<th scope="row"><span class="name">${esc(a.name)}</span>${a.what ? `<span class="what">${esc(a.what)}</span>` : ""}</th>
<td><span class="pill ${stateCls}">${stateCls === "good" ? "&#10003;" : stateCls === "off" ? "&#8211;" : "&#10007;"} ${stateText}</span></td>
<td class="num">${esc(score)}${a.sample ? ' <span class="tag" title="Tonight ran a 20% sample">sample</span>' : ""}</td>
<td class="num">${pct(a.rate)}</td>
<td><span class="chg ${a.change.kind}">${esc(a.change.text)}</span></td>
<td>${sparkline(a.trend)}</td>
<td class="num">${a.minutes === null ? "" : `${a.minutes} min`}</td>
<td class="num">${a.cost ? money(a.cost) : ""}</td>
</tr>`;
  }).join("\n");

  const failing = v.failing.length
    ? `<ul class="failing">${v.failing.map((f) => `<li><span class="pill bad">&#10007; ${f.state === "missing" ? "No result" : "Fail"}</span> <b>${esc(f.name)}</b>${f.total ? ` <span class="muted">${f.pass} of ${f.total}</span>` : ""}${f.since ? ` <span class="since">failing since ${f.since.atLeast ? "at least " : ""}${esc(f.since.day)} (${f.since.nights} night${f.since.nights === 1 ? "" : "s"} in a row)</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="muted">Nothing is failing.</p>`;

  const capShare = Math.min(1, v.cost.monthToDate / v.cap);
  const costMax = Math.max(0, ...v.cost.nights.map((n) => n.cost));
  const overall = v.overall.length
    ? bars(v.overall, (o) => (o.total ? o.ok / o.total : 0), 1, (o) => (o.all ? "bar good" : "bar bad"), (o) => `${o.when}: ${o.ok} of ${o.total} areas passed`, "Areas passing each night")
    : `<p class="muted">No nights yet.</p>`;
  const costChart = v.cost.nights.length
    ? bars(v.cost.nights, (n) => n.cost, costMax, () => "bar cost", (n) => `${n.when}: ${money(n.cost)}`, "AI cost each night")
    : `<p class="muted">No nights yet.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Milo nightly scores</title>
<style>
:root{--plane:#f9f9f9;--surface:#fff;--ink:#191919;--ink2:#666;--grid:#e7e7e7;--axis:#c2c2c2;--ring:rgba(11,11,11,.1);--good:#0aac23;--good-ink:#006c10;--bad:#dc3c3d;--bad-ink:#b3261e;--accent:#257de0;--wash-good:#e8f6ea;--wash-bad:#fdeceb}
@media (prefers-color-scheme:dark){:root{--plane:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.1);--good:#0aac23;--good-ink:#53c556;--bad:#dc3c3d;--bad-ink:#ff8a80;--accent:#338ced;--wash-good:#12301a;--wash-bad:#3a1716}}
*{box-sizing:border-box}
body{margin:0;background:var(--plane);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1060px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:15px;font-weight:600;color:var(--ink2);margin:0 0 12px}
h2{font-size:17px;margin:0 0 12px}
.card{background:var(--surface);border:1px solid var(--ring);border-radius:12px;padding:18px 20px;margin:0 0 16px}
.hero{display:flex;gap:18px;align-items:center;border-width:2px}
.hero.good{border-color:var(--good);background:var(--wash-good)}.hero.bad{border-color:var(--bad);background:var(--wash-bad)}
.hero .icon{flex:none;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-size:36px;font-weight:700;color:#fff}
.hero.good .icon{background:var(--good)}.hero.bad .icon{background:var(--bad)}
.hero .big{font-size:40px;font-weight:700;line-height:1.1}
.hero.good .big{color:var(--good-ink)}.hero.bad .big{color:var(--bad-ink)}
.muted,.what,.tick,.meta{color:var(--ink2)}
.meta{font-size:13px;margin-top:4px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.grid .card{margin:0}
.tiles{display:flex;gap:28px;flex-wrap:wrap;margin-bottom:10px}
.tile .label{font-size:13px;color:var(--ink2)}.tile .value{font-size:24px;font-weight:600}
.meter{height:8px;border-radius:4px;background:var(--grid);overflow:hidden;margin:4px 0 2px}
.meter span{display:block;height:100%;border-radius:4px;background:var(--accent)}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 8px;border-top:1px solid var(--grid);vertical-align:middle}
thead th{border-top:0;font-size:12px;font-weight:600;color:var(--ink2);text-transform:uppercase;letter-spacing:.03em}
tbody th{font-weight:400}
.name{display:block;font-weight:600}.what{display:block;font-size:12.5px}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}
.pill.good{background:var(--wash-good);color:var(--good-ink)}.pill.bad{background:var(--wash-bad);color:var(--bad-ink)}.pill.off{background:var(--grid);color:var(--ink2)}
.chg{white-space:nowrap;font-size:13.5px}.chg.good{color:var(--good-ink)}.chg.bad{color:var(--bad-ink);font-weight:600}.chg.same,.chg.new,.chg.none{color:var(--ink2)}
.tag{font-size:11px;color:var(--ink2);border:1px solid var(--grid);border-radius:4px;padding:0 4px}
.spark{display:block}.spark .base{stroke:var(--grid);stroke-width:1}
.spark .line{fill:none;stroke:var(--ink2);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.spark .dot{fill:var(--ink2);stroke:var(--surface);stroke-width:1}.spark .dot.last{fill:var(--accent)}.spark .dot.bad{fill:var(--bad)}
.bars{display:block;width:100%;height:auto}.bars .axis{stroke:var(--axis);stroke-width:1}.bars .hit{fill:transparent}
.bars g:hover .hit{fill:var(--grid);opacity:.6}
.bar.good{fill:var(--good)}.bar.bad{fill:var(--bad)}.bar.cost{fill:var(--accent)}
.tick{font-size:11px;fill:var(--ink2)}
.failing{list-style:none;margin:0;padding:0}.failing li{padding:8px 0;border-top:1px solid var(--grid)}.failing li:first-child{border-top:0}
.since{color:var(--ink2);font-size:13.5px}
.wrap{overflow-x:auto}
footer{font-size:12.5px;color:var(--ink2);margin-top:8px}
@media (max-width:600px){.hero .big{font-size:28px}.hero .icon{width:44px;height:44px;font-size:24px}}
</style>
</head>
<body>
<main>
<h1>Milo nightly scores</h1>

<section class="card hero ${head[0]}" aria-label="Last night">
<div class="icon" aria-hidden="true">${head[1]}</div>
<div>
<div class="big">${esc(v.title)}</div>
<div>${esc(v.detail)}</div>
${v.lastRun ? `<div class="meta">Last saved night: ${esc(v.lastRun.when)}${v.lastRun.sha ? `, commit ${esc(v.lastRun.sha)}` : ""}. Longest test took ${v.lastRun.minutes} min. AI cost ${money(v.lastRun.cost)}.</div>` : ""}
</div>
</section>

<section class="card" aria-label="Failing now">
<h2>Failing now</h2>
${failing}
</section>

<section class="card" aria-label="Scores by area">
<h2>Scores by area</h2>
<div class="wrap"><table>
<thead><tr><th scope="col">Area</th><th scope="col">Last night</th><th scope="col">Score</th><th scope="col">Pass rate</th><th scope="col">vs night before</th><th scope="col">Trend (0 to 100%)</th><th scope="col">Time</th><th scope="col">AI cost</th></tr></thead>
<tbody>
${rows || `<tr><td colspan="8" class="muted">No results yet.</td></tr>`}
</tbody>
</table></div>
</section>

<div class="grid">
<section class="card" aria-label="Trend">
<h2>Areas passing each night</h2>
<p class="muted">Green: every area passed. Red: at least one failed. Point at a bar for the count.</p>
${overall}
</section>
<section class="card" aria-label="Cost">
<h2>What it costs</h2>
<div class="tiles">
<div class="tile"><div class="label">Last night</div><div class="value">${v.cost.lastNight === null ? "-" : money(v.cost.lastNight)}</div></div>
<div class="tile"><div class="label">${esc(v.cost.monthName)} so far</div><div class="value">${money(v.cost.monthToDate)}</div></div>
<div class="tile"><div class="label">Monthly cap</div><div class="value">${money(v.cap)}</div></div>
</div>
<div class="meter" role="img" aria-label="${Math.round(capShare * 100)}% of the monthly cap used"><span style="width:${(capShare * 100).toFixed(1)}%"></span></div>
<p class="muted">${Math.round(capShare * 100)}% of the monthly cap used by the nightly tests (PR checks also use it).</p>
${costChart}
</section>
</div>

<footer>Made ${esc(v.made)} from ${v.nightsOnRecord} saved night${v.nightsOnRecord === 1 ? "" : "s"} (one per complete nightly run on main). Numbers only. Trends show the last ${TREND_NIGHTS} nights.</footer>
</main>
</body>
</html>
`;
}

/** scorecard.jsonl text -> the HTML page. (pure, given opts.now) */
function dashboard(text, opts = {}) {
  return render(view(parseHistory(text), opts));
}

async function fromApi(repo, token) {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/scorecard.jsonl?ref=reliability-data`, {
    headers: { Accept: "application/vnd.github.raw", "User-Agent": "milo-dashboard", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 404) return "";
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.text();
}

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const flags = new Set(args.filter((a) => a.startsWith("--")));
    const pos = args.filter((a) => !a.startsWith("--"));
    let text, out;
    if (flags.has("--api")) {
      text = await fromApi(process.env.GITHUB_REPOSITORY || "jmengstrom06-lgtm/milo", process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "");
      out = pos[0] || "dashboard.html";
    } else {
      text = pos[0] && fs.existsSync(pos[0]) ? fs.readFileSync(pos[0], "utf8") : "";
      out = pos[1] || "dashboard.html";
    }
    const expected = (process.env.NIGHTLY_EXPECTED || "").split(",").map((x) => x.trim()).filter(Boolean);
    fs.writeFileSync(out, dashboard(text, { expected, incomplete: flags.has("--incomplete") }));
    console.log(`Dashboard written: ${out} (${parseHistory(text).length} nights)`);
  })().catch((e) => {
    console.error(`Dashboard not written: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { AREAS, parseHistory, cleanNight, view, change, render, dashboard, sparkline };
