import fs from "node:fs";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkState, latestAttempt, newState, PAGE_HEADERS, rightHost, sameState, startCallback, STATE_TTL_MS, trustedSender, type Callback } from "../src/main/loopback";

type Reply = { status: number; body: string; headers?: http.IncomingHttpHeaders };
function hit(port: number, path: string, o: { method?: string; headers?: Record<string, string>; body?: string; host?: string; withHeaders?: boolean } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: o.host ?? "127.0.0.1", port, path, method: o.method ?? "GET", headers: { connection: "close", ...(o.headers ?? {}) } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, ...(o.withHeaders ? { headers: res.headers } : {}) }));
    });
    req.on("error", reject);
    req.end(o.body);
  });
}

const open: Callback[] = [];
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  vi.useRealTimers();
});
async function start(extra: Partial<Parameters<typeof startCallback>[0]> = {}) {
  const answers: URLSearchParams[] = [];
  const rejects: string[] = [];
  const cb = await startCallback({
    path: "/google",
    trusted: (o) => o === "https://accounts.google.com",
    onAnswer: async (q) => (answers.push(q), "<p>connected</p>"),
    onReject: (why) => rejects.push(why),
    ...extra,
  });
  open.push(cb);
  return { cb, answers, rejects };
}

describe("one-time state", () => {
  it("is long and random", () => {
    const a = newState();
    expect(Buffer.from(a, "base64url").length).toBe(32);
    expect(newState()).not.toBe(a);
  });
  it("compares exactly", () => {
    const s = newState();
    expect(sameState(s, s)).toBe(true);
    expect(sameState(s, s.slice(0, -1))).toBe(false);
    expect(sameState(s, `${s}x`)).toBe(false);
    expect(sameState(s, "")).toBe(false);
    expect(sameState(s, null)).toBe(false);
    expect(sameState("", "")).toBe(false);
  });
  it("missing, wrong, used, expired, ok", () => {
    const s = newState();
    const t = { createdAt: 1000, used: false, now: 1000 + 60e3 };
    expect(checkState(s, null, t)).toBe("missing");
    expect(checkState(s, "", t)).toBe("missing");
    expect(checkState(s, newState(), t)).toBe("wrong");
    expect(checkState(s, s, { ...t, used: true })).toBe("used");
    expect(checkState(s, s, { ...t, now: 1000 + 10 * 60e3 + 1 })).toBe("expired");
    expect(checkState(s, s, t)).toBe("ok");
  });
  it("trusts only itself and the named site, when a sender is named at all", () => {
    const self = "http://127.0.0.1:5555";
    const g = (o: string) => o === "https://accounts.google.com";
    expect(trustedSender({}, self, g)).toBe(true);
    expect(trustedSender({ referer: "https://accounts.google.com/o/oauth2" }, self, g)).toBe(true);
    expect(trustedSender({ origin: self }, self, g)).toBe(true);
    expect(trustedSender({ origin: "https://evil.example" }, self, g)).toBe(false);
    expect(trustedSender({ referer: "https://evil.example/x" }, self, g)).toBe(false);
    expect(trustedSender({ origin: "null" }, self, g)).toBe(false);
    expect(trustedSender({ origin: "https://accounts.google.com", referer: "https://evil.example/" }, self, g)).toBe(false);
  });
});

describe("the return address", () => {
  it("happy path: one answer, then it closes", async () => {
    const { cb, answers } = await start();
    expect(cb.redirectUri).toBe(`http://127.0.0.1:${cb.port}/google`);
    expect(cb.port).not.toBe(47323);
    const r = await hit(cb.port, `/google?state=${cb.state}&code=abc`, { headers: { referer: "https://accounts.google.com/" } });
    expect(r.status).toBe(200);
    expect(r.body).toContain("connected");
    expect(answers.map((q) => q.get("code"))).toEqual(["abc"]);
    await new Promise((res) => setTimeout(res, 50));
    await expect(hit(cb.port, `/google?state=${cb.state}&code=abc`)).rejects.toThrow(); // nothing listening any more
  });
  it("missing state", async () => {
    const { cb, answers, rejects } = await start();
    const r = await hit(cb.port, "/google?code=abc");
    expect(r).toEqual({ status: 403, body: "Not allowed." });
    expect(answers).toEqual([]);
    expect(rejects).toEqual(["missing"]);
  });
  it("wrong state, and the real answer still works after", async () => {
    const { cb, answers, rejects } = await start();
    expect((await hit(cb.port, `/google?state=${newState()}&code=evil`)).status).toBe(403);
    expect(rejects).toEqual(["wrong"]);
    expect((await hit(cb.port, `/google?state=${cb.state}&code=good`)).status).toBe(200);
    expect(answers.map((q) => q.get("code"))).toEqual(["good"]);
  });
  it("reused state", async () => {
    const { cb, answers, rejects } = await start();
    // two at once: only the first is taken
    const [a, b] = await Promise.all([hit(cb.port, `/google?state=${cb.state}&code=1`), hit(cb.port, `/google?state=${cb.state}&code=2`)]);
    expect([a.status, b.status].sort()).toEqual([200, 403]);
    expect(answers.length).toBe(1);
    expect(rejects).toEqual(["used"]);
  });
  it("expired state", async () => {
    const onTimeout = vi.fn();
    const { cb, answers, rejects } = await start({ ttlMs: 150, onTimeout });
    await new Promise((res) => setTimeout(res, 60));
    // still in time
    expect((await hit(cb.port, `/google?state=${newState()}`)).status).toBe(403);
    await new Promise((res) => setTimeout(res, 200));
    expect(onTimeout).toHaveBeenCalledTimes(1);
    await expect(hit(cb.port, `/google?state=${cb.state}&code=late`)).rejects.toThrow(); // closed on time
    expect(answers).toEqual([]);
    expect(rejects).toEqual(["wrong"]);
  });
  it("expired state is refused even if the server is still up", () => {
    const s = newState();
    expect(checkState(s, s, { createdAt: Date.now() - 11 * 60e3, used: false })).toBe("expired");
  });
  it("wrong origin or referer", async () => {
    const { cb, answers, rejects } = await start();
    expect((await hit(cb.port, `/google?state=${cb.state}&code=x`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await hit(cb.port, `/google?state=${cb.state}&code=x`, { headers: { referer: "https://evil.example/page" } })).status).toBe(403);
    expect((await hit(cb.port, `/google?state=${cb.state}&code=x`, { headers: { origin: "null" } })).status).toBe(403);
    expect(answers).toEqual([]);
    expect(rejects).toEqual(["origin", "origin", "origin"]);
    // the real one still works
    expect((await hit(cb.port, `/google?state=${cb.state}&code=x`)).status).toBe(200);
  });
  it("wrong path or method, with no detail", async () => {
    const { cb, answers } = await start();
    expect(await hit(cb.port, `/auth/done?state=${cb.state}`, { method: "POST", body: "{}" })).toEqual({ status: 404, body: "Not found." });
    expect(await hit(cb.port, `/google/?state=${cb.state}`)).toEqual({ status: 404, body: "Not found." });
    expect(await hit(cb.port, `/google?state=${cb.state}`, { method: "POST", body: "{}" })).toEqual({ status: 405, body: "Not allowed." });
    expect(answers).toEqual([]);
  });
  it("state in a JSON body, for a POST return address", async () => {
    const { cb, answers } = await start({ path: "/done", method: "POST", stateIn: "body" });
    expect((await hit(cb.port, `/done?state=${cb.state}`, { method: "POST", body: "{}" })).status).toBe(403); // the query doesn't count
    expect((await hit(cb.port, "/done", { method: "POST", body: "not json" })).status).toBe(403);
    expect((await hit(cb.port, "/done", { method: "POST", body: JSON.stringify({ state: cb.state, x: 1 }) })).status).toBe(200);
    expect(answers.length).toBe(1);
  });
  it("listens on 127.0.0.1 only", async () => {
    const { cb } = await start();
    await expect(hit(cb.port, `/google?state=${cb.state}`, { host: "::1" })).rejects.toThrow();
  });
});

describe("hardening", () => {
  it("lasts 5 minutes", () => {
    expect(STATE_TTL_MS).toBe(5 * 60e3);
    const s = newState();
    expect(checkState(s, s, { createdAt: Date.now() - 5 * 60e3 - 1000, used: false })).toBe("expired");
  });
  it("the Host header must be exactly 127.0.0.1:<port>", async () => {
    expect(rightHost("127.0.0.1:4000", 4000)).toBe(true);
    for (const h of [undefined, "localhost:4000", "127.0.0.1", "127.0.0.1:4001", "evil.example:4000", "127.0.0.1:4000.evil.example"]) expect(rightHost(h, 4000), String(h)).toBe(false);
    const { cb, answers, rejects } = await start();
    for (const host of ["localhost:" + cb.port, "evil.example", `127.0.0.1:${cb.port + 1}`])
      expect(await hit(cb.port, `/google?state=${cb.state}&code=x`, { headers: { host } })).toEqual({ status: 403, body: "Not allowed." });
    expect(answers).toEqual([]);
    expect(rejects).toEqual(["host", "host", "host"]);
    expect((await hit(cb.port, `/google?state=${cb.state}&code=x`)).status).toBe(200);
  });
  it("answer pages can't load or run anything and aren't sniffed", async () => {
    expect(PAGE_HEADERS["content-security-policy"]).toMatch(/^default-src 'none'/);
    expect(PAGE_HEADERS["content-security-policy"]).not.toMatch(/script-src|unsafe-eval/);
    const { cb } = await start();
    const bad = await hit(cb.port, `/google?state=${newState()}`, { withHeaders: true });
    const good = await hit(cb.port, `/google?state=${cb.state}&code=x`, { withHeaders: true });
    for (const r of [bad, good]) {
      expect(r.headers?.["content-security-policy"]).toMatch(/default-src 'none'/);
      expect(r.headers?.["x-content-type-options"]).toBe("nosniff");
      expect(r.headers?.["cache-control"]).toBe("no-store");
    }
  });
  it("a new sign-in attempt cancels the abandoned one", () => {
    const a = latestAttempt();
    const first = vi.fn();
    const second = vi.fn();
    const doneFirst = a.begin(first);
    a.begin(second);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    doneFirst(); // the old one finishing late doesn't clear the new one
    const third = vi.fn();
    a.begin(third);
    expect(second).toHaveBeenCalledTimes(1);
    expect(third).not.toHaveBeenCalled();
  });
  it("a finished attempt is not cancelled later", () => {
    const a = latestAttempt();
    const first = vi.fn();
    a.begin(first)();
    a.begin(() => {});
    expect(first).not.toHaveBeenCalled();
  });
});

describe("Milo's sign-ins", () => {
  it("no always-open sign-in address is left in the app", () => {
    const account = fs.readFileSync("src/main/account.ts", "utf8");
    const main = fs.readFileSync("src/main/main.ts", "utf8");
    expect(account).not.toMatch(/createServer|auth\/done|47323|CALLBACK_PORT/);
    expect(main).not.toMatch(/startCallbackServer/);
  });
  it("Google sign-in uses the one-time return address and PKCE", () => {
    const g = fs.readFileSync("src/main/google.ts", "utf8");
    expect(g).toMatch(/startCallback\(/);
    expect(g).not.toMatch(/createServer/);
    expect(g).toMatch(/code_challenge_method: "S256"/);
    expect(g).toMatch(/state: cb\.state/);
    expect(g).toMatch(/attempts\.begin\(/); // a new try cancels an abandoned one
    expect(g).not.toMatch(/if \(signingIn\) return signingIn/);
  });
});
