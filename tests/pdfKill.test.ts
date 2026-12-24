// S2.md "Fixes after review round 2", point 1: ending the reading thread must never take the app with it. Node 22 aborts
// the whole process ("close before init") when a thread is ended at the wrong moment while it unpacks with zlib, and a
// PDF is mostly packed streams. So a file made of many small streams is read and ended 300 times over, in a node of its
// own (an abort must not take the test runner). The app's clock is made to run out at a different page each time.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { transformSync } from "esbuild";

const ROOT = path.join(__dirname, "..");

const CHILD = `
const zlib = require("node:zlib");
const { pdfPages } = require("./pdfText.js");
// 60 pages, each drawn by 100 small packed streams
const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
const stream = (s) => { const d = zlib.deflateSync(s); return Buffer.concat([Buffer.from("<< /Length " + d.length + " /Filter /FlateDecode >>\\nstream\\n"), d, Buffer.from("\\nendstream")]); };
const kids = [];
for (let p = 0; p < 60; p++) {
  const parts = [];
  for (let i = 0; i < 100; i++) { objs.push(stream("BT /F1 8 Tf 40 " + (790 - 7 * i) + " Td (made up readable words) Tj ET")); parts.push(objs.length + " 0 R"); }
  objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 800] /Contents [" + parts.join(" ") + "] /Resources << /Font << /F1 3 0 R >> >> >>");
  kids.push(objs.length + " 0 R");
}
objs[1] = "<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count 60 >>";
const buf = Buffer.concat([Buffer.from("%PDF-1.7\\n"), ...objs.map((o, i) => Buffer.concat([Buffer.from((i + 1) + " 0 obj\\n"), Buffer.from(o), Buffer.from("\\nendobj\\n")])), Buffer.from("trailer\\n<< /Root 1 0 R >>\\n%%EOF\\n")]);
let seed = 7;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const real = Date.now;
const hold = setInterval(() => {}, 1000); // (the thread alone does not hold plain node open)
(async () => {
  const stop = real() + 60000;
  let n = 0, ended = 0;
  for (; n < 300 && real() < stop; n++) {
    let t = real();
    const step = 1000 + Math.floor(rnd() * 8000);
    Date.now = () => (t += step);
    const r = await pdfPages(buf);
    Date.now = real;
    if (r.cut) ended++;
  }
  console.log(JSON.stringify({ n, ended }));
  clearInterval(hold);
})();
`;

describe("ending a reading thread never takes the app with it", () => {
  it("300 readings of a file of small streams, each ended part way", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-kill-"));
    try {
      // the reader as the built app has it: .js files next to each other
      for (const n of ["pdfText", "pdfReader", "pdfObjects", "pdfFonts", "pdfLayout"])
        fs.writeFileSync(path.join(dir, `${n}.js`), transformSync(fs.readFileSync(path.join(ROOT, "src", "main", `${n}.ts`), "utf8"), { loader: "ts", format: "cjs", target: "es2022" }).code);
      fs.writeFileSync(path.join(dir, "run.js"), CHILD);
      const r = spawnSync(process.execPath, ["run.js"], { cwd: dir, encoding: "utf8", timeout: 100000, env: { ...process.env, NODE_PATH: path.join(ROOT, "node_modules") } });
      expect(r.status, `the process died: ${r.signal ?? ""} ${r.stderr.match(/Assertion failed.*|FATAL ERROR.*/g)?.join(" | ") ?? r.stderr.slice(0, 300)}`).toBe(0);
      const { n, ended } = JSON.parse(r.stdout);
      expect(n).toBeGreaterThan(20);
      expect(ended).toBeGreaterThan(n / 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
