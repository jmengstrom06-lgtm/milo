// Which part of the screen Milo should look at. Pure (tested): main.ts does the capturing.
// Order: a box the student dragged > the thing they named ("the stats one") > the window they're working in.

export type Rect = { x: number; y: number; width: number; height: number };

const SUBJECTS =
  "stats|statistics|algebra|calc|calculus|geometry|trig|trigonometry|precalc|math|bio|biology|chem|chemistry|physics|econ|economics|accounting|finance|english|essay|writing|history|spanish|french|psych|psychology|sociology|geology|geol|criminal justice|crju|management|marketing|coding|code|lab|reading|discussion|quiz|worksheet|assignment|homework|email|syllabus|notes";
const NAMED = new RegExp(
  `\\b(left|right|top|bottom|upper|lower|middle|other|first|second)\\b|\\bthe [a-z0-9' -]{2,30} (one|tab|window|page|doc|document|problem|question|side)\\b|\\b(${SUBJECTS})\\b`,
  "i"
);
/** Did the student name WHICH thing on screen ("the stats one", "the left one", "my English essay")? */
export function namesATarget(said: string): boolean {
  const t = said.toLowerCase().replace(/[^a-z0-9' -]+/g, " ");
  if (!t.trim() || /^(handle|help( me)?( with)?|check|look at|do|explain|teach me|quiz me( on)?) (this|that|it|my work|this one|my screen)?$/.test(t.trim())) return false;
  return NAMED.test(t);
}

/** A window that fills most of the screen tells Milo nothing new: look at everything then. */
export function worthFocusing(win: Rect, screen: Rect): boolean {
  if (win.width < 120 || win.height < 90) return false;
  const a = Math.max(0, Math.min(win.x + win.width, screen.x + screen.width) - Math.max(win.x, screen.x)) * Math.max(0, Math.min(win.y + win.height, screen.y + screen.height) - Math.max(win.y, screen.y));
  return a > 0 && a / (screen.width * screen.height) < 0.85;
}

/** Could two windows plausibly hold the problem? (Then, and only then, the "Which one?" check is paid for.)
 *  A picked area: no. The front window fills the screen: no. Not known, or it leaves room beside it: maybe. (pure) */
export function needsWhichCheck(o: { picked: boolean; front: Rect | null; screen: Rect }): boolean {
  if (o.picked) return false;
  if (!o.front) return true;
  return worthFocusing(o.front, o.screen);
}

/** Keep a box inside the image and at least a little padding around what they picked. */
export function clampRect(r: Rect, w: number, h: number, pad = 8): Rect {
  const x0 = Math.max(0, Math.round(r.x - pad));
  const y0 = Math.max(0, Math.round(r.y - pad));
  const x1 = Math.min(w, Math.round(r.x + r.width + pad));
  const y1 = Math.min(h, Math.round(r.y + r.height + pad));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

export type Located = { regions: { label: string; box: Rect }[]; pick: number };
/** The AI's answer to "which one did they mean?" → one box, a question, or nothing useful. (pure) */
/** Milo's own windows (his chat, notebook, cards) are never what the student needs help with. */
export const isMiloRegion = (label: string) => /^\s*milo(?:'s)?\s+(?:chat|notebook|notes?|panel|window|card|cards|app|home base|library|answer|bubble)\b|^\s*(?:chat|talking|conversation) with milo\b|^\s*milo\s*(?:\(|$)/i.test(String(label ?? ""));

export function decideTarget(l: Located | null): { kind: "one"; label: string; box: Rect } | { kind: "ask"; options: { label: string; box: Rect }[] } | { kind: "none" } {
  const all = (l?.regions ?? []).filter((r) => r && r.label && r.box && r.box.width > 20 && r.box.height > 20).slice(0, 4);
  const i = typeof l?.pick === "number" ? Math.round(l.pick) : -1;
  const picked = i >= 0 && i < all.length ? all[i] : null;
  // Dec 6: "Which one? Stats homework (left), or Milo chat (right)?" He asked about his own chat window, and the
  // click that answered it sent the lesson down the slow path. His own windows are never a choice.
  const regions = all.filter((r) => !isMiloRegion(r.label));
  if (!regions.length) return { kind: "none" };
  if (picked && !isMiloRegion(picked.label)) return { kind: "one", label: picked.label, box: picked.box };
  if (regions.length === 1 && all.length > 1) return { kind: "one", label: regions[0].label, box: regions[0].box }; // the only real one
  return regions.length >= 2 ? { kind: "ask", options: regions.slice(0, 3).map((r) => ({ label: r.label.slice(0, 28), box: r.box })) } : { kind: "none" };
}

/** The problem the locate call found sits in the region the "which one?" check picked (its middle is inside). (pure) */
export function inRegion(target: Rect | null | undefined, region: Rect | null | undefined): boolean {
  if (!target || !region) return false;
  const cx = target.x + target.width / 2;
  const cy = target.y + target.height / 2;
  return cx >= region.x && cx <= region.x + region.width && cy >= region.y && cy <= region.y + region.height;
}
