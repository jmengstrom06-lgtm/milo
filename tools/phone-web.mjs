// "npm run phone": the iPhone app as a page, to try it before it can be installed. Opens on this computer and on a phone on the same Wi-Fi.
// It talks to the TEST server only: the page asks this program, and this program passes it on (a browser may not ask the server itself).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), app = path.join(root, "mobile"), out = path.join(app, "dist");
const TEST = "vtzzoadknvgwgqbnwxkm.supabase.co", PORT = Number(process.env.PORT || 8090), PATHS = /^\/(?:auth|rest|storage|functions)\/v1\//;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const run = (cmd, args, env = {}) => { const r = spawnSync(cmd, args, { cwd: app, stdio: "inherit", env: { ...process.env, ...env } }); if (r.status) process.exit(r.status ?? 1); };

if (!process.argv.includes("--built")) {
  if (!fs.existsSync(path.join(app, "node_modules"))) run("npm", ["install", "--no-audit", "--no-fund"]);
  // "same": the page asks the address it came from
  run("npx", ["expo", "export", "--platform", "web", "--output-dir", "dist"], { EXPO_NO_TELEMETRY: "1", CI: "1", EXPO_PUBLIC_AEVOS_SERVER: "same" });
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (PATHS.test(url.pathname)) {
    const headers = { ...req.headers, host: TEST };
    for (const h of ["origin", "referer", "cookie", "connection", "accept-encoding"]) delete headers[h];
    const up = https.request({ host: TEST, path: url.pathname + url.search, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on("close", () => up.destroy()); // (Stop on the phone stops the answer)
    return void req.pipe(up);
  }
  const want = path.normalize(path.join(out, decodeURIComponent(url.pathname))), file = want.startsWith(out + path.sep) && fs.existsSync(want) && fs.statSync(want).isFile() ? want : path.join(out, "index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
server.listen(PORT, () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
  console.log(`\nAevos for iPhone, as a page (test server):\n  On this computer: http://localhost:${PORT}${lan ? `\n  On your phone (same Wi-Fi): http://${lan}:${PORT}` : ""}\n\nPress Ctrl+C to stop.\n`);
});
