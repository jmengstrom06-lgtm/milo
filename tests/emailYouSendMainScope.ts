// Runs main.ts's own IPC handlers on recorders (from team/live-email's liveEmailMain.test.ts). The test file that
// uses this mocks ../src/main/{brain,google,profile,blackbox}. New pure helpers the handlers use must live in
// src/main/emailWho.ts or src/main/commit.ts (both are loaded here). Free: no network, no Electron, no AI.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = readFileSync(resolve(ROOT, "src/main/main.ts"), "utf8");
export const ME = "jake@tcu.edu";

const js = (code: string) => transformSync(code, { loader: "ts" }).code.trim().replace(/;$/, "");
function closeOf(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === "\\") i++;
    } else if (c === "/" && s[i + 1] === "/") i = s.indexOf("\n", i);
    else if (c === "/" && s[i + 1] === "*") i = s.indexOf("*/", i + 2) + 1;
    else if (c === "/" && /[(,=:&|!?]\s*$/.test(s.slice(Math.max(0, i - 6), i))) {
      for (i++; i < s.length && s[i] !== "/" && s[i] !== "\n"; i++) if (s[i] === "\\") i++;
    } else if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i;
  }
  throw new Error(`no matching bracket at ${open}`);
}
function topDecl(name: string): string | null {
  const fn = new RegExp(`^(?:async )?function ${name}\\b`, "m").exec(MAIN);
  if (fn) {
    const paren = MAIN.indexOf("(", fn.index);
    const brace = MAIN.indexOf("{\n", closeOf(MAIN, paren));
    return MAIN.slice(fn.index, closeOf(MAIN, brace) + 1);
  }
  const v = new RegExp(`^(?:const|let) ${name}\\b`, "m").exec(MAIN);
  if (!v) return null;
  for (let i = v.index; i < MAIN.length; i++) {
    const c = MAIN[i];
    if (c === "(" || c === "[" || c === "{") i = closeOf(MAIN, i);
    else if (c === '"' || c === "'" || c === "`") for (i++; MAIN[i] !== c; i++) MAIN[i] === "\\" && i++;
    else if (c === ";" || (c === "\n" && MAIN[i - 1] !== "=")) return MAIN.slice(v.index, i).replace(/;$/, "") + ";";
  }
  return null;
}
export function mainScope(env: Record<string, unknown>) {
  const scope: Record<string, unknown> = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      const d = topDecl(k);
      if (d) {
        t[k] = undefined;
        t[k] = new Function("scope", `with (scope) { ${js(d)};\nreturn ${k}; }`)(scope);
        return t[k];
      }
      return (t[k] = () => undefined);
    },
    set: (t, k, v) => ((t[k as string] = v), true),
  });
  return scope;
}
const handlerSrc = (channel: string) => {
  const at = new RegExp(`ipcMain\\.handle\\(\\s*"${channel}"`).exec(MAIN)?.index ?? -1;
  if (at < 0) throw new Error(`main.ts has no handler for ${channel}`);
  const open = MAIN.indexOf("(", at);
  const inner = MAIN.slice(open + 1, closeOf(MAIN, open));
  return inner.slice(inner.indexOf(",") + 1).trim().replace(/,$/, "");
};

export type Reply = Record<string, unknown> & { ok: boolean; text: string };
export type MailOpts = { helper?: boolean; gmailApi?: boolean; profile?: Record<string, string>; account?: { email: string; guest: boolean; signedIn: boolean }; env?: Record<string, unknown> };
/** The shared state the mocks read (the test file creates it with vi.hoisted). */
export type Shared = { ai: { to: string; subject: string; body: string }; lookup: string; profile: Record<string, string> };

export async function mailMain(h: Shared, o: MailOpts = {}) {
  h.profile = o.profile ?? { name: "Jake Engstrom", email: ME };
  const opened: string[] = [];
  const commands: { cmd: string; args?: Record<string, unknown> }[] = [];
  const did: { title?: string; kind?: string; detail?: string }[] = [];
  const tracked: unknown[] = [];
  const apiDrafts: { to: string }[] = [];
  const apiSends: unknown[] = [];
  const helper = o.helper !== false;
  const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/")).catch(() => ({}))) as Record<string, unknown>;
  const { composeEmail } = await import("../src/main/googleai");
  const { findAddress } = await import("../src/main/google");
  const env: Record<string, unknown> = {
    ...(await load("emailWho")),
    ...(await load("commit")),
    composeEmail,
    findAddress,
    getProfile: () => h.profile,
    account: () => o.account ?? { email: "", guest: true, signedIn: false },
    hasGmail: () => !!o.gmailApi,
    gmailDraft: async (d: { to: string }) => (apiDrafts.push({ ...d }), { draftId: "d1", link: "https://mail.google.com/d1" }),
    gmailSendDraft: async (id: unknown) => void apiSends.push(id),
    ext: async (cmd: string, args?: Record<string, unknown>) => {
      if (!helper) throw new Error("Chrome extension not connected");
      commands.push({ cmd, args });
      return cmd === "new_tab" ? { tabId: 7 } : {};
    },
    openUrl: async (u: string) => void opened.push(u),
    did: (e: { title?: string }) => (did.push(e), `a${did.length}`),
    track: (...a: unknown[]) => void tracked.push(a),
    // (round 4: a test adds the Mac's hands and eyes, so the draft handler and doTask share one main.ts)
    ...(o.env ?? {}),
  };
  const scope = mainScope(env);
  const handler = (channel: string) => new Function("scope", `with (scope) { return ${js(`(${handlerSrc(channel)})`)}; }`)(scope) as (...a: unknown[]) => Promise<Reply>;
  const draftH = handler("milo:google-draft");
  const urls = () => [...opened, ...commands.filter((c) => c.cmd === "new_tab").map((c) => String(c.args?.url))];
  return {
    scope, handler,
    did, tracked, commands, apiDrafts, apiSends, urls,
    draft: (request: string, opts?: unknown) => draftH({}, request, opts),
    send: (draftId: string) => handler("milo:google-send")({}, draftId),
  };
}
export const toOf = (url: string) => new URL(url).searchParams.get("to") ?? "";
