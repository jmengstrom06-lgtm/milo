// Which Supabase project Milo talks to. Pure logic (no Electron), so tests and tools can use it too.
//
// Production (no test flags): MILO_SUPABASE_URL if set, else the live project. Unchanged from before.
// MILO_DEV_TEST=1 (`npm run dev:test`): always the TEST copy, whatever else is set.
// Test runs (MILO_TEST, MILO_SMOKE, MILO_EVAL, MILO_TEST_JOBS, MILO_TEST_COMPUTER, vitest, NODE_ENV=test):
//   the URL must be the TEST copy ("milo-test"). It comes only from env:
//     MILO_SUPABASE_URL, else MILO_SUPABASE_TEST_URL, else https://<MILO_SUPABASE_TEST_REF>.supabase.co.
//   None set: an address that can never resolve, so a test can't reach live data by accident.
//   Anything pointing at the live project throws. The live anon key is never used in a test run.

export const LIVE_REF = "ptfvptkhzxnpvdhgnfcp";
export const LIVE_URL = `https://${LIVE_REF}.supabase.co`;
/** Public by design: it can only do what row-level security allows a signed-in student to do. */
export const LIVE_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB0ZnZwdGtoenhucHZkaGduZmNwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTA5MjUsImV4cCI6MjExMDYyNjkyNX0.mC3xaAR52KxW918DscQq8zY7kiDiY_LXjgkjFDsgxNU";
/** The test copy ("milo-test"). Its key is public by design too. */
export const TEST_URL = "https://vtzzoadknvgwgqbnwxkm.supabase.co";
export const TEST_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ0enpvYWRrbnZnd2dxYm53eGttIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwODc2MTAsImV4cCI6MjExMTY2MzYxMH0.y8kleIy6bhUg25Ydg5RwYSLCspbat8oBffPrrAA2bvE";
/** Test runs with no test project configured go here: the .invalid name never resolves (RFC 2606). */
export const NO_TEST_PROJECT_URL = "https://milo-supabase-test-not-set.invalid";

/** Env flags that mean "this is a test run, not a student". */
export const TEST_FLAGS = ["MILO_TEST", "MILO_SMOKE", "MILO_EVAL", "MILO_TEST_JOBS", "MILO_TEST_COMPUTER", "VITEST"] as const;

type Env = Record<string, string | undefined>;

export type SupabaseTarget = {
  mode: "production" | "test";
  url: string;
  anon: string;
  /** project ref when the URL is a hosted Supabase project, else null (local stack, or not set) */
  ref: string | null;
  /** test run with no test project configured: nothing will connect */
  offline: boolean;
};

export class LiveInTestError extends Error {
  constructor(what: string) {
    super(`Refusing to use the LIVE Supabase project (${LIVE_REF}) in a test run: ${what}. Set MILO_SUPABASE_TEST_URL to the test copy.`);
    this.name = "LiveInTestError";
  }
}

const val = (env: Env, k: string) => (env[k] ?? "").trim();
const on = (v: string) => v !== "" && v !== "0" && v.toLowerCase() !== "false";

export function isTestRun(env: Env = process.env): boolean {
  return TEST_FLAGS.some((k) => on(val(env, k))) || val(env, "NODE_ENV") === "test";
}

/** "abc" for https://abc.supabase.co, else null. */
export function refFromUrl(url: string): string | null {
  try {
    const m = new URL(url).hostname.toLowerCase().match(/^([a-z0-9]+)\.supabase\.(co|in)$/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** The "ref" claim of a Supabase JWT key (anon or service_role), or null for other key formats. */
export function refFromKey(key: string): string | null {
  const part = key.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof claims?.ref === "string" ? claims.ref.toLowerCase() : null;
  } catch {
    return null;
  }
}

const mentionsLive = (s: string) => s.toLowerCase().includes(LIVE_REF);

/** `npm run dev:test`: the whole app on the test copy (devTest.ts). */
export const onTestServer = (env: Env = process.env): boolean => val(env, "MILO_DEV_TEST") === "1" && !isTestRun(env);

export function resolveSupabaseTarget(env: Env = process.env): SupabaseTarget {
  // (nothing in the environment or a .env file can point it anywhere else)
  if (onTestServer(env)) return { mode: "test", url: TEST_URL, anon: TEST_ANON, ref: refFromUrl(TEST_URL), offline: false };
  if (!isTestRun(env)) {
    const url = val(env, "MILO_SUPABASE_URL") || LIVE_URL;
    return { mode: "production", url, anon: val(env, "MILO_SUPABASE_ANON") || LIVE_ANON, ref: refFromUrl(url), offline: false };
  }

  const testRef = val(env, "MILO_SUPABASE_TEST_REF").toLowerCase();
  if (testRef && mentionsLive(testRef)) throw new LiveInTestError("MILO_SUPABASE_TEST_REF is the live ref");
  const url = val(env, "MILO_SUPABASE_URL") || val(env, "MILO_SUPABASE_TEST_URL") || (testRef ? `https://${testRef}.supabase.co` : "");
  if (!url) return { mode: "test", url: NO_TEST_PROJECT_URL, anon: "", ref: null, offline: true };
  if (mentionsLive(url)) throw new LiveInTestError(`the URL is ${url}`);
  const ref = refFromUrl(url);
  if (testRef && ref && ref !== testRef) throw new Error(`Supabase test URL (${ref}) does not match MILO_SUPABASE_TEST_REF (${testRef}).`);

  const anon = val(env, "MILO_SUPABASE_ANON") || val(env, "MILO_SUPABASE_TEST_ANON_KEY");
  if (anon && (anon === LIVE_ANON || refFromKey(anon) === LIVE_REF)) throw new LiveInTestError("the anon key belongs to the live project");
  return { mode: "test", url, anon, ref, offline: false };
}
