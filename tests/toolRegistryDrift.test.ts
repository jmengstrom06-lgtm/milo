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

function registrations(): Registration[] {
  const all: Registration[] = [];
  const mainFiles = walk(join(ROOT, "src/main")).filter((f) => f.endsWith(".ts"));
  for (const f of mainFiles) {
    const text = readFileSync(f, "utf8");
    const hits: { channel: string; index: number }[] = [];
    for (const m of text.matchAll(/ipcMain\.(?:handle|on)\(\s*"([^"]+)"/g)) hits.push({ channel: m[1], index: m.index! });
    if (rel(f) === "src/main/kitipc.ts") {
      for (const m of text.matchAll(/^\s*handle\(\s*"([^"]+)"/gm)) hits.push({ channel: m[1], index: m.index! });
    }
    hits.sort((a, b) => a.index - b.index);
    hits.forEach((h, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
      all.push({ channel: h.channel, file: rel(f), start: h.index, end, body: text.slice(h.index, end) });
    });
  }
  return all;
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
    const text = read("src/main/toolRegistry.ts");
    const problems: string[] = [];
    text.split("\n").forEach((line, i) => {
      if (/^\s*import\b/.test(line)) problems.push(`src/main/toolRegistry.ts line ${i + 1} is an import. The registry must have zero imports.`);
    });
    // `window.` is allowed ONLY inside the quoted `calls: "..."` text of a buttons[] entry (those are call texts
    // searched for in the renderer files). Remove those quoted strings, then scan for everything.
    const scanned = text.replace(/\bcalls:\s*"[^"\n]*"/g, 'calls: ""');
    for (const bad of ["require(", "electron", 'from "fs"', "node:", "fetch(", "process.", "window.", "document.", "localStorage", "XMLHttpRequest", "WebSocket"]) {
      if (scanned.includes(bad)) problems.push(`src/main/toolRegistry.ts contains \`${bad}\`. The registry must be pure.`);
    }
    fail(problems);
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
