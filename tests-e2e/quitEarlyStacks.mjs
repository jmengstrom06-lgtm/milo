// The main thread of every sample, with Electron's own names put back (usage: node quitEarlyStacks.mjs <folder> <Electron Framework.sym>)
import fs from "node:fs";
import readline from "node:readline";
const [dir, sym] = process.argv.slice(2);
const at = [], name = [];
if (sym) for await (const l of readline.createInterface({ input: fs.createReadStream(sym, "latin1") })) {
  if (l[0] !== "F" && l[0] !== "P") continue;
  const m = l.match(/^(?:FUNC (?:m )?([0-9a-f]+) [0-9a-f]+ [0-9a-f]+|PUBLIC (?:m )?([0-9a-f]+) [0-9a-f]+) (.*)/);
  if (m) at.push([parseInt(m[1] ?? m[2], 16), m[3]]);
}
at.sort((a, b) => a[0] - b[0]);
const find = (x) => { let lo = 0, hi = at.length - 1; while (lo < hi) { const k = (lo + hi + 1) >> 1; at[k][0] <= x ? (lo = k) : (hi = k - 1); } return at[lo]?.[1].slice(0, 130); };
for (const f of fs.readdirSync(dir).filter((x) => x.includes("sample")).sort()) {
  const t = fs.readFileSync(`${dir}/${f}`, "utf8"), lines = t.split("\n");
  const base = parseInt(t.match(/^\s*(0x[0-9a-f]+) -\s+0x[0-9a-f]+ .*\/Electron Framework$/m)?.[1] ?? "0", 16);
  const fix = (l) => { const a = l.match(/\(in Electron Framework\).*\[(0x[0-9a-f]+)/); return a && base && at.length ? l.replace(/^([\s+!:|]*\d+ ).*/, `$1${find(parseInt(a[1], 16) - base)}  (EF)`) : l.replace(/\s+\[0x.*/, ""); };
  const from = lines.findIndex((l) => /^\s+\d+ Thread_/.test(l));
  console.log(`===== ${f} (base ${base.toString(16)})`);
  if (from < 0) { console.log(lines.slice(0, 15).join("\n")); continue; }
  let threads = 0, deep = 0;
  for (const l of lines.slice(from)) {
    if (!l.trim() || /^Total number/.test(l)) break;
    if (/^\s+\d+ Thread_/.test(l)) threads++, (deep = 0), console.log(l);
    else if (threads === 1 ? ++deep < 120 : /main|child|Network/.test(f) && ++deep > 6 && deep < 40) console.log(fix(l).slice(0, 210));
  }
}
