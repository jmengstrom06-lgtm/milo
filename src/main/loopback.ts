// A one-time sign-in return address on this Mac (127.0.0.1, a random port). It accepts exactly one answer,
// for exactly one sign-in attempt: the right path and method, sent to 127.0.0.1 by that name, the random
// one-time "state" Milo made for that attempt, from no other website, within 5 minutes. Anything else gets a bare "no". It shuts itself
// after the answer or after the time runs out. Tested in tests/loopback.test.ts.

import crypto from "node:crypto";
import http from "node:http";

export const STATE_TTL_MS = 5 * 60e3;

/** Every answer page: nothing on it may load or run anything, and the browser must not guess its type. */
export const PAGE_HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
} as const;

/** The Host header must name this server exactly (stops a renamed address from reaching it). */
export const rightHost = (host: string | undefined, port: number) => host === `127.0.0.1:${port}`;

/** A fresh one-time state: 32 random bytes. */
export const newState = () => crypto.randomBytes(32).toString("base64url");

/** Same text? Compared in constant time (hashes first, so the length doesn't leak either). */
export function sameState(expected: string, got: string | null | undefined): boolean {
  if (!got || !expected) return false;
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(got).digest();
  return crypto.timingSafeEqual(a, b);
}

export type StateCheck = "ok" | "missing" | "wrong" | "expired" | "used";
/** Is this the answer to this attempt? */
export function checkState(expected: string, got: string | null | undefined, t: { createdAt: number; used: boolean; now?: number; ttlMs?: number }): StateCheck {
  if (!got) return "missing";
  if (!sameState(expected, got)) return "wrong";
  if (t.used) return "used";
  if ((t.now ?? Date.now()) - t.createdAt > (t.ttlMs ?? STATE_TTL_MS)) return "expired";
  return "ok";
}

/** The Origin / Referer headers, when the browser sends them, must be this server itself or a site we trust. */
export function trustedSender(headers: http.IncomingHttpHeaders, self: string, trusted: (origin: string) => boolean): boolean {
  for (const h of [headers.origin, headers.referer]) {
    if (h === undefined) continue;
    const v = Array.isArray(h) ? h[0] : h;
    let o: string;
    try {
      o = new URL(v).origin;
    } catch {
      return false; // "null" or junk: a sandboxed or hidden sender
    }
    if (o !== self && !trusted(o)) return false;
  }
  return true;
}

export type Callback = { port: number; state: string; redirectUri: string; close: () => void };
export type CallbackOptions = {
  /** The one path it answers, e.g. "/google". */
  path: string;
  method?: "GET" | "POST";
  ttlMs?: number;
  /** Sites allowed to send the student here (the sign-in provider). Milo's own address is always allowed. */
  trusted?: (origin: string) => boolean;
  /** Where the one-time state is read from: the query (default) or a JSON body field "state". */
  stateIn?: "query" | "body";
  /** The real answer, with its state already checked. Returns the page to show the student. */
  onAnswer: (params: URLSearchParams, body: string) => Promise<string>;
  /** Time ran out with no answer. */
  onTimeout?: () => void;
  /** Every refusal, for the log (no details are sent back to the browser). */
  onReject?: (why: string) => void;
};

const MAX_BODY = 20_000;

/** Start listening for one sign-in answer. Resolves once the port is open. */
export function startCallback(o: CallbackOptions): Promise<Callback> {
  const method = o.method ?? "GET";
  const ttl = o.ttlMs ?? STATE_TTL_MS;
  const state = newState();
  const createdAt = Date.now();
  let used = false;
  let closed = false;
  let timer: NodeJS.Timeout | null = null;
  let self = "";
  let port = 0;

  const srv = http.createServer((req, res) => {
    const no = (status: number, why: string) => {
      o.onReject?.(why);
      res.writeHead(status, { ...PAGE_HEADERS, "content-type": "text/plain; charset=utf-8" });
      res.end(status === 404 ? "Not found." : "Not allowed.");
    };
    if (!rightHost(req.headers.host, port)) return no(403, "host");
    let url: URL;
    try {
      url = new URL(req.url ?? "/", self);
    } catch {
      return no(404, "bad_url");
    }
    if (url.pathname !== o.path) return no(404, "path");
    if (req.method !== method) return no(405, "method");
    if (!trustedSender(req.headers, self, o.trusted ?? (() => false))) return no(403, "origin");
    let body = "";
    let tooBig = false;
    req.on("data", (c: Buffer) => {
      body += c;
      if (body.length > MAX_BODY) {
        tooBig = true;
        req.destroy();
      }
    });
    req.on("end", () => {
      if (tooBig) return;
      let got: string | null = url.searchParams.get("state");
      if (o.stateIn === "body") {
        try {
          const s = (JSON.parse(body) as { state?: unknown }).state;
          got = typeof s === "string" ? s : null;
        } catch {
          got = null;
        }
      }
      const c = checkState(state, got, { createdAt, used, ttlMs: ttl });
      if (c !== "ok") {
        no(403, c);
        if (c === "expired") close();
        return;
      }
      used = true;
      void o
        .onAnswer(url.searchParams, body)
        .catch(() => "<!doctype html><title>Milo</title><p>That didn't work. Try again from Milo.</p>")
        .then((html) => {
          res.writeHead(200, { ...PAGE_HEADERS, "content-type": "text/html; charset=utf-8" });
          res.on("finish", close);
          res.end(html);
        });
    });
  });

  function close() {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    srv.close();
    srv.closeIdleConnections?.();
  }

  return new Promise((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      port = (srv.address() as { port: number }).port;
      self = `http://127.0.0.1:${port}`;
      timer = setTimeout(() => {
        if (closed) return;
        close();
        o.onTimeout?.();
      }, ttl);
      timer.unref?.();
      resolve({ port, state, redirectUri: `${self}${o.path}`, close });
    });
  });
}

/** One sign-in attempt at a time: starting a new one cancels the one before (an abandoned tab, a closed
 *  browser), instead of waiting for it to time out. */
export function latestAttempt() {
  let cur: (() => void) | null = null;
  return {
    /** Start an attempt; `cancel` runs if a newer one starts. Returns "this attempt is over". */
    begin(cancel: () => void): () => void {
      const prev = cur;
      cur = cancel;
      prev?.();
      return () => {
        if (cur === cancel) cur = null;
      };
    },
  };
}
