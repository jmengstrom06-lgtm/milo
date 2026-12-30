// The student's iPhone and this Mac (docs/phone.md, section 4), the Mac's side: the code on the screen, "I'm here", and the work the
// phone sends, one job at a time. The rules of a job are in phoneJobs.ts, the signatures in phoneSeal.ts. Everything outside (the
// account, the disk, the clock, Aevos's own window) is handed in: tests/phoneLink.test.ts runs it over the real tables.
// - Only what the phone signed with the secret of this link is obeyed. The secret is in the Mac's safe storage, nowhere else.
// - A job's id is on the disk before it starts, so it is never done twice, whatever crashes.
// - What can't be done now is said as it is (paused, locked), and tried again until its time is up.
import { cleanSays, emptyLog, JOB, logged, macSays, mayStart, NO_WORDS, orders, OVER, type JobRow, type MacLog, type SaysBody, type StartBody } from "./phoneJobs";
import { CODE_GOOD_MS, linkedName, newCode, verify, type Envelope, type Link } from "./phoneSeal";

type Res = { status: number; data: unknown };
export type PhoneKept = { v: 1; uid: string; link: (Link & { name: string; since: number }) | null; /** ids the account still has to be told are over: a code nobody used, a link that was turned off without internet */ ends?: string[]; log: MacLog };
export type PhoneDeps = {
  who: () => { id: string; guest: boolean } | null;
  rest: (path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<Res>;
  /** the server's clock */
  now: () => number;
  /** in the Mac's safe storage. `save` false: it couldn't be */
  load: () => PhoneKept | null;
  save: (k: PhoneKept | null) => boolean;
  random: () => Uint8Array;
  macName: () => string;
  /** may the phone think he is here? (awake, not paused) */
  here: () => boolean;
  /** why nothing can start this minute, in words for the phone. "": it can */
  cant: () => string;
  /** Aevos's own window. `start` false: it couldn't be opened, or the chat isn't there */
  home: { start: (id: string, b: StartBody) => Promise<true | string>; answer: (id: string, to: string, text: string) => void; stop: (id: string) => void };
  /** something to draw changed */
  changed: () => void;
  log?: (what: string, d: Record<string, unknown>) => void;
};
export type PhoneSaid = {
  linked: { name: string; since: number } | null;
  /** the code on the screen, while it is good */
  code: { letters: string; qr: string; until: number } | null;
  /** what the phone sent, going now */
  job: { id: string; text: string; state: string } | null;
  /** why the last try to connect didn't work */
  why: string;
};
type Look = { claim: Envelope | null; linked: boolean; ended: boolean; phone: boolean; jobs: JobRow[] } | null;
export const WHY = {
  guest: "Sign in with your email first. Then your iPhone and this Mac are on the same account.",
  net: "I couldn't reach Aevos's server. Check your internet and try again.",
  safe: "This Mac's safe storage isn't available, so I can't keep the connection safe. Restart your Mac and try again.",
  old: "That code ran out. Make a new one.",
  wrong: "Something else answered to that code, so I didn't connect it. Make a new one.",
};
export const CUT = "Aevos was closed in the middle of this, so I stopped. Send it again if you still want it.";
const NEXT = { code: 2000, soon: 5000, idle: 25_000 }, SAY_EVERY = 1500;

/** How often this Mac has spoken in a job, by its own signature. -1: not yet. null: something that isn't its word stands there. */
const saidN = (l: Link, r: JobRow): number | null => (r.says === null || r.says === undefined ? -1 : verify("aevos-mac", { secret: l.secret, linkId: l.linkId, jobId: r.id }, r.says) && r.says.k === "says" ? r.says.n : null);

export function makePhoneLink(d: PhoneDeps) {
  const log = d.log ?? (() => {});
  let kept: PhoneKept | null | undefined;
  let code: (Link & { letters: string; qr: string; until: number }) | null = null, why = "", soon = false;
  let job: { row: JobRow; body: StartBody; last: number; n: number; says: SaysBody; sent: string } | null = null;
  const noted = new Map<string, string>(); // what a waiting job was told, so it is told once
  const uid = () => d.who()?.id ?? null;
  const mine = (): PhoneKept | null => {
    if (kept === undefined) kept = d.load();
    return kept && kept.uid === uid() ? kept : null;
  };
  const keep = (p: Partial<PhoneKept>): boolean => {
    const id = uid(), next: PhoneKept = { v: 1, uid: id ?? "", link: null, log: emptyLog(), ...mine(), ...p };
    if (!id || !d.save(next)) return false;
    kept = next;
    return true;
  };
  /** Every other phone of theirs, now that this one showed it knows the secret. Not told: the one before is remembered. */
  const endOthers = async (linkId: string, before?: string): Promise<void> => {
    const ok = rowsOf(await patch(`mac_links?link_id=neq.${linkId}&ended_at=is.null&select=link_id`, { ended_at: new Date(d.now()).toISOString() })) >= 0;
    if (!ok && before && before !== linkId) keep({ ends: [...without(before), before].slice(-20) });
  };
  const without = (id: string) => (mine()?.ends ?? []).filter((x) => x !== id);
  const patch = (path: string, body: object) => d.rest(path, { method: "PATCH", body, prefer: "return=representation" });
  const rowsOf = (r: Res) => (r.status >= 200 && r.status < 300 && Array.isArray(r.data) ? r.data.length : r.status >= 200 && r.status < 300 ? 0 : -1);
  /** It is over on the account too. Not told (no internet): it is remembered, and told at a later look. */
  const endLink = async (linkId: string): Promise<void> => {
    const ok = rowsOf(await patch(`mac_links?link_id=eq.${linkId}&select=link_id`, { ended_at: new Date(d.now()).toISOString() })) >= 0;
    if (ok ? mine()?.ends?.includes(linkId) : !mine()?.ends?.includes(linkId)) keep({ ends: ok ? without(linkId) : [...without(linkId), linkId].slice(-20) });
  };
  const look = async (linkId: string): Promise<Look | undefined> => {
    const r = await d.rest("rpc/mac_look", { method: "POST", body: { p_link: linkId, p_here: d.here() } });
    return r.status >= 200 && r.status < 300 ? (r.data as Look) : undefined; // (undefined: no answer. null: there is no such link)
  };

  // ---- what he says to the phone: the newest only, every second and a half at most ----
  let saying: Promise<void> | null = null, told = 0;
  const sayAll = async () => {
    while (job && JSON.stringify(job.says) !== job.sent) {
      while (job && !OVER.has(job.says.state) && Date.now() < told + SAY_EVERY) await new Promise((go) => setTimeout(go, 100)); // (the end is never kept waiting)
      const l = mine()?.link, j = job;
      if (!l || !j) return;
      const now = JSON.stringify(j.says);
      told = Date.now();
      const n = rowsOf(await patch(`mac_jobs?id=eq.${j.row.id}&select=rev`, { says: macSays(l, j.row.id, j.n + 1, d.now(), j.says), state: j.says.state }));
      if (n < 0) return; // (no internet: the next look tries again)
      j.n++, (j.sent = now);
      if (n === 0) {
        // over on the account, or something that isn't his word stands in its place: nobody hears him, so he doesn't go on
        log("not_taken", {});
        if (job === j && !OVER.has(j.says.state)) (job = null), d.home.stop(j.row.id), d.changed();
        return;
      }
    }
  };
  const say = (): Promise<void> => {
    if (saying) return saying;
    const p = sayAll().finally(() => void (saying === p && (saying = null)));
    return (saying = p);
  };
  /** One word about a job that isn't going: refused, too late, or waiting for something here. */
  const tell = async (l: Link, r: JobRow, b: SaysBody): Promise<void> => {
    const n = 1 + (saidN(l, r) ?? -1);
    await patch(`mac_jobs?id=eq.${r.id}&select=rev`, { says: macSays(l, r.id, n, d.now(), b), state: b.state });
  };
  const bare = (state: SaysBody["state"], end: string): SaysBody => ({ state, steps: [], question: null, end });

  function over(): void {
    if (!job || !OVER.has(job.says.state) || JSON.stringify(job.says) !== job.sent) return;
    log("job_over", { state: job.says.state });
    job = null;
    d.changed();
  }
  const unlink = () => {
    if (!mine()?.link && !job) return;
    if (job) d.home.stop(job.row.id);
    job = null;
    noted.clear();
    keep({ link: null });
    d.changed();
  };

  async function waiting(l: Link, jobs: JobRow[]) {
    for (const r of jobs) {
      if (job?.row.id === r.id) continue;
      if (OVER.has(r.state)) { await tell(l, r, bare("stopped", NO_WORDS.stopped)); continue; } // (stopped on the phone before he saw it)
      if (saidN(l, r) === null) { log("job_no", { why: "not_his_word" }); await patch(`mac_jobs?id=eq.${r.id}&select=rev`, { state: "refused" }); continue; }
      const g = mine()?.log ?? emptyLog(), may = mayStart(l, r, g, d.now(), !!job);
      if (may.do === "wait") continue;
      if (may.do === "no") {
        // (its id is on the disk and it isn't going: Aevos was closed, or crashed, in the middle of it)
        if (may.why === "again") await tell(l, r, bare("failed", CUT));
        else await tell(l, r, bare(may.why === "late" ? "late" : may.why === "stopped" ? "stopped" : "refused", NO_WORDS[may.why]));
        log("job_no", { why: may.why });
        continue;
      }
      const cant = d.cant();
      if (cant) {
        if (noted.get(r.id) !== cant) (await tell(l, r, bare("got", cant)), noted.set(r.id, cant));
        continue;
      }
      if (!keep({ log: logged(g, r.id, d.now()) })) { await tell(l, r, bare("failed", "I couldn't write this down on your Mac, so I didn't start it. The disk may be full.")); continue; }
      const last = Math.max(0, ...(orders(l, r, 0).map((o) => o.n)));
      const j = (job = { row: r, body: may.body, last, n: saidN(l, r) ?? -1, says: bare("got", ""), sent: "" });
      log("job_start", { files: may.body.files.length });
      d.changed();
      await say();
      const ok = await d.home.start(r.id, may.body).catch((e: Error) => e.message);
      if (job !== j) continue;
      if (ok !== true) (j.says = bare("failed", ok)), await say(), over();
    }
  }

  let busy = false;
  /** One look. How long until the next one (ms), or null: nothing to look for. */
  async function tick(): Promise<number | null> {
    if (busy) return NEXT.soon;
    busy = true;
    try {
      const me = d.who();
      if (job && (!me || me.guest || !mine()?.link)) {
        // signed out, run out, or someone else: nobody could stop him from the phone any more
        d.home.stop(job.row.id);
        (job = null), d.changed();
      }
      if (!me || me.guest) return code && ((code = null), d.changed()), null;
      // a code from before Aevos was closed (nobody here knows its secret any more), or a link turned off without internet
      for (const id of mine()?.ends ?? []) if (id !== code?.linkId) await endLink(id);
      if (code) {
        const c = code, l = await look(c.linkId);
        if (code !== c) return NEXT.code;
        const name = l?.linked && l.claim ? linkedName(c, l.claim) : null;
        if (name) {
          if (job) d.home.stop(job.row.id), (job = null);
          const before = mine()?.link?.linkId;
          if (!keep({ link: { secret: c.secret, linkId: c.linkId, name, since: d.now() }, ends: without(c.linkId) })) (why = WHY.safe), void endLink(c.linkId);
          else log("linked", {}), await endOthers(c.linkId, before);
          code = null;
          d.changed();
        } else if (l?.linked) (why = WHY.wrong), (code = null), await endLink(c.linkId), d.changed();
        else if (l === null || l?.ended || d.now() > c.until) (why = WHY.old), (code = null), void endLink(c.linkId), d.changed();
      }
      const l = mine()?.link;
      if (!l) return code ? NEXT.code : null;
      const s = await look(l.linkId);
      if (s === undefined) return code ? NEXT.code : NEXT.soon * 2;
      if (mine()?.link?.linkId !== l.linkId) return NEXT.soon;
      if (!s || s.ended) return unlink(), log("unlinked", { by: "phone" }), code ? NEXT.code : null;
      soon = s.phone;
      if (job) {
        const r = s.jobs.find((x) => x.id === job!.row.id);
        if (r && !OVER.has(r.state)) {
          for (const o of orders(l, r, job.last)) {
            job.last = o.n;
            log("order", { k: o.k });
            if (o.k === "stop") d.home.stop(r.id);
            else if (job.says.question?.id === o.to) d.home.answer(r.id, o.to, o.text); // (an answer to a question that is gone is no answer)
          }
        } else if (!OVER.has(job.says.state) && job.sent) {
          // it is over on the account (Stop that didn't fit in the list, turned off, or changed by something): then it is over here too
          const { steps } = job.says;
          d.home.stop(job.row.id);
          job = null;
          d.changed();
          if (r) await tell(l, r, { ...bare("stopped", "Okay, I stopped."), steps }), (s.jobs = s.jobs.filter((x) => x !== r));
        }
        await say();
        over();
      }
      await waiting(l, s.jobs);
      return code ? NEXT.code : job || s.jobs.length || soon ? NEXT.soon : NEXT.idle;
    } catch (e) {
      log("tick_error", { error: String((e as Error)?.message).slice(0, 120) });
      return NEXT.soon * 2;
    } finally {
      busy = false;
    }
  }

  return {
    tick,
    said: (): PhoneSaid => ({ linked: mine()?.link ? { name: mine()!.link!.name, since: mine()!.link!.since } : null, code: code && { letters: code.letters, qr: code.qr, until: code.until }, job: job && { id: job.row.id, text: job.body.text, state: job.says.state }, why }),
    /** Connect was pressed: a new code. The phone that is connected stays so until another one uses it. */
    async connect(): Promise<void> {
      why = "";
      const me = d.who();
      if (!me || me.guest) return void ((why = WHY.guest), d.changed());
      const c = newCode(d.random());
      // (its id is written down first: a code nobody used is ended at the next start)
      if (!keep({ ends: [...without(c.linkId), c.linkId].slice(-20) })) return void ((why = WHY.safe), d.changed());
      const r = await d.rest("mac_links", { method: "POST", body: [{ user_id: me.id, link_id: c.linkId, mac_name: d.macName().slice(0, 80) }], prefer: "return=minimal" });
      if (r.status < 200 || r.status >= 300) (why = r.status === 403 ? WHY.guest : WHY.net);
      else code = { ...c, until: d.now() + CODE_GOOD_MS };
      d.changed();
    },
    /** The window with the code was closed. */
    async cancel(): Promise<void> {
      const c = code;
      (code = null), (why = "");
      d.changed();
      if (c) await endLink(c.linkId);
    },
    /** Turn off, here. At once on this Mac, also without internet. */
    async off(): Promise<void> {
      const l = mine()?.link, c = code;
      code = null;
      unlink();
      for (const x of [l?.linkId, c?.linkId]) if (x) await endLink(x);
    },
    /** Aevos's window says how it goes. */
    hear(id: string, b: unknown): void {
      const s = cleanSays(b);
      if (!s || !job || job.row.id !== id || OVER.has(job.says.state)) return;
      job.says = s;
      d.changed();
      void say().then(() => over(), () => {});
    },
    /** The window closed, or the Mac's own Stop: the job ends with these words. */
    end(id: string | null, state: "stopped" | "failed", words: string): void {
      if (!job || (id && job.row.id !== id) || OVER.has(job.says.state)) return;
      d.home.stop(job.row.id);
      job.says = { ...job.says, state, question: null, end: words };
      d.changed();
      void say().then(() => over(), () => {});
    },
    current: () => (job ? { id: job.row.id, body: job.body } : null),
  };
}
export type PhoneLink = ReturnType<typeof makePhoneLink>;
