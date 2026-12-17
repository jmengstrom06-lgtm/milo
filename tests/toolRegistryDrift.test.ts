import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { TOOLS, NOT_TOOL_INTENTS } from "../src/main/toolRegistry";

// Drift guard for the tool registry (spec section 4 rules 1 to 5, section 5 checks 11 to 18).
// This is the one test allowed to read source text: its job is to compare the registry with the code.
// Free: no network, no paid AI, no Electron.

const ROOT = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const rel = (full: string) => full.slice(ROOT.length + 1).split("\\").join("/");

// ---- channels registered in src/main ----
type Registration = { channel: string; file: string; start: number; end: number; body: string };

// Channel finders (spec section 4). Any quote style: ", ' or `. Exported-style helpers so they can be unit tested below.
const IPC_RE = /ipcMain\.(?:handle|on)\(\s*["'`]([^"'`]+)["'`]/g;
const WRAP_RE = /^\s*handle\(\s*["'`]([^"'`]+)["'`]/gm;

function findChannelHits(text: string, isKitipc: boolean): { channel: string; index: number }[] {
  const hits: { channel: string; index: number }[] = [];
  for (const m of text.matchAll(IPC_RE)) hits.push({ channel: m[1], index: m.index! });
  if (isKitipc) for (const m of text.matchAll(WRAP_RE)) hits.push({ channel: m[1], index: m.index! });
  return hits.sort((a, b) => a.index - b.index);
}

function registrations(): Registration[] {
  const all: Registration[] = [];
  const mainFiles = walk(join(ROOT, "src/main")).filter((f) => f.endsWith(".ts"));
  for (const f of mainFiles) {
    const text = readFileSync(f, "utf8");
    const hits = findChannelHits(text, rel(f) === "src/main/kitipc.ts");
    hits.forEach((h, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
      all.push({ channel: h.channel, file: rel(f), start: h.index, end, body: text.slice(h.index, end) });
    });
  }
  return all;
}

// Purity scan of the registry source (check 17). `window.` is allowed ONLY inside the quoted `calls: "..."` text
// of a buttons[] entry (those are call texts searched for in the renderer files): remove them, then scan.
function purityProblems(text: string): string[] {
  const problems: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (/^\s*import\b/.test(line)) problems.push(`src/main/toolRegistry.ts line ${i + 1} is an import. The registry must have zero imports.`);
  });
  const scanned = text.replace(/\bcalls:\s*"[^"\n]*"/g, 'calls: ""');
  for (const bad of ["require(", "electron", 'from "fs"', "node:", "fetch(", "process.", "window.", "document.", "localStorage", "XMLHttpRequest", "WebSocket"]) {
    if (scanned.includes(bad)) problems.push(`src/main/toolRegistry.ts contains \`${bad}\`. The registry must be pure.`);
  }
  if (/\bimport\s*\(/.test(scanned)) problems.push("src/main/toolRegistry.ts has a dynamic import( ). The registry must be pure.");
  if (/^\s*export\s[^;\n]*\bfrom\b/m.test(scanned)) problems.push("src/main/toolRegistry.ts re-exports from another module (export ... from). The registry must be pure.");
  return problems;
}

// ---- kinds from commands.ts and brain.ts ----
function intentKinds(): string[] {
  const text = read("src/renderer/commands.ts");
  const from = text.indexOf("export type Intent =");
  if (from < 0) throw new Error("commands.ts: `export type Intent =` not found");
  const rest = text.slice(from);
  const stop = rest.search(/;[ \t]*$/m);
  const block = stop < 0 ? rest : rest.slice(0, stop + 1);
  return [...block.matchAll(/\{\s*kind:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
}

function routeKinds(): string[] {
  const text = read("src/main/brain.ts");
  const from = text.indexOf("export type RouteKind =");
  if (from < 0) throw new Error("brain.ts: `export type RouteKind =` not found");
  const rest = text.slice(from + "export type RouteKind =".length);
  const stop = rest.indexOf(";");
  const block = stop < 0 ? rest : rest.slice(0, stop);
  return [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
}

function kitWordValues(): string[] {
  const text = read("src/renderer/decide.ts");
  const from = text.indexOf("const KIT_WORDS");
  if (from < 0) throw new Error("decide.ts: `const KIT_WORDS` not found");
  const open = text.indexOf("= {", from);
  const close = text.indexOf("};", open);
  const block = text.slice(open + 3, close);
  return [...block.matchAll(/:\s*"([a-z]+)"/g)].map((m) => m[1]);
}

const has = (list: readonly string[], x: string) => list.includes(x);

function fail(problems: string[]) {
  expect(problems, problems.join("\n")).toEqual([]);
}

describe("tool registry drift guard", () => {
  // Rule 1
  it("check 11.1: every Intent kind is classified exactly once", () => {
    const kinds = intentKinds();
    expect(kinds.length, "found no Intent kinds in commands.ts").toBeGreaterThan(0);
    const problems: string[] = [];
    for (const kind of kinds) {
      const owners = TOOLS.filter((t) => has(t.milo.intents, kind)).map((t) => t.id);
      const notTool = Object.prototype.hasOwnProperty.call(NOT_TOOL_INTENTS, kind);
      if (owners.length === 0 && !notTool) {
        problems.push(`Intent kind ${kind} is not classified. Add it to a tool in src/main/toolRegistry.ts or to NOT_TOOL_INTENTS.`);
      } else if (owners.length + (notTool ? 1 : 0) > 1) {
        problems.push(`Intent kind ${kind} is classified more than once (${[...owners, ...(notTool ? ["NOT_TOOL_INTENTS"] : [])].join(", ")}). Keep it in exactly one place.`);
      }
    }
    fail(problems);
  });

  // Rule 2
  it("check 11.2: no stale intent names in the registry", () => {
    const kinds = new Set(intentKinds());
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const k of t.milo.intents) if (!kinds.has(k)) problems.push(`Intent kind ${k} in tool ${t.id} is not in commands.ts any more. Remove or rename it in src/main/toolRegistry.ts.`);
    }
    for (const k of Object.keys(NOT_TOOL_INTENTS)) {
      if (!kinds.has(k)) problems.push(`Intent kind ${k} in NOT_TOOL_INTENTS is not in commands.ts any more. Remove or rename it in src/main/toolRegistry.ts.`);
    }
    fail(problems);
  });

  // Rule 3
  it("check 11.3: a channel that looks like a tool's is in that tool's entry", () => {
    const regs = registrations();
    expect(regs.length, "found no registered channels in src/main").toBeGreaterThan(0);
    const problems: string[] = [];
    for (const r of regs) {
      for (const t of TOOLS) {
        for (const p of t.run.claims) {
          if ((r.channel === p || r.channel.startsWith(p + "-")) && !has(t.run.channels, r.channel)) {
            problems.push(`Channel ${r.channel} looks like tool ${t.id} but is not in its registry entry.`);
          }
        }
      }
    }
    fail([...new Set(problems)]);
  });

  // Rule 4
  it("check 11.4: every channel in the registry is registered in src/main", () => {
    const registered = new Set(registrations().map((r) => r.channel));
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const c of t.run.channels) if (!registered.has(c)) problems.push(`Channel ${c} in tool ${t.id} is not registered in src/main (renamed or removed?). Fix src/main/toolRegistry.ts.`);
    }
    fail(problems);
  });

  // Rule 5
  it("check 11.5: no claim and no channel belongs to two tools", () => {
    const problems: string[] = [];
    const claimOwners = new Map<string, string[]>();
    for (const t of TOOLS) for (const p of t.run.claims) claimOwners.set(p, [...(claimOwners.get(p) ?? []), t.id]);
    for (const [p, ids] of claimOwners) if (ids.length > 1) problems.push(`Claim ${p} belongs to two tools (${ids.join(", ")}).`);
    for (const r of registrations()) {
      const owners = TOOLS.filter((t) => t.run.claims.some((p) => r.channel === p || r.channel.startsWith(p + "-"))).map((t) => t.id);
      if (owners.length > 1) problems.push(`Channel ${r.channel} is claimed by two tools (${owners.join(", ")}).`);
    }
    fail([...new Set(problems)]);
  });

  it("check 12: routes use real RouteKind values and real Kit apps", () => {
    const kinds = new Set(routeKinds());
    const apps = new Set(kitWordValues());
    expect(kinds.size, "found no RouteKind values in brain.ts").toBeGreaterThan(0);
    expect(apps.has("study") && apps.has("planner"), "KIT_WORDS in decide.ts should have study and planner").toBe(true);
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const r of t.milo.routes) {
        if (!kinds.has(r.kind)) problems.push(`Route kind ${r.kind} in tool ${t.id} is not in RouteKind (src/main/brain.ts).`);
        if (r.app !== undefined && !apps.has(r.app)) problems.push(`Route app ${r.app} in tool ${t.id} is not a KIT_WORDS value (src/renderer/decide.ts).`);
      }
    }
    fail(problems);
  });

  it("check 13: every decide function exists in decide.ts", () => {
    const text = read("src/renderer/decide.ts");
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const name of t.milo.decide) {
        if (!text.includes(`export function ${name}(`)) problems.push(`decide function ${name} in tool ${t.id} is not exported from src/renderer/decide.ts as \`export function ${name}(\`.`);
      }
    }
    fail(problems);
  });

  it("check 14: every main step is real and its handler calls it", () => {
    const regs = registrations();
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const s of t.run.main) {
        if (!has(t.run.channels, s.channel)) problems.push(`Main step ${s.fn} in tool ${t.id}: channel ${s.channel} is not in run.channels.`);
        if (!existsSync(join(ROOT, s.file))) {
          problems.push(`Main step ${s.fn} in tool ${t.id}: file ${s.file} does not exist.`);
        } else {
          const text = read(s.file);
          if (!text.includes(`export async function ${s.fn}(`) && !text.includes(`export function ${s.fn}(`)) {
            problems.push(`Main step ${s.fn} in tool ${t.id}: ${s.file} has no \`export async function ${s.fn}(\` or \`export function ${s.fn}(\`.`);
          }
        }
        const bodies = regs.filter((r) => r.channel === s.channel);
        if (bodies.length === 0) problems.push(`Main step ${s.fn} in tool ${t.id}: channel ${s.channel} is not registered in src/main.`);
        else if (!bodies.some((r) => r.body.includes(`${s.fn}(`))) problems.push(`Main step ${s.fn} in tool ${t.id}: the handler for ${s.channel} never calls ${s.fn}(.`);
      }
    }
    fail(problems);
  });

  it("check 15: every channel in the registry is called in preload.ts", () => {
    const preload = read("src/main/preload.ts");
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const c of t.run.channels) {
        if (!preload.includes(`ipcRenderer.invoke("${c}"`) && !preload.includes(`ipcRenderer.send("${c}"`)) {
          problems.push(`Channel ${c} in tool ${t.id} is not called in src/main/preload.ts (ipcRenderer.invoke or ipcRenderer.send).`);
        }
      }
    }
    fail(problems);
  });

  it("check 16: every button file exists and has its call", () => {
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const b of t.buttons) {
        if (!existsSync(join(ROOT, b.file))) problems.push(`Button file ${b.file} in tool ${t.id} does not exist.`);
        else if (!read(b.file).includes(b.calls)) problems.push(`Button file ${b.file} in tool ${t.id} no longer contains \`${b.calls}\`.`);
      }
    }
    fail(problems);
  });

  it("check 17: the registry file is pure (no imports, no outside world)", () => {
    const problems = purityProblems(read("src/main/toolRegistry.ts"));
    fail(problems);
  });

  // The guard's own finders and bans, tried on small inline strings (so a broken regex cannot hide a real drift).
  it("check 11.6: the channel finder sees every quote style, and a line break after the bracket", () => {
    const src = [
      `ipcMain.handle("dq:one", async () => 1);`,
      `ipcMain.handle('sq:two', async () => 2);`,
      "ipcMain.on(`bt:three`, () => 3);",
      `ipcMain.handle(\n  "nl:four",\n  async () => 4);`,
    ].join("\n");
    expect(findChannelHits(src, false).map((h) => h.channel)).toEqual(["dq:one", "sq:two", "bt:three", "nl:four"]);
    const wrap = [`  handle("w:one", () => 1);`, `  handle('w:two', () => 2);`, "  handle(`w:three`, () => 3);", `  ipcMain.handle("w:four", () => 4);`].join("\n");
    expect(findChannelHits(wrap, true).map((h) => h.channel)).toEqual(["w:one", "w:two", "w:three", "w:four"]);
    // the wrapper form is only read in kitipc.ts
    expect(findChannelHits(wrap, false).map((h) => h.channel)).toEqual(["w:four"]);
    // sent-only event names are not registrations
    expect(findChannelHits(`win.webContents.send("milo:research-event", 1);`, true)).toEqual([]);
  });

  it("check 11.7: the purity scan catches imports, re-exports, dynamic import and the banned words", () => {
    const clean = [`export const TOOLS = [];`, `// plain comment`, `const x = { calls: "window.milo.kit.study(" };`].join("\n");
    expect(purityProblems(clean)).toEqual([]);
    const has = (src: string, needle: RegExp) => purityProblems(src).some((p) => needle.test(p));
    expect(has(`import { a } from "./x";`, /is an import/)).toBe(true);
    expect(has(`  import type { A } from "./x";`, /is an import/)).toBe(true);
    expect(has(`export * from "./x";`, /re-exports/)).toBe(true);
    expect(has(`export { a, b } from "./x";`, /re-exports/)).toBe(true);
    expect(has(`const m = (await import("fs")).readFileSync;`, /dynamic import/)).toBe(true);
    expect(has(`const m = import ("fs");`, /dynamic import/)).toBe(true);
    expect(has(`const y = window.foo;`, /`window\.`/)).toBe(true);
    expect(has(`const t = { calls: "window.a(" }; const y = window.foo;`, /`window\.`/)).toBe(true);
    expect(has(`const t = { calls: "window.a(" };`, /`window\.`/)).toBe(false);
    for (const bad of ["require(", "electron", 'from "fs"', "node:", "fetch(", "process.", "window.", "document.", "localStorage", "XMLHttpRequest", "WebSocket"]) {
      expect(purityProblems(`// ${bad}`).some((p) => p.includes("`" + bad + "`")), `ban ${bad}`).toBe(true);
    }
  });

  // Meant to be replaced in slice B (the first wiring), by that slice's own test writer, with Jake's OK.
  it("check 18: nothing in src/ uses the registry yet (slice A changes no behavior)", () => {
    const self = "src/main/toolRegistry.ts";
    const users = walk(join(ROOT, "src"))
      .map(rel)
      .filter((f) => f !== self)
      .filter((f) => readFileSync(join(ROOT, f), "utf8").includes("toolRegistry"));
    expect(users, `These files mention toolRegistry before slice B: ${users.join(", ")}`).toEqual([]);
  });
});
