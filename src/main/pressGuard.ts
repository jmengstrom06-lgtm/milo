// Screen mode has no list of the page's buttons, only a picture and a point. Before he presses anything there: which page is it,
// and what is written on what is under the point? (commit.ts decides.) What can't be found out counts as the unsafe answer.
import { keyTurnsIn, schoolPage, turnsInGradedWork, usesATry, wordsOn, type Focus } from "./commit";

type Box = { x: number; y: number; w: number; h: number };
export type PageEl = Focus & { id?: string; rect?: Box };
export type Page = { url: string; title: string; /** from his Chrome helper: what is on the page, and where the page is on the screen */ elements?: PageEl[]; focused?: string | null; frame?: { screenX: number; screenY: number; top: number } };
export type Labelled = { role?: string; label: string; x: number; y: number; w: number; h: number };
export type GuardDeps = { /** the page in front, null when it isn't a browser */ page: () => Promise<Page | null>; /** what the Mac itself says is on the window: middle and size, in screen points */ labels: () => Promise<Labelled[] | null> };
export type Held = { why: "turn_in" | "try"; words: string } | null;

const inside = (p: { x: number; y: number }, b: Box) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
/** An answer to pick, never a button: its words are the answer's ("Turn in the form"). */
const ANSWER = /^(?:radio|checkbox|option|text)$/;
/** What is written on the button or link under this point. (pure) */
export function under(at: { x: number; y: number }, page: Page, labels: Labelled[]): string[] {
  const f = page.frame, els = f ? (page.elements ?? []).filter((e) => !ANSWER.test(e.role ?? e.type ?? "")).flatMap((e) => (e.rect ? [{ words: wordsOn(e), box: { ...e.rect, x: f.screenX + e.rect.x, y: f.screenY + f.top + e.rect.y } }] : [])) : [];
  const all = [...els, ...labels.filter((l) => !/^AX(?:RadioButton|CheckBox|StaticText|TextArea|TextField)$/.test(l.role ?? "")).map((l) => ({ words: [l.label], box: { x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h } }))].filter((x) => x.words.length && inside(at, x.box));
  // (the smallest ones: the page itself has a name too)
  return all.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h).slice(0, 4).filter((x) => x.box.w * x.box.h < 90_000).flatMap((x) => x.words);
}
/** Must this click wait for the student? `words`: what he says he is pressing. */
export async function clickHeld(at: { x: number; y: number }, words: string[], d: GuardDeps): Promise<Held> {
  const page = await d.page().catch(() => null);
  if (!page) return words.some((w) => turnsInGradedWork(w, "")) ? { why: "turn_in", words: words[0] ?? "" } : null;
  const labels = schoolPage(page.url, page.title) && !page.elements?.length ? await d.labels().catch(() => null) : null;
  // ("Clicking Submit", "Press the Submit button": his own words for it)
  const said = words.map((w) => w.replace(/^\W*(?:now )?(?:click(?:ing)?|press(?:ing)?|hit(?:ting)?|tap(?:ping)?|select(?:ing)?|choos(?:e|ing))(?: on)?(?: the)?\s+/i, "").replace(/["“”']/g, "").replace(/\s+(?:button|link)\b.*$/i, ""));
  const all = [...under(at, page, labels ?? []), ...said];
  const hit = all.find((w) => turnsInGradedWork(w, page.url, page.title));
  if (hit) return { why: "turn_in", words: hit };
  const one = all.find((w) => usesATry(w, page.url, page.title));
  return one ? { why: "try", words: one } : null;
}
/** What the keyboard is on right now, or null when nobody can say. */
export const focusOf = (page: Page): Focus | null => (page.focused ? page.elements?.find((e) => e.id === page.focused) ?? null : null);
/** Must this key wait for the student? `address`: he is typing in the browser's own address bar. */
export async function keyHeld(keys: string, address: boolean, d: GuardDeps): Promise<boolean> {
  if (address || !/(?:^|\+)\s*(?:enter|return|space|spacebar)\s*$/i.test(keys || "enter")) return false;
  const page = await d.page().catch(() => null);
  return !!page && keyTurnsIn(keys, page.url, page.title, focusOf(page));
}
/** Does this key put the cursor in the address bar, or keep it there? (pure) */
export const toAddress = (keys: string, was: boolean): boolean => /^(?:cmd|ctrl)\+(?:l|t|n)$/i.test(keys.trim()) || (was && !/^(?:enter|return|escape|esc|tab)$/i.test(keys.trim()));
