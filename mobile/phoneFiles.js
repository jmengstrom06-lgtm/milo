// What the Mac app's own files (../src) get in place of Node, Electron and the few files that are another thing on a phone.
// One list for the app (metro.config.js) and for its tests (test/phone.ts).
const path = require("node:path");
const here = path.join(__dirname, "src/mac"), src = path.join(__dirname, "../src") + path.sep;
/** Node and Electron, as the phone has them. */
const BUILTIN = Object.fromEntries(["electron", "fs", "path", "crypto", "os", "zlib", "http", "child_process", "worker_threads"].map((n) => [n, path.join(here, `${n}.ts`)]));
/** Files of the Mac app that are another thing here. */
const INSTEAD = Object.fromEntries(["blackbox", "google", "supabaseTarget", "pdfText", "classMove"].map((n) => [n, path.join(here, `${n}.ts`)]));
/** The file to use for `name`, asked for by the file `from`. null: the one it says. */
exports.instead = (name, from) => {
  const ours = from.startsWith(src), node = /^node:/.test(name), bare = name.replace(/^node:/, "");
  if ((ours || node || name === "electron") && Object.prototype.hasOwnProperty.call(BUILTIN, bare)) return BUILTIN[bare];
  if (ours && /^\.\.?\//.test(name) && path.dirname(path.resolve(path.dirname(from), name)) + path.sep === path.join(src, "main") + path.sep && Object.prototype.hasOwnProperty.call(INSTEAD, path.basename(name))) return INSTEAD[path.basename(name)];
  return null;
};
