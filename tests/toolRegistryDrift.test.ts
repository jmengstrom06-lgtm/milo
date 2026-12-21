import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { TOOLS, NOT_TOOL_INTENTS, NOT_TOOL_ROUTES, LATER_CHANNELS, notToolIntent, notToolRoute } from "../src/main/toolRegistry";

// Drift guard for the tool registry (spec section 4 rules 1 to 5, section 5 checks 11 to 17; slice B0 tightens 14, adds
// route classification, doors, later channels and the import fence that replaces check 18).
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
  // (B0: a door's `at: "..."` text is also source text searched for in a file, so it is removed too)
  const scanned = text.replace(/\b(?:calls|at):\s*(?:"[^"\n]*"|'[^'\n]*')/g, 'calls: ""');
  for (const bad of ["require(", "electron", 'from "fs"', "node:", "fetch(", "process.", "window.", "document.", "localStorage", "XMLHttpRequest", "WebSocket"]) {
    if (scanned.includes(bad)) problems.push(`src/main/toolRegistry.ts contains \`${bad}\`. The registry must be pure.`);
  }
  if (/\bimport\s*\(/.test(scanned)) problems.push("src/main/toolRegistry.ts has a dynamic import( ). The registry must be pure.");
  if (/^\s*export\s[^;\n]*\bfrom\b/m.test(scanned)) problems.push("src/main/toolRegistry.ts re-exports from another module (export ... from). The registry must be pure.");
  return problems;
}

// ---- kinds from commands.ts and brain.ts ----
/** The kinds in an Intent union block, and how many `kind:` fields it has. They must agree: a kind written in a way the
 *  finder does not read (a hyphen, a new quote style, `readonly kind`) would otherwise be skipped without a sound. (B0) */
function kindsOfIntentBlock(block: string): { kinds: string[]; fields: number } {
  const noComments = block.replace(/\/\/[^\n]*/g, "");
  return {
    kinds: [...noComments.matchAll(/\{\s*kind:\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
    fields: [...noComments.matchAll(/\bkind\s*:/g)].length,
  };
}
function intentBlock(): string {
  const text = read("src/renderer/commands.ts");
  const from = text.indexOf("export type Intent =");
  if (from < 0) throw new Error("commands.ts: `export type Intent =` not found");
  const rest = text.slice(from);
  const stop = rest.search(/;[ \t]*$/m);
  return stop < 0 ? rest : rest.slice(0, stop + 1);
}
function intentKinds(): string[] {
  return kindsOfIntentBlock(intentBlock()).kinds;
}

function routeKinds(): string[] {
  const text = read("src/main/brain.ts");
  const from = text.indexOf("export type RouteKind =");
  if (from < 0) throw new Error("brain.ts: `export type RouteKind =` not found");
  const rest = text.slice(from + "export type RouteKind =".length);
  const stop = rest.indexOf(";");
  const block = stop < 0 ? rest : rest.slice(0, stop);
  return [...block.matchAll(/"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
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

// ---- the tightened check 14 (B0) ----
/** Source with block comments and line comments taken out. A `//` right after a colon (a URL) or a quote is kept. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\"'`\w])\/\/[^\n]*/gm, "$1");
}
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `fn(` is called in this handler body: not in a comment, not `x.fn(` and not `otherfn(`. */
function handlerCalls(body: string, fn: string): boolean {
  return new RegExp(`(?<![\\w$.])${escapeRe(fn)}\\(`).test(stripComments(body));
}
/** The file brings `fn` in with an import (or, when `definedHere`, defines it). */
function fileHasFn(text: string, fn: string, definedHere: boolean): boolean {
  const code = stripComments(text);
  if (definedHere && new RegExp(`export\\s+(?:async\\s+)?function\\s+${escapeRe(fn)}\\s*\\(`).test(code)) return true;
  return new RegExp(`import\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])${escapeRe(fn)}(?![\\w$])[^}]*\\}\\s*from`).test(code);
}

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
      const notTool = notToolIntent(kind) !== null;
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

  it("check 14: every main step is real, its handler calls it (not a comment, not a member call) and its file imports it", () => {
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
        else {
          if (!bodies.some((r) => handlerCalls(r.body, s.fn))) problems.push(`Main step ${s.fn} in tool ${t.id}: the handler for ${s.channel} never calls ${s.fn}( (a comment or a member call does not count).`);
          // the handler's own file must bring the function in (or define it there)
          if (!bodies.some((r) => fileHasFn(read(r.file), s.fn, r.file === s.file))) problems.push(`Main step ${s.fn} in tool ${t.id}: ${bodies[0].file} (the handler for ${s.channel}) does not import ${s.fn}.`);
        }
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

  // ---------------------------------------------------------------------------------------------------------------
  // Slice B0 additions
  // ---------------------------------------------------------------------------------------------------------------
  it("check 14.1: the handler matcher ignores comments, member calls and look-alike names, and the import reader is exact", () => {
    expect(handlerCalls("return await makePlan(a, b);", "makePlan")).toBe(true);
    expect(handlerCalls("const x = makePlan(a);", "makePlan")).toBe(true);
    expect(handlerCalls("// makePlan(a)\nreturn 1;", "makePlan")).toBe(false);
    expect(handlerCalls("/* makePlan( */ return 1;", "makePlan")).toBe(false);
    expect(handlerCalls("return kit.makePlan(a);", "makePlan")).toBe(false);
    expect(handlerCalls("return remakePlan(a);", "makePlan")).toBe(false);
    expect(handlerCalls("return $makePlan(a);", "makePlan")).toBe(false);
    expect(handlerCalls('const u = "https://x.test"; return makePlan(a);', "makePlan")).toBe(true);
    expect(fileHasFn('import { a, makePlan } from "./kit";', "makePlan", false)).toBe(true);
    expect(fileHasFn('import {\n  a,\n  makePlan,\n} from "./kit";', "makePlan", false)).toBe(true);
    expect(fileHasFn('import type { makePlan } from "./kit";', "makePlan", false)).toBe(true);
    expect(fileHasFn('// import { makePlan } from "./kit";', "makePlan", false)).toBe(false);
    expect(fileHasFn('import { makePlanner } from "./kit";', "makePlan", false)).toBe(false);
    expect(fileHasFn('import { remakePlan } from "./kit";', "makePlan", false)).toBe(false);
    expect(fileHasFn("export async function makePlan(a) {}", "makePlan", true)).toBe(true);
    expect(fileHasFn("export async function makePlan(a) {}", "makePlan", false)).toBe(false);
  });

  // ---- Intent kinds: a wider finder and a count, so a kind the finder cannot read fails loudly ----
  it("check 11.8: the Intent finder reads every kind, and the count of `kind:` fields agrees with what it found", () => {
    const real = kindsOfIntentBlock(intentBlock());
    expect(real.kinds.length).toBeGreaterThan(0);
    expect(real.fields, `commands.ts has ${real.fields} \`kind:\` fields but the finder read ${real.kinds.length} kinds: a kind is written in a way the guard cannot read`).toBe(real.kinds.length);
    // inline: capitals and digits are read; a field the finder cannot read makes the counts differ
    const ok = kindsOfIntentBlock('export type Intent =\n  | { kind: "Camel_Case9"; a: 1 } // kind: in a comment\n  | { kind: "b" };');
    expect(ok.kinds).toEqual(["Camel_Case9", "b"]);
    expect(ok.fields).toBe(2);
    const hidden = kindsOfIntentBlock('export type Intent =\n  | { kind: "a" }\n  | { readonly kind: "b" }\n  | { kind: "c-d" };');
    expect(hidden.kinds).toEqual(["a"]);
    expect(hidden.fields).toBe(3);
  });

  // ---- Router kinds: every RouteKind is a tool route or in NOT_TOOL_ROUTES, exactly once ----
  function routeProblems(kinds: readonly string[]): string[] {
    const problems: string[] = [];
    for (const kind of kinds) {
      const owners = TOOLS.filter((t) => t.milo.routes.some((r) => r.kind === kind)).map((t) => t.id);
      const notTool = notToolRoute(kind) !== null;
      if (owners.length === 0 && !notTool) problems.push(`Route kind ${kind} is not classified. Add it to a tool in src/main/toolRegistry.ts or to NOT_TOOL_ROUTES.`);
      else if (owners.length > 0 && notTool) problems.push(`Route kind ${kind} is both a tool route (${owners.join(", ")}) and in NOT_TOOL_ROUTES. Keep it in one place.`);
    }
    return problems;
  }

  it("check 11.9: every router kind is classified (a tool route or NOT_TOOL_ROUTES), and a new one fails", () => {
    const kinds = routeKinds();
    expect(kinds.length, "found no RouteKind values in brain.ts").toBeGreaterThan(0);
    fail(routeProblems(kinds));
    // a RouteKind added to brain.ts and not classified must fail, with the fix named
    const added = routeProblems([...kinds, "brand_new_kind"]);
    expect(added).toEqual(["Route kind brand_new_kind is not classified. Add it to a tool in src/main/toolRegistry.ts or to NOT_TOOL_ROUTES."]);
  });

  it("check 11.10: no stale route names in NOT_TOOL_ROUTES or in a tool's routes", () => {
    const kinds = new Set(routeKinds());
    const problems: string[] = [];
    for (const k of Object.keys(NOT_TOOL_ROUTES)) if (!kinds.has(k)) problems.push(`Route kind ${k} in NOT_TOOL_ROUTES is not in RouteKind any more. Remove or rename it in src/main/toolRegistry.ts.`);
    fail(problems);
    expect(kinds.size, "RouteKind has 28 values today; if this number changed, classify the new one and update the plan").toBe(28);
  });

  // ---- Channels the tools now claim, and the later ones that are named but not tools ----
  const LATER_PREFIXES = ["milo:exam", "milo:quiz", "milo:paper"];
  it("check 11.11: every exam, quiz and paper channel registered in src/main is in LATER_CHANNELS, and every LATER channel is real", () => {
    const regs = registrations();
    const registered = new Set(regs.map((r) => r.channel));
    const preload = read("src/main/preload.ts");
    const problems: string[] = [];
    for (const c of registered) {
      if (LATER_PREFIXES.some((p) => c === p || c.startsWith(p + "-")) && !Object.prototype.hasOwnProperty.call(LATER_CHANNELS, c)) problems.push(`Channel ${c} looks like a later tool (exam, quiz or paper) but is not in LATER_CHANNELS.`);
    }
    for (const c of Object.keys(LATER_CHANNELS)) {
      if (!registered.has(c)) problems.push(`Channel ${c} in LATER_CHANNELS is not registered in src/main (renamed or removed?).`);
      if (!preload.includes(`ipcRenderer.invoke("${c}"`) && !preload.includes(`ipcRenderer.send("${c}"`)) problems.push(`Channel ${c} in LATER_CHANNELS is not called in src/main/preload.ts.`);
    }
    fail(problems);
  });

  // ---- Doors: each door is real text in a real file, and both ways for routes and intents ----
  it("check 16.1: every door's file exists and holds its text", () => {
    const problems: string[] = [];
    for (const t of TOOLS) {
      for (const d of t.doors) {
        if (!existsSync(join(ROOT, d.file))) problems.push(`Door ${d.via} of tool ${t.id}: file ${d.file} does not exist.`);
        else if (!read(d.file).includes(d.at)) problems.push(`Door ${d.via} of tool ${t.id}: ${d.file} no longer contains \`${d.at}\`.`);
      }
    }
    fail(problems);
  });

  it("check 16.2: every route kind and every intent a tool has is a door, and every route or intent door is one the tool has", () => {
    const problems: string[] = [];
    const caseKind = (at: string) => at.match(/^case "([A-Za-z0-9_]+)":/)?.[1] ?? null;
    for (const t of TOOLS) {
      for (const r of t.milo.routes) if (!t.doors.some((d) => d.via === "route" && caseKind(d.at) === r.kind)) problems.push(`Tool ${t.id} has route ${r.kind} but no door with via "route" for it.`);
      for (const k of t.milo.intents) if (!t.doors.some((d) => d.via === "intent" && caseKind(d.at) === k)) problems.push(`Tool ${t.id} has intent ${k} but no door with via "intent" for it.`);
      for (const d of t.doors) {
        if (d.via === "route" && !t.milo.routes.some((r) => r.kind === caseKind(d.at))) problems.push(`Tool ${t.id} has a route door \`${d.at}\` that is not one of its routes.`);
        if (d.via === "intent" && !t.milo.intents.includes(caseKind(d.at) ?? "")) problems.push(`Tool ${t.id} has an intent door \`${d.at}\` that is not one of its intents.`);
      }
      // a decide function with a door of its own kind is listed by name: parse doors need a decide function
      if (t.doors.some((d) => d.via === "parse") && t.milo.decide.length === 0) problems.push(`Tool ${t.id} has a parse door but no decide function.`);
    }
    fail(problems);
  });

  // ---- P4: the import fence (replaces check 18) ----
  // Nothing in src/ may mention the registry except the files on this list. Today: none (tests are outside src/).
  // B1 allows src/renderer/runTool.ts (it must use the registry) and src/renderer/App.tsx (it may: it builds the host and calls
  // runTool, and needs the registry only if it imports a type or data from it). B-router will add src/main/brain.ts.
  // Never, in any slice: preload.ts (it runs sandboxed and cannot import a local module) or a listening module.
  const IMPORT_ALLOW: string[] = ["src/renderer/runTool.ts"];
  const IMPORT_OPTIONAL: string[] = ["src/renderer/App.tsx"];
  const LISTENING = ["ears", "listenFlow", "micPolicy", "answerLine", "wakeGate", "lessonDecider", "lessonLine", "bargeRule", "echo", "endOfTurn"];
  const srcFiles = () => walk(join(ROOT, "src")).map(rel).filter((f) => /\.(?:ts|tsx)$/.test(f));
  const baseOf = (f: string) => f.split("/").pop()!.replace(/\.(?:ts|tsx)$/, "");
  function importersOf(files: readonly string[], textOf: (f: string) => string): string[] {
    return files.filter((f) => f !== "src/main/toolRegistry.ts" && textOf(f).includes("toolRegistry")).sort();
  }
  function fenceProblems(importers: readonly string[], allow: readonly string[], optional: readonly string[] = []): string[] {
    const problems: string[] = [];
    for (const f of importers) {
      if (f === "src/main/preload.ts") problems.push(`${f} mentions toolRegistry. The preload runs sandboxed and must never use the registry.`);
      else if (LISTENING.includes(baseOf(f))) problems.push(`${f} mentions toolRegistry. A listening module must never use the registry.`);
      else if (!allow.includes(f) && !optional.includes(f)) problems.push(`${f} mentions toolRegistry but is not on the allow-list in tests/toolRegistryDrift.test.ts.`);
    }
    for (const f of allow) if (!importers.includes(f)) problems.push(`${f} is on the allow-list but does not mention toolRegistry. Take it off the list.`);
    return problems;
  }

  it("check 18 (P4): the files that use the registry are exactly the allow-list, and never preload or a listening module", () => {
    const importers = importersOf(srcFiles(), read);
    fail(fenceProblems(importers, IMPORT_ALLOW, IMPORT_OPTIONAL));
    expect(importers.filter((f) => !IMPORT_OPTIONAL.includes(f))).toEqual([...IMPORT_ALLOW].sort());
  });

  it("check 18.1 (P4): the fence reads every listening module, and the runTool seam, and it catches a breach", () => {
    const files = srcFiles();
    for (const name of LISTENING) expect(files.some((f) => baseOf(f) === name), `listening module ${name} not found under src/ (renamed? update LISTENING)`).toBe(true);
    // the seam file (B1) is not a listening module either: none of them may import it
    const seam = files.filter((f) => LISTENING.includes(baseOf(f)) && /runTool/.test(read(f)));
    expect(seam, `listening modules that mention runTool: ${seam.join(", ")}`).toEqual([]);
    // a breach is caught
    expect(fenceProblems(["src/main/preload.ts"], [])[0]).toMatch(/preload/);
    expect(fenceProblems(["src/renderer/ears.ts"], ["src/renderer/ears.ts"])[0]).toMatch(/listening module/);
    expect(fenceProblems(["src/main/lessonDecider.ts"], [])[0]).toMatch(/listening module/);
    expect(fenceProblems(["src/renderer/runTool.ts"], [])[0]).toMatch(/not on the allow-list/);
    expect(fenceProblems([], ["src/renderer/runTool.ts"])[0]).toMatch(/on the allow-list but/);
    expect(fenceProblems(["src/renderer/runTool.ts"], ["src/renderer/runTool.ts"])).toEqual([]);
    // an optional importer (App.tsx in B1) may be there or not, but is never required, and nothing else slips in as optional
    expect(fenceProblems(["src/renderer/runTool.ts", "src/renderer/App.tsx"], ["src/renderer/runTool.ts"], ["src/renderer/App.tsx"])).toEqual([]);
    expect(fenceProblems(["src/renderer/runTool.ts"], ["src/renderer/runTool.ts"], ["src/renderer/App.tsx"])).toEqual([]);
    expect(fenceProblems(["src/renderer/other.ts"], ["src/renderer/runTool.ts"], ["src/renderer/App.tsx"])[0]).toMatch(/not on the allow-list/);
    const files2 = ["src/renderer/a.ts", "src/main/toolRegistry.ts", "src/renderer/b.ts"];
    expect(importersOf(files2, (f) => (f === "src/renderer/b.ts" || f === "src/main/toolRegistry.ts" ? 'import { x } from "../main/toolRegistry";' : ""))).toEqual(["src/renderer/b.ts"]);
  });
});
