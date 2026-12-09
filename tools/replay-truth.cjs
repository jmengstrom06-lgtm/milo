#!/usr/bin/env node
// Makes expect.json for one real-screen recording (tests/fixtures/replay/<name>, see its README).
// Independent of the follower: for every picture it tries EVERY vertical position of the problem and compares row
// by row. The truth for a picture is the position where the most rows of the problem are on the page pixel for
// pixel, and the longest unbroken run of such rows is "what can be seen". Slow and exact. A person looks at the
// result before it is committed.
//   node tools/replay-truth.cjs <folder> <screen width in pixels>
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROW_SAME = 3; // a row is "the same" when its pixels differ by this much on average, at most
const MIN_ROWS = 0.2; // under this share of the problem's rows on the page: it is called gone

function read(dir, name, w, h) {
  const d = new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(dir, `${name}.gray.gz`))));
  if (d.length !== w * h) throw new Error(`${name}: wrong size`);
  return d;
}
/** Rows of the template (ty0..) that have ink: blank rows match anything, so they prove nothing. */
function inkRows(tpl, w, h) {
  const out = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    let lo = 255, hi = 0;
    for (let x = 0; x < w; x += 2) {
      const v = tpl[y * w + x];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out[y] = hi - lo > 40 ? 1 : 0;
  }
  return out;
}
function truthFor(frame, meta, tpl, ink) {
  const bx = meta.box.x - meta.x0, bw = Math.round(meta.box.width), bh = Math.round(meta.box.height), by = Math.round(meta.box.y);
  let best = { rows: 0, dy: 0, y0: 0, y1: 0 };
  for (let top = -bh + 1; top < meta.h; top++) {
    // rows of the problem that fall on the page at this position, and match
    let run = 0, runStart = 0, bestRun = 0, bestStart = 0, total = 0;
    for (let r = 0; r < bh; r++) {
      const y = top + r;
      let same = false;
      if (y >= 0 && y < meta.h) {
        let sum = 0;
        const fo = y * meta.w + Math.round(bx), to = r * bw;
        for (let x = 0; x < bw; x += 2) sum += Math.abs(frame[fo + x] - tpl[to + x]);
        same = sum / Math.ceil(bw / 2) <= ROW_SAME;
      }
      if (same) {
        if (!run) runStart = r;
        run++;
        if (ink[r]) total++;
        if (run > bestRun) (bestRun = run), (bestStart = runStart);
      } else run = 0;
    }
    if (total > best.rows) best = { rows: total, dy: top - by, y0: bestStart, y1: bestStart + bestRun };
  }
  const inkTotal = ink.reduce((n, v) => n + v, 0) || 1;
  const share = best.rows / inkTotal;
  if (share < MIN_ROWS) return { found: false, note: `best ${Math.round(share * 100)}% of its rows` };
  const all = best.y0 <= 2 && best.y1 >= bh - 2;
  return { found: true, dx: 0, dy: best.dy, vis: all ? null : { y0: best.y0, y1: best.y1 }, ...(share < 0.3 ? { note: "too_little" } : {}), share: Math.round(share * 100) };
}

function main() {
  const [dir, screenW] = process.argv.slice(2);
  if (!dir || !screenW) return void console.error("usage: node tools/replay-truth.cjs <folder> <screen width px>");
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
  const lesson = read(dir, "000-lesson", meta.w, meta.h);
  const bx = Math.round(meta.box.x - meta.x0), bw = Math.round(meta.box.width), bh = Math.round(meta.box.height), by = Math.round(meta.box.y);
  const tpl = new Uint8Array(bw * bh);
  for (let r = 0; r < bh; r++) tpl.set(lesson.subarray((by + r) * meta.w + bx, (by + r) * meta.w + bx + bw), r * bw);
  const ink = inkRows(tpl, bw, bh);
  const frames = {};
  for (const f of meta.frames) {
    const t = truthFor(read(dir, f.file, meta.w, meta.h), meta, tpl, ink);
    frames[f.file] = t;
    const live = f.found ? `live dy ${f.dy}${f.vis ? ` seen ${f.vis.y0}..${f.vis.y1}` : ""}` : "live: gone";
    console.log(`${f.file}  truth ${t.found ? `dy ${t.dy}${t.vis ? ` seen ${t.vis.y0}..${t.vis.y1}` : " (all)"} ${t.share}%` : `gone (${t.note})`}   |   ${live}`);
  }
  fs.writeFileSync(path.join(dir, "expect.json"), JSON.stringify({ screenW: Number(screenW), frames }, null, 1));
  console.log(`wrote ${path.join(dir, "expect.json")}: look at it before committing`);
}
if (require.main === module) main();
module.exports = { truthFor, inkRows };
