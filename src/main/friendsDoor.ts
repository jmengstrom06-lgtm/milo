// Which server Friends talks to while it is being tried out. Friends is switched on only on the test copy ("milo-test"), so
// Jake's own Mac (npm run dev) and a friend's test build send Friends there, and ONLY Friends: sign-in, mail, classes and Milo's
// other work stay on the account they were on. It gets a quiet guest account of its own, kept in its own file, so the real sign-in
// is never sent there or replaced. A released app is not touched by any of this: Friends goes through the student's account.
import { isTestRun, LIVE_REF } from "./supabaseTarget";
import { log as bb } from "./blackbox";

/** Public by design (the key every copy of the app carries): it can only do what row-level security allows a signed-in student. */
export const FRIENDS_TEST = {
  url: "https://vtzzoadknvgwgqbnwxkm.supabase.co",
  anon: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ0enpvYWRrbnZnd2dxYm53eGttIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwODc2MTAsImV4cCI6MjExMTY2MzYxMH0.y8kleIy6bhUg25Ydg5RwYSLCspbat8oBffPrrAA2bvE",
};

/** Does this copy of the app try Friends on the test server? A copy run from the code: yes. A released app: only one built for a
 *  friend to test with (package.json says friendsTest). Automatic tests never do: they say where they go themselves. (pure) */
export function friendsOnTest(env: Record<string, string | undefined>, packaged: boolean, built: { friendsTest?: unknown } = {}): boolean {
  if (isTestRun(env)) return false;
  return !packaged || built.friendsTest === true;
}

/** What never leaves this Mac: it needs no server and no account there. */
const LOCAL = new Set(["mine", "peek", "keep", "about_me", "learned", "recap"]);
/** Before this is done through the test server: "go" on, answer an "empty" list, or make the guest account first ("account"). Only
 *  something the student does makes the account, never a look the app takes by itself. (pure) */
export const doorStep = (a: { do: string; asked?: boolean }, hasAccount: boolean): "go" | "empty" | "account" => (hasAccount || LOCAL.has(a.do) ? "go" : a.do === "list" && a.asked !== true ? "empty" : "account");

export type Door = {
  me: () => string | null;
  restAs: (pathAndQuery: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<{ status: number; data: unknown }>;
  backend: (route: string, init: { body: string; signal?: AbortSignal }) => Promise<Response | null>;
};
type Session = { access_token: string; refresh_token: string; expires_at: number; user_id: string };
export type Kept = { read: () => string | null; write: (s: string) => void };

/** A door to one Supabase project with a guest account of its own. `ready` makes that account, the first time it is needed. */
export function guestDoor(at: { url: string; anon: string }, kept: Kept, fetchFn: typeof fetch = fetch): Door & { ready: () => Promise<boolean> } {
  if (at.url.includes(LIVE_REF)) throw new Error("Friends' own door is for the test server only.");
  let s: Session | null = null, loaded = false, busy: Promise<string | null> | null = null;
  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      const v = JSON.parse(kept.read() ?? "null") as Session | null;
      if (v && typeof v.access_token === "string" && typeof v.refresh_token === "string" && typeof v.user_id === "string") s = v;
    } catch {
      /* no account yet */
    }
  };
  const ask = async (path: string, body: unknown): Promise<{ status: number; s: Session | null }> => {
    const res = await fetchFn(`${at.url}/auth/v1/${path}`, { method: "POST", signal: AbortSignal.timeout(15_000), headers: { apikey: at.anon, "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id?: string } } | null;
    if (!res?.ok || !d?.access_token || !d.refresh_token || !d.user?.id) return { status: res?.status ?? 0, s: null };
    return { status: res.status, s: { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600), user_id: d.user.id } };
  };
  /** One at a time: a refresh works once, so two looks at the same moment must share it. */
  const token = (): Promise<string | null> => {
    load();
    if (s && s.expires_at - 60 > Date.now() / 1000) return Promise.resolve(s.access_token);
    return (busy ??= (async () => {
      let r = s ? await ask("token?grant_type=refresh_token", { refresh_token: s.refresh_token }) : null;
      if (!r || (!r.s && (r.status === 400 || r.status === 401 || r.status === 403))) r = await ask("signup", { data: { via: "milo-friends" } }); // (none yet, or that one is gone)
      if (r.s) {
        s = r.s;
        try {
          kept.write(JSON.stringify(s));
        } catch (e) {
          bb("friends", "door_save_failed", { error: (e as Error).message.slice(0, 80) });
        }
      } else bb("friends", "door", { ok: false, status: r.status });
      return r.s?.access_token ?? null;
    })().finally(() => (busy = null)));
  };
  return {
    me: () => (load(), s?.user_id ?? null),
    ready: async () => !!(await token()),
    restAs: async (pathAndQuery, init = {}) => {
      const t = await token();
      if (!t) return { status: 0, data: null };
      const res = await fetchFn(`${at.url}/rest/v1/${pathAndQuery}`, {
        method: init.method ?? "GET",
        signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${t}`, apikey: at.anon, "content-type": "application/json", ...(init.prefer ? { Prefer: init.prefer } : {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }).catch(() => null);
      if (!res) return { status: 0, data: null };
      const text = await res.text().catch(() => "");
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON: the status says enough */
      }
      if (!res.ok) bb("friends", "rest_error", { path: pathAndQuery.split("?")[0], status: res.status });
      return { status: res.status, data };
    },
    backend: async (route, init) => {
      const t = await token();
      return t ? fetchFn(`${at.url}/functions/v1/milo/${route}`, { method: "POST", signal: init.signal, headers: { Authorization: `Bearer ${t}`, apikey: at.anon, "content-type": "application/json", "x-milo-month": "1" }, body: init.body }) : null;
    },
  };
}
