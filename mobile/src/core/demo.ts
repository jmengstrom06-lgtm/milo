// Aevos with a made-up student and no network at all: for building screens, for pictures, and for whoever looks at the app for Apple.
// Everything answers, nothing leaves the phone and nothing is kept.
import type { Core, Chat, DueAll, JobNow, Live, Month, Msg, Note, Offer, Review, Say, StudyItem } from "./api";
import { box } from "./box";
import { CARDS, CHATS, DAY, DUES, FILES, KLASSES, LIB, MIN, NOTES, PRACTICE, WORK, again, id, lib, now } from "./demoData";
import { pageOf } from "./page";

const ok: Say = { ok: true }, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), kept = new Map<string, string>();
const OFFER: Record<string, Offer> = { c6: { text: "Do my stats Problem Set 4", chatId: "c6" } };
const chats = box(CHATS), lives = box<Record<string, Live>>({}), offers = box(OFFER), files = box(FILES), month = box<Month | null>({ percent: 34, level: "ok", resets: "2027-01-01", left: { homework: 80, paper: 11, study_set: 72, practice_exam: 62 } });
const account = box<ReturnType<Core["account"]["use"]>>({ state: "in", email: "maya@tcu.edu", name: "Maya" }), consent = box(now), klasses = box(KLASSES), library = box(LIB), works = box(WORK), notes = box(NOTES);
const dues = box<DueAll>({ items: DUES, read: now - 40 * MIN, from: "Maya's MacBook Air" }), remind = box({ on: false, before: 24, study: false }), net = box({ online: true, synced: now, full: false });
const shown = box(false), macs = box({ linked: true, name: "Maya's MacBook Air", on: true, seen: now }), jobs = box<JobNow[]>([]), memory = box(["Maya is a sophomore.", "She likes a worked example before the rule.", "Her statistics midterm went badly, so go slow there."]);
const voice = box({ on: true, card: ["Short sentences, then one long one.", "Starts with the point.", "Almost never uses adverbs."], samples: [{ id: "v1", title: "Response paper 2", words: 640 }] });
const today = box<Review[]>([{ classId: "k3", name: "Elementary Statistics", topic: "z-scores", due: now, mastery: 0.42 }, { classId: "k1", name: "Microeconomics", topic: "Elasticity", due: now, mastery: 0.66 }]), shared = box<ReturnType<Core["shared"]["use"]>>(null);
const stops = new Set<string>();

/** Any state at once, for pictures: globalThis.aevosDemo.set({ net: { online: false } }), or ?demo={"net":{"online":false}} on the web. */
export type DemoState = {
  account?: Partial<ReturnType<typeof account.get>>; net?: Partial<ReturnType<typeof net.get>>; month?: Month | null; consent?: number; mac?: Partial<ReturnType<typeof macs.get>>; remind?: Partial<ReturnType<typeof remind.get>>;
  jobs?: Partial<JobNow>[]; due?: { read?: number | "old" | "fresh"; from?: string }; live?: Live | null; offer?: Offer | null; shared?: ReturnType<typeof shared.get>; /** as on the reviewer's phone */ demo?: boolean; /** a new student: nothing there yet */ empty?: true; /** and everything back */ full?: true;
};
function set(s: DemoState) {
  if (s.empty || s.full) {
    const e = !!s.empty;
    chats.set(e ? [] : CHATS); klasses.set(e ? [] : KLASSES); library.set(e ? [] : LIB); works.set(e ? [] : WORK); notes.set(e ? [] : NOTES); today.set(e ? [] : today.get()); memory.set((l) => (e ? [] : l)); jobs.set([]);
    files.set(e ? {} : FILES); offers.set(e ? {} : OFFER); lives.set({}); voice.set((v) => (e ? { on: false, card: [], samples: [] } : v)); dues.set(e ? { items: [], read: 0, from: "" } : { items: DUES, read: now - 40 * MIN, from: "Maya's MacBook Air" });
  }
  if (s.demo !== undefined) shown.set(s.demo);
  if (s.account) account.set((a) => ({ ...a, ...s.account }));
  if (s.net) net.set((a) => ({ ...a, ...s.net }));
  if (s.month !== undefined) month.set(s.month);
  if (s.consent !== undefined) consent.set(s.consent);
  if (s.mac) macs.set((a) => ({ ...a, ...s.mac }));
  if (s.remind) remind.set((a) => ({ ...a, ...s.remind }));
  if (s.jobs) jobs.set(s.jobs.map((j) => ({ id: id("j"), chatId: "c6", text: "Do my stats Problem Set 4", at: Date.now(), state: "waiting", steps: [], question: null, end: "", ...j })));
  if (s.due) dues.set((d) => ({ ...d, ...(s.due!.from !== undefined ? { from: s.due!.from } : {}), ...(s.due!.read === undefined ? {} : { read: s.due!.read === "old" ? now - 9 * DAY : s.due!.read === "fresh" ? Date.now() : s.due!.read }) }));
  if (s.live !== undefined) lives.set(s.live ? { [s.live.chatId]: s.live } : {});
  if (s.offer !== undefined) offers.set(s.offer ? { [s.offer.chatId]: s.offer } : {});
  if (s.shared !== undefined) shared.set(s.shared);
}

const patch = (cid: string, f: (c: Chat) => Chat) => chats.set((l) => l.map((c) => (c.id === cid ? f(c) : c)));
const say = (cid: string, m: Msg) => patch(cid, (c) => ({ ...c, at: Date.now(), messages: [...c.messages, m] }));
const ANSWER = "Good question. Here's the short way to see it.\n\nThe **marginal cost** is what one more unit costs you:\n\n$$MC = \\frac{\\Delta TC}{\\Delta Q}$$\n\n1. Making 10 mugs costs $50.\n2. Making 11 mugs costs $54.\n3. So the 11th mug costs $54 - 50 = 4$ dollars.\n\nKeep making mugs as long as each one sells for more than it costs. The moment it doesn't, stop. That's the whole rule: $MR = MC$.";
async function answer(cid: string, text: string): Promise<Say> {
  const live = (words: string, steps: Live["steps"] = []) => lives.set((l) => ({ ...l, [cid]: { chatId: cid, words, steps } }));
  stops.delete(cid);
  offers.set(({ [cid]: _o, ...l }) => l);
  live("");
  await wait(700);
  const make = /\b(?:write|make|slides|essay|paper|flashcards?|graph|draw|change|shorter)\b/i.test(text), mac = /\b(?:homework|problem set|on my mac)\b/i.test(text);
  let made: Msg["made"], words = ANSWER;
  if (make && !mac) {
    const pick = /graph|draw/i.test(text) ? "g1" : /slides|deck/i.test(text) ? "s1" : /card|practice|study/i.test(text) ? "t1" : /budget|spreadsheet/i.test(text) ? "h1" : "d1", it = LIB.find((x) => x.id === pick)!, steps = ["Reading what you asked", "Finding real sources", "Writing it", "Checking it"];
    for (let i = 0; i < steps.length && !stops.has(cid); i++) live("", steps.slice(0, i + 1).map((t, j) => ({ text: t, state: j < i ? "done" : "doing" }))), await wait(1100);
    if (!library.get().some((x) => x.id === it.id)) library.set((l) => [it, ...l]);
    made = { id: it.id, app: it.app, title: it.title, classId: it.classId };
    words = "Here it is. Read it over and make it yours.";
  } else if (mac) words = "I can do that on your Mac, in your own browser, while you do something else. You check it and you hand it in.";
  let shown = "";
  for (const w of words.match(/\s*\S+/g) ?? []) {
    if (stops.has(cid)) break;
    live((shown += w));
    await wait(45);
  }
  const stopped = stops.delete(cid);
  if (shown) say(cid, { id: id("x"), role: "milo", text: shown, at: Date.now(), ...(made && !stopped ? { made } : {}) });
  if (mac && !stopped) offers.set((l) => ({ ...l, [cid]: { text, chatId: cid, ...(files.get()[cid]?.length ? { files: files.get()[cid].length } : {}) } }));
  lives.set(({ [cid]: _l, ...l }) => l);
  return stopped ? { ok: false, text: "Stopped." } : ok;
}
const job = (jid: string, f: (j: JobNow) => JobNow) => jobs.set((l) => l.map((j) => (j.id === jid ? f(j) : j)));
const going = (jid: string) => { const j = jobs.get().find((x) => x.id === jid); return !!j && !["done", "stopped", "failed"].includes(j.state); };
const allDone = (j: JobNow) => j.steps.map((s) => ({ ...s, state: "done" as const }));
async function runJob(jid: string) {
  await wait(1500); if (!going(jid)) return;
  job(jid, (j) => ({ ...j, state: "got" }));
  await wait(1200);
  for (const t of ["Opening Problem Set 4 in Chrome", "Reading the questions", "Working out problem 1 of 5", "Working out problem 2 of 5"]) {
    if (!going(jid)) return;
    job(jid, (j) => ({ ...j, state: "working", steps: [...allDone(j), { text: t, state: "doing" }] }));
    await wait(1600);
  }
  if (going(jid)) job(jid, (j) => ({ ...j, state: "asks", question: { id: "q1", text: "Problem 3 asks for your own survey numbers. Should I use the ones in your sheet, or leave it for you?", choices: ["Use my sheet", "Leave it for me"] } }));
}
async function endJob(jid: string) {
  job(jid, (j) => ({ ...j, state: "working", question: null, steps: [...allDone(j), { text: "Finishing problems 3 to 5", state: "doing" }] }));
  await wait(2500); if (!going(jid)) return;
  job(jid, (j) => ({ ...j, state: "done", steps: allDone(j), end: "5 answered. Nothing is handed in: that's yours to do." }));
  const j = jobs.get().find((x) => x.id === jid);
  if (j && chats.get().some((c) => c.id === j.chatId)) say(j.chatId, { id: id("x"), role: "work", text: "Problem Set 4: 5 answered on your Mac. It's in your Library.", at: Date.now() });
}
const inClass = <T extends { classId: string | null }>(f?: { classId?: string | null }) => (l: T[]) => l.filter((x) => f?.classId === undefined || x.classId === f.classId);
type SetData = { set: { items: StudyItem[] }; progress?: { i: number; results: ({ correct: boolean } | null)[] } | null };

export const demo: Core = {
  start: async () => {
    (globalThis as { aevosDemo?: unknown }).aevosDemo = { set };
    try {
      const q = new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? "").get("demo");
      if (q) set(JSON.parse(q) as DemoState);
    } catch {
      /* (not on the web, or not JSON) */
    }
  },
  demo: { use: shown.use, leave: async () => shown.set(false) },
  keep: { get: (k) => kept.get(k) ?? null, set: (k, v) => void (v === null ? kept.delete(k) : kept.set(k, v)) },
  account: {
    use: account.use, setName: (name) => account.set((a) => ({ ...a, name })), useConsent: consent.use, consent: (y) => consent.set(y ? Date.now() : 0), useMonth: month.use,
    guest: async () => (account.set((a) => ({ ...a, state: "guest", email: "" })), ok),
    sendCode: async (e) => (await wait(500), /@/.test(e) ? ok : { ok: false, text: "That doesn't look like an email." }),
    verify: async (email, code) => (await wait(500), code.replace(/\s/g, "").length >= 6 ? (account.set((a) => ({ ...a, state: "in", email })), ok) : { ok: false, text: "That code didn't work. Check it, or send a new one." }),
    signOut: async () => (account.set({ state: "none", email: "", name: "" }), ok), remove: async () => (await wait(900), account.set({ state: "none", email: "", name: "" }), ok),
  },
  net: { use: net.use, syncNow: async () => (await wait(600), net.set((x) => ({ ...x, synced: Date.now() }))) },
  chats: {
    use: chats.use, useLive: (c) => lives.part(`l${c}`, (l) => (c && l[c]) || null), useOffer: (c) => offers.part(`o${c}`, (l) => (c && l[c]) || null),
    send: (a) => {
      const cid = a.chatId ?? id("c"), text = a.text.trim() || (a.how === "do" ? "Do it" : a.how === "help" ? "Help me" : a.files?.length ? "Teach me this" : ""), fresh = !chats.get().some((c) => c.id === cid);
      if (a.files?.length) files.set((l) => ({ ...l, [cid]: [...(l[cid] ?? []), ...a.files!.map((f) => ({ id: id("f"), title: f.name, kind: f.type?.startsWith("image") ? "picture" : "pdf", at: Date.now(), state: "here" as const }))] }));
      if (fresh) chats.set((l) => [{ id: cid, title: text.slice(0, 60) || "New chat", classId: a.classId ?? null, at: Date.now(), messages: [] }, ...l]);
      say(cid, { id: id("x"), role: "user", text, at: Date.now() });
      return { chatId: cid, done: answer(cid, text) };
    },
    stop: (c) => void stops.add(c),
    again: (c) => { const l = chats.get().find((x) => x.id === c), q = l?.messages.filter((m) => m.role === "user").at(-1); if (l && q) patch(c, (x) => ({ ...x, messages: x.messages.slice(0, x.messages.indexOf(q) + 1) })), void answer(c, q.text); },
    rename: (i, title) => patch(i, (c) => ({ ...c, title })), move: (i, classId) => patch(i, (c) => ({ ...c, classId, set: true })), remove: (i) => chats.set((l) => l.filter((c) => c.id !== i)),
    search: (q) => { const w = q.toLowerCase().trim(); return !w ? [] : chats.get().flatMap((chat) => { const m = chat.messages.find((x) => x.text.toLowerCase().includes(w)); return m || chat.title.toLowerCase().includes(w) ? [{ chat, line: (m?.text ?? "").replace(/\s+/g, " ").slice(0, 120) }] : []; }); },
    wrong: async () => (await wait(400), ok),
  },
  files: { use: (c) => files.part(c, (l) => l[c] ?? []), open: async () => ({ ok: false, text: "This is a made-up file, so there is nothing to open." }), drop: (c, f) => files.set((l) => ({ ...l, [c]: (l[c] ?? []).filter((x) => x.id !== f) })) },
  classes: {
    use: klasses.use,
    add: (name, code = "") => (name.trim() ? (klasses.set((l) => [...l, { id: id("k"), name: name.trim(), code, subject: "other", color: ["#34d399", "#a78bfa", "#fb923c"][l.length % 3] }]), ok) : { ok: false, text: "Give it a name first." }),
    rename: (i, name) => (klasses.set((l) => l.map((k) => (k.id === i ? { ...k, name } : k))), ok), remove: (i) => klasses.set((l) => l.filter((k) => k.id !== i)),
  },
  library: {
    use: (f) => library.part(`${f?.classId}`, inClass(f)), useWork: (f) => works.part(`${f?.classId}`, inClass(f)),
    move: (i, classId) => library.set((l) => l.map((x) => (x.id === i ? { ...x, classId } : x))), remove: (i) => library.set((l) => l.filter((x) => x.id !== i)), removeWork: (i) => works.set((l) => l.filter((x) => x.id !== i)),
    change: (i, ask) => demo.chats.send({ chatId: chats.get().find((x) => x.messages.some((m) => m.made?.id === i))?.id, classId: library.get().find((x) => x.id === i)?.classId, text: ask }),
    file: async () => ({ ok: false, text: "This one is made up, so there is no file to share." }),
    page: (i) => { const it = library.get().find((x) => x.id === i); return it ? pageOf(it) : ""; },
  },
  notes: { use: (f) => notes.part(`${f?.classId}`, inClass(f)), save: (x) => { const v: Note = { title: "", classId: null, course: "", ...x, id: x.id ?? id("n"), at: Date.now() }; notes.set((l) => [v, ...l.filter((y) => y.id !== v.id)]); return v; }, remove: (i) => notes.set((l) => l.filter((x) => x.id !== i)) },
  study: {
    useToday: today.use,
    make: async (a) => { await wait(2500); const it = lib({ id: id("t"), app: "study", title: a.request.slice(0, 60), classId: a.classId, data: { set: { title: a.request, subject: "", items: again(a.mode === "cards" ? CARDS : PRACTICE), say: "" }, mode: a.mode, progress: null } }, 0); library.set((l) => [it, ...l]); return { ok: true, id: it.id }; },
    items: (i) => { const d = library.get().find((x) => x.id === i)?.data as SetData | undefined, r = d?.progress?.results ?? []; return { items: d?.set?.items ?? [], at: d?.progress?.i ?? 0, right: r.filter((x) => x?.correct).length, wrong: r.filter((x) => x && !x.correct).length }; },
    place: (i, p) => library.set((l) => l.map((x) => { const d = x.data as SetData; return x.id === i ? { ...x, data: { ...d, progress: { lesson: -1, results: [], left: null, finished: false, ...d.progress, i: p, at: Date.now() } } } : x; })),
    mark: (i, q, right) => library.set((l) => l.map((x) => { if (x.id !== i) return x; const d = x.data as SetData, k = d.set.items.findIndex((y) => y.id === q.id), results = [...(d.progress?.results ?? [])]; results[k] = { correct: right }; return { ...x, data: { ...d, progress: { i: k, lesson: -1, left: null, finished: false, ...d.progress, results, at: Date.now() } } }; })),
    check: async (q, a) => { await wait(700); const right = a.trim().toLowerCase() === q.answer.toLowerCase() || (!!Number(a) && Number(a) === Number(q.answer)); return { ok: true, right, say: right ? "Yes, that's it." : "Not yet. Look at the hint and try once more." }; },
    review: async () => (await wait(900), { ok: true, id: "t2" }),
  },
  due: { use: dues.use, add: (d) => dues.set((l) => ({ ...l, items: [...l.items, { key: id("my-"), course: KLASSES.find((k) => k.id === d.classId)?.name ?? "", kind: "assignment", done: false, mine: true, ...d }] })), edit: (k, d) => dues.set((l) => ({ ...l, items: l.items.map((x) => (x.key === k ? { ...x, ...d } : x)) })), done: (k, done) => dues.set((l) => ({ ...l, items: l.items.map((x) => (x.key === k ? { ...x, done } : x)) })), remove: (k) => dues.set((l) => ({ ...l, items: l.items.filter((x) => x.key !== k) })), useRemind: remind.use, setRemind: async (r) => (remind.set(r), ok) },
  mac: {
    use: macs.use, useJobs: jobs.use, link: async (c) => (await wait(900), c.replace(/[^A-Za-z2-7]/g, "").length >= 52 ? (macs.set((m) => ({ ...m, linked: true, on: true, seen: Date.now() })), ok) : { ok: false, text: "That code isn't right. Get a new one on your Mac: Settings, Your iPhone." }), unlink: async () => macs.set((m) => ({ ...m, linked: false, on: false })),
    start: async (o) => { const j: JobNow = { id: id("j"), chatId: o.chatId, text: o.text, at: Date.now(), state: "waiting", steps: [], question: null, end: "", ...(o.files ? { files: o.files } : {}) }; jobs.set((l) => [j, ...l]); offers.set(({ [o.chatId]: _o, ...l }) => l); void runJob(j.id); return ok; },
    answer: async (j) => (void endJob(j), ok), stop: async (j) => (job(j, (x) => ({ ...x, state: "stopped", question: null, end: "Stopped. What was done is kept." })), ok),
  },
  voice: { listen: async (on) => { const words = "What is marginal cost".split(" "); let i = 0; const t = setInterval(() => (on.words(words.slice(0, ++i).join(" "), i === words.length), i === words.length && (clearInterval(t), on.end())), 350); return { stop: () => (clearInterval(t), on.end()) }; }, speak: (t, end) => void setTimeout(() => end?.(), Math.min(4000, t.length * 40)), hush: () => {} },
  memory: { use: memory.use, forget: (f) => memory.set((l) => l.filter((x) => x !== f)), forgetAll: async () => (memory.set([]), ok), useVoice: voice.use, addTalk: async (t) => (voice.set((v) => ({ ...v, samples: [...v.samples, { id: id("v"), title: t.slice(0, 30), words: t.split(/\s+/).length }] })), ok), setVoice: (on) => voice.set((v) => ({ ...v, on })), dropSample: (i) => voice.set((v) => ({ ...v, samples: v.samples.filter((s) => s.id !== i) })) },
  shared: { use: shared.use, clear: () => shared.set(null) },
};
