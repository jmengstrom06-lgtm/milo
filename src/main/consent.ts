/** Pure (no Electron): safe to unit test.
 *
 * The student's yes, kept by Milo's main process. When a gate holds an action, it is parked here as the one
 * pending hold (with the exact action it was for) and the student sees a card. Only a real click on the card's
 * Yes, in Milo's own window, turns that hold into a grant. Nothing the AI writes can do that, and nothing spoken.
 *
 * A grant is for that one exact action: Milo does that same action right away (it doesn't plan again and use
 * the yes on a lookalike), and the grant is then used up.
 */
import { FORM_PAGES, type Gate, type HoldKind } from "./actionGate";

/** What exactly was held, so the yes is spent on that and nothing else. */
export type HeldAction =
  | { mode: "web"; action: "click" | "type" | "key" | "navigate" | "new_tab"; id?: string; url?: string; text?: string; keys?: string; clear?: boolean; tabId?: number; pageUrl: string }
  | { mode: "screen"; action: "open_app" | "open_url" | "click" | "double_click" | "type" | "key"; app?: string; url?: string; text?: string; keys?: string; point?: { x: number; y: number }; ax?: unknown }
  | { mode: "quick"; index: number };
export type Hold = { id: string; kind: HoldKind; key: string; card: string; at: number; task?: string; tag?: string; act?: HeldAction };
type Grant = { until: number; uses: number };

const HOLD_MS = 10 * 60e3; // a card left open longer than this is stale
const GRANT_MS = 2 * 60e3; // a yes is used right away, or not at all
const LONG_GRANT_MS = 3 * 60e3; // typing this text / opening this app: a few tries within a few minutes
const LONG_USES = 5;
const FORM_MS = 10 * 60e3;
/** How far one yes reaches: one action, except typing / opening one app (a few tries), opening results from one
 *  search (5 sites), and going through one form (its pages: Next / Continue, never a submit, send or pay). */
export function grantSpan(kind: HoldKind): { uses: number; ms: number } {
  if (kind === "type" || kind === "open_app") return { uses: LONG_USES, ms: LONG_GRANT_MS };
  if (kind === "results") return { uses: 5, ms: LONG_GRANT_MS };
  if (kind === "form") return { uses: FORM_PAGES, ms: FORM_MS };
  return { uses: 1, ms: GRANT_MS };
}

export class Consent {
  private pending: Hold | null = null;
  private granted: Hold | null = null;
  private grants = new Map<string, Grant>();
  private n = 0;
  constructor(private now: () => number = () => Date.now()) {}

  /** Park an action for the student's yes. */
  hold(kind: HoldKind, key: string, card: string, extra: { task?: string; tag?: string; act?: HeldAction } = {}): Hold {
    this.pending = { id: `h${this.now().toString(36)}${(this.n++).toString(36)}`, kind, key, card, at: this.now(), ...extra };
    return this.pending;
  }
  current(): Hold | null {
    if (this.pending && this.now() - this.pending.at > HOLD_MS) this.pending = null;
    return this.pending;
  }
  /** The student clicked Yes on the card for this hold (the id must match the card they saw). */
  grant(id: string): Hold | null {
    const h = this.current();
    if (!h || !id || h.id !== id) return null;
    this.grants.set(h.key, { until: this.now() + grantSpan(h.kind).ms, uses: grantSpan(h.kind).uses });
    this.pending = null;
    this.granted = { ...h, at: this.now() };
    return h;
  }
  /** The granted hold a re-run should do first (same task, or same job step), once. */
  resumeFor(match: { task?: string; tag?: string }): Hold | null {
    const g = this.granted;
    if (!g || this.now() - g.at > GRANT_MS) return (this.granted = null);
    const ok = match.tag ? g.tag === match.tag : !g.tag && g.task === match.task;
    if (!ok) return null;
    this.granted = null;
    return g;
  }
  /** Is there a yes for this exact action? Uses it up. */
  take(key: string): boolean {
    const g = this.grants.get(key);
    if (!g) return false;
    if (g.until < this.now() || g.uses <= 0) {
      this.grants.delete(key);
      return false;
    }
    if (--g.uses <= 0) this.grants.delete(key);
    return true;
  }
  /** Said no, or a new request: nothing parked, nothing granted. */
  clear() {
    this.pending = null;
    this.granted = null;
    this.grants.clear();
  }
}

export type Settled = { go: true } | { go: false; say: string; hold?: Hold };
/** Turn a gate's verdict into go / ask / refuse. A confirm only goes ahead with the student's own yes for this
 *  exact action (same key); otherwise the action is parked with what it was, for the card. */
export function settle(g: Gate, c: Consent, extra: { task?: string; tag?: string; act?: HeldAction } = {}): Settled {
  if (g.verdict === "allow") return { go: true };
  if (g.verdict === "deny") return { go: false, say: g.say };
  if (c.take(g.key)) return { go: true };
  const hold = c.hold(g.kind, g.key, g.card, extra);
  return { go: false, say: g.card, hold };
}

/** The one ledger Milo's main process uses. */
export const consent = new Consent();
