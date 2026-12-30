// Saved on this Mac: which classes follow their syllabus AI rules, and what each rule says.
import { app } from "electron";
import path from "node:path";
import type { ClassRule, Rules } from "./classRules";
import { readSafe, writeSafe } from "./safeFile";

const file = () => path.join(app.getPath("userData"), "class-rules.json");
let cache: Rules | null = null;

export function loadRules(): Rules {
  if (cache) return cache;
  return (cache = readSafe<Rules>(file) ?? {});
}
/** This class goes by another id now. A rule the other one has already stays. */
export function moveRule(from: string, to: string): void {
  const r = loadRules()[from];
  if (!r) return;
  if (!loadRules()[to]) saveRule(to, r);
  saveRule(from, null);
}
export function saveRule(classId: string, rule: ClassRule | null): Rules {
  const next = { ...loadRules() };
  if (rule) next[classId] = rule;
  else delete next[classId];
  cache = next;
  try {
    writeSafe(file(), JSON.stringify(next));
  } catch {
    /* keep in memory */
  }
  return next;
}
