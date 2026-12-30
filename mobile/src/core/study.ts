// Studying on the phone: the same sets, the same place in them, the same weak spots as on the Mac (studyStore.ts: this phone writes
// only its own log, and what is due is worked out from the logs of all of their devices).
import { checkStudy, setClassCtx, type StudyItem } from "../../../src/main/kit";
import { classLine } from "../../../src/main/classes";
import { listItems, saveItem } from "../../../src/main/library";
import { dueTopics, recordAnswer, topicStates, weakTopics } from "../../../src/main/studyStore";
import type { StudyProgress, StudyResult } from "../../../src/main/lessonPlace";
import type { Core, Review } from "./api";
import { alike, box } from "./box";
import { classes, refresh } from "./store";
import { cantAsk } from "./milo";
import { makeSet } from "./tools";

export const today = box<Review[]>([], alike);
const name = (id: string | null) => classes.get().find((c) => c.id === id)?.name ?? "";
/** What to go over today, all classes, the shakiest first. */
export function lookToday(now = Date.now()): void {
  const l = [...classes.get().map((c) => c.id as string | null), null].flatMap((id) => dueTopics(topicStates(id, now), now).map((t) => ({ classId: id, name: name(id), topic: t.name, due: t.due, mastery: t.mastery, missed: t.missed })));
  today.set(l.sort((a, b) => Number(b.missed) - Number(a.missed) || (a.mastery ?? 1) - (b.mastery ?? 1)).slice(0, 60).map(({ missed: _m, ...x }) => x));
}
type SetIn = { items: StudyItem[]; lesson?: { points?: unknown[] } | null };
type Data = { set?: SetIn; mode?: string; progress?: StudyProgress | null } & Partial<SetIn>;
/** The set in a library item. (Cards from a lecture are the bare set, with no mode.) */
const setIn = (d: Data | null | undefined): SetIn | null => { const s = d?.set ?? (d as SetIn | null | undefined); return s && Array.isArray(s.items) ? s : null; };
const find = (id: string) => listItems({ app: "study" }).find((x) => x.id === id);
function change(id: string, f: (p: StudyProgress, n: number) => StudyProgress): void {
  const it = find(id), d = it?.data as Data | undefined, s = setIn(d);
  if (!it || !s) return;
  const whole = d!.set ? d! : { set: s, mode: "cards", progress: null }, was = whole.progress ?? { i: 0, lesson: s.lesson?.points?.length ? 0 : -1, results: [], left: null, finished: false, at: 0 };
  const next = f({ ...was, results: Array.from({ length: s.items.length }, (_, k) => was.results?.[k] ?? null) }, s.items.length), finished = s.items.length > 0 && next.results.every(Boolean);
  saveItem({ id, app: "study", data: { ...whole, progress: { ...next, finished, at: Date.now(), ...(finished ? { of: s.items.length } : {}) } } });
  refresh();
}
export const study: Core["study"] = {
  useToday: today.use,
  async make(a) {
    const no = cantAsk();
    if (no) return { ok: false, text: no };
    const r = await makeSet({ request: a.request, mode: a.mode, count: a.count, classId: a.classId });
    return r.ok ? { ok: true, id: r.made.id } : r;
  },
  items(id) {
    const d = find(id)?.data as Data | undefined, s = setIn(d), r = (d?.progress?.results ?? []) as StudyResult[];
    return { items: s?.items ?? [], at: Math.min(Math.max(0, d?.progress?.i ?? 0), Math.max(0, (s?.items.length ?? 1) - 1)), right: r.filter((x) => x?.correct).length, wrong: r.filter((x) => x && !x.correct).length };
  },
  place: (id, at) => change(id, (p, n) => ({ ...p, i: Math.max(0, Math.min(n - 1, at)), lesson: at > 0 ? -1 : p.lesson })),
  mark(setId, item, right) {
    const it = find(setId), k = setIn(it?.data as Data | undefined)?.items.findIndex((x) => x.id === item.id) ?? -1;
    if (item.skill) recordAnswer({ classId: it?.classId ?? null, topic: item.skill, right, item: item.id });
    if (k >= 0) change(setId, (p) => { const results = [...p.results]; results[k] = { correct: right, answer: "", feedback: "" }; return { ...p, results, lesson: -1 }; });
    lookToday();
  },
  async check(item, answer) {
    const t = answer.trim(), plain = (s: string) => s.toLowerCase().replace(/\$|\s+/g, "").replace(/[.。]$/, "").replace(/−/g, "-"), num = (s: string) => { const v = plain(s).replace(/,(?=\d{3}\b)/g, ""); return /^-?\d*\.?\d+$/.test(v) ? Number(v) : NaN; };
    if (!t) return { ok: false, text: "Type your answer first." };
    if (plain(t) === plain(item.answer) || num(t) === num(item.answer)) return { ok: true, right: true, say: "Yes, that's it." }; // (the same: nobody has to be asked, also offline)
    const no = cantAsk();
    if (no) return { ok: false, text: no };
    setClassCtx("");
    const r = await checkStudy(item, t.slice(0, 2000));
    return r.ok ? { ok: true, right: !!r.data.correct, say: String(r.data.feedback ?? "") } : { ok: false, text: r.text };
  },
  async review(classId) {
    const no = cantAsk(), now = Date.now(), states = topicStates(classId, now), due = dueTopics(states, now).slice(0, 6), l = due.length ? due : weakTopics(states, 6);
    if (!l.length) return { ok: false, text: classId ? "Nothing to go over in this class yet. Do some practice first, and what you miss comes back here." : "Nothing to go over yet." };
    if (no) return { ok: false, text: no };
    setClassCtx(classLine(classes.get().find((c) => c.id === classId) ?? null));
    const r = await makeSet({ request: `A short review. One or two questions on each of these, and use exactly these names as "skill": ${l.map((t) => t.name).join("; ")}`, mode: "practice", count: Math.min(10, Math.max(4, l.length * 2)), classId, title: `Review: ${name(classId) || "mixed"}` });
    return r.ok ? { ok: true, id: r.made.id } : r;
  },
};
