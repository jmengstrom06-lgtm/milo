// Wipe the Supabase TEST copy and seed one fake test student. Never the live project.
//   npm run supabase:test:reset
// Needs (test project only, entered by Jake, never committed):
//   MILO_SUPABASE_TEST_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY, optional MILO_SUPABASE_TEST_URL,
//   optional MILO_TEST_STUDENT_PASSWORD (else a random one, never printed).
// Refuses to run unless the ref is set and is not the live ref (see tools/supabaseTarget.ts).

import crypto from "node:crypto";
import { requireTestWriteTarget, seedRows, TEST_STUDENT_EMAIL, WIPE_TABLES, type WriteTarget } from "./supabaseTarget";

async function call(t: WriteTarget, method: string, pathAndQuery: string, body?: unknown, prefer?: string) {
  const res = await fetch(`${t.url}${pathAndQuery}`, {
    method,
    headers: {
      apikey: t.serviceKey,
      Authorization: `Bearer ${t.serviceKey}`,
      "content-type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathAndQuery.split("?")[0]} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function main() {
  const t = requireTestWriteTarget();
  console.log(`[supabase:test:reset] target: ${t.url} (test copy ${t.ref})`);

  // 1. wipe student data (children first), then every auth user in the TEST project
  for (const { table, filter } of WIPE_TABLES) {
    await call(t, "DELETE", `/rest/v1/${table}?${filter}`, undefined, "return=minimal");
    console.log(`  wiped ${table}`);
  }
  for (let round = 0; round < 50; round++) {
    const page = (await call(t, "GET", "/auth/v1/admin/users?page=1&per_page=200")) as { users?: { id: string }[] };
    const users = page?.users ?? [];
    if (!users.length) break;
    for (const u of users) await call(t, "DELETE", `/auth/v1/admin/users/${u.id}`);
    console.log(`  removed ${users.length} test auth user(s)`);
  }

  // 2. seed the fake test student
  const password = (process.env.MILO_TEST_STUDENT_PASSWORD ?? "").trim() || crypto.randomBytes(24).toString("base64url");
  const user = (await call(t, "POST", "/auth/v1/admin/users", {
    email: TEST_STUDENT_EMAIL,
    password,
    email_confirm: true,
    user_metadata: { via: "milo-test-seed" },
  })) as { id: string };
  const rows = seedRows(user.id);
  // a sign-up trigger may already have made the profile: merge instead of failing
  await call(t, "POST", "/rest/v1/profiles?on_conflict=id", rows.profiles, "resolution=merge-duplicates,return=minimal");
  await call(t, "POST", "/rest/v1/memories", rows.memories, "return=minimal");
  await call(t, "POST", "/rest/v1/focus_sessions", rows.focus_sessions, "return=minimal");
  await call(t, "POST", "/rest/v1/sync_items", rows.sync_items, "return=minimal");
  console.log(`  seeded ${TEST_STUDENT_EMAIL} (${user.id}) with fake rows`);
  console.log("[supabase:test:reset] done");
}

main().catch((e) => {
  console.error(`[supabase:test:reset] ${(e as Error).message}`);
  process.exit(1);
});
