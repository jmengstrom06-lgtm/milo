// Supabase target for tests and tools. The rules live in src/main/supabaseTarget.ts (the app uses them too);
// this adds the stricter check for scripts that WRITE to the test copy (tools/supabase-test-reset.ts).

import { LIVE_REF, LiveInTestError, refFromKey, refFromUrl, resolveSupabaseTarget } from "../src/main/supabaseTarget";

export * from "../src/main/supabaseTarget";

/** The documented test copy ("milo-test", us-east-2). Code still reads the ref from env; this is for docs and checks. */
export const DOCUMENTED_TEST_REF = "vtzzoadknvgwgqbnwxkm";

/** Fake test student. Not a real person. */
export const TEST_STUDENT_EMAIL = "milo.tester.app@gmail.com";

type Env = Record<string, string | undefined>;
const val = (env: Env, k: string) => (env[k] ?? "").trim();

export type WriteTarget = { ref: string; url: string; serviceKey: string };

/**
 * For scripts that wipe or seed. Refuses unless:
 *  - MILO_SUPABASE_TEST_REF is set and is not the live ref,
 *  - the URL (MILO_SUPABASE_TEST_URL, or built from the ref) is that same project,
 *  - MILO_SUPABASE_TEST_SERVICE_ROLE_KEY is set and (when it is a JWT) belongs to that project.
 * MILO_SUPABASE_URL is ignored here on purpose: a write script only ever takes the test variables.
 */
export function requireTestWriteTarget(env: Env = process.env): WriteTarget {
  const ref = val(env, "MILO_SUPABASE_TEST_REF").toLowerCase();
  if (!ref) throw new Error("MILO_SUPABASE_TEST_REF is not set. Refusing to touch any Supabase project.");
  if (ref === LIVE_REF || ref.includes(LIVE_REF)) throw new LiveInTestError("MILO_SUPABASE_TEST_REF is the live ref");
  const url = val(env, "MILO_SUPABASE_TEST_URL") || `https://${ref}.supabase.co`;
  if (url.toLowerCase().includes(LIVE_REF)) throw new LiveInTestError(`the URL is ${url}`);
  if (refFromUrl(url) !== ref) throw new Error(`MILO_SUPABASE_TEST_URL (${url}) is not the project ${ref}. Refusing.`);
  const serviceKey = val(env, "MILO_SUPABASE_TEST_SERVICE_ROLE_KEY");
  if (!serviceKey) throw new Error("MILO_SUPABASE_TEST_SERVICE_ROLE_KEY is not set (the TEST project's key, entered by Jake).");
  const keyRef = refFromKey(serviceKey);
  if (keyRef === LIVE_REF) throw new LiveInTestError("the service key belongs to the live project");
  if (keyRef && keyRef !== ref) throw new Error(`The service key is for project ${keyRef}, not ${ref}. Refusing.`);
  // Same answer the app would give in a test run with these variables (throws on live too).
  resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: url, MILO_SUPABASE_TEST_REF: ref });
  return { ref, url, serviceKey };
}

/** Tables wiped by the reset, children first. plan_limits is config, not student data: kept. */
export const WIPE_TABLES: { table: string; filter: string }[] = [
  { table: "sync_items", filter: "user_id=not.is.null" },
  { table: "focus_sessions", filter: "id=not.is.null" },
  { table: "memories", filter: "id=not.is.null" },
  { table: "usage", filter: "user_id=not.is.null" },
  { table: "auth_pairs", filter: "pair=not.is.null" },
  { table: "profiles", filter: "id=not.is.null" },
];

/** Fake rows for the test student. Nothing about a real person. */
export function seedRows(userId: string, now = new Date()) {
  const iso = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60e3).toISOString();
  return {
    profiles: [
      {
        id: userId,
        email: TEST_STUDENT_EMAIL,
        name: "Test Student",
        plan: "beta",
        classes: [
          { id: "TEST-101", name: "Intro to Testing" },
          { id: "TEST-202", name: "Fake Geology Lab" },
        ],
        character: null,
        xp: 0,
      },
    ],
    memories: [
      { user_id: userId, fact: "Test student: likes short answers (fake test fact)." },
      { user_id: userId, fact: "Test student: studies in the evening (fake test fact)." },
    ],
    focus_sessions: [
      { user_id: userId, topic: "Fake test session", planned_minutes: 25, focused_seconds: 1200, slips: 1, longest_streak_seconds: 900, completed: true, started_at: iso(40), ended_at: iso(15) },
    ],
    sync_items: [
      { user_id: userId, kind: "classes", item_id: "TEST-101", updated: now.getTime(), deleted: false, data: { id: "TEST-101", name: "Intro to Testing", fake: true } },
    ],
  };
}
