// Writes test/ids.md: every testID of the phone app, read from the code. Run it after changing a screen: node test/ids.mjs
import fs from "node:fs";
import path from "node:path";
const src = path.join(import.meta.dirname, "../src"), files = ["app", "ui"].flatMap(function walk(d) { return fs.readdirSync(path.join(src, d), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${d}/${f.name}`) : /\.tsx$/.test(f.name) && !/\.web\./.test(f.name) ? [`${d}/${f.name}`] : [])); });
let out = "# Every testID\n\nWritten by `node mobile/test/ids.mjs` from the code. `<...>` is filled in by the app: an item's id, a number from 0, or a choice.\nWhat comes from the bottom has `sheet` (close it: `sheet-close`); the short line that says a thing is done is `said`. A page's back button is `back`.\nQuestions with two buttons are `<name>-yes` and `<name>-no`; one with words has `<name>-text` too. The four tabs: `tab-home`, `tab-classes`, `tab-study`, `tab-week`.\n";
for (const f of files) {
  const t = fs.readFileSync(path.join(src, f), "utf8"), ids = new Set();
  const put = (s, end = "") => ids.add((s.replace(/\$\{[^}]*?([\w.]+)[^}]*\}/g, (_, n) => `<${n.split(".").pop()}>`) + end).trim());
  for (const [, tag, a, q] of t.matchAll(/<(\w+)[^<>]*?\s(?:id|testID)=(?:"([^"]+)"|\{`([^`]+)`\})/g)) if (!/^(?:LinearGradient|input)$/.test(tag)) put(a ?? q, /^(?:Pick|Chips)$/.test(tag) ? "-<choice>" : "");
  for (const [, a, q] of t.matchAll(/(?:\bid=|testID=|data-testid=)(?:"([^"]+)"|\{`([^`]+)`\})/g)) if (!/^(?:lit|g8|far)/.test(a ?? q)) put(a ?? q);
  for (const [, a, q] of t.matchAll(/\bid: (?:"([a-z][a-z-]+)"|`([a-z][^`]+)`), (?:icon|label)/g)) put(a ?? q);
  for (const [, how, a] of t.matchAll(/\b(ask|askText)\(\{ id: "([^"]+)"/g)) for (const e of how === "ask" ? ["-yes", "-no"] : ["-text", "-yes"]) put(a, e);
  for (const [, a, b] of t.matchAll(/id=\{(?:last|good|\w+) \? "([^"]+)" : ["`]([^"`]+)["`]\}/g)) put(a), put(b);
  const plain = [...ids].filter((i) => i && !["<id>", "<id>-act"].includes(i) && !([...ids].includes(`${i}-<choice>`)));
  if (plain.length) out += `\n## ${f}\n${plain.sort().map((i) => `- \`${i}\``).join("\n")}\n`;
}
fs.writeFileSync(path.join(import.meta.dirname, "ids.md"), out);
