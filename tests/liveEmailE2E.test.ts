// PR E round 2: the Dec 22 conversation end to end: App's real microphone path, main.ts's real handlers, the shipped
// extension, a fake of the real Gmail layout. Nothing is sent anywhere. Tests only: the builder never edits them.
//   "Draft an email to myself in Gmail saying test."  ... 45 s, nothing else said ...  pressed "Yes. Send it."
//   = exactly one click on Send, one draft, and he says "Sent."
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeGmail, ME } from "./liveEmailFakeGmail";
import { flush, mount, pttLine, roads, setMode, settle, type World } from "./liveAppHarness";

const MAIN = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/main/main.ts"), "utf8");
afterEach(() => void vi.useRealTimers());

const js = (code: string) => transformSync(code, { loader: "ts" }).code.trim().replace(/;$/, "");
/** The end of the bracket opened at `open` (skips strings, template text and comments). */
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
/** A top-level declaration of main.ts. */
function topDecl(name: string): string | null {
  const fn = new RegExp(`^(?:async )?function ${name}\\b`, "m").exec(MAIN);
  if (fn) {
    const paren = MAIN.indexOf("(", fn.index);
    return MAIN.slice(fn.index, closeOf(MAIN, MAIN.indexOf("{\n", closeOf(MAIN, paren))) + 1);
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
/** main.ts's handlers on `env`; other names are main's own declarations, else nothing. */
async function handlers(g: FakeGmail) {
  const sendModule = await import(/* @vite-ignore */ ["..", "src", "main", "gmailSend"].join("/"));
  const env: Record<string, unknown> = {
    ...(sendModule as Record<string, unknown>),
    composeEmail: async () => ({ ok: true, data: { to: "Jake", subject: "zebra budget", body: "test", found: false } }),
    hasGmail: () => false,
    bridgeConnected: () => true,
    ext: g.call,
    call: g.call,
    did: () => "a1",
    getProfile: () => ({ name: "Jake Engstrom", email: ME }),
    account: () => ({ email: ME, guest: false, signedIn: true }),
    googleStatus: () => ({ ready: true, connected: false, email: null }),
    GoogleNotConnected: class extends Error {},
  };
  const scope: Record<string, unknown> = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      const d = topDecl(k);
      if (!d) return (t[k] = () => undefined);
      t[k] = undefined;
      return (t[k] = new Function("scope", `with (scope) { ${js(d)};\nreturn ${k}; }`)(scope));
    },
    set: (t, k, v) => ((t[k as string] = v), true),
  });
  return (channel: string) => {
    const at = MAIN.indexOf(`ipcMain.handle("${channel}"`);
    if (at < 0) throw new Error(`main.ts has no handler for ${channel}`);
    const open = MAIN.indexOf("(", at);
    const inner = MAIN.slice(open + 1, closeOf(MAIN, open));
    const src = inner.slice(inner.indexOf(",") + 1).trim().replace(/,$/, "");
    return new Function("scope", `with (scope) { return ${js(`(${src})`)}; }`)(scope) as (...a: unknown[]) => Promise<unknown>;
  };
}

describe("the real conversation, end to end", () => {
  it("draft, 45 s, 'Yes. Send it.': one draft, one send, 'Sent.'", async () => {
    const w: World = await mount();
    w.env.isFrustrated = () => false;
    w.env.saidCount = { current: 0 };
    w.env.lastSayAt = { current: 0 };
    w.env.say = async (...args: unknown[]) => {
      w.log.push({ what: "say", args });
      w.env.lastSaid.current = String(args[0]);
      w.env.saidCount.current++;
      w.env.lastSayAt.current = Date.now();
    };
    const g = new FakeGmail();
    const handle = await handlers(g);
    const draft = handle("milo:google-draft");
    const open = handle("milo:google-send-open");
    (w.env.window as { milo: Record<string, unknown> }).milo.google = {
      draft: (...a: unknown[]) => draft({}, ...a),
      sendOpen: (...a: unknown[]) => open({}, ...a),
    };
    const press = async (text: string, i: number) => {
      await setMode(w.e, "once", { auto: true });
      await flush();
      await pttLine(w, text, i);
      await settle(w);
      await vi.advanceTimersByTimeAsync(20_000);
      await flush();
    };
    await press("Draft an email to myself in Gmail saying test.", 0);
    expect(g.sendClicks, roads(w)).toBe(0);
    await vi.advanceTimersByTimeAsync(25_000); // (45 s after he asked)
    await press("Yes. Send it.", 1);
    expect(g.sendClicks, roads(w)).toBe(1);
    expect(g.urls().length, "one draft").toBe(1);
    expect(w.calls("say").map((a) => a[0])).toContain("Sent.");
    expect(w.calls("runTask")).toEqual([]);
  });
});
