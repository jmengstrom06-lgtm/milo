// Email for launch, M12 (a rejected server key: gateway and
// checkup) and M13 (the voice's failure lines carry a length only). Tests only. Free: no network, no AI.
//
// Names the builder adds (as on team/live-email): gateway.ts `export function brainKeyRejected(): boolean`,
// checkup.ts `Probe.keyRejected?: boolean`.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ backend: null as null | (() => Promise<Response | null>), logs: [] as unknown[][] }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email-small", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/account", () => ({ backend: async () => (h.backend ? h.backend() : null), account: () => ({ signedIn: true, email: "", guest: false }) }));
vi.mock("../src/main/usage", () => ({ guard: (model: string) => ({ model }), record: () => {} }));
vi.mock("../src/main/prefs", () => ({ prefs: () => ({ voiceEngine: "elevenlabs" }) }));
vi.mock("../src/main/onDevice", () => ({ localVoice: {} }));
vi.mock("../src/main/limiter", () => ({ limited: (_p: number, f: () => unknown) => f() }));
vi.mock("../src/main/talkSpeed", () => ({ talkSpeed: () => 1, elevenSpeed: () => 1 }));

import { checklist, type Probe } from "../src/main/checkup";

const ME = "jake@tcu.edu";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = readFileSync(resolve(ROOT, "src/main/main.ts"), "utf8");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** main.ts's probeCheckup on `env`. */
const probeCheckup = (env: Record<string, unknown>) => {
  const at = MAIN.indexOf("async function probeCheckup(");
  const end = MAIN.indexOf("\n}\n", at);
  const code = transformSync(MAIN.slice(at, end + 2), { loader: "ts" }).code;
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => (typeof k === "string" ? (k in t ? t[k] : () => undefined) : undefined),
  });
  return new Function("scope", `with (scope) { ${code};\nreturn probeCheckup; }`)(scope) as (p: string) => Promise<Record<string, unknown>>;
};

// ---- M13: voice ------------------------------------------------------------------------------------------------------
describe("M13: a voice failure logs the status and a length, never the words", () => {
  const WORDS = "Your email to zebra@x.com about walrus";
  const logged = () => vi.spyOn(console, "warn").mockImplementation(() => {});
  it("the server's error echoes the line", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.logs.length = 0;
    h.backend = async () => new Response(JSON.stringify({ detail: `bad text: ${WORDS}` }), { status: 400 });
    const { speak } = await import("../src/main/voice");
    const r = await speak(WORDS);
    expect(r.ok).toBe(false);
    const all = JSON.stringify([h.logs, warn.mock.calls]);
    expect(all, "the failure is still logged").toContain("400");
    for (const x of ["zebra", "walrus"]) expect(all, x).not.toContain(x);
    warn.mockRestore();
    h.backend = null;
  });
});

// ---- M12 -------------------------------------------------------------------------------------------------------------
describe("M12: the server's key is rejected", () => {
  const BODY = { system: "s", messages: [{ role: "user", content: "hi" }] };
  const KEY_BODY = JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
  const gateway = async (statuses: (number | null)[], key: string, body = KEY_BODY) => {
    vi.resetModules();
    vi.stubEnv("ANTHROPIC_API_KEY", key);
    const direct = vi.fn(async (_url: string, _init?: unknown) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", direct);
    h.backend = async () => {
      const s = statuses.length > 1 ? statuses.shift()! : statuses[0];
      return s === null ? null : new Response(s === 200 ? "{}" : body, { status: s });
    };
    const g = (await import("../src/main/gateway")) as unknown as { anthropic: (b: unknown) => Promise<Response>; brainKeyRejected: () => boolean };
    return { g, direct };
  };
  afterEach(() => void (h.backend = null));
  it.each([401, 403])("%i with a developer key: falls back to it, and remembers", async (status) => {
    const { g, direct } = await gateway([status], "sk-local");
    expect((await g.anthropic(BODY)).status).toBe(200);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(String(direct.mock.calls[0][0])).toContain("api.anthropic.com");
    expect(g.brainKeyRejected()).toBe(true);
  });
  it("401 with no local key: passed on, nothing called directly, remembered", async () => {
    const { g, direct } = await gateway([401], "");
    expect((await g.anthropic(BODY)).status).toBe(401);
    expect(direct).not.toHaveBeenCalled();
    expect(g.brainKeyRejected()).toBe(true);
  });
  it.each(["{}", "", JSON.stringify({ error: "signed_out" })])("401 with body '%s' is not a rejected key", async (body) => {
    const { g } = await gateway([401], "", body);
    expect((await g.anthropic(BODY)).status).toBe(401);
    expect(g.brainKeyRejected()).toBe(false);
  });
  it("a good answer later clears it", async () => {
    const { g } = await gateway([401, 200], "");
    await g.anthropic(BODY);
    await g.anthropic(BODY);
    expect(g.brainKeyRejected()).toBe(false);
  });
  it("PINS: a 429 is passed on, never to the local key", async () => {
    const { g, direct } = await gateway([429], "sk-local");
    expect((await g.anthropic(BODY)).status).toBe(429);
    expect(direct).not.toHaveBeenCalled();
  });
  it("starts false", async () => {
    const { g } = await gateway([200], "");
    expect(g.brainKeyRejected()).toBe(false);
  });
});

describe("M12: the checkup says so", () => {
  const good: Probe = {
    devKey: false, signedIn: true, aiServer: true, portal: "", d2l: null,
    google: { ready: true, connected: false, works: null, reconnect: false },
    chrome: { running: false, extension: true }, perms: { screen: true, hands: true, mic: true },
  };
  const ai = (p: Record<string, unknown>) => checklist({ ...good, ...p } as Probe).find((i) => i.id === "ai")!;
  const DEAD = "Milo's server key stopped working. Jake has to replace it.";
  it.each([false, true])("signed in, key rejected (dev key = %s): broken, with the line", (devKey) => {
    expect(ai({ devKey, keyRejected: true })).toMatchObject({ ok: false, detail: DEAD });
  });
  it("signed in with a developer key and a good server: the developer line is not used", () => {
    expect(ai({ devKey: true })).toMatchObject({ ok: true, detail: "Connected." });
  });
  it("PINS: signed out with a developer key: the developer line", () => {
    expect(ai({ devKey: true, signedIn: false, aiServer: null })).toMatchObject({ ok: true, detail: "Using this Mac's developer key." });
  });
  it("probeCheckup asks the server even with a developer key, and passes the rejection on", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-local");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (asked.push(url), new Response(JSON.stringify({ anthropic: true }), { status: 200 })));
    const env: Record<string, unknown> = {
      account: () => ({ signedIn: true, email: ME, guest: false }),
      SUPABASE_URL: "https://server.example.test", SUPABASE_ANON: "anon",
      brainKeyRejected: () => true,
      refreshGoogleConfig: async () => true,
      googleStatus: () => ({ ready: true, connected: false }),
      isRunning: async () => false,
      bridgeConnected: () => true,
      pauseState: () => ({ on: false }),
      systemPreferences: { getMediaAccessStatus: () => "granted", isTrustedAccessibilityClient: () => true },
    };
    const probe = probeCheckup(env);
    const p = await probe("");
    expect(asked.join(" ")).toContain("/functions/v1/milo/health");
    expect(p.keyRejected).toBe(true);
    expect(p.aiServer).toBe(true);
  });
});
