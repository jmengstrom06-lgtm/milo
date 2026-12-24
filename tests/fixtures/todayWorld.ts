// The made-up student of the Today's 10 tests (tests/studyToday*.test.ts): two classes, their saved Exam Maps, answers
// given and sets made before. Everything goes in through the real stores.
import fs from "node:fs";
import path from "node:path";

export const DAY = 86400e3;
/** Monday Feb 22 2027, 10:00 on this computer's clock. */
export const NOW = new Date(2027, 1, 22, 10, 0).getTime();
export const MKT = { id: "mkt1", name: "Marketing", code: "MARK 30153", subject: "business" as const, color: "#34d399" };
export const ART = { id: "art1", name: "Art History", code: "ARHI 10043", subject: "history" as const, color: "#60a5fa" };
export const TOPICS = ["Segmentation", "Pricing", "Channel margins", "Break-even"];
export const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const fileOf = (classId: string) => `/content/${classId}/Notes.pdf`;
/** The 2 o'clock exam `days` after Feb 22. */
export const examDate = (days: number) => new Date(2027, 1, 22 + days, 14, 0).toISOString();

export function seedClasses(dir: string, classes: object[] = [MKT, ART]): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "classes.json"), JSON.stringify({ classes, active: MKT.id }));
}
export async function seedMap(classId: string, days: number, topics: string[] = TOPICS, exam = "Midterm"): Promise<void> {
  const { saveMap } = await import("../../src/main/examMapStore");
  const { saveIndex, setClassFiles } = await import("../../src/main/classFiles");
  const { cutPieces } = await import("../../src/main/materialIndex");
  const key = fileOf(classId);
  const pieces = cutPieces(key, { kind: "pdf", pages: topics.map((t) => `${t} is explained on this page of the class notes.`) });
  setClassFiles(classId, true);
  saveIndex({ v: 1, classId, at: Date.now(), more: 0, files: [{ key, title: "Notes", path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces, units: [], source: "d2l" }] });
  saveMap({
    v: 1, classId, at: Date.now(), ask: "", confirmed: true, hint: null, files: [key], news: [], newsAt: 0,
    exam: { name: exam, date: examDate(days), dateFrom: "calendar", weight: 20, units: [], unitWord: "Chapter", cumulative: false },
    topics: topics.map((name, i) => ({ key: keyOf(name), name, detail: "", units: [], said: { from: "syllabus", quote: name }, covered: true, files: [{ key, title: "Notes", url: key, pieces: [pieces[i].id] }] })),
  });
}
/** `right` then `wrong` answers on a topic, `ago` ms before now. */
export async function answered(classId: string, topic: string, right: number, wrong = 0, ago = 2 * DAY, item?: string): Promise<void> {
  const { recordAnswer } = await import("../../src/main/studyStore");
  for (let i = 0; i < right + wrong; i++) recordAnswer({ classId, topic, right: i < right, item, at: Date.now() - ago + i });
}
/** The usual week: Segmentation is well known, Pricing was missed, Channel margins is shaky, Break-even not started. */
export async function seedAnswers(classId = MKT.id): Promise<void> {
  await answered(classId, "Segmentation", 6, 0, 2 * 3600e3);
  await answered(classId, "Pricing", 1, 4);
  await answered(classId, "Channel margins", 2, 2);
}
export const bankItem = (id: string, skill: string, checked = "source") => ({ id, kind: "problem", skill, prompt: `Saved question ${id}?`, answer: "yes", hint: "", steps: [], graph: null, src: null, checked });
/** A study set made earlier, in the class library. */
export async function seedBank(classId: string, items: object[]): Promise<void> {
  const { saveItem } = await import("../../src/main/library");
  saveItem({ app: "study", classId, title: "An earlier set", data: { set: { title: "An earlier set", subject: "Marketing", say: "", items }, mode: "practice" } });
}

let made = 0;
/** What the faked makeClassSet gives back: as many checked questions as were asked for. */
export function fakeSet(q: { count: number; topics: { name: string }[] }) {
  const items = Array.from({ length: q.count }, (_, i) => {
    const id = `made${++made}`;
    return { ...bankItem(id, q.topics[i % Math.max(1, q.topics.length)]?.name ?? "Pricing"), prompt: `Made question ${id}?` };
  });
  return { ok: true as const, data: { title: "Today", subject: "Marketing", say: "", note: "", fromClass: true, topics: q.topics.map((t) => t.name), items } };
}
export const savedSet = (dir: string, classId: string): { day: string; set: { items: { id: string; skill: string }[] }; topics: unknown[] } | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "study-today", `${classId}.json`), "utf8"));
  } catch {
    return null;
  }
};
