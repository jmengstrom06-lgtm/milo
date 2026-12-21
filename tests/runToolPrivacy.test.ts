// Slice B1, T2 (runTool is pure), T7 (no new IPC) and the import fence for the new seam. Free: no network, no Electron.
//
// These files must exist after B1, so on main they fail with "src/renderer/runTool.ts does not exist".
// The scans are the same words as sliceBPrivacy P5 and registry check 17 (which stays green and also scans the file).
// Team rule: behavior tests first (tests/runTool.test.ts, tests/runToolDoors.test.ts); this file is the small labeled
// source-text drift guard the spec asks for.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const RUNTOOL = "src/renderer/runTool.ts";
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const srcFiles = () => walk(join(ROOT, "src")).map((f) => f.slice(ROOT.length + 1).split("\\").join("/")).filter((f) => /\.(?:ts|tsx)$/.test(f));
/** The code with comments and string contents removed, so a word in a comment or a message is not a use. */
const codeOf = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\"'`\w])\/\/[^\n]*/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");

/** What may not be in the seam: it reaches nothing outside itself and the registry's data. */
function purityProblems(text: string): string[] {
  const problems: string[] = [];
  const raw = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\"'`\w])\/\/[^\n]*/gm, "$1");
  for (const m of raw.matchAll(/^\s*(?:import|export)\b[^;]*?from\s*["']([^"']+)["']/gm)) {
    if (m[1] !== "../main/toolRegistry") problems.push(`runTool.ts imports ${m[1]}. It may import only ../main/toolRegistry (sliceBPrivacy P5).`);
  }
  if (/^\s*import\s+["']/m.test(raw)) problems.push("runTool.ts has a bare side-effect import.");
  if (/\bimport\s*\(/.test(raw)) problems.push("runTool.ts has a dynamic import( ).");
  if (/\brequire\s*\(/.test(raw)) problems.push("runTool.ts uses require(.");
  const code = codeOf(text);
  const banned: [string, RegExp][] = [
    ["window", /\bwindow\b/],
    ["document", /\bdocument\b/],
    ["localStorage", /\blocalStorage\b/],
    ["sessionStorage", /\bsessionStorage\b/],
    ["setTimeout", /\bsetTimeout\b/],
    ["setInterval", /\bsetInterval\b/],
    ["Date", /\bDate\b/],
    ["Math.random", /\bMath\s*\.\s*random\b/],
    ["fetch", /\bfetch\b/],
    ["XMLHttpRequest", /\bXMLHttpRequest\b/],
    ["WebSocket", /\bWebSocket\b/],
    ["process", /\bprocess\b/],
    ["electron", /electron/i],
    ["ipcRenderer", /\bipcRenderer\b/],
    ["ipcMain", /\bipcMain\b/],
    ["React", /\bReact\b|from\s*["']react/],
    ["performance", /\bperformance\b/],
    ["crypto", /\bcrypto\b/],
  ];
  for (const [name, re] of banned) if (re.test(code)) problems.push(`runTool.ts uses \`${name}\`. It must be pure: no React, window, IPC, timers, Date or randomness.`);
  return problems;
}

describe("T2: runTool.ts is a pure seam", () => {
  it("src/renderer/runTool.ts exists and is pure: imports only ../main/toolRegistry, reaches nothing else", () => {
    expect(existsSync(join(ROOT, RUNTOOL)), `${RUNTOOL} does not exist (B1 creates it)`).toBe(true);
    const problems = purityProblems(read(RUNTOOL));
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("it exports runTool and the types the spec names", () => {
    expect(existsSync(join(ROOT, RUNTOOL)), `${RUNTOOL} does not exist`).toBe(true);
    const code = codeOf(read(RUNTOOL));
    expect(code).toMatch(/export function runTool\(/);
    for (const t of ["RunVia", "RunCtx", "RunRefusal", "RunResult", "ToolHandler", "ToolHost", "ToolMark"]) expect(code, `exports type ${t}`).toMatch(new RegExp(`export type ${t}\\b`));
  });

  it("the scan catches what it should and lets a clean seam through (so a pass means something)", () => {
    const clean = ['import { TOOLS, type ToolId } from "../main/toolRegistry";', "// window.milo, Date.now() and setTimeout are never used here", "export function runTool() { return 1; }"].join("\n");
    expect(purityProblems(clean)).toEqual([]);
    const has = (src: string, re: RegExp) => purityProblems(src).some((p) => re.test(p));
    expect(has('import { x } from "./App";', /imports \.\/App/)).toBe(true);
    expect(has('import { x } from "react";', /imports react/)).toBe(true);
    expect(has("const a = window.milo;", /`window`/)).toBe(true);
    expect(has("const a = new Date();", /`Date`/)).toBe(true);
    expect(has("const a = Date.now();", /`Date`/)).toBe(true);
    expect(has("const a = Math.random();", /`Math\.random`/)).toBe(true);
    expect(has("setTimeout(f, 1);", /`setTimeout`/)).toBe(true);
    expect(has("fetch(u);", /`fetch`/)).toBe(true);
    expect(has("localStorage.getItem('a');", /`localStorage`/)).toBe(true);
    expect(has("document.title;", /`document`/)).toBe(true);
    expect(has('const m = await import("x");', /dynamic import/)).toBe(true);
    expect(has('const s = "Date and window in a message";', /Date|window/)).toBe(false);
  });
});

describe("T7 (drift guard): runTool adds no IPC, and only App.tsx can reach it", () => {
  it("runTool.ts names no IPC channel and no window.milo call (the registered channels are pinned by sliceBPrivacy P7)", () => {
    expect(existsSync(join(ROOT, RUNTOOL)), `${RUNTOOL} does not exist`).toBe(true);
    const code = codeOf(read(RUNTOOL));
    expect(code).not.toMatch(/ipcMain|ipcRenderer|\bmilo\b|invoke\(|\.send\(/);
    expect(read(RUNTOOL)).not.toMatch(/["'`](?:milo|kit|lib):[a-z]/);
  });

  it("no file in src/main (and so no new ipcMain handler or preload line) mentions runTool", () => {
    const mentions = srcFiles().filter((f) => f.startsWith("src/main/") && /runTool/.test(read(f)));
    expect(mentions).toEqual([]);
  });

  it("runTool.ts is reached only from App.tsx: the files in src/ that mention runTool are exactly runTool.ts and App.tsx", () => {
    const mentions = srcFiles().filter((f) => /runTool/.test(read(f))).sort();
    expect(mentions).toEqual(["src/renderer/App.tsx", RUNTOOL]);
  });

  it("App.tsx imports it from ./runTool, and no listening module mentions it", () => {
    expect(read("src/renderer/App.tsx")).toMatch(/import\s+\{[^}]*\brunTool\b[^}]*\}\s+from\s+"\.\/runTool";/);
    const LISTENING = ["ears", "listenFlow", "micPolicy", "answerLine", "wakeGate", "lessonDecider", "lessonLine", "bargeRule", "echo", "endOfTurn", "preload"];
    const hit = srcFiles().filter((f) => LISTENING.includes(f.split("/").pop()!.replace(/\.(?:ts|tsx)$/, "")) && /runTool/.test(read(f)));
    expect(hit).toEqual([]);
  });
});
