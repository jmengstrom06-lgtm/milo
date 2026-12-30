// The files in the student's chats, on every device: the file itself, its words and its small pictures go up to their own
// private folder in the account, and come down on another device when they are opened or asked about.
//
// - Only after the chat that uses a file is on the account (the server checks), one at a time, in the background. A file that
//   is there is never sent again, and one that was cut off is started again at the next look.
// - The original first, then "kept.json" (the words): a file counts as there when that one is.
// - No room: the chat works as before, and one line says so.
// - Which files can go is asked of the server (no chat uses them), never guessed here: a chat this Mac's full list has dropped
//   still uses its files. So a crash after a chat was deleted leaves nothing behind either: the next look, from any device, does it.
import { isFileId, TYPES, type chatFiles } from "./chatFiles";

type Res = { status: number; data: unknown };
export type FileDeps = {
  who: () => { id: string; guest: boolean } | null;
  rest: (path: string, init?: { method?: string; body?: unknown }) => Promise<Res>;
  /** the Storage API. status 0: no connection */
  store: (path: string, init: { method: "GET" | "POST" | "DELETE"; body?: Buffer | object; type?: string }) => Promise<{ status: number; body: Buffer }>;
  files: ReturnType<typeof chatFiles>;
  load: () => unknown;
  save: (s: FileState) => void;
  now?: () => number;
  log?: (what: string, d: Record<string, unknown>) => void;
};
/** there: the files the chats here use (1: the account has it). lost: files no chat here uses any more, and how many times the server was asked about them. */
export type FileState = { v: 1; uid: string; there: Record<string, 0 | 1>; lost: Record<string, number> };
/** missing: not in the account (yet). gone: not here, and there is no account it could be in. words: only its words are here. */
export type Got = "ok" | "off" | "missing" | "gone" | "words";
const BUCKET = "chat-files", MOST = 19 * 1024 * 1024, HOUR = 3600e3;
export const NOT_YET = "That file isn't in your account yet. Open Aevos on the computer you added it on, and it comes along.";
export const NO_GET = "Couldn't get your file. Check your connection and try again.";
export const WORDS_ONLY = "I only have the words of that file, so I can answer about it but not open it. The file itself is on the computer you added it on.";

export function makeFileSync(d: FileDeps) {
  const now = d.now ?? Date.now, log = d.log ?? (() => {});
  let state: FileState | null = null, busy: Promise<void> | null = null, again: string[] | null = null, full = 0, looked = 0, wait = 0, oldAt = 0;
  const getting = new Map<string, Promise<Got>>();
  /** not taken by the server as they are: not tried again until the next start */
  const refused = new Set<string>();
  const stateFor = (uid: string): FileState => {
    if (state?.uid === uid) return state;
    const s = d.load() as FileState | null;
    (full = 0), (looked = 0), (wait = 0), refused.clear();
    return (state = s?.v === 1 && s.uid === uid && s.there && s.lost ? s : { v: 1, uid, there: {}, lost: {} });
  };
  const ok = (n: number) => n >= 200 && n < 300;
  /** The Storage API says 400 for most things, and what it means inside. */
  const codeOf = (r: { status: number; body: Buffer }): number => {
    try {
      return Number((JSON.parse(r.body.toString("utf8")) as { statusCode?: unknown }).statusCode) || r.status;
    } catch {
      return r.status;
    }
  };
  class Off extends Error {}
  const guard = (uid: string) => { if (d.who()?.id !== uid) throw new Off("signed out"); };
  const rpc = async (uid: string, name: string, body: object): Promise<unknown> => {
    guard(uid);
    const r = await d.rest(`rpc/${name}`, { method: "POST", body });
    guard(uid);
    if (r.status === 404) throw ((oldAt = now()), new Off("old server"));
    if (!ok(r.status)) throw new Off(`${name} ${r.status}`);
    return r.data;
  };
  const remove = async (uid: string, ids: string[]) => {
    for (let i = 0; i < ids.length; i += 50) {
      const some = ids.slice(i, i + 50);
      guard(uid);
      const r = await d.store(`object/${BUCKET}`, { method: "DELETE", body: { prefixes: some.flatMap((id) => [`${uid}/${id}/original`, `${uid}/${id}/kept.json`]) } });
      if (!ok(r.status)) throw new Off(`delete ${r.status}`);
      await rpc(uid, "chat_file_gone", { p_ids: some });
    }
  };
  /** "there": the account has all of it. "wait": not now. */
  const up = async (uid: string, id: string): Promise<"there" | "wait" | "full" | "no"> => {
    const f = d.files.get(id);
    if (!f) return "no";
    const o = d.files.original(id), fits = !!o && o.bytes.length <= 20 * 1024 * 1024;
    let sent = fits;
    const words = (orig: boolean, pics = f.pics): Buffer => {
      const b = Buffer.from(JSON.stringify({ v: 1, id, title: f.title, kind: f.kind, at: f.at, ...(o ? { ext: o.ext } : {}), original: orig, parts: f.parts, pics }));
      return b.length > MOST && pics.length ? words(orig, pics.slice(0, -1)) : b;
    };
    const say = await rpc(uid, "chat_file_start", { p_id: id, p_bytes: (fits ? o!.bytes.length : 0) + words(fits).length });
    if (say === "have") return "there";
    if (say === "full") return "full";
    if (say !== "ok") return "wait"; // (its chat isn't on the account yet)
    const put = async (name: string, body: Buffer, type: string): Promise<boolean> => {
      guard(uid);
      const r = await d.store(`object/${BUCKET}/${uid}/${id}/${name}`, { method: "POST", body, type }), code = codeOf(r);
      if (ok(r.status) || code === 409) return true; // (409: it is there, from before it was cut off)
      if (r.status === 0 || r.status === 401 || code === 403 || code === 429 || code >= 500) throw new Off(`put ${code}`);
      return log("file_refused", { code, name }), false;
    };
    if (fits) sent = await put("original", o!.bytes, TYPES[o!.ext] ?? "text/plain");
    if (!(await put("kept.json", words(sent), "application/json"))) return await remove(uid, [id]), "no";
    if ((await rpc(uid, "chat_file_done", { p_id: id })) !== true) return await remove(uid, [id]), "wait"; // (its chat was deleted while it went up)
    return log("file_up", { size: o?.bytes.length ?? 0, original: sent }), "there";
  };

  async function run(ids: string[]): Promise<void> {
    const me = d.who();
    if (!me || me.guest || now() < wait || (oldAt && now() - oldAt < 6 * HOUR)) return;
    const uid = me.id, s = stateFor(uid), here = new Set(ids.filter(isFileId));
    let kept = JSON.stringify(s);
    const keep = () => { const t = JSON.stringify(s); if (t !== kept) d.save(s), (kept = t); };
    try {
      for (const id of Object.keys(s.there)) if (!here.has(id) && !(id in s.lost)) s.lost[id] = 0;
      for (const id of here) delete s.lost[id], (s.there[id] ??= 0);
      if (Object.keys(s.lost).length || now() - looked > 24 * HOUR) {
        const spare = ((await rpc(uid, "chat_files_spare", {})) as string[] | null) ?? [];
        // (one a chat here uses, and the account's copy of that chat doesn't know it yet: not a word about it until it does)
        const go = spare.filter((id) => isFileId(id) && !here.has(id));
        if (go.length) await remove(uid, go), (full = 0), log("files_deleted", { n: go.length });
        for (const id of go) delete s.there[id], delete s.lost[id];
        for (const id of Object.keys(s.lost)) if (++s.lost[id] >= 3) delete s.there[id], delete s.lost[id]; // (another chat uses it)
        looked = now();
        keep();
      }
      for (const id of here) {
        if (s.there[id] || refused.has(id)) continue;
        if (full && now() - full < HOUR) break;
        const r = await up(uid, id);
        if (r === "there") (s.there[id] = 1), (full = 0), keep();
        else if (r === "full") full = now();
        else if (r === "no" && d.files.get(id)) refused.add(id);
      }
    } catch (e) {
      wait = now() + 45e3;
      log("files_off", { why: (e as Error).message.slice(0, 60) });
    } finally {
      if (d.who()?.id === uid) keep();
    }
  }
  const down = async (id: string, original: boolean): Promise<Got> => {
    const me = d.who();
    if (!d.files.get(id)) {
      if (!me || me.guest) return "gone";
      const r = await d.store(`object/authenticated/${BUCKET}/${me.id}/${id}/kept.json`, { method: "GET" }), code = codeOf(r);
      if (!ok(r.status)) return code === 404 || code === 400 ? "missing" : "off";
      if (d.who()?.id !== me.id) return "off";
      let v: unknown = null;
      try { v = JSON.parse(r.body.toString("utf8")); } catch { /* not ours */ }
      if (!d.files.bring(id, v)) return "missing";
    }
    if (!original || d.files.original(id)) return "ok";
    if (!me || me.guest || !d.files.get(id)!.ext) return "words";
    const r = await d.store(`object/authenticated/${BUCKET}/${me.id}/${id}/original`, { method: "GET" }), code = codeOf(r);
    if (!ok(r.status)) return code === 404 || code === 400 ? "words" : "off";
    return d.who()?.id === me.id && d.files.bringOriginal(id, r.body) ? "ok" : "off";
  };
  return {
    /** These are the files of the chats here, and the chats are on the account: bring the account up to date. Never waits, never throws. */
    look(ids: string[]): Promise<void> {
      if (busy) return (again = ids), busy;
      busy = (async () => {
        for (let l: string[] | null = ids; l; ) (await run(l).catch(() => {})), (l = again), (again = null);
      })().finally(() => (busy = null));
      return busy;
    },
    /** Have this file here, from the account if it must be. words: the file itself isn't anywhere but where it was added. */
    async get(id: unknown, original = false): Promise<Got> {
      if (!isFileId(id)) return "missing";
      if (d.files.get(id) && (!original || d.files.original(id))) return "ok";
      const key = `${id} ${original}`, on = getting.get(key) ?? down(id, original).catch((): Got => "off").finally(() => getting.delete(key));
      getting.set(key, on);
      return on;
    },
    isFull: () => !!full,
  };
}
