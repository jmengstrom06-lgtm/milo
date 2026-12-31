// The same file asked the same thing is read once (docs/cost-plan.md, REUSE): opening an assignment and then "do it for me"
// asked the AI for the same page of the same syllabus twice. The answer is kept by a hash of the whole request (every byte of
// the file, the question, the model), so a file that changed by one letter is read again. Good answers only, a week, the newest 30.
import { app } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { saves } from "./costPlan";
import { readSafe, writeSafe } from "./safeFile";

const MOST = 30, WEEK = 7 * 24 * 3600_000;
type Kept = Record<string, { at: number; v: unknown }>;
const file = () => path.join(app.getPath("userData"), "read-once.json");
let kept: Kept | null = null;
let turn = 0; // (forgotten while something was being read: that answer isn't kept)

/** `read` gives the answer, and whether it is a good, whole one. Any other is given back, never kept. */
export async function readOnce<T>(asked: Record<string, unknown>, read: () => Promise<{ v: T; good: boolean }>, now = Date.now): Promise<T> {
  if (!saves("REUSE")) return (await read()).v;
  const key = createHash("sha256").update(JSON.stringify(asked)).digest("hex"), mine = turn;
  kept ??= readSafe<Kept>(file, (v) => !!v && typeof v === "object" && !Array.isArray(v)) ?? {};
  const had = kept[key], age = now() - Number(had?.at);
  if (had && age >= 0 && age < WEEK) {
    bb("read_once", "again", { what: String(asked.what ?? "") });
    return structuredClone(had.v) as T;
  }
  const r = await read();
  if (!r.good || mine !== turn) return r.v;
  kept = Object.fromEntries([...Object.entries(kept ?? {}).filter(([k, x]) => k !== key && now() - Number(x?.at) < WEEK), [key, { at: now(), v: structuredClone(r.v) as unknown }] as const].sort((a, b) => b[1].at - a[1].at).slice(0, MOST));
  try {
    writeSafe(file(), JSON.stringify(kept));
  } catch (e) {
    bb("read_once", "save_failed", { error: (e as Error).message.slice(0, 80) }); // (kept until Milo quits)
  }
  return r.v;
}
/** Signed out, or someone else on this Mac. */
export function forgetReadOnce(): void {
  kept = null;
  turn++;
  try {
    fs.rmSync(file(), { force: true });
  } catch (e) {
    bb("read_once", "forget_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
