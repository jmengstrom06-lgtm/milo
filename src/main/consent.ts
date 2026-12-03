/** Pure (no Electron): safe to unit test.
 *
 * The student's yes, kept by Milo's main process. When a gate holds an action, it is parked here as the one
 * pending hold and the student sees a card. Only the card's Yes button (a click in Milo's own window, sent over
 * IPC) turns that hold into a grant. Nothing the AI writes can do that: there is no text that approves anything.
 */
import type { Gate, HoldKind } from "./actionGate";

export type Hold = { id: string; kind: HoldKind; key: string; card: string; at: number };
type Grant = { until: number; uses: number };

const HOLD_MS = 10 * 60e3; // a card left open longer than this is stale
const GRANT_MS = 3 * 60e3; // a yes is used right away (the task runs again), or not at all
const LONG_GRANT_MS = 10 * 60e3; // typing / opening one app: good for the rest of that task

export class Consent {
  private pending: Hold | null = null;
  private grants = new Map<string, Grant>();
  private n = 0;
  constructor(private now: () => number = () => Date.now()) {}

  /** Park an action for the student's yes. */
  hold(kind: HoldKind, key: string, card: string): Hold {
    this.pending = { id: `h${this.now().toString(36)}${(this.n++).toString(36)}`, kind, key, card, at: this.now() };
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
    const long = h.kind === "type" || h.kind === "open_app";
    this.grants.set(h.key, { until: this.now() + (long ? LONG_GRANT_MS : GRANT_MS), uses: long ? 50 : 1 });
    this.pending = null;
    return h;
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
    this.grants.clear();
  }
}

export type Settled = { go: true } | { go: false; say: string; hold?: Hold };
/** Turn a gate's verdict into go / ask / refuse. A confirm only goes ahead with the student's own yes. */
export function settle(g: Gate, c: Consent): Settled {
  if (g.verdict === "allow") return { go: true };
  if (g.verdict === "deny") return { go: false, say: g.say };
  if (c.take(g.key)) return { go: true };
  const hold = c.hold(g.kind, g.key, g.card);
  return { go: false, say: g.card, hold };
}

/** The one ledger Milo's main process uses. */
export const consent = new Consent();
