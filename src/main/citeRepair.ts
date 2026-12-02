// JAK-11 at the root: a citation in Milo's own draft that matches nothing in the reference list ("Soma (2022)",
// "Wit et al. (2012)") is never left as a ghost. In order:
//  1. matched to a real reference: a work named inside one of the listed sources' abstracts becomes an APA
//     secondary citation of the source Milo actually read ("Soma (2022, as cited in Zhang & Kwon, 2022)");
//  2. replaced by a citation of a listed source that supports the sentence (a checker reads the sentence against
//     the listed abstracts and names one, or none);
//  3. otherwise highlighted for the student ([CHECK: ...], word for word). A checker that errors or times out
//     changes nothing and the citation is highlighted (fail closed).
// This only ever touches Milo's draft, never the student's own text. Pure except the injected checker.

import { checkCitations, inTextCitations, markUnknown, type Found } from "./citeCheck";
import { split, type Source } from "./citations";

type Style = "APA" | "MLA";
export type RepairSrc = Pick<Source, "authors" | "year"> & { title?: string; notes?: string };
/** One ghost citation for the checker: the sentence it sits in and the citation as written. */
export type Ask = { sentence: string; cite: string };
/** For each ask, the number (1-based, into the candidates) of a source that supports the sentence, or 0 for none.
 *  null = the checker couldn't answer (error, timeout, unreadable): every ask stays a ghost and is highlighted. */
export type Checker = (asks: Ask[], cands: RepairSrc[]) => Promise<number[] | null>;
export type Fix = { part: number; was: string; now: string; how: "as_cited" | "supported" | "highlighted" };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Smith", "Smith & Lee" / "Smith and Lee", "Smith et al.", as written before the year. (pure) */
export function whoOf(s: Pick<RepairSrc, "authors">, style: Style, narrative = false): string {
  const a = s.authors.map((n) => split(n).last);
  if (!a.length) return "Anonymous";
  if (a.length === 1) return a[0];
  if (a.length === 2) return `${a[0]} ${style === "APA" && !narrative ? "&" : "and"} ${a[1]}`;
  return `${a[0]} et al.`;
}
const yearOf = (s: RepairSrc) => String(s.year ?? "n.d.");

/** The sentence around a position in a text. (pure) */
export function sentenceAt(text: string, end: number): string {
  const before = text.slice(0, end);
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("? "), before.lastIndexOf("! "), before.lastIndexOf("\n")) + 1;
  const rest = text.slice(end).search(/[.!?](?:\s|$)/);
  return text.slice(start, rest < 0 ? text.length : end + rest + 1).trim();
}

/** A listed source whose abstract names this work: the one Milo actually read about it in (APA only). (pure) */
export function readIn(f: Found, srcs: RepairSrc[]): RepairSrc | null {
  if (!f.year || f.year === "page") return null;
  const y = f.year.replace(/[a-z]$/, "");
  // the name and the year must sit together (within ~40 characters), like "Soma (2022)" or "Soma et al., 2022"
  const near = new RegExp(`(?<![a-z])${esc(f.name)}(?![a-z])[^]{0,40}?(?<!\\d)${y}(?!\\d)|(?<!\\d)${y}(?!\\d)[^]{0,40}?(?<![a-z])${esc(f.name)}(?![a-z])`);
  return srcs.find((s) => near.test(norm(s.notes ?? ""))) ?? null;
}

/** Rewrite one citation (as found) so the ghost in it points at `to`, or reads as a secondary citation. (pure) */
export function rewrite(raw: string, f: Found, style: Style, to: RepairSrc, asCited: boolean): string {
  const paren = raw.startsWith("(");
  if (!paren) {
    // narrative: "Soma (2022) found" / "Wit et al. (2012) showed" / "Sterman's (1989) game"
    const poss = /['’]s\s*\(/.test(raw) ? "'s" : "";
    if (asCited) return raw.replace(/\(([^)]*)\)$/, (_, inside) => `(${inside}, as cited in ${whoOf(to, style)}, ${yearOf(to)})`);
    return `${whoOf(to, style, true)}${poss} (${yearOf(to)})`;
  }
  // parenthetical: only the ghost's own segment changes; the others stay word for word
  const inner = raw.slice(1, -1);
  const segs = inner.split(";").map((x) => x.trim());
  const isGhost = (seg: string) => inTextCitations(`(${seg})`, style).some((g) => g.name === f.name && (g.year ?? "") === (f.year ?? ""));
  const out: string[] = [];
  for (const seg of segs) {
    if (!isGhost(seg)) {
      out.push(seg);
      continue;
    }
    const now = style === "APA" ? (asCited ? `${seg}, as cited in ${whoOf(to, style)}, ${yearOf(to)}` : `${whoOf(to, style)}, ${yearOf(to)}`) : whoOf(to, style);
    if (!out.includes(now) && !segs.includes(now)) out.push(now);
  }
  return `(${out.join("; ")})`;
}

/** The ghost as the student wrote it: the whole citation, or its own segment of a shared parenthesis. (pure) */
function ghostOf(raw: string, f: Found, style: Style): string {
  if (!raw.startsWith("(")) return raw;
  const segs = raw.slice(1, -1).split(";").map((x) => x.trim());
  if (segs.length === 1) return raw;
  return segs.find((seg) => inTextCitations(`(${seg})`, style).some((g) => g.name === f.name && (g.year ?? "") === (f.year ?? ""))) ?? raw;
}
/** The yellow note after a re-pointed citation: what it was and what it now cites. Never a silent swap. (pure) */
export const repairNote = (was: string, to: RepairSrc, style: Style, narrative: boolean) =>
  `[CHECK: was ${was}; matched to ${whoOf(to, style, narrative)}${style === "APA" ? ` (${yearOf(to)})` : ""} in your list]`;

/** Where a found citation starts in its text (a particle like "de" in "de Wit et al." goes with it). (pure) */
function startOf(text: string, f: Found): number {
  const s = f.end - f.raw.length;
  const m = text.slice(Math.max(0, s - 5), s).match(/(?:^|\s)(de|van|von|der|den|di|da|du|le|la)\s$/i);
  return !f.raw.startsWith("(") && m ? s - m[1].length - 1 : s;
}

/** Repair every ghost citation in Milo's draft, then highlight whatever is left. Returns the new texts, what changed,
 *  and the citations still unmatched (each highlighted). Fails closed: a checker that throws or answers nothing
 *  repairs nothing beyond the exact matches. */
export async function repairCitations(texts: string[], partSrcs: RepairSrc[][], extra: RepairSrc[], style: Style, checker: Checker | null): Promise<{ texts: string[]; fixes: Fix[]; unknown: Found[]; checked: boolean }> {
  const all = [...partSrcs.flat(), ...extra];
  const first = checkCitations(texts, all, style).unknown;
  if (!first.length) return { texts, fixes: [], unknown: [], checked: true };
  const out = [...texts];
  const fixes: Fix[] = [];
  // 1) a work the abstract of a listed source names: cite it as read in that source (APA)
  const toAsk: Found[] = [];
  const plan = new Map<Found, { to: RepairSrc; asCited: boolean }>();
  for (const f of first) {
    const via = style === "APA" ? readIn(f, partSrcs[f.part]?.length ? partSrcs[f.part] : all) ?? readIn(f, all) : null;
    if (via) plan.set(f, { to: via, asCited: true });
    else toAsk.push(f);
  }
  // 2) a checker for the rest: which listed source (if any) supports each sentence?
  // only a source in the sentence's OWN part's list can take its place (each part has its own research);
  // checked = false: the checker was needed and couldn't answer (no checker, an error, a timeout, a bad answer)
  let checked = true;
  const parts = [...new Set(toAsk.map((f) => f.part))];
  await Promise.all(
    parts.map(async (part) => {
      const mine = toAsk.filter((f) => f.part === part);
      const cands = (partSrcs[part] ?? []).filter((s) => s.notes);
      if (!cands.length) return; // nothing in this part's list could support it: highlighted below
      const asks = mine.map((f) => ({ sentence: sentenceAt(texts[f.part], f.end), cite: f.raw }));
      const picks = checker ? await checker(asks, cands).catch(() => null) : null;
      if (!Array.isArray(picks) || picks.length !== asks.length) {
        checked = false;
        return;
      }
      picks.forEach((n, k) => {
        if (Number.isInteger(n) && n >= 1 && n <= cands.length) plan.set(mine[k], { to: cands[n - 1], asCited: false });
      });
    })
  );
  // apply from the end of each text so earlier positions stay right; one rewrite per citation (several ghosts can
  // share one parenthesis)
  const groups = new Map<string, Found[]>();
  for (const f of plan.keys()) groups.set(`${f.part}:${f.end}`, [...(groups.get(`${f.part}:${f.end}`) ?? []), f]);
  const ordered = [...groups.values()].sort((a, b) => a[0].part - b[0].part || b[0].end - a[0].end);
  for (const g of ordered) {
    const f0 = g[0];
    const t = out[f0.part];
    // a narrative name that is swapped takes its particle with it ("de Wit et al. (2012)" -> "Smith (2020)")
    const swapName = !f0.raw.startsWith("(") && !plan.get(f0)!.asCited;
    const s = swapName ? startOf(t, f0) : f0.end - f0.raw.length;
    let cur = f0.raw;
    const notes: string[] = [];
    for (const f of g) {
      const p = plan.get(f)!;
      const next = rewrite(cur, f, style, p.to, p.asCited);
      // a swap to another source is shown to the student; "as cited in" keeps the original name, so it's plain APA
      if (!p.asCited) notes.push(repairNote(swapName ? t.slice(s, f0.end) : ghostOf(cur, f, style), p.to, style, swapName));
      fixes.push({ part: f.part, was: f.raw, now: next, how: p.asCited ? "as_cited" : "supported" });
      cur = next;
    }
    out[f0.part] = t.slice(0, s) + [cur, ...notes].join(" ") + t.slice(f0.end);
  }
  // 3) whatever still matches nothing is highlighted for the student, word for word
  const left = checkCitations(out, all, style).unknown;
  for (let i = 0; i < out.length; i++) {
    const mine = left.filter((u) => u.part === i);
    if (mine.length) out[i] = markUnknown(out[i], mine);
  }
  for (const u of left) fixes.push({ part: u.part, was: u.raw, now: u.raw, how: "highlighted" });
  return { texts: out, fixes, unknown: left, checked };
}
