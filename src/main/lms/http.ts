// How the Canvas, Blackboard and Moodle adapters ask their LMS for data: one small transport (the student's own
// signed-in session, through Milo's hidden page or Chrome's extension; a plain fetch in tests), with the
// rules every read follows. Read-only: GET only, nothing here can submit, post or change anything.
//
// - Rate limits: a 429 (or 503) waits for Retry-After (capped) and tries again, a few times at most.
// - A 401 / 403 / sign-in page is "sign in again", never "no data".
// - Anything else that isn't a clean answer is a failed read. A failed read is never treated as an empty
//   list: the caller keeps what it had (merge.ts), so a bad scan can't wipe the student's classes.

/** One answer from the LMS. `headers` names are lower case. `body` is text, or base64 when `binary` was asked. */
export type LmsResponse = { status: number; headers: Record<string, string>; body: string; url?: string };
export type LmsRequest = { binary?: boolean; maxBytes?: number };
/** GET one absolute URL with the student's session. Must not throw for HTTP errors (only for "couldn't ask"). */
export type Transport = (url: string, req?: LmsRequest) => Promise<LmsResponse>;

/** The student has to sign in to the LMS again. Never shown as "nothing due". */
export class LmsSignIn extends Error {
  constructor(public lms: string, message = `Sign in to ${lms} again.`) {
    super(message);
  }
}
/** The LMS couldn't be read this time (down, slow, rate limited, an answer we don't understand). */
export class LmsFailed extends Error {
  constructor(public lms: string, public status: number, message: string) {
    super(message);
  }
}

export type RetryOpts = { tries?: number; maxWaitMs?: number; sleep?: (ms: number) => Promise<void> };
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Seconds (or an HTTP date) from Retry-After, as ms, capped; a missing or odd value = a short default. (pure) */
export function retryAfterMs(v: string | undefined, attempt: number, cap = 8000, now = Date.now()): number {
  const fallback = Math.min(cap, 500 * 2 ** attempt);
  if (!v) return fallback;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return Math.min(cap, n * 1000);
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.min(cap, Math.max(0, t - now)) : fallback;
}

/** Ask, waiting out rate limits and brief outages. Returns the last answer (the caller decides what it means).
 *  A transport that throws ("couldn't ask") is retried like a 503. */
export async function getWithRetry(t: Transport, url: string, req: LmsRequest = {}, o: RetryOpts = {}): Promise<LmsResponse> {
  const tries = o.tries ?? 3;
  const sleep = o.sleep ?? realSleep;
  let last: LmsResponse = { status: 0, headers: {}, body: "" };
  for (let i = 0; i < tries; i++) {
    try {
      last = await t(url, req);
    } catch {
      last = { status: 0, headers: {}, body: "" };
    }
    const again = last.status === 429 || last.status === 503 || last.status === 502 || last.status === 0;
    if (!again || i === tries - 1) return last;
    await sleep(retryAfterMs(last.headers["retry-after"], i, o.maxWaitMs));
  }
  return last;
}

/** Same scheme, host and port: paging links and redirects must stay on the student's own LMS. (pure) */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** A JSON GET that throws LmsSignIn / LmsFailed instead of returning something misleading. */
export async function getJson<T>(lms: string, t: Transport, url: string, o: RetryOpts = {}): Promise<{ data: T; res: LmsResponse }> {
  const res = await getWithRetry(t, url, {}, o);
  if (res.url && !sameOrigin(res.url, url)) throw new LmsSignIn(lms); // sent to the school's sign-in page
  if (res.status === 401 || res.status === 403) {
    // Canvas: a 401 without WWW-Authenticate is "not allowed to see this", not "signed out"
    if (lms === "Canvas" && res.status === 401 && !res.headers["www-authenticate"]) throw new LmsFailed(lms, 401, `not allowed: ${pathOf(url)}`);
    if (lms === "Blackboard" && res.status === 403) throw new LmsFailed(lms, 403, `not allowed: ${pathOf(url)}`);
    throw new LmsSignIn(lms);
  }
  if (res.status !== 200) throw new LmsFailed(lms, res.status, `${lms} said ${res.status} for ${pathOf(url)}`);
  const type = res.headers["content-type"] ?? "";
  if (type && !/json/i.test(type)) throw new LmsSignIn(lms); // an HTML page (a login form) where data should be
  try {
    return { data: JSON.parse(res.body) as T, res };
  } catch {
    throw new LmsFailed(lms, 200, `${lms} sent something that isn't data for ${pathOf(url)}`);
  }
}

export const pathOf = (url: string) => {
  try {
    return new URL(url).pathname.slice(0, 80);
  } catch {
    return "?";
  }
};

/** Run read jobs a few at a time (LMSs rate-limit bursts). */
export async function pool<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]);
      }
    })
  );
  return out;
}

export type LinkValue = { href: string; rel: string[] };
/** An HTTP Link header (RFC 8288): `<uri>; rel="next"; title="a, b", <uri2>; rel=last`. Commas and semicolons
 *  inside <...> or quoted values are part of them. Null when the header isn't well formed. (pure) */
export function parseLinkHeader(h: string): LinkValue[] | null {
  const out: LinkValue[] = [];
  const n = h.length;
  let i = 0;
  const ws = () => {
    while (i < n && /[ \t]/.test(h[i])) i++;
  };
  while (i < n) {
    while (i < n && /[ \t,]/.test(h[i])) i++;
    if (i >= n) break;
    if (h[i] !== "<") return null;
    const end = h.indexOf(">", i + 1);
    if (end < 0) return null;
    const href = h.slice(i + 1, end).trim();
    i = end + 1;
    const rel: string[] = [];
    for (;;) {
      ws();
      if (h[i] !== ";") break;
      i++;
      ws();
      const m = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+\*?/.exec(h.slice(i));
      if (!m) return null;
      const name = m[0].toLowerCase();
      i += m[0].length;
      ws();
      let value = "";
      if (h[i] === "=") {
        i++;
        ws();
        if (h[i] === '"') {
          i++;
          let closed = false;
          while (i < n) {
            if (h[i] === "\\" && i + 1 < n) {
              value += h[i + 1];
              i += 2;
            } else if (h[i] === '"') {
              i++;
              closed = true;
              break;
            } else value += h[i++];
          }
          if (!closed) return null;
        } else {
          const t = /^[^;,\s]*/.exec(h.slice(i))![0];
          value = t;
          i += t.length;
        }
      }
      if (name === "rel") rel.push(...value.toLowerCase().split(/\s+/).filter(Boolean));
    }
    ws();
    if (i < n && h[i] !== ",") return null;
    out.push({ href, rel });
  }
  return out;
}
