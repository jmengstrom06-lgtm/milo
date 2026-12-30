import { describe, expect, it } from "vitest";
import {
  DOCUMENTED_TEST_REF,
  isTestRun,
  LIVE_ANON,
  LIVE_REF,
  LIVE_URL,
  LiveInTestError,
  NO_TEST_PROJECT_URL,
  refFromKey,
  refFromUrl,
  requireTestWriteTarget,
  resolveSupabaseTarget,
  seedRows,
  TEST_STUDENT_EMAIL,
  WIPE_TABLES,
} from "../tools/supabaseTarget";
import { SUPABASE_ANON, SUPABASE_URL } from "../src/main/account";
import { friendsOnTest } from "../src/main/friendsDoor";
import { onTestServer, resolveSupabaseTarget as resolveApp, TEST_ANON, TEST_URL as APP_TEST_URL } from "../src/main/supabaseTarget";

const TEST_URL = `https://${DOCUMENTED_TEST_REF}.supabase.co`;
// a fake JWT-shaped key with a given ref (no signature needed: only the claims are read)
const fakeKey = (ref: string, role = "anon") =>
  `x.${Buffer.from(JSON.stringify({ iss: "supabase", ref, role })).toString("base64url")}.sig`;

describe("production (no test flags)", () => {
  it("uses the live URL and anon key unchanged", () => {
    const t = resolveSupabaseTarget({});
    expect(t).toEqual({ mode: "production", url: LIVE_URL, anon: LIVE_ANON, ref: LIVE_REF, offline: false });
    expect(t.url).toBe("https://ptfvptkhzxnpvdhgnfcp.supabase.co");
  });
  it("still honors MILO_SUPABASE_URL / MILO_SUPABASE_ANON like before", () => {
    const t = resolveSupabaseTarget({ MILO_SUPABASE_URL: "https://other.supabase.co", MILO_SUPABASE_ANON: "k" });
    expect(t.url).toBe("https://other.supabase.co");
    expect(t.anon).toBe("k");
  });
  it("ignores test-only variables when it is not a test run", () => {
    const t = resolveSupabaseTarget({ MILO_SUPABASE_TEST_URL: TEST_URL, MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF });
    expect(t.url).toBe(LIVE_URL);
    expect(t.mode).toBe("production");
  });
  it("flags set to 0 or false are not test runs", () => {
    expect(isTestRun({ MILO_TEST: "0", MILO_EVAL: "false", MILO_SMOKE: "" })).toBe(false);
  });
});

describe("test runs", () => {
  const flags = ["MILO_TEST", "MILO_SMOKE", "MILO_EVAL", "MILO_TEST_JOBS", "MILO_TEST_COMPUTER", "VITEST"];
  it.each(flags)("%s=1 is a test run", (flag) => {
    expect(isTestRun({ [flag]: "1" })).toBe(true);
  });
  it("NODE_ENV=test is a test run", () => expect(isTestRun({ NODE_ENV: "test" })).toBe(true));

  it.each(flags)("%s with no test project goes nowhere (never live)", (flag) => {
    const t = resolveSupabaseTarget({ [flag]: "1" });
    expect(t).toEqual({ mode: "test", url: NO_TEST_PROJECT_URL, anon: "", ref: null, offline: true });
    expect(t.url).not.toContain(LIVE_REF);
  });

  it("uses MILO_SUPABASE_TEST_URL and its anon key", () => {
    const anon = fakeKey(DOCUMENTED_TEST_REF);
    const t = resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: TEST_URL, MILO_SUPABASE_TEST_ANON_KEY: anon });
    expect(t).toEqual({ mode: "test", url: TEST_URL, anon, ref: DOCUMENTED_TEST_REF, offline: false });
  });
  it("uses MILO_SUPABASE_URL when CI passes the test URL through it", () => {
    const t = resolveSupabaseTarget({ MILO_TEST: "1", MILO_SUPABASE_URL: TEST_URL, MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF });
    expect(t.url).toBe(TEST_URL);
  });
  it("builds the URL from MILO_SUPABASE_TEST_REF alone", () => {
    expect(resolveSupabaseTarget({ MILO_SMOKE: "1", MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF }).url).toBe(TEST_URL);
  });
  it("allows a local Supabase stack", () => {
    const t = resolveSupabaseTarget({ MILO_TEST: "1", MILO_SUPABASE_URL: "http://127.0.0.1:54321" });
    expect(t.url).toBe("http://127.0.0.1:54321");
    expect(t.ref).toBeNull();
  });
  it("never sends the live anon key in a test run", () => {
    const t = resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: TEST_URL });
    expect(t.anon).toBe("");
  });

  it("THROWS when a test run resolves to the live project", () => {
    for (const env of [
      { MILO_TEST: "1", MILO_SUPABASE_URL: LIVE_URL },
      { MILO_SMOKE: "1", MILO_SUPABASE_URL: "https://PTFVPTKHZXNPVDHGNFCP.supabase.co/" },
      { MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: LIVE_URL },
      { VITEST: "true", MILO_SUPABASE_TEST_REF: LIVE_REF },
      { MILO_TEST_JOBS: "1", MILO_SUPABASE_URL: `https://${LIVE_REF}.supabase.co/functions/v1/milo` },
    ]) {
      expect(() => resolveSupabaseTarget(env)).toThrow(LiveInTestError);
    }
  });
  it("THROWS when a test run would send the live anon key", () => {
    expect(() => resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: TEST_URL, MILO_SUPABASE_ANON: LIVE_ANON })).toThrow(LiveInTestError);
    expect(() => resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: TEST_URL, MILO_SUPABASE_TEST_ANON_KEY: fakeKey(LIVE_REF) })).toThrow(LiveInTestError);
  });
  it("throws when the URL and the test ref disagree", () => {
    expect(() => resolveSupabaseTarget({ MILO_EVAL: "1", MILO_SUPABASE_TEST_URL: "https://someotherref.supabase.co", MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF })).toThrow(/does not match/);
  });
});

describe("the app's own target in this (vitest) run", () => {
  it("is not the live project", () => {
    expect(SUPABASE_URL).not.toContain(LIVE_REF);
    expect(SUPABASE_ANON).not.toBe(LIVE_ANON);
  });
});

describe("helpers", () => {
  it("reads refs from URLs and keys", () => {
    expect(refFromUrl(LIVE_URL)).toBe(LIVE_REF);
    expect(refFromUrl("http://127.0.0.1:54321")).toBeNull();
    expect(refFromUrl("not a url")).toBeNull();
    expect(refFromKey(LIVE_ANON)).toBe(LIVE_REF);
    expect(refFromKey("sb_publishable_abc")).toBeNull();
  });
});

describe("reset script guard (writes to the test copy only)", () => {
  const key = fakeKey(DOCUMENTED_TEST_REF, "service_role");
  it("refuses with no test ref", () => {
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: key })).toThrow(/not set/);
  });
  it("refuses the live ref, a live URL, or a live key", () => {
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: LIVE_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: key })).toThrow(LiveInTestError);
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF, MILO_SUPABASE_TEST_URL: LIVE_URL, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: key })).toThrow(LiveInTestError);
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: fakeKey(LIVE_REF, "service_role") })).toThrow(LiveInTestError);
  });
  it("ignores MILO_SUPABASE_URL (a write script only takes test variables)", () => {
    const t = requireTestWriteTarget({ MILO_SUPABASE_URL: LIVE_URL, MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: key });
    expect(t.url).toBe(TEST_URL);
  });
  it("refuses a key for another project and a missing key", () => {
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: fakeKey("someoneelse", "service_role") })).toThrow(/Refusing/);
    expect(() => requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF })).toThrow(/SERVICE_ROLE_KEY/);
  });
  it("accepts the test copy", () => {
    expect(requireTestWriteTarget({ MILO_SUPABASE_TEST_REF: DOCUMENTED_TEST_REF, MILO_SUPABASE_TEST_SERVICE_ROLE_KEY: key })).toEqual({ ref: DOCUMENTED_TEST_REF, url: TEST_URL, serviceKey: key });
  });
  it("seeds only the fake test student and keeps plan_limits", () => {
    const rows = seedRows("00000000-0000-0000-0000-000000000001", new Date("2026-11-30T12:00:00Z"));
    expect(rows.profiles[0].email).toBe(TEST_STUDENT_EMAIL);
    expect(JSON.stringify(rows).match(/@/g)).toHaveLength(1); // the only email is the fake test student
    expect(WIPE_TABLES.map((w) => w.table)).not.toContain("plan_limits");
    expect(WIPE_TABLES.at(-1)!.table).toBe("profiles");
  });
});

describe("npm run dev:test", () => {
  const live = { MILO_SUPABASE_URL: LIVE_URL, MILO_SUPABASE_ANON: LIVE_ANON, MILO_SUPABASE_TEST_REF: LIVE_REF, MILO_SUPABASE_TEST_URL: LIVE_URL };
  it("is on the test copy whatever else is set, with that project's own key", () => {
    for (const env of [{ MILO_DEV_TEST: "1" }, { MILO_DEV_TEST: "1", ...live }]) expect(resolveApp(env)).toEqual({ mode: "test", url: APP_TEST_URL, anon: TEST_ANON, ref: DOCUMENTED_TEST_REF, offline: false });
    expect([refFromUrl(APP_TEST_URL), refFromKey(TEST_ANON)]).toEqual([DOCUMENTED_TEST_REF, DOCUMENTED_TEST_REF]);
    expect(JSON.stringify(resolveApp({ MILO_DEV_TEST: "1", ...live }))).not.toContain(LIVE_REF);
    expect(friendsOnTest({ MILO_DEV_TEST: "1" }, false)).toBe(false); // (one sign-in for all of it)
  });
  it("only then: any other start is as it was, and an automatic test is still one", () => {
    expect(resolveApp({}).url).toBe(LIVE_URL);
    expect(resolveApp({ MILO_DEV_TEST: "0" }).url).toBe(LIVE_URL);
    expect(onTestServer({ MILO_DEV_TEST: "1", MILO_SMOKE: "1" })).toBe(false);
  });
  it("its data folder is chosen before anything reads one, and never in a released app", async () => {
    const fs = await import("node:fs"), main = fs.readFileSync("src/main/main.ts", "utf8"), dev = fs.readFileSync("src/main/devTest.ts", "utf8"), pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const imports = main.split("\n").filter((l) => /^import /.test(l)).slice(0, 4).join("\n");
    expect(imports).toContain("./devTest");
    expect(dev).toMatch(/if \(app\.isPackaged\) delete process\.env\.MILO_DEV_TEST;/);
    expect(dev).toMatch(/setPath\("userData", path\.join\(app\.getPath\("appData"\), "Aevos on the test server"\)\)/);
    expect(pkg.scripts["dev:test"]).toContain("MILO_DEV_TEST=1 electron .");
    expect(pkg.scripts["dev:test"].replace("MILO_DEV_TEST=1 ", "")).toBe(pkg.scripts.dev);
  });
});
