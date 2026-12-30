// The student's own Mac, from the phone (docs/phone.md, section 4): connecting it once, and giving it work. What may be said and
// shown is decided by the rules both sides share (phoneSeal.ts, phoneJobs.ts). A job starts only here, from the student's tap.
import { randomUUID } from "../mac/crypto";
import { native } from "../mac/native";
import { secrets } from "../mac/secrets";
import { restAs } from "../../../src/main/account";
import { jobLine, jobView, macOn, newJob, OVER, startOf, withAnswer, withStop, type JobRow, type JobView, type LinkRow } from "../../../src/main/phoneJobs";
import { readCode, signLink, type Envelope, type Link } from "../../../src/main/phoneSeal";
import type { Core, JobNow, MacState, Say } from "./api";
import { account, userId } from "./account";
import { alike, box } from "./box";
import { offers, setMac } from "./milo";
import { chatOf, editChats, serverNow } from "./store";
import { alsoLook, chatFileSync, inFront, look as lookAll, use } from "./sync";

const NONE: MacState = { linked: false, name: "", on: false, seen: 0 };
export const mac = box<MacState>(NONE, alike), jobs = box<JobNow[]>([], alike);
type Kept = Link & { uid: string; name: string };
let row: LinkRow | null = null, rows = new Map<string, JobRow>(), views = new Map<string, JobView>(), told = 0, claim: { code: string; envelope: Envelope; name: string } | null = null;
/** The secret of this account's link. (Someone else's is never used.) */
function kept(): Kept | null {
  try { const k = JSON.parse(secrets.get("phone-link") ?? "null") as Kept | null; return k && k.uid === userId() && /^[0-9a-f]{64}$/.test(k.secret) ? k : null; } catch { return null; }
}
const COLS = "link_id,mac_name,phone_name,claim,created_at,linked_at,seen_at,ended_at", JOBS = "id,link_id,chat_id,created_at,expires_at,ask,says,state,rev,updated_at";
const good = (r: { status: number }) => r.status >= 200 && r.status < 300, first = <T,>(d: unknown) => (Array.isArray(d) ? (d[0] as T | undefined) : undefined);
const OFF = "I can't reach your account right now. Check your connection and try again.", UNLINKED = "Your Mac isn't connected any more. Connect it again in Settings.";
function drop(): void { secrets.cut("phone-link"); row = null; mac.set(NONE); }
const show = (): void => {
  const k = kept(), now = serverNow();
  if (!k) return void (mac.set(NONE), jobs.set([]));
  mac.set({ linked: true, name: row?.mac_name || k.name, on: macOn(row, now), seen: Date.parse(row?.seen_at ?? "") || 0 });
  jobs.set([...rows.values()].flatMap((r): JobNow[] => {
    if (r.link_id !== k.linkId) return [];
    const v = jobView(k, r, row, now, views.get(r.id)), b = startOf(k, r);
    if (!b) return []; // (not something this phone sent)
    views.set(r.id, v);
    return [{ id: r.id, chatId: r.chat_id, text: b.text, at: Number(r.ask?.[0]?.at) || Date.parse(r.created_at ?? "") || 0, state: v.state, steps: v.steps, question: v.answered ? null : v.question, end: v.end, line: jobLine(v, macOn(row, now)), stopping: v.stopping, answered: v.answered, ...(b.files.length ? { files: b.files.length } : {}) }];
  }).sort((a, b) => b.at - a.at));
};
let busy: Promise<void> | null = null;
/** What the Mac says now. */
export function look(): Promise<void> {
  return (busy ??= (async () => {
    const k = kept();
    if (!k || account.get().state !== "in") return show();
    const l = await restAs(`mac_links?select=${COLS}&link_id=eq.${k.linkId}`);
    if (good(l) && Array.isArray(l.data)) {
      row = first<LinkRow>(l.data) ?? null;
      if (!row || row.ended_at) { drop(); return show(); } // (turned off on the Mac)
    }
    const j = await restAs(`mac_jobs?select=${JOBS}&link_id=eq.${k.linkId}&order=created_at.desc&limit=30`);
    if (good(j) && Array.isArray(j.data)) {
      const was = new Map([...views].map(([id, v]) => [id, v.over]));
      rows = new Map((j.data as JobRow[]).filter((r) => Date.parse(r.created_at ?? "") > serverNow() - 3 * 86400e3).map((r) => [r.id, r]));
      show();
      if ([...rows.keys()].some((id) => views.get(id)?.over && was.get(id) === false)) setTimeout(() => void lookAll(), 500); // (finished: what he wrote is in the chat by now)
    } else show();
    // the Mac looks more often while the phone is in use
    if (inFront() && Date.now() - told > 5 * 60e3) (told = Date.now()), await restAs(`mac_links?link_id=eq.${k.linkId}&select=link_id`, { method: "PATCH", body: { phone_at: new Date().toISOString() }, prefer: "return=representation" });
  })().finally(() => (busy = null)));
}
/** Their words at the end of a job's list. The server takes it only when it goes on from what is there: else read again. */
async function tell(id: string, f: (r: JobRow, k: Kept) => Envelope[] | null, /** it can't be added */ else1?: () => Promise<Say>): Promise<Say> {
  const k = kept();
  if (!k) return { ok: false, text: UNLINKED };
  for (let i = 0; i < 4; i++) {
    const g = await restAs(`mac_jobs?select=${JOBS}&id=eq.${id}`), r = good(g) ? first<JobRow>(g.data) : undefined;
    if (!good(g)) return { ok: false, text: OFF };
    if (!r) return { ok: false, text: "That one isn't there any more." };
    rows.set(id, r);
    show();
    if (views.get(id)?.over) return { ok: false, text: jobLine(views.get(id)!, macOn(row, serverNow())) };
    const ask = f(r, k);
    if (!ask) return { ok: true };
    const w = await restAs(`mac_jobs?id=eq.${id}&select=${JOBS}`, { method: "PATCH", body: { ask }, prefer: "return=representation" }), got = good(w) ? first<JobRow>(w.data) : undefined;
    if (got) { rows.set(id, got); show(); return { ok: true }; }
    if (!good(w) && w.status !== 409) return else1 && w.status ? else1() : { ok: false, text: OFF };
  }
  return else1 ? else1() : { ok: false, text: OFF };
}
/** Their Stop didn't fit in the list (someone filled it up): the job is ended on the account, which the Mac takes for a stop too. The phone
 *  says "Stopped" only when the Mac signed that (phoneJobs.ts). */
async function endIt(id: string): Promise<Say> {
  const w = await restAs(`mac_jobs?id=eq.${id}&select=${JOBS}`, { method: "PATCH", body: { state: "stopped" }, prefer: "return=representation" }), got = good(w) ? first<JobRow>(w.data) : undefined;
  if (!got) return { ok: false, text: OFF };
  rows.set(id, got);
  show();
  return { ok: true };
}

export const macCore: Core["mac"] = {
  use: mac.use, useJobs: jobs.use,
  async link(said): Promise<Say> {
    use();
    if (account.get().state !== "in") return { ok: false, text: "Sign in with your email first. It has to be the same account as on your Mac." };
    const c = readCode(said);
    if (!c.ok) return { ok: false, text: { short: "Some letters are missing. The code has 56, in groups of four.", long: "That's too many letters. The code has 56, in groups of four.", typo: "One of the letters isn't right. Look at the code on your Mac once more.", not_ours: "That isn't a code from Aevos. On your Mac: Aevos, Settings, Your iPhone, Connect." }[c.why] };
    // (asked again because the answer got lost: the very same words, or the server takes it for another phone)
    const name = String(native.device?.deviceName || "iPhone").slice(0, 60), me = claim?.code === c.secret ? claim : { code: c.secret, name, envelope: signLink(c, name, Math.round(serverNow())) };
    claim = me;
    const w = await restAs(`mac_links?link_id=eq.${c.linkId}&select=${COLS}`, { method: "PATCH", body: { phone_name: me.name, claim: me.envelope }, prefer: "return=representation" });
    if (!good(w)) return { ok: false, text: w.status === 403 ? "Sign in with your email first. It has to be the same account as on your Mac." : OFF };
    const got = first<LinkRow>(w.data);
    if (!got) return { ok: false, text: "That code is too old or was used already. On your Mac, press Connect for a new one. Both have to be signed in to the same account." };
    claim = null;
    try {
      secrets.set("phone-link", JSON.stringify({ secret: c.secret, linkId: c.linkId, uid: userId()!, name: got.mac_name } satisfies Kept));
    } catch {
      await restAs(`mac_links?link_id=eq.${c.linkId}&select=link_id`, { method: "PATCH", body: { ended_at: new Date(serverNow()).toISOString() }, prefer: "return=representation" });
      return { ok: false, text: "This iPhone couldn't keep the key to your Mac safe, so I didn't connect them. Restart the iPhone and try a new code." };
    }
    row = got;
    (rows = new Map()), (views = new Map());
    show();
    return { ok: true };
  },
  async unlink() {
    const k = kept();
    // (this phone forgets the secret at once: nothing can be sent any more, also when the server can't be reached now)
    drop(), jobs.set([]);
    if (k) await restAs(`mac_links?link_id=eq.${k.linkId}&select=link_id`, { method: "PATCH", body: { ended_at: new Date(serverNow()).toISOString() }, prefer: "return=representation" });
  },
  async start(o): Promise<Say> {
    use();
    const k = kept(), uid = userId();
    if (!k || !uid) return { ok: false, text: UNLINKED };
    const files = o.ids ?? chatOf(o.chatId)?.files?.map((f) => f.id) ?? [];
    let j: ReturnType<typeof newJob>;
    try {
      j = newJob(k, randomUUID(), { chatId: o.chatId, text: o.text, classId: chatOf(o.chatId)?.classId ?? null, files }, serverNow());
    } catch {
      return { ok: false, text: "That's too long to send in one go. Say it in fewer words." };
    }
    // the chat goes up first, and the files in it: the Mac answers in that one, and waits only a moment for them
    await lookAll();
    if (files.length) await Promise.race([chatFileSync.look(files), new Promise((r) => setTimeout(r, 25_000))]);
    const w = await restAs(`mac_jobs?select=${JOBS}`, { method: "POST", body: [{ ...j, user_id: uid }], prefer: "return=representation" }), got = good(w) ? first<JobRow>(w.data) : undefined;
    if (!got) return { ok: false, text: w.status === 413 ? "That's a lot of work waiting for your Mac already. Let it finish some first." : w.status === 400 || w.status === 403 ? UNLINKED : OFF };
    rows.set(got.id, got);
    offers.set(({ [o.chatId]: _o, ...l }) => l);
    // what they sent, in its chat. The Mac writes the same line under the same name, so it is there once
    editChats((l) => l.map((c) => (c.id === o.chatId && !c.messages.some((m) => m.id === `job-${got.id}`) ? { ...c, at: Date.now(), messages: [...c.messages, { id: `job-${got.id}`, role: "user" as const, text: o.text, at: Date.now() }] } : c)));
    show();
    return { ok: true };
  },
  answer: (id, to, text) => tell(id, (r, k) => withAnswer(k, r, to, text, serverNow())),
  stop: (id) => tell(id, (r, k) => (r.ask.some((e) => e.k === "stop") ? null : withStop(k, r, serverNow())), () => endIt(id)),
};
/** Before signing out. */
export const endLink = () => macCore.unlink();
export function start(): void {
  setMac(() => mac.get());
  show();
  alsoLook(look);
  // while something runs, or waits for an answer: every 4 seconds, only with the app in front
  setInterval(() => { if (inFront() && jobs.get().some((j) => !OVER.has(j.state) && !OVER.has(rows.get(j.id)?.state ?? ""))) void look(); }, 4000);
  setInterval(show, 30e3); // (a Mac that went quiet is off, also when nothing new comes)
}
