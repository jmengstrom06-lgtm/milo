// The sorter (Dec 11): a tiny on-Mac judge for one question. During a lesson, a line said WITHOUT "Milo" that is
// not a control ("next", "stop"): is it for him ("lesson") or everyday talk in the room ("room")?
// Word lists could not tell "why do we debit prepaid insurance" from "why did the bank debit me twice" (PR #168,
// four reviews). This is a small trained model (logistic regression on word and letter pieces) that runs in well
// under a millisecond, entirely on this Mac. Nothing is sent anywhere to decide.
//
// Three answers, never a guess in the middle:
//   "lesson"  sure it's for him            -> the lesson may take it
//   "room"    sure it's room talk          -> dropped on this Mac, like today
//   "unsure"  in between                   -> today: dropped (safe). Later: the small on-Mac LLM decides.
// The "lesson" bar is set so room talk almost never passes (tools/sorter/train.ts picks it on lines the model never
// saw). A room line wrongly let through is the costly mistake: its words would reach the lesson. (no electron)

import fs from "node:fs";
import path from "node:path";

export type SorterModel = { v: 1; dim: number; bias: number; w: Record<string, number>; lessonAt: number; roomAt: number };
export type SortResult = { label: "lesson" | "room" | "unsure"; p: number };

/** One line as the pieces the model looks at: words, word pairs, and 3 to 5 letter pieces of each word. (pure) */
export function pieces(text: string): string[] {
  const t = text.toLowerCase().replace(/[^a-z0-9'%. ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const words = t.split(" ");
  const out: string[] = ["b"]; // (always on: lets short lines lean on the bias)
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    out.push(`w:${w}`);
    if (i + 1 < words.length) out.push(`p:${w} ${words[i + 1]}`);
    if (i === 0) out.push(`f:${w}`); // how a line starts matters ("why do we" vs "why did the bank")
    const g = `<${w}>`;
    for (let n = 3; n <= 5; n++) for (let j = 0; j + n <= g.length; j++) out.push(`c:${g.slice(j, j + n)}`);
  }
  return out;
}

/** A piece's slot in the model (FNV-1a). (pure) */
export function slot(piece: string, dim: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < piece.length; i++) {
    h ^= piece.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % dim;
}

/** The slots a line lights up, each once. (pure) */
export function slots(text: string, dim: number): number[] {
  return [...new Set(pieces(text).map((p) => slot(p, dim)))];
}

/** How sure the model is that this line is for him, 0 to 1. (pure) */
export function lessonChance(m: SorterModel, text: string): number {
  let z = m.bias;
  for (const s of slots(text, m.dim)) z += m.w[s] ?? 0;
  return 1 / (1 + Math.exp(-z));
}

/** Lesson, room, or unsure. (pure) */
export function sortLine(m: SorterModel, text: string): SortResult {
  const p = lessonChance(m, text);
  return { label: p >= m.lessonAt ? "lesson" : p <= m.roomAt ? "room" : "unsure", p };
}

/** Read a model file. Anything wrong with it: null, and then every line is "unsure" (dropped, like today). */
export function readSorter(file: string): SorterModel | null {
  try {
    const m = JSON.parse(fs.readFileSync(file, "utf8")) as SorterModel;
    const ok = (x: unknown) => typeof x === "number" && x > 0 && x < 1;
    if (m?.v !== 1 || !Number.isInteger(m.dim) || m.dim <= 0 || typeof m.bias !== "number" || !m.w || !ok(m.lessonAt) || !ok(m.roomAt) || m.roomAt > m.lessonAt) return null;
    return m;
  } catch {
    return null;
  }
}

/** Where the shipped model is: Resources/sorter in the app, assets/sorter when run from the repo. (pure) */
export function sorterDir(o: { packaged: boolean; resourcesPath?: string; appPath: string }): string {
  return o.packaged && o.resourcesPath ? path.join(o.resourcesPath, "sorter") : path.join(o.appPath, "assets", "sorter");
}
