// No network in unit tests (W5 round 3, PR #179 review BLOCKER): loaded as a setup file by
// tests/stubs/vitest.noNetwork.config.ts, which tests/noNetworkInUnit.test.ts uses to run the fake-student harness
// tests. Every way out of the process the gateway or the account code could take (global fetch, which is undici in
// Node; node:http and node:https request/get) is replaced by a blocker that records the call and throws. A test
// that reached the network fails right there (afterEach below), and the call is written to MILO_NET_LOG so the guard
// can name it.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { afterEach, expect } from "vitest";

const seen: string[] = [];
const where = (x: unknown): string => {
  if (typeof x === "string") return x;
  if (x instanceof URL) return x.href;
  const o = x as { url?: unknown; href?: unknown; hostname?: unknown; host?: unknown; path?: unknown } | null;
  if (o && typeof o.url === "string") return o.url;
  if (o && typeof o.href === "string") return o.href;
  if (o && (o.hostname || o.host)) return `${String(o.hostname ?? o.host)}${String(o.path ?? "")}`;
  return String(x);
};
function block(how: string, target: unknown): never {
  const to = where(target);
  seen.push(`${how} ${to}`);
  let test = "";
  let file = "";
  try {
    const s = expect.getState();
    test = s.currentTestName ?? "";
    file = s.testPath ?? "";
  } catch {
    /* outside a test */
  }
  if (process.env.MILO_NET_LOG) fs.appendFileSync(process.env.MILO_NET_LOG, `${JSON.stringify({ file, test, how, to })}\n`);
  throw new Error(`network call in a unit test: ${how} ${to}`);
}

globalThis.fetch = (async (input: unknown) => block("fetch", input)) as typeof fetch;
for (const [name, mod] of [["http", http], ["https", https]] as const) {
  (mod as { request: unknown }).request = (target: unknown) => block(`${name}.request`, target);
  (mod as { get: unknown }).get = (target: unknown) => block(`${name}.get`, target);
}

/** The calls blocked so far (and forget them): for the guard's own check that the blocker catches the gateway. */
export const takeBlocked = () => seen.splice(0);

afterEach(() => {
  const calls = seen.splice(0);
  expect(calls, "this unit test tried to reach the network (stub the AI call it makes)").toEqual([]);
});
